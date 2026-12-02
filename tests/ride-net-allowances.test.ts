/**
 * Part 6 of the Synesthesia ride: online allowances derived from a course's routes (net/room/trackFacts.ts and
 * net/room/checks.ts) and the beat swell's per-route opt-out (water/AnalyticalWaves.ts, core/beatClock.ts).
 *
 * AC-19  scripted honest runs that take every chain of routes a lap allows (H + C + I = 640 m is the longest) are
 *        accepted by the checks, and a dishonest +300 m jump is refused.
 * AC-25  at least 60 % of the lap carries the full beat swell and at most 25 % is flat; the calm spots stay.
 *
 * The route table below is the design's (docs/tracks/synesthesia-ride-design.md, section 3 and appendix C): the same
 * lengths and claims the nine hidden routes are being built to, so this file does not wait for them. The tests marked
 * "assembled course" run against the real layout as soon as it holds the nine routes, and are skipped until then.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ALLOWANCE, MOVE, SlotTracker, TOP_SPEED, judgeFinish, type Allowance, type StateFault,
} from '../src/net/room/checks';
import {
  HONEST_SPEED, PACE_SLACK_MAX, SKIP_RULE, createTrackFacts, deriveAllowance, routeChains, routeFacts,
  trackFactsFromLayout, type RouteFacts,
} from '../src/net/room/trackFacts';
import {
  JUNCTION_INNER_M, beatSwell, junctionWeight, swellCoverage, type BeatSwellSample,
} from '../src/core/beatClock';
import type { BranchDef } from '../src/core/types';
import { createFlatLayout } from '../src/physics/testing';
import { RIDE_CALM_S, RIDE_LAP_M } from '../src/tracks/layouts/ride/landmarks';
import { buildRideMain } from '../src/tracks/layouts/ride/main';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField, swellJoints } from '../src/water/AnalyticalWaves';
import { stateRecord } from './net.room.harness';

// ───────────────────────── the nine routes, as the design lists them ─────────────────────────

const LAP = RIDE_LAP_M; // 4866

function route(
  branch: number, name: string, entryS: number, exitS: number, drive: number, extra: Partial<RouteFacts> = {},
): RouteFacts {
  const claim = exitS - entryS;
  return { branch, name, entryS, exitS, drive, claim, skip: claim - drive, parent: 0, secret: true, opensLap: 1, ...extra };
}

/** Section 3 of the design: route metres, claimed s range, saved metres. H opens with its catastrophe on lap 2, I on lap 2 too. */
const A = route(1, 'The Rabbit Hole', 446, 866, 473);
const B = route(2, 'The Lava Lamp Grotto', 652, 972, 321);
const C = route(3, 'The Third Eye', 2255, 2730, 404);
const D = route(4, 'The Mobius Underside', 1822, 2190, 452);
const E = route(5, 'The Heart Chamber', 2745, 2978, 270);
const F = route(6, 'The Pearl', 2762, 2976, 336, { parent: 5 });
const G = route(7, 'The Mirror World', 2996, 3740, 615);
const H = route(8, 'The Organ Pipes', 2954, 3724, 390, { opensLap: 2 });
const I = route(9, 'The Lotus Crown', 104, 624, 331, { opensLap: 2 });
const NINE: readonly RouteFacts[] = [A, B, C, D, E, F, G, H, I];
const BRANCHES = NINE.length + 1;
const byBranch = (b: number): RouteFacts => NINE.find((r) => r.branch === b)!;

describe('the design table', () => {
  it('has the saves the design lists (negative: a detour that costs distance)', () => {
    expect(NINE.map((r) => Math.round(r.skip))).toEqual([-53, -1, 71, -84, -37, -122, 129, 380, 189]);
  });
});

// ───────────────────────── scripted honest boats ─────────────────────────

interface Piece { t0: number; t1: number; x0: number; x1: number; d0: number; d1: number; branch: number }

interface Script {
  readonly pieces: Piece[];
  readonly lapTimes: number[];
  readonly end: number; // race seconds at the line
}

/**
 * One boat's whole race as pieces of constant speed: it drives the main loop at `vMain` and each route it takes at
 * `vRoute`, credited what the route credits (race distance runs evenly along a route). `take(lap)` lists the branches
 * taken in a lap in order; a route off a route is listed after its parent and splits the parent's run in two.
 */
