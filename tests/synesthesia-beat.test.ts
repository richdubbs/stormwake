/** The Synesthesia beat clock (the only audio-themed values that reach the sim) and the shared trip frame. */
import { describe, expect, it } from 'vitest';
import {
  BAR_SWELL, BPM, JUNCTION_INNER_M, JUNCTION_OUTER_M, KICK_STEPS, PHRASE_BEATS, RAMP_PEAK_BEAT, RAMP_STEP_BEATS,
  SONG_OFFSET_S, SWELL_MAX_M, TICKS_PER_BAR, TICKS_PER_BEAT, TICK_HZ, barIndexAt, beatRampHeight, beatSwell,
  beatsToRampPeak, createBeatSwellField, hasKickOnBeat, junctionWeight, kickEnvelope, nextBarTime, phraseBeatAt,
  phraseBeatIndexAt, rampLevel, rampStepCount, songBeatAt, swellAmplitude, swellPhase, swellWavelength,
  type BeatSwellSample,
} from '../src/core/beatClock';
import { wrap, wrapDelta } from '../src/core/math';
import { FIXED_DT, createBoatInput } from '../src/core/types';
import {
  TRIP_BAND_COUNT, ZONE_KEYS, createTripFrame, zoneIndexAt, zoneWeights, type ZoneDef, type ZoneWeights,
} from '../src/core/trip';
import { EventBus } from '../src/core/EventBus';
import { defaultRaceConfig } from '../src/game/config';
import { createRaceSession } from '../src/game/RaceSession';
import { GO_TIME } from '../src/game/StartRhythm';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { WaterField } from '../src/water/AnalyticalWaves';

/** Sim time at which the phrase stands at `beat` (in phrase number `phrase`). */
const at = (beat: number, phrase = 1): number => SONG_OFFSET_S + (beat + phrase * PHRASE_BEATS) * (60 / BPM);

const LAP = 5164;
const JOINTS = [105, 923, 1795, 2460, 2757, 3562];
const FIELD = createBeatSwellField(LAP, JOINTS, { gain: 1, wavelength: 38.4 });
const sample = (): BeatSwellSample => ({ h: 0, dhds: 0 });
const swellH = (s: number, t: number): number => beatSwell(s, t, FIELD, sample()).h;

describe('time base', () => {
  it('is 150 BPM on whole sim ticks, with GO on phrase beat 8', () => {
    expect(TICKS_PER_BEAT).toBe((TICK_HZ * 60) / BPM);
    expect(TICKS_PER_BAR).toBe(4 * TICKS_PER_BEAT);
    expect(TICK_HZ).toBe(Math.round(1 / FIXED_DT));
    expect(songBeatAt(SONG_OFFSET_S)).toBeCloseTo(0, 10);
    expect(songBeatAt(0)).toBeCloseTo(-2, 10);
    expect(phraseBeatAt(0)).toBeCloseTo(14, 10);
    expect(GO_TIME).toBe(4);
    expect(songBeatAt(GO_TIME)).toBeCloseTo(8, 10);
    expect(phraseBeatAt(GO_TIME)).toBeCloseTo(8, 10);
    expect(phraseBeatIndexAt(GO_TIME)).toBe(8);
    expect(barIndexAt(GO_TIME)).toBe(2);
  });

  it('a real RaceSession starts racing at sim tick 480, even with accumulated float time', () => {
    const spline = new TrackSpline(createTestLayout().branches);
    const session = createRaceSession(defaultRaceConfig('solaris', 'arcade', 'valkyrie', 0), {
      layout: createTestLayout(), spline, water: new WaterField(spline, TEST_WAVES), bus: new EventBus(),
      createAI: () => ({ addRacer() {}, update() {}, setVisibilityProbe() {}, stuckResets: 0, dispose() {} }),
    });
    session.begin();
    const input = createBoatInput();
    for (let tick = 0; tick < 480; tick++) session.fixedStep(input, FIXED_DT);
    expect(session.phase).toBe('countdown');
    expect(Math.round(session.sim.time * TICK_HZ)).toBe(480);
    expect(phraseBeatIndexAt(session.sim.time)).toBe(8);
    session.fixedStep(input, FIXED_DT); // the step that begins at tick 480
    expect(session.phase).toBe('racing');
    session.dispose();
  });

  it('rounds up to bar lines using whole ticks', () => {
    expect(nextBarTime(0)).toBe(0.8);
    expect(nextBarTime(0.8)).toBe(0.8);
    expect(nextBarTime(0.8 + FIXED_DT)).toBe(2.4);
    expect(nextBarTime(2.4 - FIXED_DT)).toBe(2.4);
    expect(nextBarTime(100)).toBe(100);
    expect(nextBarTime(100.5)).toBeCloseTo(101.6, 10);
    let t = 0; // 96 + 192 accumulated steps must land exactly on the second bar line, not the third
    for (let i = 0; i < 288; i++) t += FIXED_DT;
    expect(nextBarTime(t)).toBe(2.4);
  });
});

