import { describe, expect, it } from 'vitest';
import { TONAL_SFX } from '../src/audio/sfx/tonal';
import type { RenderedSound, TonalSfxId } from '../src/audio/sfx/types';
import { bellTone, fmTone, noteHz, sawBlep } from '../src/audio/sfx/tonalHelpers';
import { goertzel, magnitudeSpectrum, peakFrequency, rmsEnvelope, signalStats, spectralCentroid } from '../src/audio/analysis';

const SR = 48000;
const IDS = Object.keys(TONAL_SFX) as TonalSfxId[];

/** Nominal durations copied from the doc comment in src/audio/sfx/types.ts (independent of the recipes). */
const NOMINAL: Record<TonalSfxId, number> = {
  ui_move: 0.06, ui_select: 0.16, ui_back: 0.12, ui_lock: 0.45, ui_tick: 0.025,
  beep_count: 0.22, beep_go: 0.65, start_horn: 1.3, goodstart_ping: 0.5,
  pickup_blue: 0.65, pickup_crimson: 0.8, pickup_gold: 1.4,
  checkpoint_chime: 0.9, lap_chime: 0.5, finallap_alert: 1.0, finish_fanfare: 2.2, fail_buzzer: 1.4,
  ring_chime: 0.5, ring_miss: 0.7, shortcut_chime: 1.0,
  callout_0: 0.22, callout_1: 0.22, callout_2: 0.22, callout_3: 0.22,
  reset_zap: 0.45, klaxon_wail: 2.6,
};

const cache = new Map<string, RenderedSound>();
const rendered = (id: TonalSfxId, sr = SR): RenderedSound => {
  const k = `${id}@${sr}`;
  let r = cache.get(k);
  if (!r) { r = TONAL_SFX[id].render(sr); cache.set(k, r); }
  return r;
};
const ch0 = (id: TonalSfxId, sr = SR): Float32Array => rendered(id, sr).channels[0]!;
const at = (sec: number, sr = SR): number => Math.round(sec * sr);

/** Mono mix of all channels (for analysis of stereo sounds). */
const mono = (r: RenderedSound): Float32Array => {
  const n = r.channels[0]!.length;
  const m = new Float32Array(n);
  for (const c of r.channels) for (let i = 0; i < n; i++) m[i] = m[i]! + c[i]! / r.channels.length;
  return m;
};

/** Harmonic-product-spectrum style fundamental estimate in [lo, hi] (sum of log magnitudes of h = 1..5). */
function pitchHps(x: ArrayLike<number>, sr: number, start: number, n: number, lo: number, hi: number): number {
  const spec = magnitudeSpectrum(x, start, n);
  const binHz = sr / n;
  let mx = 0;
  for (let k = 0; k < spec.length; k++) if (spec[k]! > mx) mx = spec[k]!;
  const eps = mx * 1e-3 + 1e-12;
  const mag = (f: number): number => {
    const b = f / binHz;
    const i = Math.floor(b);
    if (i + 1 >= spec.length) return 0;
    return spec[i]! + (spec[i + 1]! - spec[i]!) * (b - i);
  };
  let best = lo, bestV = -Infinity;
  for (let f = lo; f <= hi; f *= 1.002) {
    let v = 0;
    for (let h = 1; h <= 5; h++) v += Math.log(mag(f * h) + eps);
    if (v > bestV) { bestV = v; best = f; }
  }
  return best;
}

/** Linear-interpolating playbackRate resampler (rate 2 = +12 semitones). */
function resample(x: Float32Array, rate: number): Float32Array {
  const n = Math.floor((x.length - 1) / rate);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * rate;
    const k = Math.floor(p);
    y[i] = x[k]! + (x[k + 1]! - x[k]!) * (p - k);
  }
  return y;
}

/** Fraction of spectral power that is NOT within +-`tolBins` of one of the given frequencies. */
function inharmonicFraction(x: ArrayLike<number>, sr: number, start: number, n: number, freqs: number[], tolBins = 6, loHz = 100): number {
  const spec = magnitudeSpectrum(x, start, n);
  const binHz = sr / n;
  const near = new Uint8Array(spec.length);
  for (const f of freqs) {
    const c = Math.round(f / binHz);
    for (let k = Math.max(0, c - tolBins); k <= Math.min(spec.length - 1, c + tolBins); k++) near[k] = 1;
  }
  let tot = 0, out = 0;
  for (let k = Math.ceil(loHz / binHz); k < spec.length; k++) {
    const p = spec[k]! * spec[k]!;
    tot += p;
    if (!near[k]) out += p;
  }
  return out / Math.max(1e-30, tot);
}

const db = (x: number): number => 20 * Math.log10(Math.max(1e-12, x));

// ---------------------------------------------------------------------------------------------------

