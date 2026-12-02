/**
 * What the server believes of what a player says. It cannot simulate a human's boat, so it holds every report to what
 * is physically possible: movement and progress over time (from the grid at GO), and claims, contacts and finishes
 * against where the boats were at the time they are about.
 *
 * Every allowance is a leaky bucket or a fixed window measured in race ticks. None is renewed per message, so sending
 * more often buys nothing. A refused report changes nothing, and because allowances grow with the ticks since the
 * last accepted state, an honest client recovers on its own after a gap.
 */
import { GO_TICK, RACE_CAP_S } from '../protocol/constants';
import type { ClaimKind } from '../protocol/messages';
import { FLAG, REC } from '../protocol/wire';
import { PositionHistory, type Sample } from './history';
import { leak } from './limits';
import type { GridStart, Point } from './trackFacts';

export const TICKS_PER_SECOND = 120;
/** The fastest a boat can move, m/s: the wire format cannot carry more. */
export const TOP_SPEED = 175;

export const MOVE = {
  tickLead: 60, // ticks a state may run ahead of the server's clock
  preGoRadius: 8, // m from the grid position before GO, while boats are frozen
  startHeight: 20, // m between the track's base surface at the grid and the boat's real height on the water
  /**
   * m, once over any window. The spec's 8 would refuse honest players: wall containment snaps a hull back inside in a
   * single tick, by up to 25 m where its course cursor changes branch (measured in AI races on Solaris and Ironvale;
   * tests/net.room.honest.test.ts holds every online course to this and the limits below).
   */
  pathSlack: 40,
  jumpSlack: 150, // m of teleport (reset) displacement available at once: resets go back to the channel centreline
  jumpRate: 15, // m/s at which that allowance returns
  teleports: 4,
  teleportTicks: 240,
  distanceRate: 350, // m/s: a shortcut advances race distance faster than the boat moves
  distanceSlack: 60,
  /**
   * Over longer windows race distance may not outrun the top speed by more than this. It is the floor of the course's
   * own allowance (Allowance.paceSlack, derived from its routes by trackFacts.deriveAllowance), which is higher only
   * where a chain of routes needs it.
   */
  sustainedSlack: 400,
  backSlack: 60, // m the reported distance may sit below the highest accepted
} as const;

/**
 * What the checks let one course's boats credit beyond what they drive, derived from its routes (the shortcuts that
 * credit more race distance than they take driving) by trackFacts.deriveAllowance. Where nothing is given the numbers
 * are the ones every course had before the routes of a course could be derived from, so such a course is judged exactly
 * as it was.
 */
export interface Allowance {
  /** m: how far race distance may run ahead of TOP_SPEED over any window (MOVE.sustainedSlack or more). */
  readonly paceSlack: number;
  /** m/s and m: the fastest race distance may be gained (MOVE.distanceRate, MOVE.distanceSlack). */
  readonly distanceRate: number;
  readonly distanceSlack: number;
  /** m: the most one lap's chain of routes credits above what it drives. 0 where the course has none. */
  readonly lapSkip: number;
  /**
   * m: the most race distance a boat standing at `distance` (race metres) can still be credited above what it drives
   * before it has finished `laps` laps. 0 where the course has no routes ahead of it.
   */
  skipAhead(distance: number, laps: number): number;
}

export const DEFAULT_ALLOWANCE: Allowance = Object.freeze({
  paceSlack: MOVE.sustainedSlack,
  distanceRate: MOVE.distanceRate,
  distanceSlack: MOVE.distanceSlack,
  lapSkip: 0,
  skipAhead: () => 0,
});

export const CLAIM = {
  radius: 60, // m between the item and the claimant
  nearTicks: 62, // a state this close in time to the claim is compared with directly
  maxAgeTicks: 7200,
  repeatTicks: 600, // no item can be used twice within 5 s: the fastest respawn takes 12
  chainSlack: 120, // m by which successive claims inside one gap in the states may outrun the top speed
  gapMax: 64, // claims accepted within one gap
  waitingMax: 64,
  waitingMs: 15_000,
} as const;

export const CONTACT = {
  pastTicks: 240,
  leadTicks: 60,
  radius: 15, // m between a boat and the contact point
  gapTicks: 60, // no state within 0.5 s of the contact: refused
  senderGapSeconds: 0.25, // the most uncertainty about the sender that widens its radius
  targetGapSeconds: 0.4, // a target's states trail by its latency
  interpolateTicks: 120,
  aegisTicks: 120,
  maxDeltaV: 12, // m/s, of the horizontal vector and not of each part
  waitingMax: 4, // smashes per attacker held for the state that shows its Aegis
  waitingMs: 500,
} as const;

