/**
 * The server's limits against the real thing: AI races on every online course through the real simulation. Every boat's
 * states go through the wire encoding and into the checks, and so does every claim, hit and lap-2 finish. None of it
 * may be refused. This also holds the room's copy of the grid placement to the simulation's.
 */
import { describe, expect, it } from 'vitest';
import { Autopilot } from '../src/app/Autopilot';
import { EventBus } from '../src/core/EventBus';
import { wrapDelta } from '../src/core/math';
import {
  FIXED_DT, KT, createBoatInput, createTrackSample, type BoatInput, type PlayableTrackId, type RampDef, type TrackLayout,
} from '../src/core/types';
import { TRACK_IDS } from '../src/net/protocol/constants';
import { activeCourseIds } from './support/courses';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { REC, boatToRecord, readRecord, writeHeader, writeRecord } from '../src/net/protocol/wire';
import {
  ClaimGap, MOVE, SlotTracker, TOP_SPEED, judgeClaim, judgeContact, judgeFinish, raceSeconds, type Allowance,
} from '../src/net/room/checks';
import { leak } from '../src/net/room/limits';
import { cachedTrackFacts } from '../src/net/room/trackFacts';
import type { Rig } from '../src/physics/testing';
import { nearestNodeS, steerFor } from '../src/tracks/layouts/ride/routeBuild';
import { RIDE_ROUTE_BRANCH, type RideRouteKey } from '../src/tracks/layouts/ride/routes';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { getTrackLayout } from '../src/tracks/layouts';
import { WaterField } from '../src/water/AnalyticalWaves';
import type { ClaimKind } from '../src/net/protocol/messages';

const facts = cachedTrackFacts();
const BOATS = 12;
/** The online courses that are active (playable, or named in STORMWAKE_READY), in wire order. */
const ONLINE_ACTIVE = TRACK_IDS.filter((id) => activeCourseIds().includes(id));

function realRace(track: PlayableTrackId, seed: number): { session: RaceSession; bus: EventBus } {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const bus = new EventBus();
  // Attract mode: the AI drives boat 0 as well, and laps never end.
  const config = { ...defaultRaceConfig(track, 'arcade', 'valkyrie', 0), attract: true, checkpointTimer: false, laps: 3, seed };
  return { session: createRaceSession(config, { layout, spline, water, bus }) as RaceSession, bus };
}

/** The grid position the simulation put each boat on. */
function gridPositions(track: PlayableTrackId, session: RaceSession): number[] {
  return session.sim.boats.map((boat) => {
    for (let g = 0; g < BOATS; g++) {
      const start = facts(track).gridStart(g);
      if (Math.hypot(boat.position.x - start.x, boat.position.z - start.z) < 0.01) return g;
    }
    throw new Error(`boat ${boat.id} is not on a grid position the room knows`);
  });
}

describe('the room’s course facts', () => {
  for (const track of ONLINE_ACTIVE) {
    it(`${track}: the grid matches the simulation, position for position`, () => {
      const { session } = realRace(track, 3);
      const positions = gridPositions(track, session);
      expect(new Set(positions).size).toBe(BOATS);
      session.sim.boats.forEach((boat, i) => {
        const start = facts(track).gridStart(positions[i]!);
        expect(session.progress[i]!.distance).toBeCloseTo(start.distance, 6);
        expect(Math.abs(boat.position.y - start.y)).toBeLessThan(MOVE.startHeight / 2);
      });
      session.dispose();
    });

    it(`${track}: claimable items match the layout, and only live hazards can be claimed`, () => {
      const layout = getTrackLayout(track);
      const f = facts(track);
      expect(f.mainLength).toBeGreaterThan(3000);
      expect(f.item('pickup', layout.pickups.length - 1)).not.toBeNull();
      expect(f.item('pickup', layout.pickups.length)).toBeNull();
      expect(f.item('break', layout.destructibles.length)).toBeNull();
      layout.hazards.forEach((h, i) => expect(f.item('hazard', i) !== null).toBe(h.always === true));
    });
  }
});

