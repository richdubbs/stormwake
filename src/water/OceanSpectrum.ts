/**
 * Initial JONSWAP spectrum for the FFT detail layer (CPU, pure, testable).
 *
 * The FFT layer is GPU-only decoration on top of the CPU-mirrored macro surface, so its absolute
 * height is NOT taken from JONSWAP: each cascade is normalised to a small RMS height (hulls must
 * never visibly sink or hover), while slopes and the Jacobian get their own gains so the surface
 * still reads as rough and still breaks into whitecaps.
 */
import { DEG, createRng } from '../core/math';
import { GRAVITY, type WaveSetSpec } from '../core/types';

export const FFT_SIZE = 128;
export const CASCADE_PATCH = [240, 42, 6.5] as const;
/** Wavenumber band owned by each cascade (rad/m), so energy is not counted twice. */
export const CASCADE_BANDS: readonly (readonly [number, number])[] = [
  [0.08, 0.52], [0.52, 3.2], [3.2, 62],
];
/** The time evolution repeats after this many seconds (frequencies are quantised to it). */
export const SPECTRUM_PERIOD = 600;

export interface CascadeSpectrum {
  index: number;
  patch: number;
  /** N*N vec4: h0(k).re, h0(k).im, conj(h0(-k)).re, conj(h0(-k)).im */
  h0: Float32Array;
  /** N*N vec4: kx, kz, quantised omega, 1/|k| */
  k: Float32Array;
  rmsHeight: number;
  /** RMS of the true slope magnitude of the height field at this amplitude. */
  rmsSlope: number;
  /** Multiplier applied to slopes in shading so the cascade reaches its visual roughness. */
  slopeGain: number;
  /** RMS of dDx/dx + dDz/dz, used to normalise the Jacobian. */
  sigmaDivergence: number;
  /** Foam drift velocity in m/s (downwind). */
  driftX: number;
  driftZ: number;
}

/** Target RMS vertical displacement in metres for each cascade. */
export function cascadeHeightRms(spec: WaveSetSpec, index: number): number {
  if (index === 0) return 0.03 * spec.swellAmp;
  if (index === 1) return 0.006 + 0.036 * spec.chopAmp;
  return 0.0025 + 0.0028 * spec.chopAmp;
}

/** Target RMS slope used for shading each cascade. */
export function cascadeSlopeRms(spec: WaveSetSpec, index: number): number {
  const wind = Math.min(1, Math.max(0, (spec.windSpeed - 6) / 18));
  if (index === 0) return 0.045 + 0.04 * wind;
  if (index === 1) return 0.1 + 0.085 * wind;
  return 0.085 + 0.05 * wind;
}

/** JONSWAP frequency spectrum S(omega). */
export function jonswap(omega: number, windSpeed: number, fetch = 90000): number {
  if (omega <= 0) return 0;
  const g = GRAVITY;
  const wp = 22 * Math.cbrt((g * g) / (windSpeed * fetch));
  const alpha = 0.076 * Math.pow((windSpeed * windSpeed) / (fetch * g), 0.22);
  const sigma = omega <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((omega - wp) ** 2) / (2 * sigma * sigma * wp * wp));
  return ((alpha * g * g) / omega ** 5) * Math.exp(-1.25 * (wp / omega) ** 4) * 3.3 ** r;
}

/** Unnormalised cos^2s spreading about the wind, with a small cross-sea floor. */
export function spreading(deltaAngle: number, omegaRatio: number): number {
  const s = omegaRatio < 1
    ? Math.max(1.5, 7 * Math.pow(omegaRatio, 4))
    : Math.max(1.2, 9.5 * Math.pow(omegaRatio, -1.7));
  const c = Math.abs(Math.cos(deltaAngle * 0.5));
  return Math.pow(c, 2 * s) * Math.sqrt(s) + 0.025;
}

