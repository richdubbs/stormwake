/**
 * The one rule of Synesthesia Rapids, as enforced by core/flashSafety.ts: pulsing is fine, strobing is not. At most
 * one smooth pulse per beat, onsets at least 0.36 s apart, everything else turned right up. These check the
 * governor's numbers, the shared colour math and the declared patterns. They cannot see rendered content.
 */
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three/webgpu';
import {
  AMBIENT_BLOOM, AMBIENT_HOLD_S, AMBIENT_RAMP_S, BLOOM_PEAK, BOOST_RAMP_S, CHROMA_MAX, CHROMA_MIN, CHROMA_REDUCE_MAX,
  DROP_HOLD_S, EXPOSURE_PEAK, FLASH_ATTACK_S, FLASH_MIN_ONSET_SPACING_S, FLASH_MODEL_THRESHOLD, FLASH_RELEASE_S,
  FOLD_MAX, FOLD_MIN_RAMP_S, FOLD_PARTS, FlashGovernor, GLOW_MAX, GLOW_MIN, GLOW_SLEW_PER_S, HUD_FLASH_MAX_ALPHA,
  HUD_FLASH_MIN_ATTACK_S, HUE_RATE_MAX_DEG, HUE_RATE_MIN_DEG, LAMP_MAX_HZ, MAX_BLOOM_GAIN, MAX_EXPOSURE_GAIN,
  MAX_PRISM_ALPHA, MAX_PULSE, MAX_SATURATION, NEUTRAL_TRIP_EFFECTS, PATTERN_MAX_CONTRAST, PATTERN_MAX_HZ,
  PRISM_GAIN, PRISM_JOIN_S, PRISM_LIFT, PRISM_PEAK, PRISM_WAIT_S, PULSE_PEAK, RED_RATIO_MAX, REDUCE_ATTACK_S, REDUCE_BLOOM_PEAK,
  REDUCE_EXPOSURE_PEAK, REDUCE_HUE_RATE_DEG, REDUCE_MODEL_LIMIT, REDUCE_RELEASE_S, ROTATION_MAX_HZ, STROBE_MAX_HZ,
  WARP_MAX, WARP_REDUCE_MAX, beatSwellCurve, clampTripEffects, createTripEffects, hexToLinear, isRedSafeHex,
  linearLuma, modelLumaDelta, neutralPrism, patternHz, patternIsSafe, phaseMaxHz, planHudCue, prismTint, redRatio,
  registerPattern, registeredPatterns, rotateHueLinear, rotationIsSafe, safeRevPerS, safeRgbLinear, type Rgb,
  type TripEffects,
} from '../src/core/flashSafety';
import { BEAT_S } from '../src/core/beatClock';
import { DEG, createRng, wrapAngle } from '../src/core/math';
import { TRIP_BAND_COUNT, createTripFrame } from '../src/core/trip';
import { TripUniforms } from '../src/rendering/trip/TripUniforms';

const EPS = 1e-9;

// ───────────────────────────── harness ─────────────────────────────

interface Frame {
  t: number;
  fx: TripEffects;
  boost: number;
  hudAlpha: number;
}

interface StressOptions {
  hz: number;
  seconds: number;
  reduce: boolean;
  intensity: number;
  /** Boost square-wave period, s (two toggles per period). */
  boostPeriod: number;
}

/** The DOM wash a granted HUD request draws: HUD_FLASH_MIN_ATTACK_S up, FLASH_RELEASE_S down. */
const washAlpha = (age: number, peak: number): number => {
  if (age < 0) return 0;
  if (age < HUD_FLASH_MIN_ATTACK_S) return peak * (age / HUD_FLASH_MIN_ATTACK_S);
  return peak * Math.max(0, 1 - (age - HUD_FLASH_MIN_ATTACK_S) / FLASH_RELEASE_S);
};

/** Abuse the governor every frame: beats, drops, sky and HUD requests, boost tapping, a portal every 0.1 s. */
function stress(o: StressOptions): { frames: Frame[]; hudOnsets: number[]; portals: number; prisms: number } {
  const governor = new FlashGovernor({ intensity: o.intensity, reduce: o.reduce });
  const rng = createRng(99);
  const dt = 1 / o.hz;
  const frames: Frame[] = [];
  const hudOnsets: number[] = [];
  let wash = -Infinity;
  let washPeak = 0;
  let portals = 0;
  let prisms = 0;
  let nextPortal = 0;
  let boosting = false;
  for (let i = 0; i < Math.round(o.seconds * o.hz); i++) {
    const t = i * dt;
    const wasBoosting = boosting;
    // Whole frames per half period, so rounding cannot lengthen the "on" half.
    boosting = Math.floor(i / Math.max(1, Math.round((o.hz * o.boostPeriod) / 2))) % 2 === 0;
    governor.setBoost(boosting ? 1 : 0);
    governor.setReactive(rng() < 0.5 ? -1 : 1);
    if (t >= nextPortal) {
      nextPortal += 0.1;
      portals++;
      if (governor.triggerPrism()) prisms++;
    }
    const hudFirst = Math.floor(t / 1.7) % 3 === 0;
    const askHud = (): void => {
      const cue = planHudCue(governor, 1);
      if (!cue.wash) return;
      wash = t + dt; // visible from the next frame
      washPeak = cue.washAlpha;
      hudOnsets.push(t + dt);
    };
    if (hudFirst) askHud();
    if (i % Math.round(o.hz * 7) === 0) governor.request('drop');
    if (boosting && !wasBoosting) governor.request('boost');
    if (rng() < 0.05) governor.request('sky');
    governor.request('beat');
    if (!hudFirst) askHud();
    const fx = governor.update(dt);
    frames.push({ t: t + dt, fx: { ...fx }, boost: governor.boostLevel, hudAlpha: washAlpha(t + dt - wash, washPeak) });
  }
  return { frames, hudOnsets, portals, prisms };
}

/** Times at which a signal starts rising. */
function onsetsOf(frames: Frame[], pick: (f: Frame) => number): number[] {
  const times: number[] = [];
  let rising = false;
  let previous = 0;
  for (const f of frames) {
    const delta = pick(f) - previous;
    if (delta > 1e-7 && !rising) times.push(f.t);
    rising = delta > 1e-7;
    previous = pick(f);
  }
  return times;
}

