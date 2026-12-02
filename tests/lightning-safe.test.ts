/**
 * Flash-safe lightning (Kowloon Deluge and Caldera Abyss set `lightningSafe` in the catalog): every discharge is one leader and
 * at most one return stroke, the onsets are further apart than FLASH_MIN_ONSET_SPACING_S (so never more than three a second),
 * the envelope swells instead of stepping, and the default storm of the older courses is unchanged.
 */
import { describe, expect, it } from 'vitest';
import { LightningDirector } from '../src/rendering/WeatherLightning';
import { FLASH_ATTACK_S, FLASH_MIN_ONSET_SPACING_S } from '../src/core/flashSafety';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';

const DT = 1 / 120;

function peaks(d: LightningDirector): { times: number[]; maxStep: number; maxEnv: number } {
  const times: number[] = [];
  let prev = 0; let prev2 = 0; let maxStep = 0; let maxEnv = 0;
  for (let i = 1; i < 5 * 120; i++) {
    d.update(DT);
    const v = d.envelope;
    maxStep = Math.max(maxStep, Math.abs(v - prev));
    maxEnv = Math.max(maxEnv, v);
    if (prev > prev2 + 1e-4 && prev >= v && prev > 0.08) times.push((i - 1) * DT);
    prev2 = prev; prev = v;
  }
  return { times, maxStep, maxEnv };
}

describe('flash-safe lightning', () => {
  it('has one or two strokes, onsets more than the strobe spacing apart, no step in the envelope', () => {
    let worstGap = Infinity; let worstStep = 0; let strikes = 0; let withReturn = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const d = new LightningDirector(seed);
      d.setSafe(true);
      d.trigger();
      const p = peaks(d);
      strikes++;
      expect(p.times.length, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      expect(p.times.length, `seed ${seed}`).toBeLessThanOrEqual(2);
      if (p.times.length === 2) withReturn++;
      for (let i = 1; i < p.times.length; i++) worstGap = Math.min(worstGap, p.times[i]! - p.times[i - 1]!);
      worstStep = Math.max(worstStep, p.maxStep);
      expect(p.maxEnv).toBeLessThanOrEqual(1);
    }
    expect(strikes).toBe(60);
    expect(withReturn).toBeGreaterThan(5);
    expect(worstGap).toBeGreaterThan(FLASH_MIN_ONSET_SPACING_S);
    // a smooth swell over FLASH_ATTACK_S (a smoothstep peaks at 1.5 / attack per second): no step of the envelope is larger
    expect(worstStep).toBeLessThan((1.7 / FLASH_ATTACK_S) * DT);
  });

  it('the catalog switches it on for the two storm courses added after the older ones, and leaves the older storm alone', () => {
    expect(TRACK_BY_ID.kowloon.environment.lightningSafe).toBe(true);
    expect(TRACK_BY_ID.caldera.environment.lightningSafe).toBe(true);
    expect(TRACK_BY_ID.ironvale.environment.lightningSafe).not.toBe(true);
    const d = new LightningDirector(7);
    d.trigger();
    const p = peaks(d);
    expect(p.times.length).toBeGreaterThanOrEqual(2); // the multi-stroke storm of the shipped courses
  });
});