function script(opts: {
  lapLength: number; laps: number; routes: readonly RouteFacts[]; take(lap: number): readonly number[];
  vMain: number; vRoute: number;
  /** Race distance the boat starts with (the grid is ahead of the line), credited in lap 1. */
  start?: number;
}): Script {
  const { lapLength, laps, routes, vMain, vRoute } = opts;
  const pieces: Piece[] = [];
  const lapTimes: number[] = [];
  const start = opts.start ?? 0;
  let t = 0;
  let x = 0;
  let d = start;
  let lapStart = 0;
  const push = (credit: number, drive: number, speed: number, branch: number): void => {
    if (!(credit > 0) && !(drive > 0)) return;
    const dt = drive / speed;
    pieces.push({ t0: t, t1: t + dt, x0: x, x1: x + drive, d0: d, d1: d + credit, branch });
    t += dt;
    x += drive;
    d += credit;
  };
  for (let lap = 1; lap <= laps; lap++) {
    const base = (lap - 1) * lapLength;
    const taken = [...opts.take(lap)].map((b) => routes.find((r) => r.branch === b)!);
    let at = lap === 1 ? start : 0; // lap position already credited
    for (let i = 0; i < taken.length; i++) {
      const r = taken[i]!;
      if (r.entryS < at) continue; // a route behind the grid is not taken
      if (r.entryS > at) push(r.entryS - at, r.entryS - at, vMain, 0);
      const child = taken[i + 1]?.parent === r.branch ? taken[i + 1]! : null;
      if (child) {
        const perClaim = r.drive / r.claim;
        push(child.entryS - r.entryS, (child.entryS - r.entryS) * perClaim, vRoute, r.branch);
        push(child.claim, child.drive, vRoute, child.branch);
        push(r.exitS - child.exitS, (r.exitS - child.exitS) * perClaim, vRoute, r.branch);
        i++;
      } else {
        push(r.claim, r.drive, vRoute, r.branch);
      }
      at = r.exitS;
    }
    if (lapLength > at) push(lapLength - at, lapLength - at, vMain, 0);
    expect(d).toBeCloseTo(base + lapLength, 6);
    lapTimes.push(t - lapStart);
    lapStart = t;
  }
  return { pieces, lapTimes, end: t };
}

interface Run { fault: string | null; tracker: SlotTracker }

/** Feeds a script to a tracker as a human's states, one every `every` ticks, the way the wire carries them. */
function drive(tracker: SlotTracker, s: Script, every = 4, stopAt = Infinity, branchCount = BRANCHES): Run {
  const o = tracker.history.latest(); // the grid pose: the boat drives from it along +x
  let piece = 0;
  for (let tick = 480 + every; ; tick += every) {
    const seconds = (tick - 480) / 120;
    if (seconds >= s.end || seconds > stopAt) break;
    while (s.pieces[piece]!.t1 < seconds) piece++;
    const p = s.pieces[piece]!;
    const f = (seconds - p.t0) / (p.t1 - p.t0);
    const fault: StateFault | null = tracker.accept(
      stateRecord({
        raceId: 1, tick, x: o.x + p.x0 + (p.x1 - p.x0) * f, y: o.y, z: o.z, distance: p.d0 + (p.d1 - p.d0) * f,
        branch: p.branch,
      }),
      tick, branchCount,
    );
    if (fault !== null) return { fault: `${fault} at ${seconds.toFixed(2)} s, distance ${(p.d0 + (p.d1 - p.d0) * f).toFixed(0)}`, tracker };
  }
  return { fault: null, tracker };
}

const GRID = { x: 0, y: 0, z: 0, distance: 0 };
const withAllowance = (allowance: Allowance | undefined): SlotTracker => new SlotTracker({ ...GRID, allowance });

/** The finish a script ends in, judged the way RaceRun judges it (it lands a moment after the last state). */
function finishOf(run: Run, s: Script, laps: number, lapLength: number) {
  return judgeFinish(run.tracker, {
    time: s.end, best: Math.min(...s.lapTimes), raceNow: s.end + 0.05, deadline: 0, laps, lapLength,
  });
}

// ───────────────────────── change 12: allowances from the layout ─────────────────────────