/** Times of each swing of at least `threshold` that opposes the one before. Two swings make one flash. */
function swings(times: number[], values: number[], threshold = FLASH_MODEL_THRESHOLD): number[] {
  const out: number[] = [];
  let direction = 0;
  let low = values[0]!;
  let high = values[0]!;
  for (let i = 1; i < values.length; i++) {
    const v = values[i]!;
    low = Math.min(low, v);
    high = Math.max(high, v);
    if (direction <= 0 && v - low >= threshold - EPS) {
      direction = 1;
      high = v;
      out.push(times[i]!);
    } else if (direction >= 0 && high - v >= threshold - EPS) {
      direction = -1;
      low = v;
      out.push(times[i]!);
    }
  }
  return out;
}

function mostInOneSecond(times: number[]): number {
  let most = 0;
  let first = 0;
  for (let i = 0; i < times.length; i++) {
    while (times[i]! - times[first]! >= 1 - EPS) first++;
    most = Math.max(most, i - first + 1);
  }
  return most;
}

const modelSignal = (f: Frame): number => modelLumaDelta(f.fx, f.hudAlpha) + (f.fx.glow - 1);

/** Largest rise and fall per second of one value over the run. */
function slopes(frames: Frame[], pick: (f: Frame) => number): { up: number; down: number } {
  let up = 0;
  let down = 0;
  for (let i = 1; i < frames.length; i++) {
    const rate = (pick(frames[i]!) - pick(frames[i - 1]!)) / (frames[i]!.t - frames[i - 1]!.t);
    up = Math.max(up, rate);
    down = Math.max(down, -rate);
  }
  return { up, down };
}

function hueRateDeg(frames: Frame[]): number {
  let most = 0;
  for (let i = 1; i < frames.length; i++) {
    const d = Math.abs(wrapAngle(frames[i]!.fx.hueRad - frames[i - 1]!.fx.hueRad));
    most = Math.max(most, d / (frames[i]!.t - frames[i - 1]!.t) / DEG);
  }
  return most;
}

const range = (frames: Frame[], pick: (f: Frame) => number): [number, number] => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const f of frames) {
    lo = Math.min(lo, pick(f));
    hi = Math.max(hi, pick(f));
  }
  return [lo, hi];
};

/** Run one pulse of `kind` and record it at 1 kHz. */
function single(governor: FlashGovernor, kind: 'beat' | 'drop' | 'sky', seconds = 1.2): Frame[] {
  expect(governor.request(kind)).toBe(true);
  const frames: Frame[] = [];
  for (let i = 1; i <= seconds * 1000; i++) {
    const fx = governor.update(0.001);
    frames.push({ t: i / 1000, fx: { ...fx }, boost: governor.boostLevel, hudAlpha: 0 });
  }
  return frames;
}

const run = (governor: FlashGovernor, seconds: number, dt = 1 / 120): void => {
  for (let i = 0; i < Math.round(seconds / dt); i++) governor.update(dt);
};

// ───────────────────────────── the stress runs ─────────────────────────────

describe.each([60, 144])('abuse at %i Hz for 120 s, Full Ego Death', (hz) => {
  const result = stress({ hz, seconds: 120, reduce: false, intensity: 1, boostPeriod: 0.1 });
  const { frames } = result;

  it('starts at most 3 pulses in any 1 s, never closer than 0.36 s, HUD washes included', () => {
    const pulses = onsetsOf(frames, (f) => f.fx.pulse);
    const all = [...pulses, ...result.hudOnsets].sort((a, b) => a - b);
    expect(pulses.length).toBeGreaterThan(150); // far more than the old two a second would need on the downbeats
    expect(result.hudOnsets.length).toBeGreaterThan(10);
    expect(mostInOneSecond(all)).toBeLessThanOrEqual(3);
    for (let i = 1; i < all.length; i++) {
      expect(all[i]! - all[i - 1]!).toBeGreaterThanOrEqual(FLASH_MIN_ONSET_SPACING_S - 1e-6);
    }
  });

  it('starts every prism together with a pulse or HUD onset, so prisms add no flashes of their own', () => {
    const others = [...onsetsOf(frames, (f) => f.fx.pulse), ...result.hudOnsets].sort((a, b) => a - b);
    const prisms = onsetsOf(frames, (f) => f.fx.prismAlpha);
    expect(prisms.length).toBeGreaterThan(100);
    const all = [...others, ...prisms].sort((a, b) => a - b);
    const clustered = all.filter((t, i) => i === 0 || t - all[i - 1]! > PRISM_JOIN_S + 1 / hz + 1e-6);
    for (let i = 1; i < clustered.length; i++) {
      expect(clustered[i]! - clustered[i - 1]!).toBeGreaterThanOrEqual(FLASH_MIN_ONSET_SPACING_S - PRISM_JOIN_S - 1 / hz - 1e-6);
    }
    expect(mostInOneSecond(clustered)).toBeLessThanOrEqual(3);
  });

  it('never ramps faster than the attack and release limits', () => {
    const limits: [keyof TripEffects, number, number][] = [
      ['pulse', MAX_PULSE / FLASH_ATTACK_S, MAX_PULSE / FLASH_RELEASE_S],
      ['saturation', (MAX_SATURATION - 1) / FOLD_MIN_RAMP_S, (MAX_SATURATION - 1) / FOLD_MIN_RAMP_S],
      ['exposureGain', MAX_EXPOSURE_GAIN / FLASH_ATTACK_S, MAX_EXPOSURE_GAIN / FLASH_RELEASE_S],
      ['bloomGain', MAX_BLOOM_GAIN / FLASH_ATTACK_S, MAX_BLOOM_GAIN / FLASH_RELEASE_S],
      ['prismAlpha', MAX_PRISM_ALPHA / FLASH_ATTACK_S, MAX_PRISM_ALPHA / FLASH_RELEASE_S],
      ['glow', GLOW_SLEW_PER_S, GLOW_SLEW_PER_S],
      ['foldMix', FOLD_MAX / FOLD_MIN_RAMP_S, FOLD_MAX / FOLD_MIN_RAMP_S],
      ['chroma', (CHROMA_MAX - CHROMA_MIN) / FOLD_MIN_RAMP_S, (CHROMA_MAX - CHROMA_MIN) / FOLD_MIN_RAMP_S],
      ['warp', WARP_MAX / FOLD_MIN_RAMP_S, WARP_MAX / FOLD_MIN_RAMP_S],
    ];
    for (const [key, up, down] of limits) {
      const rate = slopes(frames, (f) => f.fx[key] as number);
      expect(rate.up, `${key} rise`).toBeLessThanOrEqual(up + 1e-6);
      expect(rate.down, `${key} fall`).toBeLessThanOrEqual(down + 1e-6);
    }
  });

  it('slew-limits boost so tapping it cannot strobe', () => {
    const rate = slopes(frames, (f) => f.boost);
    expect(rate.up).toBeLessThanOrEqual(1 / BOOST_RAMP_S + 1e-6);
    expect(rate.down).toBeLessThanOrEqual(1 / BOOST_RAMP_S + 1e-6);
    expect(range(frames, (f) => f.boost)[1]).toBeLessThan(0.2);
  });

  it('stays at or under 3 modelled flashes in any 1 s, glow and HUD included', () => {
    const found = swings(frames.map((f) => f.t), frames.map(modelSignal));
    expect(found.length).toBeGreaterThan(50); // the check is not vacuous
    expect(mostInOneSecond(found)).toBeLessThanOrEqual(6); // 6 opposing swings = 3 flashes
  });

  it('stays inside the hard ceilings and the hue rate', () => {
    const inside = (key: keyof TripEffects, lo: number, hi: number): void => {
      const [min, max] = range(frames, (f) => f.fx[key] as number);
      expect(min, `${key} min`).toBeGreaterThanOrEqual(lo - EPS);
      expect(max, `${key} max`).toBeLessThanOrEqual(hi + EPS);
    };
    inside('pulse', 0, MAX_PULSE);
    inside('exposureGain', 0, MAX_EXPOSURE_GAIN);
    inside('bloomGain', 0, MAX_BLOOM_GAIN);
    inside('prismAlpha', 0, MAX_PRISM_ALPHA);
    inside('foldMix', 0, FOLD_MAX);
    inside('chroma', CHROMA_MIN, CHROMA_MAX);
    inside('warp', 0, WARP_MAX);
    inside('glow', GLOW_MIN, GLOW_MAX);
    inside('saturation', 1, MAX_SATURATION);
    expect(hueRateDeg(frames)).toBeLessThanOrEqual(HUE_RATE_MAX_DEG + 1e-6);
  });

  it('accepts every portal, even ten a second', () => {
    expect(result.portals).toBeGreaterThan(1100);
    expect(result.prisms).toBe(result.portals);
  });
});

