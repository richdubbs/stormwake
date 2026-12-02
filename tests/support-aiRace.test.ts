/**
 * The AI race helper (tests/support/aiRace.ts), proven on the stage-0 placeholder layout of Frostmaw Fjord (a Solaris clone):
 * one lap, one seed. SLOW-ish (one lap of a field of 12 on the real physics); the courses' own tests run the full three laps on
 * three seeds. The numbers here are those of the stand-in course and say nothing about Frostmaw.
 */
import { describe, expect, it } from 'vitest';
import { createFrostmawLayout } from '../src/tracks/layouts/frostmaw';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { aiRaceSummary, expectCleanRace, runAiRace, withoutItems } from './support/aiRace';

const layout = createFrostmawLayout();

describe('AI race helper: one lap of the placeholder course, seed 1', () => {
  const full = runAiRace(layout, { seed: 1, laps: 1 });

  it('races a field of 12 to the line with no reset and nobody stuck', () => {
    console.log(aiRaceSummary(full, 'PLACEHOLDER'));
    expect(full.boats).toBe(12);
    expect(full.laps).toBe(1);
    expectCleanRace(full);
    expect(full.totals.length).toBe(12);
    expect([...full.totals].sort((a, b) => a - b)).toEqual(full.totals);
    expect(full.bestTotal).toBe(full.totals[0]);
    // one lap of a 4150 m stand-in at racing speed: well over a minute, well under the 600 s cap
    expect(full.bestTotal).toBeGreaterThan(60);
    expect(full.simS).toBeLessThan(300);
    expect(full.wallEvents).toBeGreaterThanOrEqual(0);
    expect(full.secretBranch).toEqual([]); // the stand-in has no hidden route, and rivals never take one
  }, 300_000);

  it('is deterministic: the same options give the same result, a different seed a different one', () => {
    const again = runAiRace(layout, { seed: 1, laps: 1, opponents: 5 });
    const twice = runAiRace(layout, { seed: 1, laps: 1, opponents: 5 });
    expect(again.boats).toBe(6);
    expect(twice.totals).toEqual(again.totals);
    expect(twice.wallEvents).toBe(again.wallEvents);
    expect(twice.simS).toBe(again.simS);
    const other = runAiRace(layout, { seed: 2, laps: 1, opponents: 5 });
    expect(other.totals).not.toEqual(again.totals);
  }, 300_000);

  it('itemsOn false races the same water with the gameplay objects taken out', () => {
    const bare = withoutItems(layout);
    for (const key of ['pickups', 'ramps', 'obstacles', 'destructibles', 'rings', 'hazards', 'boosters', 'gates', 'curtains', 'tunnels', 'catastrophes'] as const) {
      expect(bare[key], key).toEqual([]);
    }
    expect(bare.branches).toBe(layout.branches);
    expect(bare.checkpoints).toBe(layout.checkpoints);
    expect(layout.pickups.length, 'the layout itself is not changed').toBeGreaterThan(0);
    const r = runAiRace(layout, { seed: 1, laps: 1, opponents: 5, itemsOn: false });
    expect(r.finished).toBe(r.boats);
    const withItems = runAiRace(layout, { seed: 1, laps: 1, opponents: 5 });
    expect(r.totals).not.toEqual(withItems.totals); // boosters, ramps and obstacles change the race
  }, 300_000);

  it('takes the catalog waves unless given others', () => {
    const calm = { ...TRACK_BY_ID.frostmaw.waves, swellAmp: 0.2, chopAmp: 0.05 };
    const r = runAiRace(layout, { seed: 1, laps: 1, opponents: 5, waves: calm });
    expect(r.finished).toBe(r.boats);
    const stock = runAiRace(layout, { seed: 1, laps: 1, opponents: 5 });
    expect(r.totals).not.toEqual(stock.totals);
  }, 300_000);
});