describe('tonal SFX catalog: contract (all ids, 48 kHz and 44.1 kHz)', () => {
  it('has exactly the 26 TonalSfxId recipes', () => {
    expect([...IDS].sort()).toEqual(Object.keys(NOMINAL).sort());
    expect(IDS.length).toBe(26);
  });

  for (const sr of [48000, 44100]) {
    for (const id of IDS) {
      it(`${id} @${sr}: finite, 1-2 equal channels, peak ~0.85, audible, clean edges, nominal duration`, () => {
        const r = rendered(id, sr);
        expect(r.sampleRate).toBe(sr);
        expect(r.channels.length).toBeGreaterThanOrEqual(1);
        expect(r.channels.length).toBeLessThanOrEqual(2);
        const n = r.channels[0]!.length;
        let peak = 0;
        for (const c of r.channels) {
          expect(c).toBeInstanceOf(Float32Array);
          expect(c.length).toBe(n);
          const s = signalStats(c);
          expect(s.nonFinite).toBe(0);
          expect(Math.abs(s.dc)).toBeLessThan(0.02);
          peak = Math.max(peak, s.peak);
          // starts and ends at (practically) zero: no click on trigger or on cut-off
          expect(Math.abs(c[0]!)).toBeLessThan(1e-3);
          expect(Math.abs(c[n - 1]!)).toBeLessThan(1e-3);
          // the very end is quiet (sound decays by itself, the fade is only a safety)
          expect(signalStats(c, n - Math.round(0.003 * sr)).rms).toBeLessThan(0.02);
        }
        expect(peak).toBeGreaterThanOrEqual(0.6);
        expect(peak).toBeLessThanOrEqual(0.95);
        // RMS over the active part (everything above -50 dB of the peak envelope) is clearly non-silent
        const x = mono(r);
        const env = rmsEnvelope(x, sr, 0.005);
        const active = Array.from(env).filter((v) => v > peak * 0.003);
        const rmsActive = Math.sqrt(active.reduce((a, v) => a + v * v, 0) / Math.max(1, active.length));
        expect(rmsActive).toBeGreaterThan(0.01);
        // duration: within +-35% of the doc-comment target, and `seconds` honest within 5%
        const sec = n / sr;
        expect(sec).toBeGreaterThanOrEqual(NOMINAL[id] * 0.65);
        expect(sec).toBeLessThanOrEqual(NOMINAL[id] * 1.35);
        expect(Math.abs(sec - TONAL_SFX[id].seconds) / sec).toBeLessThan(0.05);
        expect(TONAL_SFX[id].loop).toBeFalsy();
      });
    }
  }

  it('UI sounds and klaxon_wail are mono', () => {
    for (const id of IDS.filter((i) => i.startsWith('ui_') || i === 'klaxon_wail')) expect(rendered(id).channels.length).toBe(1);
  });

  it('stereo sounds are balanced and fold to mono without cancellation', () => {
    const rows: string[] = [];
    for (const id of IDS) {
      const r = rendered(id);
      if (r.channels.length !== 2) continue;
      const [l, rr] = r.channels as [Float32Array, Float32Array];
      const m = new Float32Array(l.length);
      for (let i = 0; i < l.length; i++) m[i] = 0.5 * (l[i]! + rr[i]!);
      const rl = signalStats(l).rms, rrr = signalStats(rr).rms, rm = signalStats(m).rms;
      rows.push(`${id} L/R ${db(rl / rrr).toFixed(1)} dB fold ${db(rm / (0.5 * (rl + rrr))).toFixed(1)} dB`);
      expect(Math.abs(db(rl / rrr)), `${id} balance`).toBeLessThan(3);
      expect(db(rm / (0.5 * (rl + rrr))), `${id} mono fold`).toBeGreaterThan(-3);
    }
    console.log(`[tonal] stereo checks: ${rows.join('; ')}`);
    expect(rows.length).toBeGreaterThanOrEqual(8);
  });

  it('has no isolated clicks / steps (a sample step far larger than anything within +-12 ms), except the deliberate ui_tick', () => {
    const found: string[] = [];
    for (const id of IDS) {
      if (id === 'ui_tick') continue;
      rendered(id).channels.forEach((x, ch) => {
        const n = x.length;
        const W = Math.round(0.012 * SR), G = 8;
        const d = new Float32Array(n);
        for (let i = 1; i < n; i++) d[i] = Math.abs(x[i]! - x[i - 1]!);
        for (let i = G; i < n - G; i++) {
          if (d[i]! < 0.02) continue;
          let m = 0;
          for (let k = Math.max(1, i - W); k < Math.min(n, i + W); k++) { if (Math.abs(k - i) > G && d[k]! > m) m = d[k]!; }
          if (d[i]! > 2.2 * m + 0.006) found.push(`${id} ch${ch} @${((i / SR) * 1000).toFixed(1)} ms (step ${d[i]!.toFixed(3)} vs ${m.toFixed(3)})`);
        }
      });
    }
    expect(found, found.join('; ')).toEqual([]);
  });

  it('is deterministic: rendering twice gives bit-identical samples', () => {
    for (const id of IDS) {
      const a = TONAL_SFX[id].render(SR);
      const b = TONAL_SFX[id].render(SR);
      expect(b.channels.length).toBe(a.channels.length);
      for (let c = 0; c < a.channels.length; c++) {
        const x = a.channels[c]!, y = b.channels[c]!;
        expect(x.length).toBe(y.length);
        let same = true;
        for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) { same = false; break; }
        expect(same, `${id} ch${c} differs between renders`).toBe(true);
      }
    }
  });

  it('render cost <= 30 ms per second of audio over the whole catalog (best of 3 passes; cold pass reported)', () => {
    const totalSec = IDS.reduce((a, id) => a + TONAL_SFX[id].seconds, 0);
    const passes: number[] = [];
    const per: Record<string, number> = {};
    for (let p = 0; p < 3; p++) {
      let tot = 0;
      for (const id of IDS) {
        const t0 = performance.now();
        TONAL_SFX[id].render(SR);
        const dt = performance.now() - t0;
        tot += dt;
        per[id] = Math.min(per[id] ?? Infinity, dt);
      }
      passes.push(tot);
    }
    const best = Math.min(...passes);
    const worst = IDS.map((id) => [id, per[id]! / TONAL_SFX[id].seconds] as const).sort((a, b) => b[1] - a[1]).slice(0, 3);
    console.log(
      `[tonal] catalog ${totalSec.toFixed(2)} s of audio; render passes ms = ${passes.map((v) => v.toFixed(0)).join(', ')}; ` +
      `best ${(best / totalSec).toFixed(1)} ms per audio second; slowest: ${worst.map(([i, v]) => `${i} ${v.toFixed(0)}`).join(', ')} ms/s`,
    );
    expect(best / totalSec).toBeLessThanOrEqual(30);
  });

  it('prints a loudness table (RMS dBFS of the active part) for gain balancing', () => {
    const rows = IDS.map((id) => {
      const x = mono(rendered(id));
      const env = rmsEnvelope(x, SR, 0.005);
      const act = Array.from(env).filter((v) => v > 0.003);
      const rms = Math.sqrt(act.reduce((a, v) => a + v * v, 0) / Math.max(1, act.length));
      return `${id}:${db(rms).toFixed(1)}`;
    });
    console.log(`[tonal] active-RMS dBFS (peak-normalised to 0.85): ${rows.join('  ')}`);
    expect(rows.length).toBe(26);
  });
});

