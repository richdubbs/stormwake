/**
 * One machine's side of a network race: a RaceSession that owns some of the boats (a client: its own, always local
 * boat 0; the host's authority: the AI) and a predicted proxy for every other boat.
 *
 * Local boat ids keep the human player at 0, so HUD, audio, camera and effects work as in single player; on the wire
 * every id is a slot, and swapSlot translates (the authority's local ids are the slots). DOM-free.
 *
 * Per frame: step() once per due tick, then flush() once. Everything received goes to the receive* methods.
 */
import { BOAT_BY_ID } from '../../boats/boatCatalog';
import { EventBus, type GameEvent, type XYZ } from '../../core/EventBus';
import { clamp } from '../../core/math';
import {
  FIXED_DT, createBoatInput, type BoatInput, type Medal, type RaceConfig, type RaceResults, type RacerProgress,
  type StandingRow, type TrackLayout,
} from '../../core/types';
import { PHOTO_FINISH_GAP, createRaceSession, type RaceSession } from '../../game/RaceSession';
import { liveryColor, RIVALS } from '../../game/rivals';
import { buildHull } from '../../physics/hulls';
import type { TrackSpline } from '../../tracks/TrackSpline';
import type { WaterField } from '../../water/AnalyticalWaves';
import type { PeerSync } from '../client/types';
import type { ExternalBody, NetSimulation, PeerOutbox, RaceNet, RaceSeat } from '../contracts';
import {
  AI_SEND_TICKS, FX_BYTES, FX_MAX, GO_TICK, HEADER_BYTES, SLOTS, STATE_BYTES, humanSendTicks, swapSlot,
} from '../protocol/constants';
import type { BumpData, ClaimKind, Ledger, RaceSetup, ResultRow, SmashData } from '../protocol/messages';
import {
  FX_KINDS, MSG, REC, boatToRecord, messageCount, messageRaceId, messageType, readFx, readRecord, writeFx,
  writeHeader, writeRecord, type FxEvent,
} from '../protocol/wire';
import { ContactSync, type ContactHost } from './ContactSync';
import { BoatHistory } from './History';
import { GHOST_AGE_S, RemoteBoat, type ProxyHost } from './RemoteBoat';
import { WorldSync, type WorldHost } from './WorldSync';

export interface PeerRaceOptions {
  setup: RaceSetup;
  mySlot: number; // -1 authority
  layout: TrackLayout;
  spline: TrackSpline;
  water: WaterField;
  /** Where the sim's events and other players' effects are played; null on the authority. */
  presentation: EventBus | null;
  outbox: PeerOutbox;
  /** Round-trip time to the host, ms. */
  rttMs?: () => number;
}

export type RemoteStatus = 'ok' | 'away' | 'lost' | 'retired';

/**
 * More resets than this inside RESET_WINDOW ticks are ignored: the host refuses a boat that jumps more than four times
 * in two seconds, and a held reset key must not get a player thrown out of the race.
 */
const RESETS_PER_WINDOW = 3;
const RESET_WINDOW = 250;
/** m before the line: an unfinished rival this close leaves a finishing position undecided. */
const ORDER_OPEN_M = 20;
const RETIRED_DISTANCE = -1e9;
const FX_QUEUE = 64;
/** Ticks: effects older than this (a stalled link catching up) are not played. */
const FX_STALE = 240;
const FX_INDEX: ReadonlyMap<string, number> = new Map(FX_KINDS.map((name, i) => [name, i]));
const KIND_AEGIS = FX_KINDS.indexOf('aegis');
const KIND_COLLIDE = FX_KINDS.indexOf('collide:boat');

/** m of clear water between two hulls before a ghost may touch again. */
const CLEAR_MARGIN_M = 0.1;
const AXIS_STEPS = 3;
/** The horizontal parts of a hull's forward (-Z) axis. */
const forwardX = (q: { x: number; y: number; z: number; w: number }): number => -2 * (q.x * q.z + q.w * q.y);
const forwardZ = (q: { x: number; y: number; z: number; w: number }): number => 2 * (q.x * q.x + q.y * q.y) - 1;

