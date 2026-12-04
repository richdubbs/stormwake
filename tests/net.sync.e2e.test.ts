/**
 * Whole online races through the real host room and race authority (see net.sync.harness.ts): two players and ten AI.
 * What is checked is what would break an evening: the host accepting what the clients send, both screens agreeing on
 * results, world state and catastrophes, and the proxies staying close to the real boats.
 *
 * THE RIDE (Synesthesia Rapids, nine hidden routes, AC-26). Rivals never take a hidden route, so on this course one
 * client is a scripted pilot: it flies the heart ramp into the Heart Chamber (E), turns from it into the Pearl (F) and
 * smashes the membrane on the way, on lap 1; the AI that drives everything else makes the lap-2 catastrophes fall
 * (The Drop at s 2650 opens the Organ Pipes, the lotus bloom at s 4566 opens the Lotus Crown: two catastrophes in one
 * race, carried by index). Then every screen (the host's client, the friend's client and the host's authority) must
 * agree on the branches that boat was on, its laps, both catastrophes, the broken membrane and the open routes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Autopilot } from '../src/app/Autopilot';
import { beatRampHeight } from '../src/core/beatClock';
import type { GameEvent } from '../src/core/EventBus';
import { wrapDelta } from '../src/core/math';
import { KT, createBoatInput, type BoatInput, type PlayableTrackId, type RampDef, type TrackLayout } from '../src/core/types';
import type { RaceSession } from '../src/game/RaceSession';
import type { NetSimulation } from '../src/net/contracts';
import { HAZARD_SPENT } from '../src/physics/world/hazards';
import type { Rig } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { RIDE_ROUTE_BRANCH } from '../src/tracks/layouts/ride/routes';
import { nearestNodeS, steerFor } from '../src/tracks/layouts/ride/routeBuild';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { GO_TICK } from '../src/net/protocol/constants';
import { createNetWorld, type NetPlayer } from './net.sync.harness';
import { activeNewCourseIds } from './support/courses';

const quantile = (values: number[], q: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
};

// ───────────────────────── the ride: a client that takes E, then F ─────────────────────────

type TourStage = 'ai' | 'regulate' | 'approach' | 'heart' | 'pearl' | 'heartAgain' | 'out' | 'done';

/**
 * The player's boat of one client, flown by a script over the heart ramp into the Heart Chamber and out of it into the Pearl.
 * The AI (the Autopilot it extends) drives everything else, and is asked every tick, so it is ready the moment the script ends.
 *
 *  - From 800 m before the ramp the AI steers and the script sets the speed: slow enough, then a run of the last 220 m at about
 *    85 kt, timed so that the boat crosses the ramp in the middle of the stretch of the song in which it stands at full height
 *    (the heart beats: tests/ride-routes.test.ts measures the lock). It runs in the lane at u +27 and over the last 100 m
 *    lines up with the ramp, which is turned out toward the heart: it then flies along the Chamber and comes down in its
 *    middle, from where the Pearl's membrane can be reached. No Surge Vault: on a standing ramp it throws the hull over the
 *    whole Chamber.
 *  - 300 m before the ramp the script takes the wheel (pure pursuit).
 *  - In the Chamber it follows the route, turns into the Pearl 12 m in (the membrane breaks as it goes through), leaves the
 *    Pearl where it rejoins, follows the Chamber out, and stays on the main loop's left for 120 m, clear of the Mirror World's
 *    doorway, before the AI takes over.
 *  - A tour that never reached the Pearl tries again on the next lap, up to `lastLap`.
 */
class HeartTour extends Autopilot {
  stage: TourStage = 'ai';
  readonly log: string[] = [];
  /** Branches this boat has been on, each once in a row, in order. */
  readonly visited: number[] = [];
  attempts = 0;
  private readonly out = createBoatInput();
  private readonly rig: Rig;
  private readonly heart = RIDE_ROUTE_BRANCH.heart;
  private readonly pearl = RIDE_ROUTE_BRANCH.pearl;
  private readonly ramp: RampDef;
  private readonly exitS: number;
  private readonly L: number;
  private s = 0;
  private target = -1;
  private onPearl = false;

  constructor(
    private readonly flight: RaceSession, layout: TrackLayout, private readonly course: TrackSpline,
    private lap: number, private readonly lastLap: number,
  ) {
    super(flight, layout, course);
    this.rig = { boats: flight.sim.boats, spline: course, inputs: [this.out] } as unknown as Rig;
    this.ramp = layout.ramps.find((r) => r.branch === 0 && r.beat !== undefined && r.u > 10)!;
    this.exitS = course.branchInfo(this.heart).exitMainS;
    this.L = course.mainLength;
  }

  /** Did the boat get onto the Pearl? */
  get reachedPearl(): boolean {
    return this.visited.includes(this.pearl);
  }

  private go(stage: TourStage, why: string): void {
    const b = this.flight.sim.boats[0]!;
    this.log.push(`${this.flight.sim.time.toFixed(1)} s ${this.stage} to ${stage}: ${why}, b${b.cursor.branch}@${b.cursor.s.toFixed(0)} at ${(b.speed / KT).toFixed(0)} kt`);
    this.stage = stage;
  }