describe('kick table', () => {
  it('has the authored four bars', () => {
    expect(KICK_STEPS).toEqual(['x.......x.......', 'x...x...x...x...', 'x...x...x...x...', 'x...x...x...x.x.']);
    expect(BAR_SWELL).toEqual([0.12, 0.2, 0.35, 0.35]);
    expect(SWELL_MAX_M).toBe(Math.max(...BAR_SWELL));
  });

  it('starts every ramp step on a beat that has a kick', () => {
    expect(RAMP_STEP_BEATS).toEqual([5, 6, 7, 8]);
    for (const beat of RAMP_STEP_BEATS) {
      expect(KICK_STEPS[Math.floor(beat / 4)]!.charAt((beat % 4) * 4)).toBe('x');
      expect(hasKickOnBeat(beat)).toBe(true);
      expect(rampLevel(at(beat + 0.05))).toBeGreaterThan(rampLevel(at(beat - 0.05)));
    }
  });

  it('has an envelope only on quarter-note kicks, peaking a quarter into the beat', () => {
    for (let beat = 0; beat < 16; beat++) {
      expect(kickEnvelope(at(beat + 0.25))).toBeCloseTo(hasKickOnBeat(beat) ? 1 : 0, 8);
      expect(kickEnvelope(at(beat))).toBeCloseTo(0, 8);
    }
    expect(hasKickOnBeat(1)).toBe(false);
    expect(hasKickOnBeat(3)).toBe(false);
    // The off-beat kick at 15.5 does not retrigger the envelope.
    expect(kickEnvelope(at(15.625))).toBeCloseTo(0.5, 8);
  });

  it('pumps the swell amplitude by bar and kick', () => {
    expect(swellAmplitude(at(10.25))).toBeCloseTo(0.35, 8);
    expect(swellAmplitude(at(1.5))).toBeCloseTo(0.12 * 0.72, 8);
    expect(swellAmplitude(at(10.25), 2)).toBeCloseTo(0.7, 8);
    expect(swellAmplitude(at(4))).toBeCloseTo(0.12 * 0.72, 8); // bar line: still the previous bar
    expect(swellAmplitude(at(5))).toBeCloseTo(0.2 * 0.72, 8); // blended over the first beat
  });
});