describe('honest play is never refused', () => {
  for (const track of ONLINE_ACTIVE) {
    it(`${track}: two and a bit laps of 12 boats, with resets, at 60 Hz and 30 Hz`, () => {
      const { session, bus } = realRace(track, 20261130);
      const course = facts(track);
      const positions = gridPositions(track, session);
      const rates = [2, 4].map((every) => ({
        every, trackers: positions.map((g) => new SlotTracker(course.gridStart(g))),
        waiting: [] as { from: number; to: number; point: { x: number; y: number; z: number; tick: number } }[],
      }));
      const teleports = new Array<number>(BOATS).fill(0);
      const claims: { boat: number; kind: ClaimKind; index: number }[] = [];
      const hits: { a: number; b: number; x: number; y: number; z: number; smash: boolean }[] = [];
      const resetAt = new Array<number>(BOATS).fill(-1000);
      let now = 0;
      bus.on('reset', (e) => {
        teleports[e.boat]!++;
        resetAt[e.boat] = now;
      });
      bus.on('pickup', (e) => claims.push({ boat: e.boat, kind: 'pickup', index: e.other }));
      bus.on('break', (e) => claims.push({ boat: e.boat, kind: 'break', index: e.other }));
      bus.on('explode', (e) => claims.push({ boat: e.boat, kind: 'hazard', index: e.other }));
      bus.on('collide:boat', (e) => hits.push({ a: e.boat, b: e.other, x: e.x, y: e.y, z: e.z, smash: false }));
      bus.on('aegis', (e) => hits.push({ a: e.boat, b: e.other, x: e.x, y: e.y, z: e.z, smash: true }));

      const wire = new DataView(new ArrayBuffer(64));
      const record = new Float64Array(REC.LEN);
      const refused: string[] = [];
      const seen = { pickup: 0, break: 0, hazard: 0, hits: 0, smashes: 0, finishes: 0, offMain: 0 };
      // How near honest play comes to each limit, from every tick's true values.
      const near = { path: 0, jump: 0, distance: 0, pace: 0 };
      const meters = positions.map((g) => {
        const start = course.gridStart(g);
        return { x: start.x, y: NaN, z: start.z, high: start.distance, teleport: 0, path: 0, distance: 0, pace: 0 };
      });
      const lapTimes = positions.map(() => [] as number[]);
      const previous = session.progress.map((p) => p.distance);
      const finished = new Set<number>();
      const inputs = createBoatInput();
      session.begin();

      for (let tick = 1; tick <= 120 * 330 && finished.size < BOATS; tick++) {
        now = tick;
        // On top of the AI's own resets, press reset on a different boat every 5 s, twice a quarter second apart.
        if (tick > 960 && (tick % 600 === 0 || tick % 600 === 30)) {
          session.sim.resetBoat(session.sim.boats[Math.floor(tick / 600) % BOATS]!);
        }
        claims.length = 0;
        hits.length = 0;
        session.fixedStep(inputs, FIXED_DT);

        // As on the wire, claims and hits made in a step arrive before that step's state does.
        for (const rate of rates) {
          for (const c of claims) {
            const item = course.item(c.kind, c.index);
            if (!item) continue;
            const verdict = judgeClaim(rate.trackers[c.boat]!.history, new ClaimGap(), item, tick);
            if (verdict !== 'accept') refused.push(`${rate.every}: claim ${c.kind} ${c.index} by ${c.boat} at ${tick}: ${verdict}`);
            if (rate.every === 2) seen[c.kind]++;
          }
          for (const h of hits) {
            // A boat that has just been reset is a ghost for 1 s (architecture, remote boats): it hits nobody.
            if (tick < 480 || tick - resetAt[h.a]! < 120 || tick - resetAt[h.b]! < 120) continue;
            const pairs = h.smash ? [[h.a, h.b]] : [[h.a, h.b], [h.b, h.a]];
            for (const [from, to] of pairs) {
              const point = { x: h.x, y: h.y, z: h.z, tick };
              const fault = judgeContact(rate.trackers[from!]!.history, rate.trackers[to!]!.history, point, tick, h.smash);
              if (fault === 'wait') rate.waiting.push({ from: from!, to: to!, point });
              else if (fault !== null) refused.push(`${rate.every}: ${h.smash ? 'smash' : 'bump'} ${from} on ${to} at ${tick}: ${fault}`);
            }
            if (rate.every === 2) seen[h.smash ? 'smashes' : 'hits']++;
          }
        }

        for (let i = 0; i < BOATS; i++) {
          const boat = session.sim.boats[i]!;
          const progress = session.progress[i]!;
          if (boat.sample.branch !== 0) seen.offMain++;

          const m = meters[i]!;
          const seconds = tick > 480 ? FIXED_DT : 0;
          const moved = Math.hypot(boat.position.x - m.x, Number.isNaN(m.y) ? 0 : boat.position.y - m.y, boat.position.z - m.z);
          const jumped = teleports[i] !== m.teleport;
          if (jumped) near.jump = Math.max(near.jump, moved);
          else if (tick > 480) m.path = leak(m.path, moved, TOP_SPEED, seconds);
          const advance = Math.max(0, progress.distance - m.high);
          m.distance = leak(m.distance, advance, MOVE.distanceRate, seconds);
          m.pace = leak(m.pace, advance, TOP_SPEED, seconds);
          near.path = Math.max(near.path, m.path);
          near.distance = Math.max(near.distance, m.distance);
          near.pace = Math.max(near.pace, m.pace);
          m.x = boat.position.x;
          m.y = boat.position.y;
          m.z = boat.position.z;
          m.high = Math.max(m.high, progress.distance);
          m.teleport = teleports[i]!;

          // Finishing, as RaceSession times it, after one and after two laps.
          const lapsDone = lapTimes[i]!.length;
          const line = (lapsDone + 1) * course.mainLength;
          if (lapsDone < 2 && progress.distance >= line) {
            const fraction = (line - previous[i]!) / Math.max(1e-9, progress.distance - previous[i]!);
            const time = raceSeconds(tick - 1) + fraction * FIXED_DT;
            lapTimes[i]!.push(time);
            if (lapsDone === 1) {
              const best = Math.min(lapTimes[i]![0]!, time - lapTimes[i]![0]!);
              for (const rate of rates) {
                const fault = judgeFinish(rate.trackers[i]!, {
                  time, best, raceNow: raceSeconds(tick) + 0.02, deadline: 0, laps: 2, lapLength: course.mainLength,
                });
                if (fault !== null) refused.push(`${rate.every}: finish by ${i} at ${time.toFixed(2)} s: ${fault}`);
              }
              finished.add(i);
              seen.finishes++;
            }
          }
          previous[i] = progress.distance;

          for (const rate of rates) {
            if (tick % rate.every !== 0) continue;
            boatToRecord(boat, i, teleports[i]!, tick, progress.distance, progress.lap, false, record);
            writeHeader(wire, 1, 1, 1);
            writeRecord(wire, 0, record);
            if (!readRecord(wire, 0, record)) throw new Error('unreadable record');
            const fault = rate.trackers[i]!.accept(record, tick, course.branchCount);
            if (fault !== null) {
              refused.push(`${rate.every}: state of ${i} at ${tick}: ${fault} (flags ${record[REC.FLAGS]!})`);
            }
          }
        }

        // Smashes held for the attacker's next state are judged again once it is in.
        for (const rate of rates) {
          rate.waiting = rate.waiting.filter((w) => {
            if (rate.trackers[w.from]!.history.latest().tick < w.point.tick) return true;
            const fault = judgeContact(rate.trackers[w.from]!.history, rate.trackers[w.to]!.history, w.point, tick, true);
            if (fault !== null) refused.push(`${rate.every}: waiting smash ${w.from} on ${w.to} at ${w.point.tick}: ${fault}`);
            return false;
          });
        }
      }
      session.dispose();

      const resets = teleports.reduce((a, b) => a + b, 0);
      console.log(
        `[${track}] furthest honest values: path ${near.path.toFixed(1)}/${MOVE.pathSlack} m, `
        + `reset jump ${near.jump.toFixed(1)}/${MOVE.jumpSlack} m, distance ${near.distance.toFixed(1)}/${MOVE.distanceSlack} m, `
        + `pace ${near.pace.toFixed(1)}/${MOVE.sustainedSlack} m; resets ${resets}, claims ${seen.pickup}+${seen.break}+${seen.hazard}, `
        + `hits ${seen.hits}, smashes ${seen.smashes}, finishes ${seen.finishes}`,
      );
      expect(refused.slice(0, 25)).toEqual([]);
      // The run must have exercised what it vouches for.
      expect(seen.finishes).toBeGreaterThanOrEqual(10);
      expect(resets).toBeGreaterThan(10);
      expect(seen.pickup).toBeGreaterThan(20);
      expect(seen.hits).toBeGreaterThan(10);
      // Rivals race the side routes of Solaris and Ironvale, which is what this run vouches for there. The ride's nine routes
      // are hidden: no rival ever takes one (AC-10), so a human on a chain of them is the scripted run of
      // tests/ride-net-allowances.test.ts, not this one.
      if (getTrackLayout(track).branches.some((b) => b.secret !== undefined)) expect(seen.offMain, 'rivals never take a hidden route').toBe(0);
      else expect(seen.offMain).toBeGreaterThan(100);
    }, 300_000);
  }
});