  /** The earliest time in [t0, t1] at which the ramp stands for 0.15 s either side (a pump of the bass sags it by 0.12), plus 1.5 s: the middle of that stretch. */
  private standing(t0: number, t1: number): number {
    for (let t = t0; t <= t1; t += 0.05) {
      let low = Infinity;
      for (let k = -3; k <= 3; k++) low = Math.min(low, beatRampHeight(this.ramp, t + k * 0.05));
      if (low >= this.ramp.height - 0.31) return t + 1.5;
    }
    return -1;
  }

  /** The tour is over: another attempt on the next lap if the Pearl was not reached. */
  private finishTour(why: string): void {
    if (!this.reachedPearl && this.lap < this.lastLap) {
      this.attempts++;
      this.lap++;
      this.onPearl = false;
      this.go('ai', `${why}: the Pearl was not reached, tries again on lap ${this.lap}`);
    } else {
      this.go('done', why);
    }
  }

  override drive(dt: number): BoatInput {
    const base = super.drive(dt);
    const sim = this.flight.sim;
    const b = sim.boats[0]!;
    const cur = b.cursor;
    const sp = this.course;
    const out = this.out;
    if (this.visited[this.visited.length - 1] !== cur.branch && cur.branch >= 0) this.visited.push(cur.branch);
    out.boost = false;
    out.jump = false;
    out.reset = false;
    out.pitch = 0;
    const look = 12 + b.speed * 0.5;
    switch (this.stage) {
      case 'ai': {
        const d = wrapDelta(this.ramp.s, cur.mainS, this.L);
        if (this.flight.progress[0]!.lap === this.lap && cur.branch === 0 && d > 0 && d < 800) {
          this.target = -1;
          this.go('regulate', 'on the way to the heart ramp');
        }
        return base;
      }
      case 'regulate':
      case 'approach': {
        const d = wrapDelta(this.ramp.s, cur.mainS, this.L);
        if (cur.branch === this.heart) { this.s = 0; this.go('heart', 'over the ramp and in'); break; }
        if ((d < -40 && !b.airborne) || d < -150 || cur.branch !== 0) {
          this.finishTour(`missed the ledge (${d.toFixed(0)} m past the ramp)`);
          return base;
        }
        // The speed that takes the boat over the ramp while it stands: slow (30 to 50 m/s) until 220 m before it, then a run at 46 m/s.
        const final = 220;
        const tail = final / ((46 + 40) / 2);
        let v = 46;
        if (d > final) {
          const tFast = (d - final) / 50 + tail;
          const tSlow = (d - final) / 30 + tail;
          if (this.target < 0 || sim.time + tFast > this.target + 0.3 || sim.time + tSlow < this.target - 0.3) {
            this.target = this.standing(sim.time + tFast, sim.time + tSlow);
          }
          v = this.target > 0 ? Math.max(30, Math.min(50, (d - final) / Math.max(0.2, this.target - sim.time - tail))) : 30;
        }
        if (this.stage === 'regulate' && d <= 300) this.go('approach', 'takes the wheel');
        if (this.stage === 'regulate') {
          base.boost = false;
          base.jump = false;
          base.throttle = b.speed < v ? 1 : 0;
          base.brake = b.speed > v + 3 ? 0.7 : 0;
          return base;
        }
        // the ramp is turned out toward the heart: over the last 100 m the boat lines up with it, as a person who sees it does,
        // so that it flies along the Chamber and comes down in its middle
        const slant = Math.tan(((this.ramp.yawDeg ?? 0) * Math.PI) / 180);
        const lane = d < 100 ? this.ramp.u + (cur.mainS + look - this.ramp.s) * slant : this.ramp.u + 3;
        steerFor(this.rig, 0, cur.mainS + look, lane, v / KT, 3);
        return out;
      }
      case 'heart': {
        const len = sp.length(this.heart);
        if (cur.branch !== this.heart) { this.go(cur.branch === 0 ? 'out' : 'done', 'left the Chamber'); return base; }
        this.s = nearestNodeS(sp, this.heart, b.position, Math.max(0, this.s - 10), this.s + 45);
        if (this.s > len * 0.045) { this.s = 0; this.go('pearl', 'turns into the Pearl'); }
        steerFor(this.rig, this.heart, this.s + look, 0, 70);
        return out;
      }
      case 'pearl': {
        const len = sp.length(this.pearl);
        this.s = nearestNodeS(sp, this.pearl, b.position, Math.max(0, this.s - 10), this.s + 45);
        if (cur.branch === this.pearl) this.onPearl = true;
        if (this.s > len - 8 || (this.onPearl && cur.branch === this.heart && this.s > len * 0.5)) { this.s = 0; this.go('heartAgain', 'back in the Chamber'); }
        else if (!this.onPearl && cur.branch === this.heart && this.s > len * 0.6) { this.s = 0; this.go('heartAgain', 'never got onto the Pearl'); }
        steerFor(this.rig, this.pearl, this.s + look, 0, 70);
        return out;
      }
      case 'heartAgain': {
        if (cur.branch === 0) { this.go('out', 'on the main loop'); return base; }
        const len = sp.length(this.heart);
        this.s = nearestNodeS(sp, this.heart, b.position, Math.max(this.s - 10, len * 0.5), len);
        steerFor(this.rig, this.heart, this.s + look, 0, 70);
        return out;
      }
      case 'out': {
        if (wrapDelta(cur.mainS, this.exitS, this.L) > 120) { this.finishTour('clear of the Chamber'); return base; }
        steerFor(this.rig, 0, cur.mainS + look, -8, 80);
        return out;
      }
      default:
        return base;
    }
    return out;
  }
}