describe('bass ramps', () => {
  it('has the authored boundary values', () => {
    const expected: [number, number][] = [
      [0, 1], [1, 0.5], [2, 0], [3.5, 0], [5, 0], [5.3, 0.25], [6, 0.25], [6.3, 0.5], [7, 0.5], [7.3, 0.75],
      [8, 0.75], [8.3, 1], [9, 1], [9.85, 0.88], [12, 1], [14.85, 0.88], [15, 1], [15.5, 1], [15.99, 1],
    ];
    for (const [beat, level] of expected) expect(rampLevel(at(beat)), `beat ${beat}`).toBeCloseTo(level, 6);
    expect(RAMP_PEAK_BEAT).toBeCloseTo(8.3, 10);
  });

  it('maps level to height between rest and def.height without touching the def', () => {
    const def = Object.freeze({ height: 3.6, beat: Object.freeze({ rest: 1.2, offsetBeats: 0 }) });
    expect(beatRampHeight(def, at(3))).toBeCloseTo(1.2, 8);
    expect(beatRampHeight(def, at(8.3))).toBeCloseTo(3.6, 8);
    expect(beatRampHeight(def, at(3)) < beatRampHeight(def, at(6.5))).toBe(true);
    expect(def.height - beatRampHeight(def, at(10.85))).toBeCloseTo(0.288, 6); // the pump sag
    expect(beatRampHeight({ height: 2.4 }, at(3))).toBe(2.4);
  });

  it('applies the beat offset', () => {
    for (let b = 0; b < 16; b += 0.37) {
      expect(rampLevel(at(b), 3)).toBeCloseTo(rampLevel(at(b + 3)), 8);
    }
  });

  it('counts down to the peak and counts the four steps', () => {
    expect(beatsToRampPeak(at(2))).toBeCloseTo(6.3, 8);
    expect(beatsToRampPeak(at(8.4))).toBe(0);
    expect(beatsToRampPeak(at(15.5))).toBe(0);
    expect(beatsToRampPeak(at(1))).toBeCloseTo(7.3, 8);
    expect(beatsToRampPeak(at(2), 4)).toBeCloseTo(2.3, 8);
    const steps = [1, 4, 5, 6, 7, 8, 12, 15].map((b) => rampStepCount(at(b)));
    expect(steps).toEqual([0, 0, 1, 2, 3, 4, 4, 4]);
    expect(rampStepCount(at(1), 4)).toBe(1);
  });
});

describe('travelling swell', () => {
  it('fits whole waves into a lap at about 38.5 m, travelling about 96 m/s', () => {
    const lambda = swellWavelength(LAP);
    expect(LAP / lambda).toBeCloseTo(Math.round(LAP / lambda), 9);
    expect(lambda).toBeGreaterThan(38);
    expect(lambda).toBeLessThan(39);
    expect(lambda / (60 / BPM)).toBeCloseTo(96.3, 0);
    // Moving a quarter wave forward a quarter beat later gives the same crest shape.
    const open = createBeatSwellField(LAP, [], { gain: 1, wavelength: 38.4 });
    for (const [s, t] of [[400, at(9.1)], [1234.5, at(13.4)], [5000, at(2.2)]] as const) {
      const later = t + 0.25 * (60 / BPM);
      const a = beatSwell(s, t, open, sample()).h / swellAmplitude(t);
      const b = beatSwell(s + lambda / 4, later, open, sample()).h / swellAmplitude(later);
      expect(b).toBeCloseTo(a, 8);
    }
  });

  it('matches the GPU form with the CPU-reduced phase', () => {
    for (let i = 0; i < 400; i++) {
      const s = (i * 37.77) % LAP;
      const t = i * 0.613;
      const phase = swellPhase(t);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(Math.PI * 2);
      const w = (s * Math.PI * 2) / FIELD.wavelength + phase;
      const h = swellAmplitude(t) * junctionWeight(s, JOINTS, LAP) * ((Math.cos(w) + 0.2 * Math.cos(2 * w)) / 1.2);
      expect(swellH(s, t)).toBeCloseTo(h, 8);
      expect(Math.abs(swellH(s, t))).toBeLessThanOrEqual(SWELL_MAX_M + 1e-9);
    }
  });

  it('vanishes near every branch mouth and is full strength away from them', () => {
    for (const joint of JOINTS) {
      for (let d = -JUNCTION_INNER_M; d <= JUNCTION_INNER_M; d += 5) {
        expect(junctionWeight(joint + d, JOINTS, LAP)).toBe(0);
        expect(swellH(joint + d, at(9.25))).toBeCloseTo(0, 12);
      }
    }
    for (let s = 0; s < LAP; s += 3) {
      const w = junctionWeight(s, JOINTS, LAP);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
      if (JOINTS.every((j) => Math.abs(wrapDelta(s, j, LAP)) >= JUNCTION_OUTER_M)) expect(w).toBe(1);
    }
  });

  it('is periodic across the lap seam, including a mouth beside the start line', () => {
    const seam = createBeatSwellField(LAP, [30, 2000]);
    for (const s of [-200, -100, -1, -1e-6, 0, 1e-6, 12, 120, 170]) {
      for (const t of [at(5.4), at(10.25), 211.37]) {
        const a = beatSwell(s, t, seam, sample());
        const b = beatSwell(s + LAP, t, seam, sample());
        expect(b.h).toBeCloseTo(a.h, 8);
        expect(b.dhds).toBeCloseTo(a.dhds, 8);
      }
    }
    expect(junctionWeight(LAP - 45, [30], LAP)).toBe(0);
    const open = createBeatSwellField(LAP, []);
    expect(beatSwell(LAP - 1e-7, at(9.25), open, sample()).h)
      .toBeCloseTo(beatSwell(1e-7, at(9.25), open, sample()).h, 6);
  });

  it('has an analytic slope that matches finite differences, notches included', () => {
    const out = sample();
    const e = 1e-4;
    let largest = 0;
    for (let i = 0; i < 6000; i++) {
      const s = (i * 0.8713) % LAP;
      const t = at((i % 97) * 0.165);
      const numeric = (swellH(s + e, t) - swellH(s - e, t)) / (2 * e);
      beatSwell(s, t, FIELD, out);
      expect(Math.abs(out.dhds - numeric)).toBeLessThan(2e-5);
      largest = Math.max(largest, Math.abs(out.dhds));
    }
    expect(largest).toBeGreaterThan(0.03);
  });

  it('returns the object it was given', () => {
    const out = sample();
    expect(beatSwell(500, 3, FIELD, out)).toBe(out);
  });
});