describe.each([60, 144])('abuse at %i Hz with Reduce Flashing', (hz) => {
  const result = stress({ hz, seconds: 120, reduce: true, intensity: 1, boostPeriod: 0.1 });
  const slow = stress({ hz, seconds: 60, reduce: true, intensity: 1, boostPeriod: 1.4 });

  it('has no modelled flash, no HUD wash and a modelled change under 0.05', () => {
    for (const { frames, hudOnsets } of [result, slow]) {
      expect(hudOnsets).toEqual([]);
      expect(swings(frames.map((f) => f.t), frames.map(modelSignal))).toEqual([]);
      expect(range(frames, (f) => modelLumaDelta(f.fx))[1]).toBeLessThan(REDUCE_MODEL_LIMIT);
      expect(mostInOneSecond(onsetsOf(frames, (f) => f.fx.pulse))).toBeLessThanOrEqual(3);
    }
  });

  it('holds the reduced ceilings', () => {
    for (const { frames } of [result, slow]) {
      expect(range(frames, (f) => f.fx.pulse)[1]).toBeLessThanOrEqual(REDUCE_EXPOSURE_PEAK + EPS);
      expect(range(frames, (f) => f.fx.exposureGain)[1]).toBeLessThanOrEqual(REDUCE_EXPOSURE_PEAK + EPS);
      expect(range(frames, (f) => f.fx.bloomGain)[1]).toBeLessThanOrEqual(REDUCE_BLOOM_PEAK + EPS);
      expect(range(frames, (f) => f.fx.prismAlpha)[1]).toBe(0);
      expect(range(frames, (f) => f.fx.foldMix)[1]).toBe(0);
      expect(range(frames, (f) => f.fx.chroma)[1]).toBeLessThanOrEqual(CHROMA_REDUCE_MAX + EPS);
      expect(range(frames, (f) => f.fx.warp)[1]).toBeLessThanOrEqual(WARP_REDUCE_MAX + EPS);
      expect(range(frames, (f) => f.fx.saturation!)).toEqual([1, 1]);
      const [lo, hi] = range(frames, (f) => f.fx.glow);
      expect(lo).toBeGreaterThanOrEqual(0.98 - EPS);
      expect(hi).toBeLessThanOrEqual(1.02 + EPS);
      expect(hueRateDeg(frames)).toBeLessThanOrEqual(REDUCE_HUE_RATE_DEG + 1e-6);
    }
  });

  it('attacks and releases more slowly', () => {
    const rate = slopes(single(new FlashGovernor({ intensity: 1, reduce: true }), 'drop'), (f) => f.fx.pulse);
    expect(rate.up).toBeLessThanOrEqual(REDUCE_EXPOSURE_PEAK / REDUCE_ATTACK_S + 1e-6);
    expect(rate.down).toBeLessThanOrEqual(REDUCE_EXPOSURE_PEAK / REDUCE_RELEASE_S + 1e-6);
  });
});

describe('abuse with slow, full-range boost', () => {
  it.each([60, 144])('still stays at or under 3 modelled flashes per second at %i Hz', (hz) => {
    for (const boostPeriod of [0.5, 1, 1.4]) {
      const { frames } = stress({ hz, seconds: 40, reduce: false, intensity: 1, boostPeriod });
      expect(mostInOneSecond(swings(frames.map((f) => f.t), frames.map(modelSignal)))).toBeLessThanOrEqual(6);
      expect(range(frames, (f) => f.fx.bloomGain)[1]).toBeLessThanOrEqual(MAX_BLOOM_GAIN + EPS);
    }
  });

  it('has a flash counter that does see a strobe', () => {
    const times = Array.from({ length: 600 }, (_, i) => i / 120);
    const strobe = times.map((t) => (Math.floor(t * 10) % 2 === 0 ? 0 : 0.2));
    expect(mostInOneSecond(swings(times, strobe))).toBeGreaterThan(6);
  });
});