// ───────────────────────── the ride: a human on a chain of hidden routes (AC-26) ─────────────────────────

/** One hidden route a scripted human takes: where, on which lap, at what speed. */
interface Leg {
  key: RideRouteKey;
  lap: number;
  /** m of main loop before the route's entry where the pilot slows to `kt`, takes the wheel, and starts to follow the route. */
  regulateM: number;
  approachM: number;
  turnInM: number;
  /** Lateral lane on the main loop for a jump route (its ramp's lane); null: the route's own line. */
  aimU: number | null;
  kt: number;
}

type LegStage = 'ai' | 'regulate' | 'approach' | 'in' | 'out';

/**
 * A human who drives the main loop as the AI does, and takes hidden routes where the plan says: it slows to `kt` ahead of the
 * mouth, lines up on the route's own lane (a jump route's ramp), follows the route's own water to its end and rejoins the main
 * loop (the pure pursuit of tests/ride-routes.test.ts, port of its scripted driver). A route that a catastrophe has not opened
 * is not tried; one that is missed is left behind. `done` and `missed` list the legs in the order they were driven.
 */
class RoutePlan extends Autopilot {
  stage: LegStage = 'ai';
  leg = 0;
  readonly done: RideRouteKey[] = [];
  readonly missed: RideRouteKey[] = [];
  readonly log: string[] = [];
  private readonly out = createBoatInput();
  private readonly rig: Rig;
  private s = 0;
  private readonly L: number;

