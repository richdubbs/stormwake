/**
 * Contacts between boats on different machines. Each owner resolves its own half with the sim's pair solver against
 * the other's proxy. Two messages cover what only one side saw:
 *  - smash: my armoured boat hit yours; you apply the victim formula unless your sim already did.
 *  - bump: my contact moved your proxy; you apply whatever part of that speed change your sim did not feel itself.
 *    (Usually none of it. But when the other side's hit lands first, its boat has bounced away before your proxy of
 *    it gets close, and you feel at most a graze.)
 * A receiver checks that the contact is recent and that its boat really was there. Ids on the wire are slots.
 */
import type { GameEvent } from '../../core/EventBus';
import { clamp, saturate } from '../../core/math';
import { MAX_BOATS, type BoatState } from '../../core/types';
import type { NetSimulation, PeerOutbox } from '../contracts';
import type { BumpData, SmashData } from '../protocol/messages';
import { FUTURE_TICKS, HISTORY_TICKS, type BoatHistory } from './History';
import type { RemoteBoat } from './RemoteBoat';

/** m between the reported contact point and where the victim was. */
export const CONTACT_REACH_M = 8;
/** An attacker must have shown its armour within this many ticks of the smash (0.6 s). */
const AEGIS_TICKS = 72;
/** s: a smash this sim felt near the reported moment is the same one. */
const SAME_SMASH_S = 0.6;
/** A received bump waits this long for this sim to feel the contact itself. */
export const BUMP_WAIT_TICKS = 12;
const BUMP_MIN_DV = 1;
export const BUMP_MAX_DV = 12;
export const BUMP_MAX_YAW = 3;
/** Ticks (0.4 s) over which what this sim felt of a pair is added up. */
const BUMP_FELT_TICKS = 48;
/** A sim that felt this share of a reported bump has felt it. */
const BUMP_FELT_SHARE = 0.5;
const BUMP_MUTE_S = 0.4;
const AEGIS_MASS = 2.8;
const BUMP_QUEUE = 8;
const BUMP_RATE_TICKS = 120; // at most two per pair in this window
const SMASH_FULL = 25 / 35; // aegis impact 25/35 is a full-strength smash
const STEP_PAIRS = 32;

export interface ContactHost {
  readonly sim: NetSimulation;
  readonly outbox: PeerOutbox;
  readonly tick: number;
  owns(local: number): boolean;
  remote(local: number): RemoteBoat | null;
  history(local: number): BoatHistory | null;
  isRetired(local: number): boolean;
  slotOf(local: number): number;
  localOf(slot: number): number;
}

interface QueuedBump {
  live: boolean;
  due: number;
  tick: number;
  target: number;
  from: number;
  dvx: number;
  dvz: number;
  dyaw: number;
}

const pairIndex = (a: number, b: number): number => (a < b ? a * MAX_BOATS + b : b * MAX_BOATS + a);

export interface ContactCounts {
  smashSent: number;
  smashApplied: number;
  bumpSent: number;
  bumpApplied: number;
  /** Received bumps dropped because this sim had felt the contact itself. */
  bumpFelt: number;
}

/** Per ordered pair (own, other): the speed change (m/s, summed) contacts have given the own boat here. */
export interface ContactPush {
  /** From this sim's own pair solver. */
  readonly felt: Float64Array;
  /** From bump messages. */
  readonly told: Float64Array;
}

export class ContactSync {
  readonly counts: ContactCounts = { smashSent: 0, smashApplied: 0, bumpSent: 0, bumpApplied: 0, bumpFelt: 0 };

  // Contacts of the step in progress between one owned and one remote boat: own, other, and the point.
  private readonly pairs = new Int32Array(STEP_PAIRS * 2);
  private readonly points = new Float64Array(STEP_PAIRS * 3);
  private pairCount = 0;
  private readonly smashedThisStep = new Uint8Array(MAX_BOATS * MAX_BOATS);
  private smashedAny = false;

  private readonly queue: QueuedBump[] = Array.from({ length: BUMP_QUEUE }, () => ({
    live: false, due: 0, tick: 0, target: 0, from: 0, dvx: 0, dvz: 0, dyaw: 0,
  }));
  /** Per ordered (target, from): the receive ticks of the last two bumps accepted. */
  private readonly accepted = new Float64Array(MAX_BOATS * MAX_BOATS * 2).fill(-1e9);
  private readonly change = { dvx: 0, dvz: 0, dyaw: 0 };
  /** Per (own, other): what this sim's own boat was pushed by that proxy over the last BUMP_FELT_TICKS. */
  private readonly feltX = new Float64Array(MAX_BOATS * MAX_BOATS);
  private readonly feltZ = new Float64Array(MAX_BOATS * MAX_BOATS);
  private readonly feltAt = new Float64Array(MAX_BOATS * MAX_BOATS).fill(-1e9);
  readonly push: ContactPush = {
    felt: new Float64Array(MAX_BOATS * MAX_BOATS), told: new Float64Array(MAX_BOATS * MAX_BOATS),
  };

