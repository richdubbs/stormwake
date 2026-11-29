/**
 * Building blocks for the physical / noise-based sample recipes (physical*.ts). Pure, deterministic
 * (every random choice comes from a seeded `Rng`), allocation-light, Node + browser safe.
 *
 * Vocabulary
 *  - "layer"  : a mono Float32Array that one part of a sound (sub body, mid body, crack, tail ...)
 *               is rendered into; layers are mixed with `addInto`.
 *  - "grain"  : a very short damped sine / bubble / click added at a sample position (sparks, debris,
 *               rain, droplets). Grains can wrap around the end of the buffer for seamless loops.
 *  - "circular filter": run a filter over the last 0.5 s first so its state is the steady state of a
 *               *periodic* input; the result then loops with no seam and no crossfade (no level dip).
 */
import { Biquad, PinkNoise, Rng, TAU, clamp, fadeEdges, normalizePeak, softClip } from '../dsp';
import type { RenderedSound } from './types';
import type { BiquadType } from '../dsp';

export const nSamples = (sr: number, seconds: number): number => Math.max(1, Math.round(seconds * sr));

/* ------------------------------------------------------------------------------------------------
 * Noise sources
 * ---------------------------------------------------------------------------------------------- */

export function white(rng: Rng, n: number): Float32Array {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = rng.bi();
  return b;
}

export function pink(rng: Rng, n: number): Float32Array {
  const p = new PinkNoise();
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = p.next(rng.bi());
  return b;
}

/** Leaky-integrated white noise (about -6 dB/oct): heavy low-end rumble source. */
export function brown(rng: Rng, n: number, leak = 0.998): Float32Array {
  const b = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) { y = y * leak + rng.bi() * 0.05; b[i] = y; }
  return b;
}

export function rmsAll(buf: Float32Array): number {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i]! * buf[i]!;
  return Math.sqrt(s / Math.max(1, buf.length));
}

/** Scale in place so the RMS equals `target`. */
export function normRms(buf: Float32Array, target = 1): Float32Array {
  const r = rmsAll(buf);
  if (r > 1e-12) { const g = target / r; for (let i = 0; i < buf.length; i++) buf[i]! *= g; }
  return buf;
}

export function scale(buf: Float32Array, g: number): Float32Array {
  for (let i = 0; i < buf.length; i++) buf[i]! *= g;
  return buf;
}

/* ------------------------------------------------------------------------------------------------
 * Filters
 * ---------------------------------------------------------------------------------------------- */

/** In-place biquad. */
export function biq(buf: Float32Array, type: BiquadType, sr: number, f: number, q = 0.7071): Float32Array {
  return new Biquad().set(type, sr, f, q).run(buf);
}
/** 4th-order Butterworth low-pass (24 dB/oct), in place. */
export function lp4(buf: Float32Array, sr: number, f: number): Float32Array {
  biq(buf, 'lowpass', sr, f, 0.5412);
  return biq(buf, 'lowpass', sr, f, 1.3066);
}
/** 4th-order Butterworth high-pass, in place. */
export function hp4(buf: Float32Array, sr: number, f: number): Float32Array {
  biq(buf, 'highpass', sr, f, 0.5412);
  return biq(buf, 'highpass', sr, f, 1.3066);
}
/** Band-limit in place: 2nd-order HP at `lo` then 2nd-order LP at `hi`. */
export function bandLimit(buf: Float32Array, sr: number, lo: number, hi: number): Float32Array {
  if (lo > 0) biq(buf, 'highpass', sr, lo, 0.7071);
  if (hi > 0) biq(buf, 'lowpass', sr, hi, 0.7071);
  return buf;
}