describe('allowances derived from the nine routes', () => {
  const derived = deriveAllowance(NINE, LAP);

  it('all nine pass the two limits the checks give a single route, so the layout has no issue', () => {
    expect(derived.issues).toEqual([]);
    for (const r of NINE) {
      expect(r.skip, r.name).toBeLessThanOrEqual(SKIP_RULE.base + SKIP_RULE.perDrive * r.drive);
      expect(r.claim / r.drive, r.name).toBeLessThanOrEqual(SKIP_RULE.ratio);
    }
    // The rule is the checks' own limits at the honest speed: 175 / 120 - 1 = 0.458 and 350 / 120 = 2.917.
    expect(SKIP_RULE.perDrive).toBeLessThanOrEqual(TOP_SPEED / HONEST_SPEED - 1);
    expect(SKIP_RULE.ratio).toBeLessThanOrEqual(MOVE.distanceRate / HONEST_SPEED);
  });

  it('the most one lap can chain is H + C + I, 640 m', () => {
    expect(derived.lapSkip).toBeCloseTo(H.skip + C.skip + I.skip, 6);
    expect(Math.round(derived.lapSkip)).toBe(640);
    expect([...derived.bestChain].sort()).toEqual([C.branch, H.branch, I.branch].sort());
    expect(derived.allowance.lapSkip).toBe(derived.lapSkip);
  });

  it('every chain a lap allows is a set of routes that do not overlap, and none beats the best', () => {
    for (const lap of [1, 2, 3]) {
      const chains = routeChains(NINE, LAP, lap);
      expect(chains.length).toBeGreaterThan(20);
      for (const chain of chains) {
        const total = chain.reduce((sum, b) => sum + byBranch(b).skip, 0);
        // a route off a route adds its own saving only through the parent; the Pearl costs distance
        expect(total, chain.join()).toBeLessThanOrEqual(derived.lapSkip + 1e-9);
        const tops = chain.map(byBranch).filter((r) => r.parent === 0).sort((x, y) => x.entryS - y.entryS);
        for (let k = 1; k < tops.length; k++) expect(tops[k]!.entryS, chain.join()).toBeGreaterThanOrEqual(tops[k - 1]!.exitS);
        for (const b of chain) {
          if (byBranch(b).parent !== 0) expect(chain, 'a child comes with its parent').toContain(byBranch(b).parent);
          expect(byBranch(b).opensLap, `branch ${b} on lap ${lap}`).toBeLessThanOrEqual(lap);
        }
      }
    }
    // lap 3 has the chain I, C, H and the one with E then F in it; lap 1 has neither I nor H
    const lap3 = routeChains(NINE, LAP, 3).map((c) => c.join());
    expect(new Set(lap3).size).toBe(lap3.length);
    expect(lap3).toContain([I, C, H].map((r) => r.branch).join());
    expect(lap3).toContain([E, F].map((r) => r.branch).join());
    // H and G, and A and B, share road: no chain has both
    const has = (chains: number[][], a: number, b: number): boolean => chains.some((c) => c.includes(a) && c.includes(b));
    expect(has(routeChains(NINE, LAP, 3), H.branch, G.branch)).toBe(false);
    expect(has(routeChains(NINE, LAP, 3), A.branch, B.branch)).toBe(false);
    expect(has(routeChains(NINE, LAP, 3), E.branch, G.branch)).toBe(true);
    // the two routes a catastrophe opens do not exist on lap 1
    const lap1 = routeChains(NINE, LAP, 1);
    expect(lap1.some((c) => c.includes(H.branch) || c.includes(I.branch))).toBe(false);
  });

  it('the worst chain at the honest speed needs far less than the 400 m the checks already hold, so none is widened', () => {
    // H alone: 770 m credited over 390 m driven at 120 m/s is 201 m ahead of the top speed.
    expect(derived.chainPeak).toBeGreaterThan(190);
    expect(derived.chainPeak).toBeLessThan(215);
    expect(derived.allowance.paceSlack).toBe(MOVE.sustainedSlack);
    expect(derived.allowance.distanceRate).toBe(MOVE.distanceRate);
    expect(derived.allowance.distanceSlack).toBe(MOVE.distanceSlack);
  });

  it('a faster boat needs more: the chain peak grows with speed, and at the top speed nothing empties the bucket', () => {
    const peaks = [80, 100, 120, 140, 160].map((v) => deriveAllowance(NINE, LAP, v).chainPeak);
    for (let k = 1; k < peaks.length; k++) expect(peaks[k]!).toBeGreaterThanOrEqual(peaks[k - 1]!);
    expect(peaks[0]!).toBe(0); // at 80 m/s every route is driven for longer than it credits
    // at 175 m/s a boat never leaves the bucket's rate: the skips of a lap add up
    expect(deriveAllowance(NINE, LAP, TOP_SPEED).chainPeak).toBeGreaterThanOrEqual(derived.lapSkip);
  });

  it('a route off a route is folded into its parent: the Pearl is a longer way round, so E stays a small detour', () => {
    const only = deriveAllowance([E, F], LAP);
    expect(only.lapSkip).toBe(0); // nothing in E or F credits more than it drives
    const shortcutPearl = { ...F, drive: 120, skip: F.claim - 120 }; // a child that is quicker than what it replaces
    const folded = deriveAllowance([E, shortcutPearl], LAP);
    // E drives 270 m for 233 m credited; its 214 m stretch costs 248 m of E, the child replaces it with 120 m
    expect(folded.lapSkip).toBeCloseTo(E.claim - (E.drive - F.claim * (E.drive / E.claim) + 120), 6);
    expect(folded.lapSkip).toBeGreaterThan(0);
  });

  it('skipAhead counts only the routes still in front of the boat, in the laps they exist', () => {
    const a = derived.allowance;
    // lap 1: C and G are all that exists; laps 2 and 3 have the full chain (I, C, H)
    expect(a.skipAhead(0, 3)).toBeCloseTo(C.skip + G.skip + 2 * 640, 6);
    expect(a.skipAhead(0, 1)).toBeCloseTo(C.skip + G.skip, 6);
    // lap 3, at the mouth of H: only H (G overlaps it) is left
    expect(a.skipAhead(2 * LAP + 2954, 3)).toBeCloseTo(H.skip, 6);
    // half way along H, half of its saving is left
    expect(a.skipAhead(2 * LAP + 2954 + 385, 3)).toBeCloseTo(H.skip / 2, 0);
    // past the last route, and past the finish
    expect(a.skipAhead(2 * LAP + 3800, 3)).toBe(0);
    expect(a.skipAhead(3 * LAP, 3)).toBe(0);
    expect(a.skipAhead(-5, 1)).toBeCloseTo(C.skip + G.skip, 6);
  });

  it('flags a route that breaks the rules it is derived under', () => {
    const tooMuch = route(1, 'Too long a skip', 500, 1500, 300); // 700 m skip over 300 m driven
    expect(deriveAllowance([tooMuch], LAP).issues.join('\n')).toMatch(/skips 700 m over 300 m/);
    const steep = route(1, 'Too steep', 500, 1000, 150); // 3.33 m credited per metre driven
    expect(deriveAllowance([steep], LAP).issues.join('\n')).toMatch(/3\.33 m per metre driven/);
    const frozen = route(1, 'Frozen', 500, 500, 200);
    expect(deriveAllowance([frozen], LAP).issues.join('\n')).toMatch(/progress would freeze/);
    // an exit behind the entry makes the claim nearly a whole lap: progress would read as a step backwards
    const backwards = route(1, 'Backwards', 3000, 2950, 100, { claim: LAP - 50, skip: LAP - 150 });
    expect(deriveAllowance([backwards], LAP).issues.join('\n')).toMatch(/over half a lap/);
  });
});

