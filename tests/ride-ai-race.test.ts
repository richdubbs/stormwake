/**
 * Synesthesia Rapids as a theme-park ride: full 12-boat, 3-lap AI races on the real physics, real AI and real beat swell
 * (acceptance AC-07 to AC-10 of docs/tracks/synesthesia-ride-design.md). SLOW: three races of about 250 s of simulated
 * time each; nothing else in the suite should depend on this file.
 *
 *  1. MAIN LOOP FIRST. The ride's main loop (ride/main.ts) with only the items the design raced it with: the two bass
 *     ramps, the Ego Lip, the two booster runs, a pickup every 118 m, the checkpoints and the soft landing zones. It
 *     passes today and holds the numbers of the design (3-lap median 253-258 s, best 238-243 s, 323-426 wall events).
 *  2. THE ASSEMBLED COURSE LATER. The same rig on createSynesthesiaLayout() with its full item set and routes. It switches on
 *     by itself as soon as that layout is this ride (Part 8) and then also enforces AC-10: no boat takes a secret.
 *
 * The rig is the one the design measured with: every boat is driven by the AI (attract mode), arcade checkpoint clock off,
 * `barracuda` as boat 0, the shipped wave spec with its beat swell, calm spots at the climb and the lip.
 *
 * AC-07 12 of 12 finish in every seed, 0 resets, no boat under 10 kt for more than 3 s after the first 5 s of the race.
 * AC-08 3-lap median at most 270 s and best at most 250 s.
 * AC-09 wall events per race at most 520.
 * AC-10 (assembled course) 0 boat-laps on any secret branch with ai 'never', and no boat launched onto a ledge by a
 *       feeder ramp (a boat on a ledge has a cursor on a side branch, so the first check covers both).
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import {
  FIXED_DT, KT, createBoatInput, createTrackSample, type RampDef, type TrackLayout, type WaveSetSpec,
} from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import {
  RIDE_BOOSTER_S, RIDE_CALM_S, RIDE_CHECKPOINT_S, RIDE_LANDING_ZONE_S, RIDE_LANDMARKS, RIDE_LAP_M, RIDE_START_S,
} from '../src/tracks/layouts/ride/landmarks';
import { buildRideMain } from '../src/tracks/layouts/ride/main';
import { SYNESTHESIA_WAVES, createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';

// ───────────────────────────── the rig ─────────────────────────────

interface RideRaceStats {
  seed: number;
  boats: number;
  /** boats that completed all laps */
  finished: number;
  laps: number;
  /** simulated seconds when the race ended */
  simS: number;
  /** per finished boat, total of its first `laps` lap times, ascending */
  totals: number[];
  medianTotal: number;
  bestTotal: number;
  worstTotal: number;
  medianLap: number;
  bestLap: number;
  wallEvents: number;
  resets: string[];
  /** boats that stayed under 10 kt for over 3 s after the first 5 s of the race, with the longest streak in s */
  stalls: Array<{ boat: number; seconds: number; at: string }>;
  /** `boat:branch:lap` of every boat that was on a side branch (a secret) at a sample */
  sideBranch: Set<string>;
  /** the three busiest wall-contact places, as `s:count` */
  wallHot: string[];
}

const SLOW_KT = 10 * KT;
const STALL_S = 3;
const AFTER_GO_S = 5;
const MAX_SIM_S = 600;

