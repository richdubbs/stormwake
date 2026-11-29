/**
 * Deterministic smooth noise for the camera shake. Hand-written, no Math.random, no allocation.
 * valueNoise1D is C2-continuous (quintic fade) with output in [-1, 1].
 */

/** Integer lattice hash -> [-1, 1). */
export function hash1(i: number, seed: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul((seed | 0) + 0x165667b1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483648 - 1;
}

export function valueNoise1D(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = hash1(i, seed);
  const b = hash1(i + 1, seed);
  return a + (b - a) * u;
}

/** Octave frequency multipliers and weights of fbm3 (weights sum to 1). */
const OCT_FREQ = [1, 2.17, 4.71] as const;
const OCT_WEIGHT = [0.6, 0.27, 0.13] as const;

/**
 * Three layered octaves of value noise, normalised so that typical output spans roughly [-1, 1]
 * (hard-clamped to it). Each octave uses its own seed so channels never correlate.
 */
export function fbm3(x: number, seed: number): number {
  const v =
    OCT_WEIGHT[0] * valueNoise1D(x * OCT_FREQ[0], seed) +
    OCT_WEIGHT[1] * valueNoise1D(x * OCT_FREQ[1] + 17.31, seed + 101) +
    OCT_WEIGHT[2] * valueNoise1D(x * OCT_FREQ[2] + 53.77, seed + 211);
  const s = v * 1.7;
  return s < -1 ? -1 : s > 1 ? 1 : s;
}
