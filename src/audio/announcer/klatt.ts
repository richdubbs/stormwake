/**
 * Klatt (1980) style cascade/parallel formant synthesiser core. Pure TypeScript: no Web Audio, no
 * Math.random, deterministic for a given seed, identical in Node and the browser.
 *
 * Control data is a dense table of parameter frames (`NP` floats per frame, one frame every
 * `frameSec`). `klattSynthesize` linearly interpolates between frames every few samples, re-derives
 * the resonator coefficients and runs the sample loop:
 *
 *   glottal pulse train (Rosenberg-type flow derivative, open quotient, tilt low-pass, jitter/shimmer)
 *     + aspiration noise
 *       -> nasal zero -> nasal pole -> R1..R5                                (cascade branch)
 *       -> peak-normalised parallel resonators on F2..F5 and three fixed high formants, scaled by
 *          the per-frame `hf` factor (voiced high-frequency compensation, see below)
 *   frication noise (optionally pulsed at F0 for voiced fricatives)
 *       -> five parallel peak-normalised resonators                          (frication branch)
 *   output = cascade + voiced parallel + frication
 *
 * Why the voiced parallel branch: a 5-pole cascade of unity-DC-gain resonators falls at 60 dB/octave
 * above F5, so a 44-48 kHz render would have no voiced energy above ~4 kHz (muffled, and
 * unrecognisable to a speech recogniser). Real vowels fall at roughly 6-10 dB/octave because the
 * higher vocal-tract formants F6..Fn exist. The parallel path re-injects F2..F5 (emphasis) and
 * formants 6-8 at hand-tuned levels, which is the Klatt-1980 parallel-branch idea applied to voicing.
 */
import { Rng, clamp } from '../dsp';

// ───────────────────────────── parameter frame layout ─────────────────────────────
export const P_F0 = 0; // Hz
export const P_AV = 1; // voicing amplitude (linear; 1 = nominal stressed vowel)
export const P_AH = 2; // aspiration noise amplitude into the cascade
export const P_AF = 3; // frication noise amplitude into the parallel bank
export const P_FMOD = 4; // 0..1 depth of F0-synchronous modulation of the frication noise
export const P_OQ = 5; // glottal open quotient 0.3..0.8
export const P_TL = 6; // extra spectral tilt of the voice source, dB at 3 kHz
export const P_F1 = 7; // F1..F5 occupy 7..11
export const P_B1 = 12; // B1..B5 occupy 12..16
export const P_FNP = 17; // nasal pole frequency
export const P_FNZ = 18; // nasal zero frequency
export const P_BNP = 19;
export const P_BNZ = 20;
export const P_PF = 21; // parallel resonator centre frequencies (5)  21..25
export const P_PB = 26; // parallel bandwidths (5)                     26..30
export const P_PA = 31; // parallel amplitudes (5, linear, peak = 1)    31..35
export const P_HF = 36; // 0..1 scale of the voiced high-frequency parallel branch
export const NP = 37;

/** Neutral frame: silent, neutral vowel-ish formants, nasal pole/zero co-located (cancel). */
export function defaultFrame(out: Float32Array, o = 0): void {
  out.fill(0, o, o + NP);
  out[o + P_F0] = 110;
  out[o + P_OQ] = 0.55;
  out[o + P_TL] = 3;
  const f = [500, 1500, 2500, 3300, 3750];
  const b = [70, 90, 140, 250, 200];
  for (let i = 0; i < 5; i++) { out[o + P_F1 + i] = f[i]!; out[o + P_B1 + i] = b[i]!; }
  out[o + P_FNP] = 270; out[o + P_FNZ] = 270; out[o + P_BNP] = 100; out[o + P_BNZ] = 100;
  out[o + P_HF] = 1;
  const pf = [1500, 2500, 3500, 4500, 6000];
  for (let i = 0; i < 5; i++) { out[o + P_PF + i] = pf[i]!; out[o + P_PB + i] = 800; }
}

// ───────────────────────────── resonators ─────────────────────────────
const PI = Math.PI;