describe('honest scripted runs on the nine routes (AC-19)', () => {
  const allowance = deriveAllowance(NINE, LAP).allowance;
  // main speed, route speed in m/s: a slow lap, the honest ceiling the limits are derived at, and a booster-fast one
  const SPEEDS = [[70, 100], [100, HONEST_SPEED], [110, 140]] as const;

  it('takes every chain of routes a lap allows, on the last lap, at three speeds: nothing is refused, the finish stands', () => {
    let runs = 0;
    for (const chain of routeChains(NINE, LAP, 3)) {
      for (const [vMain, vRoute] of SPEEDS) {
        const s = script({ lapLength: LAP, laps: 3, routes: NINE, take: (lap) => (lap === 3 ? chain : []), vMain, vRoute });
        const run = drive(withAllowance(allowance), s, 4);
        expect(run.fault, `chain ${chain.join('>')} at ${vMain}/${vRoute} m/s`).toBeNull();
        expect(finishOf(run, s, 3, LAP), `finish of chain ${chain.join('>')} at ${vMain}/${vRoute} m/s`).toBeNull();
        runs++;
      }
    }
    expect(runs).toBeGreaterThan(300);
  });

  it('takes the longest chain on every lap it exists in (C on lap 1, I + C + H on laps 2 and 3) at 60 Hz and 30 Hz', () => {
    const chainOf = (lap: number): number[] => (lap === 1 ? [C.branch] : [I.branch, C.branch, H.branch]);
    for (const every of [2, 4]) {
      for (const [vMain, vRoute] of SPEEDS) {
        const s = script({ lapLength: LAP, laps: 3, routes: NINE, take: chainOf, vMain, vRoute });
        const run = drive(withAllowance(allowance), s, every);
        expect(run.fault, `every ${every} at ${vMain}/${vRoute}`).toBeNull();
        expect(finishOf(run, s, 3, LAP), `finish every ${every} at ${vMain}/${vRoute}`).toBeNull();
      }
    }
  });

  it('also takes them through the checks every course shares (no allowance given): one lap of routes is within the defaults', () => {
    // The nine routes need nothing the defaults do not already give: this is why the derived slack is the floor.
    const s = script({ lapLength: LAP, laps: 3, routes: NINE, take: (lap) => (lap === 1 ? [C.branch] : [I.branch, C.branch, H.branch]), vMain: 100, vRoute: HONEST_SPEED });
    expect(drive(withAllowance(undefined), s, 4).fault).toBeNull();
  });

  it('refuses a dishonest +300 m jump, in one record or in a quarter of a second, wherever the boat is', () => {
    // An honest boat on the main loop and, in the third lap, inside each route: then the jump.
    const where = [
      { name: 'on the grid straight', lap: 1, at: 60, take: [] as number[] },
      { name: 'in the lift', lap: 1, at: 380, take: [] },
      { name: 'in the middle of the lap', lap: 2, at: 2000, take: [] },
      { name: 'in the nave', lap: 2, at: 2950, take: [] },
      { name: 'in the superjump', lap: 3, at: 4500, take: [] },
      { name: 'half way through The Organ Pipes', lap: 3, at: 3340, take: [H.branch] },
      { name: 'in The Third Eye', lap: 3, at: 2500, take: [C.branch] },
      { name: 'in The Lotus Crown', lap: 3, at: 380, take: [I.branch] },
    ];
    for (const spot of where) {
      for (const records of [1, 8]) {
        const s = script({
          lapLength: LAP, laps: 3, routes: NINE, take: (lap) => (lap === spot.lap ? spot.take : []),
          vMain: 100, vRoute: HONEST_SPEED,
        });
        const target = (spot.lap - 1) * LAP + spot.at;
        const reach = s.pieces.find((p) => p.d1 >= target)!;
        const stopAt = reach.t0 + ((target - reach.d0) / (reach.d1 - reach.d0)) * (reach.t1 - reach.t0);
        const tracker = withAllowance(allowance);
        expect(drive(tracker, s, 4, stopAt).fault, spot.name).toBeNull();
        // the next states: the boat carries on at its own speed, and claims 300 m more than it has covered
        const last = tracker.history.latest();
        const speed = 100;
        let fault: StateFault | null = null;
        for (let k = 1; k <= records && fault === null; k++) {
          const tick = last.tick + k * 2;
          fault = tracker.accept(
            stateRecord({
              raceId: 1, tick, x: last.x + (speed * (2 * k)) / 120, distance: last.distance + (speed * 2 * k) / 120 + (300 * k) / records,
              branch: reach.branch,
            }),
            tick, BRANCHES,
          );
        }
        expect(fault, `${spot.name}, ${records} record(s)`).toBe('distance');
      }
    }
  });

  it('refuses a chain the layout does not have: The Organ Pipes twice in a row, with no road between them', () => {
    // Each is 780 m credited over 390 m driven: 211 m ahead of the top speed at the honest speed, twice is over 400.
    const twice: RouteFacts[] = [route(1, 'H', 1000, 1780, 390), route(2, 'H again', 1780, 2560, 390)];
    const s = script({ lapLength: LAP, laps: 1, routes: twice, take: () => [1, 2], vMain: HONEST_SPEED, vRoute: HONEST_SPEED });
    const run = drive(withAllowance(deriveAllowance(NINE, LAP).allowance), s, 4);
    expect(run.fault).toMatch(/^pace /);
  });

  it('the Solaris and Ironvale checks are what they were: defaults for the buckets, a looser finish only where a route allows', () => {
    for (const id of ['solaris', 'ironvale'] as const) {
      const layout = getTrackLayout(id);
      const spline = new TrackSpline(layout.branches);
      const routes = routeFacts(layout, spline);
      const d = deriveAllowance(routes, spline.mainLength);
      expect(d.issues, id).toEqual([]);
      expect(d.allowance.paceSlack, id).toBe(MOVE.sustainedSlack);
      expect(d.allowance.distanceRate, id).toBe(MOVE.distanceRate);
      expect(d.allowance.distanceSlack, id).toBe(MOVE.distanceSlack);
      // their skip per lap: Solaris Inner Temple Run + Grotto Vault, Ironvale Gantry Graveyard + Floodgate Sluice
      expect(d.lapSkip, id).toBeGreaterThan(id === 'solaris' ? 330 : 470);
      expect(d.lapSkip, id).toBeLessThan(id === 'solaris' ? 350 : 490);
    }
  });
});