const emptyFx = (): FxEvent => ({ slot: 0, kind: 0, other: -1, tick: 0, value: 0, value2: 0, x: 0, y: 0, z: 0 });

export class PeerRace implements PeerSync, RaceNet {
  readonly raceId: number;
  readonly mySlot: number;
  readonly config: RaceConfig;
  readonly session: RaceSession;
  readonly sim: NetSimulation;
  /** While true, sim events are not passed on to presentation (claims and contacts still go out). */
  silent = false;

  // RaceNet
  readonly seats: readonly RaceSeat[];
  readonly localPilot: boolean;
  readonly armsCatastrophes: boolean;
  readonly humans: number[] | null;

  private completed = 0;
  private disposed = false;
  private away = false;
  private awayDirty = false;
  private lastSent = 0;
  private readonly spline: TrackSpline;
  private readonly presentation: EventBus | null;
  private readonly outbox: PeerOutbox;
  private readonly simBus = new EventBus();
  private readonly idle: BoatInput = createBoatInput();
  private readonly n: number;

  private readonly ownedMask: Uint8Array;
  private readonly human: Uint8Array;
  private readonly retired: Uint8Array;
  private readonly finishSent: Uint8Array;
  private readonly finishTime: Float64Array;
  private readonly finishBest: Float64Array;
  private readonly teleports: Uint8Array;
  private readonly radius: Float64Array;
  private readonly halfSpan: Float64Array;
  private readonly remotes: (RemoteBoat | null)[];
  private readonly histories: (BoatHistory | null)[];
  private readonly resetTicks = new Float64Array(RESETS_PER_WINDOW).fill(-RESET_WINDOW);
  private resetCount = 0;
  private readonly contacts: ContactSync;
  private readonly worldSync: WorldSync;

  // Outgoing buffers, each view built once.
  private readonly sendIds: number[] = [];
  private readonly sendEvery: number;
  private readonly record = new Float64Array(REC.LEN);
  private readonly stateBytes: Uint8Array;
  private readonly stateView: DataView;
  private readonly fxBytes = new Uint8Array(HEADER_BYTES + FX_MAX * FX_BYTES);
  private readonly fxView = new DataView(this.fxBytes.buffer);
  private readonly fxViews: Uint8Array[] = Array.from(
    { length: FX_MAX }, (_, i) => this.fxBytes.subarray(0, HEADER_BYTES + (i + 1) * FX_BYTES),
  );
  private readonly fxQueue: FxEvent[] = Array.from({ length: FX_QUEUE }, emptyFx);
  private fxCount = 0;
  private readonly inFx = emptyFx();
  private readonly fxAt: XYZ = { x: 0, y: 0, z: 0 };

