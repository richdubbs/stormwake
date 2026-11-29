/**
 * Small, dependency-free offline DSP toolkit used by the sample renderers (sfx/*, announcer/*).
 * Everything here is plain math on Float32Array so it runs identically in Node (unit tests) and in
 * the browser. No Web Audio, no Math.random (deterministic: seed an `Rng`).
 */

export const TAU = Math.PI * 2;

export const dbToLin = (db: number): number => Math.pow(10, db / 20);
export const linToDb = (x: number): number => 20 * Math.log10(Math.max(1e-12, x));
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Semitones -> frequency ratio. */
export const semis = (n: number): number => Math.pow(2, n / 12);
/** MIDI note -> Hz (A4 = 69 = 440 Hz). */
export const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/** mulberry32: tiny, fast, deterministic. */
export class Rng {
  private s: number;
  constructor(seed = 1) { this.s = seed >>> 0 || 1; }
  /** [0, 1) */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** [-1, 1) */
  bi(): number { return this.next() * 2 - 1; }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  /** approx standard normal (sum of 4 uniforms) */
  gauss(): number { return (this.next() + this.next() + this.next() + this.next() - 2) * 1.7320508; }
}

export type BiquadType =
  | 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'peak' | 'lowshelf' | 'highshelf' | 'allpass';

/** RBJ cookbook biquad, transposed direct form II. `bandpass` is the constant 0 dB peak-gain variant. */
export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private z1 = 0; private z2 = 0;

  set(type: BiquadType, fs: number, f0: number, q = 0.7071, gainDb = 0): this {
    const f = clamp(f0, 1, fs * 0.499);
    const w0 = (TAU * f) / fs;
    const cs = Math.cos(w0);
    const sn = Math.sin(w0);
    const alpha = sn / (2 * Math.max(1e-4, q));
    const A = Math.pow(10, gainDb / 40);
    let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
    switch (type) {
      case 'lowpass': b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; break;
      case 'highpass': b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; break;
      case 'bandpass': b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; break;
      case 'notch': b0 = 1; b1 = -2 * cs; b2 = 1; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; break;
      case 'allpass': b0 = 1 - alpha; b1 = -2 * cs; b2 = 1 + alpha; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; break;
      case 'peak':
        b0 = 1 + alpha * A; b1 = -2 * cs; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cs; a2 = 1 - alpha / A; break;
      case 'lowshelf': {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * ((A + 1) - (A - 1) * cs + s); b1 = 2 * A * ((A - 1) - (A + 1) * cs);
        b2 = A * ((A + 1) - (A - 1) * cs - s);
        a0 = (A + 1) + (A - 1) * cs + s; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - s;
        break;
      }
      case 'highshelf': {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * ((A + 1) + (A - 1) * cs + s); b1 = -2 * A * ((A - 1) + (A + 1) * cs);
        b2 = A * ((A + 1) + (A - 1) * cs - s);
        a0 = (A + 1) - (A - 1) * cs + s; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - s;
        break;
      }
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  reset(): void { this.z1 = 0; this.z2 = 0; }

  /** Filter a whole array in place (state carries across the call). */
  run(buf: Float32Array): Float32Array {
    for (let i = 0; i < buf.length; i++) buf[i] = this.process(buf[i]!);
    return buf;
  }
}

/** One-pole low-pass: y += a (x - y). `a` from `onePoleCoef`. */
export class OnePole {
  y = 0;
  process(x: number, a: number): number { this.y += a * (x - this.y); return this.y; }
}
export const onePoleCoef = (fc: number, fs: number): number => 1 - Math.exp(-TAU * clamp(fc, 0.01, fs * 0.49) / fs);

/** Paul Kellet's economy pink noise (about -3 dB/oct), unity-ish RMS (~0.1-0.2 for white input in [-1,1]). */
export class PinkNoise {
  private b0 = 0; private b1 = 0; private b2 = 0; private b3 = 0; private b4 = 0; private b5 = 0; private b6 = 0;
  next(white: number): number {
    this.b0 = 0.99886 * this.b0 + white * 0.0555179;
    this.b1 = 0.99332 * this.b1 + white * 0.0750759;
    this.b2 = 0.969 * this.b2 + white * 0.153852;
    this.b3 = 0.8665 * this.b3 + white * 0.3104856;
    this.b4 = 0.55 * this.b4 + white * 0.5329522;
    this.b5 = -0.7616 * this.b5 - white * 0.016898;
    const out = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + white * 0.5362;
    this.b6 = white * 0.115926;
    return out * 0.11;
  }
}

/** Soft saturation, smooth and odd-symmetric. */
export const softClip = (x: number): number => (x > 3 ? 1 : x < -3 ? -1 : x * (27 + x * x) / (27 + 9 * x * x));
/** Asymmetric saturation (adds even harmonics): positive half clips harder. */
export const asymClip = (x: number, bias = 0.25): number => Math.tanh(x + bias) - Math.tanh(bias);

export const makeBuffer = (sr: number, seconds: number): Float32Array =>
  new Float32Array(Math.max(1, Math.round(seconds * sr)));

/** dst[offset + i] += src[i] * gain (clipped to dst bounds). */
export function addInto(dst: Float32Array, src: Float32Array, offset = 0, gain = 1): void {
  const start = Math.max(0, offset);
  const end = Math.min(dst.length, offset + src.length);
  for (let i = start; i < end; i++) dst[i]! += src[i - offset]! * gain;
}

export function peakOf(...bufs: Float32Array[]): number {
  let p = 0;
  for (const b of bufs) for (let i = 0; i < b.length; i++) { const a = Math.abs(b[i]!); if (a > p) p = a; }
  return p;
}
export function rmsOf(buf: Float32Array, from = 0, to = buf.length): number {
  let s = 0;
  const a = Math.max(0, from), b = Math.min(buf.length, to);
  for (let i = a; i < b; i++) s += buf[i]! * buf[i]!;
  return b > a ? Math.sqrt(s / (b - a)) : 0;
}

/** Scale all channels together so the loudest sample equals `target`. Returns the applied gain. */
export function normalizePeak(bufs: Float32Array[], target = 0.9): number {
  const p = peakOf(...bufs);
  if (p < 1e-9) return 1;
  const g = target / p;
  for (const b of bufs) for (let i = 0; i < b.length; i++) b[i]! *= g;
  return g;
}

/** Linear fade in/out (seconds) so one-shots never click. */
export function fadeEdges(buf: Float32Array, sr: number, inSec = 0.002, outSec = 0.01): void {
  const ni = Math.min(buf.length, Math.round(inSec * sr));
  const no = Math.min(buf.length, Math.round(outSec * sr));
  for (let i = 0; i < ni; i++) buf[i]! *= i / ni;
  for (let i = 0; i < no; i++) buf[buf.length - 1 - i]! *= i / no;
}

/**
 * Make a buffer loop seamlessly: crossfades the last `xfade` seconds onto the head (equal power)
 * and returns a shorter buffer whose last sample flows into its first.
 */
export function makeLoopable(buf: Float32Array, sr: number, xfade = 0.5): Float32Array {
  const n = Math.min(Math.round(xfade * sr), Math.floor(buf.length / 3));
  const out = new Float32Array(buf.length - n);
  out.set(buf.subarray(0, out.length));
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const a = Math.cos(t * Math.PI / 2); // tail fades out
    const b = Math.sin(t * Math.PI / 2); // head fades in
    out[i] = buf[out.length + i]! * a + buf[i]! * b;
  }
  return out;
}

