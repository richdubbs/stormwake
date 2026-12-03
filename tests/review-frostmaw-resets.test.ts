/**
 * Frostmaw Fjord, review part 2a: a manual reset puts the boat on the centre line of its branch at 25 kt. Every spot of every branch
 * (the Calving Flank only once the lap-2 calving has landed) must be a place a boat can start from: whatever it runs into in the next
 * quarter second has to be a prop standing just ahead of it, never a wall, a closed mouth or a pinch with nothing in front.
 */
import { describe, expect, it } from 'vitest';
import { auditResetSpots, unexplainedResetSpots } from './support/resetSpots';

describe('Frostmaw Fjord: reset spots', () => {
  for (const landed of [false, true]) {
    it(`every reset spot is safe ${landed ? 'after' : 'before'} the calving`, () => {
      const r = auditResetSpots('frostmaw', { mode: 'arcade', stepM: 6, landed });
      expect(r.checked).toBeGreaterThan(landed ? 1000 : 900);
      const odd = unexplainedResetSpots('frostmaw', r.bad);
      expect(odd.map((f) => `b${f.branch} s${f.s} ${f.hits.join(',')} lost ${f.lostKt.toFixed(1)} kt`)).toEqual([]);
    }, 120_000);
  }
});
