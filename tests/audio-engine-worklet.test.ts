/**
 * Objective checks for src/audio/boat-engine-worklet.js (sw-engine + sw-spray), run in Node through the
 * AudioWorklet harness. Nothing here is "listened to": every cue of spec 9.1 is verified in the spectrum /
 * time domain, plus finiteness, determinism, allocation, CPU and the silent-voice fast path.
 * Measured values are printed as `[metric] ...` lines.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { loadWorklet, runProcessor, type ProcessorCtor } from './audio-harness';
import { ENGINE_PARAMS, SPRAY_PARAMS } from '../src/audio/protocol';
import { bandRms, magnitudeSpectrum, peakFrequency, rmsEnvelope, signalStats } from '../src/audio/analysis';

type Params = Record<string, number>;
const G = globalThis as unknown as Record<string, unknown>;
let EngineCtor: ProcessorCtor;
let SprayCtor: ProcessorCtor;

beforeAll(async () => {
  const w = await loadWorklet('boat-engine-worklet.js', 48000);
  EngineCtor = w.processors.get('sw-engine')!;
  SprayCtor = w.processors.get('sw-spray')!;
});

const makeEngine = (sr = 48000, seed = 1) => { G.sampleRate = sr; return new EngineCtor({ processorOptions: { seed } }); };
const makeSpray = (sr = 48000, seed = 1) => { G.sampleRate = sr; return new SprayCtor({ processorOptions: { seed } }); };

const ENGINE_DEFAULTS: Params = Object.fromEntries(ENGINE_PARAMS.map((p) => [p.name, p.def]));
const SPRAY_DEFAULTS: Params = Object.fromEntries(SPRAY_PARAMS.map((p) => [p.name, p.def]));

type OnQ = (q: number, t: number, p: Params) => void;
interface RenderOpts { sr?: number; seed?: number; onQ?: OnQ }

function renderEngine(over: Params, secs: number, o: RenderOpts = {}): Float32Array {
  const sr = o.sr ?? 48000;
  const proc = makeEngine(sr, o.seed ?? 1);
  return runProcessor(proc, sr, Math.round(secs * sr), { ...ENGINE_DEFAULTS, ...over }, { onQuantum: o.onQ })[0]!;
}
function renderSpray(over: Params, secs: number, o: RenderOpts = {}): [Float32Array, Float32Array] {
  const sr = o.sr ?? 48000;
  const proc = makeSpray(sr, o.seed ?? 1);
  const out = runProcessor(proc, sr, Math.round(secs * sr), { ...SPRAY_DEFAULTS, ...over }, { onQuantum: o.onQ, outputChannels: 2 });
  return [out[0]!, out[1]!];
}

const dB = (x: number) => 20 * Math.log10(Math.max(1e-12, x));
const bandDb = (x: Float32Array, sr: number, t0: number, n: number, lo: number, hi: number) =>
  dB(bandRms(x, sr, Math.round(t0 * sr), n, lo, hi));
const rmsOf = (x: Float32Array, a = 0, b = x.length) => signalStats(x, a, b).rms;
const peakOf = (x: Float32Array, a = 0, b = x.length) => signalStats(x, a, b).peak;
const metric = (...a: unknown[]) => console.log('[metric]', ...a);

/** deterministic LCG for test-side fuzzing */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** largest spectral line within +-tol of f */
function lineMax(spec: Float64Array, f: number, binHz: number, tol = 0.025): number {
  let m = 0;
  const a = Math.max(1, Math.floor((f * (1 - tol)) / binHz)), b = Math.min(spec.length - 1, Math.ceil((f * (1 + tol)) / binHz));
  for (let k = a; k <= b; k++) m = Math.max(m, spec[k]!);
  return m;
}
/** how far (dB) the fundamental stands above the strongest non-harmonic neighbour, and harmonic vs inter-harmonic lines */
function toneContrast(x: Float32Array, sr: number, t0: number, f: number) {
  const n = 16384, spec = magnitudeSpectrum(x, Math.round(t0 * sr), n), bh = sr / n;
  const fund = lineMax(spec, f, bh);
  let nb = 1e-12;
  for (let k = Math.floor((0.6 * f) / bh); k <= Math.ceil((1.4 * f) / bh); k++) {
    const fk = k * bh;
    if (fk > 0.9 * f && fk < 1.1 * f) continue;
    nb = Math.max(nb, spec[k]!);
  }
  let hs = 0, is = 1e-12;
  for (let h = 1; h <= 5; h++) { hs += lineMax(spec, h * f, bh); is += lineMax(spec, (h + 0.5) * f, bh, 0.08); }
  return { fundVsNeighbour: dB(fund / nb), harmVsInter: dB(hs / is) };
}

// ═══════════════════════════════ descriptors ═══════════════════════════════

describe('parameter descriptors', () => {
  it('match protocol.ts exactly (names, defaults, ranges, k-rate)', () => {
    type Desc = { name: string; defaultValue: number; minValue: number; maxValue: number; automationRate: string };
    const check = (C: ProcessorCtor, spec: readonly { name: string; def: number; min: number; max: number }[]) => {
      const d = (C as unknown as { parameterDescriptors: Desc[] }).parameterDescriptors;
      expect(d.map((x) => x.name)).toEqual(spec.map((s) => s.name));
      d.forEach((x, i) => {
        expect([x.defaultValue, x.minValue, x.maxValue, x.automationRate]).toEqual([spec[i]!.def, spec[i]!.min, spec[i]!.max, 'k-rate']);
      });
    };
    check(EngineCtor, ENGINE_PARAMS);
    check(SprayCtor, SPRAY_PARAMS);
  });
});

// ═══════════════════════════════ 1. firing fundamental ═══════════════════════════════

describe('1. firing fundamental tracks rpm', () => {
  for (const [cls, name, perRev] of [[0, 'V8', 4], [1, 'V12', 6]] as const) {
    for (const rpm of [900, 1500, 4000, 8000]) {
      it(`${name} @ ${rpm} rpm: energy at rpm/60*${perRev} and its harmonics stands clear of the neighbours`, () => {
        const f = (rpm / 60) * perRev;
        for (const seed of [1, 2]) {
          const x = renderEngine({ rpm, throttle: 0.6, speed: 0.5, cls }, 2.5, { seed });
          const p = peakFrequency(x, 48000, 24000, 16384, 0.7 * f, 1.35 * f);
          expect(Math.abs(p.freq - f) / f, `${name} ${rpm} seed ${seed} peak ${p.freq}`).toBeLessThan(0.03);
          const c = toneContrast(x, 48000, 1.5, f);
          if (seed === 1) metric(`${name} ${rpm}rpm f=${f.toFixed(1)}Hz peak=${p.freq.toFixed(1)}Hz fund-vs-neighbour=${c.fundVsNeighbour.toFixed(1)}dB harmonics-vs-interharmonics=${c.harmVsInter.toFixed(1)}dB`);
          expect(c.fundVsNeighbour).toBeGreaterThan(10);
          expect(c.harmVsInter).toBeGreaterThan(8);
        }
      });
    }
  }

  it('Doppler 1.5 shifts the fundamental (and the turbine whine) by x1.5, also at 44.1 / 96 kHz', () => {
    for (const sr of [44100, 48000, 96000]) {
      for (const [cls, f] of [[0, (4000 / 60) * 4], [1, (4000 / 60) * 6]] as const) {
        const n = 32768, st = Math.round(1.5 * sr);
        const a = renderEngine({ rpm: 4000, throttle: 0.6, speed: 0.5, cls, doppler: 1 }, 2.5, { sr });
        const b = renderEngine({ rpm: 4000, throttle: 0.6, speed: 0.5, cls, doppler: 1.5 }, 2.5, { sr });
        const fa = peakFrequency(a, sr, st, n, f * 0.8, f * 1.2).freq;
        const fb = peakFrequency(b, sr, st, n, f * 1.2, f * 1.8).freq;
        metric(`doppler sr=${sr} cls=${cls}: ${fa.toFixed(1)} -> ${fb.toFixed(1)} Hz (ratio ${(fb / fa).toFixed(3)})`);
        expect(fb / fa).toBeGreaterThan(1.47);
        expect(fb / fa).toBeLessThan(1.53);
      }
    }
    const t1 = renderEngine({ rpm: 5000, throttle: 0.5, speed: 0.5, cls: 2, doppler: 1 }, 2.5);
    const t2 = renderEngine({ rpm: 5000, throttle: 0.5, speed: 0.5, cls: 2, doppler: 1.5 }, 2.5);
    const w1 = peakFrequency(t1, 48000, 72000, 16384, 500, 9000).freq;
    const w2 = peakFrequency(t2, 48000, 72000, 16384, 500, 9000).freq;
    metric(`doppler turbine whine ${w1.toFixed(0)} -> ${w2.toFixed(0)} Hz`);
    expect(w2 / w1).toBeGreaterThan(1.47);
    expect(w2 / w1).toBeLessThan(1.53);
  });

  it('the firing fundamental is correct at 44.1 kHz and 96 kHz as well', () => {
    for (const sr of [44100, 96000]) {
      const f = (4000 / 60) * 4;
      const x = renderEngine({ rpm: 4000, throttle: 0.6, speed: 0.5, cls: 0 }, 2.5, { sr });
      const p = peakFrequency(x, sr, Math.round(1.5 * sr), 32768, 0.7 * f, 1.35 * f);
      expect(Math.abs(p.freq - f) / f).toBeLessThan(0.03);
      const t = renderEngine({ rpm: 9500, throttle: 0.5, speed: 0.5, cls: 2 }, 2.5, { sr });
      const tp = peakFrequency(t, sr, Math.round(1.5 * sr), 32768, 500, 9000);
      expect(Math.abs(tp.freq - 4800) / 4800).toBeLessThan(0.02);
    }
  });
});

