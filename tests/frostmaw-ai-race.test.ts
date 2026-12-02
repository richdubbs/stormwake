/**
 * Frostmaw Fjord: full 12-boat, 3-lap AI races on the real physics, the real AI and the catalog's wave field (bar item 9 of
 * docs/tracks/more-tracks/BRIEF.md). SLOW: each race is about 40 s of wall time; nothing else in the suite should depend on
 * this file.
 *
 *  1. THE BARE LOOP. The main loop with its gameplay objects taken out (water, checkpoints and landing zones kept): the AI
 *     must drive the geometry itself. If this fails the shape is too hard (a bend too tight, a crest too sharp), not the items.
 *  2. THE FULL COURSE. Three seeds on the assembled layout: 12 of 12 finish, no reset, nobody under 10 kt for over 3 s, no boat
 *     on a hidden route (rivals never take one) and the wall contact stays sane.
 *
 * The rig is tests/support/aiRace.ts (every boat AI-driven in attract mode, `barracuda` as boat 0, the arcade checkpoint clock
 * off). Invariants only: ranges and counts, never an exact time or trace.
 */
import { describe, expect, it } from 'vitest';
import { createFrostmawLayout } from '../src/tracks/layouts/frostmaw';
import { aiRaceSummary, expectCleanRace, runAiRace } from './support/aiRace';

const SLOW = 600_000;
/** Wall events a whole 12-boat, 3-lap race may have. The ride's bar was 520 for 3 laps; this course is more technical. */
const WALL_EVENTS_MAX = 700;

describe('frostmaw AI races', () => {
  it('drives the bare main loop (seed 1)', () => {
    const r = runAiRace(createFrostmawLayout(), { seed: 1, itemsOn: false });
    // eslint-disable-next-line no-console
    console.log(aiRaceSummary(r, 'bare'));
    expectCleanRace(r);
    expect(r.wallEvents).toBeLessThanOrEqual(WALL_EVENTS_MAX);
  }, SLOW);

  for (const seed of [1, 2, 3]) {
    it(`finishes the full course (seed ${seed}): 12 boats, 3 laps, no reset, nobody stuck`, () => {
      const layout = createFrostmawLayout();
      const r = runAiRace(layout, { seed });
      // eslint-disable-next-line no-console
      console.log(aiRaceSummary(r, 'full'));
      expectCleanRace(r);
      expect(r.secretBranch, 'rivals never take a hidden route').toEqual([]);
      expect(r.wallEvents, 'wall events in the race').toBeLessThanOrEqual(WALL_EVENTS_MAX);
      // a fair field: the pack is not spread over more than a lap
      expect(r.totals.length).toBe(r.boats);
      expect(r.totals[r.totals.length - 1]! - r.totals[0]!).toBeLessThan(r.medianLap);
    }, SLOW);
  }
});