// ───────────────────────────── governor behaviour ─────────────────────────────

describe('FlashGovernor', () => {
  it('is neutral until asked, and writes one object', () => {
    const governor = new FlashGovernor();
    const out = governor.update(1 / 60);
    expect(out).toBe(governor.out);
    expect(out).toEqual(NEUTRAL_TRIP_EFFECTS);
    expect(NEUTRAL_TRIP_EFFECTS.glow).toBe(1);
    expect(NEUTRAL_TRIP_EFFECTS.chroma).toBe(CHROMA_MIN);
    expect(Object.isFrozen(NEUTRAL_TRIP_EFFECTS)).toBe(true);
  });

  it('keeps the no-strobe numbers, with one whole swell inside each beat', () => {
    expect([FLASH_MIN_ONSET_SPACING_S, FLASH_ATTACK_S, FLASH_RELEASE_S]).toEqual([0.36, 0.11, 0.27]);
    expect(FLASH_MIN_ONSET_SPACING_S).toBeLessThan(BEAT_S); // every beat can pulse
    expect(FLASH_ATTACK_S + FLASH_RELEASE_S).toBeLessThanOrEqual(BEAT_S);
    expect(DROP_HOLD_S).toBe(FLASH_MIN_ONSET_SPACING_S);
    expect(STROBE_MAX_HZ).toBeLessThan(3);
    expect(Math.max(PATTERN_MAX_HZ, ROTATION_MAX_HZ, LAMP_MAX_HZ)).toBeLessThanOrEqual(STROBE_MAX_HZ);
    expect(PATTERN_MAX_CONTRAST).toBeLessThan(FLASH_MODEL_THRESHOLD);
    expect([REDUCE_ATTACK_S, REDUCE_RELEASE_S]).toEqual([0.28, 0.6]);
  });

  it('turns the strengths up: strong peaks, a full-screen fold and warp, no red limit', () => {
    expect([EXPOSURE_PEAK[1], PULSE_PEAK[1], BLOOM_PEAK[1], PRISM_PEAK[1]]).toEqual([0.35, 0.8, 1.4, 0.7]);
    expect([GLOW_MIN, GLOW_MAX]).toEqual([0.75, 1.25]);
    expect([HUE_RATE_MIN_DEG, HUE_RATE_MAX_DEG]).toEqual([60, 240]);
    expect([FOLD_MAX, CHROMA_MAX, WARP_MAX, HUD_FLASH_MAX_ALPHA]).toEqual([0.85, 0.035, 0.05, 0.7]);
    expect(new FlashGovernor().intensity).toBe(1);
    expect(createTripFrame().intensity).toBe(1);
  });

  it.each([60, 144])('swells hard on every single beat of the 150 BPM track at %i Hz', (hz) => {
    const governor = new FlashGovernor({ intensity: 1 });
    const dt = 1 / hz;
    let beat = -1;
    const peaks: number[] = [];
    const troughs: number[] = [];
    const folds: [number, number][] = [];
    for (let i = 0; i < 20 * BEAT_S * hz; i++) {
      const now = Math.floor((i * dt) / BEAT_S + 1e-9);
      if (now !== beat) {
        beat = now;
        expect(governor.request('beat'), `beat ${beat}`).toBe(true);
        peaks.push(0);
        troughs.push(Infinity);
        folds.push([Infinity, 0]);
      }
      const fx = governor.update(dt);
      peaks[beat] = Math.max(peaks[beat]!, fx.exposureGain);
      troughs[beat] = Math.min(troughs[beat]!, fx.exposureGain);
      folds[beat] = [Math.min(folds[beat]![0], fx.foldMix), Math.max(folds[beat]![1], fx.foldMix)];
    }
    for (let b = 3; b < 20; b++) {
      expect(peaks[b]).toBeGreaterThan(MAX_EXPOSURE_GAIN * 0.97);
      expect(troughs[b]).toBeLessThan(MAX_EXPOSURE_GAIN * 0.15);
      expect(folds[b]![1] - folds[b]![0]).toBeGreaterThan(FOLD_PARTS[1] * 0.75);
    }
  });

  it('runs a sustained trip layer while beats arrive and lets it go when they stop', () => {
    const governor = new FlashGovernor({ intensity: 1 });
    governor.request('beat');
    run(governor, AMBIENT_RAMP_S + 0.4);
    expect(governor.ambientLevel).toBe(1);
    expect(governor.out.foldMix).toBeCloseTo(FOLD_PARTS[0], 9);
    expect(governor.out.bloomGain).toBeCloseTo(AMBIENT_BLOOM[1], 9);
    expect(governor.out.saturation).toBeGreaterThan(1.2);
    expect(governor.out.warp).toBeGreaterThan(0.01);
    const hue = governor.out.hueRad;
    run(governor, 0.2);
    expect(governor.out.hueRad).not.toBe(hue); // drifting without boost
    run(governor, AMBIENT_HOLD_S + AMBIENT_RAMP_S + 2);
    expect(governor.out).toEqual(expect.objectContaining({ foldMix: 0, warp: 0, bloomGain: 0, saturation: 1 }));
    expect(governor.out.hueRad).toBeCloseTo(0, 9);
  });

  it('spaces prisms that have no beat to ride like any other pulse', () => {
    const governor = new FlashGovernor({ intensity: 1 });
    const frames: Frame[] = [];
    for (let i = 0; i < 10 * 120; i++) {
      governor.triggerPrism();
      const fx = governor.update(1 / 120);
      frames.push({ t: i / 120, fx: { ...fx }, boost: 0, hudAlpha: 0 });
    }
    const onsets = onsetsOf(frames, (f) => f.fx.prismAlpha);
    expect(onsets.length).toBeGreaterThan(15);
    expect(mostInOneSecond(onsets)).toBeLessThanOrEqual(3);
    for (let i = 1; i < onsets.length; i++) {
      expect(onsets[i]! - onsets[i - 1]!).toBeGreaterThanOrEqual(FLASH_MIN_ONSET_SPACING_S - 1e-6);
    }
    // a standalone prism holds the slot: a pulse right after it waits its turn
    const fresh = new FlashGovernor();
    fresh.triggerPrism();
    run(fresh, 0.1);
    expect(fresh.request('beat')).toBe(false);
  });

  it('reaches the authored peaks at each end of Trip Intensity', () => {
    const cases = [
      { options: { intensity: 0, reduce: false }, exposure: 0.12, pulse: 0.3, bloom: 0.4, ambient: 0.03, prism: 0.25 },
      { options: { intensity: 1, reduce: false }, exposure: 0.35, pulse: 0.8, bloom: 1.4, ambient: 0.1, prism: 0.7 },
      { options: { intensity: 1, reduce: true }, exposure: 0.03, pulse: 0.03, bloom: 0.08, ambient: 0, prism: 0 },
    ];
    for (const c of cases) {
      const governor = new FlashGovernor(c.options);
      governor.triggerPrism();
      const frames = single(governor, 'beat');
      expect(range(frames, (f) => f.fx.exposureGain)[1]).toBeCloseTo(c.exposure, 6);
      expect(range(frames, (f) => f.fx.pulse)[1]).toBeCloseTo(c.pulse, 6);
      // the pulse bloom rides on whatever part of the ambient bloom has faded in
      expect(range(frames, (f) => f.fx.bloomGain)[1]).toBeGreaterThanOrEqual(c.bloom - 1e-6);
      expect(range(frames, (f) => f.fx.bloomGain)[1]).toBeLessThanOrEqual(c.bloom + c.ambient + 1e-6);
      expect(range(frames, (f) => f.fx.prismAlpha)[1]).toBeCloseTo(c.prism, 6);
      expect(frames[frames.length - 1]!.fx.exposureGain).toBe(0);
    }
    expect(modelLumaDelta({ ...createTripEffects(), exposureGain: 0.03, bloomGain: 0.08 })).toBeCloseTo(0.027, 10);
    expect(modelLumaDelta({ ...createTripEffects(), exposureGain: 0.1, bloomGain: 0.2 }, 0.1)).toBeCloseTo(0.18, 10);
  });

  it('takes its attack up and its release down', () => {
    const frames = single(new FlashGovernor({ intensity: 1 }), 'beat');
    const peakAt = frames.find((f) => f.fx.exposureGain >= MAX_EXPOSURE_GAIN - 1e-9)!.t;
    const endAt = frames.find((f) => f.t > peakAt && f.fx.exposureGain === 0)!.t;
    expect(peakAt).toBeGreaterThanOrEqual(FLASH_ATTACK_S - 1e-9);
    expect(peakAt).toBeLessThanOrEqual(FLASH_ATTACK_S + 0.003);
    expect(endAt - peakAt).toBeGreaterThanOrEqual(FLASH_RELEASE_S - 0.002);
    expect(endAt - peakAt).toBeLessThanOrEqual(FLASH_RELEASE_S + 0.003);
  });

  it('keeps a sky pulse to materials only', () => {
    const frames = single(new FlashGovernor({ intensity: 1 }), 'sky');
    expect(range(frames, (f) => f.fx.pulse)[1]).toBeCloseTo(MAX_PULSE, 6);
    expect(range(frames, (f) => f.fx.exposureGain)[1]).toBe(0);
    expect(range(frames, (f) => f.fx.bloomGain)[1]).toBe(0);
  });

  it('drops refused requests instead of queueing them, at every intensity', () => {
    for (const intensity of [0, 0.5, 1]) {
      const governor = new FlashGovernor({ intensity });
      expect(governor.request('beat')).toBe(true);
      run(governor, 0.3);
      expect(governor.request('beat')).toBe(false);
      expect(governor.request('drop')).toBe(false);
      run(governor, 1);
      expect(governor.out.pulse).toBe(0);
      expect(governor.envelope).toBe(0);
      expect(governor.request('beat')).toBe(true);
    }
    expect(new FlashGovernor().request('beat', 0)).toBe(false);
    expect(new FlashGovernor().request('beat', NaN)).toBe(false);
  });

  it('lets drop beat boost ignition beat a downbeat within one frame, but keeps a granted HUD wash', () => {
    const governor = new FlashGovernor({ intensity: 1 });
    expect(governor.request('beat', 0.5)).toBe(true);
    expect(governor.request('boost', 0.75)).toBe(true);
    expect(governor.request('beat')).toBe(false);
    expect(governor.request('drop')).toBe(true);
    expect(governor.request('boost')).toBe(false);
    run(governor, 0.13, 0.001);
    expect(governor.out.exposureGain).toBeGreaterThan(0.1);
    run(governor, 1);
    expect(governor.request('hud')).toBe(true);
    expect(governor.request('drop')).toBe(false);
    run(governor, 0.1);
    expect(governor.out.pulse).toBe(0); // the wash is DOM only
    expect(governor.request('beat')).toBe(false); // but it used the onset slot
  });

  it('withholds other pulses before a due drop so the drop always fires', () => {
    const governor = new FlashGovernor();
    const dt = 1 / 120;
    let due = 3;
    governor.setDropDue(due);
    let lastBeat = -Infinity;
    let t = 0;
    while (due > 1e-6) {
      if (governor.request('beat')) lastBeat = t;
      governor.update(dt);
      t += dt;
      due -= dt;
    }
    expect(3 - lastBeat).toBeGreaterThanOrEqual(DROP_HOLD_S - dt);
    expect(governor.request('beat')).toBe(false); // the drop's own downbeat
    expect(governor.request('drop')).toBe(true);
  });

  it('gives every portal at normal spacing a full prism, alongside downbeat pulses', () => {
    const late = PRISM_WAIT_S + FLASH_ATTACK_S;
    for (const hz of [60, 144]) {
      const governor = new FlashGovernor({ intensity: 1 });
      const dt = 1 / hz;
      const portalTimes = [1, 2.1, 3.3, 3.9, 5.5, 7.05];
      const peaks = portalTimes.map(() => 0);
      let next = 0;
      for (let i = 0; i < 9 * hz; i++) {
        const t = i * dt;
        if (i % Math.round(1.6 * hz) === 0) governor.request('beat');
        if (next < portalTimes.length && t >= portalTimes[next]!) {
          expect(governor.triggerPrism()).toBe(true);
          next++;
        }
        const fx = governor.update(dt);
        const since = next > 0 ? t - portalTimes[next - 1]! : Infinity;
        if (since <= late + 3 * dt) peaks[next - 1] = Math.max(peaks[next - 1]!, fx.prismAlpha);
        if (since > late + FLASH_RELEASE_S + 3 * dt) expect(fx.prismAlpha).toBeCloseTo(0, 9);
      }
      for (const peak of peaks) expect(peak).toBeCloseTo(MAX_PRISM_ALPHA, 6);
    }
  });

  it('replaces the prism with a soft rim tint under Reduce Flashing', () => {
    const governor = new FlashGovernor({ reduce: true });
    governor.triggerPrism();
    run(governor, 0.3);
    expect(governor.prismLevel).toBeGreaterThan(0.5);
    expect(governor.out.prismAlpha).toBe(0);
    expect(governor.out.rimTint).toBeGreaterThan(0.02);
    expect(governor.out.rimTint).toBeLessThanOrEqual(0.1);
  });

  it('reports the text cue even when the HUD wash is refused', () => {
    const governor = new FlashGovernor();
    const first = planHudCue(governor);
    expect(first).toMatchObject({ wash: true, text: true, sound: true });
    expect(first.washAlpha).toBeLessThanOrEqual(HUD_FLASH_MAX_ALPHA);
    expect(first.attackS).toBeGreaterThanOrEqual(HUD_FLASH_MIN_ATTACK_S);
    expect(planHudCue(governor)).toMatchObject({ wash: false, washAlpha: 0, text: true, sound: true });
    expect(planHudCue(new FlashGovernor({ reduce: true }))).toMatchObject({ wash: false, text: true });
    expect(planHudCue(new FlashGovernor(), 50).washAlpha).toBeLessThanOrEqual(HUD_FLASH_MAX_ALPHA);
  });

  it.each([
    [0, false, HUE_RATE_MIN_DEG], [0.5, false, 150], [1, false, HUE_RATE_MAX_DEG], [1, true, REDUCE_HUE_RATE_DEG],
    [0, true, REDUCE_HUE_RATE_DEG],
  ])('cycles hue under boost at intensity %f (reduce %s): %i deg/s', (intensity, reduce, expected) => {
    const governor = new FlashGovernor({ intensity, reduce });
    governor.setBoost(1);
    run(governor, 1);
    const before = governor.out.hueRad;
    run(governor, 0.5);
    expect(Math.abs(wrapAngle(governor.out.hueRad - before)) / DEG / 0.5).toBeCloseTo(expected, 6);
  });

  it('releases to neutral over its ramps without snapping', () => {
    const governor = new FlashGovernor({ intensity: 1 });
    governor.setBoost(1);
    governor.setReactive(1);
    governor.request('drop');
    governor.triggerPrism();
    run(governor, 0.8);
    governor.request('beat');
    run(governor, 0.06, 0.001);
    const frames: Frame[] = [{ t: 0, fx: { ...governor.out }, boost: governor.boostLevel, hudAlpha: 0 }];
    governor.release();
    for (let i = 1; i <= 1200; i++) {
      frames.push({ t: i / 120, fx: { ...governor.update(1 / 120) }, boost: governor.boostLevel, hudAlpha: 0 });
    }
    expect(slopes(frames, (f) => f.fx.exposureGain).down).toBeLessThanOrEqual(MAX_EXPOSURE_GAIN / FLASH_RELEASE_S + 1e-6);
    expect(slopes(frames, (f) => f.fx.bloomGain).down).toBeLessThanOrEqual(MAX_BLOOM_GAIN / FLASH_RELEASE_S + 1e-6);
    expect(slopes(frames, (f) => f.fx.glow).down).toBeLessThanOrEqual(GLOW_SLEW_PER_S + 1e-6);
    expect(slopes(frames, (f) => f.boost).down).toBeLessThanOrEqual(1 / BOOST_RAMP_S + 1e-6);
    expect(hueRateDeg(frames)).toBeLessThanOrEqual(HUE_RATE_MAX_DEG + 1e-6);
    const end = governor.out;
    for (const key of Object.keys(NEUTRAL_TRIP_EFFECTS) as Exclude<keyof TripEffects, 'screen'>[]) {
      expect(end[key], key).toBeCloseTo(NEUTRAL_TRIP_EFFECTS[key]!, 9);
    }
  });

  it('ramps down, not snaps, when Reduce Flashing is switched on mid-effect', () => {
    const governor = new FlashGovernor({ intensity: 1 });
    governor.setBoost(1);
    run(governor, 1);
    const fold = governor.out.foldMix;
    expect(fold).toBeCloseTo(FOLD_PARTS[0] + FOLD_PARTS[2], 9);
    governor.setOptions({ reduce: true });
    governor.update(1 / 120);
    expect(governor.out.foldMix).toBeGreaterThan(fold - (FOLD_MAX / FOLD_MIN_RAMP_S) / 120 - 1e-9);
    run(governor, 0.4);
    expect(governor.out.foldMix).toBe(0);
    expect(modelLumaDelta(governor.out)).toBeLessThan(REDUCE_MODEL_LIMIT);
  });

  it('survives bad time steps and bad input', () => {
    const governor = new FlashGovernor({ intensity: NaN });
    expect(governor.intensity).toBe(1);
    governor.setBoost(NaN);
    governor.setReactive(Infinity);
    governor.request('beat');
    for (const dt of [0, -1, NaN]) expect(governor.update(dt)).toEqual(NEUTRAL_TRIP_EFFECTS);
    const out = governor.update(30); // a long hitch counts as one short frame
    for (const value of Object.values(out)) expect(Number.isFinite(value)).toBe(true);
    expect(governor.request('beat')).toBe(false);
    governor.reset();
    expect(governor.out).toEqual(NEUTRAL_TRIP_EFFECTS);
    expect(governor.request('beat')).toBe(false); // a reset does not forget the onset spacing
  });

  it('gives consumers a second clamp', () => {
    const wild: TripEffects = {
      pulse: 5, exposureGain: 5, bloomGain: 5, prismAlpha: 5, foldMix: 5, chroma: 5, warp: 5, hueRad: NaN, glow: 9,
      rimTint: 3, saturation: 9,
    };
    expect(clampTripEffects(wild, createTripEffects())).toEqual({
      pulse: MAX_PULSE, exposureGain: MAX_EXPOSURE_GAIN, bloomGain: MAX_BLOOM_GAIN, prismAlpha: MAX_PRISM_ALPHA,
      foldMix: FOLD_MAX, chroma: CHROMA_MAX, warp: WARP_MAX, hueRad: 0, glow: GLOW_MAX, rimTint: 0.1,
      saturation: MAX_SATURATION,
    });
    expect(clampTripEffects(wild, wild, true)).toMatchObject({
      exposureGain: REDUCE_EXPOSURE_PEAK, bloomGain: REDUCE_BLOOM_PEAK, prismAlpha: 0, foldMix: 0,
      chroma: CHROMA_REDUCE_MAX, warp: WARP_REDUCE_MAX, glow: 1.02, saturation: 1,
    });
  });
});

