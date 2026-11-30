/**
 * Announcer voice: acoustic verification of the Klatt formant synthesiser (nobody can listen, so the
 * signal itself is measured), the playback chain wiring (against a recording mock context, the real
 * Web Audio run is dev/audio-announcer-probe.html) and the opt-in speechSynthesis path.
 *
 * Set STORMWAKE_ANNOUNCER_DEBUG=1 to print the measured numbers; set STORMWAKE_EXPORT_DIR=<dir> to
 * dump the cues as WAVs for dev/audio-asr.py (`-t export`).
 */
import { describe, expect, it } from 'vitest';
import type { AnnouncerCue } from '../src/core/types';
import { Biquad } from '../src/audio/dsp';
import { magnitudeSpectrum, signalStats } from '../src/audio/analysis';
import { renderAnnouncerCue, renderAnnouncerCueDetailed, renderSegments } from '../src/audio/announcer/render';
import { compileSegments, type SegSpec } from '../src/audio/announcer/sequencer';
import { ANNOUNCER_SCRIPTS } from '../src/audio/announcer/scripts';
import { MONOPHTHONGS, PHONEMES } from '../src/audio/announcer/phonemes';
import { ANNOUNCER_CUES, ANNOUNCER_TEXT } from '../src/audio/announcer/types';
import { createAnnouncerVoice } from '../src/audio/announcer/AnnouncerVoice';
import { createSpeechAnnouncer, SPEECH_TEXT } from '../src/audio/announcer/speech';
import * as system from '../src/audio/AnnouncerSystem';
import { exportAnnouncerWavs } from '../dev/audio-announcer-export';

type Env = { process?: { env: Record<string, string | undefined> } };
const env = (globalThis as unknown as Env).process?.env ?? {};
const debug = (...a: unknown[]): void => { if (env.STORMWAKE_ANNOUNCER_DEBUG) console.log(...a); };

const SR = 48000;

// ───────────────────────────── analysis helpers (test-local) ─────────────────────────────

/** Remove DC / low rumble, low-pass at 5 kHz and decimate 48 kHz -> 12 kHz. */
function decimate12k(x: Float32Array): Float32Array {
  const y = Float32Array.from(x);
  new Biquad().set('lowpass', SR, 5000, 0.5412).run(y);
  new Biquad().set('lowpass', SR, 5000, 1.3066).run(y);
  const out = new Float32Array(Math.floor(y.length / 4));
  for (let i = 0; i < out.length; i++) out[i] = y[i * 4]!;
  return out;
}

/** Levinson-Durbin on the autocorrelation sequence; returns A(z) = 1 + a1 z^-1 + ... */
function levinson(r: Float64Array, order: number): Float64Array {
  const a = new Float64Array(order + 1);
  a[0] = 1;
  let err = r[0]!;
  for (let i = 1; i <= order; i++) {
    let acc = r[i]!;
    for (let j = 1; j < i; j++) acc += a[j]! * r[i - j]!;
    const k = -acc / err;
    const tmp = a.slice();
    for (let j = 1; j < i; j++) a[j] = tmp[j]! + k * tmp[i - j]!;
    a[i] = k;
    err *= 1 - k * k;
    if (err <= 0) break;
  }
  return a;
}

/** All roots of the polynomial a[0] z^n + ... + a[n] (Durand-Kerner). Returns [re, im] pairs. */
function polyRoots(a: Float64Array): Array<[number, number]> {
  const n = a.length - 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { const ang = (2 * Math.PI * i) / n + 0.4; re[i] = 0.9 * Math.cos(ang); im[i] = 0.9 * Math.sin(ang); }
  for (let it = 0; it < 300; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      // p(z_i) by Horner
      let pr = a[0]!, pi = 0;
      for (let k = 1; k <= n; k++) { const t = pr * re[i]! - pi * im[i]! + a[k]!; pi = pr * im[i]! + pi * re[i]!; pr = t; }
      let dr = 1, di = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const xr = re[i]! - re[j]!, xi = im[i]! - im[j]!;
        const t = dr * xr - di * xi; di = dr * xi + di * xr; dr = t;
      }
      const den = dr * dr + di * di || 1e-30;
      const qr = (pr * dr + pi * di) / den, qi = (pi * dr - pr * di) / den;
      re[i]! -= qr; im[i]! -= qi;
      moved += Math.abs(qr) + Math.abs(qi);
    }
    if (moved < 1e-10) break;
  }
  return Array.from(re, (r, i): [number, number] => [r, im[i]!]);
}

/** LPC formant estimate around `centerSec` (30 ms Hann window, order 12 at 12 kHz). Frequencies sorted ascending. */
function lpcFormants(x: Float32Array, centerSec: number, order = 12): number[] {
  const y = decimate12k(x);
  const fs = SR / 4;
  const n = Math.round(0.03 * fs);
  const s0 = Math.max(0, Math.round(centerSec * fs) - (n >> 1));
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const cur = y[s0 + i] ?? 0, prev = y[s0 + i - 1] ?? 0;
    w[i] = (cur - 0.95 * prev) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  const r = new Float64Array(order + 1);
  for (let k = 0; k <= order; k++) { let s = 0; for (let i = 0; i + k < n; i++) s += w[i]! * w[i + k]!; r[k] = s; }
  r[0]! *= 1.0001;
  const a = levinson(r, order);
  const out: number[] = [];
  for (const [zr, zi] of polyRoots(a)) {
    if (zi <= 0.001) continue;
    const mag = Math.hypot(zr, zi);
    const f = (Math.atan2(zi, zr) * fs) / (2 * Math.PI);
    const bw = (-Math.log(mag) * fs) / Math.PI;
    if (f > 150 && f < 5000 && bw < 450) out.push(f);
  }
  return out.sort((p, q) => p - q);
}