describe('the finish estimate comes from the layout', () => {
  /** A short course whose one route ends 100 m before the line: it credits 450 m it does not drive. */
  const SHORT_LAP = 3000;
  const nearTheLine = route(1, 'Near the line', 2000, 2900, 450);

  it('refuses an honest finish after a route that ends near the line under the defaults, and accepts it with the derived estimate', () => {
    const s = script({ lapLength: SHORT_LAP, laps: 1, routes: [nearTheLine], take: () => [1], vMain: HONEST_SPEED, vRoute: HONEST_SPEED });
    const derived = deriveAllowance([nearTheLine], SHORT_LAP);
    expect(derived.issues).toEqual([]);

    const plain = drive(withAllowance(undefined), s, 4);
    expect(plain.fault).toBeNull(); // the states themselves are fine either way
    expect(finishOf(plain, s, 1, SHORT_LAP)).toBe('unreachable');

    const own = drive(withAllowance(derived.allowance), s, 4);
    expect(own.fault).toBeNull();
    expect(finishOf(own, s, 1, SHORT_LAP)).toBeNull();
  });

  it('still refuses a finish faster than the route can make it', () => {
    const s = script({ lapLength: SHORT_LAP, laps: 1, routes: [nearTheLine], take: () => [1], vMain: HONEST_SPEED, vRoute: HONEST_SPEED });
    const derived = deriveAllowance([nearTheLine], SHORT_LAP).allowance;
    const run = drive(withAllowance(derived), s, 4);
    // 3000 m credited, 450 m of it skipped: no boat arrives in less than (3000 - 450 - what it had) / 175 after a state
    const early = { time: s.end - 6, best: s.end - 6, raceNow: s.end + 0.05, deadline: 0, laps: 1, lapLength: SHORT_LAP };
    expect(judgeFinish(run.tracker, early)).toBe('unreachable');
  });

  it('a best lap cannot be faster than the lap less its chain of routes (640 m on the ride, 400 m before)', () => {
    const allowance = deriveAllowance(NINE, LAP).allowance;
    const claim = (best: number) => ({ time: 3 * best, best, raceNow: 3 * best + 0.05, deadline: 0, laps: 3, lapLength: LAP });
    const floorNow = (LAP - Math.max(allowance.paceSlack, allowance.lapSkip)) / TOP_SPEED - 0.5;
    const floorBefore = (LAP - MOVE.sustainedSlack) / TOP_SPEED - 0.5;
    expect(floorNow).toBeLessThan(floorBefore);
    expect(judgeFinish(withAllowance(allowance), claim(floorNow - 0.2))).toBe('lap');
    // between the two floors the old estimate says 'lap' and the derived one lets it through to the other checks
    const between = (floorNow + floorBefore) / 2;
    expect(judgeFinish(withAllowance(undefined), claim(between))).toBe('lap');
    expect(judgeFinish(withAllowance(allowance), claim(between))).not.toBe('lap');
  });
});