describe('continuity over three phrases', () => {
  // [name, function of phrase beat, largest slope per beat]
  const signals: [string, (t: number) => number, number][] = [
    ['kick envelope', kickEnvelope, 6.1],
    ['swell amplitude', swellAmplitude, 1.5],
    ['swell height at 500 m', (t) => swellH(500, t), 5],
    ['swell height near a mouth', (t) => swellH(1040, t), 5],
    ['ramp level', (t) => rampLevel(t), 2.1],
    ['offset ramp level', (t) => rampLevel(t, 5), 2.1],
  ];

  it.each(signals)('%s has no jumps', (_name, signal, slope) => {
    const step = 1 / 1000; // beats
    let previous = signal(at(0, 0));
    let worst = 0;
    for (let i = 1; i <= 3 * PHRASE_BEATS * 1000; i++) {
      const value = signal(at(i * step, 0));
      worst = Math.max(worst, Math.abs(value - previous));
      previous = value;
    }
    expect(worst).toBeLessThanOrEqual(slope * step);
    // Densely around the places where formulas change over.
    const fine = 1e-6;
    for (let phrase = 0; phrase < 3; phrase++) {
      for (const edge of [0, 2, 4, 5, RAMP_PEAK_BEAT, 9, 11, 12, 15, 16]) {
        let last = signal(at(edge - 200 * fine, phrase));
        for (let i = -199; i <= 200; i++) {
          const value = signal(at(edge + i * fine, phrase));
          expect(Math.abs(value - last)).toBeLessThanOrEqual(slope * fine + 1e-9);
          last = value;
        }
      }
    }
  });
});