  constructor(o: PeerRaceOptions) {
    const setup = o.setup;
    const mySlot = o.mySlot;
    const authority = mySlot < 0;
    if (setup.grid.length !== SLOTS) throw new Error('PeerRace: a network race has 12 slots');
    if (!authority && !(setup.grid[mySlot] && setup.grid[mySlot]!.pid !== 0)) {
      throw new Error('PeerRace: this slot is not a player in the race');
    }
    this.raceId = setup.raceId;
    this.mySlot = mySlot;
    this.spline = o.spline;
    this.presentation = o.presentation;
    this.outbox = o.outbox;
    this.localPilot = !authority;
    this.armsCatastrophes = authority;
    const n = setup.grid.length;
    this.n = n;
    const entries = Array.from({ length: n }, (_, local) => setup.grid[swapSlot(local, mySlot)]!);
    this.seats = entries.map((e) => ({
      boat: e.boat, livery: e.livery, gold: e.gold, pilot: e.pilot, gridSlot: e.gridSlot,
      ai: authority && e.pid === 0 ? (RIVALS[e.rival]?.archetype ?? 'apexCarver') : null,
    }));
    this.ownedMask = Uint8Array.from(entries, (e, local) => ((authority ? e.pid === 0 : local === 0) ? 1 : 0));
    this.human = Uint8Array.from(entries, (e) => (e.pid !== 0 ? 1 : 0));
    this.humans = authority ? entries.flatMap((e, local) => (e.pid !== 0 ? [local] : [])) : null;
    this.retired = new Uint8Array(n);
    this.finishSent = new Uint8Array(n);
    this.finishTime = new Float64Array(n);
    this.finishBest = new Float64Array(n);
    this.teleports = new Uint8Array(n);
    const hulls = entries.map((e) => buildHull(BOAT_BY_ID[e.boat]));
    this.radius = Float64Array.from(hulls, (h) => h.radius);
    this.halfSpan = Float64Array.from(hulls, (h) => h.halfSpan);

    const mine = this.seats[0]!;
    this.config = {
      trackId: setup.track, mode: 'arcade', playerBoat: mine.boat, playerLivery: mine.livery, goldLivery: mine.gold,
      laps: setup.laps, checkpointTimer: false, opponents: n - 1, attract: false, seed: setup.seed,
    };

    // The capture listener goes first, so claims and effects are taken before presentation reacts, silent or not.
    this.simBus.onAny((e) => this.capture(e));
    this.simBus.onAny((e) => this.forward(e));
    this.session = createRaceSession(this.config, {
      layout: o.layout, spline: o.spline, water: o.water, bus: this.simBus, net: this,
    }) as RaceSession;
    const sim = this.session.sim;
    this.sim = sim;
    sim.setPropViewers(this.humans); // a client (null) never respawns props itself: it follows the host's ledger

    const rtt = o.rttMs;
    const proxyHost: ProxyHost = {
      spline: o.spline,
      water: o.water,
      projector: sim.projector,
      rttMs: () => (rtt ? clamp(rtt(), 0, 9999) || 0 : 0),
      clearOfOwned: (b) => this.clearOfOwned(b),
      ghost: (id, on) => sim.setGhost(id, on),
      isGhost: (id) => sim.isGhost(id),
    };
    this.remotes = entries.map((e, local) => {
      if (this.ownedMask[local]) return null;
      const proxy = new RemoteBoat(proxyHost, BOAT_BY_ID[e.boat].waveDamping);
      sim.setExternal(local, proxy);
      return proxy;
    });
    this.histories = entries.map((_, local) => (this.ownedMask[local] ? new BoatHistory() : null));
    for (let local = 1; local < n; local++) this.session.hud.rivals[local - 1]!.human = this.human[local] === 1;

    const owner = this;
    const host: ContactHost & WorldHost = {
      sim, outbox: o.outbox, layout: o.layout,
      get tick() { return owner.completed; },
      owns: (local) => this.owns(local),
      remote: (local) => this.remotes[local] ?? null,
      history: (local) => this.histories[local] ?? null,
      isRetired: (local) => this.retired[local] === 1,
      slotOf: (local) => this.slotOf(local),
      localOf: (slot) => this.localOf(slot),
    };
    this.contacts = new ContactSync(host);
    this.worldSync = new WorldSync(host, o.spline);

    const humansAtStart = entries.reduce((a, e) => a + (e.pid !== 0 ? 1 : 0), 0);
    for (let local = 0; local < n; local++) if (this.ownedMask[local]) this.sendIds.push(local);
    this.sendEvery = authority ? AI_SEND_TICKS : humanSendTicks(humansAtStart);
    this.stateBytes = new Uint8Array(HEADER_BYTES + this.sendIds.length * STATE_BYTES);
    this.stateView = new DataView(this.stateBytes.buffer);
  }

  /** Completed fixed steps since begin(): the same count on every machine at the same race time. */
  get tick(): number {
    return this.completed;
  }

  /** Contact messages sent and applied, for telemetry and tests. */
  get contactCounts(): ContactSync['counts'] {
    return this.contacts.counts;
  }

  get contactPush(): ContactSync['push'] {
    return this.contacts.push;
  }

