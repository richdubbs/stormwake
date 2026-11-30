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
 *       -> nasal zero -> nasal pole -> R1..R5 (+2 fixed high poles)         (cascade branch)
 *   frication noise (optionally pulsed at F0 for voiced fricatives)
 *       -> five parallel peak-normalised resonators                          (parallel branch)
 *   output = cascade + parallel
 *
 * Design note (measured, see tests + dev/audio-asr.py): voiced sounds deliberately stay band-limited
 * to roughly 4.5 kHz like classic Klatt/DECtalk output. A parallel "voiced high-frequency" branch
 * (formants 6-8 plus F2-F5 emphasis) was tried and made the pocketsphinx recognition proxy clearly
 * WORSE (en-us model is partly trained on band-limited telephone speech) even at -50 dB, and nobody
 * can listen, so it is not shipped. Brightness comes from the fricatives (full band) and from the
 * playback chain's presence EQ and saturation.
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
export const NP = 36;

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
  const pf = [1500, 2500, 3500, 4500, 6000];
  for (let i = 0; i < 5; i++) { out[o + P_PF + i] = pf[i]!; out[o + P_PB + i] = 800; }
}

// ───────────────────────────── resonators ─────────────────────────────
const PI = Math.PI;

/** Klatt cascade resonator, unity gain at DC: y = A x + B y1 + C y2. */
class Reso {
  a = 1; b = 0; c = 0; y1 = 0; y2 = 0;
  private lf = -1; private lb = -1; private lp = false;
  set(f: number, bw: number, fs: number): void {
    // formants sit still during vowel holds: skip the exp/cos when nothing moved
    if (!this.lp && Math.abs(f - this.lf) < 0.05 && Math.abs(bw - this.lb) < 0.05) return;
    this.lf = f; this.lb = bw; this.lp = false;
    const r = Math.exp(-PI * bw / fs);
    this.c = -r * r;
    this.b = 2 * r * Math.cos(2 * PI * f / fs);
    this.a = 1 - this.b - this.c;
  }
  /** Unity gain at the centre frequency instead of DC (for noise shaping). */
  setPeak(f: number, bw: number, fs: number): void {
    if (this.lp && Math.abs(f - this.lf) < 0.05 && Math.abs(bw - this.lb) < 0.05) return;
    this.lf = f; this.lb = bw; this.lp = true;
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
  private lf = -1; private lb = -1;
  set(f: number, bw: number, fs: number): void {
    if (Math.abs(f - this.lf) < 0.05 && Math.abs(bw - this.lb) < 0.05) return;
    this.lf = f; this.lb = bw;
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

const CTRL = 32; // samples between coefficient refreshes (0.67 ms at 48 kHz)

const FIXED_HI: ReadonlyArray<readonly [number, number]> = [[5200, 900], [6800, 1300]];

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
  const hi = FIXED_HI.map(() => new Reso());
  for (let i = 0; i < hi.length; i++) hi[i]!.set(Math.min(FIXED_HI[i]![0], fs * 0.45), FIXED_HI[i]![1], fs);
  const nz = new Anti();
  const np = new Reso();
  const par = [new Reso(), new Reso(), new Reso(), new Reso(), new Reso()];
  const cur = new Float64Array(NP);

  let phase = 0;
  let periodMul = 1; // jitter factor for the current glottal period
  let shimmer = 1;
  let drift = 0;
  let lp = 0; // tilt one-pole state
  let aspPrev = 0; // previous aspiration noise sample
  let fricPrev = 0; // previous frication noise sample
  let fl1 = 0, fl2 = 0; // frication output low-pass states
  const fricLp = 1 - Math.exp(-2 * PI * Math.min(9000, fs * 0.4) / fs);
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

    // pole and zero at the same place cancel exactly: skip both stages for oral sounds
    const nasalOn = Math.abs(cur[P_FNP]! - cur[P_FNZ]!) > 1 || Math.abs(cur[P_BNP]! - cur[P_BNZ]!) > 1;
    if (nasalOn) {
      nz.set(clamp(cur[P_FNZ]!, 60, fMax), Math.max(20, cur[P_BNZ]!), fs);
      np.set(clamp(cur[P_FNP]!, 60, fMax), Math.max(20, cur[P_BNP]!), fs);
    } else {
      nz.reset(); np.reset();
    }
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
      if (ah > 0) {
        // aspiration: first-differenced noise (+6 dB/oct) so the low formant is not over-excited
        const an = rngA.bi();
        x += ah * (an - aspPrev) * 0.7071;
        aspPrev = an;
      }

      // cascade
      if (x !== 0 || cas[0]!.y1 !== 0 || cas[0]!.y2 !== 0 || cas[4]!.y1 !== 0) {
        if (nasalOn) {
          x = nz.run(x);
          x = np.run(x);
        }
        x = cas[0]!.run(x);
        x = cas[1]!.run(x);
        x = cas[2]!.run(x);
        x = cas[3]!.run(x);
        x = cas[4]!.run(x);
        x = hi[0]!.run(x);
        x = hi[1]!.run(x);
      }
      let y = x * cg;

      if (parOn) {
        const env = 1 - fmod + fmod * (1 - Math.cos(2 * PI * phase));
        // frication source is first-differenced (+6 dB/oct, lip radiation) as in Klatt 1980
        const fn = rngF.bi();
        const nx = af * (fn - fricPrev) * 0.7071 * env;
        fricPrev = fn;
        const s = par[0]!.run(nx) * pa0 + par[1]!.run(nx) * pa1 + par[2]!.run(nx) * pa2
          + par[3]!.run(nx) * pa3 + par[4]!.run(nx) * pa4;
        // two one-poles at ~9 kHz: fricative noise has no business above ~12 kHz (harsh over speakers)
        fl1 += fricLp * (s - fl1);
        fl2 += fricLp * (fl1 - fl2);
        y += fl2 * pg;
      }
      out[i] = y;
    }
  }
  return out;
}