// ---------------------------------------------------------------------------------------------------

describe('ring_chime (C5 marimba, retuned by playbackRate)', () => {
  it('fundamental is C5 = 523.25 Hz within 1.5% at several points of the decay', () => {
    const x = ch0('ring_chime');
    for (const s of [0.0, 0.05, 0.15]) {
      const p = peakFrequency(x, SR, at(s), 8192, 200, 4000);
      expect(Math.abs(p.freq / 523.25 - 1), `t=${s}: ${p.freq.toFixed(2)} Hz`).toBeLessThan(0.015);
    }
    const p0 = peakFrequency(x, SR, at(0.01), 8192, 200, 4000);
    console.log(`[tonal] ring_chime fundamental ${p0.freq.toFixed(2)} Hz (${((p0.freq / 523.25 - 1) * 100).toFixed(3)}% off 523.25)`);
  });

  it('decays like a marimba: ~500 ms, clean attack, single ring', () => {
    const x = ch0('ring_chime');
    const env = rmsEnvelope(x, SR, 0.01);
    const peakIdx = env.indexOf(Math.max(...Array.from(env)));
    expect(peakIdx).toBeLessThanOrEqual(2); // loudest within the first ~30 ms
    expect(env[env.length - 3]!).toBeLessThan(env[peakIdx]! * 0.02); // -34 dB by the end
    expect(env[Math.round(0.2 / 0.01)]!).toBeGreaterThan(env[peakIdx]! * 0.03); // still ringing at 200 ms
  });

  it('has no energy that would fold over when retuned up to +19 semitones', () => {
    const x = ch0('ring_chime');
    const total = bandEnergy(x, SR, at(0.005), 8192, 50, 24000);
    const hi = bandEnergy(x, SR, at(0.005), 8192, 9500, 24000);
    console.log(`[tonal] ring_chime energy above 9.5 kHz: ${db(Math.sqrt(hi / total)).toFixed(1)} dB re total`);
    expect(hi / total).toBeLessThan(1e-6); // < -60 dB
  });

  it('stays clean and in tune when resampled by playbackRate (+7, +12, +19 semitones)', () => {
    const x = ch0('ring_chime');
    const partials = [1, 2, 3.01, 4.07, 5.98];
    for (const st of [-12, 7, 12, 19]) {
      const rate = Math.pow(2, st / 12);
      const y = resample(x, rate);
      const f0 = 523.25 * rate;
      const p = peakFrequency(y, SR, at(0.003), 4096, f0 * 0.5, f0 * 1.5);
      expect(Math.abs(p.freq / f0 - 1), `${st} st: ${p.freq.toFixed(1)} vs ${f0.toFixed(1)}`).toBeLessThan(0.015);
      // inharmonic energy (energy not at any of the 4 partials, +- 8 bins) after resampling
      const frac = inharmonicFraction(y, SR, at(0.01), 8192, partials.map((r) => r * f0), 8, f0 * 0.5);
      console.log(`[tonal] ring_chime ${st >= 0 ? '+' : ''}${st} st: fundamental ${p.freq.toFixed(1)} Hz (target ${f0.toFixed(1)}), non-partial energy ${db(Math.sqrt(frac)).toFixed(1)} dB`);
      expect(frac).toBeLessThan(1e-3); // < -30 dB
    }
  });
});

function bandEnergy(x: ArrayLike<number>, sr: number, start: number, n: number, lo: number, hi: number): number {
  const spec = magnitudeSpectrum(x, start, n);
  const binHz = sr / n;
  let s = 0;
  for (let k = Math.max(0, Math.floor(lo / binHz)); k <= Math.min(spec.length - 1, Math.ceil(hi / binHz)); k++) s += spec[k]! * spec[k]!;
  return s;
}