// ═══════════════════════════════ 2. turbine whine ═══════════════════════════════

describe('2. turbine whine sweeps 800 -> 4800 Hz with rpm', () => {
  it('dominant tonal peak at 900 / 5000 / 9500 rpm, independent of throttle', () => {
    const expected = (rpm: number) => 800 + (4000 * (rpm - 900)) / 8600;
    const found: number[] = [];
    for (const rpm of [900, 5000, 9500]) {
      for (const throttle of [0, 0.8]) {
        const x = renderEngine({ rpm, throttle, speed: 0.5, cls: 2 }, 2.5);
        const p = peakFrequency(x, 48000, 24000, 16384, 500, 9000);
        // tonal prominence: peak vs median magnitude of the 300 Hz .. 9 kHz spectrum
        const spec = magnitudeSpectrum(x, 24000, 16384);
        const bins = Array.from(spec.slice(Math.floor(300 / (48000 / 16384)), Math.ceil(9000 / (48000 / 16384)))).sort((a, b) => a - b);
        const prom = dB(p.mag / bins[bins.length >> 1]!);
        metric(`turbine rpm=${rpm} thr=${throttle}: peak ${p.freq.toFixed(1)} Hz (expected ${expected(rpm).toFixed(0)}), prominence ${prom.toFixed(1)} dB over median`);
        expect(Math.abs(p.freq - expected(rpm)) / expected(rpm)).toBeLessThan(0.02);
        expect(prom).toBeGreaterThan(20);
        if (throttle === 0.8) found.push(p.freq);
      }
    }
    expect(found[0]!).toBeLessThan(found[1]!);
    expect(found[1]!).toBeLessThan(found[2]!);
  });

  it('is coupled to boost pressure (whine climbs when Overdrive is held)', () => {
    const x = renderEngine({ rpm: 5000, throttle: 0.7, speed: 0.6, cls: 2, boost: 0 }, 6, { onQ: (_q, t, p) => { p.boost = t >= 1 ? 1 : 0; } });
    const before = peakFrequency(x, 48000, 48000 / 2 * 1.5, 16384, 500, 9000).freq;
    const during = peakFrequency(x, 48000, 48000 * 4.5, 16384, 500, 9000).freq;
    metric(`turbine whine before boost ${before.toFixed(0)} Hz, held boost ${during.toFixed(0)} Hz`);
    expect(during).toBeGreaterThan(before + 150);
  });
});

// ═══════════════════════════════ 3. cavitation ═══════════════════════════════

describe('3. prop cavitation (unload)', () => {
  for (const [cls, name, perRev] of [[0, 'V8', 4], [1, 'V12', 6], [2, 'turbine', 0]] as const) {
    it(`${name}: rpm flares +2400, scream + wind rise >= 10 dB (turbine >= 6 dB) in 2-5 kHz, and everything returns on release`, () => {
      const rpm = 4000;
      const x = renderEngine({ rpm, throttle: 0.6, speed: 0.6, cls }, 5, { onQ: (_q, t, p) => { p.unload = t >= 2 && t < 3.5 ? 1 : 0; } });
      const band = (t0: number) => bandDb(x, 48000, t0, 16384, 2000, 5000);
      const [b, d, a] = [band(1.5), band(3), band(4.5)];
      metric(`${name} cavitation 2-5 kHz band dB before/during/after: ${b.toFixed(1)} / ${d.toFixed(1)} / ${a.toFixed(1)} (rise ${(d - b).toFixed(1)} dB)`);
      expect(d - b).toBeGreaterThan(cls === 2 ? 6 : 10);
      expect(Math.abs(a - b)).toBeLessThan(4);
      if (cls !== 2) {
        const f0 = (rpm / 60) * perRev, df = (2400 / 60) * perRev;
        const peak = (t0: number, c: number) => peakFrequency(x, 48000, Math.round(t0 * 48000), 16384, c * 0.85, c * 1.2).freq;
        const [p0, p1, p2] = [peak(1.5, f0), peak(3, f0 + df), peak(4.5, f0)];
        metric(`${name} fundamental before/during/after: ${p0.toFixed(1)} / ${p1.toFixed(1)} / ${p2.toFixed(1)} Hz (expected shift +${df.toFixed(0)} Hz, measured +${(p1 - p0).toFixed(1)})`);
        expect(Math.abs(p1 - p0 - df)).toBeLessThan(0.1 * df);
        expect(Math.abs(p2 - p0)).toBeLessThan(0.03 * f0);
      } else {
        const peak = (t0: number) => peakFrequency(x, 48000, Math.round(t0 * 48000), 16384, 400, 5000).freq;
        expect(peak(3)).toBeGreaterThan(peak(1.5) + 400); // whine rides the flared rpm up
      }
    });
  }

  it('the flare rises within ~100 ms of the edge (15 ms attack) and decays after the release (150 ms)', () => {
    const x = renderEngine({ rpm: 4000, throttle: 0.6, speed: 0.6, cls: 0 }, 4, { onQ: (_q, t, p) => { p.unload = t >= 1 && t < 2.5 ? 1 : 0; } });
    const f0 = (4000 / 60) * 4;
    const early = peakFrequency(x, 48000, Math.round(1.12 * 48000), 4096, f0 * 0.9, f0 * 1.9).freq;
    const late = peakFrequency(x, 48000, Math.round(2.9 * 48000), 8192, f0 * 0.85, f0 * 1.2).freq;
    expect(early).toBeGreaterThan(f0 + 120);
    expect(Math.abs(late - f0)).toBeLessThan(0.04 * f0);
  });
});

// ═══════════════════════════════ 4. slam ═══════════════════════════════