describe('trip frame and zones', () => {
  const zones: ZoneDef[] = [
    { s0: 0, key: 'melt', name: 'THE MELTING SPILLWAY' },
    { s0: 1300, key: 'mobius', name: 'THE MÖBIUS RAPIDS' },
    { s0: 2720, key: 'cathedral', name: 'THE KALEIDOSCOPE CATHEDRAL' },
    { s0: 4330, key: 'ego', name: 'THE EGO-DEATH SUPERJUMP' },
  ];
  const weights = (s: number): ZoneWeights => zoneWeights(s, zones, 80, LAP, [0, 0, 0, 0]);

  it('is neutral when created', () => {
    const frame = createTripFrame();
    expect(frame.zone).toEqual([1, 0, 0, 0]);
    expect(frame.bands).toHaveLength(TRIP_BAND_COUNT);
    expect(frame.effects.glow).toBe(1);
    expect(frame.effects.pulse).toBe(0);
    expect(frame.effects.exposureGain).toBe(0);
    expect(createTripFrame().effects).not.toBe(frame.effects);
  });

  it('is one zone inside it and half and half on a boundary', () => {
    expect(ZONE_KEYS).toEqual(zones.map((z) => z.key));
    expect(weights(600)).toEqual([1, 0, 0, 0]);
    expect(weights(2000)).toEqual([0, 1, 0, 0]);
    expect(weights(3500)).toEqual([0, 0, 1, 0]);
    expect(weights(4800)).toEqual([0, 0, 0, 1]);
    expect(weights(1300)[0]).toBeCloseTo(0.5, 10);
    expect(weights(1300)[1]).toBeCloseTo(0.5, 10);
    expect(zoneIndexAt(1299, zones, LAP)).toBe(0);
    expect(zoneIndexAt(1301, zones, LAP)).toBe(1);
    expect(zoneIndexAt(LAP + 5, zones, LAP)).toBe(0);
    expect(zoneIndexAt(-5, zones, LAP)).toBe(3);
  });

  it('crossfades continuously across the lap line and always sums to 1', () => {
    expect(weights(0)[3]).toBeCloseTo(0.5, 10);
    expect(weights(LAP - 0.0001)[0]).toBeCloseTo(0.5, 4);
    expect(weights(40)).toEqual([1, 0, 0, 0]);
    expect(weights(LAP - 40)).toEqual([0, 0, 0, 1]);
    let previous = weights(0);
    for (let s = 0.25; s <= LAP * 2; s += 0.25) {
      const w = weights(s);
      expect(w[0] + w[1] + w[2] + w[3]).toBeCloseTo(1, 10);
      for (let k = 0; k < 4; k++) expect(Math.abs(w[k]! - previous[k]!)).toBeLessThan((1.5 / 80) * 0.25 + 1e-9);
      previous = w;
    }
    expect(weights(wrap(-LAP + 600, LAP))).toEqual(weights(600));
  });
});

describe('determinism boundary', () => {
  const simSources = import.meta.glob(
    [
      '../src/physics/**/*.ts', '../src/game/**/*.ts', '../src/ai/**/*.ts', '../src/water/AnalyticalWaves.ts',
      '../src/tracks/ramps.ts',
    ],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>;
  const importsOf = (source: string): string[] => Array.from(
    source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g), (m) => m[1]!,
  );

  it('keeps sim code away from audio, rendering, UI, trip and settings modules', () => {
    expect(Object.keys(simSources).length).toBeGreaterThan(20);
    const banned = /\/(audio|app|rendering|ui)\/|\/(trip|flashSafety|TripUniforms|SettingsStore)$/;
    const offenders: string[] = [];
    for (const [file, source] of Object.entries(simSources)) {
      for (const path of importsOf(source)) if (banned.test(path)) offenders.push(`${file} -> ${path}`);
    }
    expect(offenders).toEqual([]);
  });

  it('keeps the beat clock pure: it imports only core/math', () => {
    const files = import.meta.glob('../src/core/beatClock.ts', { query: '?raw', import: 'default', eager: true });
    const source = Object.values(files as Record<string, string>)[0]!;
    expect(importsOf(source)).toEqual(['./math']);
    expect(source).not.toMatch(/Math\.random|Date\.now|performance\.now/);
  });
});