  constructor(private readonly host: ContactHost) {}

  /** A sim event raised during a local step. */
  capture(e: GameEvent): void {
    if (e.type !== 'aegis' && e.type !== 'collide:boat') return;
    const a = e.boat;
    const b = e.other;
    if (a < 0 || b < 0) return;
    const host = this.host;
    const ownA = host.owns(a);
    const ownB = host.owns(b);
    if (e.type === 'aegis') {
      this.smashedThisStep[pairIndex(a, b)] = 1;
      this.smashedAny = true;
      if (ownA && !ownB && !host.isRetired(b)) this.sendSmash(a, b, e);
      return;
    }
    if (ownA === ownB || this.pairCount >= STEP_PAIRS) return;
    const i = this.pairCount++;
    this.pairs[i * 2] = ownA ? a : b;
    this.pairs[i * 2 + 1] = ownA ? b : a;
    this.points[i * 3] = e.x;
    this.points[i * 3 + 1] = e.y;
    this.points[i * 3 + 2] = e.z;
  }

  /** After a step: tell owners whose proxy a contact here moved. */
  afterStep(tick: number): void {
    const host = this.host;
    this.noteFelt(tick);
    for (let i = 0; i < this.pairCount; i++) {
      const own = this.pairs[i * 2]!;
      const other = this.pairs[i * 2 + 1]!;
      if (this.smashedThisStep[pairIndex(own, other)]) continue;
      const proxy = host.remote(other);
      const c = this.change;
      if (!proxy || host.isRetired(other) || !proxy.contactChange(tick, c)) continue;
      const push = Math.hypot(c.dvx, c.dvz);
      if (!(push >= BUMP_MIN_DV)) continue;
      // Clamped here: a value out of range would read as a broken message.
      const k = push > BUMP_MAX_DV ? (BUMP_MAX_DV - 1e-6) / push : 1;
      this.counts.bumpSent++;
      host.outbox.bump(host.slotOf(own), host.slotOf(other), {
        tick, dvx: c.dvx * k, dvz: c.dvz * k, dyaw: clamp(c.dyaw, -BUMP_MAX_YAW, BUMP_MAX_YAW),
        x: this.points[i * 3]!, y: this.points[i * 3 + 1]!, z: this.points[i * 3 + 2]!,
      });
    }
    this.pairCount = 0;
    if (this.smashedAny) {
      this.smashedAny = false;
      this.smashedThisStep.fill(0);
    }
  }

  /** Before a step: the queued bumps whose wait is over. */
  applyDue(tick: number): void {
    const sim = this.host.sim;
    for (let i = 0; i < this.queue.length; i++) {
      const q = this.queue[i]!;
      if (!q.live || tick < q.due) continue;
      q.live = false;
      const pair = q.target * MAX_BOATS + q.from;
      const claimed = Math.hypot(q.dvx, q.dvz);
      // What of the reported change this sim has already given its boat, along the reported direction.
      const felt = this.feltAt[pair]! >= q.tick - BUMP_FELT_TICKS
        ? Math.max(0, (this.feltX[pair]! * q.dvx + this.feltZ[pair]! * q.dvz) / (claimed || 1)) : 0;
      const smashed = sim.lastAegisAt(q.target, q.from) >= (q.tick - BUMP_FELT_TICKS) / 120;
      if (smashed || !(claimed > 0) || felt >= BUMP_FELT_SHARE * claimed) {
        this.counts.bumpFelt++;
        continue;
      }
      const share = 1 - felt / claimed;
      this.counts.bumpApplied++;
      this.push.told[pair] = this.push.told[pair]! + claimed * share;
      sim.applyBump(q.target, q.from, q.dvx * share, q.dvz * share, q.dyaw * share);
      sim.muteContact(q.target, q.from, sim.time + BUMP_MUTE_S);
    }
  }