describe('4. splashdown slam', () => {
  for (const cls of [0, 1, 2]) {
    it(`class ${cls}: slamSeq increments fire a 45-90 Hz burst (>=12 dB), re-fire on the next increment, never without one`, () => {
      const rpm = cls === 0 ? 5000 : 4500;
      const x = renderEngine({ rpm, throttle: 0.7, speed: 0.7, cls, slamEnergy: 1 }, 5, {
        onQ: (_q, t, p) => { p.slamSeq = t >= 2.5 ? 2 : t >= 1 ? 1 : 0; },
      });
      const band = (t0: number) => bandDb(x, 48000, t0, 4096, 45, 90);
      const pre = band(0.9);
      const after1 = band(1.005);
      const quiet = band(2.2); // long after the first slam, before the second
      const after2 = band(2.505);
      const late = band(4.2);
      metric(`slam cls${cls}: 45-90 Hz pre ${pre.toFixed(1)} dB, burst ${after1.toFixed(1)} dB (+${(after1 - pre).toFixed(1)}), later ${quiet.toFixed(1)}, 2nd burst ${after2.toFixed(1)}, end ${late.toFixed(1)}`);
      expect(after1 - pre).toBeGreaterThanOrEqual(12);
      expect(after1 - quiet).toBeGreaterThanOrEqual(15); // decayed
      expect(after2 - quiet).toBeGreaterThanOrEqual(12); // re-fired on the next increment
      expect(after2 - late).toBeGreaterThanOrEqual(15); // and never re-fires without one
      // the burst decays steadily
      expect(band(1.3)).toBeLessThan(band(1.05));
      expect(band(1.6)).toBeLessThan(band(1.3) + 1);
    });
  }

  it('a counter that does not change never fires, even if slamEnergy changes; wrap-around values are just "different"', () => {
    const x = renderEngine({ rpm: 5000, throttle: 0.7, speed: 0.7, cls: 0, slamSeq: 7 }, 3, { onQ: (_q, t, p) => { p.slamEnergy = t > 1 ? 1 : 0.2; } });
    expect(bandDb(x, 48000, 1.5, 4096, 45, 90) - bandDb(x, 48000, 0.5, 4096, 45, 90)).toBeLessThan(6);
    const y = renderEngine({ rpm: 5000, throttle: 0.7, speed: 0.7, cls: 0, slamSeq: 999999, slamEnergy: 1 }, 3, { onQ: (_q, t, p) => { p.slamSeq = t > 1 ? 0 : 999999; } });
    expect(bandDb(y, 48000, 1.005, 4096, 45, 90) - bandDb(y, 48000, 0.9, 4096, 45, 90)).toBeGreaterThan(12);
  });

  it('rpm snaps down by (1 - 0.30*energy) and recovers exponentially over ~0.6 s; the engine is darkened while loaded', () => {
    const f0 = (5000 / 60) * 4;
    const run = (energy: number) => renderEngine({ rpm: 5000, throttle: 0.7, speed: 0.7, cls: 0, slamEnergy: energy }, 4, { onQ: (_q, t, p) => { p.slamSeq = t >= 1 ? 1 : 0; } });
    const at = (x: Float32Array, t0: number) => peakFrequency(x, 48000, Math.round(t0 * 48000), 4096, 150, 400).freq;
    const full = run(1), half = run(0.5);
    const fFull = at(full, 1.01), fHalf = at(half, 1.01);
    metric(`slam rpm dip: f0=${f0.toFixed(0)} Hz; energy 1 -> ${fFull.toFixed(0)} Hz, energy 0.5 -> ${fHalf.toFixed(0)} Hz; recovery @1.2 s ${at(full, 1.2).toFixed(0)}, @1.5 s ${at(full, 1.5).toFixed(0)}, @2.5 s ${at(full, 2.5).toFixed(0)}`);
    expect(fFull).toBeLessThan(0.85 * f0);
    expect(fFull).toBeGreaterThan(0.6 * f0);
    expect(fHalf).toBeGreaterThan(fFull + 10);
    expect(at(full, 1.2)).toBeGreaterThan(fFull);
    expect(at(full, 1.5)).toBeGreaterThan(at(full, 1.2));
    expect(Math.abs(at(full, 2.5) - f0)).toBeLessThan(0.03 * f0);
    // darkening: the 2-6 kHz share is lower right after the slam than a second later (same rpm modulo the dip)
    const hi = (t0: number) => bandDb(full, 48000, t0, 2048, 2000, 6000) - bandDb(full, 48000, t0, 2048, 100, 600);
    expect(hi(1.05)).toBeLessThan(hi(3));
  });
});

// ═══════════════════════════════ 5. Overdrive ═══════════════════════════════

describe('5. Overdrive (boost)', () => {
  const T_ON = 1.0, T_OFF = 3.5;
  const run = (cls: number) => renderEngine({ rpm: 5000, throttle: 0.8, speed: 0.7, cls }, 7, { onQ: (_q, t, p) => { p.boost = t >= T_ON && t < T_OFF ? 1 : 0; } });

  for (const cls of [0, 1, 2]) {
    it(`class ${cls}: sub punch, hydraulic whine, 0.30 s clank, sustained roar`, () => {
      const x = run(cls);
      const sub = (t0: number) => bandDb(x, 48000, t0, 4096, 40, 70);
      const subRise = sub(T_ON + 0.01) - sub(0.85);
      metric(`overdrive cls${cls}: sub 40-70 Hz pre ${sub(0.85).toFixed(1)} dB, edge ${sub(T_ON + 0.01).toFixed(1)} dB (+${subRise.toFixed(1)}), +0.5 s ${sub(T_ON + 0.5).toFixed(1)}`);
      expect(subRise).toBeGreaterThanOrEqual(12);
      expect(sub(T_ON + 0.7) - sub(0.85)).toBeLessThan(6); // the punch is ~0.4 s long, not a drone

      // the sub tone dives 110 -> 55 Hz
      const dive = (t0: number) => peakFrequency(x, 48000, Math.round((T_ON + t0) * 48000), 2048, 40, 130).freq;
      const [dive0, dive1] = [dive(0.0), dive(0.2)];
      metric(`overdrive cls${cls}: sub dive ridge @+0.00 ${dive0.toFixed(0)} Hz, @+0.20 ${dive1.toFixed(0)} Hz`);
      expect(dive0).toBeGreaterThan(dive1 + 15);
      expect(dive1).toBeGreaterThan(45);
      expect(dive1).toBeLessThan(75);

      // clank: 1.2-6 kHz burst in the 0.30-0.35 s window, above both the build-up and the pre-boost level
      const hf = (t0: number) => bandDb(x, 48000, T_ON + t0, 2048, 1200, 6000);
      const clank = hf(0.3);
      const before = Math.max(hf(0.1), hf(0.15), hf(0.2), hf(0.25));
      const pre = bandDb(x, 48000, 0.8, 2048, 1200, 6000);
      metric(`overdrive cls${cls}: 1.2-6 kHz clank window ${clank.toFixed(1)} dB vs build-up ${before.toFixed(1)} dB (+${(clank - before).toFixed(1)}), pre-boost ${pre.toFixed(1)}; +0.35 ${hf(0.35).toFixed(1)}`);
      expect(clank - before).toBeGreaterThanOrEqual(5);
      expect(clank - pre).toBeGreaterThanOrEqual(cls === 2 ? 5 : 8); // the turbine's own whine already lives in this band
      expect(hf(0.36)).toBeLessThan(clank - 3); // it rings out

      // sustained searing roar, well above the pre-boost level
      const roar = (t0: number) => bandDb(x, 48000, t0, 8192, 1500, 4000);
      metric(`overdrive cls${cls}: roar 1.5-4 kHz pre ${roar(0.7).toFixed(1)} dB, sustained ${roar(T_ON + 1.9).toFixed(1)} dB (+${(roar(T_ON + 1.9) - roar(0.7)).toFixed(1)}), after release +2.5 s ${roar(T_OFF + 2.5).toFixed(1)}`);
      expect(roar(T_ON + 1.9) - roar(0.7)).toBeGreaterThanOrEqual(6);
      expect(roar(T_ON + 2.2) - roar(0.7)).toBeGreaterThanOrEqual(6);
      // roar fades out after release
      expect(roar(T_OFF + 2.5) - roar(0.7)).toBeLessThan(3);
    });
  }

  it('hydraulic whine rises ~300 -> ~1200 Hz over the first 0.30 s', () => {
    // quiet engine so the ridge is not masked by its own harmonics
    const x = renderEngine({ rpm: 1500, throttle: 0, speed: 0.3, cls: 0 }, 3, { onQ: (_q, t, p) => { p.boost = t >= 1 ? 1 : 0; } });
    const hy = (t0: number) => peakFrequency(x, 48000, Math.round((1 + t0) * 48000), 2048, 250, 1500).freq;
    const r = [0.02, 0.1, 0.18, 0.26].map(hy);
    metric(`overdrive hydraulic whine ridge @+0.02,0.10,0.18,0.26 s = ${r.map((v) => v.toFixed(0)).join(', ')} Hz`);
    expect(r[0]!).toBeLessThan(500);
    expect(r[3]!).toBeGreaterThan(800);
    for (let i = 1; i < r.length; i++) expect(r[i]!).toBeGreaterThan(r[i - 1]!);
  });

  it('falling edge: a crisp descending whistle (peak frequency over time > 3 kHz -> < 1.5 kHz) that dies away', () => {
    for (const cls of [0, 1]) {
      const x = run(cls);
      const ridge = (dt: number, lo = 1000, hi = 9000) => peakFrequency(x, 48000, Math.round((T_OFF + dt) * 48000), 2048, lo, hi);
      const r = [0.0, 0.1, 0.25, 0.4, 0.6].map((dt) => ridge(dt).freq);
      metric(`whistle cls${cls}: ridge @+0.00,0.10,0.25,0.40,0.60 s = ${r.map((v) => v.toFixed(0)).join(', ')} Hz`);
      expect(r[0]!).toBeGreaterThan(3000);
      expect(r[1]!).toBeGreaterThan(2500);
      expect(r[4]!).toBeLessThan(1500);
      for (let i = 1; i < r.length; i++) expect(r[i]!).toBeLessThan(r[i - 1]!);
      // it is a distinct event: the early peak towers over what the engine does in that band once the whistle is gone
      const calm = peakFrequency(x, 48000, Math.round((T_OFF + 2.4) * 48000), 2048, 3000, 9000).mag;
      expect(dB(ridge(0.0, 3000, 9000).mag / calm)).toBeGreaterThan(12);
      // gone after ~1.9 s
      const gone = peakFrequency(x, 48000, Math.round((T_OFF + 2.2) * 48000), 2048, 600, 1400).mag;
      expect(dB(ridge(0.6, 600, 1400).mag / gone)).toBeGreaterThan(6);
    }
  });

  it('boost level of the Overdrive layers stays safe (never above the limiter ceiling)', () => {
    for (const cls of [0, 1, 2]) expect(peakOf(run(cls))).toBeLessThanOrEqual(0.95 + 1e-6);
  });
});

