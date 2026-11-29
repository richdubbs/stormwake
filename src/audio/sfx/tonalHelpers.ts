/**
 * Voice / envelope / mixing helpers for the tonal SFX renderer (tonal.ts). Everything is plain math on
 * Float32Array / Float64Array, deterministic and Node-safe (no Web Audio, no Math.random).
 *
 * Band-limiting policy (nothing here is a naive aliasing waveform):
 *  - `bellTone`  : additive partials as damped complex rotators; partials above `maxHz` are dropped.
 *  - `fmTone`    : sine-on-sine FM with the modulation index clamped so the significant sidebands stay
 *                  under ~0.46 * sampleRate.
 *  - `sawBlep` / `pulseBlep` : 2nd-order PolyBLEP step correction (used for brass / horns / buzzers, always
 *                  followed by a low-pass in the recipes).
 */
import {
  Biquad, Rng, TAU, clamp, fadeEdges, midiHz, normalizePeak,
  type BiquadType,
} from '../dsp';
import type { RenderedSound } from './types';

// ---------------------------------------------------------------------------------------------------
// Notes, tables
// ---------------------------------------------------------------------------------------------------

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C5", "F#3", "Bb4" -> Hz (A4 = 440, C4 = middle C). */
export function noteHz(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad note name ${name}`);
  const semi = NOTE_INDEX[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return midiHz(12 * (Number(m[3]) + 1) + semi);
}

const SIN_N = 4096;
const SIN_TAB = new Float64Array(SIN_N + 2);
for (let i = 0; i < SIN_N + 2; i++) SIN_TAB[i] = Math.sin((TAU * i) / SIN_N);

/** Table sine of a phase measured in cycles (any real number). Error ~ -130 dB. */
export function sinCyc(p: number): number {
  p -= Math.floor(p);
  const x = p * SIN_N;
  const i = x | 0;
  const a = SIN_TAB[i]!;
  return a + (SIN_TAB[i + 1]! - a) * (x - i);
}

export const cents = (c: number): number => Math.pow(2, c / 1200);
const LN1000 = 6.907755278982137; // ln(1000) = 60 dB

// ---------------------------------------------------------------------------------------------------
// Curves and envelopes
// ---------------------------------------------------------------------------------------------------

/** [timeSec, value] breakpoints. */
export type Pts = ReadonlyArray<readonly [number, number]>;

/**
 * Per-sample curve of an arbitrary function of time. The function is evaluated every `stride` samples and
 * linearly interpolated in between (control-rate curves: pitch glides, filter sweeps), which keeps
 * transcendental-heavy shapes cheap.
 */
export function curveFn(sr: number, len: number, fn: (t: number) => number, stride = 8): Float64Array {
  const out = new Float64Array(len);
  let i0 = 0;
  let v0 = fn(0);
  while (i0 < len) {
    const i1 = Math.min(len - 1, i0 + stride);
    const v1 = fn(i1 / sr);
    const span = Math.max(1, i1 - i0);
    for (let i = i0; i <= i1; i++) out[i] = v0 + ((v1 - v0) * (i - i0)) / span;
    if (i1 >= len - 1) break;
    i0 = i1;
    v0 = v1;
  }
  return out;
}

/**
 * Per-sample curve through [timeSec, value] breakpoints. `log` interpolates the *logarithm* of the value
 * (pitch glides); `smooth` applies a smoothstep to each segment (no corners). Holds the first/last value
 * outside the range. Evaluated at control rate (see `curveFn`).
 */
export function curve(sr: number, len: number, pts: Pts, o: { log?: boolean; smooth?: boolean } = {}): Float64Array {
  let seg = 0;
  return curveFn(sr, len, (t) => {
    while (seg < pts.length - 2 && t >= pts[seg + 1]![0]) seg++;
    const [t0, v0] = pts[seg]!;
    const [t1, v1] = pts[Math.min(seg + 1, pts.length - 1)]!;
    let u = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 1;
    if (o.smooth) u = u * u * (3 - 2 * u);
    return o.log ? v0 * Math.pow(v1 / v0, u) : v0 + (v1 - v0) * u;
  });
}

/** Linear attack then exponential decay: `tau` is the 1/e time. Length = `seconds`. */
export function percEnv(sr: number, seconds: number, attack: number, tau: number): Float32Array {
  const len = Math.max(1, Math.round(seconds * sr));
  const env = new Float32Array(len);
  const na = Math.max(1, Math.round(attack * sr));
  const d = Math.exp(-1 / (tau * sr));
  let g = 1;
  for (let i = 0; i < len; i++) {
    env[i] = (i < na ? i / na : 1) * g;
    g *= d;
  }
  return env;
}

/**
 * Gate envelope: raised-cosine attack, optional slow droop (`droop` = 1/e time of the sustain; 0 = flat),
 * raised-cosine release that lands exactly on zero. Length = on + rel.
 */
export function gateEnv(sr: number, on: number, rel: number, attack: number, droop = 0): Float32Array {
  const nOn = Math.round(on * sr);
  const nRel = Math.max(1, Math.round(rel * sr));
  const len = nOn + nRel;
  const env = new Float32Array(len);
  const na = Math.max(1, Math.round(attack * sr));
  let sus = 1;
  const d = droop > 0 ? Math.exp(-1 / (droop * sr)) : 1;
  for (let i = 0; i < nOn; i++) {
    env[i] = (i < na ? 0.5 - 0.5 * Math.cos((Math.PI * i) / na) : 1) * sus;
    sus *= d;
  }
  for (let i = 0; i < nRel; i++) env[i + nOn] = sus * (0.5 + 0.5 * Math.cos((Math.PI * i) / nRel));
  return env;
}

/**
 * Multiply `buf` by `env` (and zero whatever lies beyond the envelope). The last 3 ms of the enveloped
 * range get a linear fade so a voice that is cut off while still ringing can never click.
 */
export function applyEnv(buf: Float32Array, env: ArrayLike<number>, gain = 1): Float32Array {
  const n = Math.min(buf.length, env.length);
  for (let i = 0; i < n; i++) buf[i] = buf[i]! * env[i]! * gain;
  for (let i = n; i < buf.length; i++) buf[i] = 0;
  const nf = Math.min(n >> 2, 144); // ~3 ms at 48 kHz (never more than a quarter of a very short voice)
  for (let k = 0; k < nf; k++) buf[n - 1 - k] = buf[n - 1 - k]! * (k / nf);
  return buf;
}

/** Linear fade over the last `sec` seconds of a voice (so truncating a still-ringing voice never clicks). */
export function fadeTail(buf: Float32Array, sr: number, sec: number): Float32Array {
  const nf = Math.min(buf.length, Math.max(1, Math.round(sec * sr)));
  for (let k = 0; k < nf; k++) buf[buf.length - 1 - k] = buf[buf.length - 1 - k]! * (k / nf);
  return buf;
}

function attackRamp(buf: Float32Array, sr: number, attack: number): void {
  const na = Math.min(buf.length, Math.round(attack * sr));
  for (let i = 0; i < na; i++) buf[i] = buf[i]! * (0.5 - 0.5 * Math.cos((Math.PI * i) / na));
}

// ---------------------------------------------------------------------------------------------------
// Voices
// ---------------------------------------------------------------------------------------------------

export interface BellPartial { ratio: number; amp: number; t60: number; ph?: number }

/**
 * Additive bell / marimba voice: each partial is a damped complex rotator (exact exponential decay, no
 * per-sample transcendental). Partials at or above `maxHz` are skipped, so nothing can alias.
 */
export function bellTone(
  sr: number, f0: number, seconds: number, partials: readonly BellPartial[],
  o: { attack?: number; cents?: number; maxHz?: number; t60Scale?: number; ampScale?: number } = {},
): Float32Array {
  const len = Math.max(1, Math.round(seconds * sr));
  const out = new Float32Array(len);
  const det = cents(o.cents ?? 0);
  const maxHz = o.maxHz ?? sr * 0.42;
  const tScale = o.t60Scale ?? 1;
  const aScale = o.ampScale ?? 1;
  for (const p of partials) {
    const f = f0 * p.ratio * det;
    if (f >= maxHz) continue;
    const w = (TAU * f) / sr;
    const rr = Math.exp(-LN1000 / (p.t60 * tScale * sr));
    const c = rr * Math.cos(w);
    const s = rr * Math.sin(w);
    const ph = p.ph ?? 0;
    let re = p.amp * aScale * Math.cos(ph);
    let im = p.amp * aScale * Math.sin(ph);
    for (let i = 0; i < len; i++) {
      out[i] = out[i]! + im;
      const nr = re * c - im * s;
      im = re * s + im * c;
      re = nr;
    }
  }
  attackRamp(out, sr, o.attack ?? 0.0015);
  return fadeTail(out, sr, 0.006);
}

/**
 * Two-operator FM voice (sine carrier, sine modulator). `freq` may be a constant or a per-sample Hz curve.
 * Modulation index decays with `indexTau`, amplitude with `ampTau` (both 1/e times; 0 = no decay).
 * The index is clamped so that sideband k = index+2 stays below 0.46*sr.
 */
export function fmTone(
  sr: number, freq: number | ArrayLike<number>, seconds: number,
  o: { ratio: number; index: number; indexTau: number; ampTau: number; attack?: number; cents?: number },
): Float32Array {
  const len = Math.max(1, Math.round(seconds * sr));
  const out = new Float32Array(len);
  const det = cents(o.cents ?? 0);
  const fTop = (typeof freq === 'number' ? freq : maxOf(freq, len)) * det;
  // sideband k has weight J_k(index): significant out to k ~ index + 2, so keep fc + (index + 2) * fm under 0.46 sr
  const idxMax = Math.max(0, (0.46 * sr - fTop) / (o.ratio * Math.max(1, fTop)) - 2);
  let idx = Math.min(o.index, idxMax) / TAU;
  const idxD = o.indexTau > 0 ? Math.exp(-1 / (o.indexTau * sr)) : 1;
  const ampD = o.ampTau > 0 ? Math.exp(-1 / (o.ampTau * sr)) : 1;
  let amp = 1, pc = 0, pm = 0;
  for (let i = 0; i < len; i++) {
    const f = (typeof freq === 'number' ? freq : freq[i]!) * det;
    out[i] = amp * sinCyc(pc + idx * sinCyc(pm));
    pc += f / sr;
    pm += (f * o.ratio) / sr;
    idx *= idxD;
    amp *= ampD;
  }
  attackRamp(out, sr, o.attack ?? 0.0015);
  return fadeTail(out, sr, 0.006);
}

function maxOf(a: ArrayLike<number>, len: number): number {
  let m = 0;
  for (let i = 0; i < len; i += 16) if (a[i]! > m) m = a[i]!;
  return m;
}

/** Plain table sine with optional extra harmonic weights (h2, h3 ...) for soft UI blips. Freq constant or curve. */
export function sineStack(
  sr: number, freq: number | ArrayLike<number>, seconds: number, harmonics: readonly number[] = [1],
): Float32Array {
  const len = Math.max(1, Math.round(seconds * sr));
  const out = new Float32Array(len);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const f = typeof freq === 'number' ? freq : freq[i]!;
    let s = 0;
    for (let h = 0; h < harmonics.length; h++) s += harmonics[h]! * sinCyc(ph * (h + 1));
    out[i] = s;
    ph += f / sr;
    if (ph > 1e6) ph -= 1e6;
  }
  return out;
}

/**
 * PolyBLEP sawtooth in [-1, 1]. `freq` is a constant or per-sample Hz; `mul` an optional per-sample pitch
 * multiplier that is treated as 1.0 beyond its own length (so a short scoop array is enough).
 */
export function sawBlep(
  sr: number, len: number, freq: number | ArrayLike<number>,
  o: { cents?: number; mul?: ArrayLike<number>; phase?: number } = {},
): Float32Array {
  const out = new Float32Array(len);
  const det = cents(o.cents ?? 0);
  let t = o.phase ?? 0;
  let i = 0;
  const ml = o.mul ? Math.min(len, o.mul.length) : 0;
  if (typeof freq !== 'number' || ml > 0) {
    const end = typeof freq === 'number' ? ml : len;
    for (; i < end; i++) {
      let f = (typeof freq === 'number' ? freq : freq[i]!) * det;
      if (i < ml) f *= o.mul![i]!;
      const dt = Math.min(0.45, f / sr);
      let y = 2 * t - 1;
      if (t < dt) { const x = t / dt; y -= x + x - x * x - 1; } else if (t > 1 - dt) { const x = (t - 1) / dt; y -= x * x + x + x + 1; }
      out[i] = y;
      t += dt;
      if (t >= 1) t -= 1;
    }
  }
  if (typeof freq === 'number') {
    const dt = Math.min(0.45, (freq * det) / sr);
    for (; i < len; i++) {
      let y = 2 * t - 1;
      if (t < dt) { const x = t / dt; y -= x + x - x * x - 1; } else if (t > 1 - dt) { const x = (t - 1) / dt; y -= x * x + x + x + 1; }
      out[i] = y;
      t += dt;
      if (t >= 1) t -= 1;
    }
  }
  return out;
}

/** PolyBLEP pulse / square (DC removed). Same `freq` / `mul` rules as `sawBlep`. */
export function pulseBlep(
  sr: number, len: number, freq: number | ArrayLike<number>, width = 0.5,
  o: { cents?: number; mul?: ArrayLike<number>; phase?: number } = {},
): Float32Array {
  const out = new Float32Array(len);
  const det = cents(o.cents ?? 0);
  const dc = 2 * width - 1;
  let t = o.phase ?? 0;
  let i = 0;
  const ml = o.mul ? Math.min(len, o.mul.length) : 0;
  const step = (dt: number): number => {
    let y = t < width ? 1 : -1;
    if (t < dt) { const x = t / dt; y += x + x - x * x - 1; } else if (t > 1 - dt) { const x = (t - 1) / dt; y += x * x + x + x + 1; }
    let t2 = t - width;
    if (t2 < 0) t2 += 1;
    if (t2 < dt) { const x = t2 / dt; y -= x + x - x * x - 1; } else if (t2 > 1 - dt) { const x = (t2 - 1) / dt; y -= x * x + x + x + 1; }
    t += dt;
    if (t >= 1) t -= 1;
    return y - dc;
  };
  if (typeof freq !== 'number' || ml > 0) {
    const end = typeof freq === 'number' ? ml : len;
    for (; i < end; i++) {
      let f = (typeof freq === 'number' ? freq : freq[i]!) * det;
      if (i < ml) f *= o.mul![i]!;
      out[i] = step(Math.min(0.45, f / sr));
    }
  }
  if (typeof freq === 'number') {
    const dt = Math.min(0.45, (freq * det) / sr);
    for (; i < len; i++) out[i] = step(dt);
  }
  return out;
}

/** White noise burst from a seeded Rng. */
export function noise(len: number, rng: Rng): Float32Array {
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = rng.bi();
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------------

/** In-place biquad with a time-varying cutoff (coefficients refreshed every `block` samples). */
export function sweepFilter(
  buf: Float32Array, sr: number, type: BiquadType, cutoffAt: (i: number) => number,
  q = 0.7071, gainDb = 0, block = 32,
): Float32Array {
  const bq = new Biquad();
  for (let i = 0; i < buf.length; i += block) {
    bq.set(type, sr, cutoffAt(i), q, gainDb);
    const end = Math.min(buf.length, i + block);
    for (let k = i; k < end; k++) buf[k] = bq.process(buf[k]!);
  }
  return buf;
}

export function filt(buf: Float32Array, sr: number, type: BiquadType, f: number, q = 0.7071, gainDb = 0): Float32Array {
  return new Biquad().set(type, sr, f, q, gainDb).run(buf);
}

/** In-place soft saturation: y = softClip(x * drive) / softClip(drive) so full-scale input stays ~1. */
export function saturate(buf: Float32Array, drive: number): Float32Array {
  const norm = 1 / softClip3(drive);
  for (let i = 0; i < buf.length; i++) buf[i] = softClip3(buf[i]! * drive) * norm;
  return buf;
}
const softClip3 = (x: number): number => (x > 3 ? 1 : x < -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x));

// ---------------------------------------------------------------------------------------------------
// Brass-synth chord voice
// ---------------------------------------------------------------------------------------------------

export interface BrassOpts {
  attack?: number;
  /** total spread between the detuned saws of one note, in cents */
  spread?: number;
  saws?: number;
  /** level of a pure sine one octave below the lowest note (0 = none) */
  sub?: number;
  cutoffStart?: number;
  cutoffPeak?: number;
  cutoffSus?: number;
  /** 1/e time of the cutoff falling from peak to sustain */
  cutoffTau?: number;
  q?: number;
  drive?: number;
  /** pitch scoop: start this many cents flat and rise exponentially (time constant scoopTau) */
  scoop?: number;
  scoopTau?: number;
  vibratoHz?: number;
  vibratoCents?: number;
  vibratoDelay?: number;
  droop?: number;
}

/**
 * Detuned-saw brass chord: every note is `saws` PolyBLEP saws spread over `spread` cents, the sum goes
 * through one swept low-pass (the "blat": cutoff starts low, opens to `cutoffPeak`, settles to `cutoffSus`),
 * optional saturation, then a gate envelope. Length = on + rel.
 */
export function brassChord(sr: number, freqs: readonly number[], on: number, rel: number, o: BrassOpts = {}): Float32Array {
  const attack = o.attack ?? 0.015;
  const env = gateEnv(sr, on, rel, attack, o.droop ?? 0);
  const len = env.length;
  const saws = Math.max(1, o.saws ?? 3);
  const spread = o.spread ?? 14;
  const buf = new Float32Array(len);
  let mul: Float64Array | undefined;
  if (o.scoop || o.vibratoCents) {
    // a scoop alone settles to exactly 1.0 after ~7 time constants; vibrato needs the full length
    const mlen = o.vibratoCents ? len : Math.min(len, Math.ceil(7 * (o.scoopTau ?? 0.04) * sr));
    mul = new Float64Array(mlen);
    for (let i = 0; i < mlen; i++) {
      const t = i / sr;
      let c = 0;
      if (o.scoop) c -= o.scoop * Math.exp(-t / (o.scoopTau ?? 0.04));
      if (o.vibratoCents) c += o.vibratoCents * sinCyc((o.vibratoHz ?? 5.5) * t) * smooth01((t - (o.vibratoDelay ?? 0.15)) / 0.2);
      mul[i] = cents(c);
    }
  }
  const norm = 1 / (saws * Math.sqrt(freqs.length));
  for (const f of freqs) {
    for (let s = 0; s < saws; s++) {
      const c = saws === 1 ? 0 : (s / (saws - 1) - 0.5) * spread;
      const saw = sawBlep(sr, len, f, { cents: c, mul, phase: 0.02 * s }); // in phase at the onset: punchy stab
      for (let i = 0; i < len; i++) buf[i] = buf[i]! + saw[i]! * norm;
    }
  }
  if (o.sub) {
    const sub = sineStack(sr, Math.min(...freqs) / 2, len / sr);
    for (let i = 0; i < len; i++) buf[i] = buf[i]! + sub[i]! * o.sub;
  }
  const cs = o.cutoffStart ?? 500;
  const cp = o.cutoffPeak ?? 5000;
  const cu = o.cutoffSus ?? 2200;
  const ct = o.cutoffTau ?? 0.12;
  const rise = Math.max(0.004, attack * 1.2);
  sweepFilter(buf, sr, 'lowpass', (i) => {
    const t = i / sr;
    const open = 1 - Math.exp(-t / rise);
    const base = cu + (cp - cu) * Math.exp(-t / ct);
    return Math.min(sr * 0.45, cs + (base - cs) * open);
  }, o.q ?? 0.9);
  if (o.drive) saturate(buf, o.drive);
  return applyEnv(buf, env);
}

const smooth01 = (x: number): number => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------------------------------------------
// Stereo bus + finishing
// ---------------------------------------------------------------------------------------------------

/** Stereo accumulator with an equal-power pan law. */
export class Bus {
  readonly l: Float32Array;
  readonly r: Float32Array;
  constructor(readonly n: number) { this.l = new Float32Array(n); this.r = new Float32Array(n); }

  /** pan in [-1 (left), +1 (right)]. */
  add(src: ArrayLike<number>, offset = 0, gain = 1, pan = 0): void {
    const th = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
    const gl = Math.cos(th) * gain * Math.SQRT2;
    const gr = Math.sin(th) * gain * Math.SQRT2;
    const a = Math.max(0, offset);
    const b = Math.min(this.n, offset + src.length);
    for (let i = a; i < b; i++) {
      const v = src[i - offset]!;
      this.l[i] = this.l[i]! + v * gl;
      this.r[i] = this.r[i]! + v * gr;
    }
  }

  addLR(l: ArrayLike<number>, r: ArrayLike<number>, offset = 0, gain = 1): void {
    const a = Math.max(0, offset);
    const b = Math.min(this.n, offset + l.length);
    for (let i = a; i < b; i++) {
      this.l[i] = this.l[i]! + l[i - offset]! * gain;
      this.r[i] = this.r[i]! + r[i - offset]! * gain;
    }
  }

  /** (L+R)/2 as a fresh mono buffer. */
  mono(): Float32Array {
    const m = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) m[i] = 0.5 * (this.l[i]! + this.r[i]!);
    return m;
  }
}

/**
 * Chorus-style widener: mono in, stereo out. Two slowly modulated short delays (opposite LFO phase) are
 * mixed under the dry signal. `mix` is the level of the modulated copy in each channel.
 */
export function widen(
  mono: Float32Array, sr: number,
  o: { baseMs?: number; depthMs?: number; rateHz?: number; mix?: number } = {},
): [Float32Array, Float32Array] {
  const baseMs = o.baseMs ?? 14, depthMs = o.depthMs ?? 3, rate = o.rateHz ?? 0.7, mix = o.mix ?? 0.45;
  const n = mono.length;
  const l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const dl = ((baseMs + depthMs * sinCyc(rate * t)) * sr) / 1000;
    const dr = ((baseMs * 1.13 + depthMs * sinCyc(rate * t + 0.5)) * sr) / 1000;
    l[i] = mono[i]! * (1 - 0.5 * mix) + mix * tap(mono, i - dl);
    r[i] = mono[i]! * (1 - 0.5 * mix) + mix * tap(mono, i - dr);
  }
  return [l, r];
}

function tap(x: Float32Array, pos: number): number {
  if (pos < 0) return 0;
  const i = pos | 0;
  const f = pos - i;
  const a = x[i]!;
  return a + ((i + 1 < x.length ? x[i + 1]! : 0) - a) * f;
}

/** Scatter short bright bell grains (random time / pitch / pan) over [t0, t1]. */
export function sparkle(
  bus: Bus, sr: number, rng: Rng, t0: number, t1: number, count: number,
  fLo: number, fHi: number, gain: number, tau = 0.03, dense = 1,
): void {
  for (let k = 0; k < count; k++) {
    const u = Math.pow(rng.next(), 1 / dense); // dense > 1 pushes grains toward t1
    const t = t0 + (t1 - t0) * u;
    const f = fLo * Math.pow(fHi / fLo, rng.next());
    const dur = tau * 7;
    const g = bellTone(sr, f, dur, [{ ratio: 1, amp: 1, t60: tau * 6.9 }, { ratio: 2.76, amp: 0.25, t60: tau * 3 }], { attack: 0.0008, maxHz: 11500 });
    bus.add(g, Math.round(t * sr), gain * (0.5 + 0.5 * rng.next()), rng.bi() * 0.8);
  }
}

export interface FinishOpts {
  /** target peak, default 0.85 */
  peak?: number;
  /** seconds of linear fade at the very end (>= 0.002), default 0.004 */
  fadeOut?: number;
}

/** Pad/trim to exactly `n`, strip DC, scrub non-finite, normalise the peak, fade the edges. */
export function finish(sr: number, n: number, chans: Float32Array[], o: FinishOpts = {}): RenderedSound {
  const out = chans.map((c) => {
    const b = new Float32Array(n);
    b.set(c.length > n ? c.subarray(0, n) : c);
    for (let i = 0; i < n; i++) if (!Number.isFinite(b[i]!)) b[i] = 0;
    return b;
  });
  for (const b of out) {
    let mean = 0;
    for (let i = 0; i < n; i++) mean += b[i]!;
    mean /= n;
    for (let i = 0; i < n; i++) b[i] = b[i]! - mean;
  }
  normalizePeak(out, o.peak ?? 0.85);
  for (const b of out) fadeEdges(b, sr, 0.002, Math.max(0.002, o.fadeOut ?? 0.004));
  return { sampleRate: sr, channels: out };
}

/** Recipe factory: render(sr) produces exactly round(seconds * sr) frames. */
export const sampleCount = (sr: number, seconds: number): number => Math.max(1, Math.round(seconds * sr));
