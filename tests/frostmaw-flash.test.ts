/**
 * FROSTMAW FJORD flash safety. The aurora, the ice glints, the lamps and the splash are the only moving light of the course, and the
 * rule of the course is: pulsing is fine, strobing is not. Every repeating pattern is registered with core/flashSafety (and kept as
 * declared: registerPattern clamps a contrast that would flicker, so a clamp here means a number was changed); every pulsing light
 * source of the built course moves at no more than LAMP_PULSE_HZ and in small steps; the aurora's waves are at least
 * AURORA_MIN_PERIOD_S long; nothing follows the music; and the slow things of the scenery are slow in the code.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAMP_MAX_HZ, PATTERN_MAX_CONTRAST, PATTERN_MAX_HZ, PATTERN_SMALL_AREA, patternHz, patternIsSafe, registeredPatterns } from '../src/core/flashSafety';
import type { PatternSpec } from '../src/core/flashSafety';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import {
  AURORA_BREATH_PERIOD_S, AURORA_MIN_PERIOD_S, AURORA_WAVE_PERIOD_S, LAMP_PULSE_HZ, PAL, PATTERNS, slowPulse,
} from '../src/tracks/scenery/frostmaw/kit';
import { TrackSpline } from '../src/tracks/TrackSpline';
import type { LightSource } from '../src/tracks/scenery/kit/types';

const T = 240_000;

/** What each pattern was declared as: registerPattern returns a clamped copy when the declaration would flicker. */
const DECLARED: Record<string, PatternSpec> = {
  'frostmaw:auroraRays': { name: 'frostmaw:auroraRays', periodM: 96, scrollMps: 4, contrast: 0.5, area: 0.3 },
  'frostmaw:caveAurora': { name: 'frostmaw:caveAurora', periodM: 120, scrollMps: 2, contrast: 0.35, area: 0.25 },
  'frostmaw:iceVeins': { name: 'frostmaw:iceVeins', periodM: 9, scrollMps: 0, contrast: 0.085, area: 0.4 },
  'frostmaw:lanterns': { name: 'frostmaw:lanterns', periodM: 36, scrollMps: 0, contrast: 0.9, area: 0.004 },
  'frostmaw:buoys': { name: 'frostmaw:buoys', periodM: 20, scrollMps: 0, contrast: 0.9, area: 0.004 },
  'frostmaw:blaze': { name: 'frostmaw:blaze', periodM: 90, scrollMps: 0, contrast: 0.9, area: 0.01 },
  'frostmaw:iceGlint': { name: 'frostmaw:iceGlint', periodM: 14, scrollMps: 0, contrast: 0.6, area: 0.008 },
  'frostmaw:wakeFoam': { name: 'frostmaw:wakeFoam', periodM: 26, scrollMps: 2, contrast: 0.7, area: 0.015 },
  'frostmaw:current': { name: 'frostmaw:current', periodM: 18, scrollMps: 7, contrast: 0.45, area: 0.016 },
  'frostmaw:currentSheet': { name: 'frostmaw:currentSheet', periodM: 18, scrollMps: 7, contrast: 0.09, area: 0.08 },
  'frostmaw:splash': { name: 'frostmaw:splash', periodM: 60, scrollMps: 0, contrast: 0.6, area: 0.02 },
  'frostmaw:wallBase': { name: 'frostmaw:wallBase', periodM: 6, scrollMps: 0, contrast: 0.08, area: 0.05 },
};