  constructor(
    private readonly flight: RaceSession, layout: TrackLayout, private readonly course: TrackSpline,
    private readonly legs: readonly Leg[],
  ) {
    super(flight, layout, course);
    this.rig = { boats: flight.sim.boats, spline: course, inputs: [this.out] } as unknown as Rig;
    this.L = course.mainLength;
  }

  private go(stage: LegStage, why: string): void {
    const b = this.flight.sim.boats[0]!;
    this.log.push(`${this.flight.sim.time.toFixed(1)} s ${this.legs[this.leg]?.key ?? '-'} ${this.stage} to ${stage}: ${why}, b${b.cursor.branch}@${b.cursor.s.toFixed(0)} at ${(b.speed / KT).toFixed(0)} kt`);
    this.stage = stage;
  }

  private finish(missed: boolean, why: string): void {
    const leg = this.legs[this.leg]!;
    (missed ? this.missed : this.done).push(leg.key);
    this.go('ai', why);
    this.leg++;
  }

  override drive(dt: number): BoatInput {
    const base = super.drive(dt);
    const leg = this.legs[this.leg];
    if (!leg) return base;
    const sim = this.flight.sim;
    const sp = this.course;
    const b = sim.boats[0]!;
    const cur = b.cursor;
    const out = this.out;
    const branch = RIDE_ROUTE_BRANCH[leg.key];
    const info = sp.branchInfo(branch);
    const len = sp.length(branch);
    const to = wrapDelta(info.entryMainS, cur.mainS, this.L); // m of main loop to the route's entry (negative: past it)
    const look = 12 + b.speed * 0.5;
    out.boost = false;
    out.jump = false;
    out.reset = false;
    out.pitch = 0;
    switch (this.stage) {
      case 'ai': {
        const lapOfEntry = Math.floor((this.flight.progress[0]!.distance + to) / this.L) + 1;
        if (cur.branch === 0 && to > 0 && to < leg.regulateM && lapOfEntry === leg.lap && sim.routeOpen?.(branch) !== false) {
          this.go('regulate', `${to.toFixed(0)} m to the mouth`);
        } else if (this.flight.progress[0]!.distance > (leg.lap - 1) * this.L + info.entryMainS + 60) {
          this.finish(true, 'the mouth went by (a route that was not open, or a lap that was never flown)');
        }
        return base;
      }
      case 'regulate': {
        if (cur.branch !== 0 || to < -60) { this.finish(true, 'missed before the approach'); return base; }
        if (to <= leg.approachM) this.go('approach', 'takes the wheel');
        base.boost = false;
        base.jump = false;
        base.throttle = b.speed < leg.kt * KT ? 1 : 0;
        base.brake = b.speed > leg.kt * KT + 3 ? 0.7 : 0;
        return this.stage === 'regulate' ? base : this.follow(0, cur.mainS + look, leg);
      }
      case 'approach': {
        if (cur.branch !== 0 || to < -60) { this.finish(true, 'missed on the approach'); return base; }
        if (to <= leg.turnInM) { this.s = 0; this.go('in', 'turns in'); }
        return this.follow(0, cur.mainS + look, leg);
      }
      case 'in': {
        this.s = nearestNodeS(sp, branch, b.position, Math.max(0, this.s - 10), this.s + 45);
        // a jump route is entered in the air: the cursor is on the route only once the hull has landed on it
        if (cur.branch === 0 && to < -90 && !b.airborne) { this.finish(true, 'past the mouth, still on the main loop'); return base; }
        let tb = branch;
        let ts = this.s + look;
        if (ts > len) { tb = 0; ts = info.exitMainS + (ts - len); }
        if (this.s > len - 6) { this.go('out', 'at the route\'s end'); }
        return this.follow(tb, ts, leg, 0);
      }
      default: { // out
        if (cur.branch === 0 && wrapDelta(cur.s, info.exitMainS, this.L) > 150) { this.finish(false, 'rejoined and ran out'); return base; }
        return this.follow(0, (cur.branch === 0 ? cur.s : info.exitMainS) + look, leg, 0);
      }
    }
  }