/** Klatt cascade resonator, unity gain at DC: y = A x + B y1 + C y2. */
class Reso {
  a = 1; b = 0; c = 0; y1 = 0; y2 = 0;
  set(f: number, bw: number, fs: number): void {
    const r = Math.exp(-PI * bw / fs);
    this.c = -r * r;
    this.b = 2 * r * Math.cos(2 * PI * f / fs);
    this.a = 1 - this.b - this.c;
  }
  /** Unity gain at the centre frequency instead of DC (for noise shaping). */
  setPeak(f: number, bw: number, fs: number): void {
    const r = Math.exp(-PI * bw / fs);
    const w = 2 * PI * f / fs;
    this.c = -r * r;
    this.b = 2 * r * Math.cos(w);
    const cw = Math.cos(w), sw = Math.sin(w);
    const u = (1 - r) * (1 - r), v = (1 - r) * (1 + r);
    this.a = Math.sqrt(cw * cw * u * u + sw * sw * v * v);
  }
  run(x: number): number {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
  reset(): void { this.y1 = 0; this.y2 = 0; }
}

/** Antiresonator (zero pair): y = A' x + B' x1 + C' x2 with A' = 1/A, B' = -B/A, C' = -C/A (unity DC gain). */
class Anti {
  a = 1; b = 0; c = 0; x1 = 0; x2 = 0;
  set(f: number, bw: number, fs: number): void {
    const r = Math.exp(-PI * bw / fs);
    const cc = -r * r;
    const bb = 2 * r * Math.cos(2 * PI * f / fs);
    const aa = 1 - bb - cc;
    this.a = 1 / aa; this.b = -bb / aa; this.c = -cc / aa;
  }
  run(x: number): number {
    const y = this.a * x + this.b * this.x1 + this.c * this.x2;
    this.x2 = this.x1; this.x1 = x;
    return y;
  }
  reset(): void { this.x1 = 0; this.x2 = 0; }
}

export interface KlattOptions {
  sampleRate: number;
  /** Seconds between control frames. */
  frameSec: number;
  /** Seed for jitter and the two noise sources. */
  seed?: number;
  /** Cascade / parallel output gains (calibration). */
  cascadeGain?: number;
  parallelGain?: number;
}

const CTRL = 16; // samples between coefficient refreshes

/**
 * Voiced parallel branch: gains (linear, resonators are peak-normalised) for F2, F3, F4, F5 (tracking
 * the cascade formants, bandwidth x BW_SCALE) and three fixed high formants. Tuned by measuring
 * band energies of steady vowels against a male long-term-average speech spectrum.
 */
export const VOICED_PAR_GAINS: number[] = [2.2, 3.6, 3.8, 3.2, 3.0, 2.4, 1.9];
export const VOICED_PAR_BW_SCALE = 1.6;
const FIXED_HI: ReadonlyArray<readonly [number, number]> = [[4900, 600], [6100, 800], [7400, 1000]];

/**
 * Render `nFrames` control frames (laid out as `NP` floats each) to a mono signal.
 * Output length = round(nFrames * frameSec * sampleRate).
 */
export function klattSynthesize(frames: Float32Array, nFrames: number, opts: KlattOptions): Float32Array {
  const fs = opts.sampleRate;
  const frameSec = opts.frameSec;
  const n = Math.max(1, Math.round(nFrames * frameSec * fs));
  const out = new Float32Array(n);
  const rngA = new Rng((opts.seed ?? 1) * 7919 + 1);
  const rngF = new Rng((opts.seed ?? 1) * 104729 + 3);
  const rngJ = new Rng((opts.seed ?? 1) * 1299709 + 5);
  const cg = opts.cascadeGain ?? 1;
  const pg = opts.parallelGain ?? 1;
  // Keep the noise power density independent of the sample rate (reference 22.05 kHz).
  const noiseScale = Math.sqrt(fs / 22050) * 1.7320508; // uniform [-1,1) has rms 0.577 -> unit rms
  const invFs = 1 / fs;
  const fMax = fs * 0.46;

  const cas = [new Reso(), new Reso(), new Reso(), new Reso(), new Reso()];
  const vtr = [new Reso(), new Reso(), new Reso(), new Reso()]; // tracking parallel F2..F5
  const vfx = FIXED_HI.map(() => new Reso()); // fixed high formants
  for (let i = 0; i < vfx.length; i++) vfx[i]!.setPeak(Math.min(FIXED_HI[i]![0], fs * 0.45), FIXED_HI[i]![1], fs);
  const nz = new Anti();
  const np = new Reso();
  const par = [new Reso(), new Reso(), new Reso(), new Reso(), new Reso()];
  const cur = new Float64Array(NP);
  const g = VOICED_PAR_GAINS;

  let phase = 0;
  let periodMul = 1; // jitter factor for the current glottal period
  let shimmer = 1;
  let drift = 0;
  let lp = 0; // tilt one-pole state
  let tiltA = 0;
  let tp = 0.3, tn = 0.2, oq = 0.55; // glottal shape (phase fractions)
  const SQ = 2.2; // speed quotient Tp/Tn

  const setShape = (q: number): void => {
    oq = clamp(q, 0.3, 0.85);
    tp = oq * SQ / (1 + SQ);
    tn = oq / (1 + SQ);
  };
  setShape(0.55);

  const newPeriod = (): void => {
    drift += 0.12 * (rngJ.gauss() * 0.006 - drift);
    periodMul = 1 + drift + rngJ.gauss() * 0.0035;
    shimmer = 1 + rngJ.gauss() * 0.035;
  };
  newPeriod();

  const tiltCoefficient = (tlDb: number): number => {
    if (tlDb < 0.2) return 0;
    const g = Math.pow(10, -tlDb / 10);
    const c = Math.cos(2 * PI * 3000 / fs);
    const bq = 2 - 2 * g * c;
    const disc = bq * bq - 4 * (1 - g) * (1 - g);
    return clamp((bq - Math.sqrt(Math.max(0, disc))) / (2 * (1 - g)), 0, 0.97);
  };

  let i = 0;
  while (i < n) {
    // ── control update ──
    const pos = (i * invFs) / frameSec;
    let fi = Math.floor(pos);
    let frac = pos - fi;
    if (fi >= nFrames - 1) { fi = nFrames - 1; frac = 0; }
    const o0 = fi * NP;
    const o1 = Math.min(nFrames - 1, fi + 1) * NP;
    for (let k = 0; k < NP; k++) cur[k] = frames[o0 + k]! + (frames[o1 + k]! - frames[o0 + k]!) * frac;

    const f0 = Math.max(40, cur[P_F0]!);
    const av = Math.max(0, cur[P_AV]!);
    const ah = Math.max(0, cur[P_AH]!) * noiseScale;
    const af = Math.max(0, cur[P_AF]!) * noiseScale;
    const fmod = clamp(cur[P_FMOD]!, 0, 1);
    setShape(cur[P_OQ]!);
    tiltA = tiltCoefficient(cur[P_TL]!);

    for (let r = 0; r < 5; r++) {
      cas[r]!.set(clamp(cur[P_F1 + r]!, 60, fMax), Math.max(20, cur[P_B1 + r]!), fs);
    }
    const hf = clamp(cur[P_HF]!, 0, 1.5);
    for (let r = 0; r < 4; r++) {
      vtr[r]!.setPeak(clamp(cur[P_F1 + 1 + r]!, 100, fMax), Math.max(60, cur[P_B1 + 1 + r]!) * VOICED_PAR_BW_SCALE, fs);
    }
    nz.set(clamp(cur[P_FNZ]!, 60, fMax), Math.max(20, cur[P_BNZ]!), fs);
    np.set(clamp(cur[P_FNP]!, 60, fMax), Math.max(20, cur[P_BNP]!), fs);
    let parOn = false;
    if (af > 1e-5) {
      for (let r = 0; r < 5; r++) {
        par[r]!.setPeak(clamp(cur[P_PF + r]!, 100, fMax), Math.max(40, cur[P_PB + r]!), fs);
      }
      parOn = true;
    } else {
      for (let r = 0; r < 5; r++) par[r]!.reset();
    }
    const pa0 = cur[P_PA]!, pa1 = cur[P_PA + 1]!, pa2 = cur[P_PA + 2]!, pa3 = cur[P_PA + 3]!, pa4 = cur[P_PA + 4]!;

    const end = Math.min(n, i + CTRL);
    for (; i < end; i++) {
      // glottal source: Rosenberg flow derivative, negative closure spike normalised to -1
      phase += f0 * periodMul * invFs;
      if (phase >= 1) { phase -= 1; newPeriod(); }
      let dg = 0;
      if (phase < tp) dg = (tn / tp) * Math.sin(PI * phase / tp);
      else if (phase < oq) dg = -Math.sin(0.5 * PI * (phase - tp) / tn);
      // spectral tilt: one-pole low-pass y = (1-a) x + a y (also rounds off the closure spike, so
      // the pulse train aliases negligibly)
      lp = (1 - tiltA) * dg * shimmer + tiltA * lp;
      let x = lp * av;
      if (ah > 0) x += ah * rngA.bi();

      // voiced high-frequency parallel branch (same excitation as the cascade)
      let hv = 0;
      if (hf > 0) {
        const xin = x;
        hv = vtr[0]!.run(xin) * g[0]! + vtr[1]!.run(xin) * g[1]! + vtr[2]!.run(xin) * g[2]! + vtr[3]!.run(xin) * g[3]!
          + vfx[0]!.run(xin) * g[4]! + vfx[1]!.run(xin) * g[5]! + vfx[2]!.run(xin) * g[6]!;
        hv *= hf;
      }

      // cascade
      if (x !== 0 || cas[0]!.y1 !== 0 || cas[0]!.y2 !== 0 || cas[4]!.y1 !== 0) {
        x = nz.run(x);
        x = np.run(x);
        x = cas[0]!.run(x);
        x = cas[1]!.run(x);
        x = cas[2]!.run(x);
        x = cas[3]!.run(x);
        x = cas[4]!.run(x);
      }
      let y = (x + hv) * cg;

      if (parOn) {
        const env = 1 - fmod + fmod * (1 - Math.cos(2 * PI * phase));
        const nx = af * rngF.bi() * env;
        const s = par[0]!.run(nx) * pa0 + par[1]!.run(nx) * pa1 + par[2]!.run(nx) * pa2
          + par[3]!.run(nx) * pa3 + par[4]!.run(nx) * pa4;
        y += s * pg;
      }
      out[i] = y;
    }
  }
  return out;
}