  localOf(slot: number): number {
    return swapSlot(slot, this.mySlot);
  }

  slotOf(local: number): number {
    return swapSlot(local, this.mySlot);
  }

  /** The proxy of a boat owned elsewhere, or null (debugging and tests). */
  proxy(local: number): RemoteBoat | null {
    return this.remotes[local] ?? null;
  }

  begin(): void {
    this.session.begin();
  }

  /** Exactly one tick. input: the local player's (null: neutral; the authority always passes null). */
  step(input: BoatInput | null): void {
    if (this.disposed) return;
    this.contacts.applyDue(this.completed);
    let drive = input;
    if (!drive) {
      drive = this.idle;
      drive.reset = false;
    }
    if (drive.reset && this.localPilot) this.limitResets(drive);
    this.session.fixedStep(drive, FIXED_DT);
    this.completed++;
    const boats = this.sim.boats;
    for (let k = 0; k < this.sendIds.length; k++) {
      const local = this.sendIds[k]!;
      const p = boats[local]!.position;
      this.histories[local]!.record(this.completed, p.x, p.y, p.z);
    }
    this.contacts.afterStep(this.completed);
  }

  /** After a batch of steps: send the STATE that is due and any pending effects. */
  flush(): void {
    if (this.disposed) return;
    const tick = this.completed;
    if (tick > this.lastSent) {
      // The authority goes by tick boundaries, so uneven batches of steps cannot stretch its rate.
      const due = this.localPilot
        ? tick - this.lastSent >= this.sendEvery
        : Math.floor(tick / this.sendEvery) > Math.floor(this.lastSent / this.sendEvery);
      if (due || this.awayDirty) this.sendStates(tick);
    }
    if (this.fxCount > 0) this.sendEffects();
  }

  /** The window is hidden: others show AWAY and stop colliding with this boat. */
  setAway(on: boolean): void {
    if (this.away === on) return;
    this.away = on;
    this.awayDirty = true;
  }

  // ───────────────────────── receiving ─────────────────────────

  /** A STATE or FX packet of this race. False only for data that cannot be right for this course. */
  receiveBinary(v: DataView): boolean {
    if (this.disposed) return true;
    const type = messageType(v);
    if (type === 0 || messageRaceId(v) !== this.raceId) return false;
    const count = messageCount(v);
    if (type === MSG.STATE) {
      const record = this.record;
      for (let i = 0; i < count; i++) {
        if (!readRecord(v, i, record) || record[REC.BRANCH]! >= this.spline.branchCount) return false;
        const local = this.localOf(record[REC.SLOT]!);
        if (this.retired[local]) continue;
        this.remotes[local]?.push(record);
      }
      return true;
    }
    for (let i = 0; i < count; i++) {
      // An effect that does not decode (an unknown kind is written that way on purpose) is skipped, not fatal.
      if (readFx(v, i, this.inFx)) this.playEffect(this.inFx);
    }
    return true;
  }

  receiveClaim(slot: number, kind: ClaimKind, index: number, tick: number): void {
    if (!this.disposed) this.worldSync.receiveClaim(slot, kind, index, tick);
  }

  receiveCatastrophe(index: number, triggeredAt: number, impactAt: number): void {
    if (!this.disposed && !this.armsCatastrophes) this.worldSync.catastrophe(index, triggeredAt, impactAt);
  }

  receiveSmash(from: number, to: number, d: SmashData): void {
    if (!this.disposed) this.contacts.receiveSmash(from, to, d);
  }

  receiveBump(from: number, to: number, d: BumpData): void {
    if (!this.disposed) this.contacts.receiveBump(from, to, d);
  }

  /** An official finish of a boat owned elsewhere (the host's echo of this machine's own is ignored). */
  receiveFinished(slot: number, time: number, best: number): void {
    const local = this.localOf(slot);
    if (this.disposed || this.owns(local) || !(time > 0) || !(local >= 0 && local < this.n)) return;
    this.finishTime[local] = time;
    this.finishBest[local] = best;
    const proxy = this.remotes[local];
    if (proxy) proxy.finished = true;
  }