describe('a layout that needs more than the defaults is given what it needs', () => {
  // Two routes 100 m apart, each inside both limits alone (300 m skip over 167 m, 2.87 credited per metre), whose
  // pace buckets add at the honest speed: 236 m, less 46 m of road, plus 236 m is 427 m, over the 400 m of the defaults.
  const R1 = route(1, 'First', 500, 980, 167);
  const R2 = route(2, 'Second', 1080, 1560, 167);
  const derived = deriveAllowance([R1, R2], LAP);

  it('widens the pace slack by the chain, with a margin, and says nothing is wrong with either route', () => {
    expect(derived.issues).toEqual([]);
    expect(derived.chainPeak).toBeGreaterThan(420);
    expect(derived.chainPeak).toBeLessThan(435);
    expect(derived.allowance.paceSlack).toBeGreaterThan(MOVE.sustainedSlack);
    expect(derived.allowance.paceSlack).toBeGreaterThanOrEqual(Math.ceil(derived.chainPeak * 1.25));
    expect(derived.allowance.paceSlack).toBeLessThanOrEqual(PACE_SLACK_MAX);
  });

  it('accepts the honest chain with the derived allowance, and refuses it with the defaults', () => {
    const s = script({ lapLength: LAP, laps: 1, routes: [R1, R2], take: () => [1, 2], vMain: HONEST_SPEED, vRoute: HONEST_SPEED });
    expect(drive(withAllowance(derived.allowance), s, 4).fault).toBeNull();
    expect(drive(withAllowance(undefined), s, 4).fault).toMatch(/^pace /);
  });

  it('still refuses a +300 m jump, and a chain longer than the layout has', () => {
    const tracker = withAllowance(derived.allowance);
    const s = script({ lapLength: LAP, laps: 1, routes: [R1, R2], take: () => [], vMain: 100, vRoute: 100 });
    expect(drive(tracker, s, 4, 5).fault).toBeNull();
    const last = tracker.history.latest();
    expect(tracker.accept(stateRecord({ raceId: 1, tick: last.tick + 2, x: last.x + 1.7, distance: last.distance + 301.7 }), last.tick + 2, 3)).toBe('distance');
    // a third route straight after the second is not in the layout: the bucket that held two cannot hold three
    const three = [R1, R2, route(3, 'Third', 1660, 2140, 167)];
    const run = drive(withAllowance(derived.allowance), script({ lapLength: LAP, laps: 1, routes: three, take: () => [1, 2, 3], vMain: HONEST_SPEED, vRoute: HONEST_SPEED }), 4);
    expect(run.fault).toMatch(/^pace /);
  });

  it('never widens past the cap: a chain that would need more is an issue of the layout, not a bigger window', () => {
    const many = [1, 2, 3, 4].map((i) => route(i, `R${i}`, 500 * i, 500 * i + 480, 167)); // 313 m skip each, 20 m apart
    const wide = deriveAllowance(many, LAP);
    expect(wide.allowance.paceSlack).toBe(PACE_SLACK_MAX);
    expect(wide.issues.join('\n')).toMatch(/pace slack/);
  });
});

describe('the facts of a course (net/room/trackFacts)', () => {
  it('every grid position carries the course allowance, and Solaris and Ironvale get the same buckets as before', () => {
    for (const id of ['solaris', 'ironvale'] as const) {
      const facts = createTrackFacts(id);
      expect(facts.allowance, id).toBeDefined();
      for (let g = 0; g < 12; g++) expect(facts.gridStart(g).allowance, `${id} ${g}`).toBe(facts.allowance);
      expect(facts.routes!.length, id).toBe(facts.branchCount - 1);
      expect(facts.allowanceIssues, id).toEqual([]);
      const tracker = new SlotTracker(facts.gridStart(0));
      expect(tracker.allowance.paceSlack, id).toBe(DEFAULT_ALLOWANCE.paceSlack);
      expect(tracker.allowance.distanceRate, id).toBe(DEFAULT_ALLOWANCE.distanceRate);
      expect(tracker.allowance.distanceSlack, id).toBe(DEFAULT_ALLOWANCE.distanceSlack);
    }
  });

  it('a course without routes is judged by the defaults', () => {
    const noRoutes = trackFactsFromLayout(createFlatLayout(2600, 40));
    expect(noRoutes.routes).toEqual([]);
    expect(noRoutes.allowanceIssues).toEqual([]);
    expect(noRoutes.allowance).toBe(DEFAULT_ALLOWANCE);
    expect(noRoutes.gridStart(0).allowance).toBe(DEFAULT_ALLOWANCE);
  });

  it('knows which lap a catastrophe-gated route exists from', () => {
    const facts = createTrackFacts('solaris');
    const breakwater = facts.routes!.find((r) => r.name === 'Breakwater Leap')!;
    expect(breakwater.opensLap).toBe(getTrackLayout('solaris').catastrophes[0]!.triggerLap);
    expect(facts.routes!.find((r) => r.name === 'Grotto Vault')!.opensLap).toBe(1);
  });
});

// ───────────────────────── change 6 and AC-25: the beat swell ─────────────────────────

/** The main loop of the ride with a stub of every hidden route on it (entry and exit where the design puts them). */
function rideSpline(optOut: boolean | undefined, extra: readonly BranchDef[] = []): TrackSpline {
  const stub = (r: RouteFacts): BranchDef => ({
    name: r.name, kind: 'alt', closed: false, risk: 0, targetSpeedKt: 100, entryS: r.entryS, exitS: r.exitS,
    points: [{ x: 9000, y: 0, z: 100 * r.branch, w: 10 }, { x: 9300, y: 0, z: 100 * r.branch, w: 10 }],
    secret: { id: `s${r.branch}`, name: r.name, petal: r.branch - 1, ...(optOut === undefined ? {} : { swellOptOut: optOut }), ...(r.parent ? { parent: r.parent } : {}) },
  });
  return new TrackSpline([buildRideMain(), ...NINE.map(stub), ...extra]);
}

const RIDE_WAVES = { ...TEST_WAVES, beatSwell: { gain: 1, wavelength: 38.4, calmAt: [...RIDE_CALM_S] } };