// ───────────────────────────── colour math ─────────────────────────────

describe('shared colour math', () => {
  const rng = createRng(2024);
  const random = (scale = 1): Rgb => ({ r: rng() * scale, g: rng() * scale, b: rng() * scale });
  const out: Rgb = { r: 0, g: 0, b: 0 };
  const tint: Rgb = { r: 0, g: 0, b: 0 };

  it('makes the prism a vivid overlay that changes brightness as well as hue', () => {
    let brighter = 0;
    for (let i = 0; i < 10000; i++) {
      const color = random();
      prismTint(rng(), tint);
      neutralPrism(color, tint, rng() * 2, out);
      expect(Math.min(out.r, out.g, out.b)).toBeGreaterThanOrEqual(0);
      brighter = Math.max(brighter, linearLuma(out) - linearLuma(color));
    }
    expect(brighter).toBeGreaterThan(0.2);
    const black = neutralPrism({ r: 0, g: 0, b: 0 }, { r: 1, g: 0, b: 0 }, 9, out);
    expect(black.r).toBeCloseTo(PRISM_LIFT * MAX_PRISM_ALPHA, 9);
    const lit = neutralPrism({ r: 0.5, g: 0.5, b: 0.5 }, { r: 0, g: 1, b: 0 }, MAX_PRISM_ALPHA, out);
    expect(lit.g).toBeCloseTo(0.5 + (0.5 * PRISM_GAIN + PRISM_LIFT - 0.5) * MAX_PRISM_ALPHA, 9);
    expect(neutralPrism({ r: 0.2, g: 0.3, b: 0.4 }, { r: 0, g: 0, b: 0 }, 0.5, out)).toEqual({ r: 0.2, g: 0.3, b: 0.4 });
  });

  it('rotates hue without leaving negative light', () => {
    for (let i = 0; i < 10000; i++) {
      const color = random();
      rotateHueLinear(color, (rng() - 0.5) * Math.PI * 4, out);
      expect(Math.min(out.r, out.g, out.b)).toBeGreaterThanOrEqual(0);
    }
    // a pure red turns right round to a pure green: brightness moves with the hue
    rotateHueLinear({ r: 1, g: 0, b: 0 }, (Math.PI * 2) / 3, out);
    expect(out.g).toBeCloseTo(1, 9);
    expect(out.r).toBeCloseTo(0, 9);
    expect(linearLuma(out)).toBeGreaterThan(linearLuma({ r: 1, g: 0, b: 0 }) * 3);
  });

  it('is the identity at no rotation and does rotate otherwise', () => {
    const color = { r: 0.2, g: 0.5, b: 0.3 };
    for (const angle of [0, Math.PI * 2]) {
      rotateHueLinear(color, angle, out);
      expect(out.r).toBeCloseTo(0.2, 9);
      expect(out.g).toBeCloseTo(0.5, 9);
      expect(out.b).toBeCloseTo(0.3, 9);
    }
    rotateHueLinear(color, Math.PI / 2, out);
    expect(Math.abs(out.g - color.g)).toBeGreaterThan(0.05);
  });

  it('does not mute red', () => {
    expect(RED_RATIO_MAX).toBe(1);
    expect(safeRgbLinear({ r: 8, g: 0.01, b: -1 }, out)).toEqual({ r: 8, g: 0.01, b: 0 });
    for (const hex of ['#ff0000', '#ff1744', '#dc143c', '#ff6030']) expect(isRedSafeHex(hex), hex).toBe(true);
    expect(redRatio(hexToLinear('#ff0000'))).toBe(1);
    expect(() => hexToLinear('red')).toThrow(RangeError);
  });
});