export const FINISH = {
  minSeconds: 10,
  futureSlack: 0.25,
  earlySlack: 0.5,
  settleTicks: 6,
  shortSlack: 5, // m
} as const;

export const raceSeconds = (tick: number): number => (tick - GO_TICK) / TICKS_PER_SECOND;
/** Seconds in which a boat could have moved between two ticks, in either order: nothing moves before GO. */
const drivingSeconds = (a: number, b: number): number =>
  Math.abs(Math.max(a, GO_TICK) - Math.max(b, GO_TICK)) / TICKS_PER_SECOND;

const distance3 = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// ───────────────────────── movement and progress ─────────────────────────

export type StateFault = 'order' | 'future' | 'branch' | 'start' | 'teleports' | 'speed' | 'jump' | 'distance' | 'pace';

/** One slot's accepted movement. Seeded from the grid, so even the first report has something to be checked against. */
export class SlotTracker {
  readonly history = new PositionHistory();
  /** Race seconds and distance of the newest accepted state that did not claim to have finished. */
  unfinishedSeconds = 0;
  unfinishedDistance = 0;
  /** The course's allowances: the grid position carries them (trackFacts), a grid without them gets the defaults. */
  readonly allowance: Allowance;
  private grid: GridStart;
  private fresh = true;
  private tick = -1;
  private teleport = 0;
  private highDistance = 0;
  private pathExcess = 0;
  private jumpExcess = 0;
  private distanceExcess = 0;
  private paceExcess = 0;
  private readonly teleportTicks = new Float64Array(MOVE.teleports).fill(-Infinity);
  private teleportCount = 0;

  constructor(grid: GridStart) {
    this.grid = grid;
    this.allowance = grid.allowance ?? DEFAULT_ALLOWANCE;
    this.highDistance = grid.distance;
    this.unfinishedDistance = grid.distance;
    this.history.start(grid.x, grid.y, grid.z, grid.distance);
  }

  /** The furthest race distance accepted, counted from the grid position. */
  get raced(): number {
    return this.highDistance - this.grid.distance;
  }

  /**
   * Applies a human's STATE record (already decoded) if it is possible. Returns null, or why it was refused, in which
   * case nothing has changed.
   */
  accept(record: Float64Array, serverTick: number, branchCount: number): StateFault | null {
    const tick = record[REC.TICK]!;
    if (tick <= this.tick) return 'order';
    if (tick > serverTick + MOVE.tickLead) return 'future';
    if (record[REC.BRANCH]! >= branchCount) return 'branch';
    const x = record[REC.X]!;
    const y = record[REC.Y]!;
    const z = record[REC.Z]!;
    const distance = record[REC.DIST]!;
    const teleport = record[REC.TELEPORT]!;
    const jumped = teleport !== this.teleport;
    if (jumped && tick - this.teleportTicks[this.teleportCount % MOVE.teleports]! < MOVE.teleportTicks) {
      return 'teleports';
    }

    const seconds = drivingSeconds(tick, this.tick);
    const last = this.history.latest();
    let pathExcess = this.pathExcess;
    let jumpExcess = this.jumpExcess;
    if (tick <= GO_TICK) {
      if (Math.hypot(x - this.grid.x, z - this.grid.z) > MOVE.preGoRadius) return 'start';
      if (Math.abs(y - this.grid.y) > MOVE.startHeight) return 'start';
    } else {
      // The grid pose knows the base water level, not the boat's height, so the first report is compared level.
      if (this.fresh && Math.abs(y - last.y) > MOVE.startHeight) return 'start';
      const moved = Math.hypot(x - last.x, this.fresh ? 0 : y - last.y, z - last.z);
      // A teleport may cover ordinary travel at top speed; what is beyond that comes from the jump allowance.
      const travelled = jumped ? Math.min(moved, TOP_SPEED * seconds) : moved;
      pathExcess = leak(pathExcess, travelled, TOP_SPEED, seconds);
      if (pathExcess > MOVE.pathSlack) return 'speed';
      jumpExcess = leak(jumpExcess, moved - travelled, MOVE.jumpRate, seconds);
      if (jumpExcess > MOVE.jumpSlack) return 'jump';
    }

    // Progress is capped the same way whether or not the boat teleported.
    if (distance < this.highDistance - MOVE.backSlack) return 'distance';
    const advance = Math.max(0, distance - this.highDistance);
    const allowed = this.allowance;
    const distanceExcess = leak(this.distanceExcess, advance, allowed.distanceRate, seconds);
    if (distanceExcess > allowed.distanceSlack) return 'distance';
    const paceExcess = leak(this.paceExcess, advance, TOP_SPEED, seconds);
    if (paceExcess > allowed.paceSlack) return 'pace';

    this.fresh = false;
    this.tick = tick;
    this.teleport = teleport;
    if (jumped) this.teleportTicks[this.teleportCount++ % MOVE.teleports] = tick;
    this.pathExcess = pathExcess;
    this.jumpExcess = jumpExcess;
    this.distanceExcess = distanceExcess;
    this.paceExcess = paceExcess;
    this.highDistance = Math.max(this.highDistance, distance);
    const flags = record[REC.FLAGS]!;
    if ((flags & FLAG.FINISHED) === 0) {
      this.unfinishedSeconds = Math.max(0, raceSeconds(tick));
      this.unfinishedDistance = distance;
    }
    this.history.add({ tick, x, y, z, distance, flags });
    return null;
  }

