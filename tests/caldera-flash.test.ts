/**
 * CALDERA ABYSS and the one rule of src/core/flashSafety.ts: pulsing is fine, strobing is not. Every lava flicker, geyser flash, rig
 * lamp, ember twinkle and marker row of the course is registered in src/tracks/scenery/caldera/flash.ts and limited here with the
 * SAME constants the shaders and the light-pool pulses are built from. The catalog's lightning is measured on the shared director.
 *
 * These check numbers; they cannot see rendered content (every visual is NOT VERIFIED).
 *
 *   STORMWAKE_READY=caldera npx vitest run tests/caldera-flash.test.ts --exclude '**\/.claude/**'
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FLASH_ATTACK_S, FLASH_MIN_ONSET_SPACING_S, FLASH_MODEL_THRESHOLD, LAMP_MAX_HZ, PATTERN_MAX_CONTRAST, PATTERN_MAX_HZ, PATTERN_SMALL_AREA, STROBE_MAX_HZ,
  patternHz, patternIsSafe, registeredPatterns,
} from '../src/core/flashSafety';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { LightningDirector } from '../src/rendering/WeatherLightning';
import {
  FLASH_LIMITS, GEYSER_ATTACK_S, GEYSER_IDLE, GEYSER_PERIOD_S, GEYSER_RELEASE_S, LAVA_MAX_HZ, MARKER_SPACING, PATTERNS, RIG_LAMP_HZ, SWELLS,
  SWELL_RATIO, geyserEnvelope, swell, swellPulse, type SwellSpec,
} from '../src/tracks/scenery/caldera/flash';

const swells = Object.values(SWELLS) as SwellSpec[];
/** The slow, large glows: lava, the volcano's halo, the maelstrom and the vents (everything that is not a lamp or an ember). */
const lavaClass: SwellSpec[] = [SWELLS.lavaFall, SWELLS.lavaRiver, SWELLS.fissure, SWELLS.volcano, SWELLS.maelstrom, SWELLS.vent];

/** Local maxima per second of a sampled series. */
function maximaPerSecond(series: Float64Array, dt: number): number {
  let n = 0;
  for (let i = 1; i + 1 < series.length; i++) if (series[i]! > series[i - 1]! && series[i]! >= series[i + 1]!) n++;
  return n / (series.length * dt);
}