describe('pattern rule: bold contrast only where it cannot flicker', () => {
  const base = { name: 'test', periodM: 10, scrollMps: 0, contrast: 0.9, area: 0.3 };

  it('wants slow repetition, faint contrast, or only small emitters', () => {
    expect(patternIsSafe(base)).toBe(false);
    expect(patternIsSafe({ ...base, periodM: 50 })).toBe(true);
    expect(patternIsSafe({ ...base, periodM: 49.9 })).toBe(false);
    expect(patternIsSafe({ ...base, periodM: 50, scrollMps: 5 })).toBe(false);
    expect(patternIsSafe({ ...base, periodM: 52, scrollMps: -5 })).toBe(true);
    expect(patternIsSafe({ ...base, contrast: PATTERN_MAX_CONTRAST })).toBe(true);
    expect(patternIsSafe({ ...base, contrast: 0.096 })).toBe(false);
    expect(patternIsSafe({ ...base, area: 0.02 })).toBe(true);
    expect(patternIsSafe({ ...base, area: 0.03 })).toBe(false);
    expect(patternIsSafe({ ...base, periodM: 0, contrast: 0 })).toBe(false);
    expect(patternIsSafe({ ...base, contrast: NaN })).toBe(false);
    expect(patternHz({ ...base, periodM: 4.5 })).toBeCloseTo(125 / 4.5, 10);
    expect(phaseMaxHz([1 / 100, -1 / 500], [0.25, -0.25])).toBeCloseTo(1.25 + 0.25 + 0.5, 10);
  });

  it('clamps contrast in what a builder is handed, and every registered pattern is safe', () => {
    const cells = registerPattern({ ...base, name: 'glass-cells', periodM: 4.5 });
    expect(cells.contrast).toBe(PATTERN_MAX_CONTRAST);
    expect(cells.periodM).toBe(4.5);
    expect(Object.isFrozen(cells)).toBe(true);
    expect(registerPattern({ ...base, name: 'arches', periodM: 400 }).contrast).toBe(0.9);
    expect(() => registerPattern({ ...base, periodM: -1 })).toThrow(RangeError);
    expect(registeredPatterns().map((p) => p.name)).toEqual(['glass-cells', 'arches']);
    for (const pattern of registeredPatterns()) expect(patternIsSafe(pattern), pattern.name).toBe(true);
  });

  it('limits spoke passages to under the strobe rate', () => {
    expect(rotationIsSafe(8, 0.3125)).toBe(true);
    expect(rotationIsSafe(12, -0.22)).toBe(false);
    expect(safeRevPerS(12, -1)).toBeCloseTo(-ROTATION_MAX_HZ / 12, 10);
    expect(rotationIsSafe(12, safeRevPerS(12, 99))).toBe(true);
    expect(safeRevPerS(8, 0.1)).toBe(0.1);
  });

  it('swells geometry smoothly, once per beat', () => {
    expect(beatSwellCurve(7)).toBeCloseTo(1, 12);
    expect(beatSwellCurve(7.5)).toBeCloseTo(0, 12);
    expect(beatSwellCurve(NaN)).toBe(0);
    const samples = Array.from({ length: 400 }, (_, i) => beatSwellCurve(i / 100));
    let peaks = 0;
    for (let i = 1; i < samples.length - 1; i++) {
      if (samples[i]! > samples[i - 1]! && samples[i]! >= samples[i + 1]!) peaks++;
      expect(Math.abs(samples[i]! - samples[i - 1]!)).toBeLessThan(0.06);
    }
    expect(peaks).toBe(3); // beats 1, 2 and 3
  });
});