/** One 12-boat arcade race, every boat AI-driven (attract mode), the way the design measured the main loop. */
function raceRide(layout: TrackLayout, waves: WaveSetSpec, seed: number, laps = 3): RideRaceStats {
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, waves);
  const bus = new EventBus();
  const cfg = { ...defaultRaceConfig('synesthesia', 'arcade', 'barracuda', 0), opponents: 11, checkpointTimer: false, laps, attract: true, seed };
  const ses = createRaceSession(cfg, { layout, spline, water, bus });
  const boats = ses.sim.boats;
  const where = (i: number): string => `b${boats[i]!.cursor.branch}@${Math.round(boats[i]!.cursor.s / 100) * 100}`;
  const resets: string[] = [];
  const hot = new Map<string, number>();
  let walls = 0;
  bus.on('reset', (e) => resets.push(where(e.boat)));
  bus.on('collide:wall', (e) => {
    walls++;
    if (boats[e.boat]) hot.set(where(e.boat), (hot.get(where(e.boat)) ?? 0) + 1);
  });
  const input = createBoatInput();
  ses.begin();
  const slowFor = new Float64Array(boats.length);
  const worstSlow = new Float64Array(boats.length);
  const worstSlowAt: string[] = boats.map(() => '');
  const sideBranch = new Set<string>();
  let goAt = -1;
  let tick = 0;
  const cap = Math.round(MAX_SIM_S / FIXED_DT);
  while (tick++ < cap) {
    ses.fixedStep(input, FIXED_DT);
    if (goAt < 0 && ses.phase === 'racing') goAt = tick;
    const raceS = goAt < 0 ? -1 : (tick - goAt) * FIXED_DT;
    if (raceS >= AFTER_GO_S) {
      for (let i = 0; i < boats.length; i++) {
        const done = ses.progress[i]!.lapTimes.length >= laps;
        const b = boats[i]!;
        if (!done && Math.hypot(b.velocity.x, b.velocity.z) < SLOW_KT) {
          slowFor[i]! += FIXED_DT;
          if (slowFor[i]! > worstSlow[i]!) { worstSlow[i] = slowFor[i]!; worstSlowAt[i] = where(i); }
        } else slowFor[i] = 0;
      }
    }
    if (tick % 12 === 0) {
      for (const b of boats) if (b.cursor.branch > 0) sideBranch.add(`${b.id}:${b.cursor.branch}:${ses.progress[b.id]!.lap}`);
    }
    if (tick % 120 === 0 && ses.progress.every((p) => p.lapTimes.length >= laps)) break;
  }
  const finishers = ses.progress.filter((p) => p.lapTimes.length >= laps);
  const totals = finishers.map((p) => p.lapTimes.slice(0, laps).reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
  const lapTimes = ses.progress.flatMap((p) => p.lapTimes).sort((a, b) => a - b);
  const stalls = [...worstSlow].flatMap((seconds, boat) => (seconds > STALL_S ? [{ boat, seconds, at: worstSlowAt[boat]! }] : []));
  return {
    seed, boats: boats.length, finished: finishers.length, laps, simS: tick * FIXED_DT, totals,
    medianTotal: totals[totals.length >> 1] ?? Infinity, bestTotal: totals[0] ?? Infinity, worstTotal: totals[totals.length - 1] ?? Infinity,
    medianLap: lapTimes[lapTimes.length >> 1] ?? Infinity, bestLap: lapTimes[0] ?? Infinity, wallEvents: walls, resets, stalls, sideBranch,
    wallHot: [...hot].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `${k}:${n}`),
  };
}

const summary = (r: RideRaceStats, label: string): string => (
  `${label} seed ${r.seed}: ${r.finished}/${r.boats} finished, 3-lap best/median/worst ${r.bestTotal.toFixed(0)}/${r.medianTotal.toFixed(0)}/` +
  `${r.worstTotal.toFixed(0)} s, wall events ${r.wallEvents}, resets ${r.resets.length}, stalls ${r.stalls.length}, ` +
  `side-branch samples ${r.sideBranch.size}, hot ${r.wallHot.join(' ')}`
);

// ───────────────────────────── 1. the main loop with the design's stand-in items ─────────────────────────────

/** The beat swell of the shipped course, with the calm spots on the new superjump run. */
const MAIN_WAVES: WaveSetSpec = {
  ...SYNESTHESIA_WAVES,
  beatSwell: { ...SYNESTHESIA_WAVES.beatSwell, calmAt: [...RIDE_CALM_S] },
};

/**
 * The ride's main loop and nothing the AI would have to share with Part 7 or Part 8: ramps (heart 24 x 22, organ 20 x 30,
 * Ego Lip 40 x 32 x 2.4), boosters, one pickup every 118 m, the seven checkpoints and the soft landing zones (design
 * appendix B, 'items that stood in for the real ones').
 */
function mainLoopLayout(): TrackLayout {
  const main = buildRideMain();
  const spline = new TrackSpline([main]);
  const L = spline.mainLength;
  const bass = { rest: 1.2, offsetBeats: 0 };
  const ramps: RampDef[] = [
    { branch: 0, s: RIDE_LANDMARKS.heartRamp.s, u: RIDE_LANDMARKS.heartRamp.u, width: 24, length: 22, height: 3.6, kind: 'wood', beat: bass },
    { branch: 0, s: RIDE_LANDMARKS.organRamp.s, u: RIDE_LANDMARKS.organRamp.u, width: 20, length: 30, height: 3.6, kind: 'wood', yawDeg: -4, beat: bass },
    { branch: 0, s: RIDE_LANDMARKS.lip.s, u: 0, width: 40, length: 32, height: 2.4, kind: 'stone' },
  ];
  const pickups: TrackLayout['pickups'] = [];
  const q = createTrackSample();
  for (let s = 170, i = 0; s < L - 60; s += 118) {
    if (Math.abs(s - RIDE_LANDMARKS.crest.s) < 60) continue;
    spline.sampleAt(0, s, 0, q);
    pickups.push({ branch: 0, s, u: ((i % 3) - 1) * q.halfWidth * 0.3, kind: i % 5 === 4 ? 'crimson' : 'blue' });
    i++;
  }
  return {
    id: 'synesthesia', laps: 3, branches: [main], startS: RIDE_START_S, initialCountdown: 28,
    checkpoints: RIDE_CHECKPOINT_S.map((s, k) => ({ s, bonus: 14, name: `Gate ${k}` })),
    pickups, ramps, obstacles: [], destructibles: [], rings: [], hazards: [],
    boosters: RIDE_BOOSTER_S.map(([s0, s1], k) => ({ branch: 0, s0, s1, accel: 6, maxKt: k === 0 ? 118 : 125, kind: 'vortex' as const })),
    gates: [], curtains: [], tunnels: [], catastrophes: [],
    par: { race: 195, slalom: [60, 68, 76], gauntlet: [62, 70, 78] },
    landingZones: RIDE_LANDING_ZONE_S.map(([s0, s1], k) => ({
      branch: 0, s0, s1, heavyFall: k === 1 ? 40 : 38, toleranceBonusDeg: 8,
    })),
  };
}