  /** What this step's contacts gave the owned boats, worked back from what they gave the proxies. */
  private noteFelt(tick: number): void {
    const host = this.host;
    const sim = host.sim;
    const c = this.change;
    for (let other = 0; other < sim.boats.length; other++) {
      const proxy = host.remote(other);
      if (!proxy || !proxy.contactChange(tick, c)) continue;
      for (let own = 0; own < sim.boats.length; own++) {
        if (!host.owns(own) || sim.lastContactAt(own, other) !== sim.time) continue;
        const a = sim.boats[other]!;
        const b = sim.boats[own]!;
        const ratio = (a.spec.mass * (a.aegis ? AEGIS_MASS : 1)) / (b.spec.mass * (b.aegis ? AEGIS_MASS : 1));
        const pair = own * MAX_BOATS + other;
        if (tick - this.feltAt[pair]! > BUMP_FELT_TICKS) {
          this.feltX[pair] = 0;
          this.feltZ[pair] = 0;
        }
        this.feltX[pair] = this.feltX[pair]! - c.dvx * ratio;
        this.feltZ[pair] = this.feltZ[pair]! - c.dvz * ratio;
        this.feltAt[pair] = tick;
        this.push.felt[pair] = this.push.felt[pair]! + Math.hypot(c.dvx, c.dvz) * ratio;
      }
    }
  }

  receiveSmash(from: number, to: number, d: SmashData): boolean {
    const target = this.host.localOf(to);
    const attacker = this.host.localOf(from);
    if (!this.plausible(target, attacker, d.tick, d.x, d.y, d.z)) return false;
    const proxy = this.host.remote(attacker);
    if (!proxy || !proxy.aegisNear(d.tick, AEGIS_TICKS)) return false;
    const sim = this.host.sim;
    if (sim.lastAegisAt(target, attacker) >= d.tick / 120 - SAME_SMASH_S) return false;
    const length = Math.hypot(d.rx, d.rz);
    const unit = length > 1 ? 1 / length : 1;
    const applied = sim.applySmash(
      attacker, target, saturate(d.k), d.side < 0 ? -1 : 1, d.rx * unit, d.rz * unit,
    );
    if (applied) this.counts.smashApplied++;
    return applied;
  }

  receiveBump(from: number, to: number, d: BumpData): boolean {
    const target = this.host.localOf(to);
    const other = this.host.localOf(from);
    if (!this.plausible(target, other, d.tick, d.x, d.y, d.z)) return false;
    const now = this.host.tick;
    const at = (target * MAX_BOATS + other) * 2;
    // The older of the last two decides: two per window.
    const older = this.accepted[at]! <= this.accepted[at + 1]! ? at : at + 1;
    if (now - this.accepted[older]! < BUMP_RATE_TICKS) return false;
    let slot: QueuedBump | null = null;
    for (let i = 0; i < this.queue.length && !slot; i++) if (!this.queue[i]!.live) slot = this.queue[i]!;
    if (!slot) return false;
    this.accepted[older] = now;
    const push = Math.hypot(d.dvx, d.dvz);
    const k = push > BUMP_MAX_DV ? BUMP_MAX_DV / push : 1;
    slot.live = true;
    slot.due = now + BUMP_WAIT_TICKS;
    slot.tick = d.tick;
    slot.target = target;
    slot.from = other;
    slot.dvx = d.dvx * k;
    slot.dvz = d.dvz * k;
    slot.dyaw = clamp(d.dyaw, -BUMP_MAX_YAW, BUMP_MAX_YAW);
    return true;
  }

  /** The target is mine, the sender is not, the tick is one I still remember, and my boat was there. */
  private plausible(target: number, other: number, tick: number, x: number, y: number, z: number): boolean {
    const host = this.host;
    if (target === other || !host.owns(target) || host.owns(other) || host.isRetired(other)) return false;
    const now = host.tick;
    if (!(tick > now - HISTORY_TICKS && tick <= now + FUTURE_TICKS)) return false;
    const history = host.history(target);
    return history !== null && history.distanceAt(tick, x, y, z) <= CONTACT_REACH_M;
  }

  private sendSmash(attacker: number, victim: number, e: GameEvent): void {
    const sim = this.host.sim;
    const a: BoatState = sim.boats[attacker]!;
    const v: BoatState = sim.boats[victim]!;
    // The attacker's horizontal right: the hull's +X axis in the plane.
    const q = a.quaternion;
    let rx = 1 - 2 * (q.y * q.y + q.z * q.z);
    let rz = 2 * (q.x * q.z - q.w * q.y);
    const h = Math.hypot(rx, rz) || 1;
    rx /= h;
    rz /= h;
    const side = (v.position.x - a.position.x) * rx + (v.position.z - a.position.z) * rz >= 0 ? 1 : -1;
    this.counts.smashSent++;
    this.host.outbox.smash(this.host.slotOf(attacker), this.host.slotOf(victim), {
      tick: Math.round(sim.time * 120), k: saturate(e.value / SMASH_FULL), side, rx, rz, x: e.x, y: e.y, z: e.z,
    });
  }
}