  /** Pure pursuit toward distance `ts` on `branch`, in the leg's lane (or the route's own line), holding the leg's speed. */
  private follow(branch: number, ts: number, leg: Leg, lane?: number): BoatInput {
    let tu = 0;
    if (lane === undefined) {
      // on the main loop before the mouth: the lane of the route's own first node (or the ramp's), within 60 % of the half width
      const info = this.course.branchInfo(RIDE_ROUTE_BRANCH[leg.key]);
      const q0 = this.course.sampleAt(0, info.entryMainS, 0, createTrackSample());
      const n0 = this.course.sampleAt(RIDE_ROUTE_BRANCH[leg.key], 0, 0, createTrackSample());
      const own = (n0.cx - q0.cx) * q0.rx + (n0.cz - q0.cz) * q0.rz;
      const hw = this.course.sampleAt(0, ts, 0, createTrackSample()).halfWidth;
      tu = Math.max(-0.6 * hw, Math.min(0.6 * hw, leg.aimU ?? own));
    }
    steerFor(this.rig, branch, ts, tu, leg.kt);
    return this.out;
  }
}

/** The legs of the chain: what one lap takes. Lap 3 is the longest chain a lap allows (H + C + I, 640 m of skip). */
function chainLegs(layout: TrackLayout): Leg[] {
  const ramp = (catastrophe: string): RampDef => layout.ramps.find((r) => r.catastrophe === catastrophe)!;
  const level = (key: RideRouteKey, lap: number): Leg => ({ key, lap, regulateM: 600, approachM: 150, turnInM: 70, aimU: null, kt: 70 });
  const jump = (key: RideRouteKey, lap: number, r: RampDef, du: number): Leg => ({ key, lap, regulateM: 600, approachM: 118, turnInM: 70, aimU: r.u + du, kt: 70 });
  return [
    level('rabbit', 1), level('eye', 1),
    level('grotto', 2), level('underside', 2), level('mirror', 2),
    jump('bloom', 3, ramp('the-bloom'), 0), level('eye', 3), jump('organ', 3, ramp('the-drop'), -4),
  ];
}