/** The branch a boat is on, as a list of (tick, branch) changes: where a screen sees a boat go. */
class BranchTrail {
  readonly changes: [tick: number, branch: number][] = [];
  see(tick: number, branch: number): void {
    const last = this.changes[this.changes.length - 1];
    if (!last || last[1] !== branch) this.changes.push([tick, branch]);
  }

  /** The branches the boat stayed on for at least `minTicks` (a blink of a handover is not a visit), each once in a row. */
  visits(minTicks: number, endTick: number): [tick: number, branch: number][] {
    const out: [number, number][] = [];
    this.changes.forEach(([tick, branch], i) => {
      const until = this.changes[i + 1]?.[0] ?? endTick;
      if (until - tick < minTicks) return;
      if (out.length === 0 || out[out.length - 1]![1] !== branch) out.push([tick, branch]);
    });
    return out;
  }
}

/** What a ride race records on the side. */
interface RideTrack {
  tour: HeartTour;
  /** The friend's boat as each screen sees it: 0 the friend's own, 1 the host's client, 2 the host's authority. */
  trails: [BranchTrail, BranchTrail, BranchTrail];
  /** First sim second at which each screen held the membrane of the Pearl broken (confirmed, not provisional). */
  membraneBroke: [number, number, number];
  membrane: number;
}

function race(track: PlayableTrackId, laps: number, delayMs: number, jitterMs: number, ride = false) {
  const net = createNetWorld({ delayMs, jitterMs });
  const host = net.player('Hosty', true, 0);
  const guest = net.player('Friend', false, 123_456);
  net.startRace(track, laps, host, guest);
  const players: NetPlayer[] = [host, guest];
  let rideTrack: RideTrack | null = null;
  if (ride) {
    const layout = getTrackLayout(track);
    const course = new TrackSpline(layout.branches);
    // the friend flies the tour on lap 1, and tries once more on lap 2 if it misses
    const tour = new HeartTour(guest.peer!.session as RaceSession, layout, course, 1, laps);
    guest.autopilot = tour;
    const membrane = layout.destructibles.findIndex((d) => d.branch === RIDE_ROUTE_BRANCH.heart);
    rideTrack = {
      tour, trails: [new BranchTrail(), new BranchTrail(), new BranchTrail()], membraneBroke: [NaN, NaN, NaN], membrane,
    };
  }
  // Each player's own boat at every tick, to measure the other's proxy of it against.
  const own = players.map(() => new Map<number, [number, number, number]>());
  const errors: number[] = [];
  const impacts = new Map<string, number>();
  const seenTick = [0, 0];
  // Respawns: when each prop came back, per screen (index 2 is the host's authority), in sim seconds.
  const returns: Map<string, number>[] = [new Map(), new Map(), new Map()];
  const used: Uint8Array[] = [];
  const watchProps = (k: number, sim: NetSimulation): void => {
    const world = sim.world;
    const n = world.destroyed.length;
    const before = (used[k] ??= new Uint8Array(n + world.hazardReadyAt.length));
    for (let i = 0; i < before.length; i++) {
      const now = i < n
        ? (world.destroyed[i] === 1 && !sim.isProvisionalBreak(i) ? 1 : 0)
        : (world.hazardReadyAt[i - n]! - sim.time >= HAZARD_SPENT / 2 ? 1 : 0);
      // A provisional break that is undone is not a respawn: only confirmed ones are watched.
      if (before[i] === 1 && now === 0) returns[k]!.set(i < n ? `barricade ${i}` : `drum ${i - n}`, sim.time);
      before[i] = now;
    }
  };
  let seenAuthority = 0;
  /** The ride: the friend's boat on each screen (its branch, and the membrane of the Pearl). */
  const watchRide = (k: number, sim: NetSimulation, tick: number, who: number): void => {
    const t = rideTrack;
    if (!t || guest.slot < 0) return;
    t.trails[k]!.see(tick, sim.boats[who]!.cursor.branch);
    if (Number.isNaN(t.membraneBroke[k]!) && sim.world.destroyed[t.membrane] === 1 && !sim.isProvisionalBreak(t.membrane)) {
      t.membraneBroke[k] = sim.time;
    }
  };
  const sample = (): void => {
    const authority = net.authorities[0];
    if (authority && authority.peer.tick > 0) {
      watchProps(2, authority.peer.sim);
      if (rideTrack && authority.peer.tick !== seenAuthority) {
        seenAuthority = authority.peer.tick;
        watchRide(2, authority.peer.sim, authority.peer.tick, authority.peer.localOf(guest.slot));
      }
    }
    players.forEach((p, k) => {
      const peer = p.peer;
      if (!peer || peer.tick === seenTick[k]) return;
      seenTick[k] = peer.tick;
      watchProps(k, peer.sim);
      const b = peer.sim.boats[0]!;
      // the friend's boat: its own screen (index 0) and the host's client's view of it (index 1)
      if (rideTrack) watchRide(k === 1 ? 0 : 1, peer.sim, peer.tick, k === 1 ? 0 : peer.localOf(guest.slot));
      own[k]!.set(peer.tick, [b.position.x, b.position.y, b.position.z]);
      const other = players[1 - k]!;
      const truth = own[1 - k]!.get(peer.tick);
      if (truth && other.slot >= 0 && peer.tick > 600 && !b.finished) {
        const proxy = peer.sim.boats[peer.localOf(other.slot)]!;
        errors.push(Math.hypot(proxy.position.x - truth[0], proxy.position.z - truth[2]));
      }
      peer.sim.world.catastrophes.forEach((c, i) => {
        if (c.phase === 2 && !impacts.has(`${k}:${i}`)) impacts.set(`${k}:${i}`, Math.round(c.impactAt * 1e6));
      });
    });
  };
  // Until both screens have the official results.
  for (let s = 0; s < 640 && !(host.results && guest.results); s++) net.run(1000, sample);
  return { net, players, errors, impacts, returns, sample, ride: rideTrack };
}