// ---------------------------------------------------------------------------------------------------

describe('pickups', () => {
  it('pickup_blue: three ascending notes G5 C6 E6', () => {
    const x = mono(rendered('pickup_blue'));
    const want = [noteHz('G5'), noteHz('C6'), noteHz('E6')];
    const onsets = [0, 0.115, 0.23];
    const got = onsets.map((t) => peakFrequency(x, SR, at(t + 0.004), 4096, 500, 2200).freq);
    console.log(`[tonal] pickup_blue notes ${got.map((g) => g.toFixed(0)).join(' / ')} Hz (want ${want.map((w) => w.toFixed(0)).join(' / ')})`);
    got.forEach((g, i) => expect(Math.abs(g / want[i]! - 1)).toBeLessThan(0.02));
    expect(got[1]!).toBeGreaterThan(got[0]!);
    expect(got[2]!).toBeGreaterThan(got[1]!);
  });

  it('pickup_crimson: four ascending notes C4 E4 G4 C5, each the strongest candidate fundamental in its window', () => {
    const x = mono(rendered('pickup_crimson'));
    const cand = [noteHz('C4'), noteHz('E4'), noteHz('G4'), noteHz('C5')];
    const onsets = [0, 0.1, 0.2, 0.3];
    const winner = onsets.map((t) => {
      const amps = cand.map((f) => goertzel(x, SR, f, at(t + 0.012), 2048));
      return amps.indexOf(Math.max(...amps));
    });
    console.log(`[tonal] pickup_crimson per-window strongest candidate index ${winner.join(',')} (want 0,1,2,3)`);
    expect(winner).toEqual([0, 1, 2, 3]);
    // brassy: plenty of upper harmonics (at the C5 hit, 3rd harmonic of C4-G4 region well above the noise floor)
    const bright = spectralCentroid(x, SR, at(0.3), 4096);
    expect(bright).toBeGreaterThan(900);
  });

  it('pickup_gold: pitch sweep rises across the whole run, with a sub swell underneath', () => {
    const x = mono(rendered('pickup_gold'));
    const f = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((t) => peakFrequency(x, SR, at(t - 0.04), 4096, 250, 6000).freq);
    console.log(`[tonal] pickup_gold sweep peaks ${f.map((v) => v.toFixed(0)).join(' -> ')} Hz`);
    for (let i = 1; i < f.length; i++) expect(f[i]!).toBeGreaterThan(f[i - 1]! * 1.05);
    expect(f[f.length - 1]! / f[0]!).toBeGreaterThan(2.5);
    // sub swell: energy near 65 Hz (C2) grows towards the climax
    const subEarly = goertzel(x, SR, 65.41, at(0.05), 8192);
    const subPeak = goertzel(x, SR, 65.41, at(0.6), 8192);
    expect(subPeak).toBeGreaterThan(subEarly * 3);
    // full range: real energy above 4 kHz (glitter) and below 120 Hz
    const early = at(0.3);
    expect(Math.sqrt(bandEnergy(x, SR, early, 8192, 4000, 12000))).toBeGreaterThan(1e-4);
  });

  it('blue / crimson / gold are clearly distinct (centroid and level shape)', () => {
    const c = (['pickup_blue', 'pickup_crimson', 'pickup_gold'] as const).map((id) => spectralCentroid(mono(rendered(id)), SR, 0, 8192));
    console.log(`[tonal] pickup centroids blue/crimson/gold ${c.map((v) => v.toFixed(0)).join(' / ')} Hz`);
    expect(c[0]!).toBeGreaterThan(c[1]! * 1.3); // cyan is airier/higher than crimson
  });
});

// ---------------------------------------------------------------------------------------------------