describe('the beat swell and the hidden routes (change 6, AC-25)', () => {
  it('the main loop of the ride is the design lap', () => {
    expect(rideSpline(undefined).mainLength).toBeCloseTo(LAP, -1);
  });

  it('nine hidden routes flatten nothing: the only joints are the three calm spots', () => {
    const spline = rideSpline(undefined);
    expect(spline.branchCount).toBe(10);
    for (let b = 1; b < 10; b++) expect(spline.branchInfo(b).swellOptOut, `branch ${b}`).toBe(true);
    expect(swellJoints(spline)).toEqual([]);
    const field = new WaterField(spline, RIDE_WAVES).beatSwellField!;
    expect(field.joints).toEqual([4112, 4242, 4412]);
    expect(field.joints).toEqual([...RIDE_CALM_S]);
  });

  it('holds AC-25: at least 60 % of the lap at full swell, at most 25 % flat (87.7 % and 9.2 %)', () => {
    const field = new WaterField(rideSpline(undefined), RIDE_WAVES).beatSwellField!;
    const coverage = swellCoverage(field.joints, field.length);
    expect(coverage.full).toBeGreaterThanOrEqual(0.6);
    expect(coverage.flat).toBeLessThanOrEqual(0.25);
    expect(coverage.full).toBeCloseTo(0.877, 2);
    expect(coverage.flat).toBeCloseTo(0.0925, 2);
    expect(coverage.mean).toBeGreaterThan(0.85);
  });

  it('would fail AC-25 without the opt-out: the same nine routes with joints at every mouth flatten most of the lap', () => {
    const spline = rideSpline(false);
    const joints = swellJoints(spline);
    expect(joints.length).toBe(18);
    const coverage = swellCoverage([...joints, ...RIDE_CALM_S], spline.mainLength);
    expect(coverage.full).toBeLessThan(0.6);
    expect(coverage.flat).toBeGreaterThan(0.25);
  });

  it('keeps the calm spots calm and the swell alive at every mouth', () => {
    const field = new WaterField(rideSpline(undefined), RIDE_WAVES).beatSwellField!;
    for (const s of RIDE_CALM_S) {
      for (let d = -JUNCTION_INNER_M; d <= JUNCTION_INNER_M; d += 10) {
        expect(junctionWeight(s + d, field.joints, field.length), `calm ${s} ${d}`).toBe(0);
      }
    }
    // every mouth and exit of the nine routes is at full strength, and moves with the music
    const out: BeatSwellSample = { h: 0, dhds: 0 };
    for (const r of NINE) {
      for (const s of [r.entryS, r.exitS]) {
        expect(junctionWeight(s, field.joints, field.length), `${r.name} at ${s}`).toBe(1);
        let peak = 0;
        for (let t = 4; t < 10; t += 0.05) peak = Math.max(peak, Math.abs(beatSwell(s, t, field, out).h));
        expect(peak, `${r.name} at ${s}`).toBeGreaterThan(0.2);
      }
    }
    // and the calm spots do not move at any time
    for (const s of RIDE_CALM_S) {
      for (let t = 4; t < 10; t += 0.05) expect(Math.abs(beatSwell(s, t, field, out).h), `calm ${s} at ${t}`).toBe(0);
    }
  });

  it('an ordinary side route keeps both its joints, hidden or not: only a secret opts out, and it can opt back in', () => {
    const ordinary: BranchDef = {
      name: 'Plain side route', kind: 'alt', closed: false, risk: 0, targetSpeedKt: 100, entryS: 3300, exitS: 3500,
      points: [{ x: 9000, y: 0, z: 2000, w: 10 }, { x: 9300, y: 0, z: 2000, w: 10 }],
    };
    const spline = rideSpline(undefined, [ordinary]);
    expect(spline.branchInfo(10).swellOptOut).toBe(false);
    expect(swellJoints(spline)).toEqual([3300, 3500]);
    expect(new WaterField(spline, RIDE_WAVES).beatSwellField!.joints).toEqual([3300, 3500, ...RIDE_CALM_S]);
    // swellOptOut: false puts a secret's joints back
    const kept = rideSpline(false);
    expect(swellJoints(kept)).toContain(C.entryS);
    expect(swellJoints(kept)).toContain(C.exitS);
  });

  it('swellCoverage measures what it says', () => {
    // one joint on a 1000 m lap: flat within 80 m either side, full beyond 150 m
    const c = swellCoverage([500], 1000, 1);
    expect(c.flat).toBeCloseTo(0.16, 2);
    expect(c.full).toBeCloseTo(0.7, 2);
    expect(c.mean).toBeGreaterThan(0.7);
    expect(c.mean).toBeLessThan(0.95);
    expect(swellCoverage([], 1000)).toEqual({ full: 1, flat: 0, mean: 1 });
    // a joint near the line counts the same as one mid-lap (the lap wraps)
    expect(swellCoverage([10], 1000, 1).flat).toBeCloseTo(0.16, 2);
    // the answer does not depend on the cell size
    expect(swellCoverage([4112, 4242, 4412], LAP, 4).full).toBeCloseTo(swellCoverage([4112, 4242, 4412], LAP, 1).full, 2);
  });
});

// ───────────────────────── the assembled course ─────────────────────────

/** True once the layout of Synesthesia Rapids has its nine hidden routes (the assembly part has landed). */
function assembled(): boolean {
  try {
    return getTrackLayout('synesthesia').branches.filter((b) => b.secret !== undefined).length === 9;
  } catch {
    return false;
  }
}
const HAS_RIDE = assembled();

const skipOf = (routes: readonly RouteFacts[], chain: readonly number[]): number =>
  chain.reduce((sum, b) => sum + routes.find((r) => r.branch === b)!.skip, 0);