/**
 * Ticks (7 s) without a player's own boat knocking down a prop or a drum before the screens are compared. The boats are
 * still moving when the results come out, and the room takes no claim after that: the screen that did it holds it broken
 * until the host's ledgers put it back, which they do once it is 3 s old and the boat is clear of it.
 */
const QUIET_TICKS = 840;

/** Let the boats coast to rest so every claim and ledger arrives, then compare each screen's course with the host's. */
function worldsAgree(net: ReturnType<typeof createNetWorld>, players: NetPlayer[]): string[] {
  for (const p of players) p.driving = false;
  net.run(9000);
  const knockedLately = (p: NetPlayer): boolean =>
    p.sent.claims.some(([kind, , tick]) => kind !== 'pickup' && tick > p.peer!.sim.time * 120 - QUIET_TICKS);
  for (let s = 0; s < 30 && players.some(knockedLately); s++) net.run(1000);
  const authority = net.authorities[0]!.peer.sim;
  const out: string[] = [];
  const spent = (ready: number, time: number): boolean => ready - time >= HAZARD_SPENT / 2;
  for (const p of players) {
    const sim = p.peer!.sim;
    authority.world.destroyed.forEach((d, i) => {
      if (!authority.isProvisionalBreak(i) && !sim.isProvisionalBreak(i) && sim.world.destroyed[i] !== d) {
        out.push(`${p.name}: barricade ${i} is ${sim.world.destroyed[i]} but the host has ${d}`);
      }
    });
    authority.world.hazardReadyAt.forEach((ready, i) => {
      if (spent(ready, authority.time) !== spent(sim.world.hazardReadyAt[i]!, sim.time)) {
        out.push(`${p.name}: hazard ${i} disagrees`);
      }
    });
    authority.world.pickupReadyAt.forEach((ready, i) => {
      const mine = sim.world.pickupReadyAt[i]!;
      // Canisters still cooling down on the host must be cooling down here, until the same moment.
      if (ready > authority.time + 2 && Math.abs(mine - ready) > 0.02) {
        out.push(`${p.name}: canister ${i} returns at ${mine.toFixed(2)}, the host says ${ready.toFixed(2)}`);
      }
    });
    authority.world.catastrophes.forEach((c, i) => {
      const mine = sim.world.catastrophes[i]!;
      if (mine.phase !== c.phase || mine.impactAt !== c.impactAt) out.push(`${p.name}: catastrophe ${i} differs`);
    });
  }
  return out;
}

type Race = ReturnType<typeof race>;

/** Let a race coast and compare the course on every screen, once (the tests that read one race share it). */
const settled = new WeakMap<Race, string[]>();
function settle(r: Race): string[] {
  let worlds = settled.get(r);
  if (!worlds) {
    worlds = worldsAgree(r.net, r.players);
    r.sample();
    settled.set(r, worlds);
  }
  return worlds;
}

/**
 * The ride's race is long (two laps of 4866 m, three simulations of twelve boats), and several tests read it: whichever asks
 * first runs it. The timeout is the wall-clock limit of one test, and a sleeping PC or a busy one takes several times as long
 * as a quiet one: 1.4 s of wall clock per sim second was seen under load.
 */
let rideRace: Race | null = null;
// The ride may be closed to players (src/tracks/trackCatalog.ts), and neither a client nor a room starts a closed course:
// this file opens it for its own run, so that its online path stays tested for the day it re-opens.
const rideOpen = TRACK_BY_ID.synesthesia.playable;
beforeAll(() => { TRACK_BY_ID.synesthesia.playable = true; });
afterAll(() => { TRACK_BY_ID.synesthesia.playable = rideOpen; });
const theRide = (): Race => (rideRace ??= race('synesthesia', 2, 60, 20, true));
const RIDE_TIMEOUT_MS = 2_400_000;