interface HumanRun {
  plan: RoutePlan;
  refused: string[];
  /** The human's own states at 30 Hz, as the wire carried them, for the cheating cases. */
  records: Float64Array[];
  recordsBranch: number[];
  finishFault: (string | null)[];
  seconds: number;
  /** Per lap: what the race credited and what the boat drove, m. */
  laps: { credited: number; driven: number }[];
  resets: number;
  claims: { pickup: number; break: number; hazard: number };
  near: { path: number; distance: number; pace: number };
  allowance: Allowance;
  gridSlot: number;
  catastrophes: number[];
}

let humanRun: HumanRun | null = null;

/** Three laps of a full grid, the human flying the chain of routes, every state and claim through the checks as the room would. */
function runHuman(): HumanRun {
  const track: PlayableTrackId = 'synesthesia';
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const bus = new EventBus();
  const config = { ...defaultRaceConfig(track, 'arcade', 'valkyrie', 0), attract: false, checkpointTimer: false, laps: 3, seed: 20261201 };
  const session = createRaceSession(config, { layout, spline, water, bus }) as RaceSession;
  const course = facts(track);
  const slot = gridPositions(track, session)[0]!;
  const plan = new RoutePlan(session, layout, spline, chainLegs(layout));
  const allowance = course.gridStart(slot).allowance!;
  const rates = [2, 4].map((every) => ({ every, tracker: new SlotTracker(course.gridStart(slot)) }));
  const claims: { kind: ClaimKind; index: number }[] = [];
  let teleports = 0;
  let resets = 0;
  bus.on('reset', (e) => { if (e.boat === 0) { teleports++; resets++; } });
  bus.on('pickup', (e) => { if (e.boat === 0) claims.push({ kind: 'pickup', index: e.other }); });
  bus.on('break', (e) => { if (e.boat === 0) claims.push({ kind: 'break', index: e.other }); });
  bus.on('explode', (e) => { if (e.boat === 0) claims.push({ kind: 'hazard', index: e.other }); });

  const refused: string[] = [];
  const records: Float64Array[] = [];
  const recordsBranch: number[] = [];
  const counted = { pickup: 0, break: 0, hazard: 0 };
  const wire = new DataView(new ArrayBuffer(64));
  const record = new Float64Array(REC.LEN);
  const near = { path: 0, distance: 0, pace: 0 };
  const m = { x: NaN, y: NaN, z: NaN, high: course.gridStart(slot).distance, path: 0, distance: 0, pace: 0 };
  const laps: { credited: number; driven: number }[] = [{ credited: 0, driven: 0 }];
  const finishFault: (string | null)[] = [];
  const boat = session.sim.boats[0]!;
  const progress = session.progress[0]!;
  const gaps = rates.map(() => new ClaimGap());
  let previousDistance = progress.distance;
  let lapShown = 1;
  let tick = 0;
  session.begin();

  for (tick = 1; tick <= 120 * 420 && !progress.finished; tick++) {
    claims.length = 0;
    session.fixedStep(plan.drive(FIXED_DT), FIXED_DT);
    const seconds = tick > 480 ? FIXED_DT : 0;
    for (const c of claims) {
      const item = course.item(c.kind, c.index);
      if (!item) continue;
      rates.forEach((rate, r) => {
        const verdict = judgeClaim(rate.tracker.history, gaps[r]!, item, tick);
        if (verdict !== 'accept') refused.push(`${rate.every}: claim ${c.kind} ${c.index} at ${tick}: ${verdict}`);
      });
      counted[c.kind]++;
    }
    const moved = Number.isNaN(m.x) ? 0 : Math.hypot(boat.position.x - m.x, boat.position.y - m.y, boat.position.z - m.z);
    const advance = Math.max(0, progress.distance - m.high);
    if (tick > 480) m.path = leak(m.path, moved, TOP_SPEED, seconds);
    m.distance = leak(m.distance, advance, MOVE.distanceRate, seconds);
    m.pace = leak(m.pace, advance, TOP_SPEED, seconds);
    near.path = Math.max(near.path, m.path);
    near.distance = Math.max(near.distance, m.distance);
    near.pace = Math.max(near.pace, m.pace);
    m.x = boat.position.x; m.y = boat.position.y; m.z = boat.position.z;
    m.high = Math.max(m.high, progress.distance);
    if (progress.lap !== lapShown && progress.lap <= 3) { lapShown = progress.lap; laps.push({ credited: 0, driven: 0 }); }
    const lapNow = laps[laps.length - 1]!;
    lapNow.credited += progress.distance - previousDistance;
    lapNow.driven += moved;
    previousDistance = progress.distance;

    for (const rate of rates) {
      if (tick % rate.every !== 0) continue;
      boatToRecord(boat, 0, teleports, tick, progress.distance, progress.lap, false, record);
      writeHeader(wire, 1, 1, 1);
      writeRecord(wire, 0, record);
      if (!readRecord(wire, 0, record)) throw new Error('unreadable record');
      if (rate.every === 4) { records.push(Float64Array.from(record)); recordsBranch.push(record[REC.BRANCH]!); }
      const fault = rate.tracker.accept(record, tick, course.branchCount);
      if (fault !== null) refused.push(`${rate.every}: state at ${tick} (${(raceSeconds(tick)).toFixed(1)} s, branch ${record[REC.BRANCH]}, distance ${record[REC.DIST]!.toFixed(0)}): ${fault}`);
    }
    if (progress.finished) {
      // finishing, as RaceSession times it: its own finish time and its best lap, a moment after the last state
      const best = Math.min(...progress.lapTimes);
      for (const rate of rates) {
        finishFault.push(judgeFinish(rate.tracker, {
          time: progress.finishTime, best, raceNow: raceSeconds(tick) + 0.02, deadline: 0, laps: 3, lapLength: course.mainLength,
        }));
      }
    }
  }
  const catastrophes = session.sim.world.catastrophes.map((c) => c.phase);
  session.dispose();
  const seconds = raceSeconds(tick);
  return { plan, refused, records, recordsBranch, finishFault, seconds, laps, resets, claims: counted, near, allowance, gridSlot: slot, catastrophes };
}