  /** A player is out of the race (this machine's own retirement is the match session's business). */
  receiveRetire(slot: number): void {
    const local = this.localOf(slot);
    if (this.disposed || !(local >= 0 && local < this.n) || this.owns(local) || this.retired[local]) return;
    this.retired[local] = 1;
    const proxy = this.remotes[local];
    if (proxy) proxy.retired = true;
    this.sim.setGhost(local, true);
    if (this.humans) {
      const at = this.humans.indexOf(local);
      if (at >= 0) this.humans.splice(at, 1);
    }
    if (local > 0) {
      const rival = this.session.hud.rivals[local - 1]!;
      rival.active = false;
      rival.human = false;
    }
  }

  receiveLedger(l: Ledger): void {
    if (this.disposed) return;
    for (const slot of l.retired) this.receiveRetire(slot);
    for (const row of l.rows) if (row.finish > 0) this.receiveFinished(row.slot, row.finish, row.best);
    this.worldSync.merge(l);
  }

  ledger(retired: readonly number[], deadline: number): Ledger {
    return this.worldSync.build(this.completed, this.session.progress, retired, deadline);
  }

  status(slot: number): RemoteStatus {
    const local = this.localOf(slot);
    if (this.retired[local]) return 'retired';
    const proxy = this.remotes[local];
    if (!proxy) return 'ok';
    if (this.completed > GO_TICK && proxy.age > GHOST_AGE_S) return 'lost';
    return proxy.away ? 'away' : 'ok';
  }