// ───────────────────────────── GPU boundary ─────────────────────────────

describe('TripUniforms', () => {
  const values = (u: TripUniforms) => ({
    bass: u.uBass.value, mids: u.uMids.value, highs: u.uHighs.value, impulse: u.uBeatImpulse.value,
    spark: u.uSparkSeed.value, ripple: u.uRippleKick.value, pulse: u.uPulse.value, glow: u.uGlow.value,
    hue: u.uHue.value, intensity: u.uIntensity.value, boost: u.uBoost.value, beat: u.uSongBeat.value,
    reduce: u.uReduce.value, zone: (u.uZone.value as THREE.Vector4).toArray(),
    bands: [...(u.uBands.array as number[])],
  });
  const neutral = {
    bass: 0, mids: 0, highs: 0, impulse: 0, spark: 0, ripple: 0, pulse: 0, glow: 1, hue: 0, intensity: 1,
    boost: 0, beat: 0, reduce: 0, zone: [1, 0, 0, 0], bands: new Array<number>(TRIP_BAND_COUNT).fill(0),
  };

  it('is neutral on construction, ready for the environment capture', () => {
    expect(values(new TripUniforms())).toEqual(neutral);
  });

  it('copies a frame in place, clamping brightness and bad numbers, and resets', () => {
    const uniforms = new TripUniforms();
    const zoneObject = uniforms.uZone.value;
    const bandArray = uniforms.uBands.array;
    const frame = createTripFrame();
    frame.bass = 0.4;
    frame.highs = NaN;
    frame.mids = 7;
    frame.bands[3] = 0.5;
    frame.songBeat = 40.5;
    frame.zone = [0, 0.25, 0.75, 0];
    frame.effects.pulse = 3;
    frame.effects.glow = 2;
    frame.effects.hueRad = 1.25;
    uniforms.write(frame);
    expect(values(uniforms)).toMatchObject({
      bass: 0.4, mids: 1, highs: 0, pulse: MAX_PULSE, glow: GLOW_MAX, hue: 1.25, beat: 40.5, zone: [0, 0.25, 0.75, 0],
    });
    expect((uniforms.uBands.array as number[])[3]).toBe(0.5);
    expect(uniforms.uZone.value).toBe(zoneObject);
    expect(uniforms.uBands.array).toBe(bandArray);
    frame.reduce = true;
    frame.zone = [0, 0, 0, 0];
    uniforms.write(frame);
    expect(values(uniforms)).toMatchObject({ pulse: REDUCE_EXPOSURE_PEAK, glow: 1.02, reduce: 1, zone: [1, 0, 0, 0] });
    uniforms.reset();
    expect(values(uniforms)).toEqual(neutral);
  });
});

