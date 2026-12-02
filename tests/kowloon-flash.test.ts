/**
 * KOWLOON DELUGE and the no-strobe rule of core/flashSafety.ts: pulsing neon is fine, strobing never. Everything of this course
 * that varies in time or repeats along the channel is registered or scanned here:
 *
 *  - every distance pattern (posts, studs, windows, gantries, lanterns, arrows, containers, signs, beams, buoys) is `patternIsSafe`;
 *  - every time rate is under LAMP_MAX_HZ (2.5), the pulse-strip speeds under 0.8;
 *  - the transformer arcs of the monorail are smooth bursts at least 0.36 s apart (designed 0.62 s);
 *  - every searchlight rig passes `rotationIsSafe` (two spokes, one revolution per 48 to 60 s);
 *  - every registered light's pulse function, sampled over 30 s, has fewer than 2.5 onsets per second and none closer than 0.36 s;
 *  - the storm lightning (rendering/WeatherLightning.ts, switched to its flash-safe form by the catalog flag
 *    `environment.lightningSafe`) is built like the pipeline builds it and ASSERTED: one or two strokes per discharge, onsets more
 *    than 0.36 s apart (never more than three in a second), and a smooth swell (no step of the envelope).
 *
 * No screen overlay or filter exists in this course: every light is a thing in the world (see the last test).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { MaterialLibrary } from '../src/core/contracts';
import {
  FLASH_ATTACK_S, FLASH_MODEL_THRESHOLD, FLASH_RELEASE_S, FLASH_MIN_ONSET_SPACING_S, LAMP_MAX_HZ, patternHz, patternIsSafe, registeredPatterns,
  rotationIsSafe,
} from '../src/core/flashSafety';
import { LightningDirector } from '../src/rendering/WeatherLightning';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import { kowloonModules } from '../src/tracks/scenery/kowloon';
import { KOW_PATTERNS, KOW_RATES, arcEnvelope, fastestRateHz } from '../src/tracks/scenery/kowloon/patterns';
import { SEARCHLIGHT_BEAMS, SEARCHLIGHT_RIGS } from '../src/tracks/scenery/kowloon/searchlights';
import { kowloonSecretModules } from '../src/tracks/scenery/kowloon/secrets';
import { TRACKS } from '../src/tracks/trackCatalog';

const sources = import.meta.glob('../src/tracks/scenery/kowloon/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const cardSource = Object.values(import.meta.glob('../src/ui/art/trackCardKowloon.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)[0]!;
const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const TAU = Math.PI * 2;

/** Value of a small arithmetic expression over `KOW_RATES.x` names and numbers (what the module sources write); NaN if it names anything else. */
function evalRate(expr: string): number {
  const rates = KOW_RATES as unknown as Record<string, number>;
  const e = expr.replace(/KOW_RATES\.(\w+)/g, (_m, k: string) => (k in rates ? String(rates[k]) : 'NaN'));
  if (!/^[\d.\s+\-*/()eNa]+$/.test(e)) return Number.NaN;
  return Function(`"use strict"; return (${e});`)() as number;
}

/** Onsets of a signal: upward crossings of the midpoint of its range, when it has a range worth seeing (0.2 of its peak). */
function onsets(f: (t: number) => number, t0: number, t1: number, dt: number): number[] {
  const v: number[] = [];
  let lo = Infinity; let hi = -Infinity;
  for (let t = t0; t < t1; t += dt) { const x = f(t); v.push(x); lo = Math.min(lo, x); hi = Math.max(hi, x); }
  if (hi - lo < 0.2 * Math.max(hi, 1e-9)) return [];
  const mid = (hi + lo) / 2;
  const out: number[] = [];
  for (let i = 1; i < v.length; i++) if (v[i - 1]! < mid && v[i]! >= mid) out.push(t0 + i * dt);
  return out;
}

