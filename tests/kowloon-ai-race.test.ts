/**
 * KOWLOON DELUGE: full 12-boat, 3-lap AI races on the real physics, the real AI and the catalog's wave spec (bar item 9 of
 * docs/tracks/more-tracks/BRIEF.md, the shape of tests/ride-ai-race.test.ts). SLOW: three races of about 300 s of simulated time
 * each; nothing else in the suite should depend on this file. Invariants only: no times are pinned to the second.
 *
 * Measured with the layout as built (barracuda as boat 0, arcade clock off, every boat on the AI): seeds 1, 2 and 3 give 12 of 12
 * finishers, no reset, no boat under 10 kt at all after the first 5 s, 153-239 wall events (the busiest place is the landing basin
 * at s 4000: 29-54 of them) and a 3-lap median of 266-277 s (best 247-252 s).
 *
 * The bounds below leave room for the secrets agent's routes and for the scenery agent's props; a change that moves a number
 * outside them has changed the ride's feel and should say so.
 */
import { describe, expect, it } from 'vitest';
import { createKowloonLayout } from '../src/tracks/layouts/kowloon';
import { aiRaceSummary, expectCleanRace, runAiRace } from './support/aiRace';

describe('kowloon: 12 AI boats race three laps', () => {
  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: all twelve finish, no reset, nobody stuck, sane wall contact, no rival on a secret`, () => {
      const r = runAiRace(createKowloonLayout(), { seed, laps: 3 });
      console.log(aiRaceSummary(r, 'kowloon'));
      expectCleanRace(r);
      // the ride is a long one: a lap of 5150 m is about 85-90 s, three of them well over four minutes and well under five
      expect(r.medianTotal, 'median 3-lap time').toBeGreaterThan(235);
      expect(r.medianTotal, 'median 3-lap time').toBeLessThan(310);
      expect(r.bestTotal, 'best 3-lap time').toBeGreaterThan(215);
      // the AI drives the same line as a player would: it touches the walls on the bends, not all the way round
      expect(r.wallEvents, 'wall events in the whole race').toBeLessThanOrEqual(400);
      expect(r.secretBranch, 'AI boats on a hidden route').toEqual([]);
    }, 300_000);
  }
});