export function buildCascadeSpectrum(
  spec: WaveSetSpec, index: number, cascadeCount: number, n = FFT_SIZE,
): CascadeSpectrum {
  const patch = CASCADE_PATCH[index]!;
  const [kLo, bandHi] = CASCADE_BANDS[index]!;
  const kHi = index === cascadeCount - 1 ? 1e9 : bandHi;
  const rng = createRng((spec.seed * 31 + 101 * (index + 1)) >>> 0);
  const windAngle = spec.windDirDeg * DEG;
  const windX = -Math.sin(windAngle);
  const windZ = -Math.cos(windAngle);
  const g = GRAVITY;
  const wp = 22 * Math.cbrt((g * g) / (spec.windSpeed * 90000));
  const dk = (2 * Math.PI) / patch;
  const re = new Float64Array(n * n);
  const im = new Float64Array(n * n);
  const k = new Float32Array(n * n * 4);
  const w0 = (2 * Math.PI) / SPECTRUM_PERIOD;

  for (let z = 0; z < n; z++) {
    const mz = z < n / 2 ? z : z - n;
    for (let x = 0; x < n; x++) {
      const mx = x < n / 2 ? x : x - n;
      const kx = mx * dk;
      const kz = mz * dk;
      const len = Math.hypot(kx, kz);
      const o = z * n + x;
      // Two gaussian samples per bin, drawn even when unused so bands stay deterministic.
      const u1 = Math.max(1e-9, rng());
      const u2 = rng();
      const radius = Math.sqrt(-2 * Math.log(u1));
      const g1 = radius * Math.cos(2 * Math.PI * u2);
      const g2 = radius * Math.sin(2 * Math.PI * u2);
      const omega = Math.sqrt(g * len);
      k[o * 4] = kx;
      k[o * 4 + 1] = kz;
      k[o * 4 + 2] = Math.max(1, Math.round(omega / w0)) * w0;
      k[o * 4 + 3] = len > 1e-6 ? 1 / len : 0;
      // Nyquist rows have no conjugate partner; leaving them empty keeps all outputs real.
      if (len < kLo || len >= kHi || mx === -n / 2 || mz === -n / 2) continue;
      const cosDelta = (kx * windX + kz * windZ) / len;
      const delta = Math.acos(Math.min(1, Math.max(-1, cosDelta)));
      const domega = g / (2 * omega);
      let energy = (jonswap(omega, spec.windSpeed) * domega) / len * spreading(delta, omega / wp);
      // The capillary cascade is lifted toward its short end for glitter, then rolled off.
      if (index === 2) energy *= Math.pow(len / 3.2, 0.9) * Math.exp(-((len * 0.022) ** 2));
      const amp = Math.sqrt(energy * dk * dk * 0.5);
      re[o] = g1 * amp * Math.SQRT1_2;
      im[o] = g2 * amp * Math.SQRT1_2;
    }
  }

  // Normalise to the target height, then measure slope and divergence at that amplitude.
  const moments = (): { h: number; s: number; d: number } => {
    let h = 0;
    let s = 0;
    let d = 0;
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const o = z * n + x;
        const mirror = ((n - z) % n) * n + ((n - x) % n);
        const e = re[o]! ** 2 + im[o]! ** 2 + re[mirror]! ** 2 + im[mirror]! ** 2;
        const k2 = k[o * 4]! ** 2 + k[o * 4 + 1]! ** 2;
        h += e;
        s += k2 * e;
        d += k2 * e;
      }
    }
    return { h: Math.sqrt(h), s: Math.sqrt(s), d: Math.sqrt(d) };
  };
  const before = moments();
  const targetH = cascadeHeightRms(spec, index);
  const scale = before.h > 1e-12 ? targetH / before.h : 0;
  for (let i = 0; i < re.length; i++) {
    re[i] = re[i]! * scale;
    im[i] = im[i]! * scale;
  }
  const after = moments();

  const h0 = new Float32Array(n * n * 4);
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const o = z * n + x;
      const mirror = ((n - z) % n) * n + ((n - x) % n);
      h0[o * 4] = re[o]!;
      h0[o * 4 + 1] = im[o]!;
      h0[o * 4 + 2] = re[mirror]!;
      h0[o * 4 + 3] = -im[mirror]!;
    }
  }

  const driftSpeed = (0.35 + spec.windSpeed * 0.045) * (index === 0 ? 1 : 0.75);
  return {
    index, patch, h0, k,
    rmsHeight: after.h,
    rmsSlope: after.s,
    slopeGain: after.s > 1e-9 ? cascadeSlopeRms(spec, index) / after.s : 0,
    sigmaDivergence: Math.max(1e-6, after.d),
    driftX: windX * driftSpeed,
    driftZ: windZ * driftSpeed,
  };
}

/**
 * Whitecap threshold on the normalised Jacobian J = (1 + a Dxx)(1 + a Dzz) - (a Dxz)^2 with
 * a = JACOBIAN_GAIN / sigmaDivergence. Foam appears where the compression exceeds z standard
 * deviations; z falls as the wind rises, so a gale is streaked white and a breeze barely flecked.
 */
export const JACOBIAN_GAIN = 0.55;

export function jacobianThreshold(spec: WaveSetSpec): number {
  const wind = Math.min(1, Math.max(0, (spec.windSpeed - 7) / 15));
  const z = 2.35 - 0.95 * wind;
  return 1 - JACOBIAN_GAIN * z;
}