/**
 * Feedback comb + allpass (Schroeder/Freeverb-style) reverb, mono in -> stereo out, `decay` is the
 * RT60 in seconds. Returns new buffers extended by `decay` seconds. Cheap enough for offline use.
 */
export function reverbStereo(input: Float32Array, sr: number, decay = 1.2, wet = 0.35, seed = 7): [Float32Array, Float32Array] {
  const tail = Math.round(decay * sr);
  const n = input.length + tail;
  const outs: Float32Array[] = [new Float32Array(n), new Float32Array(n)];
  const combMs = [29.7, 37.1, 41.1, 43.7, 47.3, 53.9];
  const rng = new Rng(seed);
  for (let ch = 0; ch < 2; ch++) {
    const out = outs[ch]!;
    for (let c = 0; c < combMs.length; c++) {
      const d = Math.round((combMs[c]! + ch * 1.7 + rng.range(-0.4, 0.4)) * 0.001 * sr);
      const fb = Math.pow(10, (-3 * d) / (decay * sr)); // gain per trip for RT60
      const line = new Float32Array(d);
      let idx = 0, lp = 0;
      for (let i = 0; i < n; i++) {
        const x = i < input.length ? input[i]! : 0;
        const y = line[idx]!;
        lp += 0.5 * (y - lp);
        line[idx] = x + lp * fb;
        if (++idx >= d) idx = 0;
        out[i]! += y * (1 / combMs.length) * 2.2;
      }
    }
    for (const apMs of [5.0, 1.7]) {
      const d = Math.round((apMs + ch * 0.37) * 0.001 * sr);
      const line = new Float32Array(d);
      let idx = 0;
      for (let i = 0; i < n; i++) {
        const y = line[idx]!;
        const x = out[i]!;
        line[idx] = x + y * 0.5;
        out[i] = y - x * 0.5;
        if (++idx >= d) idx = 0;
      }
    }
  }
  const [l, r] = outs as [Float32Array, Float32Array];
  for (let i = 0; i < n; i++) {
    const dry = i < input.length ? input[i]! : 0;
    l[i] = dry * (1 - wet) + l[i]! * wet;
    r[i] = dry * (1 - wet) + r[i]! * wet;
  }
  return [l, r];
}

/** Ping-pong stereo echo of a mono signal. Returns [L, R] extended by `repeats * delay`. */
export function pingPong(input: Float32Array, sr: number, delaySec: number, feedback: number, repeats: number, lpHz = 3000): [Float32Array, Float32Array] {
  const d = Math.round(delaySec * sr);
  const n = input.length + d * repeats;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  l.set(input);
  const lpA = onePoleCoef(lpHz, sr);
  let g = 1;
  let srcIsL = true;
  let prev: Float32Array = input;
  for (let k = 1; k <= repeats; k++) {
    g *= feedback;
    const dst = srcIsL ? r : l; // alternate sides
    let y = 0;
    for (let i = 0; i < prev.length; i++) { y += lpA * (prev[i]! - y); const j = i + d * k; if (j < n) dst[j]! += y * g; }
    srcIsL = !srcIsL;
    prev = input;
  }
  return [l, r];
}
