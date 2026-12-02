/**
 * A full AI race on any layout, for the course tests (bar item 9 of docs/tracks/more-tracks/BRIEF.md: 12 boats finish 3 laps
 * on three seeds with zero resets and nothing stuck, the shape of tests/ride-ai-race.test.ts).
 *
 *   const r = runAiRace(createFrostmawLayout(), { seed: 1 });
 *   expectCleanRace(r);                                // everyone finished, no reset, nobody stuck
 *   expect(r.totals[r.totals.length >> 1]).toBeLessThan(300);
 *
 * The rig is the one `tests/ride-ai-race.test.ts` measured the ride with, so a number from here is comparable with the ride's:
 * the real physics, the real AI and the real wave field, every boat driven by the AI (attract mode), `barracuda` as boat 0, the
 * arcade checkpoint clock off, 12 boats (11 opponents and boat 0), a fixed seed. Nothing is random: the same layout, options
 * and seed give the same result. It is SLOW (about 40 s of wall time per 3-lap race), so a course test runs three seeds and
 * nothing else in the suite should depend on it. (tests/ride-ai-race.test.ts has its own copy of the rig and is not touched.)
 *
 * What the numbers mean
 *   finished       boats that completed `laps` laps (12 of 12 is the bar).
 *   resets         where each respawn happened, as `b<branch>@<s rounded to 100 m>` (the bar is none).
 *   stuckSeconds   the longest time any boat that had not finished stayed under 10 kt, counted from 5 s after the start (the
 *                  bar is 3 s or less); `stuckAt` says where.
 *   wallEvents     'collide:wall' events in the whole race (the ride's bar was 520 for 3 laps; a course sets its own).
 *   totals         the first `laps` lap times of each finisher added up, ascending (seconds).
 *   simS           simulated seconds when the race ended.
 *   secretBranch   `boat:branch:lap` for every boat seen on a hidden route (a branch with a `secret` record); rivals never take
 *                  one, so the bar for a course with hidden routes is that this stays empty. Open side routes (Solaris has
 *                  one) are not listed.
 */
import { expect } from 'vitest';
import { EventBus } from '../../src/core/EventBus';
import {
  FIXED_DT, KT, createBoatInput, type TrackLayout, type WaveSetSpec,
} from '../../src/core/types';
import { createRaceSession } from '../../src/game/RaceSession';
import { defaultRaceConfig } from '../../src/game/config';
import { TRACK_BY_ID } from '../../src/tracks/trackCatalog';
import { TrackSpline } from '../../src/tracks/TrackSpline';
import { WaterField } from '../../src/water/AnalyticalWaves';

export interface AiRaceOptions {
  /** The race seed (the bar uses three: 1, 2 and 3). Default 1. */
  seed?: number;
  /** Laps to race. Default 3. */
  laps?: number;
  /** The wave spec. Default: the catalog's spec for `layout.id` (where the course's waves live: `trackCatalog.ts`). */
  waves?: WaveSetSpec;
  /**
   * true (default): the layout as it is. false: the same course with its gameplay objects taken out (pickups, ramps, obstacles,
   * destructibles, rings, hazards, boosters, gates, curtains, tunnels, catastrophes), keeping the water, the routes, the
   * checkpoints and the landing zones; this is how the ride's main loop was raced first, before its items were built.
   */
  itemsOn?: boolean;
  /** Rivals next to boat 0. Default 11 (a field of 12). */
  opponents?: number;
  /** Stop after this many simulated seconds. Default 600. */
  maxSimS?: number;
}

export interface AiRaceResult {
  seed: number;
  boats: number;
  laps: number;
  finished: number;
  resets: string[];
  stuckSeconds: number;
  stuckAt: string;
  wallEvents: number;
  totals: number[];
  simS: number;
  secretBranch: string[];
  /** The three busiest places for wall contact, as `place:count`. */
  wallHot: string[];
  medianTotal: number;
  bestTotal: number;
  /** Median and best single lap of every finished lap, seconds. */
  medianLap: number;
  bestLap: number;
}

export const STUCK_KT = 10;
export const STUCK_LIMIT_S = 3;
export const AFTER_GO_S = 5;

/** The layout with every gameplay object removed (`itemsOn: false`). */
export function withoutItems(layout: TrackLayout): TrackLayout {
  return {
    ...layout,
    pickups: [], ramps: [], obstacles: [], destructibles: [], rings: [], hazards: [], boosters: [], gates: [], curtains: [],
    tunnels: [], catastrophes: [],
  };
}