  /** Records a state from the authority, which needs no checking. */
  trust(record: Float64Array): void {
    this.history.add({
      tick: record[REC.TICK]!, x: record[REC.X]!, y: record[REC.Y]!, z: record[REC.Z]!,
      distance: record[REC.DIST]!, flags: record[REC.FLAGS]!,
    });
  }
}

// ───────────────────────── claims ─────────────────────────

export type ClaimVerdict = 'accept' | 'refuse' | 'wait';

/** The claims accepted so far inside the latest gap in a slot's states (a stall or a reconnect). */
export class ClaimGap {
  private tick = -1; // of the newest claim accepted through a gap
  private at: Point = { x: 0, y: 0, z: 0 };
  private excess = 0;
  private count = 0;

  /**
   * The claims inside one gap must form a path one boat could have driven, in order. A new path starts only when a
   * state lies between the previous claim and this one, and there is no way back to an earlier moment: otherwise
   * alternating between two gaps would start a fresh path with every claim. A refused claim changes nothing.
   */
  extend(start: Sample, item: Point, tick: number): boolean {
    if (tick < this.tick) return false;
    const later = start.tick > this.tick;
    const from = later ? start : this.at;
    const fromTick = later ? start.tick : this.tick;
    const count = later ? 0 : this.count;
    if (count >= CLAIM.gapMax) return false;
    const excess = leak(later ? 0 : this.excess, distance3(from, item), TOP_SPEED, drivingSeconds(tick, fromTick));
    if (excess > CLAIM.chainSlack) return false;
    this.excess = excess;
    this.tick = tick;
    this.at = { x: item.x, y: item.y, z: item.z };
    this.count = count + 1;
    return true;
  }
}

/** Whether the boat sampled here could have been within claim range of the item at `tick`. */
const reaches = (sample: Sample, item: Point, tick: number): boolean =>
  distance3(sample, item) <= CLAIM.radius + TOP_SPEED * drivingSeconds(sample.tick, tick);

/**
 * Was the claimant near the item at the claim's tick? With a state close to that tick the answer is immediate. Inside
 * a gap in the states the item must be reachable from both sides of the gap, and the gap's claims from one another;
 * until a state from after the claim's tick arrives there is no far side, so the claim waits.
 */
export function judgeClaim(history: PositionHistory, gap: ClaimGap, item: Point, tick: number): ClaimVerdict {
  const before = history.before(tick);
  const after = history.after(tick);
  const back = tick - before.tick;
  const ahead = after ? after.tick - tick : Infinity;
  if (Math.min(back, ahead) <= CLAIM.nearTicks) {
    const near = back <= ahead ? before : after!;
    return reaches(near, item, tick) ? 'accept' : 'refuse';
  }
  if (!after) return 'wait';
  if (!reaches(before, item, tick) || !reaches(after, item, tick)) return 'refuse';
  return gap.extend(before, item, tick) ? 'accept' : 'refuse';
}

export interface WaitingClaim { kind: ClaimKind; index: number; tick: number; expiresAt: number }

const KIND_OFFSET: Record<ClaimKind, number> = { pickup: 0, break: 256, hazard: 512 };

/** One player's claim bookkeeping: fixed memory. */
export class ClaimBook {
  readonly gap = new ClaimGap();
  waiting: WaitingClaim[] = [];
  /** Tick of the last accepted claim of each item. */
  private readonly accepted = new Int32Array(768).fill(-1_000_000);

  /**
   * Whether this claim is older than the item's last accepted one, too soon after it, or too close to one that is
   * waiting. Accepted claims of one item only move forward: with just the last tick remembered, "far enough either
   * way" would let two ticks far apart be used in turn for ever. An honest client sends, and replays, its claims in
   * the order they happened.
   */
  repeats(kind: ClaimKind, index: number, tick: number): boolean {
    return tick - this.accepted[KIND_OFFSET[kind] + index]! < CLAIM.repeatTicks
      || this.waiting.some((w) => w.kind === kind && w.index === index && Math.abs(tick - w.tick) < CLAIM.repeatTicks);
  }