describe('caldera registered patterns (the lit marker rows and the rock repeats)', () => {
  it('registers every pattern of the course and all of them are safe', () => {
    const registry = registeredPatterns();
    const mine = Object.values(PATTERNS);
    expect(mine.length).toBeGreaterThanOrEqual(7);
    for (const p of mine) {
      const reg = registry.find((r) => r.name === p.name);
      expect(reg, p.name).toBeDefined();
      expect(reg).toEqual(p);
      expect(p.name.startsWith('caldera:')).toBe(true);
      expect(patternIsSafe(p), p.name).toBe(true);
      // the registry clamps a flickering pattern's contrast, so what is built never flickers
      expect(p.contrast <= PATTERN_MAX_CONTRAST + 1e-9 || p.area <= PATTERN_SMALL_AREA + 1e-9 || patternHz(p) <= PATTERN_MAX_HZ + 1e-9, p.name).toBe(true);
    }
    expect(new Set(mine.map((p) => p.name)).size).toBe(mine.length);
  });

  it('builds the marker rows at the registered spacings, and only small thin emitters repeat faster than the rate limit', () => {
    expect(PATTERNS.edgePosts.periodM).toBe(MARKER_SPACING.tight);
    expect(PATTERNS.edgeStuds.periodM).toBe(MARKER_SPACING.stud);
    expect(PATTERNS.cornerArrows.periodM).toBe(MARKER_SPACING.arrow);
    expect(PATTERNS.caveFissures.periodM).toBe(MARKER_SPACING.fissure);
    for (const p of [PATTERNS.edgePosts, PATTERNS.edgeStuds, PATTERNS.cornerArrows, PATTERNS.caveFissures]) {
      expect(p.scrollMps).toBe(0);
      if (patternHz(p) > PATTERN_MAX_HZ) expect(p.area, `${p.name} repeats at ${patternHz(p).toFixed(1)} Hz`).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
    }
    // the big repeats: the arch ribs are far apart (a slow pass), the basalt columns are faint enough not to count as a flash at any speed
    for (const p of [PATTERNS.archRibs, PATTERNS.basaltColumns]) expect(p.area, p.name).toBeGreaterThan(PATTERN_SMALL_AREA);
    expect(patternHz(PATTERNS.archRibs)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(PATTERNS.basaltColumns.contrast).toBeLessThanOrEqual(PATTERN_MAX_CONTRAST);
    // the curtain bands are a thin lit stripe of the cascade (a small emitter), brighter but under the area limit
    expect(PATTERNS.lavaCurtainBands.area).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
    // the plan never leaves a gap wider than the straight spacing, so the slowest row passes at about 3.5 Hz of tiny lit points
    expect(MARKER_SPACING.straight).toBeGreaterThan(MARKER_SPACING.corner);
    expect(MARKER_SPACING.corner).toBeGreaterThan(MARKER_SPACING.tight);
  });
});

describe('caldera swells (lava flicker, vent glow, rig lamps, embers)', () => {
  it('registers each swell under its own course-prefixed name and never past the lamp limit', () => {
    expect(new Set(swells.map((s) => s.name)).size).toBe(swells.length);
    for (const s of swells) {
      expect(s.name.startsWith('caldera:'), s.name).toBe(true);
      expect(s.hz, s.name).toBeGreaterThan(0);
      expect(s.hz, s.name).toBeLessThanOrEqual(LAMP_MAX_HZ);
      expect(s.depth, s.name).toBeGreaterThan(0);
      expect(s.depth, s.name).toBeLessThanOrEqual(0.5);
      expect(s.mixA, s.name).toBeGreaterThan(0);
      expect(s.mixA, s.name).toBeLessThanOrEqual(1);
    }
    expect(FLASH_LIMITS.lampMaxHz).toBe(LAMP_MAX_HZ);
    expect(FLASH_LIMITS.lavaMaxHz).toBe(LAVA_MAX_HZ);
  });

  it('breathes the lava, the vents, the halo and the maelstrom at no more than the lava limit', () => {
    for (const s of lavaClass) expect(s.hz, s.name).toBeLessThanOrEqual(LAVA_MAX_HZ);
    expect(RIG_LAMP_HZ).toBeLessThanOrEqual(LAVA_MAX_HZ);
    expect(SWELLS.rigLamp.hz).toBe(RIG_LAMP_HZ);
    expect(SWELL_RATIO).toBeLessThan(1);
  });

  it('keeps every swell inside its depth, and the swing it makes on the screen (area x depth) below the flash threshold', () => {
    const dt = 1 / 120;
    for (const s of swells) {
      const n = Math.floor(240 / dt);
      const series = new Float64Array(n);
      let lo = Infinity;
      let hi = -Infinity;
      let fastest = 0;
      for (let i = 0; i < n; i++) {
        const v = swell(s, i * dt, 1.3);
        series[i] = v;
        lo = Math.min(lo, v); hi = Math.max(hi, v);
        if (i > 0) fastest = Math.max(fastest, Math.abs(v - series[i - 1]!) / dt);
      }
      expect(lo, s.name).toBeGreaterThanOrEqual(1 - s.depth - 1e-9);
      expect(hi, s.name).toBeLessThanOrEqual(1 + s.depth + 1e-9);
      // the largest share of the screen that swings, times the swing: under the shared flash threshold of 10 % of the screen's luminance
      expect(s.area * (hi - lo), s.name).toBeLessThan(FLASH_MODEL_THRESHOLD);
      // at most one maximum per cycle of the fastest component (+1 for the beat of the slow one)
      expect(maximaPerSecond(series, dt), s.name).toBeLessThanOrEqual(s.hz + 0.2);
      // the steepest slope is the fastest component's: depth x 2 pi hz
      expect(fastest, s.name).toBeLessThanOrEqual(s.depth * 2 * Math.PI * s.hz * 1.05 + 1e-6);
    }
  });

  it('feeds the light pool the same swells (a pulse is a function of time inside the same band)', () => {
    for (const s of swells) {
      const pulse = swellPulse(s, 0.7);
      for (let t = 0; t < 120; t += 0.05) {
        const v = pulse(t);
        expect(v).toBeGreaterThanOrEqual(1 - s.depth - 1e-9);
        expect(v).toBeLessThanOrEqual(1 + s.depth + 1e-9);
        expect(v).toBe(swell(s, t, 0.7));
      }
    }
  });
});

describe('caldera geyser eruptions', () => {
  it('is a smooth envelope between 0 and 1: attack at least 0.45 s, release at least 1.1 s', () => {
    expect(GEYSER_ATTACK_S).toBeGreaterThanOrEqual(0.45);
    expect(GEYSER_RELEASE_S).toBeGreaterThanOrEqual(1.1);
    expect(GEYSER_IDLE).toBeGreaterThan(0);
    expect(GEYSER_IDLE).toBeLessThan(0.5);
    const dt = 1 / 120;
    // the steepest the smoothstep gets is 1.5 / attack (or / release) per second
    const limit = 1.5 / Math.min(GEYSER_ATTACK_S, GEYSER_RELEASE_S) * dt * 1.02;
    for (let index = 0; index < 8; index++) {
      let prev = geyserEnvelope(0, index);
      for (let t = dt; t < 60; t += dt) {
        const v = geyserEnvelope(t, index);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        expect(Math.abs(v - prev), `vent ${index} at ${t.toFixed(2)} s`).toBeLessThanOrEqual(limit);
        prev = v;
      }
    }
  });

  it('erupts each vent once per period at most, and never puts more than 3 onsets in any second over the whole field', () => {
    const dt = 1 / 120;
    const onsets: number[] = [];
    for (let index = 0; index < 8; index++) {
      let prev = geyserEnvelope(0, index);
      let own = 0;
      let last = -Infinity;
      for (let t = dt; t < 300; t += dt) {
        const v = geyserEnvelope(t, index);
        if (prev < 0.5 && v >= 0.5) {
          onsets.push(t);
          own++;
          expect(t - last, `vent ${index}`).toBeGreaterThanOrEqual(GEYSER_PERIOD_S - 0.05);
          last = t;
        }
        prev = v;
      }
      expect(own, `vent ${index}`).toBeLessThanOrEqual(Math.ceil(300 / GEYSER_PERIOD_S));
      expect(own).toBeGreaterThanOrEqual(Math.floor(300 / GEYSER_PERIOD_S) - 1);
    }
    onsets.sort((a, b) => a - b);
    let worst = 0;
    for (let i = 0, j = 0; i < onsets.length; i++) {
      while (onsets[i]! - onsets[j]! >= 1) j++;
      worst = Math.max(worst, i - j + 1);
    }
    expect(worst).toBeLessThanOrEqual(3);
    // the same time gives the same plume everywhere (a pure function of the sim clock)
    expect(geyserEnvelope(123.456, 3)).toBe(geyserEnvelope(123.456, 3));
  });
});

describe('caldera source lint (everything that pulses goes through the registry)', () => {
  const dir = join(__dirname, '..', 'src', 'tracks', 'scenery', 'caldera');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  const text = (f: string): string => readFileSync(join(dir, f), 'utf8');

  it('uses no unseeded randomness and none of the shared flame flicker (burning gas is a registered sprite)', () => {
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const src = text(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/Math\.random\s*\(/);
      expect(src, f).not.toMatch(/\bfx\.flame\s*\(/);
      expect(src, f).not.toMatch(/Date\.now\s*\(|performance\.now\s*\(/);
    }
  });

  it('gives every light-pool pulse a registry swell', () => {
    let pulses = 0;
    for (const f of files) {
      const src = text(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      for (const line of src.split('\n')) {
        if (!/\bpulse\s*:/.test(line)) continue;
        pulses++;
        expect(line, `${f}: ${line.trim()}`).toMatch(/swell|geyserEnvelope/);
      }
    }
    expect(pulses).toBeGreaterThan(10);
  });
});

describe('caldera lightning (the catalog flags, the shared director)', () => {
  /** Flashes of an envelope: a rise of at least `d` followed by a fall of at least `d`, counted at the peak. */
  function flashTimes(env: Float64Array, dt: number, d: number): number[] {
    const out: number[] = [];
    let lo = env[0]!;
    let hi = env[0]!;
    let rising = true;
    for (let i = 1; i < env.length; i++) {
      const v = env[i]!;
      if (rising) {
        if (v > hi) hi = v;
        else if (hi - v >= d && hi - lo >= d) { out.push(i * dt); rising = false; lo = v; }
        else if (v < lo) { lo = v; hi = v; }
      } else if (v < lo) lo = v;
      else if (v - lo >= d) { rising = true; hi = v; }
    }
    return out;
  }

  /** Worst flash count in any one-second window of 15 minutes of storm, over six seeds (the catalog's own seed first). */
  function worstPerSecond(safe: boolean): { worst: number; strikes: number; gaps: number[] } {
    const dt = 1 / 240;
    let worst = 0;
    let strikes = 0;
    const gaps: number[] = [];
    for (const seed of [90210, 1, 2, 3, 4, 5]) {
      const d = new LightningDirector(seed);
      d.setSafe(safe);
      d.setEnabled(true);
      const n = Math.floor(900 / dt);
      const env = new Float64Array(n);
      let lastStrike = -Infinity;
      for (let i = 0; i < n; i++) {
        if (d.update(dt)) { strikes++; if (Number.isFinite(lastStrike)) gaps.push(i * dt - lastStrike); lastStrike = i * dt; }
        env[i] = d.envelope;
      }
      const ts = flashTimes(env, dt, FLASH_MODEL_THRESHOLD);
      for (let i = 0, j = 0; i < ts.length; i++) {
        while (ts[i]! - ts[j]! >= 1) j++;
        worst = Math.max(worst, i - j + 1);
      }
    }
    return { worst, strikes, gaps };
  }

  // The catalog keeps the ember twilight free of strikes (one turned the whole archipelago into grey daylight); the flash-safe
  // form stays set, so turning the weather back on can never bring the harsh form with it.
  it('is off in the catalog, keeps its flash-safe form, and that form strikes at most every 8 s', () => {
    expect(TRACK_BY_ID.caldera.environment.lightning).toBe(false);
    expect(TRACK_BY_ID.caldera.environment.lightningSafe).toBe(true);
    const { strikes, gaps } = worstPerSecond(true);
    expect(strikes).toBeGreaterThan(50);
    for (const g of gaps) expect(g).toBeGreaterThanOrEqual(8 - 0.05);
    // the discharges are separated far beyond the strobe spacing
    expect(Math.min(...gaps)).toBeGreaterThan(FLASH_MIN_ONSET_SPACING_S * 10);
  });

  it('keeps one discharge to at most 3 flashes in a second (the strobe rule), over 90 minutes of storm', () => {
    expect(STROBE_MAX_HZ).toBeLessThan(3);
    expect(worstPerSecond(true).worst).toBeLessThanOrEqual(3);
  });

  it('swells every flash: no step of the envelope is faster than the registered attack', () => {
    const dt = 1 / 240;
    let worstStep = 0;
    for (const seed of [90210, 11, 12]) {
      const d = new LightningDirector(seed);
      d.setSafe(true);
      d.setEnabled(true);
      let prev = 0;
      for (let i = 0; i < 300 / dt; i++) {
        d.update(dt);
        worstStep = Math.max(worstStep, Math.abs(d.envelope - prev));
        prev = d.envelope;
      }
    }
    expect(worstStep).toBeLessThan((1.7 / FLASH_ATTACK_S) * dt);
  });
});