// ═══════════════════════════════ voices: level, character, switching ═══════════════════════════════

describe('engine voices: level, idle character, class switching', () => {
  it('full throttle peaks around -9 dBFS; idle is clearly audible but much quieter', () => {
    const pts: [number, number, number][] = [[2000, 0.5, 0.3], [4000, 1, 0.6], [6000, 0.8, 0.7], [8000, 1, 0.9], [9500, 1, 1]];
    for (const cls of [0, 1, 2]) {
      let mx = 0;
      for (const [rpm, throttle, speed] of pts) for (const seed of [1, 2, 3]) mx = Math.max(mx, peakOf(renderEngine({ rpm, throttle, speed, cls }, 2, { seed }), 24000));
      const idle = renderEngine({ rpm: 900, throttle: 0, speed: 0, cls }, 3);
      const idleRms = rmsOf(idle, 48000), idlePk = peakOf(idle, 48000);
      metric(`level cls${cls}: full-throttle peak ${mx.toFixed(3)} (${dB(mx).toFixed(1)} dBFS); idle peak ${idlePk.toFixed(3)} (${dB(idlePk).toFixed(1)} dBFS), idle rms ${idleRms.toFixed(3)} (${dB(idleRms).toFixed(1)} dBFS)`);
      expect(mx).toBeGreaterThan(0.25);
      expect(mx).toBeLessThan(0.5);
      expect(idleRms).toBeGreaterThan(0.02);
      expect(idlePk).toBeLessThan(0.6 * mx);
    }
  });

  it('idle V8 is lumpy (cross-plane burble), V12 smoother; throttle opens the sound up', () => {
    const cv = (cls: number) => {
      const x = renderEngine({ rpm: 900, throttle: 0, cls }, 3);
      const env = rmsEnvelope(x.subarray(48000), 48000, 0.004);
      let m = 0;
      for (const v of env) m += v;
      m /= env.length;
      let s = 0;
      for (const v of env) s += (v - m) * (v - m);
      return Math.sqrt(s / env.length) / m;
    };
    const [v8, v12, tb] = [cv(0), cv(1), cv(2)];
    metric(`idle envelope variation (cv): V8 ${v8.toFixed(3)}, V12 ${v12.toFixed(3)}, turbine ${tb.toFixed(3)}`);
    expect(v8).toBeGreaterThan(0.3);
    expect(v8).toBeGreaterThan(v12 * 1.25);
    for (const cls of [0, 1, 2]) {
      const lo = rmsOf(renderEngine({ rpm: 6000, throttle: 0, speed: 0.6, cls }, 2), 24000);
      const hi = rmsOf(renderEngine({ rpm: 6000, throttle: 1, speed: 0.6, cls }, 2), 24000);
      expect(hi).toBeGreaterThan(lo * 1.4);
    }
  });

  it('load colours the engine: muffled with more low end in the water (1), rawer and brighter out of it (0)', () => {
    for (const cls of [0, 1, 2]) {
      const tilt = (load: number) => {
        const x = renderEngine({ rpm: 5000, throttle: 0.7, speed: 0.5, cls, load }, 2.5);
        return { hiLo: bandDb(x, 48000, 1.5, 16384, 2000, 6000) - bandDb(x, 48000, 1.5, 16384, 80, 400), low: bandDb(x, 48000, 1.5, 16384, 80, 250) };
      };
      const [wet, dry] = [tilt(1), tilt(0)];
      metric(`load colour cls${cls}: hi/lo ${wet.hiLo.toFixed(1)} dB (load 1) vs ${dry.hiLo.toFixed(1)} dB (load 0); 80-250 Hz ${wet.low.toFixed(1)} vs ${dry.low.toFixed(1)} dB`);
      expect(dry.hiLo - wet.hiLo).toBeGreaterThan(2.5);
      expect(wet.low - dry.low).toBeGreaterThan(2);
    }
  });

  it('throttle and speed open up the turbine thrust and the ramjet roar', () => {
    const lvl = (cls: number, over: Params) => rmsOf(renderEngine({ rpm: 3000, cls, ...over }, 2.5), 48000);
    const t = [0, 0.5, 1].map((throttle) => lvl(2, { throttle, speed: 0.5 }));
    expect(t[1]!).toBeGreaterThan(t[0]! * 1.1);
    expect(t[2]!).toBeGreaterThan(t[1]! * 1.1);
    const sp = [0, 1].map((speed) => lvl(2, { throttle: 0.5, speed }));
    expect(sp[1]!).toBeGreaterThan(sp[0]! * 1.05);
    const hf = (throttle: number) => bandDb(renderEngine({ rpm: 3000, throttle, speed: 0.5, cls: 2 }, 2.5), 48000, 1.5, 16384, 4000, 10000);
    expect(hf(1)).toBeGreaterThan(hf(0) + 2); // the thrust noise gets brighter (and louder) with throttle
    const r = [0, 0.5, 1].map((throttle) => lvl(1, { throttle, speed: 0.5 }));
    expect(r[1]!).toBeGreaterThan(r[0]! * 1.5);
    expect(r[2]!).toBeGreaterThan(r[1]! * 1.3);
  });

  it('throttle-lift crackle: V8 pops when the throttle is released at high rpm', () => {
    const lift = renderEngine({ rpm: 6000, throttle: 1, speed: 0.7, cls: 0 }, 3, { onQ: (_q, t, p) => { p.throttle = t >= 1 ? 0 : 1; } });
    const steady = renderEngine({ rpm: 6000, throttle: 0, speed: 0.7, cls: 0 }, 3);
    const a = peakOf(lift, Math.round(1.15 * 48000), Math.round(1.6 * 48000));
    const b = peakOf(steady, Math.round(1.15 * 48000), Math.round(1.6 * 48000));
    metric(`crackle: peak after lift ${a.toFixed(3)} vs steady closed throttle ${b.toFixed(3)}`);
    expect(a).toBeGreaterThan(b * 1.8);
    // and it stops: the tail is the same as the steady state
    expect(peakOf(lift, Math.round(2.2 * 48000), Math.round(2.9 * 48000))).toBeLessThan(b * 1.3);
  });

  it('class switching mid-flight does not click (largest sample step stays within the normal range)', () => {
    for (const [a, b] of [[0, 1], [1, 2], [2, 0], [0, 2], [2, 1], [1, 0]] as const) {
      const x = renderEngine({ rpm: 5000, throttle: 0.7, speed: 0.6, cls: a }, 3, { seed: 3, onQ: (_q, t, p) => { p.cls = t >= 1.5 ? b : a; } });
      const step = (s0: number, s1: number) => { let m = 0; for (let i = s0 + 1; i < s1; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!)); return m; };
      const normal = Math.max(step(48000, 70000), step(80000, 140000));
      const during = step(71800, 76000);
      metric(`class switch ${a}->${b}: max step during ${during.toFixed(3)} vs normal ${normal.toFixed(3)}`);
      expect(during).toBeLessThan(normal * 1.5 + 0.02);
    }
  });

  it('no harsh aliasing at 9500 rpm: bands up to 20 kHz match a 96 kHz render', () => {
    for (const cls of [0, 1]) {
      const a = renderEngine({ rpm: 9500, throttle: 1, speed: 1, cls, load: 0 }, 2.5, { sr: 48000 });
      const b = renderEngine({ rpm: 9500, throttle: 1, speed: 1, cls, load: 0 }, 2.5, { sr: 96000 });
      for (const [lo, hi] of [[4000, 8000], [8000, 12000], [12000, 16000], [16000, 20000]] as const) {
        const da = bandDb(a, 48000, 1.5, 32768, lo, hi), db_ = bandDb(b, 96000, 1.5, 65536, lo, hi);
        metric(`alias check cls${cls} ${lo / 1000}-${hi / 1000} kHz: 48k ${da.toFixed(1)} dB vs 96k ${db_.toFixed(1)} dB`);
        expect(da - db_).toBeLessThan(4); // aliasing would add energy at 48 kHz that the 96 kHz render does not have
      }
    }
  });
});