const ONLINE_RACES: ReadonlyArray<readonly [PlayableTrackId, number, number, number]> = [
  ['solaris', 2, 35, 10],
  ['ironvale', 2, 90, 25],
  // The beat-locked course: bass ramps and the travelling swell follow sim time, and the two catastrophes fall on lap 2. One
  // friend flies the Heart Chamber and the Pearl (see HeartTour).
  ['synesthesia', 2, 60, 20],
  // frostmaw, kowloon and caldera, once they are playable or listed in STORMWAKE_READY: Ironvale's link
  // (Kowloon's monorail falls on lap 3, so its race runs three laps: the catastrophe is part of what this test compares)
  ...activeNewCourseIds().map((id): readonly [PlayableTrackId, number, number, number] => [id, id === 'kowloon' ? 3 : 2, 90, 25]),
];

describe.each(ONLINE_RACES)('an online race on %s (%i laps, %i ms each way)', (track, laps, delay, jitter) => {
  it('runs to agreed results with the host accepting what both players send', { timeout: track === 'synesthesia' ? RIDE_TIMEOUT_MS : 240_000 }, () => {
    const result = track === 'synesthesia' ? theRide() : race(track, laps, delay, jitter);
    const { net, players, errors, impacts, returns } = result;
    const [host, guest] = players as [NetPlayer, NetPlayer];
    expect([host.serverCloses, guest.serverCloses, host.ended, guest.ended]).toEqual([[], [], [], []]);
    expect([host.aborted, guest.aborted]).toEqual([[], []]);
    expect(host.results).not.toBeNull();
    expect(guest.results).toEqual(host.results);
    const logs = net.h.logs.join('\n');
    expect(logs).not.toMatch(/invalid|refused|bad packet|failed|timeout|retired/);

    // Both players finished with their own times, and every AI finished or has an estimate.
    for (const p of players) {
      const row = host.results!.find((r) => r.slot === p.slot)!;
      const mine = p.peer!.session.progress[0]!;
      expect(mine.finished).toBe(true);
      expect(row.time).toBeCloseTo(mine.finishTime, 6);
      const results = p.peer!.officialResults(p.results!);
      expect(results.standings).toHaveLength(12);
      expect(results.standings.filter((s) => s.isPlayer).map((s) => s.boat)).toEqual([0]);
      expect(results.position).toBe(row.position);
    }
    // (a three-lap Kowloon field is stretched over more than the room's wait for the stragglers after the humans finish: 8 of 12 have a time)
    expect(host.results!.filter((r) => r.time > 0).length).toBeGreaterThanOrEqual(track === 'kowloon' ? 8 : 10);

    // The host's checks dropped no state and (nearly) no claim.
    for (const p of players) {
      const got = net.received.states.get(p.slot) ?? 0;
      expect(got).toBeGreaterThan(p.statesAtResults - 40); // the last few were still in flight
      expect(got).toBeLessThanOrEqual(p.sent.states);
    }
    const claimed = players.reduce((n, p) => n + p.sent.claims.length, 0);
    const accepted = net.received.claims.length;
    expect(claimed).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThanOrEqual(claimed - 2);

    const p50 = quantile(errors, 0.5);
    const p95 = quantile(errors, 0.95);
    const worlds = settle(result);
    process.stdout.write(
      `[net e2e ${track}] claims ${accepted}/${claimed}; rival proxy error p50 ${p50.toFixed(2)} m p95 `
      + `${p95.toFixed(2)} m; bumps ${host.sent.bumps}+${guest.sent.bumps}, smashes `
      + `${host.sent.smashes}+${guest.sent.smashes}; bumps applied/felt `
      + `${[...players.map((p) => p.peer!), net.authorities[0]!.peer].map((p) => `${p.contactCounts.bumpApplied}/${p.contactCounts.bumpFelt}`).join(' ')}; snaps `
      + `${players.map((p) => p.peer!.proxy(p.peer!.localOf(players[1 - players.indexOf(p)]!.slot))!.snaps)}\n`,
    );
    expect(worlds).toEqual([]);
    // Whatever the host brought back came back on both screens too, within a ledger and the trip.
    const lags: number[] = [];
    for (const [prop, at] of returns[2]!) {
      for (const k of [0, 1]) {
        const mine = returns[k]!.get(prop);
        expect(mine, `${prop} on screen ${k}`).toBeDefined();
        lags.push(mine! - at);
      }
    }
    process.stdout.write(
      `[net e2e ${track}] props the host brought back: ${returns[2]!.size}; a screen followed within `
      + `${lags.length ? Math.max(...lags).toFixed(2) : '-'} s
`,
    );
    for (const lag of lags) expect(lag).toBeLessThan(2);
    expect(p50).toBeLessThan(1.5);
    expect(p95).toBeLessThan(6);

    // Catastrophes impacted at the very same sim time on both screens.
    const cats = host.peer!.sim.world.catastrophes;
    expect(cats.some((c) => c.phase === 2)).toBe(true);
    cats.forEach((c, i) => {
      if (c.phase === 2) {
        expect(guest.peer!.sim.world.catastrophes[i]!.impactAt).toBe(c.impactAt);
        expect(impacts.get(`1:${i}`)).toBe(impacts.get(`0:${i}`));
      }
    });

    // Each screen heard every other boat's finish once.
    for (const p of players) {
      const finishes = p.presented.filter((e) => e.type === 'finish').map((e) => e.boat);
      expect(new Set(finishes).size).toBe(finishes.length);
      expect(finishes.length).toBeGreaterThanOrEqual(track === 'kowloon' ? 8 : 10);
    }
  });
});