describe('frostmaw registered patterns', () => {
  const mine = (): PatternSpec[] => registeredPatterns().filter((p) => p.name.startsWith('frostmaw:'));

  it('registers every repeating pattern of the course, as declared (nothing was clamped)', () => {
    const got = new Map(mine().map((p) => [p.name, p]));
    expect([...got.keys()].sort()).toEqual(Object.keys(DECLARED).sort());
    for (const [name, want] of Object.entries(DECLARED)) expect(got.get(name), name).toEqual(want);
    for (const p of Object.values(PATTERNS)) expect(got.get(p.name)).toBe(p);
  });

  it('every one is safe by the shared rule, and the wide ones are safe by their own numbers, not by luck', () => {
    for (const p of mine()) {
      expect(patternIsSafe(p), p.name).toBe(true);
      expect(patternHz(p), p.name).toBeGreaterThan(0);
      // a wide pattern (the aurora, the ice veins, the lit wall foot) never relies on the small-area exemption
      if (p.area > PATTERN_SMALL_AREA) {
        expect(p.contrast <= PATTERN_MAX_CONTRAST || patternHz(p) <= PATTERN_MAX_HZ, p.name).toBe(true);
      }
    }
    for (const p of [PATTERNS.auroraRays, PATTERNS.caveAurora, PATTERNS.iceVeins, PATTERNS.currentSheet, PATTERNS.wallBase]) {
      expect(p.area, p.name).toBeGreaterThan(0.04);
      expect(p.contrast <= PATTERN_MAX_CONTRAST || patternHz(p) <= PATTERN_MAX_HZ, p.name).toBe(true);
    }
    // the aurora's rays cross the eye at a gentle rate even at the boat's top speed
    expect(patternHz(PATTERNS.auroraRays)).toBeLessThanOrEqual(2);
    expect(patternHz(PATTERNS.caveAurora)).toBeLessThanOrEqual(2);
  });

  it('the small bright emitters stay small: well under the exemption area', () => {
    for (const p of [PATTERNS.lanterns, PATTERNS.buoys, PATTERNS.blaze, PATTERNS.iceGlint, PATTERNS.wakeFoam, PATTERNS.current, PATTERNS.splash]) {
      expect(p.area, p.name).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
    }
  });
});

describe('frostmaw aurora waves', () => {
  it('breathes and drifts no faster than one cycle per AURORA_MIN_PERIOD_S', () => {
    expect(AURORA_MIN_PERIOD_S).toBeGreaterThanOrEqual(8);
    expect(AURORA_WAVE_PERIOD_S).toBeGreaterThanOrEqual(AURORA_MIN_PERIOD_S);
    expect(AURORA_BREATH_PERIOD_S).toBeGreaterThanOrEqual(AURORA_MIN_PERIOD_S);
    // its rays slide slowly along the ribbon: one ray period takes at least 8 s to pass a point of the curtain
    expect(PATTERNS.auroraRays.periodM / Math.max(PATTERNS.auroraRays.scrollMps, 1e-9)).toBeGreaterThanOrEqual(AURORA_MIN_PERIOD_S);
    expect(PATTERNS.caveAurora.periodM / Math.max(PATTERNS.caveAurora.scrollMps, 1e-9)).toBeGreaterThanOrEqual(AURORA_MIN_PERIOD_S);
  });

  it('slowPulse never exceeds LAMP_PULSE_HZ whatever it is asked for, and LAMP_PULSE_HZ is far under the lamp limit', () => {
    expect(LAMP_PULSE_HZ).toBeLessThanOrEqual(LAMP_MAX_HZ / 4);
    const crossings = (hz: number): number => {
      const f = slowPulse(0.2, 1.3, hz);
      let n = 0; let prev = f(0) - 1;
      for (let i = 1; i <= 60 * 120; i++) { const v = f(i / 60) - 1; if (Math.sign(v) !== Math.sign(prev)) n++; prev = v; }
      return n / 2 / 120;
    };
    expect(crossings(0.1)).toBeCloseTo(0.1, 1);
    expect(crossings(LAMP_PULSE_HZ)).toBeCloseTo(LAMP_PULSE_HZ, 1);
    expect(crossings(5)).toBeLessThanOrEqual(LAMP_PULSE_HZ + 0.02); // a faster request is clamped
    expect(crossings(60)).toBeLessThanOrEqual(LAMP_PULSE_HZ + 0.02);
  });
});