// ═══════════════════════════════ 7. safety ═══════════════════════════════

describe('7. finite and bounded under fuzzing', () => {
  const wild = (r: () => number) => {
    const u = r();
    return u < 0.05 ? NaN : u < 0.1 ? Infinity : u < 0.15 ? -Infinity : u < 0.25 ? -1e9 : u < 0.35 ? 1e9 : (r() * 2 - 0.3) * 20000;
  };
  function fuzzEngine(sr: number, secs: number, seed: number, fixedCls?: number): Float32Array {
    const r = lcg(seed);
    let seq = 0;
    return renderEngine({}, secs, {
      sr, seed,
      onQ: (q, _t, p) => {
        if (q % 7 !== 0) return;
        const mode = r();
        p.rpm = mode < 0.1 ? wild(r) : r() * 16000;
        p.throttle = mode < 0.1 ? wild(r) : r() * 1.4 - 0.2;
        p.speed = r() * 1.2 - 0.1; p.load = r() * 1.4 - 0.2;
        p.unload = r() < 0.4 ? 1 : r();
        p.boost = r() < 0.5 ? 1 : 0;
        p.cls = fixedCls ?? Math.floor(r() * 3.9) - 0.2;
        p.doppler = r() * 5;
        p.gain = r() < 0.15 ? 0 : r() * 2.5;
        if (r() < 0.2) seq += 1 + Math.floor(r() * 3);
        p.slamSeq = r() < 0.03 ? NaN : seq;
        p.slamEnergy = r() * 1.3;
      },
    });
  }

  it('sw-engine, 60 s of random + out-of-range params with rapid class switching, at 44.1 / 48 / 96 kHz', () => {
    for (const sr of [44100, 48000, 96000]) {
      const x = fuzzEngine(sr, 60, 12345 + sr);
      const s = signalStats(x);
      metric(`fuzz sw-engine sr=${sr}: peak ${s.peak.toFixed(3)} nonFinite ${s.nonFinite} rms ${s.rms.toFixed(3)}`);
      expect(s.nonFinite).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(0.95 + 1e-6);
      expect(s.peak).toBeLessThanOrEqual(1);
    }
  }, 180_000);

  it('sw-engine, each class pinned, 20 s of fuzz', () => {
    for (const cls of [0, 1, 2]) {
      const s = signalStats(fuzzEngine(48000, 20, 99 + cls, cls));
      expect(s.nonFinite).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(0.95 + 1e-6);
    }
  }, 120_000);

  it('sw-engine recovers (silent, then normal) if params are NaN / Infinity for a long stretch', () => {
    const x = renderEngine({ rpm: 5000, throttle: 0.7, speed: 0.6 }, 3, {
      onQ: (_q, t, p) => { if (t >= 1 && t < 1.5) { p.rpm = NaN; p.throttle = Infinity; p.doppler = NaN; p.gain = NaN; p.cls = NaN; } else { p.rpm = 5000; p.throttle = 0.7; p.doppler = 1; p.gain = 1; p.cls = 0; } },
    });
    const s = signalStats(x);
    expect(s.nonFinite).toBe(0);
    expect(rmsOf(x, Math.round(2.2 * 48000))).toBeGreaterThan(0.05);
  });

  it('sw-spray, 60 s of fuzz at 44.1 / 48 kHz stays finite and <= 0.8', () => {
    for (const sr of [44100, 48000]) {
      const r = lcg(777 + sr);
      const [l, rr] = renderSpray({}, 60, {
        sr, seed: 5,
        onQ: (q, _t, p) => {
          if (q % 5 !== 0) return;
          p.speed = r() * 1.6 - 0.3; p.steer = r() * 3 - 1.5; p.immersion = r() * 1.4 - 0.2; p.air = r() < 0.3 ? 1 : r();
          p.gain = r() < 0.1 ? 0 : r() * 3;
          if (r() < 0.05) p.speed = NaN;
          if (r() < 0.03) p.steer = Infinity;
        },
      });
      const a = signalStats(l), b = signalStats(rr);
      metric(`fuzz sw-spray sr=${sr}: peak ${Math.max(a.peak, b.peak).toFixed(3)} nonFinite ${a.nonFinite + b.nonFinite}`);
      expect(a.nonFinite + b.nonFinite).toBe(0);
      expect(Math.max(a.peak, b.peak)).toBeLessThanOrEqual(0.8 + 1e-6);
    }
    const [l, r2] = renderSpray({ speed: 1, steer: 1, gain: 2 }, 3);
    expect(Math.max(peakOf(l), peakOf(r2))).toBeLessThanOrEqual(0.8 + 1e-6);
  }, 120_000);
});

// ═══════════════════════════════ 8. determinism ═══════════════════════════════

describe('8. determinism', () => {
  const sameBits = (a: Float32Array, b: Float32Array) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return a.length === b.length; };
  const busy = (_q: number, t: number, p: Params) => { p.unload = t > 1 && t < 1.6 ? 1 : 0; p.boost = t > 2 ? 1 : 0; p.slamSeq = t > 1.2 ? 1 : 0; p.slamEnergy = 0.7; p.rpm = 3000 + 3000 * Math.sin(t); p.throttle = 0.5 + 0.5 * Math.sin(t * 3); };
  it('sw-engine: same seed -> identical output; different seed -> different', () => {
    for (const cls of [0, 1, 2]) {
      const a = renderEngine({ cls, rpm: 4000, throttle: 0.5, speed: 0.5 }, 4, { seed: 11, onQ: busy });
      const b = renderEngine({ cls, rpm: 4000, throttle: 0.5, speed: 0.5 }, 4, { seed: 11, onQ: busy });
      const c = renderEngine({ cls, rpm: 4000, throttle: 0.5, speed: 0.5 }, 4, { seed: 12, onQ: busy });
      expect(sameBits(a, b)).toBe(true);
      expect(sameBits(a, c)).toBe(false);
      let d = 0;
      for (let i = 0; i < a.length; i++) d += Math.abs(a[i]! - c[i]!);
      expect(d / a.length).toBeGreaterThan(1e-3);
    }
  });
  it('sw-spray: same seed -> identical output; different seed -> different', () => {
    const f = { speed: 0.7, steer: 0.3 };
    const a = renderSpray(f, 2, { seed: 4 }), b = renderSpray(f, 2, { seed: 4 }), c = renderSpray(f, 2, { seed: 5 });
    expect(sameBits(a[0], b[0]) && sameBits(a[1], b[1])).toBe(true);
    expect(sameBits(a[0], c[0])).toBe(false);
  });
  it('a missing / default seed is deterministic too', () => {
    G.sampleRate = 48000;
    const a = runProcessor(new EngineCtor(), 48000, 9600, { ...ENGINE_DEFAULTS, rpm: 4000, throttle: 0.5 })[0]!;
    const b = runProcessor(new EngineCtor({}), 48000, 9600, { ...ENGINE_DEFAULTS, rpm: 4000, throttle: 0.5 })[0]!;
    expect(sameBits(a, b)).toBe(true);
  });
});

// ═══════════════════════════════ 9. spray ═══════════════════════════════