describe('the ride: a friend takes the Heart Chamber and then the Pearl, and the lap-2 catastrophes fall (AC-26)', () => {
  const BRANCH = RIDE_ROUTE_BRANCH;
  /** A branch the boat stayed on for under 0.1 s is a handover, not a visit. */
  const VISIT_TICKS = 12;
  const lastTick = (r: Race): number => Math.max(...r.players.map((p) => p.peer!.tick));
  const visitsOf = (trail: BranchTrail, end: number): [number, number][] => canonical(trail.visits(VISIT_TICKS, end));
  /**
   * The Pearl gives the boat back to the Chamber for a few metres before the Chamber gives it back to the main loop: a stay that
   * short can be a blink on one screen and a visit on another, so the way back into the Chamber is not told apart.
   */
  const canonical = (visits: [number, number][]): [number, number][] => visits.filter(([, b], i) =>
    !(b === BRANCH.heart && visits[i - 1]?.[1] === BRANCH.pearl));

  it('flew the Chamber and then the Pearl, on lap 1', { timeout: RIDE_TIMEOUT_MS }, () => {
    const r = theRide();
    settle(r);
    const tour = r.ride!.tour;
    process.stdout.write(`[net e2e ride] the friend's flight:\n  ${tour.log.join('\n  ')}\n`);
    // the ramp stands for about half of the song: a miss of the ledge is tried once more on lap 2, and no more than that
    expect(tour.attempts, 'laps on which the ledge was missed').toBeLessThanOrEqual(1);
    expect(tour.reachedPearl, 'the friend reached the Pearl').toBe(true);
    expect(tour.stage).toBe('done');
    // E, then F, then the main loop again: in that order
    const own = visitsOf(r.ride!.trails[0], lastTick(r));
    const branches = own.map(([, b]) => b);
    const first = branches.indexOf(BRANCH.heart);
    expect(first, `the friend's own branches ${branches.join(',')}`).toBeGreaterThan(0);
    expect(branches.slice(first - 1, first + 3)).toEqual([0, BRANCH.heart, BRANCH.pearl, 0]);
    // and it happened on the lap the script tried it: between the line before it and the line after it
    const guest = r.players[1]!;
    const lapTimes = guest.peer!.session.progress[0]!.lapTimes;
    const lap = 1 + tour.attempts;
    const from = lapTimes.slice(0, lap - 1).reduce((a, x) => a + x, 0);
    const landed = (own[first]![0] - GO_TICK) / 120;
    expect(landed, 'race seconds at which the friend landed in the Chamber').toBeGreaterThan(from);
    expect(landed).toBeLessThan(from + lapTimes[lap - 1]!);
  });

  it("is seen on the same branches, in the same order, by the host's client and by the host's authority", { timeout: RIDE_TIMEOUT_MS }, () => {
    const r = theRide();
    settle(r);
    const end = lastTick(r);
    const [own, hostClient, authority] = r.ride!.trails.map((trail) => visitsOf(trail, end));
    const label = (v: [number, number][]): string => v.map(([tick, b]) => `b${b}@${tick}`).join(' ');
    process.stdout.write(`[net e2e ride] branches of the friend: own ${label(own!)}\n  host's client ${label(hostClient!)}\n  authority ${label(authority!)}\n`);
    expect(hostClient!.map(([, b]) => b), 'host client').toEqual(own!.map(([, b]) => b));
    expect(authority!.map(([, b]) => b), 'authority').toEqual(own!.map(([, b]) => b));
    // each arrival is seen a moment after it happened (the link, and the proxy that smooths): never before, never over a second late
    own!.forEach(([tick], i) => {
      for (const seen of [hostClient!, authority!]) {
        const lag = (seen[i]![0] - tick) / 120;
        expect(lag, `visit ${i} (branch ${own![i]![1]})`).toBeGreaterThan(-0.4);
        expect(lag, `visit ${i} (branch ${own![i]![1]})`).toBeLessThan(1.5);
      }
    });
  });

  it("breaks the Pearl's membrane on every screen, and the host took the claim", { timeout: RIDE_TIMEOUT_MS }, () => {
    const r = theRide();
    settle(r);
    const ride = r.ride!;
    const guest = r.players[1]!;
    expect(ride.membrane, 'the membrane is a destructible on the Heart Chamber').toBeGreaterThanOrEqual(0);
    const [own, hostClient, authority] = ride.membraneBroke;
    expect([own, hostClient, authority].every((at) => Number.isFinite(at)), `broke at ${own} ${hostClient} ${authority}`).toBe(true);
    for (const seen of [hostClient, authority]) {
      expect(seen - own, 'a screen follows the friend').toBeGreaterThan(-0.5);
      expect(seen - own, 'and not long after').toBeLessThan(2);
    }
    const claims = r.net.received.claims.filter(([slot, kind, index]) => slot === guest.slot && kind === 'break' && index === ride.membrane);
    expect(claims.length, 'the friend claimed the membrane once').toBe(1);
    // the friend broke it from the Chamber, once the Chamber was reached
    expect(own).toBeGreaterThan(40);
    expect(own).toBeLessThan(300);
  });

  it('lets both catastrophes fall, in the same race, at the same sim time on every screen, and opens both routes', { timeout: RIDE_TIMEOUT_MS }, () => {
    const r = theRide();
    settle(r);
    const [host, guest] = r.players as [NetPlayer, NetPlayer];
    const layout = getTrackLayout('synesthesia');
    expect(layout.catastrophes.map((c) => c.id)).toEqual(['the-drop', 'the-bloom']);
    const sims = [host.peer!.sim, guest.peer!.sim, r.net.authorities[0]!.peer.sim];
    layout.catastrophes.forEach((def, i) => {
      const [h, g, a] = sims.map((sim) => sim.world.catastrophes[i]!);
      expect([h!.phase, g!.phase, a!.phase], `${def.id} has landed on the host's client, the friend's and the authority`).toEqual([2, 2, 2]);
      expect(h!.impactAt).toBe(a!.impactAt);
      expect(g!.impactAt).toBe(a!.impactAt);
      expect(h!.triggeredAt).toBe(a!.triggeredAt);
      expect(g!.triggeredAt).toBe(a!.triggeredAt);
      // armed by the leader on lap 2, past the trigger, and it lands on a bar line a little after
      expect(a!.triggeredAt).toBeGreaterThan(60);
      expect(a!.impactAt - a!.triggeredAt).toBeGreaterThanOrEqual(def.impactDelay - 1e-6);
      expect(a!.impactAt - a!.triggeredAt).toBeLessThan(def.impactDelay + 2);
      // each client sampled the impact at the very same value on its own way through the race
      expect(r.impacts.get(`0:${i}`), `${def.id}: both screens saw the impact at one time`).toBe(r.impacts.get(`1:${i}`));
    });
    // the Drop falls well before the bloom, in the order of the layout
    const [drop, bloom] = sims[2]!.world.catastrophes;
    expect(bloom!.triggeredAt).toBeGreaterThan(drop!.triggeredAt + 30);
    // the routes they open are open on every screen (the water layer and the hulls both read this)
    for (const sim of sims) {
      expect(sim.routeOpen?.(BRANCH.organ), 'the Organ Pipes').toBe(true);
      expect(sim.routeOpen?.(BRANCH.bloom), 'the Lotus Crown').toBe(true);
      expect(sim.routeOpen?.(BRANCH.heart), 'a route with no catastrophe always exists').toBe(true);
    }
    // each client heard each impact once, and each trigger at most once
    for (const p of [host, guest]) {
      const heard = (value: number): number[] => p.presented
        .filter((e: GameEvent) => e.type === 'catastrophe' && e.value === value).map((e) => e.other).sort();
      expect(heard(1), `${p.name} heard the impacts`).toEqual([0, 1]);
      expect(new Set(heard(0)).size, `${p.name} heard each trigger at most once`).toBe(heard(0).length);
    }
  });

  it("counts the same laps for every boat on every screen, and the friend's two laps add up to its finish", { timeout: RIDE_TIMEOUT_MS }, () => {
    const r = theRide();
    settle(r);
    const [host, guest] = r.players as [NetPlayer, NetPlayer];
    const peers = [host.peer!, guest.peer!, r.net.authorities[0]!.peer];
    const lapOf = (peer: (typeof peers)[number], slot: number): { lap: number; finished: boolean } => {
      const p = peer.session.progress[peer.localOf(slot)]!;
      return { lap: p.lap, finished: p.finished };
    };
    for (let slot = 0; slot < 12; slot++) {
      const seen = peers.map((peer) => lapOf(peer, slot));
      // a boat that finished is on the last lap on all three screens; one still racing is never more than a lap apart
      expect(Math.max(...seen.map((s) => s.lap)) - Math.min(...seen.map((s) => s.lap)), `slot ${slot}: ${JSON.stringify(seen)}`).toBeLessThanOrEqual(1);
      if (seen.every((s) => s.finished)) expect(seen.map((s) => s.lap)).toEqual([2, 2, 2]);
    }
    for (const p of [host, guest]) {
      for (const peer of peers) expect(lapOf(peer, p.slot), `${p.name} on a screen`).toEqual({ lap: 2, finished: true });
    }
    const mine = guest.peer!.session.progress[0]!;
    expect(mine.lapTimes).toHaveLength(2);
    expect(mine.lapTimes[0]! + mine.lapTimes[1]!).toBeCloseTo(mine.finishTime, 3);
    const row = host.results!.find((x) => x.slot === guest.slot)!;
    expect(row.time).toBeCloseTo(mine.finishTime, 6);
  });
});