describe('frostmaw light sources', () => {
  const layout = getTrackLayout('frostmaw');
  const runtime = buildTrackRuntime({
    layout, spline: new TrackSpline(layout.branches), materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus(),
  });
  const sources = (runtime as unknown as { lights: { sources: LightSource[] } }).lights.sources;

  it('every pulsing source of the course is under the lamp limit, and ours (the course palette) move at LAMP_PULSE_HZ or slower, in swings of a quarter or less, in small steps', () => {
    const SECONDS = 120; const RATE = 30;
    const ours = new Set(Object.values(PAL).map((c) => c.toLowerCase()));
    let pulsing = 0; let oursPulsing = 0;
    for (const s of sources) {
      if (!s.pulse) continue;
      const v = new Float64Array(SECONDS * RATE + 1);
      for (let i = 0; i < v.length; i++) v[i] = s.pulse(i / RATE);
      let lo = Infinity; let hi = -Infinity; let sum = 0; let step = 0;
      for (let i = 0; i < v.length; i++) {
        lo = Math.min(lo, v[i]!); hi = Math.max(hi, v[i]!); sum += v[i]!;
        if (i > 0) step = Math.max(step, Math.abs(v[i]! - v[i - 1]!));
      }
      const mean = sum / v.length;
      if (hi - lo < 1e-9) continue; // steady (a gate the owner drives)
      pulsing++;
      let n = 0;
      for (let i = 1; i < v.length; i++) if (Math.sign(v[i]! - mean) !== Math.sign(v[i - 1]! - mean)) n++;
      const hz = n / 2 / SECONDS;
      const where = `source at ${s.x.toFixed(0)},${s.z.toFixed(0)} (${String(s.color)}) pulses at ${hz.toFixed(2)} Hz`;
      expect(hz, where).toBeLessThanOrEqual(LAMP_MAX_HZ);
      if (typeof s.color !== 'string' || !ours.has(s.color.toLowerCase())) continue; // the shared gameplay lights have their own owner
      oursPulsing++;
      expect(hz, where).toBeLessThanOrEqual(LAMP_PULSE_HZ + 0.02);
      expect((hi - lo) / (2 * Math.max(mean, 1e-6)), `${where}: swing`).toBeLessThanOrEqual(0.25);
      expect(step / Math.max(mean, 1e-6), `${where}: step per 1/30 s`).toBeLessThan(0.1);
    }
    expect(pulsing).toBeGreaterThan(50);
    expect(oursPulsing).toBeGreaterThan(50);
  }, T);

  it('keeps every light at a bounded strength: nothing of the course is a floodlight burst', () => {
    for (const s of sources) {
      expect(s.intensity).toBeLessThanOrEqual(2700);
      expect(s.distance).toBeLessThanOrEqual(260);
    }
  });
});

describe('frostmaw sources never flash', () => {
  const dir = join(__dirname, '..', 'src/tracks/scenery/frostmaw');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  const code = (f: string): string => readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it.each(files)('%s: no music, beat or audio input, no strobe or step functions on a clock', (f) => {
    const src = code(f);
    expect(src).not.toMatch(/\b(beat|bass|audio|spectrum|onset|treble|bpm|songBeat)\b/i);
    expect(src).not.toMatch(/\b(strobe|flicker\s*:\s*[1-9])/i);
    // a square wave of the clock: sign(sin(...)) and step(…, sin(…)) are the usual strobes
    expect(src).not.toMatch(/Math\.sign\(\s*Math\.(sin|cos)/);
    expect(src).not.toMatch(/T\.step\([^)]*T\.sin/);
    expect(src).not.toMatch(/\btime\s*%\s*0?\.\d/); // a sub-second modulo of the clock
  });

  it.each(files)('%s: every sine of the clock (time, t) is at most LAMP_PULSE_HZ in angular rate', (f) => {
    const src = code(f);
    const limit = 2 * Math.PI * LAMP_PULSE_HZ + 1e-9;
    const rate = /Math\.(?:sin|cos)\(\s*(?:\w+\s*\*\s*)?\b(?:time|t)\b\s*\*\s*(\d+(?:\.\d+)?)/g;
    for (const m of src.matchAll(rate)) expect(Number(m[1]), `${f}: ${m[0]}`).toBeLessThanOrEqual(limit);
    const rate2 = /Math\.(?:sin|cos)\(\s*\(?\s*\b(?:time|t)\b\s*\*\s*(\d+(?:\.\d+)?)/g;
    for (const m of src.matchAll(rate2)) expect(Number(m[1]), `${f}: ${m[0]}`).toBeLessThanOrEqual(limit);
    // the other way to write a period: (time * TAU) / seconds
    const period = /\(\s*(?:time|t)\s*\*\s*TAU\s*\)\s*\/\s*(\d+(?:\.\d+)?)/g;
    for (const m of src.matchAll(period)) expect(Number(m[1]), `${f}: ${m[0]}`).toBeGreaterThanOrEqual(AURORA_MIN_PERIOD_S);
  });

  it('the scan sees the clock-driven sines of the scenery (it is not passing on an empty match)', () => {
    let n = 0;
    for (const f of files) {
      const src = code(f);
      n += [...src.matchAll(/Math\.(?:sin|cos)\(\s*\(?\s*\b(?:time|t)\b\s*\*\s*\d/g)].length;
      n += [...src.matchAll(/\(\s*(?:time|t)\s*\*\s*TAU\s*\)\s*\/\s*\d/g)].length;
    }
    expect(n).toBeGreaterThanOrEqual(8);
  });
});