describe('9. sw-spray', () => {
  const corr = (a: Float32Array, b: Float32Array, s0: number) => {
    let ab = 0, aa = 0, bb = 0;
    for (let i = s0; i < a.length; i++) { ab += a[i]! * b[i]!; aa += a[i]! * a[i]!; bb += b[i]! * b[i]!; }
    return ab / Math.sqrt(aa * bb + 1e-30);
  };

  it('panning follows steer (L/R energy ratio) and the carving side gets a bit louder', () => {
    const ratio = (steer: number) => { const [l, r] = renderSpray({ speed: 0.8, steer }, 3); return dB(rmsOf(r, 72000) / rmsOf(l, 72000)); };
    const [m1, m05, z, p05, p1] = [ratio(-1), ratio(-0.5), ratio(0), ratio(0.5), ratio(1)];
    metric(`spray R/L energy ratio dB at steer -1/-0.5/0/0.5/1: ${[m1, m05, z, p05, p1].map((v) => v.toFixed(1)).join(' / ')}`);
    expect(Math.abs(z)).toBeLessThan(1);
    expect(p1).toBeGreaterThan(8);
    expect(m1).toBeLessThan(-8);
    expect(p05).toBeGreaterThan(2);
    expect(p05).toBeLessThan(p1);
    expect(m05).toBeLessThan(-2);
    expect(m05).toBeGreaterThan(m1);
    const [l, r] = renderSpray({ speed: 0.8, steer: 1 }, 3), [l0, r0] = renderSpray({ speed: 0.8, steer: 0 }, 3);
    expect(rmsOf(r, 72000)).toBeGreaterThan(rmsOf(r0, 72000)); // louder on the carving side than at neutral
    expect(rmsOf(l, 72000)).toBeLessThan(rmsOf(l0, 72000));
  });

  it('churn (350 Hz) ~ speed, hiss (2.4 kHz) ~ speed^1.8, hiss rises with hard steer', () => {
    const churn = (s: number) => { const [l] = renderSpray({ speed: s }, 3); return bandDb(l, 48000, 1.5, 16384, 250, 500); };
    const hiss = (s: number, steer = 0) => { const [l, r] = renderSpray({ speed: s, steer }, 3); return 10 * Math.log10(bandRms(l, 48000, 72000, 16384, 2000, 3000) ** 2 + bandRms(r, 48000, 72000, 16384, 2000, 3000) ** 2); };
    const c = [0.25, 0.5, 1].map(churn), h = [0.25, 0.5, 1].map((s) => hiss(s));
    metric(`spray churn dB @speed .25/.5/1: ${c.map((v) => v.toFixed(1)).join(' / ')}; hiss dB: ${h.map((v) => v.toFixed(1)).join(' / ')}`);
    expect(c[1]! - c[0]!).toBeGreaterThan(3.5);
    expect(c[2]! - c[1]!).toBeGreaterThan(3.5);
    expect(c[2]! - c[1]!).toBeLessThan(8);
    expect(h[1]! - h[0]!).toBeGreaterThan(8);
    expect(h[2]! - h[1]!).toBeGreaterThan(8);
    // hiss grows faster than churn
    expect(h[2]! - h[0]!).toBeGreaterThan((c[2]! - c[0]!) + 6);
    // hard carving brightens it
    const h0 = hiss(0.7, 0), h1 = hiss(0.7, 1);
    metric(`spray hiss total power: steer 0 ${h0.toFixed(1)} dB, steer 1 ${h1.toFixed(1)} dB`);
    expect(h1 - h0).toBeGreaterThan(2);
    // the bands sit where they should: energy at 350 Hz and 2.4 kHz exceeds the gap between them and the top
    const [l] = renderSpray({ speed: 0.8 }, 3);
    expect(bandDb(l, 48000, 1.5, 16384, 250, 500)).toBeGreaterThan(bandDb(l, 48000, 1.5, 16384, 900, 1400));
    expect(bandDb(l, 48000, 1.5, 16384, 2000, 3000)).toBeGreaterThan(bandDb(l, 48000, 1.5, 16384, 900, 1400) - 3);
    expect(bandDb(l, 48000, 1.5, 16384, 2000, 3000)).toBeGreaterThan(bandDb(l, 48000, 1.5, 16384, 9000, 12000) + 6);
  });

  it('silent at speed 0 when airborne; only a very faint lap of water at speed 0 in the water', () => {
    const [l, r] = renderSpray({ speed: 0, air: 1 }, 2);
    expect(signalStats(l, 9600).peak + signalStats(r, 9600).peak).toBeLessThan(1e-4);
    const [wl, wr] = renderSpray({ speed: 0, air: 0 }, 3);
    const lap = Math.max(rmsOf(wl, 48000), rmsOf(wr, 48000));
    metric(`spray: lap of water at speed 0 rms ${lap.toFixed(4)} (${dB(lap).toFixed(1)} dBFS)`);
    expect(lap).toBeGreaterThan(1e-4);
    expect(lap).toBeLessThan(0.02);
    // and a full-speed bed is far louder
    const [fl] = renderSpray({ speed: 1 }, 2);
    expect(rmsOf(fl, 48000)).toBeGreaterThan(lap * 8);
  });

  it('air=1 kills the water layers (replaced by a faint rush), immersion 0 silences the bed', () => {
    const wet = renderSpray({ speed: 0.8 }, 3)[0], air = renderSpray({ speed: 0.8, air: 1 }, 3)[0];
    const dChurn = bandDb(wet, 48000, 1.5, 16384, 250, 500) - bandDb(air, 48000, 1.5, 16384, 250, 500);
    metric(`spray: air=1 churn drop ${dChurn.toFixed(1)} dB; rms wet ${rmsOf(wet, 72000).toFixed(3)} air ${rmsOf(air, 72000).toFixed(3)}`);
    expect(dChurn).toBeGreaterThan(20);
    expect(rmsOf(air, 72000)).toBeLessThan(0.4 * rmsOf(wet, 72000));
    expect(rmsOf(air, 72000)).toBeGreaterThan(0.002); // but not dead: faint rushing air
    const dry = renderSpray({ speed: 0.8, immersion: 0 }, 3)[0];
    expect(rmsOf(dry, 72000)).toBeLessThan(0.1 * rmsOf(wet, 72000));
    // landing: spray comes back quickly
    const [lb] = renderSpray({ speed: 0.8, air: 1 }, 4, { onQ: (_q, t, p) => { p.air = t < 2 ? 1 : 0; } });
    expect(rmsOf(lb, Math.round(3 * 48000))).toBeGreaterThan(2 * rmsOf(lb, Math.round(1 * 48000), Math.round(2 * 48000)));
  });

  it('L and R are decorrelated (stereo-widened) at every speed', () => {
    for (const speed of [0.2, 0.6, 1]) {
      const [l, r] = renderSpray({ speed }, 3);
      const c = corr(l, r, 48000);
      expect(Math.abs(c)).toBeLessThan(0.1);
    }
  });

  it('handles 1-channel outputs, 44.1 / 96 kHz and mono duplicates beyond 2 channels', () => {
    for (const sr of [44100, 96000]) {
      const [l, r] = renderSpray({ speed: 0.8, steer: 1 }, 2, { sr });
      expect(dB(rmsOf(r, sr) / rmsOf(l, sr))).toBeGreaterThan(8);
    }
    const proc = makeSpray();
    const one = runProcessor(proc, 48000, 4800, { ...SPRAY_DEFAULTS, speed: 0.8 }, { outputChannels: 1 });
    expect(rmsOf(one[0]!, 2400)).toBeGreaterThan(0.01);
  });
});

// ═══════════════════════════════ silent-voice fast path ═══════════════════════════════

/** allocation-free driver for the timing / heap checks */
interface Driver { step(q: number): void; params: Float64Array; out: Float32Array[] }
function makeDriver(proc: { process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean }, names: string[], init: number[], nch: number): Driver {
  const params = new Float64Array(init);
  const pa: Record<string, Float32Array> = {};
  const arrs = names.map((n) => (pa[n] = new Float32Array(1)));
  const out = Array.from({ length: nch }, () => new Float32Array(128));
  const inputs: Float32Array[][] = [[]], outputs = [out];
  return {
    params, out,
    step() {
      for (let i = 0; i < arrs.length; i++) arrs[i]![0] = params[i]!;
      proc.process(inputs, outputs, pa);
    },
  };
}
const ENGINE_NAMES = ENGINE_PARAMS.map((p) => p.name);
const SPRAY_NAMES = SPRAY_PARAMS.map((p) => p.name);
const eIdx = (n: string) => ENGINE_NAMES.indexOf(n);