describe('the ride: two catastrophes armed in one tick (AC-26)', () => {
  it('reach every screen, by index, at the same impact, and open both routes', { timeout: 900_000 }, () => {
    const net = createNetWorld({ delayMs: 60, jitterMs: 20 });
    const host = net.player('Hosty', true, 0);
    const guest = net.player('Friend', false, 123_456);
    net.startRace('synesthesia', 2, host, guest);
    const players: NetPlayer[] = [host, guest];
    // Fifteen seconds into the race (GO is a few seconds after the start), the leader is, for the host's authority, past the
    // triggers of both: the Drop (s 2650) and the bloom (s 4566) of lap 2 arm in the same step.
    net.run(15_000);
    const authority = net.authorities[0]!.peer;
    const sims = [host.peer!.sim, guest.peer!.sim, authority.sim];
    expect(sims.map((sim) => sim.world.catastrophes.map((c) => c.phase)), 'nothing has fallen yet').toEqual([[0, 0], [0, 0], [0, 0]]);
    expect(sims.map((sim) => [sim.routeOpen?.(RIDE_ROUTE_BRANCH.organ), sim.routeOpen?.(RIDE_ROUTE_BRANCH.bloom)]), 'both routes are closed').toEqual([[false, false], [false, false], [false, false]]);
    authority.sim.setLeaderProgress(2, 4600);
    const armed = authority.sim.time;
    expect(authority.sim.world.catastrophes.map((c) => c.phase), 'both armed in the one call').toEqual([1, 1]);
    net.run(20_000);
    const [a0, a1] = authority.sim.world.catastrophes;
    expect([a0!.phase, a1!.phase], 'both have landed on the authority').toEqual([2, 2]);
    expect(a0!.triggeredAt).toBe(armed);
    expect(a1!.triggeredAt).toBe(armed);
    // the two lands on the same bar line: a 'drop' impact is rounded up to the next bar of the song
    expect(a0!.impactAt).toBe(a1!.impactAt);
    for (const [k, sim] of [['the host\'s client', sims[0]!], ['the friend\'s client', sims[1]!]] as const) {
      sim.world.catastrophes.forEach((c, i) => {
        expect(c.phase, `${k}, catastrophe ${i}`).toBe(2);
        expect(c.triggeredAt, `${k}, catastrophe ${i}`).toBe(authority.sim.world.catastrophes[i]!.triggeredAt);
        expect(c.impactAt, `${k}, catastrophe ${i}`).toBe(authority.sim.world.catastrophes[i]!.impactAt);
      });
    }
    for (const sim of sims) {
      expect(sim.routeOpen?.(RIDE_ROUTE_BRANCH.organ), 'the Organ Pipes are open').toBe(true);
      expect(sim.routeOpen?.(RIDE_ROUTE_BRANCH.bloom), 'the Lotus Crown is open').toBe(true);
    }
    // each client heard each trigger and each impact of each catastrophe exactly once
    for (const p of players) {
      const events = p.presented.filter((e: GameEvent) => e.type === 'catastrophe');
      for (const value of [0, 1]) {
        expect(events.filter((e) => e.value === value).map((e) => e.other).sort(), `${p.name}, ${value === 0 ? 'triggers' : 'impacts'}`).toEqual([0, 1]);
      }
    }
    expect(net.h.logs.join('\n')).not.toMatch(/invalid|refused|bad packet|failed|timeout|retired/);
  });
});

