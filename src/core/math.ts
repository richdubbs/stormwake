export const DEG = Math.PI / 180;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const saturate = (v: number): number => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = saturate((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach. */
export const damp = (current: number, target: number, rate: number, dt: number): number =>
  target + (current - target) * Math.exp(-rate * dt);
export const wrap = (v: number, len: number): number => ((v % len) + len) % len;
/** Shortest signed difference a - b on a loop of length len. */
export const wrapDelta = (a: number, b: number, len: number): number => {
  let d = wrap(a - b, len);
  if (d > len / 2) d -= len;
  return d;
};
export const wrapAngle = (a: number): number => wrapDelta(a, 0, Math.PI * 2);

/** Small seeded PRNG (mulberry32). Use this, never Math.random, anywhere the simulation depends on it. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