/** Biquad that is run twice over a periodic buffer (warm-up on its last 0.5 s) so it loops seamlessly. */
export function biqCirc(buf: Float32Array, type: BiquadType, sr: number, f: number, q = 0.7071): Float32Array {
  const fl = new Biquad().set(type, sr, f, q);
  const m = Math.min(buf.length, Math.round(0.5 * sr));
  fl.run(buf.slice(buf.length - m));
  return fl.run(buf);
}
export function lp4Circ(buf: Float32Array, sr: number, f: number): Float32Array {
  biqCirc(buf, 'lowpass', sr, f, 0.5412);
  return biqCirc(buf, 'lowpass', sr, f, 1.3066);
}
export function hp4Circ(buf: Float32Array, sr: number, f: number): Float32Array {
  biqCirc(buf, 'highpass', sr, f, 0.5412);
  return biqCirc(buf, 'highpass', sr, f, 1.3066);
}
export function pinkCirc(rng: Rng, n: number, sr: number): Float32Array {
  const p = new PinkNoise();
  const w = white(rng, n);
  const m = Math.min(n, Math.round(0.5 * sr));
  for (let i = n - m; i < n; i++) p.next(w[i]!);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = p.next(w[i]!);
  return out;
}

export type SweepMode = 'lp' | 'bp' | 'hp';

/**
 * Time-varying state-variable filter (TPT, stable under fast modulation). `fc(t)` and `q(t)` are
 * evaluated every `step` samples (t in seconds). `bp` is the constant-peak-gain band-pass. With
 * `circular` the last 0.5 s are processed first so periodic input -> periodic output (loops).
 */