describe('a human who takes chains of hidden routes is never refused (the ride, AC-26)', () => {
  const RIDE_TIMEOUT_MS = 2_400_000;
  const run = (): HumanRun => (humanRun ??= runHuman());

  it('takes a chain of routes on every lap of a three-lap race, and no state, claim or finish is refused', { timeout: RIDE_TIMEOUT_MS }, () => {
    const r = run();
    const { plan, near, allowance } = r;
    process.stdout.write(
      `[ride chain] ${r.seconds.toFixed(0)} s; legs done ${plan.done.join(', ')}; missed ${plan.missed.join(', ') || 'none'}; resets ${r.resets}; `
      + `claims ${r.claims.pickup}+${r.claims.break}+${r.claims.hazard}; per lap credited/driven ${r.laps.map((l) => `${l.credited.toFixed(0)}/${l.driven.toFixed(0)}`).join(', ')}; `
      + `furthest honest values: path ${near.path.toFixed(1)}/${MOVE.pathSlack} m, distance ${near.distance.toFixed(1)}/${allowance.distanceSlack} m, `
      + `pace ${near.pace.toFixed(1)}/${allowance.paceSlack} m\n  ${plan.log.join('\n  ')}\n`,
    );
    expect(r.refused.slice(0, 25)).toEqual([]);
    expect(r.finishFault, 'the finish after three laps, at both state rates').toEqual([null, null]);
    expect(r.resets).toBe(0);
  });

  it('really did take the longest chain a lap allows: the Lotus Crown, the Third Eye and the Organ Pipes on lap 3', { timeout: RIDE_TIMEOUT_MS }, () => {
    const r = run();
    expect(r.plan.missed, 'every route of the plan was driven').toEqual([]);
    expect(r.plan.done).toEqual(['rabbit', 'eye', 'grotto', 'underside', 'mirror', 'bloom', 'eye', 'organ']);
    // the human was credited more than it drove on the last lap: the skips of I, C and H (design: 640 m at most)
    const last = r.laps[2]!;
    expect(last.credited - last.driven, 'metres of lap 3 credited and not driven').toBeGreaterThan(400);
    expect(last.credited - last.driven).toBeLessThan(r.allowance.lapSkip + 300);
    // the course allows the chain (the room derives it from the routes) and an honest boat stays well inside every bucket: a human
    // who flies a route at 70 kt is credited 2 m of race per metre driven at most, far under the 175 m/s the pace bucket leaks at
    expect(r.allowance.lapSkip).toBeGreaterThan(600);
    expect(r.allowance.paceSlack).toBeGreaterThanOrEqual(MOVE.sustainedSlack);
    expect(r.near.pace).toBeLessThan(r.allowance.paceSlack / 2);
    expect(r.near.distance).toBeLessThan(r.allowance.distanceSlack);
    // two catastrophes had landed by lap 3
    expect(r.catastrophes).toEqual([2, 2]);
  });

  it('refuses a dishonest +300 m jump: at the start, and just after the longest chain', { timeout: RIDE_TIMEOUT_MS }, () => {
    const r = run();
    const course = facts('synesthesia');
    const forge = (upTo: number): string | null => {
      const tracker = new SlotTracker(course.gridStart(r.gridSlot));
      const honest = r.records.slice(0, upTo);
      for (const rec of honest) {
        const fault = tracker.accept(rec, rec[REC.TICK]!, course.branchCount);
        if (fault !== null) throw new Error(`the honest states are refused at ${rec[REC.TICK]}: ${fault}`);
      }
      // the very next state, from the same place a moment later, claims 300 m of race distance it did not drive
      const next = Float64Array.from(r.records[upTo]!);
      next[REC.DIST] += 300;
      return tracker.accept(next, next[REC.TICK]!, course.branchCount);
    };
    // a boat that has just left the Organ Pipes holds the fullest pace bucket there is: it still may not jump
    let afterOrgan = -1;
    for (let i = 1; i < r.records.length - 2; i++) {
      if (r.recordsBranch[i - 1] === RIDE_ROUTE_BRANCH.organ && r.recordsBranch[i] === 0) afterOrgan = i;
    }
    expect(afterOrgan, 'the human left the Organ Pipes').toBeGreaterThan(0);
    for (const at of [30 * 30, afterOrgan, afterOrgan + 45]) {
      expect(forge(at), `a jump of 300 m at state ${at}`).toBe('distance');
    }
    // ... and the same state without the jump is accepted
    const tracker = new SlotTracker(course.gridStart(r.gridSlot));
    for (const rec of r.records.slice(0, afterOrgan + 1)) expect(tracker.accept(rec, rec[REC.TICK]!, course.branchCount)).toBeNull();
  });
});