describe.skipIf(!HAS_RIDE)('the assembled course', () => {
  // built on first use: a skipped suite must not build a course that is not there yet
  let built: ReturnType<typeof createTrackFacts> | null = null;
  const course = (): ReturnType<typeof createTrackFacts> => (built ??= createTrackFacts('synesthesia'));
  const layout = (): ReturnType<typeof getTrackLayout> => getTrackLayout('synesthesia');

  it('every route obeys the limits the allowances are derived under, and the pace slack stays at its floor', () => {
    const facts = course();
    expect(facts.routes!.length).toBe(layout().branches.length - 1);
    expect(facts.allowanceIssues).toEqual([]);
    expect(facts.allowance!.paceSlack).toBe(MOVE.sustainedSlack);
    expect(facts.allowance!.distanceRate).toBe(MOVE.distanceRate);
  });

  it('the longest chain a lap allows is still H, C and I (640 m in the design), and fits the widest the checks will go', () => {
    const facts = course();
    const routes = facts.routes!;
    const derived = deriveAllowance(routes, facts.mainLength);
    const names = derived.bestChain.map((b) => routes.find((r) => r.branch === b)!.name).sort();
    expect(names).toEqual(['The Lotus Crown', 'The Organ Pipes', 'The Third Eye']);
    expect(facts.allowance!.lapSkip).toBeCloseTo(skipOf(routes, derived.bestChain), 6);
    expect(facts.allowance!.lapSkip).toBeGreaterThanOrEqual(600);
    expect(facts.allowance!.lapSkip).toBeLessThanOrEqual(PACE_SLACK_MAX);
  });

  it('no route or chain is refused by the pace limit at 140 m/s (272 kt), well past the fastest hull\'s Overdrive', () => {
    const facts = course();
    const fast = deriveAllowance(facts.routes!, facts.mainLength, 140);
    expect(fast.chainPeak).toBeLessThanOrEqual(facts.allowance!.paceSlack);
    // and none of them asks for more than the distance limit gives at that speed (350 m/s)
    for (const r of facts.routes!) expect((140 * r.claim) / r.drive, r.name).toBeLessThanOrEqual(MOVE.distanceRate);
  });

  it('accepts honest scripted runs over every chain of the real routes at the honest speed, and refuses a +300 m jump', () => {
    const facts = course();
    const routes = facts.routes!;
    const lapLength = facts.mainLength;
    const grid = facts.gridStart(0);
    const chains = routeChains(routes, lapLength, 3);
    expect(chains.length).toBeGreaterThan(10);
    for (const chain of chains) {
      for (const [vMain, vRoute] of [[100, HONEST_SPEED], [110, 140]] as const) {
        const s = script({ lapLength, laps: 3, routes, take: (lap) => (lap === 3 ? chain : []), vMain, vRoute, start: grid.distance });
        const run = drive(new SlotTracker(grid), s, 4, Infinity, facts.branchCount);
        expect(run.fault, `${chain.join('>')} at ${vRoute} m/s`).toBeNull();
        expect(finishOf(run, s, 3, lapLength), `${chain.join('>')} at ${vRoute} m/s`).toBeNull();
      }
    }
    // the best chain on every lap it exists in
    const best = routeChains(routes, lapLength, 3).reduce((a, c) => (skipOf(routes, c) > skipOf(routes, a) ? c : a));
    const every = script({
      lapLength, laps: 3, routes, vMain: 100, vRoute: HONEST_SPEED, start: grid.distance,
      take: (lap) => best.filter((b) => routes.find((r) => r.branch === b)!.opensLap <= lap),
    });
    const run = drive(new SlotTracker(grid), every, 2, Infinity, facts.branchCount);
    expect(run.fault).toBeNull();
    expect(finishOf(run, every, 3, lapLength)).toBeNull();

    const tracker = new SlotTracker(grid);
    const plain = script({ lapLength, laps: 3, routes, take: () => [], vMain: 100, vRoute: 100, start: grid.distance });
    expect(drive(tracker, plain, 4, 8, facts.branchCount).fault).toBeNull();
    const last = tracker.history.latest();
    const fault = tracker.accept(
      stateRecord({ raceId: 1, tick: last.tick + 2, x: last.x + 1.7, y: last.y, z: last.z, distance: last.distance + 301.7 }),
      last.tick + 2, facts.branchCount,
    );
    expect(fault).toBe('distance');
  });

  it('holds AC-25 on the real water: full swell on at least 60 % of the lap, flat on at most 25 %, calm spots kept', () => {
    const spline = new TrackSpline(layout().branches);
    const field = new WaterField(spline, TRACK_BY_ID.synesthesia.waves).beatSwellField!;
    const coverage = swellCoverage(field.joints, field.length);
    expect(coverage.full).toBeGreaterThanOrEqual(0.6);
    expect(coverage.flat).toBeLessThanOrEqual(0.25);
    for (const calm of [4112, 4242, 4412]) expect(junctionWeight(calm, field.joints, field.length), `s ${calm}`).toBe(0);
    for (let b = 1; b < spline.branchCount; b++) expect(spline.branchInfo(b).swellOptOut, `branch ${b}`).toBe(true);
  });
});

describe('the wire still carries the branch of every route', () => {
  it('a record on any of the nine routes is a branch the checks know', () => {
    const tracker = withAllowance(undefined);
    for (let b = 0; b < BRANCHES; b++) {
      const fault = tracker.accept(stateRecord({ raceId: 1, tick: 600 + b * 4, x: 0, branch: b, distance: 0 }), 700 + b * 4, BRANCHES);
      expect(fault, `branch ${b}`).toBeNull();
    }
    expect(tracker.accept(stateRecord({ raceId: 1, tick: 700, x: 0, branch: BRANCHES, distance: 0 }), 800, BRANCHES)).toBe('branch');
  });
});