  mark(kind: ClaimKind, index: number, tick: number): void {
    this.accepted[KIND_OFFSET[kind] + index] = tick;
  }

  wait(claim: WaitingClaim): void {
    if (this.waiting.length < CLAIM.waitingMax) this.waiting.push(claim);
  }
}

export const claimTickAllowed = (tick: number, serverTick: number): boolean =>
  tick >= Math.max(GO_TICK, serverTick - CLAIM.maxAgeTicks) && tick <= serverTick + MOVE.tickLead;

// ───────────────────────── contacts ─────────────────────────

export type ContactFault = 'window' | 'sender' | 'target' | 'away' | 'aegis';

function wasNear(history: PositionHistory, tick: number, point: Point, gapSeconds: number): boolean {
  const p = history.at(tick, CONTACT.interpolateTicks);
  if (p.gap > CONTACT.gapTicks) return false;
  return distance3(p, point) <= CONTACT.radius + TOP_SPEED * Math.min(p.gap / TICKS_PER_SECOND, gapSeconds);
}

/**
 * A smash or bump: recent, between two boats that were both at the contact point, neither of them a ghost. 'wait':
 * everything else holds, but Aegis can switch on in the very tick of the hit, and a hit is sent before the state of
 * its tick, so judge again once the attacker's states have reached it.
 */
export function judgeContact(
  sender: PositionHistory, target: PositionHistory, data: Point & { tick: number }, serverTick: number,
  smash: boolean,
): ContactFault | 'wait' | null {
  const { tick } = data;
  if (tick < Math.max(GO_TICK, serverTick - CONTACT.pastTicks) || tick > serverTick + CONTACT.leadTicks) {
    return 'window';
  }
  if ((sender.latest().flags & FLAG.AWAY) !== 0 || (target.latest().flags & FLAG.AWAY) !== 0) return 'away';
  if (!wasNear(sender, tick, data, CONTACT.senderGapSeconds)) return 'sender';
  if (!wasNear(target, tick, data, CONTACT.targetGapSeconds)) return 'target';
  if (smash && sender.every((s) => (s.flags & FLAG.AEGIS) === 0 || Math.abs(s.tick - tick) > CONTACT.aegisTicks)) {
    return sender.latest().tick < tick ? 'wait' : 'aegis';
  }
  return null;
}

// ───────────────────────── finish ─────────────────────────

export type FinishFault = 'short' | 'lap' | 'future' | 'late' | 'unreachable' | 'contradicted';

export interface FinishClaim {
  time: number;
  best: number;
  raceNow: number; // race seconds on the server's clock
  deadline: number; // race seconds, 0 none
  laps: number;
  lapLength: number;
}

export function judgeFinish(tracker: SlotTracker, claim: FinishClaim): FinishFault | null {
  const { time, best, raceNow, deadline, laps, lapLength } = claim;
  const total = laps * lapLength;
  const allowance = tracker.allowance;
  if (time < FINISH.minSeconds) return 'short';
  // A lap can credit the course's best chain of routes, or the pace slack if that is more, without being driven.
  const fastestLap = Math.max(
    0, (lapLength - Math.max(allowance.paceSlack, allowance.lapSkip)) / TOP_SPEED - FINISH.earlySlack,
  );
  if (!(best > 0) || best > time || best < fastestLap) return 'lap';
  if (time > raceNow + FINISH.futureSlack) return 'future';
  if (time > RACE_CAP_S || (deadline > 0 && time > deadline)) return 'late';

  /**
   * The earliest a boat that was `at` metres along at `seconds` could reach the line: it still has to drive all of the
   * way, except for what the routes ahead of it credit without driving (a route that ends near the line is why).
   */
  const earliest = (seconds: number, at: number): number =>
    seconds + Math.max(0, total - at - allowance.skipAhead(at, laps)) / TOP_SPEED - FINISH.earlySlack;
  if (time < earliest(tracker.unfinishedSeconds, tracker.unfinishedDistance)) return 'unreachable';

  const finishTick = GO_TICK + time * TICKS_PER_SECOND;
  if (!tracker.history.every((s) => s.tick > finishTick || time >= earliest(Math.max(0, raceSeconds(s.tick)), s.distance))) {
    return 'unreachable';
  }
  // A finished boat's distance stays past the line, so a later state short of it contradicts the claimed time.
  if (!tracker.history.every((s) => s.tick <= finishTick + FINISH.settleTicks || s.distance >= total - FINISH.shortSlack)) {
    return 'contradicted';
  }
  return null;
}