  /** The host's final rows as this machine's results screen wants them. */
  officialResults(rows: readonly ResultRow[]): RaceResults {
    const ordered = [...rows].sort((a, b) => a.position - b.position);
    const standings: StandingRow[] = ordered.map((r) => {
      const local = this.localOf(r.slot);
      const seat = this.seats[local]!;
      return {
        boat: local, pilot: seat.pilot, boatName: BOAT_BY_ID[seat.boat].name, position: r.position,
        totalTime: r.time, gap: r.gap, bestLap: r.best, color: liveryColor(seat.boat, seat.livery, seat.gold),
        isPlayer: this.localPilot && local === 0,
      };
    });
    const me = standings.find((s) => s.isPlayer);
    const position = me?.position ?? this.n;
    const finished = (me?.totalTime ?? 0) > 0;
    const medal: Medal | null = !finished ? null
      : position === 1 ? 'gold' : position === 2 ? 'silver' : position === 3 ? 'bronze' : null;
    const first = standings[0];
    const second = standings[1];
    const photoFinish = !!first && !!second && (first.isPlayer || second.isPlayer)
      && first.totalTime > 0 && second.totalTime > 0 && second.totalTime - first.totalTime <= PHOTO_FINISH_GAP;
    return {
      config: this.config, failed: false, position, totalTime: me?.totalTime ?? 0, bestLap: me?.bestLap ?? 0,
      medal, standings, penaltyTime: 0, ringsPassed: 0, ringsTotal: 0, photoFinish,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.session.dispose();
    for (let local = 0; local < this.n; local++) if (this.remotes[local]) this.sim.setExternal(local, null);
    this.simBus.clear();
  }

  // ───────────────────────── RaceNet ─────────────────────────

  owns(id: number): boolean {
    return this.ownedMask[id] === 1;
  }

  writeRemoteProgress(progress: RacerProgress[]): void {
    const laps = this.config.laps;
    const total = laps * this.spline.mainLength;
    const now = Math.max(0, (this.completed + 1 - GO_TICK) * FIXED_DT);
    const boats = this.session?.sim.boats;
    if (!boats) return;
    for (let i = 0; i < this.n; i++) {
      if (this.ownedMask[i]) continue;
      const p = progress[i]!;
      if (this.retired[i]) {
        p.distance = RETIRED_DISTANCE;
        continue;
      }
      if (this.finishTime[i]! > 0) {
        p.finished = true;
        p.lap = laps;
        p.finishTime = this.finishTime[i]!;
        p.totalTime = p.finishTime;
        p.bestLap = this.finishBest[i]!;
        if (p.distance < total) p.distance = total;
        continue;
      }
      const proxy = this.remotes[i]!;
      if (!proxy.hasSnap) continue;
      p.distance = proxy.raceDistance(boats[i]!.cursor.mainS);
      p.lap = clamp(proxy.lap, 1, laps);
      p.totalTime = now;
    }
  }

  announcedPosition(id: number, position: number): number {
    const total = this.config.laps * this.spline.mainLength;
    for (let j = 0; j < this.n; j++) {
      if (j === id || this.ownedMask[j] || !this.human[j] || this.retired[j] || this.finishTime[j]! > 0) continue;
      if (this.session.progress[j]!.distance >= total - ORDER_OPEN_M) return 0;
    }
    return position;
  }

  // ───────────────────────── sim events ─────────────────────────

  private capture(e: GameEvent): void {
    const owned = e.boat >= 0 && this.ownedMask[e.boat] === 1;
    // The session is not assigned yet while it is being built; it raises nothing then.
    this.worldSync?.capture(e);
    this.contacts?.capture(e);
    if (owned && e.type === 'reset') this.teleports[e.boat] = (this.teleports[e.boat]! + 1) & 255;
    if (owned && e.type === 'finish' && !this.finishSent[e.boat]) {
      this.finishSent[e.boat] = 1;
      const p = this.session.progress[e.boat]!;
      this.outbox.finished(this.slotOf(e.boat), p.finishTime, p.bestLap);
    }
    if (this.armsCatastrophes && e.type === 'catastrophe' && e.value === 0) {
      const c = this.sim.world.catastrophes[e.other];
      if (c) this.outbox.catastrophe(e.other, c.triggeredAt, c.impactAt);
    }
    this.queueEffect(e, owned);
  }

  private forward(e: GameEvent): void {
    if (this.silent || !this.presentation) return;
    this.presentation.emit(e.type, e.boat, e.value, e, e.value2, e.other, e.text);
  }

  /**
   * One-shot effects of owned boats travel to the others. A contact between two boats is sent by the authority when an
   * AI is in it, and between two players by the one with the lower slot (as its own: so a smash only by its attacker).
   */
  private queueEffect(e: GameEvent, owned: boolean): void {
    const kind = FX_INDEX.get(e.type);
    if (kind === undefined || e.boat < 0) return;
    let boat = e.boat;
    let other = -1;
    if (kind === KIND_AEGIS || kind === KIND_COLLIDE) {
      if (e.other < 0) return;
      if (this.localPilot) {
        if (e.boat !== 0 && e.other !== 0) return;
        const rival = e.boat === 0 ? e.other : e.boat;
        if (!this.human[rival] || this.slotOf(rival) < this.mySlot) return;
        if (kind === KIND_AEGIS && e.boat !== 0) return;
        boat = 0;
        other = rival;
      } else {
        if (!owned && !this.ownedMask[e.other]) return;
        other = e.other;
      }
    } else if (!owned) {
      return;
    }
    if (this.fxCount >= FX_QUEUE) return;
    const fx = this.fxQueue[this.fxCount++]!;
    fx.slot = this.slotOf(boat);
    fx.kind = kind;
    fx.other = other < 0 ? -1 : this.slotOf(other);
    fx.tick = Math.round(this.sim.time * 120);
    fx.value = e.value;
    fx.value2 = e.value2;
    fx.x = e.x;
    fx.y = e.y;
    fx.z = e.z;
  }

  private playEffect(fx: FxEvent): void {
    const bus = this.presentation;
    const type = FX_KINDS[fx.kind];
    if (!bus || this.silent || !type) return;
    const local = this.localOf(fx.slot);
    if (this.owns(local) || this.retired[local]) return;
    const other = fx.other >= 0 ? this.localOf(fx.other) : -1;
    // A contact with this machine's own boat was felt (and played) here.
    if ((fx.kind === KIND_AEGIS || fx.kind === KIND_COLLIDE) && other >= 0 && this.owns(other)) return;
    const behind = this.completed - fx.tick;
    if (behind > FX_STALE) return;
    // The boat has moved on since: keep the effect with it.
    const v = this.sim.boats[local]!.velocity;
    const ahead = clamp(behind / 120, 0, 0.3);
    this.fxAt.x = fx.x + v.x * ahead;
    this.fxAt.y = fx.y;
    this.fxAt.z = fx.z + v.z * ahead;
    bus.emit(type, local, fx.value, this.fxAt, fx.value2, other);
  }

  // ───────────────────────── sending ─────────────────────────

  private sendStates(tick: number): void {
    this.lastSent = tick;
    this.awayDirty = false;
    const count = this.sendIds.length;
    if (count === 0) return; // the authority of a race whose twelve boats are all players: nothing of its own to send
    writeHeader(this.stateView, MSG.STATE, count, this.raceId);
    for (let k = 0; k < count; k++) {
      const local = this.sendIds[k]!;
      const p = this.session.progress[local]!;
      boatToRecord(
        this.sim.boats[local]!, this.slotOf(local), this.teleports[local]!, tick, p.distance, p.lap, this.away,
        this.record,
      );
      writeRecord(this.stateView, k, this.record);
    }
    this.outbox.binary(this.stateBytes, true);
  }

  private sendEffects(): void {
    for (let from = 0; from < this.fxCount; from += FX_MAX) {
      const count = Math.min(FX_MAX, this.fxCount - from);
      writeHeader(this.fxView, MSG.FX, count, this.raceId);
      for (let k = 0; k < count; k++) writeFx(this.fxView, k, this.fxQueue[from + k]!);
      this.outbox.binary(this.fxViews[count - 1]!, true);
    }
    this.fxCount = 0;
  }

  // ───────────────────────── helpers ─────────────────────────

  private limitResets(input: BoatInput): void {
    if (this.session.phase === 'grid' || this.session.phase === 'countdown') return;
    const i = this.resetCount % RESETS_PER_WINDOW;
    if (this.completed - this.resetTicks[i]! < RESET_WINDOW) {
      input.reset = false;
      return;
    }
    this.resetTicks[i] = this.completed;
    this.resetCount++;
  }

  /** No owned hull overlaps this one: the same capsules, in the plane, as the pair solver's. */
  private clearOfOwned(b: ExternalBody): boolean {
    const a = b.state;
    for (let k = 0; k < this.sendIds.length; k++) {
      const local = this.sendIds[k]!;
      const o = this.sim.boats[local]!;
      if (Math.abs(a.position.y - o.position.y) >= 1.8) continue;
      const need = this.radius[b.id]! + this.radius[local]! + CLEAR_MARGIN_M;
      const reach = need + this.halfSpan[b.id]! + this.halfSpan[local]!;
      const dx = a.position.x - o.position.x;
      const dz = a.position.z - o.position.z;
      if (dx * dx + dz * dz >= reach * reach) continue;
      // Points along each hull axis: dense enough for capsules this short.
      for (let i = -AXIS_STEPS; i <= AXIS_STEPS; i++) {
        const along = (i / AXIS_STEPS) * this.halfSpan[b.id]!;
        const px = a.position.x + forwardX(a.quaternion) * along;
        const pz = a.position.z + forwardZ(a.quaternion) * along;
        const fx = forwardX(o.quaternion);
        const fz = forwardZ(o.quaternion);
        const h = fx * fx + fz * fz || 1;
        const t = clamp(((px - o.position.x) * fx + (pz - o.position.z) * fz) / h, -this.halfSpan[local]!, this.halfSpan[local]!);
        const ex = px - o.position.x - fx * t;
        const ez = pz - o.position.z - fz * t;
        if (ex * ex + ez * ez < need * need) return false;
      }
    }
    return true;
  }
}
