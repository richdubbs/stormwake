/**
 * Offline signal analysis used by unit tests and the in-browser audio check. Pure TS, no Web Audio,
 * allocation-happy (never call from the game loop).
 */

export interface SignalStats {
  peak: number;
  rms: number;
  /** count of NaN / +-Infinity samples */
  nonFinite: number;
  dc: number;
  length: number;
}

export function signalStats(x: ArrayLike<number>, from = 0, to = x.length): SignalStats {
  let peak = 0, sum = 0, sq = 0, bad = 0;
  const a = Math.max(0, from), b = Math.min(x.length, to);
  for (let i = a; i < b; i++) {
    const v = x[i]!;
    if (!Number.isFinite(v)) { bad++; continue; }
    const av = Math.abs(v);
    if (av > peak) peak = av;
    sum += v; sq += v * v;
  }
  const n = Math.max(1, b - a);
  return { peak, rms: Math.sqrt(sq / n), nonFinite: bad, dc: sum / n, length: b - a };
}

/** In-place iterative radix-2 FFT. `re.length` must be a power of two. */
export function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const tr = re[i]!; re[i] = re[j]!; re[j] = tr; const ti = im[i]!; im[i] = im[j]!; im[j] = ti; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k]!, ui = im[i + k]!;
        const vr = re[i + k + len / 2]! * cr - im[i + k + len / 2]! * ci;
        const vi = re[i + k + len / 2]! * ci + im[i + k + len / 2]! * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Hann-windowed magnitude spectrum (bins 0..n/2-1), normalised so a full-scale sine reads ~0.5*... use for relative comparisons. */
export function magnitudeSpectrum(x: ArrayLike<number>, start: number, n = 8192): Float64Array {
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = start + i < x.length ? x[start + i]! : 0;
    re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  fftInPlace(re, im);
  const out = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) out[k] = Math.hypot(re[k]!, im[k]!) / n;
  return out;
}

/** Strongest spectral peak in [lo, hi] Hz with parabolic interpolation. */
export function peakFrequency(x: ArrayLike<number>, sr: number, start: number, n: number, lo: number, hi: number): { freq: number; mag: number } {
  const spec = magnitudeSpectrum(x, start, n);
  const binHz = sr / n;
  const a = Math.max(1, Math.floor(lo / binHz)), b = Math.min(spec.length - 2, Math.ceil(hi / binHz));
  let best = a;
  for (let k = a; k <= b; k++) if (spec[k]! > spec[best]!) best = k;
  const y0 = spec[best - 1]!, y1 = spec[best]!, y2 = spec[best + 1]!;
  const d = y0 - 2 * y1 + y2;
  const off = Math.abs(d) < 1e-20 ? 0 : (0.5 * (y0 - y2)) / d;
  return { freq: (best + off) * binHz, mag: y1 };
}

/** RMS of spectral content between lo and hi Hz (relative units). */
export function bandRms(x: ArrayLike<number>, sr: number, start: number, n: number, lo: number, hi: number): number {
  const spec = magnitudeSpectrum(x, start, n);
  const binHz = sr / n;
  let s = 0;
  const a = Math.max(0, Math.floor(lo / binHz)), b = Math.min(spec.length - 1, Math.ceil(hi / binHz));
  for (let k = a; k <= b; k++) s += spec[k]! * spec[k]!;
  return Math.sqrt(s);
}

export function spectralCentroid(x: ArrayLike<number>, sr: number, start: number, n = 4096): number {
  const spec = magnitudeSpectrum(x, start, n);
  let num = 0, den = 1e-20;
  for (let k = 1; k < spec.length; k++) { num += k * spec[k]!; den += spec[k]!; }
  return (num / den) * (sr / n);
}

/** Single-bin Goertzel magnitude (amplitude estimate of a sine at f). */
export function goertzel(x: ArrayLike<number>, sr: number, f: number, start = 0, n = x.length - start): number {
  const w = (2 * Math.PI * f) / sr;
  const c = 2 * Math.cos(w);
  let s0 = 0, s1 = 0, s2 = 0;
  for (let i = 0; i < n; i++) { s0 = x[start + i]! + c * s1 - s2; s2 = s1; s1 = s0; }
  return (2 * Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2)) / n;
}

/** RMS envelope with one value per `hopSec`. */
export function rmsEnvelope(x: ArrayLike<number>, sr: number, hopSec = 0.01): Float64Array {
  const hop = Math.max(1, Math.round(hopSec * sr));
  const out = new Float64Array(Math.floor(x.length / hop));
  for (let h = 0; h < out.length; h++) {
    let s = 0;
    for (let i = 0; i < hop; i++) { const v = x[h * hop + i]!; s += v * v; }
    out[h] = Math.sqrt(s / hop);
  }
  return out;
}