describe('kowloon: distance patterns', () => {
  it('every pattern of the course is registered and safe', () => {
    // every `kowloon:` pattern in the registry (this course's and the secrets agent's: the registry is one namespace) is safe
    const mine = registeredPatterns().filter((p) => p.name.startsWith('kowloon:'));
    for (const spec of Object.values(KOW_PATTERNS)) {
      expect(mine.some((p) => p.name === spec.name), `${spec.name} is registered`).toBe(true);
      expect(patternIsSafe(spec), `${spec.name}: ${patternHz(spec).toFixed(2)} Hz, area ${spec.area}, contrast ${spec.contrast}`).toBe(true);
    }
    expect(mine.length).toBeGreaterThanOrEqual(Object.keys(KOW_PATTERNS).length);
    for (const spec of mine) expect(patternIsSafe(spec), spec.name).toBe(true);
  });

  it('a pattern that passes faster than 2.5 Hz is tiny (area 0.02 or less) or faint (contrast 0.095 or less): posts, studs, arrows, windows, containers', () => {
    let fast = 0;
    for (const spec of Object.values(KOW_PATTERNS)) {
      if (patternHz(spec) <= LAMP_MAX_HZ) continue;
      fast++;
      expect(spec.area <= 0.02 || spec.contrast <= 0.095 + 1e-9, `${spec.name} passes at ${patternHz(spec).toFixed(1)} Hz, area ${spec.area}, contrast ${spec.contrast}`).toBe(true);
    }
    expect(fast, 'fast patterns of the course').toBeGreaterThan(3);
  });
});