export function sweepFilter(
  src: Float32Array, sr: number, mode: SweepMode,
  fc: (t: number) => number, q: number | ((t: number) => number),
  opts: { step?: number; circular?: boolean } = {},
): Float32Array {
  const n = src.length;
  const step = opts.step ?? 16;
  const out = new Float32Array(n);
  let ic1 = 0, ic2 = 0;
  let a1 = 0, a2 = 0, a3 = 0, k = 1;
  const run = (from: number, to: number, write: boolean): void => {
    for (let i = from; i < to; i++) {
      if (((i - from) % step) === 0 || i === from) {
        const t = i / sr;
        const f = clamp(fc(t), 10, sr * 0.45);
        const qq = clamp(typeof q === 'number' ? q : q(t), 0.2, 80);
        const g = Math.tan(Math.PI * f / sr);
        k = 1 / qq;
        a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
      }
      const x = src[i]!;
      const v3 = x - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
      if (write) out[i] = mode === 'lp' ? v2 : mode === 'bp' ? k * v1 : x - k * v1 - v2;
    }
  };
  if (opts.circular) run(Math.max(0, n - Math.round(0.5 * sr)), n, false);
  run(0, n, true);
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Envelopes and tone generators
 * ---------------------------------------------------------------------------------------------- */

/** Silence before `at`, raised-cosine attack, optional hold, then exponential decay (time constant tau). In place. */
export function shapeExp(buf: Float32Array, sr: number, o: { at?: number; attack?: number; hold?: number; tau: number }): Float32Array {
  const n = buf.length;
  const a0 = Math.round((o.at ?? 0) * sr);
  const na = Math.max(1, Math.round((o.attack ?? 0.002) * sr));
  const nh = Math.round((o.hold ?? 0) * sr);
  const d = Math.exp(-1 / (Math.max(1e-4, o.tau) * sr));
  let g = 1;
  for (let i = 0; i < n; i++) {
    const k = i - a0;
    if (k < 0) { buf[i] = 0; continue; }
    let e: number;
    if (k < na) e = 0.5 - 0.5 * Math.cos(Math.PI * k / na);
    else if (k < na + nh) e = 1;
    else { g *= d; e = g; }
    buf[i]! *= e;
  }
  return buf;
}

/** Multiply in place by f(t seconds). */
export function shapeFn(buf: Float32Array, sr: number, f: (t: number) => number): Float32Array {
  for (let i = 0; i < buf.length; i++) buf[i]! *= f(i / sr);
  return buf;
}

/** Smooth bump 0..1..0 centred at `c` with total width `w` (seconds), raised-cosine. */
export const bump = (t: number, c: number, w: number): number => {
  const u = (t - c) / w;
  return u <= -0.5 || u >= 0.5 ? 0 : 0.5 + 0.5 * Math.cos(2 * Math.PI * u);
};

export interface SubBoomOpts {
  f0: number; f1: number; pitchTau: number; ampTau: number;
  attack?: number; at?: number; drive?: number; gain?: number;
  /** Adds a second, slower swelling partial one octave... (0 = off) fraction of 2nd harmonic for small speakers. */
  harm2?: number;
}
/**
 * Pitch-dropping sine boom (the "chest" of every impact). Frequency f(t)=f1+(f0-f1)exp(-t/pitchTau),
 * amplitude exponential. `drive` > 0 soft-clips the sine so 2nd/3rd harmonics make it audible on small
 * speakers without moving the fundamental out of the sub band.
 */
export function subBoom(n: number, sr: number, o: SubBoomOpts): Float32Array {
  const out = new Float32Array(n);
  const a0 = Math.round((o.at ?? 0) * sr);
  const na = Math.max(1, Math.round((o.attack ?? 0.003) * sr));
  const d = Math.exp(-1 / (o.ampTau * sr));
  const pd = Math.exp(-1 / (o.pitchTau * sr));
  const drive = o.drive ?? 0;
  const norm = drive > 0 ? 1 / softClip(drive) : 1;
  const gain = o.gain ?? 1;
  let amp = 1, df = o.f0 - o.f1, ph = 0;
  for (let i = a0; i < n; i++) {
    const k = i - a0;
    const f = o.f1 + df;
    ph += TAU * f / sr;
    df *= pd;
    const env = (k < na ? 0.5 - 0.5 * Math.cos(Math.PI * k / na) : 1) * amp;
    if (k >= na) amp *= d;
    let s = Math.sin(ph);
    if (o.harm2) s += o.harm2 * Math.sin(2 * ph + 0.6);
    out[i] = (drive > 0 ? softClip(drive * s) * norm : s) * env * gain;
    if (env < 1e-5 && k > na) break;
  }
  return out;
}

/* Fast sine via table (additive banks with continuously gliding partials). */
const TBL = 4096;
const SIN_TBL = (() => {
  const t = new Float32Array(TBL + 1);
  for (let i = 0; i <= TBL; i++) t[i] = Math.sin((TAU * i) / TBL);
  return t;
})();
/** sin(2*pi*cycles) with cycles any real. */
export function tsin(cycles: number): number {
  const x = (cycles - Math.floor(cycles)) * TBL;
  const i = x | 0;
  const f = x - i;
  return SIN_TBL[i]! + (SIN_TBL[i + 1]! - SIN_TBL[i]!) * f;
}

export interface NoiseLayerOpts {
  mode?: SweepMode;
  /** start / end cutoff in Hz (end defaults to start = no sweep) */
  fc0: number; fc1?: number;
  /** log-linear sweep duration, or the time constant when `expSweep` is set */
  sweepT?: number; expSweep?: boolean;
  q?: number | ((t: number) => number);
  at?: number; attack?: number; hold?: number; tau: number;
  gain?: number;
  pinkSrc?: boolean;
}
/**
 * One swept-filter noise layer: white (or pink) noise -> time-varying SVF -> unit RMS -> exponential
 * envelope. The workhorse for whooshes, spray, rumble, blast bodies, washes. `t` for the sweep starts at `at`.
 */
export function noiseLayer(rng: Rng, n: number, sr: number, o: NoiseLayerOpts): Float32Array {
  const src = o.pinkSrc ? pink(rng, n) : white(rng, n);
  const at = o.at ?? 0;
  const f0 = o.fc0, f1 = o.fc1 ?? o.fc0, T = Math.max(1e-3, o.sweepT ?? 1);
  const fc = o.expSweep
    ? (t: number) => f1 + (f0 - f1) * Math.exp(-Math.max(0, t - at) / T)
    : (t: number) => f0 * Math.pow(f1 / f0, clamp((t - at) / T, 0, 1));
  const out = sweepFilter(src, sr, o.mode ?? 'bp', fc, o.q ?? 1);
  normRms(out, o.gain ?? 1);
  return shapeExp(out, sr, { at, attack: o.attack, hold: o.hold, tau: o.tau });
}

/* ------------------------------------------------------------------------------------------------
 * Modal resonators (metal, wood, glass, concrete)
 * ---------------------------------------------------------------------------------------------- */

export interface Mode { f: number; tau: number; amp: number }

/**
 * Excite a bank of two-pole resonators (damped sines) with `excite` and return the sum. Each mode's
 * impulse response is amp*exp(-t/tau)*sin(2 pi f t), so a click excitation rings like a struck body.
 * `extra` samples of ring-out are appended beyond the excitation length. Modes above Nyquist are skipped.
 */
export function modalRing(excite: Float32Array, sr: number, modes: Mode[], outLen = excite.length): Float32Array {
  const out = new Float32Array(outLen);
  const m = Math.min(outLen, excite.length);
  for (const md of modes) {
    if (md.f >= sr * 0.48 || md.amp === 0) continue;
    const th = TAU * md.f / sr;
    const r = Math.exp(-1 / (md.tau * sr));
    const a1 = 2 * r * Math.cos(th), a2 = -r * r;
    const b = md.amp * Math.sin(th);
    let y1 = 0, y2 = 0;
    for (let i = 0; i < outLen; i++) {
      const x = i < m ? excite[i]! : 0;
      const y = b * x + a1 * y1 + a2 * y2;
      y2 = y1; y1 = y;
      out[i]! += y;
    }
  }
  return out;
}

/** Inharmonic partial ratios of a struck free bar / steel plate (irregular on purpose). */
export const BAR_RATIOS = [1, 2.756, 5.404, 8.933, 13.344, 18.638, 24.812];
export const PLATE_RATIOS = [1, 1.593, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 4.064, 4.357, 5.127, 5.618];
export const CHAOS_RATIOS = [1, 1.47, 2.09, 2.56, 3.34, 3.97, 4.82, 5.71, 6.93, 8.4, 9.7, 11.6];

/**
 * Build a mode list from a base frequency and ratio set. Amplitude falls as `ampFall^j`, damping
 * grows with mode number (high modes die first, like real metal): tau_j = tau0 / (1 + damp*j).
 */
export function buildModes(rng: Rng, base: number, ratios: number[], tau0: number, o: { count?: number; ampFall?: number; damp?: number; detune?: number } = {}): Mode[] {
  const count = Math.min(o.count ?? ratios.length, ratios.length);
  const modes: Mode[] = [];
  for (let j = 0; j < count; j++) {
    const jitter = 1 + (rng.next() - 0.5) * 2 * (o.detune ?? 0.012);
    modes.push({
      f: base * ratios[j]! * jitter,
      tau: tau0 / (1 + (o.damp ?? 0.55) * j),
      amp: Math.pow(o.ampFall ?? 0.8, j) * (0.7 + 0.6 * rng.next()),
    });
  }
  return modes;
}

/* ------------------------------------------------------------------------------------------------
 * Grains: pings, bubbles, ticks (all optionally wrap-around for loops)
 * ---------------------------------------------------------------------------------------------- */

/** Damped sine (phasor recurrence, no trig per sample). `at` in samples. */
export function addPing(out: Float32Array, at: number, freq: number, tau: number, amp: number, sr: number, phase = 0, wrap = false): void {
  const n = out.length;
  const w = TAU * freq / sr;
  const c = Math.cos(w), s = Math.sin(w);
  const d = Math.exp(-1 / (tau * sr));
  let re = Math.cos(phase) * amp, im = Math.sin(phase) * amp;
  const len = Math.min(n, Math.ceil(tau * sr * 7));
  let j = Math.round(at);
  for (let k = 0; k < len; k++, j++) {
    if (j >= n) { if (!wrap) return; j -= n; }
    else if (j < 0) continue;
    out[j]! += im;
    const nre = (re * c - im * s) * d;
    im = (re * s + im * c) * d;
    re = nre;
  }
}

/** Bubble: damped sine whose pitch rises by `rise` (fraction) over its life, like a water droplet. */
export function addBubble(out: Float32Array, at: number, f0: number, rise: number, tau: number, amp: number, sr: number, wrap = false): void {
  const n = out.length;
  const d = Math.exp(-1 / (tau * sr));
  const dr = Math.exp(-1 / (tau * sr * 0.8));
  const len = Math.min(n, Math.ceil(tau * sr * 5.5));
  const w0 = f0 / sr;
  let ph = 0, a = amp, er = 1;
  let j = Math.round(at);
  for (let k = 0; k < len; k++, j++) {
    er *= dr; a *= d;
    ph += w0 * (1 + rise * (1 - er));
    if (j >= n) { if (!wrap) return; j -= n; }
    else if (j < 0) continue;
    out[j]! += tsin(ph) * a;
  }
}

/** A click: a few samples of differentiated white noise with an exponential decay (very bright). */
export function addTick(out: Float32Array, rng: Rng, at: number, amp: number, lenSamples: number, wrap = false): void {
  const n = out.length;
  let prev = 0;
  let j = Math.round(at);
  for (let k = 0; k < lenSamples; k++, j++) {
    if (j >= n) { if (!wrap) return; j -= n; }
    else if (j < 0) continue;
    const v = rng.bi();
    out[j]! += amp * (v - prev * 0.85) * Math.exp(-3 * k / lenSamples);
    prev = v;
  }
}

/** Non-homogeneous Poisson event times on [t0, t1) by thinning. `rate(t)` events/s, bounded by maxRate. */
export function poissonTimes(rng: Rng, t0: number, t1: number, rate: (t: number) => number, maxRate: number): number[] {
  const out: number[] = [];
  let t = t0;
  for (;;) {
    t += -Math.log(1 - rng.next()) / maxRate;
    if (t >= t1) break;
    if (rng.next() * maxRate <= rate(t)) out.push(t);
  }
  return out;
}

export interface CrackleOpts {
  t0: number; t1: number;
  /** events / second at time t */
  rate: (t: number) => number; maxRate: number;
  fLo: number; fHi: number;
  /** ring time constant range (seconds) */
  tauLo: number; tauHi: number;
  /** amplitude at time t (before the heavy-tailed random scale) */
  amp: (t: number) => number;
  /** exponent of the random amplitude distribution (higher = sparser loud events) */
  skew?: number;
}
/**
 * Sparse-impulse crackle: every event is a short ring at a random frequency (like a spark / debris
 * chip through a resonant filter) with a heavy-tailed random amplitude. Returns the layer.
 */
export function crackle(rng: Rng, n: number, sr: number, o: CrackleOpts, wrap = false): Float32Array {
  const out = new Float32Array(n);
  addCrackle(out, rng, sr, o, wrap);
  return out;
}
export function addCrackle(out: Float32Array, rng: Rng, sr: number, o: CrackleOpts, wrap = false): void {
  const times = poissonTimes(rng, o.t0, o.t1, o.rate, o.maxRate);
  const skew = o.skew ?? 3;
  for (const t of times) {
    const f = o.fLo * Math.pow(o.fHi / o.fLo, rng.next());
    const tau = o.tauLo + (o.tauHi - o.tauLo) * rng.next();
    const a = o.amp(t) * Math.pow(rng.next(), skew) * (rng.next() < 0.5 ? -1 : 1);
    addPing(out, t * sr, f, tau, a, sr, rng.next() * TAU, wrap);
    if (rng.next() < 0.5) addTick(out, rng, t * sr, a * 0.6, 4, wrap);
  }
}

export interface DropletOpts {
  t0: number; t1: number; count: number;
  /** time constant of the density decay (0 = uniform) */
  densityTau?: number;
  fLo: number; fHi: number;
  tauLo: number; tauHi: number;
  amp: number;
  /** pitch rise of the bubble (fraction) */
  rise?: number;
  /** amplitude decays with time constant ampTau (0 = flat) */
  ampTau?: number;
}
/**
 * Cascading water droplets: bubble pings with random pitch/size, density decaying over [t0,t1).
 * Writes into `outs` (1 or 2 buffers); with two buffers each droplet gets a random pan.
 */
export function addDroplets(outs: Float32Array[], rng: Rng, sr: number, o: DropletOpts): void {
  const span = o.t1 - o.t0;
  for (let i = 0; i < o.count; i++) {
    // density ~ exp(-t/tau) by inverse-CDF sampling on the truncated range
    let u = rng.next();
    let t: number;
    if (o.densityTau && o.densityTau > 0) {
      const e = 1 - Math.exp(-span / o.densityTau);
      t = -o.densityTau * Math.log(1 - u * e);
    } else t = u * span;
    t += o.t0;
    u = rng.next();
    // bigger drops are rarer and lower-pitched
    const f = o.fLo * Math.pow(o.fHi / o.fLo, Math.pow(u, 0.6));
    const size = Math.log(o.fHi / f) / Math.log(o.fHi / o.fLo); // 1 = biggest
    const tau = o.tauLo + (o.tauHi - o.tauLo) * size * (0.6 + 0.4 * rng.next());
    const a = o.amp * (0.25 + 0.75 * rng.next() * rng.next() + 0.6 * size * rng.next()) * (o.ampTau ? Math.exp(-(t - o.t0) / o.ampTau) : 1);
    if (outs.length === 1) addBubble(outs[0]!, t * sr, f, o.rise ?? 0.5, tau, a, sr);
    else {
      const p = rng.bi();
      const [gl, gr] = panGains(p);
      addBubble(outs[0]!, t * sr, f, o.rise ?? 0.5, tau, a * gl, sr);
      addBubble(outs[1]!, t * sr, f, o.rise ?? 0.5, tau, a * gr, sr);
    }
  }
}

/* ------------------------------------------------------------------------------------------------
 * Stereo tools
 * ---------------------------------------------------------------------------------------------- */

/** Equal-power pan, p in [-1 (left), +1 (right)] -> [gainL, gainR]. */
export function panGains(p: number): [number, number] {
  const a = (clamp(p, -1, 1) + 1) * Math.PI / 4;
  return [Math.cos(a), Math.sin(a)];
}

/** Add `mono` into L/R with a time-varying pan p(t) (equal power). */
export function panInto(L: Float32Array, R: Float32Array, mono: Float32Array, sr: number, pan: number | ((t: number) => number), gain = 1, offset = 0): void {
  const n = Math.min(L.length, mono.length + offset);
  for (let i = Math.max(0, offset); i < n; i++) {
    const p = typeof pan === 'number' ? pan : pan(i / sr);
    const a = (clamp(p, -1, 1) + 1) * Math.PI / 4;
    const x = mono[i - offset]! * gain;
    L[i]! += x * Math.cos(a);
    R[i]! += x * Math.sin(a);
  }
}

/** Short delay (samples, can be fractional-rounded) copy: returns a new buffer delayed by `d` samples. */
export function delayed(buf: Float32Array, d: number): Float32Array {
  const out = new Float32Array(buf.length);
  const k = Math.round(d);
  for (let i = k; i < buf.length; i++) out[i] = buf[i - k]!;
  return out;
}

/** Pearson correlation of two equal-length buffers over [from, to). */
export function correlation(a: ArrayLike<number>, b: ArrayLike<number>, from = 0, to = Math.min(a.length, b.length)): number {
  let sab = 0, saa = 0, sbb = 0;
  for (let i = from; i < to; i++) { sab += a[i]! * b[i]!; saa += a[i]! * a[i]!; sbb += b[i]! * b[i]!; }
  return sab / Math.sqrt(Math.max(1e-30, saa * sbb));
}

export interface RollingEchoOpts {
  /** seconds between taps */
  delay: number;
  repeats: number;
  /** gain per tap (tap k has feedback^k) */
  feedback: number;
  /** first tap low-pass (Hz); each further tap multiplies it by `lpFall` -> echoes get darker */
  lp0: number; lpFall: number;
  /** share of every tap that also lands on the opposite side (0 = hard ping-pong) */
  bleed?: number;
  /** pan of the dry signal: -1..1 */
  dryPan?: number;
  /** level of the dry signal in the output (default 1; 0 = echoes only) */
  dryGain?: number;
  /** random timing jitter of the taps (seconds) */
  jitter?: number;
  rng?: Rng;
}
/**
 * Ping-pong echo that gets progressively darker (each tap goes through a longer low-pass cascade
 * than the previous one) and alternates sides. Returns [L, R] of length dry.length + delay*repeats.
 */
export function rollingEcho(dry: Float32Array, sr: number, o: RollingEchoOpts): [Float32Array, Float32Array] {
  const n = dry.length + Math.round((o.delay + (o.jitter ?? 0)) * sr * o.repeats) + 1;
  const L = new Float32Array(n), R = new Float32Array(n);
  const [dl, dr] = panGains(o.dryPan ?? 0);
  const dg = o.dryGain ?? 1;
  for (let i = 0; i < dry.length; i++) { L[i] = dry[i]! * dl * dg; R[i] = dry[i]! * dr * dg; }
  const bleed = o.bleed ?? 0.25;
  let g = 1, fc = o.lp0;
  const tmp = new Float32Array(dry.length);
  for (let k = 1; k <= o.repeats; k++) {
    g *= o.feedback; fc *= k === 1 ? 1 : o.lpFall;
    tmp.set(dry);
    biq(tmp, 'lowpass', sr, fc, 0.6);
    biq(tmp, 'lowpass', sr, fc * 0.9, 0.6);
    const jit = o.rng && o.jitter ? o.rng.bi() * o.jitter : 0;
    const off = Math.round((k * o.delay + jit) * sr);
    const toRight = k % 2 === 1;
    const main = toRight ? R : L, other = toRight ? L : R;
    for (let i = 0; i < tmp.length && i + off < n; i++) {
      const v = tmp[i]! * g;
      main[i + off]! += v;
      other[i + off]! += v * bleed;
    }
  }
  return [L, R];
}

/* ------------------------------------------------------------------------------------------------
 * Slow modulation sources
 * ---------------------------------------------------------------------------------------------- */

/**
 * Smooth random modulation, zero mean, unit variance, band-limited to about `fc` Hz and *periodic*
 * over the buffer (so it can modulate loops). Generated at a control rate and linearly interpolated.
 */
export function slowNoise(rng: Rng, n: number, sr: number, fc: number, periodic = true): Float32Array {
  const rate = Math.max(20, fc * 12);
  const m = Math.max(8, Math.round(n / sr * rate));
  const c = new Float64Array(m);
  for (let i = 0; i < m; i++) c[i] = rng.bi();
  // two cascaded one-pole smoothers; with `periodic` each is warmed up by one pass around the ring
  const a = 1 - Math.exp(-TAU * fc / rate);
  for (let stage = 0; stage < 2; stage++) {
    let y = 0;
    if (periodic) for (let i = 0; i < m; i++) y += a * (c[i]! - y);
    for (let i = 0; i < m; i++) { y += a * (c[i]! - y); c[i] = y; }
  }
  let mean = 0;
  for (let i = 0; i < m; i++) mean += c[i]!;
  mean /= m;
  let v = 0;
  for (let i = 0; i < m; i++) { c[i] = c[i]! - mean; v += c[i]! * c[i]!; }
  const sd = Math.sqrt(v / m) || 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / n) * m;
    const i0 = Math.floor(x) % m, i1 = (i0 + 1) % m, f = x - Math.floor(x);
    out[i] = (c[i0]! * (1 - f) + c[i1]! * f) / sd;
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Finishing
 * ---------------------------------------------------------------------------------------------- */

/** Smooth fade of the last `sec` seconds (cosine) so decaying tails reach exactly zero. */
export function tailFade(buf: Float32Array, sr: number, sec: number): void {
  const m = Math.min(buf.length, Math.round(sec * sr));
  for (let i = 0; i < m; i++) buf[buf.length - 1 - i]! *= 0.5 - 0.5 * Math.cos(Math.PI * i / m);
}

export const PEAK = 0.85;

/** Normalise jointly to the catalog peak, fade edges (not for loops) and wrap as a RenderedSound. */
export function finish(sr: number, chans: Float32Array[], o: { loop?: boolean; tail?: number } = {}): RenderedSound {
  if (!o.loop) {
    for (const c of chans) { tailFade(c, sr, o.tail ?? 0.03); fadeEdges(c, sr, 0.002, 0.002); }
  }
  normalizePeak(chans, PEAK);
  // paranoia: scrub non-finite
  for (const c of chans) for (let i = 0; i < c.length; i++) if (!Number.isFinite(c[i]!)) c[i] = 0;
  return { sampleRate: sr, channels: chans };
}

/** Mix `src` into `dst` at `at` seconds with gain. */
export function mixAt(dst: Float32Array, src: Float32Array, sr: number, at = 0, gain = 1): void {
  const off = Math.round(at * sr);
  const end = Math.min(dst.length, off + src.length);
  for (let i = Math.max(0, off); i < end; i++) dst[i]! += src[i - off]! * gain;
}