describe('an online race with a dropped connection', () => {
  it('lets the friend back in, and the course heals', { timeout: 240_000 }, () => {
    const net = createNetWorld({ delayMs: 50, jitterMs: 10 });
    const host = net.player('Hosty', true, 0);
    const guest = net.player('Friend', false, 5000);
    net.startRace('ironvale', 1, host, guest);
    // Half a minute in, the friend's connection is gone for eight seconds, while both keep driving.
    net.run(30_000);
    const tickAtDrop = guest.peer!.tick;
    guest.drop(8000);
    let lostSeen = false;
    net.run(8000, () => {
      if (host.peer!.status(guest.slot) === 'lost') lostSeen = true;
    });
    net.run(6000);
    expect(lostSeen).toBe(true);
    expect(guest.peer!.tick).toBeGreaterThan(tickAtDrop + 12 * 120); // it never stopped simulating
    expect(host.peer!.status(guest.slot)).toBe('ok');
    expect(guest.links).toContain('reconnecting');
    expect(guest.links.at(-1)).toBe('ok');
    for (let s = 0; s < 400 && !(host.results && guest.results); s++) net.run(1000);
    expect([guest.ended, guest.aborted, host.aborted]).toEqual([[], [], []]);
    expect(host.results).not.toBeNull();
    expect(guest.results).toEqual(host.results);
    expect(host.results!.find((r) => r.slot === guest.slot)!.time).toBeGreaterThan(0);
    expect(net.h.logs.join('\n')).not.toMatch(/invalid|bad packet|failed|retired/);
    expect(worldsAgree(net, [host, guest])).toEqual([]);
  });
});