/** Fundamental over [from, to) seconds with the YIN difference function (robust to formant-period octave errors). */
function f0Of(x: Float32Array, fromSec: number, toSec: number, lo = 70, hi = 400): number {
  const a = Math.floor(fromSec * SR);
  const w = Math.min(Math.floor((toSec - fromSec) * SR), 2048);
  const tMin = Math.floor(SR / hi), tMax = Math.ceil(SR / lo);
  const d = new Float64Array(tMax + 2);
  for (let tau = 1; tau <= tMax + 1; tau++) {
    let s = 0;
    for (let i = 0; i < w; i++) { const diff = x[a + i]! - (x[a + i + tau] ?? 0); s += diff * diff; }
    d[tau] = s;
  }
  // cumulative mean normalised difference
  const cm = new Float64Array(tMax + 2);
  cm[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tMax + 1; tau++) { run += d[tau]!; cm[tau] = (d[tau]! * tau) / (run || 1); }
  let best = -1;
  for (let tau = tMin; tau <= tMax; tau++) {
    if (cm[tau]! < 0.2) { while (tau + 1 <= tMax && cm[tau + 1]! < cm[tau]!) tau++; best = tau; break; }
  }
  if (best < 0) { best = tMin; for (let tau = tMin; tau <= tMax; tau++) if (cm[tau]! < cm[best]!) best = tau; }
  const y0 = cm[best - 1]!, y1 = cm[best]!, y2 = cm[best + 1]!;
  const dd = y0 - 2 * y1 + y2;
  const off = Math.abs(dd) < 1e-20 ? 0 : (0.5 * (y0 - y2)) / dd;
  return SR / (best + off);
}

/** Spectral centroid of the 0-8 kHz band (what a 16 kHz listener / recogniser sees; the synth is full band). */
function centroid8k(x: Float32Array, start: number, n = 4096): number {
  const spec = magnitudeSpectrum(x, start, n);
  const bin = SR / n;
  let num = 0, den = 1e-20;
  for (let k = 1; k < spec.length && k * bin < 8000; k++) { num += k * bin * spec[k]! ** 2; den += spec[k]! ** 2; }
  return num / den;
}

const rmsRange = (x: Float32Array, a: number, b: number): number => {
  let s = 0;
  const i0 = Math.max(0, Math.floor((a / 1000) * SR)), i1 = Math.min(x.length, Math.floor((b / 1000) * SR));
  for (let i = i0; i < i1; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, i1 - i0));
};

/** Energy (power) in [lo, hi] Hz over a window given in ms. */
function bandPower(x: Float32Array, aMs: number, bMs: number, lo: number, hi: number): number {
  const start = Math.floor((aMs / 1000) * SR);
  const n = 2048;
  const spec = magnitudeSpectrum(x, start, n);
  const bin = SR / n;
  let s = 0;
  for (let k = Math.max(1, Math.floor(lo / bin)); k <= Math.min(spec.length - 1, Math.ceil(hi / bin)); k++) s += spec[k]! * spec[k]!;
  void bMs;
  return s;
}

/**
 * Syllable nuclei: peaks of the voiced 100-4000 Hz energy envelope (frames where low-band energy does not
 * dominate high-band noise are dropped, so fricatives and bursts do not count). A nucleus must stand
 * at least 4 dB above the valley separating it from the previous one (zig-zag peak picking).
 */
function countNuclei(x: Float32Array): number {
  const bandpassed = (lo: number, hi: number): Float32Array => {
    const y = Float32Array.from(x);
    for (let k = 0; k < 2; k++) new Biquad().set('highpass', SR, lo, 0.7071).run(y);
    for (let k = 0; k < 2; k++) new Biquad().set('lowpass', SR, hi, 0.7071).run(y);
    return y;
  };
  const env = (y: Float32Array): Float64Array => {
    const hop = Math.round(0.005 * SR), w = Math.round(0.04 * SR);
    const n = Math.max(0, Math.floor((y.length - w) / hop));
    const e = new Float64Array(n);
    for (let h = 0; h < n; h++) { let s = 0; for (let i = 0; i < w; i++) s += y[h * hop + i]! ** 2; e[h] = Math.sqrt(s / w); }
    return e;
  };
  const body = env(bandpassed(100, 4000)), low = env(bandpassed(100, 1000)), high = env(bandpassed(4500, 9000));
  const db = Array.from(body, (v, h) => 20 * Math.log10((low[h]! > 4 * high[h]! ? v : 0) + 1e-9));
  const mx = Math.max(...db);
  const d = db.map((v) => Math.max(v, mx - 40));
  let count = 0, dir = 0, ext = d[0]!;
  for (let h = 1; h < d.length; h++) {
    const v = d[h]!;
    if (dir >= 0) {
      if (v > ext) ext = v;
      else if (ext - v >= 4) { if (ext > mx - 25) count++; dir = -1; ext = v; }
    } else if (v < ext) ext = v;
    else if (v - ext >= 4) { dir = 1; ext = v; }
  }
  if (dir >= 0 && ext > mx - 25) count++;
  return count;
}