/**
 * Tempo estimate by autocorrelating the positive spectral-flux-like onset signal (here: positive
 * differences of the RMS envelope). Returns the BPM in [minBpm, maxBpm] with the strongest periodicity.
 */
export function estimateBpm(x: ArrayLike<number>, sr: number, minBpm = 70, maxBpm = 200): { bpm: number; strength: number } {
  const hopSec = 0.005;
  const env = rmsEnvelope(x, sr, hopSec);
  const on = new Float64Array(env.length);
  for (let i = 1; i < env.length; i++) on[i] = Math.max(0, env[i]! - env[i - 1]!);
  let best = 0, bestV = -1, total = 1e-20;
  const lagMin = Math.floor(60 / maxBpm / hopSec), lagMax = Math.ceil(60 / minBpm / hopSec);
  const ac = new Float64Array(lagMax + 2);
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let s = 0;
    for (let i = lag; i < on.length; i++) s += on[i]! * on[i - lag]!;
    ac[lag] = s; total += s;
    if (s > bestV) { bestV = s; best = lag; }
  }
  // parabolic refine
  const y0 = ac[best - 1] ?? 0, y1 = ac[best]!, y2 = ac[best + 1] ?? 0;
  const d = y0 - 2 * y1 + y2;
  const off = Math.abs(d) < 1e-20 ? 0 : (0.5 * (y0 - y2)) / d;
  return { bpm: 60 / ((best + off) * hopSec), strength: bestV / (total / (lagMax - lagMin + 1)) };
}

/**
 * Pitch ratio f_b / f_a between two harmonic-ish signals, independent of which harmonic dominates:
 * log-frequency spectra (spectral peaks only) are cross-correlated over a +-0.7 octave shift.
 */
export function estimatePitchRatio(
  a: ArrayLike<number>, b: ArrayLike<number>, sr: number, startA = 0, startB = 0, n = 16384, lo = 120, hi = 4000,
): { ratio: number; score: number } {
  const bpo = 96;
  const flo = lo / 2, fhi = hi * 2;
  const K = Math.floor(bpo * Math.log2(fhi / flo));
  const grid = (x: ArrayLike<number>, start: number): Float64Array => {
    const spec = magnitudeSpectrum(x, start, n);
    const binHz = sr / n;
    const v = new Float64Array(K);
    for (let k = 0; k < K; k++) {
      const f = flo * Math.pow(2, k / bpo);
      const pos = f / binHz;
      const i = Math.min(spec.length - 2, Math.floor(pos));
      const fr = pos - i;
      // take the max over the bin neighbourhood the grid cell spans so narrow harmonics survive
      v[k] = Math.log(1e-7 + Math.max(spec[i]! * (1 - fr) + spec[i + 1]! * fr, spec[Math.max(0, i - 1)]!, spec[i + 2] ?? 0) );
    }
    // flatten: subtract a moving average so only peaks remain
    const out = new Float64Array(K);
    const w = 24;
    for (let k = 0; k < K; k++) {
      let s = 0, c = 0;
      for (let j = Math.max(0, k - w); j <= Math.min(K - 1, k + w); j++) { s += v[j]!; c++; }
      out[k] = Math.max(0, v[k]! - s / c);
    }
    return out;
  };
  const A = grid(a, startA), B = grid(b, startB);
  const maxShift = Math.round(0.7 * bpo);
  let best = 0, bestS = -1;
  const scores = new Float64Array(2 * maxShift + 1);
  for (let s = -maxShift; s <= maxShift; s++) {
    let acc = 0, na = 1e-12, nb = 1e-12;
    for (let k = Math.max(0, -s); k < Math.min(K, K - s); k++) { const x = A[k]!, y = B[k + s]!; acc += x * y; na += x * x; nb += y * y; }
    const sc = acc / Math.sqrt(na * nb);
    scores[s + maxShift] = sc;
    if (sc > bestS) { bestS = sc; best = s; }
  }
  const y0 = scores[best + maxShift - 1] ?? bestS, y1 = bestS, y2 = scores[best + maxShift + 1] ?? bestS;
  const d = y0 - 2 * y1 + y2;
  const off = Math.abs(d) < 1e-12 ? 0 : (0.5 * (y0 - y2)) / d;
  return { ratio: Math.pow(2, (best + off) / bpo), score: bestS };
}