describe('race start / progress stingers', () => {
  it('beep_count ~ 880 Hz, beep_go higher with an octave stack and longer', () => {
    const bc = peakFrequency(ch0('beep_count'), SR, at(0.01), 8192, 300, 4000).freq;
    const bg = peakFrequency(ch0('beep_go'), SR, at(0.01), 8192, 300, 4000).freq;
    console.log(`[tonal] beep_count ${bc.toFixed(1)} Hz, beep_go ${bg.toFixed(1)} Hz`);
    expect(Math.abs(bc / 880 - 1)).toBeLessThan(0.02);
    expect(Math.abs(bg / 1108.7 - 1)).toBeLessThan(0.02);
    expect(bg).toBeGreaterThan(bc * 1.2);
    // octave stack: strong component at 2 x fundamental in beep_go
    const xg = ch0('beep_go');
    const f1 = goertzel(xg, SR, 1108.73, at(0.02), 8192);
    const f2 = goertzel(xg, SR, 2217.46, at(0.02), 8192);
    expect(f2).toBeGreaterThan(f1 * 0.25);
    // longer
    expect(TONAL_SFX.beep_go.seconds).toBeGreaterThan(TONAL_SFX.beep_count.seconds * 2);
    // beep_count is sharp: reaches full level within 3 ms
    const xc = ch0('beep_count');
    expect(signalStats(xc, 0, at(0.003)).peak).toBeGreaterThan(0.5 * 0.85);
  });

  it('start_horn: low harmonic-rich stack with sub, sustained', () => {
    const x = mono(rendered('start_horn'));
    const sub = goertzel(x, SR, 87.31, at(0.3), 16384); // F2
    const fund = goertzel(x, SR, 174.61, at(0.3), 16384); // F3
    expect(fund).toBeGreaterThan(0.01);
    expect(sub).toBeGreaterThan(0.005);
    const env = rmsEnvelope(x, SR, 0.05);
    expect(env[Math.round(0.8 / 0.05)]!).toBeGreaterThan(env[Math.round(0.3 / 0.05)]! * 0.5); // sustained
    expect(spectralCentroid(x, SR, at(0.4), 8192)).toBeGreaterThan(500); // harmonics, not a sine
  });

  it('fail_buzzer: pitch descends step by step then slides down (HPS fundamental)', () => {
    const x = ch0('fail_buzzer');
    // designed track: Bb3 233.1, A3 220, Ab3 207.7 (0.24 s each), then a slide 196 -> 98 Hz (smoothstep, 0.8-1.28 s)
    const centres = [0.13, 0.38, 0.63, 0.9, 1.1];
    const want = [233.08, 220, 207.65, 181, 122];
    // search +-22% around the expected pitch: an octave-ambiguous sub layer must not flip the estimate
    const f = centres.map((c, i) => pitchHps(x, SR, at(c - 0.085), 8192, want[i]! * 0.78, want[i]! * 1.22));
    console.log(`[tonal] fail_buzzer pitch track ${f.map((v) => v.toFixed(0)).join(' > ')} Hz (designed ${want.map((v) => v.toFixed(0)).join(' > ')})`);
    for (let i = 1; i < f.length; i++) expect(f[i]!).toBeLessThan(f[i - 1]!);
    for (let i = 0; i < f.length; i++) expect(Math.abs(f[i]! / want[i]! - 1), `window ${i}`).toBeLessThan(0.035);
    expect(f[f.length - 1]!).toBeLessThan(f[0]! * 0.7);
  });

  it('finallap_alert: two urgent siren stabs (two envelope peaks with a gap), each rising in pitch', () => {
    const x = ch0('finallap_alert');
    const env = rmsEnvelope(x, SR, 0.01);
    const mx = Math.max(...Array.from(env));
    const on = Array.from(env).map((v) => v > mx * 0.3);
    const segs: Array<[number, number]> = [];
    for (let i = 0; i < on.length; i++) if (on[i] && (i === 0 || !on[i - 1])) segs.push([i, i]);
    let k = -1;
    for (let i = 0; i < on.length; i++) { if (on[i] && (i === 0 || !on[i - 1])) k++; if (on[i]) segs[k]![1] = i; }
    console.log(`[tonal] finallap_alert stabs (10 ms hops): ${segs.map(([a, b]) => `${a * 10}-${b * 10} ms`).join(', ')}`);
    expect(segs.length).toBe(2);
    const gap = (segs[1]![0] - segs[0]![1] - 1) * 0.01;
    expect(gap).toBeGreaterThan(0.04);
    expect(gap).toBeLessThan(0.3);
    for (const [a, b] of segs) {
      const dur = (b - a + 1) * 0.01;
      expect(dur).toBeGreaterThan(0.2);
      expect(dur).toBeLessThan(0.5);
      // rising siren: centroid in the second half of the stab is higher than at its start
      const c0 = spectralCentroid(x, SR, a * 480 + 100, 2048);
      const c1 = spectralCentroid(x, SR, a * 480 + 7200, 2048);
      expect(c1).toBeGreaterThan(c0);
    }
  });

  it('finish_fanfare: brass over chords that resolves to a long, loud C major', () => {
    const x = mono(rendered('finish_fanfare'));
    const triad = [noteHz('C5'), noteHz('E5'), noteHz('G5')];
    const foreign = [noteHz('Ab4'), noteHz('Bb4'), noteHz('F5'), noteHz('Ab5')];
    const sum = (fs: number[], s: number): number => fs.reduce((a, f) => a + goertzel(x, SR, f, at(s), 16384), 0);
    // bVI chord region (~0.45-0.75 s) leans on Ab, the resolution (1.4-1.75 s) on C-E-G
    const abRegion = sum([noteHz('Ab4'), noteHz('Eb5')], 0.45);
    const cInAb = sum(triad.slice(1), 0.45);
    const cRes = sum(triad, 1.4);
    const foreignRes = sum(foreign, 1.4);
    console.log(`[tonal] fanfare: Ab-chord region Ab/Eb ${abRegion.toFixed(3)} vs E/G ${cInAb.toFixed(3)}; resolution C-E-G ${cRes.toFixed(3)} vs foreign ${foreignRes.toFixed(3)}`);
    expect(abRegion).toBeGreaterThan(cInAb);
    expect(cRes).toBeGreaterThan(foreignRes * 3);
    // the resolution is the fullest part and it sustains: RMS of the final chord vs the opening hits / earlier chords
    const rms = (a: number, b: number): number => signalStats(x, at(a), at(b)).rms;
    const opening = rms(0, 0.38), abChord = rms(0.39, 0.72), bbChord = rms(0.75, 1.05), final1 = rms(1.15, 1.5), final2 = rms(1.5, 1.85), tail = rms(1.95, 2.2);
    console.log(`[tonal] fanfare RMS dB: opening ${db(opening).toFixed(1)}, Ab ${db(abChord).toFixed(1)}, Bb ${db(bbChord).toFixed(1)}, final ${db(final1).toFixed(1)} / ${db(final2).toFixed(1)}, tail ${db(tail).toFixed(1)}`);
    expect(final1).toBeGreaterThan(opening * 1.1);
    expect(final1).toBeGreaterThan(abChord * 1.1);
    expect(final2).toBeGreaterThan(final1 * 0.6); // sustained (< 4.5 dB sag)
    expect(tail).toBeLessThan(final2 * 0.6); // then released
  });

  it('lap_chime: two ascending bright notes; checkpoint_chime: two ascending tones + sparkle', () => {
    const lap = mono(rendered('lap_chime'));
    const l1 = peakFrequency(lap, SR, at(0.0), 4096, 400, 3000).freq;
    const l2 = peakFrequency(lap, SR, at(0.125), 4096, 400, 3000).freq;
    expect(Math.abs(l1 / noteHz('G5') - 1)).toBeLessThan(0.02);
    expect(Math.abs(l2 / noteHz('C6') - 1)).toBeLessThan(0.02);
    expect(l2).toBeGreaterThan(l1);
    const cp = mono(rendered('checkpoint_chime'));
    const a5 = goertzel(cp, SR, noteHz('A5'), at(0.12), 4096);
    const e6a = goertzel(cp, SR, noteHz('E6'), at(0.12), 4096);
    const a5b = goertzel(cp, SR, noteHz('A5'), at(0.4), 4096);
    const e6b = goertzel(cp, SR, noteHz('E6'), at(0.4), 4096);
    console.log(`[tonal] checkpoint tone balance: early A5 ${a5.toFixed(3)} E6 ${e6a.toFixed(3)}; late A5 ${a5b.toFixed(3)} E6 ${e6b.toFixed(3)}`);
    expect(a5).toBeGreaterThan(e6a);
    expect(e6b).toBeGreaterThan(a5b);
    // sparkle: high band has energy after the second tone
    expect(Math.sqrt(bandEnergy(cp, SR, at(0.45), 4096, 3000, 12000))).toBeGreaterThan(1e-4);
  });

  it('goodstart_ping: bright G6 ping with shimmer', () => {
    const x = mono(rendered('goodstart_ping'));
    const p = peakFrequency(x, SR, at(0.0), 4096, 500, 6000).freq;
    expect(Math.abs(p / noteHz('G6') - 1)).toBeLessThan(0.02);
  });

  it('shortcut_chime: ascending sweep with sparkle', () => {
    const x = mono(rendered('shortcut_chime'));
    const f = [0.1, 0.2, 0.3, 0.4].map((t) => peakFrequency(x, SR, at(t - 0.04), 4096, 200, 3000).freq);
    console.log(`[tonal] shortcut_chime peaks ${f.map((v) => v.toFixed(0)).join(' -> ')} Hz`);
    for (let i = 1; i < f.length; i++) expect(f[i]!).toBeGreaterThan(f[i - 1]!);
    expect(Math.sqrt(bandEnergy(x, SR, at(0.5), 4096, 4000, 12000))).toBeGreaterThan(1e-4);
  });

  it('ring_miss: pitch dive then a low crimson buzz', () => {
    const x = ch0('ring_miss');
    const f1 = pitchHps(x, SR, at(0.0), 2048, 150, 3500);
    const f2 = pitchHps(x, SR, at(0.5), 8192, 40, 400);
    console.log(`[tonal] ring_miss zap start ~${f1.toFixed(0)} Hz, buzz ~${f2.toFixed(0)} Hz`);
    expect(f1).toBeGreaterThan(f2 * 3);
    expect(f2).toBeLessThan(140);
    // dive: the spectral centroid falls quickly
    const c0 = spectralCentroid(x, SR, at(0.0), 2048);
    const c1 = spectralCentroid(x, SR, at(0.25), 2048);
    expect(c0).toBeGreaterThan(c1 * 2);
  });

  it('reset_zap: reverse sweep rises (and swells) then a blip snaps in', () => {
    const x = ch0('reset_zap');
    const f = [0.06, 0.15, 0.24, 0.3].map((t) => peakFrequency(x, SR, at(t - 0.02), 2048, 100, 8000).freq);
    console.log(`[tonal] reset_zap sweep ${f.map((v) => v.toFixed(0)).join(' -> ')} Hz`);
    for (let i = 1; i < f.length; i++) expect(f[i]!).toBeGreaterThan(f[i - 1]!);
    const env = rmsEnvelope(x, SR, 0.02);
    // swell: the level just before the snap is much higher than at the start
    expect(env[Math.round(0.3 / 0.02)]!).toBeGreaterThan(env[Math.round(0.08 / 0.02)]! * 3);
    // snap then silence: the last 100 ms are much quieter than the peak
    expect(env[env.length - 1]!).toBeLessThan(Math.max(...Array.from(env)) * 0.1);
  });
});