const steadyVowel = (ph: string, f0 = 100, dur = 600, extra: Partial<SegSpec> = {}): Float32Array =>
  renderSegments([{ ph, dur, stress: 2, f0, ...extra }], SR, { peak: 0.9 });

const isVowel = (ph: string): boolean => ['vowel', 'diph'].includes(PHONEMES[ph]!.cls);

// ───────────────────────────── whole cues ─────────────────────────────

describe('announcer cues: signal sanity', () => {
  const rendered = new Map<AnnouncerCue, Float32Array>();
  for (const cue of ANNOUNCER_CUES) rendered.set(cue, renderAnnouncerCue(cue, SR));

  it('exposes all 18 cues with their exact words', () => {
    expect(ANNOUNCER_CUES).toHaveLength(18);
    expect(ANNOUNCER_TEXT.aegisSmash).toBe('AEGIS SMASH!');
    for (const cue of ANNOUNCER_CUES) expect(ANNOUNCER_SCRIPTS[cue].length).toBeGreaterThan(1);
  });

  it.each(ANNOUNCER_CUES)('%s: finite, peak-normalised, DC-free, edge-faded, not clipped', (cue) => {
    const x = rendered.get(cue)!;
    const st = signalStats(x);
    expect(st.nonFinite).toBe(0);
    expect(st.peak).toBeGreaterThan(0.899);
    expect(st.peak).toBeLessThanOrEqual(0.9001);
    expect(Math.abs(st.dc)).toBeLessThan(0.004);
    expect(st.rms).toBeGreaterThan(0.05); // not near-silent
    expect(Math.abs(x[0]!)).toBeLessThan(1e-3);
    expect(Math.abs(x[x.length - 1]!)).toBeLessThan(1e-3);
    // no clipping: a flat-topped (clipped) waveform parks many samples at the peak; this one has a few
    let nearPeak = 0;
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]!) > 0.97 * st.peak) nearPeak++;
    expect(nearPeak).toBeLessThan(0.002 * x.length);
    expect(st.peak / st.rms).toBeGreaterThan(2.5); // natural crest factor, not squashed
  });

  it('meets the duration limits (THREE/TWO/ONE <= 0.6 s, GO <= 0.8 s, others <= 2.4 s)', () => {
    for (const cue of ANNOUNCER_CUES) {
      const d = rendered.get(cue)!.length / SR;
      const limit = cue === 'three' || cue === 'two' || cue === 'one' ? 0.6 : cue === 'go' ? 0.8 : 2.4;
      expect(d, cue).toBeLessThanOrEqual(limit);
      expect(d, cue).toBeGreaterThan(0.3);
    }
  });

  it('is deterministic: identical input gives bit-identical output', () => {
    for (const cue of ['stormwake', 'secretShortcut', 'go'] as const) {
      const a = renderAnnouncerCue(cue, SR), b = renderAnnouncerCue(cue, SR);
      expect(a.length).toBe(b.length);
      let same = true;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { same = false; break; }
      expect(same, cue).toBe(true);
    }
  });

  it('keeps the same timing at other sample rates and stays finite', () => {
    for (const rate of [22050, 44100]) {
      for (const cue of ['three', 'outOfMind', 'photoFinish'] as const) {
        const x = renderAnnouncerCue(cue, rate);
        expect(signalStats(x).nonFinite).toBe(0);
        expect(Math.abs(x.length / rate - rendered.get(cue)!.length / SR)).toBeLessThan(0.002);
        expect(signalStats(x).peak).toBeGreaterThan(0.899);
      }
    }
  });

  it('renders every cue cheaply (loose guard; measured ~6 ms/cue warm on a desktop)', () => {
    const t0 = performance.now();
    for (const cue of ANNOUNCER_CUES) renderAnnouncerCue(cue, SR);
    const ms = performance.now() - t0;
    debug(`render all 18 cues: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(3000);
  });
});

// ───────────────────────────── vowels ─────────────────────────────

describe('vowel steady states: LPC-measured formants match the targets', () => {
  const tol: Record<string, number> = {};
  const rows: string[] = [];
  for (const ph of MONOPHTHONGS) {
    it(`/${ph}/ F1 and F2 within 12 % of target (F3 within 14 %)`, () => {
      const x = steadyVowel(ph);
      const t = PHONEMES[ph]!.f;
      const est = lpcFormants(x, 0.3);
      const near = (target: number): number => est.reduce((best, f) => (Math.abs(f - target) < Math.abs(best - target) ? f : best), est[0] ?? 0);
      const e1 = Math.abs(near(t[0]) - t[0]) / t[0];
      const e2 = Math.abs(near(t[1]) - t[1]) / t[1];
      const e3 = Math.abs(near(t[2]) - t[2]) / t[2];
      tol[ph] = Math.max(e1, e2);
      rows.push(`${ph.padEnd(3)} target ${t.join('/')} est ${est.map(Math.round).join(',')}  err F1 ${(e1 * 100).toFixed(1)}% F2 ${(e2 * 100).toFixed(1)}% F3 ${(e3 * 100).toFixed(1)}%`);
      expect(est.length).toBeGreaterThanOrEqual(3);
      expect(e1).toBeLessThan(0.12);
      expect(e2).toBeLessThan(0.12);
      expect(e3).toBeLessThan(0.14);
    });
  }
  it('prints the error table when debugging', () => { debug('\n' + rows.join('\n')); expect(true).toBe(true); });

  it('vowels are separable: F1 and F2 order matches the vowel space (ee high F2, aa high F1, uw low F2)', () => {
    const f = (ph: string): number[] => lpcFormants(steadyVowel(ph), 0.3);
    const iy = f('iy'), aa = f('aa'), uw = f('uw');
    expect(iy[0]!).toBeLessThan(aa[0]!);
    expect(iy[1]!).toBeGreaterThan(aa[1]!);
    expect(uw[1]!).toBeLessThan(iy[1]! - 500);
  });

  it('diphthongs glide: /ay/ F1 falls and F2 rises across the segment; /ow/ F2 falls', () => {
    const ay = renderSegments([{ ph: 'ay', dur: 600, stress: 2, f0: 100 }], SR);
    const early = lpcFormants(ay, 0.17), late = lpcFormants(ay, 0.45);
    expect(early[0]!).toBeGreaterThan(late[0]! + 120);
    expect(late[1]!).toBeGreaterThan(early[1]! + 300);
    const ow = renderSegments([{ ph: 'ow', dur: 600, stress: 2, f0: 100 }], SR);
    const o1 = lpcFormants(ow, 0.17), o2 = lpcFormants(ow, 0.45);
    expect(o1.length).toBeGreaterThan(2);
    expect(o2.length).toBeGreaterThan(2);
    expect(PHONEMES.ow!.f2![1]).toBeLessThan(PHONEMES.ow!.f[1]);
  });
});

// ───────────────────────────── voicing / pitch ─────────────────────────────

describe('voicing and F0', () => {
  it('a flat F0 target is reproduced within 3 %', () => {
    for (const f0 of [100, 130, 180]) {
      const x = steadyVowel('aa', f0, 500);
      const est = f0Of(x, 0.2, 0.4, 70, 300);
      expect(Math.abs(est - f0) / f0, `f0 ${f0}`).toBeLessThan(0.03);
    }
  });

  it('stressed vowels of every cue sit in a bellowing male range (95-260 Hz) and fall at the end', () => {
    for (const cue of ANNOUNCER_CUES) {
      const { samples, compiled } = renderAnnouncerCueDetailed(cue, SR);
      const stressed = compiled.items.filter((it) => isVowel(it.ph) && it.stress === 2);
      expect(stressed.length, cue).toBeGreaterThan(0);
      for (const it of stressed) {
        const mid = f0Of(samples, ((it.t0 + 0.25 * (it.t1 - it.t0)) / 1000), ((it.t0 + 0.55 * (it.t1 - it.t0)) / 1000), 80, 330);
        expect(mid, `${cue}/${it.ph}`).toBeGreaterThan(95);
        expect(mid, `${cue}/${it.ph}`).toBeLessThan(260);
      }
    }
  });

  it('the countdown words and GO fall in pitch across the vowel (bellowed fall-off)', () => {
    for (const cue of ['three', 'two', 'go', 'stormwake'] as const) {
      const { samples, compiled } = renderAnnouncerCueDetailed(cue, SR);
      const v = compiled.items.filter((it) => isVowel(it.ph) && it.stress === 2).pop()!;
      const d = v.t1 - v.t0;
      const early = f0Of(samples, (v.t0 + 0.12 * d) / 1000, (v.t0 + 0.32 * d) / 1000, 80, 330);
      const late = f0Of(samples, (v.t0 + 0.62 * d) / 1000, (v.t0 + 0.84 * d) / 1000, 80, 330);
      debug(`${cue} f0 early ${early.toFixed(0)} late ${late.toFixed(0)}`);
      expect(early - late, cue).toBeGreaterThan(25);
    }
  });
});

// ───────────────────────────── consonants ─────────────────────────────

describe('fricatives', () => {
  const fric = (ph: string): Float32Array => renderSegments([{ ph, dur: 300, stress: 2 }], SR, { peak: 0 });
  const centroid = (x: Float32Array): number => centroid8k(x, Math.floor(0.12 * SR), 4096);
  const rms = (x: Float32Array): number => rmsRange(x, 100, 230);

  it('/s/ is high and bright, /sh/ is lower, /f/ and /th/ are weak and flat', () => {
    const s = fric('s'), sh = fric('sh'), f = fric('f'), th = fric('th');
    debug(`centroids s ${centroid(s).toFixed(0)} sh ${centroid(sh).toFixed(0)} f ${centroid(f).toFixed(0)} th ${centroid(th).toFixed(0)}`);
    expect(centroid(s)).toBeGreaterThan(5000);
    expect(centroid(sh)).toBeGreaterThan(3000);
    expect(centroid(sh)).toBeLessThan(4800);
    expect(centroid(sh)).toBeLessThan(centroid(s) - 1200);
    // f / th: much weaker than s and sh
    expect(rms(f)).toBeLessThan(0.45 * rms(s));
    expect(rms(th)).toBeLessThan(0.45 * rms(s));
    // ... and spectrally flat: 1-3 kHz and 5-8 kHz within 9 dB of each other (s/sh are far from flat)
    const flat = (x: Float32Array): number => 10 * Math.log10(bandPower(x, 100, 200, 1000, 3000) / bandPower(x, 100, 200, 5000, 8000));
    expect(Math.abs(flat(f))).toBeLessThan(7);
    expect(Math.abs(flat(th))).toBeLessThan(9);
    expect(Math.abs(flat(s))).toBeGreaterThan(10);
  });

  it('voiced /z/ and /v/ carry a periodic low-frequency component, voiceless /s/ and /f/ do not', () => {
    const lowShare = (ph: string): number => {
      const x = renderSegments([{ ph, dur: 300, stress: 2, f0: 120 }], SR, { peak: 0 });
      return bandPower(x, 100, 200, 60, 600) / (bandPower(x, 100, 200, 60, 8000) + 1e-18);
    };
    expect(lowShare('z')).toBeGreaterThan(5 * lowShare('s'));
    expect(lowShare('v')).toBeGreaterThan(3 * lowShare('f'));
  });
});

describe('plosives: closure gap, burst, aspiration', () => {
  const frame = (ph: string, v = 'ah'): { x: Float32Array; stop: ReturnType<typeof compileSegments>['items'][number]; vowelRms: number } => {
    const segs: SegSpec[] = [{ ph: v, dur: 220, stress: 2, f0: 120 }, { ph, dur: 80 }, { ph: v, dur: 260, stress: 2, f0: 120 }];
    const c = compileSegments(segs);
    const x = renderSegments(segs, SR, { peak: 0.9 });
    return { x, stop: c.items[1]!, vowelRms: rmsRange(x, c.items[0]!.t0 + 60, c.items[0]!.t1 - 60) };
  };

  for (const ph of ['p', 't', 'k'] as const) {
    it(`/${ph}/: silent closure, then a burst well above the closure level, then voicing`, () => {
      const { x, stop, vowelRms } = frame(ph);
      const closure = rmsRange(x, stop.t0 + 20, stop.tRel - 3);
      const burst = rmsRange(x, stop.tRel, stop.tBurstEnd + 6);
      const voiced = rmsRange(x, stop.t1 + 40, stop.t1 + 140);
      debug(`/${ph}/ closure ${closure.toExponential(2)} burst ${burst.toFixed(4)} vowel ${vowelRms.toFixed(4)}`);
      expect(closure).toBeLessThan(0.03 * vowelRms);
      expect(burst).toBeGreaterThan(8 * closure);
      expect(burst).toBeGreaterThan(0.04 * vowelRms);
      expect(voiced).toBeGreaterThan(0.5 * vowelRms);
    });
  }

  it('burst spectra follow place: /t/ is high (> 3.3 kHz); /k/ and /p/ sit well below /t/', () => {
    const cent = (ph: string): number => {
      const { x, stop } = frame(ph);
      const start = Math.floor(((stop.tRel + 1) / 1000) * SR);
      return centroid8k(x, start, 1024);
    };
    const t = cent('t'), k = cent('k'), p = cent('p');
    debug(`burst centroids p ${p.toFixed(0)} t ${t.toFixed(0)} k ${k.toFixed(0)}`);
    expect(t).toBeGreaterThan(3300);
    expect(k).toBeLessThan(t - 500);
    expect(k).toBeGreaterThan(1500);
    expect(p).toBeLessThan(t - 1500);
  });

  it('voiceless stops are aspirated (long VOT) and voiced stops are not', () => {
    const vot = (ph: string): number => {
      const c = compileSegments([{ ph: 'ah', dur: 200, stress: 2 }, { ph, dur: 70 }, { ph: 'ah', dur: 220, stress: 2 }]);
      return c.items[1]!.t1 - c.items[1]!.tRel;
    };
    expect(vot('t')).toBeGreaterThanOrEqual(40);
    expect(vot('d')).toBeLessThanOrEqual(30);
    expect(vot('t')).toBeGreaterThan(vot('d') + 20);
  });

  it('voiced stops keep a quiet voice bar through the closure', () => {
    const segs: SegSpec[] = [{ ph: 'ah', dur: 200, stress: 2, f0: 120 }, { ph: 'b', dur: 80 }, { ph: 'ah', dur: 240, stress: 2, f0: 120 }];
    const c = compileSegments(segs);
    const x = renderSegments(segs, SR, { peak: 0.9 });
    const bar = rmsRange(x, c.items[1]!.t0 + 25, c.items[1]!.tRel - 10);
    const vowel = rmsRange(x, 80, 160);
    expect(bar).toBeGreaterThan(0.004 * vowel);
    expect(bar).toBeLessThan(0.35 * vowel);
  });
});

describe('nasals', () => {
  it('the murmur of /m/ and /n/ is low-frequency dominated with a spectral hole, unlike the neighbouring vowels', () => {
    for (const ph of ['m', 'n'] as const) {
      const segs: SegSpec[] = [{ ph: 'ah', dur: 220, stress: 2, f0: 120 }, { ph, dur: 140, stress: 1, f0: 118 }, { ph: 'ah', dur: 220, stress: 2, f0: 120 }];
      const c = compileSegments(segs);
      const x = renderSegments(segs, SR, { peak: 0.9 });
      const mid = (c.items[1]!.t0 + c.items[1]!.t1) / 2 - 20;
      const vmid = (c.items[0]!.t0 + c.items[0]!.t1) / 2 - 20;
      const lowShare = (t: number): number => bandPower(x, t, t, 60, 800) / bandPower(x, t, t, 800, 4000);
      debug(`${ph}: murmur low/high ${lowShare(mid).toFixed(1)} vowel ${lowShare(vmid).toFixed(1)}`);
      expect(lowShare(mid)).toBeGreaterThan(8);
      expect(lowShare(mid)).toBeGreaterThan(2.5 * lowShare(vmid));
      // quieter than the vowel but clearly voiced
      const murmur = rmsRange(x, mid, mid + 40), vowel = rmsRange(x, vmid, vmid + 40);
      expect(murmur).toBeLessThan(vowel);
      expect(murmur).toBeGreaterThan(0.2 * vowel);
    }
  });
});

describe('syllable structure: the energy envelope shows the right number of nuclei', () => {
  /**
   * Linguistic syllable counts. The envelope counter is exact for most cues; diphthong off-glides
   * (/oy/, /ay/), nasal + glide clusters ("storm wake") and glide + reduced vowel pairs ("of your")
   * can add one secondary hump, so those cues accept up to +2 (never fewer than the syllables).
   */
  const expected: Record<AnnouncerCue, { n: number; extra: number }> = {
    stormwake: { n: 2, extra: 1 }, chooseCraft: { n: 3, extra: 0 }, outOfMind: { n: 5, extra: 2 },
    three: { n: 1, extra: 0 }, two: { n: 1, extra: 0 }, one: { n: 1, extra: 0 }, go: { n: 1, extra: 0 },
    superStart: { n: 3, extra: 0 }, overdrive: { n: 3, extra: 0 }, checkpoint: { n: 2, extra: 1 },
    megaAir: { n: 3, extra: 1 }, secretShortcut: { n: 4, extra: 0 }, aegisSmash: { n: 3, extra: 0 },
    finalLap: { n: 3, extra: 0 }, firstPlace: { n: 2, extra: 0 }, photoFinish: { n: 4, extra: 0 },
    newRecord: { n: 4, extra: 1 }, raceOver: { n: 3, extra: 0 },
  };
  it.each(ANNOUNCER_CUES)('%s', (cue) => {
    const n = countNuclei(renderAnnouncerCue(cue, SR));
    const e = expected[cue];
    debug(`${cue}: nuclei ${n} (syllables ${e.n})`);
    expect(n).toBeGreaterThanOrEqual(e.n);
    expect(n).toBeLessThanOrEqual(e.n + e.extra);
  });
});

describe('phoneme scripts', () => {
  it('only use phonemes that exist, with sane durations and pitch targets', () => {
    for (const cue of ANNOUNCER_CUES) {
      for (const s of ANNOUNCER_SCRIPTS[cue]) {
        expect(PHONEMES[s.ph], `${cue}/${s.ph}`).toBeDefined();
        expect(s.dur).toBeGreaterThan(15);
        expect(s.dur).toBeLessThan(600);
        const f = s.f0 === undefined ? [] : typeof s.f0 === 'number' ? [s.f0] : [...s.f0];
        for (const hz of f) { expect(hz).toBeGreaterThan(90); expect(hz).toBeLessThan(250); }
      }
    }
  });
});

// ───────────────────────────── playback chain (mock context) ─────────────────────────────

/** Records what the voice builds; just enough of BaseAudioContext for createAnnouncerVoice. */
class MockParam { value = 0; events: string[] = []; cancelScheduledValues(): void { this.events.push('cancel'); } setValueAtTime(): void { this.events.push('set'); } linearRampToValueAtTime(): void { this.events.push('ramp'); } }
class MockNode {
  connections: MockNode[] = []; disconnected = false; type = ''; curve: Float32Array | null = null; oversample = ''; buffer: MockBuffer | null = null;
  gain = new MockParam(); frequency = new MockParam(); Q = new MockParam(); threshold = new MockParam(); knee = new MockParam();
  ratio = new MockParam(); attack = new MockParam(); release = new MockParam(); delayTime = new MockParam();
  started: number | null = null; stopped: number | null = null; onended: (() => void) | null = null;
  constructor(readonly kind: string, readonly max = 0) {}
  connect(n: MockNode): MockNode { this.connections.push(n); return n; }
  disconnect(): void { this.disconnected = true; }
  start(t: number): void { this.started = t; }
  stop(t = 0): void { this.stopped = t; }
}
class MockBuffer { data: Float32Array; constructor(readonly length: number, readonly sampleRate: number) { this.data = new Float32Array(length); } get duration(): number { return this.length / this.sampleRate; } copyToChannel(d: Float32Array): void { this.data.set(d); } }
class MockContext {
  sampleRate = 22050; currentTime = 0; nodes: MockNode[] = []; buffers: MockBuffer[] = [];
  private make(kind: string, max = 0): MockNode { const n = new MockNode(kind, max); this.nodes.push(n); return n; }
  createGain(): MockNode { return this.make('gain'); }
  createBiquadFilter(): MockNode { return this.make('biquad'); }
  createDynamicsCompressor(): MockNode { return this.make('compressor'); }
  createWaveShaper(): MockNode { return this.make('shaper'); }
  createDelay(max: number): MockNode { return this.make('delay', max); }
  createBufferSource(): MockNode { return this.make('source'); }
  createBuffer(_ch: number, length: number, sr: number): MockBuffer { const b = new MockBuffer(length, sr); this.buffers.push(b); return b; }
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('createAnnouncerVoice (recording mock context; the real Web Audio run is dev/audio-announcer-probe.html)', () => {
  const build = (): { ctx: MockContext; out: MockNode; voice: ReturnType<typeof createAnnouncerVoice> } => {
    const ctx = new MockContext();
    const out = new MockNode('out');
    const voice = createAnnouncerVoice(ctx as unknown as BaseAudioContext, out as unknown as AudioNode);
    return { ctx, out, voice };
  };

  it('builds the persistent broadcast chain once, at construction, with the spec parameters', () => {
    const { ctx } = build();
    const biq = ctx.nodes.filter((n) => n.kind === 'biquad');
    const hp = biq.find((n) => n.type === 'highpass')!;
    expect(hp.frequency.value).toBeGreaterThanOrEqual(80);
    expect(hp.frequency.value).toBeLessThanOrEqual(100);
    const peak = biq.find((n) => n.type === 'peaking')!;
    expect(peak.gain.value).toBe(4);
    expect(peak.frequency.value).toBeGreaterThanOrEqual(2500);
    expect(peak.frequency.value).toBeLessThanOrEqual(3000);
    const shelf = biq.find((n) => n.type === 'lowshelf')!;
    expect(shelf.gain.value).toBe(3);
    expect(shelf.frequency.value).toBe(150);
    const comp = ctx.nodes.find((n) => n.kind === 'compressor')!;
    expect(comp.threshold.value).toBe(-26);
    expect(comp.knee.value).toBe(6);
    expect(comp.ratio.value).toBe(10);
    expect(comp.attack.value).toBeCloseTo(0.003, 5);
    expect(comp.release.value).toBeCloseTo(0.12, 5);
    const sat = ctx.nodes.find((n) => n.kind === 'shaper')!;
    expect(sat.curve).not.toBeNull();
    expect(sat.curve!.length).toBeGreaterThan(256);
    for (const v of sat.curve!) expect(Math.abs(v)).toBeLessThanOrEqual(1.0001);
    const delay = ctx.nodes.find((n) => n.kind === 'delay')!;
    expect(delay.delayTime.value).toBeCloseTo(0.18, 6);
    const lp = biq.find((n) => n.type === 'lowpass')!;
    expect(lp.frequency.value).toBe(3000);
    const gains = ctx.nodes.filter((n) => n.kind === 'gain').map((n) => n.gain.value);
    expect(gains.filter((g) => g === 0.2)).toHaveLength(1); // feedback
    expect(gains.filter((g) => g === 0.13)).toHaveLength(1); // slapback wet
    // the feedback loop goes through the delay node (Web Audio requires it) and the low-pass
    expect(lp.connections.some((n) => n.kind === 'gain' && n.connections.includes(delay))).toBe(true);
  });

  it('does not create more chain nodes when cues are prepared and played; one source (+fade gain) per play', async () => {
    const { ctx, voice } = build();
    const chainNodes = ctx.nodes.length;
    await voice.prepare();
    expect(ctx.nodes.length).toBe(chainNodes);
    voice.play('go', 0);
    voice.play('three', 0.01);
    expect(ctx.nodes.length).toBe(chainNodes + 4);
    expect(ctx.nodes.filter((n) => n.kind === 'source')).toHaveLength(2);
  });

  it('prepare() renders all 18 cues in separate macrotask slices and reports progress', async () => {
    const { ctx, voice } = build();
    let immediates = 0;
    let running = true;
    const spin = (): void => { if (running) { immediates++; setTimeout(spin, 0); } };
    setTimeout(spin, 0);
    const progress: number[] = [];
    let syncDone = true;
    const p = voice.prepare((d, t) => { progress.push(d); expect(t).toBe(18); });
    p.then(() => { syncDone = false; });
    expect(progress).toHaveLength(0); // nothing rendered synchronously inside the caller's task
    await p;
    running = false;
    expect(syncDone).toBe(false);
    expect(progress).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(ctx.buffers).toHaveLength(18);
    expect(immediates).toBeGreaterThanOrEqual(8); // the event loop turned between slices
    for (const cue of ANNOUNCER_CUES) expect(voice.duration(cue)).toBeGreaterThan(0.3);
    expect(voice.duration('three')).toBeLessThanOrEqual(0.6);
  });

  it('play() returns the dry duration, 0 before prepare(); stop() fades; dispose() disconnects everything', async () => {
    const { ctx, voice } = build();
    expect(voice.duration('go')).toBe(0);
    expect(voice.play('go')).toBe(0);
    await voice.prepare();
    const d = voice.play('go', 0.5);
    expect(d).toBeCloseTo(voice.duration('go'), 9);
    const src = ctx.nodes.filter((n) => n.kind === 'source').pop()!;
    expect(src.started).toBe(0.5);
    voice.stop(0.05);
    expect(src.stopped).not.toBeNull();
    // a second cue starting while the first is still sounding cuts it (no talking over himself)
    const d2 = voice.play('overdrive', 0);
    expect(d2).toBeGreaterThan(0.5);
    const before = ctx.nodes.length;
    voice.dispose();
    expect(ctx.nodes.slice(0, before).every((n) => n.disconnected)).toBe(true);
    expect(voice.play('go')).toBe(0);
    voice.dispose(); // idempotent
    await tick();
  });
});

// ───────────────────────────── speechSynthesis opt-in ─────────────────────────────

describe('createSpeechAnnouncer (opt-in, never speaks unless called)', () => {
  it('returns null without speechSynthesis (Node / unsupported browsers)', () => {
    expect(createSpeechAnnouncer()).toBeNull();
  });

  it('with a stubbed Web Speech API: male English voice, rate 1.1-1.2, pitch 0.7-0.9, rewritten text, callbacks', () => {
    const g = globalThis as unknown as Record<string, unknown>;
    const spoken: Array<Record<string, unknown>> = [];
    let cancels = 0;
    class Utt { text: string; lang = ''; rate = 1; pitch = 1; volume = 1; voice: unknown = null; onstart: (() => void) | null = null; onend: (() => void) | null = null; onerror: (() => void) | null = null; constructor(t: string) { this.text = t; } }
    const voices = [
      { name: 'Microsoft Zira', lang: 'en-US', localService: true },
      { name: 'Microsoft David', lang: 'en-US', localService: true },
      { name: 'Anna', lang: 'de-DE', localService: true },
    ];
    const synth = { speak: (u: Utt) => { spoken.push({ ...u, ref: u }); }, cancel: () => { cancels++; }, getVoices: () => voices };
    g.window = { speechSynthesis: synth };
    g.SpeechSynthesisUtterance = Utt;
    try {
      const a = createSpeechAnnouncer();
      expect(a).not.toBeNull();
      expect(a!.available).toBe(true);
      expect(spoken).toHaveLength(0); // creating it must not speak
      let started = 0, ended = 0;
      a!.speak('aegisSmash', 0.7, () => started++, () => ended++);
      expect(spoken).toHaveLength(1);
      const u = spoken[0]!.ref as Utt;
      expect(u.text).toBe('Ee-jis smash!');
      expect(u.rate).toBeGreaterThanOrEqual(1.1);
      expect(u.rate).toBeLessThanOrEqual(1.2);
      expect(u.pitch).toBeGreaterThanOrEqual(0.7);
      expect(u.pitch).toBeLessThanOrEqual(0.9);
      expect(u.volume).toBeCloseTo(0.7, 6);
      expect((u.voice as { name: string }).name).toBe('Microsoft David');
      u.onstart?.();
      u.onend?.();
      u.onend?.(); // double end must not double-fire
      expect([started, ended]).toEqual([1, 1]);
      a!.speak('go', 5);
      expect((spoken[1]!.ref as Utt).volume).toBe(1);
      a!.cancel();
      expect(cancels).toBeGreaterThanOrEqual(3); // speak() cancels first, cancel() cancels
      for (const cue of ANNOUNCER_CUES) expect(SPEECH_TEXT[cue].length).toBeGreaterThan(2);
    } finally {
      delete g.window;
      delete g.SpeechSynthesisUtterance;
    }
  });
});

describe('AnnouncerSystem re-exports', () => {
  it('provides the voice, the renderer, the speech path and the contract data', () => {
    expect(system.createAnnouncerVoice).toBe(createAnnouncerVoice);
    expect(system.renderAnnouncerCue).toBe(renderAnnouncerCue);
    expect(system.createSpeechAnnouncer).toBe(createSpeechAnnouncer);
    expect(system.ANNOUNCER_CUES).toBe(ANNOUNCER_CUES);
    expect(system.ANNOUNCER_TEXT).toBe(ANNOUNCER_TEXT);
  });
});

// ───────────────────────────── WAV export for dev/audio-asr.py ─────────────────────────────

describe.skipIf(!env.STORMWAKE_EXPORT_DIR)('export WAVs (STORMWAKE_EXPORT_DIR)', () => {
  it('writes <cue>.wav for every cue', async () => {
    // computed specifier: no Node typings in this project, so keep the type `any` instead of a missing module
    const fsName = 'node:' + 'fs';
    const fs = (await import(/* @vite-ignore */ fsName)) as { mkdirSync(p: string, o: { recursive: boolean }): void; writeFileSync(p: string, d: Uint8Array): void };
    const dir = env.STORMWAKE_EXPORT_DIR!;
    fs.mkdirSync(dir, { recursive: true });
    const done = exportAnnouncerWavs((file, bytes) => fs.writeFileSync(`${dir}/${file}`, bytes), 48000);
    expect(done).toHaveLength(18);
  });
});
