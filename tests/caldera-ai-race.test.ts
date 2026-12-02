/**
 * Caldera Abyss: full 12-boat, 3-lap AI races on the real physics, the real AI and the shipped waves (bar item 9 of
 * docs/tracks/more-tracks/BRIEF.md). SLOW: three races of about 270 s of simulated time each; nothing else in the suite
 * should depend on this file.
 *
 * Invariants only, no traces: 12 of 12 finish on seeds 1, 2 and 3, nobody resets, nobody sits under 10 kt for over 3 s, the
 * wall contact stays well under the ride's 520 (measured 135-198 a race with the six-turn cavern at R125; the first cavern,
 * R95-105 with 15 m between the turns, had 230-320 and one boat stuck for 6 s), no single 100 m stretch is a jam, the
 * field's pace stays near the pace the pars were set from, and no rival takes a hidden route (they never do).
 */
import { describe, expect, it } from 'vitest';
import { createCalderaLayout } from '../src/tracks/layouts/caldera';
import { aiRaceSummary, expectCleanRace, runAiRace } from './support/aiRace';

/** The 3-lap median of the field was 252-254 s on the three seeds when the pars were set (docs/tracks/caldera-layout.md). */
const MEDIAN_MIN_S = 215;
const MEDIAN_MAX_S = 290;
const WALL_EVENTS_MAX = 300;
const WALL_CELL_MAX = 60;

describe('caldera: 12 boats race 3 laps, driven by the AI', () => {
  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: everyone finishes, nobody resets or sticks, the walls are not a jam`, () => {
      const r = runAiRace(createCalderaLayout(), { seed });
      const label = aiRaceSummary(r, 'caldera');
      expectCleanRace(r);
      expect(r.secretBranch, `${label}: a rival on a hidden route`).toEqual([]);
      expect(r.wallEvents, label).toBeLessThanOrEqual(WALL_EVENTS_MAX);
      for (const cell of r.wallHot) {
        const n = Number(cell.split(':')[1]);
        expect(n, `${label}: wall contact in one 100 m cell (${cell})`).toBeLessThanOrEqual(WALL_CELL_MAX);
      }
      expect(r.medianTotal, `${label}: the field's median 3-lap time`).toBeGreaterThanOrEqual(MEDIAN_MIN_S);
      expect(r.medianTotal, `${label}: the field's median 3-lap time`).toBeLessThanOrEqual(MEDIAN_MAX_S);
      // the field is a field: the slowest finisher is within a quarter of the fastest
      const slowest = r.totals[r.totals.length - 1]!;
      expect(slowest / r.bestTotal, `${label}: spread of the field`).toBeLessThanOrEqual(1.25);
    }, 600_000);
  }
});