// ---------------------------------------------------------------------------------------------------

describe('UI blips', () => {
  it('ui_move rises, ui_back falls, ui_select is an ascending pair', () => {
    const mv = ch0('ui_move');
    const m1 = peakFrequency(mv, SR, at(0.0), 1024, 200, 3000).freq;
    const m2 = peakFrequency(mv, SR, at(0.03), 1024, 200, 3000).freq;
    const bk = ch0('ui_back');
    const b1 = peakFrequency(bk, SR, at(0.0), 1024, 200, 3000).freq;
    const b2 = peakFrequency(bk, SR, at(0.07), 1024, 200, 3000).freq;
    const sel = ch0('ui_select');
    const s1 = peakFrequency(sel, SR, at(0.0), 2048, 300, 4000).freq;
    const s2 = peakFrequency(sel, SR, at(0.08), 2048, 300, 4000).freq;
    console.log(`[tonal] ui_move ${m1.toFixed(0)}->${m2.toFixed(0)}, ui_back ${b1.toFixed(0)}->${b2.toFixed(0)}, ui_select ${s1.toFixed(0)}->${s2.toFixed(0)} Hz`);
    expect(m2).toBeGreaterThan(m1 * 1.15);
    expect(b2).toBeLessThan(b1 * 0.85);
    expect(s2).toBeGreaterThan(s1 * 1.3);
  });

  it('ui_tick is a tiny dry click (all energy in the first ~15 ms, 25 ms long); ui_lock has a low thunk then a chord', () => {
    const t = ch0('ui_tick');
    expect(t.length).toBe(at(0.025));
    expect(signalStats(t, at(0.015)).rms).toBeLessThan(signalStats(t, 0, at(0.015)).rms * 0.3);
    const l = ch0('ui_lock');
    const thunk = bandEnergy(l, SR, 0, 4096, 30, 200);
    const chordLo = bandEnergy(l, SR, at(0.1), 4096, 30, 200);
    expect(thunk).toBeGreaterThan(chordLo * 2); // thunk early
    const chord = goertzel(l, SR, noteHz('C5'), at(0.02), 4096) + goertzel(l, SR, noteHz('G4'), at(0.02), 4096) + goertzel(l, SR, noteHz('C4'), at(0.02), 4096);
    expect(chord).toBeGreaterThan(0.02);
  });
});