describe('kowloon: time rates', () => {
  it('the fastest rate of the course is under the lamp limit', () => {
    expect(fastestRateHz()).toBeLessThan(LAMP_MAX_HZ);
    expect(KOW_RATES.maxStripSpeed).toBeLessThanOrEqual(0.8);
  });

  it('every pulse strip of the modules runs at 0.8 Hz or slower', () => {
    let n = 0;
    for (const [name, src] of Object.entries(sources)) {
      const code = stripComments(src);
      for (const m of code.matchAll(/pulseStrip\(\s*[^,]+,\s*([^,)]+),/g)) {
        const v = evalRate(m[1]!);
        expect(Number.isFinite(v), `${name}: pulseStrip speed "${m[1]}" is not a KOW_RATES expression`).toBe(true);
        expect(v, `${name}: pulseStrip speed ${m[1]}`).toBeLessThanOrEqual(0.8 + 1e-9);
        n++;
      }
    }
    expect(n, 'pulse strips found by the scan').toBeGreaterThan(8);
  });

  it('every sine of time in the modules (neon swell, lantern swell, crane sway) is under 2.5 Hz', () => {
    let n = 0;
    for (const [name, src] of Object.entries(sources)) {
      const code = stripComments(src);
      for (const m of code.matchAll(/\b(?:t|time)\s*\*\s*(?:TAU|Math\.PI\s*\*\s*2)\s*\*\s*(KOW_RATES\.\w+|[\d.]+)/g)) {
        const v = evalRate(m[1]!);
        expect(Number.isFinite(v), `${name}: "${m[1]}"`).toBe(true);
        expect(v, `${name}: rate ${m[1]}`).toBeLessThan(LAMP_MAX_HZ);
        n++;
      }
      for (const m of code.matchAll(/\bswell\(\s*\w+\s*,\s*(KOW_RATES\.\w+|[\d.]+)/g)) {
        expect(evalRate(m[1]!), `${name}: swell rate ${m[1]}`).toBeLessThan(LAMP_MAX_HZ);
        n++;
      }
    }
    expect(n).toBeGreaterThan(5);
  });

  it('the track card sways and swells under 2.5 Hz and flashes once per 7.3 s with the shared attack and release', () => {
    for (const m of stripComments(cardSource).matchAll(/Math\.sin\(\s*t\s*\*\s*([\d.]+)/g)) {
      expect(Number(m[1]) / TAU, `card rate ${m[1]} rad/s`).toBeLessThan(LAMP_MAX_HZ);
    }
    expect(cardSource).toContain('FLASH_ATTACK_S');
    expect(cardSource).toContain('FLASH_RELEASE_S');
    expect(cardSource).toMatch(/t % 7\.3/);
  });
});

describe('kowloon: transformer arcs', () => {
  it('arcEnvelope: onsets at least 0.36 s apart (designed 0.62), never more than 3 in a second, slopes bounded by attack and release', () => {
    for (const gap of [1.6, 3.4]) {
      const dt = 1 / 1000;
      const ons = onsets((t) => arcEnvelope(t, 0, gap), 0, 60, dt);
      expect(ons.length).toBeGreaterThan(10);
      for (let i = 1; i < ons.length; i++) expect(ons[i]! - ons[i - 1]!, `gap ${gap}, onset ${i}`).toBeGreaterThanOrEqual(FLASH_MIN_ONSET_SPACING_S - 1e-6);
      for (let i = 0; i < ons.length; i++) {
        const inSecond = ons.filter((x) => x >= ons[i]! && x < ons[i]! + 1).length;
        expect(inSecond, `onsets within a second of ${ons[i]!.toFixed(2)}`).toBeLessThanOrEqual(3);
      }
      // a smooth burst: the steepest rise is a smoothstep over the attack time, the steepest fall one over the release time
      let maxUp = 0; let maxDown = 0;
      let prev = arcEnvelope(0, 0, gap);
      for (let t = dt; t < 60; t += dt) {
        const x = arcEnvelope(t, 0, gap);
        maxUp = Math.max(maxUp, (x - prev) / dt);
        maxDown = Math.max(maxDown, (prev - x) / dt);
        prev = x;
      }
      expect(maxUp, 'steepest rise per second').toBeLessThanOrEqual(1.5 / FLASH_ATTACK_S + 0.05);
      expect(maxDown, 'steepest fall per second').toBeLessThanOrEqual(1.5 / FLASH_RELEASE_S + 0.05);
    }
    expect(KOW_RATES.arcOnsetSpacingS).toBeGreaterThanOrEqual(FLASH_MIN_ONSET_SPACING_S);
  });
});

describe('kowloon: searchlights', () => {
  it('every rig turns slowly enough for its spokes (two beams, one revolution per 48 to 60 s)', () => {
    expect(SEARCHLIGHT_RIGS.length).toBeGreaterThanOrEqual(5);
    expect(SEARCHLIGHT_BEAMS).toBe(2);
    for (const rig of SEARCHLIGHT_RIGS) {
      expect(rotationIsSafe(SEARCHLIGHT_BEAMS, rig.revPerS), rig.id).toBe(true);
      expect(Math.abs(rig.revPerS) * SEARCHLIGHT_BEAMS, `${rig.id} spoke passages per second`).toBeLessThan(0.1);
    }
  });

  it('the searchlight module has no light that switches (cones are the shared soft beams with flicker 0)', () => {
    const src = stripComments(Object.entries(sources).find(([n]) => n.endsWith('/searchlights.ts'))![1]);
    expect(src).toContain('flicker: 0');
    expect(src).not.toMatch(/lights\.add/);
  });
});

describe('kowloon: registered lights (the whole course built)', () => {
  let baseline: LightSource[] = [];
  let mine: LightSource[] = [];
  let withSecrets: LightSource[] = [];
  const key = (s: LightSource): string => `${s.x.toFixed(2)}|${s.y.toFixed(2)}|${s.z.toFixed(2)}|${s.intensity}|${String(s.color)}`;

  beforeAll(() => {
    const layout = getTrackLayout('kowloon');
    const spline = new TrackSpline(layout.branches);
    const build = (): LightSource[] => {
      const materials: MaterialLibrary = createFlatMaterialLibrary();
      const rt = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() });
      const src = (rt as unknown as { lights: { sources: LightSource[] } }).lights.sources.slice();
      rt.dispose(); materials.dispose();
      return src;
    };
    const without = (from: number, count: number): LightSource[] => {
      const tail = kowloonModules.splice(from, count);
      try { return build(); } finally { kowloonModules.splice(from, 0, ...tail); }
    };
    const total = kowloonModules.length;
    const mainCount = total - kowloonSecretModules.length;
    const all = build();
    // the shared scene (gameplay lights of the layout: gates, ramps, the start gantry) is what remains with no module of the course
    const bare = without(0, total);
    // this course's own modules only: the secrets agent's modules (the tail of kowloonModules) taken off for one build
    const main = without(mainCount, kowloonSecretModules.length);
    const bareKeys = new Set(bare.map(key));
    const mainKeys = new Set(main.map(key));
    baseline = bare;
    mine = main.filter((x) => !bareKeys.has(key(x)));
    withSecrets = all.filter((x) => !mainKeys.has(key(x)) && !bareKeys.has(key(x)));
  }, 300000);

  const check = (list: LightSource[], label: string): number => {
    let pulsing = 0;
    for (const s of list) {
      if (!s.pulse) continue;
      pulsing++;
      const f = s.pulse;
      const where = `${s.x.toFixed(0)},${s.z.toFixed(0)}`;
      const ons = onsets((t) => f(t), 0, 40, 1 / 240);
      expect(ons.length / 40, `${label}: onsets per second of the light at ${where}`).toBeLessThan(LAMP_MAX_HZ);
      for (let i = 1; i < ons.length; i++) {
        expect(ons[i]! - ons[i - 1]!, `${label}: onset spacing of the light at ${where}`).toBeGreaterThanOrEqual(FLASH_MIN_ONSET_SPACING_S - 1e-6);
      }
      // and the pulse is a swell, not a switch: no jump of more than 0.45 of its range between two 1/60 s frames
      let lo = Infinity; let hi = -Infinity;
      for (let t = 0; t < 40; t += 1 / 60) { const x = f(t); lo = Math.min(lo, x); hi = Math.max(hi, x); }
      let jump = 0;
      for (let t = 1 / 60; t < 40; t += 1 / 60) jump = Math.max(jump, Math.abs(f(t) - f(t - 1 / 60)));
      if (hi - lo > 1e-6) expect(jump / (hi - lo), `${label}: largest per-frame step of the pulse at ${where}, share of its range`).toBeLessThan(0.45);
    }
    return pulsing;
  };

  it('this course\'s own lights: well over 50 of them, and every pulse is a slow swell (under 2.5 onsets per second, 0.36 s apart, no switching)', () => {
    expect(mine.length).toBeGreaterThan(50);
    expect(check(mine, 'kowloon modules'), 'pulsing lights of the course').toBeGreaterThan(3);
  });

  it('the secrets agent\'s modules, as built now, keep to the same rule (nothing to check while they register no light)', () => {
    check(withSecrets, 'kowloon secrets');
    expect(withSecrets.length).toBeGreaterThanOrEqual(0);
  });

  it('MEASURED, shared code that is not this course\'s: flickering lights of the shared scenery and the start gantry strobe', () => {
    const rows: string[] = [];
    for (const s of baseline) {
      if (!s.pulse) continue;
      const f = s.pulse;
      const ons = onsets((t) => f(t), 0, 40, 1 / 240);
      if (ons.length / 40 >= LAMP_MAX_HZ) rows.push(`${(ons.length / 40).toFixed(2)} onsets/s at ${s.x.toFixed(0)},${s.z.toFixed(0)}`);
    }
    // dynamic/startGantry.ts: the finish / lap strobe light is `strobe * (0.45 + 0.55 * |sin(k t)|)`: |sin| has k / pi onsets per second (k = 7.5: 2.4, under three)
    const gantry = Object.entries(import.meta.glob('../src/tracks/scenery/dynamic/startGantry.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)[0]![1];
    const m = /Math\.abs\(Math\.sin\(t \* ([\d.]+)\)\)/.exec(gantry);
    const strobeHz = m ? Number(m[1]) / Math.PI : 0;
    console.info(`kowloon-flash: shared lights over the limit: ${rows.length ? rows.join('; ') : 'none in the idle scene'}; start gantry strobe light ${strobeHz.toFixed(1)} onsets/s when it fires`);
    expect(Number.isFinite(strobeHz)).toBe(true);
    expect(strobeHz, 'start gantry strobe onsets per second').toBeLessThan(3);
  });
});

describe('kowloon: the storm lightning is flash safe', () => {
  const KOW = TRACKS.find((t) => t.id === 'kowloon')!;
  const STRIKES = 200;
  /** Drives the director like the pipeline does (setSafe from the catalog flag, then `trigger()`) and returns the onsets of every discharge. */
  function measure(dt: number): { minSpacing: number; maxPerSecond: number; strokes: number; maxStrokesPerStrike: number; maxRise: number; maxFall: number; maxEnv: number } {
    const d = new LightningDirector(1234);
    d.setSafe(KOW.environment.lightningSafe === true);
    let minSpacing = Infinity; let maxPerSecond = 0; let strokes = 0; let maxStrokesPerStrike = 0; let maxRise = 0; let maxFall = 0; let maxEnv = 0;
    for (let k = 0; k < STRIKES; k++) {
      d.trigger();
      const ons: number[] = [];
      let prev = d.envelope; let lastExt = prev; let rising = false;
      for (let t = dt; t < 2.5; t += dt) {
        d.update(dt);
        const v = d.envelope;
        maxRise = Math.max(maxRise, v - prev);
        maxFall = Math.max(maxFall, prev - v);
        maxEnv = Math.max(maxEnv, v);
        if (v > prev) { if (!rising) { rising = true; lastExt = prev; } } else if (v < prev && rising) {
          rising = false;
          if (prev - lastExt >= FLASH_MODEL_THRESHOLD) ons.push(t);
          lastExt = prev;
        }
        prev = v;
      }
      strokes += ons.length;
      maxStrokesPerStrike = Math.max(maxStrokesPerStrike, ons.length);
      for (let i = 1; i < ons.length; i++) minSpacing = Math.min(minSpacing, ons[i]! - ons[i - 1]!);
      for (let i = 0; i < ons.length; i++) maxPerSecond = Math.max(maxPerSecond, ons.filter((x) => x >= ons[i]! && x < ons[i]! + 1).length);
    }
    return { minSpacing, maxPerSecond, strokes, maxStrokesPerStrike, maxRise, maxFall, maxEnv };
  }

  it('is the only lightning of the course, driven by the catalog flags (rendering pipeline), not by this course\'s scenery', () => {
    expect(KOW.environment.lightning).toBe(true);
    expect(KOW.environment.lightningSafe, 'catalog environment.lightningSafe').toBe(true);
    for (const [name, src] of Object.entries(sources)) {
      expect(/LightningDirector|triggerLightning|bus\.emit\(\s*'lightning'/.test(stripComments(src)), name).toBe(false);
    }
  });

  it('every discharge has one or two strokes, onsets more than 0.36 s apart (at most three a second), and no step in the envelope', () => {
    const m = measure(1 / 1000);
    expect(m.strokes, 'strokes found in the discharges').toBeGreaterThanOrEqual(STRIKES);
    expect(m.strokes, 'a leader and at most one return stroke each').toBeLessThanOrEqual(STRIKES * 2);
    expect(m.maxStrokesPerStrike).toBeLessThanOrEqual(2);
    expect(m.minSpacing, 'closest onsets in s').toBeGreaterThan(FLASH_MIN_ONSET_SPACING_S);
    expect(m.maxPerSecond, 'most onsets in one second').toBeLessThanOrEqual(3);
    expect(m.maxEnv).toBeLessThanOrEqual(1);
    // a smoothstep swell over FLASH_ATTACK_S peaks at 1.5 / FLASH_ATTACK_S per second: no rise of the envelope is steeper than 1.7 times that
    expect(m.maxRise).toBeLessThan((1.7 / FLASH_ATTACK_S) * (1 / 1000));
    // the exponential release falls at most 1 / FLASH_RELEASE_S per second, and the discharge ends by cutting a tail of at most about 0.05
    // (WeatherLightning.update, 1.1 s after the last onset): a fall that is far below the 0.1 of a flash (FLASH_MODEL_THRESHOLD)
    expect(m.maxFall).toBeLessThan(FLASH_MODEL_THRESHOLD / 2 + 0.01);
    console.info(`kowloon-flash: storm lightning (flash-safe), ${m.strokes} strokes in ${STRIKES} discharges, closest onsets ${m.minSpacing.toFixed(3)} s, most in one second ${m.maxPerSecond} (rule: ${FLASH_MIN_ONSET_SPACING_S} s, 3 per second), steepest rise ${(m.maxRise * 1000).toFixed(2)} per s, biggest single fall ${m.maxFall.toFixed(4)}`);
  });

  it('holds at the frame steps of the game too (60 and 120 Hz): no rise of the envelope above the swell rate', () => {
    for (const dt of [1 / 60, 1 / 120]) {
      const m = measure(dt);
      expect(m.maxRise, `dt ${dt.toFixed(4)}`).toBeLessThan((1.7 / FLASH_ATTACK_S) * dt);
      // the fall per frame of the exponential release (the shortest time constant is 0.9 * FLASH_RELEASE_S), or the end-of-discharge tail cut
      expect(m.maxFall, `dt ${dt.toFixed(4)}`).toBeLessThan(Math.max(FLASH_MODEL_THRESHOLD / 2 + 0.01, (1.1 * dt) / (0.9 * FLASH_RELEASE_S)));
      expect(m.minSpacing).toBeGreaterThan(FLASH_MIN_ONSET_SPACING_S);
    }
  });
});

describe('kowloon: no screen effect', () => {
  it('no module draws an overlay or a filter: nothing is attached to a camera, an HTML element or the canvas', () => {
    for (const [name, src] of Object.entries(sources)) {
      const code = stripComments(src);
      expect(/document\.|createElement|\.style\.|camera\.add\(|backdrop-filter|mix-blend|<canvas/.test(code), name).toBe(false);
    }
    // the card is a canvas painting of the menu, with no vignette
    expect(/vignette/i.test(stripComments(cardSource))).toBe(false);
  });
});
