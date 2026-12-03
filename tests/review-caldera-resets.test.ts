/**
 * Caldera Abyss, review part 2a: a manual reset puts the boat on the centre line of its branch at 25 kt. Every spot of every branch
 * (the Toppled Rig only once the lap-2 rig collapse has landed) must be a place a boat can start from: whatever it runs into in the
 * next quarter second has to be a prop standing just ahead of it, never a wall, a closed mouth or a pinch with nothing in front.
 */
import { describe, expect, it } from 'vitest';
import { auditResetSpots, unexplainedResetSpots } from './support/resetSpots';

describe('Caldera Abyss: reset spots', () => {
  for (const mode of ['arcade', 'gauntlet'] as const) {
    for (const landed of [false, true]) {
      it(`every reset spot is safe ${landed ? 'after' : 'before'} the rig collapse (${mode})`, () => {
        const r = auditResetSpots('caldera', { mode, stepM: 6, landed });
        expect(r.checked).toBeGreaterThan(landed ? 1000 : 900);
        const odd = unexplainedResetSpots('caldera', r.bad);
        expect(odd.map((f) => `b${f.branch} s${f.s} ${f.hits.join(',')} lost ${f.lostKt.toFixed(1)} kt`)).toEqual([]);
      }, 120_000);
    }
  }
});