describe('silent voices (gain 0) are skipped and restart cleanly', () => {
  it('sw-engine: exact zeros once the smoothed gain has fallen away, even while other params and counters change', () => {
    const x = renderEngine({ rpm: 6000, throttle: 0.8, speed: 0.6, cls: 0 }, 4, {
      onQ: (q, t, p) => {
        p.gain = t >= 1 && t < 2.5 ? 0 : 1;
        if (t >= 1 && t < 2.5) { p.slamSeq = 1 + Math.floor(t * 3); p.boost = q % 400 < 200 ? 1 : 0; p.rpm = 3000 + 6000 * Math.sin(t * 5) ** 2; p.cls = Math.floor(t * 7) % 3; p.unload = q % 300 < 100 ? 1 : 0; }
      },
    });
    expect(rmsOf(x, 0, 48000)).toBeGreaterThan(0.05);
    const tail = x.subarray(Math.round(1.3 * 48000), Math.round(2.45 * 48000));
    expect(signalStats(tail).peak).toBe(0); // no output energy at all
    // the fade-out reaches silence smoothly: the last audible sample before the exact zeros is below -66 dBFS
    let lastNz = Math.round(2.45 * 48000);
    while (lastNz > 48000 && x[lastNz] === 0) lastNz--;
    metric(`silent fast path: last non-zero output sample ${Math.abs(x[lastNz]!).toExponential(2)} at ${(lastNz / 48000).toFixed(3)} s`);
    expect(Math.abs(x[lastNz]!)).toBeLessThan(5e-4);
  });

  it('a voice that starts with gain 0 outputs exact zeros from the very first sample', () => {
    const x = renderEngine({ rpm: 6000, throttle: 0.8, gain: 0 }, 1);
    expect(signalStats(x).peak).toBe(0);
    const [l, r] = renderSpray({ speed: 0.9, gain: 0 }, 1);
    expect(signalStats(l).peak + signalStats(r).peak).toBe(0);
  });

  it('sw-engine restart: 20 ms fade-in, no stale burst, right pitch immediately, same level as a continuous voice', () => {
    const f = (6000 / 60) * 4;
    const base = { rpm: 3000, throttle: 0.8, speed: 0.6, cls: 0 };
    // sleep with a different rpm, a slam counter change, a boost toggle and a class change; wake at 6000 rpm, boost still on
    const wake = renderEngine(base, 4, {
      onQ: (_q, t, p) => {
        p.gain = t >= 0.5 && t < 2 ? 0 : 1;
        if (t < 2) { p.slamSeq = t > 1 ? 3 : 0; p.boost = t > 0.8 ? 1 : 0; p.cls = t > 1.4 ? 1 : 0; p.rpm = t > 0.6 ? 9000 : 3000; }
        else { p.slamSeq = 3; p.boost = 0; p.cls = 0; p.rpm = 6000; p.unload = 0; }
      },
    });
    const cont = renderEngine({ ...base, rpm: 6000 }, 4);
    const w0 = Math.round(2 * 48000);
    const first = peakOf(wake, w0, w0 + 32);
    metric(`wake: peak of first 32 samples ${first.toExponential(2)}, first 20 ms ${peakOf(wake, w0, w0 + 960).toFixed(3)}, 100-300 ms ${peakOf(wake, w0 + 4800, w0 + 14400).toFixed(3)} (continuous ${peakOf(cont, 144000 + 4800, 144000 + 14400).toFixed(3)})`);
    expect(first).toBeLessThan(0.01);
    // fade-in envelope is monotone-ish: the 0-5 ms RMS << the 15-20 ms RMS
    expect(rmsOf(wake, w0, w0 + 240)).toBeLessThan(0.5 * rmsOf(wake, w0 + 720, w0 + 960));
    // no stale slam / punch: nothing above the continuous voice's peak after the fade
    expect(peakOf(wake, w0 + 960, w0 + 24000)).toBeLessThan(1.2 * peakOf(cont, 144000, 144000 + 24000));
    const sub = (x: Float32Array, t0: number) => bandDb(x, 48000, t0, 4096, 40, 90);
    const fresh = renderEngine({ ...base, rpm: 6000 }, 1); // a never-slept voice has the same start-up transient
    metric(`wake: 40-90 Hz band right after the fade-in ${sub(wake, 2.03).toFixed(1)} dB vs a fresh voice ${sub(fresh, 0.03).toFixed(1)} dB (a stale slam would be ~+40 dB)`);
    expect(sub(wake, 2.03) - sub(fresh, 0.03)).toBeLessThan(6);
    // pitch is already the new rpm's, not a glide from the old one
    const pk = peakFrequency(wake, 48000, w0 + 2400, 4096, 0.7 * f, 1.35 * f).freq;
    expect(Math.abs(pk - f) / f).toBeLessThan(0.04);
    // level matches a voice that never slept
    const r1 = rmsOf(wake, w0 + 9600, w0 + 48000), r2 = rmsOf(cont, w0 + 9600, w0 + 48000);
    expect(r1 / r2).toBeGreaterThan(0.75);
    expect(r1 / r2).toBeLessThan(1.3);
  });

  it('sw-spray restart: exact zeros while silent, 20 ms fade-in, level matches a continuous voice', () => {
    const [l, r] = renderSpray({ speed: 0.8, steer: 0.5 }, 4, { onQ: (_q, t, p) => { p.gain = t >= 1 && t < 2.5 ? 0 : 1; if (t < 2.5) { p.steer = -0.8; p.speed = 0.3; } else { p.steer = 0.5; p.speed = 0.8; } } });
    const [cl, cr] = renderSpray({ speed: 0.8, steer: 0.5 }, 4);
    expect(signalStats(l, Math.round(1.3 * 48000), Math.round(2.45 * 48000)).peak + signalStats(r, Math.round(1.3 * 48000), Math.round(2.45 * 48000)).peak).toBe(0);
    const w0 = Math.round(2.5 * 48000);
    expect(Math.max(peakOf(l, w0, w0 + 64), peakOf(r, w0, w0 + 64))).toBeLessThan(0.01);
    expect(rmsOf(l, w0, w0 + 240)).toBeLessThan(0.5 * rmsOf(l, w0 + 720, w0 + 960));
    const a = rmsOf(r, w0 + 9600, w0 + 48000), b = rmsOf(cr, w0 + 9600, w0 + 48000);
    expect(a / b).toBeGreaterThan(0.8);
    expect(a / b).toBeLessThan(1.25);
    expect(rmsOf(l, w0 + 9600) / rmsOf(cl, w0 + 9600)).toBeGreaterThan(0.8);
  });

  it('silent voices cost a small fraction (< 5%) of an active voice', () => {
    const time = (mk: () => Driver, gainIdx: number, gain: number, quanta: number) => {
      const d = mk();
      d.params[gainIdx] = gain;
      for (let q = 0; q < 6000; q++) d.step(q); // JIT warm-up
      let best = Infinity;
      for (let rep = 0; rep < 5; rep++) {
        const t0 = performance.now();
        for (let q = 0; q < quanta; q++) d.step(q);
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    const e0 = ENGINE_PARAMS.map((p) => p.def);
    e0[eIdx('rpm')] = 6000; e0[eIdx('throttle')] = 0.8; e0[eIdx('speed')] = 0.6;
    const mkE = () => makeDriver(makeEngine(), ENGINE_NAMES, e0, 1);
    const s0 = SPRAY_PARAMS.map((p) => p.def);
    s0[0] = 0.8; s0[1] = 0.3;
    const mkS = () => makeDriver(makeSpray(), SPRAY_NAMES, s0, 2);
    const eAct = time(mkE, eIdx('gain'), 1, 8000), eOff = time(mkE, eIdx('gain'), 0, 8000);
    const sAct = time(mkS, 4, 1, 8000), sOff = time(mkS, 4, 0, 8000);
    metric(`silent-voice cost: engine ${(100 * eOff / eAct).toFixed(2)}% of active (${eOff.toFixed(2)} ms vs ${eAct.toFixed(1)} ms per 8000 quanta); spray ${(100 * sOff / sAct).toFixed(2)}%`);
    expect(eOff).toBeLessThan(0.05 * eAct);
    expect(sOff).toBeLessThan(0.05 * sAct);
  });
});

// ═══════════════════════════════ 10. allocation / 11. CPU ═══════════════════════════════

describe('10. no allocation in process()', () => {
  /** bytes of heap growth per quantum: median of per-batch heapUsed deltas (scavenges only make a few deltas negative) */
  function bytesPerQuantum(d: Driver, update: ((q: number, p: Float64Array) => void) | null, quanta: number): { perQuantum: number; range: number } {
    const mem = (globalThis as unknown as { process?: { memoryUsage?: () => { heapUsed: number } } }).process?.memoryUsage;
    if (!mem) return { perQuantum: 0, range: 0 };
    for (let q = 0; q < 8000; q++) { update?.(q, d.params); d.step(q); }
    const batch = 100, deltas: number[] = [];
    let min = Infinity, max = 0, prev = mem().heapUsed;
    for (let q = 0; q < quanta; q++) {
      update?.(q, d.params);
      d.step(q);
      if ((q + 1) % batch === 0) { const h = mem().heapUsed; deltas.push(h - prev); prev = h; min = Math.min(min, h); max = Math.max(max, h); }
    }
    deltas.sort((a, b) => a - b);
    return { perQuantum: deltas[deltas.length >> 1]! / batch, range: max - min };
  }
  const sweep = (q: number, p: Float64Array) => {
    const t = (q * 128) / 48000;
    p[eIdx('rpm')] = 900 + 8000 * (0.5 + 0.5 * Math.sin(t * 0.7));
    p[eIdx('throttle')] = 0.5 + 0.5 * Math.sin(t * 1.3);
    p[eIdx('unload')] = Math.floor(t / 1.5) % 4 === 3 ? 1 : 0;
    p[eIdx('boost')] = Math.floor(t / 2) % 3 === 2 ? 1 : 0;
    p[eIdx('slamSeq')] = Math.floor(t / 2.3);
    p[eIdx('slamEnergy')] = 0.8;
    p[eIdx('cls')] = Math.floor(t / 3) % 3;
    p[eIdx('doppler')] = 1 + 0.3 * Math.sin(t);
  };

  it('heap does not grow while rendering 30 s (engine with every layer firing, and spray)', () => {
    const quanta = Math.round((30 * 48000) / 128);
    const e0 = ENGINE_PARAMS.map((p) => p.def);
    e0[eIdx('speed')] = 0.5;
    const eng = bytesPerQuantum(makeDriver(makeEngine(), ENGINE_NAMES, e0, 1), sweep, quanta);
    const s0 = SPRAY_PARAMS.map((p) => p.def);
    const spr = bytesPerQuantum(makeDriver(makeSpray(), SPRAY_NAMES, s0, 2), (q, p) => { const t = (q * 128) / 48000; p[0] = 0.5 + 0.5 * Math.sin(t); p[1] = Math.sin(t * 0.5); p[3] = Math.floor(t / 3) % 2; }, quanta);

    // negative control: a processor that really allocates (1 KB retained per quantum) must be caught by the same instrument
    const sink: number[][] = [];
    let seed = 0;
    const alloc = { process() { const a: number[] = []; for (let i = 0; i < 120; i++) a.push(seed++ * 0.5); sink[seed & 63] = a; return true; } };
    const ctl = bytesPerQuantum(makeDriver(alloc, ['a'], [0], 1), null, quanta);
    const idle = bytesPerQuantum(makeDriver({ process() { return true; } }, ['a'], [0], 1), null, quanta);
    metric(`heap growth per quantum: engine ${eng.perQuantum.toFixed(1)} B (heap range ${(eng.range / 1024).toFixed(0)} KB over 30 s), spray ${spr.perQuantum.toFixed(1)} B (${(spr.range / 1024).toFixed(0)} KB); empty processor ${idle.perQuantum.toFixed(1)} B, 1 KB/quantum control ${ctl.perQuantum.toFixed(0)} B`);
    expect(ctl.perQuantum).toBeGreaterThan(500); // the instrument works
    expect(eng.perQuantum).toBeLessThan(100);
    expect(spr.perQuantum).toBeLessThan(100);
    expect(eng.range).toBeLessThan(1.5 * 1024 * 1024);
    expect(spr.range).toBeLessThan(1.5 * 1024 * 1024);
  });
});

describe('11. CPU cost', () => {
  const msPerSecond = (mk: () => Driver, update: ((q: number, p: Float64Array) => void) | null, sr: number) => {
    const d = mk();
    const q1s = sr / 128;
    for (let q = 0; q < 3 * q1s; q++) { update?.(q, d.params); d.step(q); }
    let best = Infinity;
    for (let rep = 0; rep < 3; rep++) {
      const secs = 10, n = Math.round(secs * q1s);
      const t0 = performance.now();
      for (let q = 0; q < n; q++) { update?.(q, d.params); d.step(q); }
      best = Math.min(best, (performance.now() - t0) / secs);
    }
    return best;
  };
  it('each sw-engine voice stays far below 3% of a core (30 ms per second of audio) at 44.1 / 48 / 96 kHz', () => {
    for (const sr of [44100, 48000, 96000]) {
      const row: string[] = [];
      for (const cls of [0, 1, 2]) {
        const init = ENGINE_PARAMS.map((p) => p.def);
        init[eIdx('rpm')] = 6000; init[eIdx('throttle')] = 0.8; init[eIdx('speed')] = 0.6; init[eIdx('cls')] = cls;
        const ms = msPerSecond(() => makeDriver(makeEngine(sr), ENGINE_NAMES, init, 1), null, sr);
        row.push(`cls${cls} ${ms.toFixed(2)} ms/s (${(ms / 10).toFixed(2)}% of a core)`);
        expect(ms).toBeLessThan(30);
      }
      metric(`CPU @${sr}: ${row.join(', ')}`);
    }
  });
  it('worst case (every layer firing, class sweeping) and sw-spray are also cheap', () => {
    const init = ENGINE_PARAMS.map((p) => p.def);
    init[eIdx('speed')] = 0.5;
    const worst = msPerSecond(() => makeDriver(makeEngine(48000), ENGINE_NAMES, init, 1), (q, p) => {
      const t = (q * 128) / 48000;
      p[eIdx('rpm')] = 6000; p[eIdx('throttle')] = 0.9; p[eIdx('unload')] = 1; p[eIdx('boost')] = Math.floor(t * 2) % 2; p[eIdx('slamSeq')] = Math.floor(t * 3); p[eIdx('slamEnergy')] = 1;
      p[eIdx('cls')] = Math.floor(t) % 3;
    }, 48000);
    const s0 = SPRAY_PARAMS.map((p) => p.def);
    s0[0] = 0.9; s0[1] = 0.4;
    const spray = msPerSecond(() => makeDriver(makeSpray(48000), SPRAY_NAMES, s0, 2), null, 48000);
    metric(`CPU @48000: engine worst case ${worst.toFixed(2)} ms/s (${(worst / 10).toFixed(2)}% of a core), spray ${spray.toFixed(2)} ms/s`);
    expect(worst).toBeLessThan(45); // every layer at once, with the class sweeping: still ~1.6% of a core
    expect(spray).toBeLessThan(30);
  });
});

// ═══════════════════════════════ robustness of the process() contract ═══════════════════════════════

describe('process() contract', () => {
  it('writes the mono voice to every output channel, tolerates 0 channels, and reads 128-long param arrays', () => {
    const proc = makeEngine();
    const params: Record<string, Float32Array> = {};
    for (const p of ENGINE_PARAMS) params[p.name] = new Float32Array(128).fill(p.def);
    params.rpm!.fill(5000); params.throttle!.fill(0.7);
    const outs = [new Float32Array(128), new Float32Array(128)];
    for (let q = 0; q < 200; q++) proc.process([[]], [outs], params);
    expect(signalStats(outs[0]!).peak).toBeGreaterThan(0.05);
    for (let i = 0; i < 128; i++) expect(outs[1]![i]).toBe(outs[0]![i]);
    expect(() => proc.process([[]], [[]], params)).not.toThrow();
    expect(() => proc.process([[]], [], params)).not.toThrow();
    // missing params fall back to their defaults instead of throwing
    expect(() => proc.process([[]], [outs], {})).not.toThrow();
    const sp = makeSpray();
    const o2 = [new Float32Array(128), new Float32Array(128)];
    expect(() => sp.process([[]], [o2], {})).not.toThrow();
    expect(() => sp.process([[]], [[]], {})).not.toThrow();
  });
});