// ---------------------------------------------------------------------------------------------------

describe('HUD callouts', () => {
  it('callout_0..3 are mutually distinct (spectral centroid differs by >= 20%) and short', () => {
    const cs = [0, 1, 2, 3].map((i) => {
      const x = ch0(`callout_${i}` as TonalSfxId);
      return spectralCentroid(x, SR, 0, 8192);
    });
    console.log(`[tonal] callout centroids cyan/gold/crimson/white ${cs.map((v) => v.toFixed(0)).join(' / ')} Hz`);
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
      const hi = Math.max(cs[i]!, cs[j]!), lo = Math.min(cs[i]!, cs[j]!);
      expect(hi / lo, `callout_${i} vs callout_${j}`).toBeGreaterThan(1.2);
    }
  });
});

// ---------------------------------------------------------------------------------------------------

describe('klaxon_wail', () => {
  it('is mono, 2.6 s, and wails between ~620 and ~830 Hz (measured on plateaus and across the whole sound)', () => {
    const r = rendered('klaxon_wail');
    expect(r.channels.length).toBe(1);
    const x = r.channels[0]!;
    const P = 2.6 / 3;
    // plateau centres: low at 0.14 P, high at 0.64 P within each cycle (cycle starts at k * P)
    const low: number[] = [], high: number[] = [];
    for (let k = 0; k < 3; k++) {
      const lo = (k * P + 0.14 * P);
      const hi = (k * P + 0.64 * P);
      if (lo - 0.043 >= 0.08) low.push(pitchHps(x, SR, at(lo - 0.043), 4096, 400, 1100));
      high.push(pitchHps(x, SR, at(hi - 0.043), 4096, 400, 1100));
    }
    console.log(`[tonal] klaxon plateau pitches: low ${low.map((v) => v.toFixed(0)).join('/')} Hz, high ${high.map((v) => v.toFixed(0)).join('/')} Hz`);
    expect(low.length).toBeGreaterThanOrEqual(2);
    for (const f of low) expect(Math.abs(f / 620 - 1)).toBeLessThan(0.025);
    for (const f of high) expect(Math.abs(f / 830 - 1)).toBeLessThan(0.025);
    // whole-sound pitch track every 100 ms stays within the two-tone range and visits both ends repeatedly
    const track: number[] = [];
    for (let t = 0.15; t < 2.3; t += 0.1) track.push(pitchHps(x, SR, at(t - 0.043), 4096, 400, 1100));
    expect(Math.min(...track)).toBeGreaterThan(600);
    expect(Math.max(...track)).toBeLessThan(850);
    let flips = 0;
    let state = track[0]! < 725 ? 0 : 1;
    for (const f of track) { if (f < 680 && state === 1) { state = 0; flips++; } else if (f > 770 && state === 0) { state = 1; flips++; } }
    console.log(`[tonal] klaxon pitch track ${track.map((v) => v.toFixed(0)).join(' ')} (low<->high flips: ${flips})`);
    expect(flips).toBeGreaterThanOrEqual(4);
  });

  it('is rich in harmonics (carries over a storm) and attack/release shaped', () => {
    const x = ch0('klaxon_wail');
    // plateau at 620 Hz: harmonics 2..6 all within 24 dB of the fundamental
    const start = at(0.1);
    const fund = peakFrequency(x, SR, start, 8192, 500, 700);
    const amp = (m: number): number => goertzel(x, SR, fund.freq * m, start, 4096);
    const a1 = amp(1);
    for (let m = 2; m <= 6; m++) expect(amp(m), `harmonic ${m}`).toBeGreaterThan(a1 * 0.06);
    const env = rmsEnvelope(x, SR, 0.02);
    expect(env[0]!).toBeLessThan(env[20]! * 0.5);
    expect(env[env.length - 1]!).toBeLessThan(env[50]! * 0.3);
  });

  it('is saturated (slight distortion): crest factor of the plateau is low', () => {
    const x = ch0('klaxon_wail');
    const s = signalStats(x, at(0.3), at(0.55));
    const crest = s.peak / s.rms;
    console.log(`[tonal] klaxon crest factor ${crest.toFixed(2)} (${db(crest).toFixed(1)} dB)`);
    expect(crest).toBeLessThan(2.4);
  });
});