const SEEDS = [1, 2, 3] as const;
const MAIN_RACES = new Map<number, RideRaceStats>();
const mainRace = (seed: number): RideRaceStats => {
  let r = MAIN_RACES.get(seed);
  if (!r) { r = raceRide(mainLoopLayout(), MAIN_WAVES, seed); MAIN_RACES.set(seed, r); }
  return r;
};

describe('the ride main loop with ramps and boosters only: 12 boats, 3 laps, real AI (AC-07 to AC-09)', () => {
  it('builds a stand-in layout the sim accepts: 7 checkpoints, 3 ramps, 2 booster runs, a lap of 4866 m', () => {
    const layout = mainLoopLayout();
    expect(layout.branches.length).toBe(1);
    expect(layout.checkpoints.length).toBe(7);
    expect(layout.ramps.map((r) => r.s)).toEqual([2708.5, 2897, 4412]);
    expect(layout.boosters.length).toBe(2);
    expect(Math.abs(new TrackSpline(layout.branches).mainLength - RIDE_LAP_M)).toBeLessThan(2);
    expect(layout.pickups.length).toBeGreaterThan(35);
  });

  for (const seed of SEEDS) {
    it(`seed ${seed}: everybody finishes with no reset and nobody stalls, the pace and the wall count hold`, () => {
      const r = mainRace(seed);
      console.log(summary(r, 'MAIN'));
      // AC-07
      expect(r.finished, `finishers (race ended at ${r.simS.toFixed(0)} s)`).toBe(12);
      expect(r.resets, 'resets').toEqual([]);
      expect(r.stalls, 'boats under 10 kt for over 3 s after the first 5 s').toEqual([]);
      // AC-08
      expect(r.medianTotal, '3-lap median, s').toBeLessThanOrEqual(270);
      expect(r.bestTotal, '3-lap best, s').toBeLessThanOrEqual(250);
      // AC-09
      expect(r.wallEvents, 'wall events').toBeLessThanOrEqual(520);
      // the ride stays a ride: a full lap takes the field a minute and a half, not much more or much less
      expect(r.medianLap).toBeGreaterThan(70);
      expect(r.medianLap).toBeLessThan(100);
      // the main loop alone has no secret to take
      expect(r.sideBranch.size).toBe(0);
    }, 900_000);
  }
});

// ───────────────────────────── 2. the assembled course ─────────────────────────────

/** True once createSynesthesiaLayout() builds this ride (Part 8) instead of v0.2.0. */
function assembledRide(): TrackLayout | null {
  const layout = createSynesthesiaLayout();
  const main = layout.branches[0];
  return main && main.name === 'Synesthesia Rapids' && Math.abs(new TrackSpline(layout.branches).mainLength - RIDE_LAP_M) < 5 ? layout : null;
}

const assembled = assembledRide();
const FULL_RACES = new Map<number, RideRaceStats>();
const fullRace = (seed: number): RideRaceStats => {
  let r = FULL_RACES.get(seed);
  if (!r) { r = raceRide(createSynesthesiaLayout(), TRACK_BY_ID.synesthesia.waves, seed); FULL_RACES.set(seed, r); }
  return r;
};

describe('the assembled course: full item set, hidden routes and the real wave spec (AC-07 to AC-10)', () => {
  for (const seed of SEEDS) {
    it.runIf(assembled !== null)(`seed ${seed}: everybody finishes, nobody stalls, the pace holds, and nobody takes a secret`, () => {
      const r = fullRace(seed);
      console.log(summary(r, 'FULL'));
      // AC-07
      expect(r.finished, `finishers (race ended at ${r.simS.toFixed(0)} s)`).toBe(12);
      expect(r.resets, 'resets').toEqual([]);
      expect(r.stalls, 'boats under 10 kt for over 3 s after the first 5 s').toEqual([]);
      // AC-08
      expect(r.medianTotal, '3-lap median, s').toBeLessThanOrEqual(270);
      expect(r.bestTotal, '3-lap best, s').toBeLessThanOrEqual(250);
      // AC-09
      expect(r.wallEvents, 'wall events').toBeLessThanOrEqual(520);
      // AC-10: rivals never take, target or lead you to a secret, and no feeder ramp throws a boat onto a ledge
      expect([...r.sideBranch], 'boat-laps on a secret branch').toEqual([]);
    }, 900_000);
  }
});