/** One arcade race with every boat AI-driven, on the real physics and the real waves. */
export function runAiRace(layout: TrackLayout, opts: AiRaceOptions = {}): AiRaceResult {
  const seed = opts.seed ?? 1;
  const laps = opts.laps ?? 3;
  const raced = opts.itemsOn === false ? withoutItems(layout) : layout;
  const spline = new TrackSpline(raced.branches);
  const water = new WaterField(spline, opts.waves ?? TRACK_BY_ID[layout.id].waves);
  const bus = new EventBus();
  const cfg = {
    ...defaultRaceConfig(layout.id, 'arcade', 'barracuda', 0),
    opponents: opts.opponents ?? 11, checkpointTimer: false, laps, attract: true, seed,
  };
  const ses = createRaceSession(cfg, { layout: raced, spline, water, bus });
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
  const secretBranch = new Set<string>();
  const slow = STUCK_KT * KT;
  let goAt = -1;
  let tick = 0;
  const cap = Math.round((opts.maxSimS ?? 600) / FIXED_DT);
  while (tick++ < cap) {
    ses.fixedStep(input, FIXED_DT);
    if (goAt < 0 && ses.phase === 'racing') goAt = tick;
    const raceS = goAt < 0 ? -1 : (tick - goAt) * FIXED_DT;
    if (raceS >= AFTER_GO_S) {
      for (let i = 0; i < boats.length; i++) {
        const done = ses.progress[i]!.lapTimes.length >= laps;
        const b = boats[i]!;
        if (!done && Math.hypot(b.velocity.x, b.velocity.z) < slow) {
          slowFor[i]! += FIXED_DT;
          if (slowFor[i]! > worstSlow[i]!) { worstSlow[i] = slowFor[i]!; worstSlowAt[i] = where(i); }
        } else slowFor[i] = 0;
      }
    }
    if (tick % 12 === 0) {
      for (const b of boats) if (raced.branches[b.cursor.branch]?.secret) secretBranch.add(`${b.id}:${b.cursor.branch}:${ses.progress[b.id]!.lap}`);
    }
    if (tick % 120 === 0 && ses.progress.every((p) => p.lapTimes.length >= laps)) break;
  }
  const finishers = ses.progress.filter((p) => p.lapTimes.length >= laps);
  const totals = finishers.map((p) => p.lapTimes.slice(0, laps).reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
  const lapTimes = ses.progress.flatMap((p) => p.lapTimes.slice(0, laps)).sort((a, b) => a - b);
  let stuck = 0, stuckAt = '';
  worstSlow.forEach((seconds, i) => { if (seconds > stuck) { stuck = seconds; stuckAt = worstSlowAt[i]!; } });
  return {
    seed, boats: boats.length, laps, finished: finishers.length, resets, stuckSeconds: stuck, stuckAt, wallEvents: walls, totals,
    simS: tick * FIXED_DT, secretBranch: [...secretBranch],
    wallHot: [...hot].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${k}:${n}`),
    medianTotal: totals[totals.length >> 1] ?? Infinity, bestTotal: totals[0] ?? Infinity,
    medianLap: lapTimes[lapTimes.length >> 1] ?? Infinity, bestLap: lapTimes[0] ?? Infinity,
  };
}

/** One log line for a race (the numbers a final report quotes). */
export function aiRaceSummary(r: AiRaceResult, label = ''): string {
  return `${label}${label ? ' ' : ''}seed ${r.seed}: ${r.finished}/${r.boats} finished ${r.laps} laps in ${r.simS.toFixed(0)} s, ` +
    `${r.laps}-lap best/median ${r.bestTotal.toFixed(0)}/${r.medianTotal.toFixed(0)} s, wall events ${r.wallEvents}, resets ${r.resets.length}, ` +
    `stuck ${r.stuckSeconds.toFixed(1)} s${r.stuckAt ? ` at ${r.stuckAt}` : ''}, secret-branch samples ${r.secretBranch.length}, hot ${r.wallHot.join(' ')}`;
}

/** The part of bar item 9 every course shares: everyone finishes, nobody resets, nobody is stuck. */
export function expectCleanRace(r: AiRaceResult): void {
  expect(r.finished, `finishers (race ended at ${r.simS.toFixed(0)} s)`).toBe(r.boats);
  expect(r.resets, 'resets').toEqual([]);
  expect(r.stuckSeconds, `boat under ${STUCK_KT} kt for over ${STUCK_LIMIT_S} s after the first ${AFTER_GO_S} s (at ${r.stuckAt})`).toBeLessThanOrEqual(STUCK_LIMIT_S);
}