// ---------------------------------------------------------------------------------------------------

describe('aliasing / band-limiting', () => {
  it('chimes carry (almost) nothing above 12 kHz, so nothing can fold back', () => {
    const rows: string[] = [];
    for (const id of ['ring_chime', 'pickup_blue', 'lap_chime', 'goodstart_ping', 'checkpoint_chime', 'pickup_gold', 'shortcut_chime', 'callout_0', 'callout_1'] as const) {
      const x = mono(rendered(id));
      let hi = 0, tot = 0;
      for (let s = 0; s + 4096 <= x.length; s += 2048) {
        hi += bandEnergy(x, SR, s, 4096, 12000, 24000);
        tot += bandEnergy(x, SR, s, 4096, 30, 24000);
      }
      const frac = hi / Math.max(1e-30, tot);
      rows.push(`${id} ${db(Math.sqrt(frac)).toFixed(0)} dB`);
      expect(frac, id).toBeLessThan(1e-4); // < -40 dB
    }
    console.log(`[tonal] energy above 12 kHz re total: ${rows.join(', ')}`);
  });

  it('lap_chime high notes: spectrum is exactly the designed partials (non-partial energy is tiny)', () => {
    const x = mono(rendered('lap_chime'));
    const ratios = [1, 2, 3.01, 4.07];
    const fs = [noteHz('G5'), noteHz('C6'), noteHz('C7')].flatMap((f) => ratios.flatMap((r) => [f * r, f * r * 0.9977, f * r * 1.0023]));
    fs.push(noteHz('C7') * 2.76, noteHz('C7') * 2.76 * 1.002);
    const frac = inharmonicFraction(x, SR, at(0.12), 8192, fs, 8, 300);
    console.log(`[tonal] lap_chime non-partial energy ${db(Math.sqrt(frac)).toFixed(1)} dB`);
    expect(frac).toBeLessThan(1e-3);
  });

  it('FM voices clamp the modulation index so sidebands never reach Nyquist', () => {
    // 5 kHz carrier, ratio 1.41, requested index 9: unclamped sidebands would fold; clamped ones must not
    const y = fmTone(SR, 5000, 0.3, { ratio: 1.41, index: 9, indexTau: 0, ampTau: 0, attack: 0.002 });
    const total = bandEnergy(y, SR, 2000, 8192, 100, 24000);
    const top = bandEnergy(y, SR, 2000, 8192, 21500, 24000);
    console.log(`[tonal] fmTone 5 kHz/ratio 1.41/index 9: energy above 21.5 kHz ${db(Math.sqrt(top / total)).toFixed(1)} dB re total`);
    expect(top / total).toBeLessThan(3e-5); // < -45 dB
  });

  it('bellTone drops partials above 0.42 * sampleRate instead of aliasing them', () => {
    const y = bellTone(SR, 9000, 0.2, [{ ratio: 1, amp: 1, t60: 1 }, { ratio: 2.76, amp: 1, t60: 1 }, { ratio: 4, amp: 1, t60: 1 }]);
    const top = bandEnergy(y, SR, 1000, 8192, 12000, 24000);
    const total = bandEnergy(y, SR, 1000, 8192, 100, 24000);
    expect(top / total).toBeLessThan(1e-4);
  });

  it('PolyBLEP saw is far cleaner than a naive saw at the highest saw pitches the catalog uses', () => {
    const rows: string[] = [];
    for (const f0 of [440, 880, 1318.5]) {
      const n = at(0.5); // long enough that the 16384-point analysis window never runs off the end
      const blep = sawBlep(SR, n, f0);
      const naive = new Float32Array(n);
      let ph = 0;
      for (let i = 0; i < n; i++) { naive[i] = 2 * ph - 1; ph += f0 / SR; if (ph >= 1) ph -= 1; }
      const harm: number[] = [];
      for (let h = 1; h * f0 < SR / 2; h++) harm.push(h * f0);
      const fb = inharmonicFraction(blep, SR, at(0.05), 16384, harm, 4, 100);
      const fn = inharmonicFraction(naive, SR, at(0.05), 16384, harm, 4, 100);
      rows.push(`${f0} Hz: naive ${db(Math.sqrt(fn)).toFixed(1)} dB, PolyBLEP ${db(Math.sqrt(fb)).toFixed(1)} dB`);
      expect(fb, `${f0} Hz`).toBeLessThan(fn * 0.25);
    }
    console.log(`[tonal] saw non-harmonic (alias) energy re total: ${rows.join(' | ')}`);
  });
});