/**
 * A source scan, so only a guard: it reads one line at a time. A geometry-only use that it flags is allow-listed
 * by a `// flash-safe: geometry` comment on that line.
 */
describe('course materials never turn live audio into brightness', () => {
  const sources = import.meta.glob(
    [
      '../src/water/*.ts', '../src/rendering/*.ts', '../src/rendering/vfx/*.ts', '../src/rendering/trip/*.ts',
      '../src/tracks/scenery/**/*.ts',
    ],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>;

  const offendersIn = (file: string, source: string): string[] => {
    const lines = source.split('\n');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).split('\n');
    const found: string[] = [];
    code.forEach((line, i) => {
      if (/flash-safe: geometry/.test(lines[i]!)) return;
      const text = line.replace(/\/\/.*$/, '');
      const impulse = /\buBeatImpulse\b/.test(text);
      const brightness = /\bu(Bass|Mids|Highs|Bands)\b/.test(text)
        && /emissive|brightness|luminance|exposure|bloom|opacity/i.test(text);
      if (impulse || brightness) found.push(`${file}:${i + 1} ${text.trim()}`);
    });
    return found;
  };

  it('flags the forbidden forms', () => {
    expect(offendersIn('a.ts', 'const e = glow.mul(trip.uBeatImpulse);')).toHaveLength(1);
    expect(offendersIn('a.ts', 'material.emissiveNode = tint.mul(trip.uBass);')).toHaveLength(1);
    expect(offendersIn('a.ts', 'const h = trip.uBands.element(band).mul(34);')).toHaveLength(0);
    expect(offendersIn('a.ts', '// uBeatImpulse is banned\n/* uBeatImpulse */')).toHaveLength(0);
    expect(offendersIn('a.ts', 'y.add(trip.uBeatImpulse) // flash-safe: geometry')).toHaveLength(0);
  });

  it('finds none in water, rendering or scenery sources', () => {
    const files = Object.entries(sources).filter(([file]) => !file.endsWith('/TripUniforms.ts'));
    expect(files.length).toBeGreaterThan(20);
    expect(files.flatMap(([file, source]) => offendersIn(file, source))).toEqual([]);
  });
});
