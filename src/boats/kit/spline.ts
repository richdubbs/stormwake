/**
 * 1-D interpolation helpers for parametric lofting.
 * Everything here runs at BUILD time only (never per frame), so allocation is fine.
 */

export type V3 = readonly [number, number, number];
/** [t, value] knots, t ascending. */
export type Knots = ReadonlyArray<readonly [number, number]>;

/** Monotone cubic Hermite (Fritsch-Carlson). No overshoot between knots, which keeps hull steps crisp. */
export function pchip(knots: Knots): (t: number) => number {
  const n = knots.length;
  if (n === 0) return () => 0;
  if (n === 1) { const v = knots[0][1]; return () => v; }
  const xs = knots.map((k) => k[0]);
  const ys = knots.map((k) => k[1]);
  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(Math.max(xs[i + 1] - xs[i], 1e-9));
    d.push((ys[i + 1] - ys[i]) / h[i]);
  }
  const m = new Array<number>(n).fill(0);
  if (n === 2) { m[0] = m[1] = d[0]; } else {
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) m[i] = 0;
      else {
        const w1 = 2 * h[i] + h[i - 1];
        const w2 = h[i] + 2 * h[i - 1];
        m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
      }
    }
    m[0] = endSlope(h[0], h[1], d[0], d[1]);
    m[n - 1] = endSlope(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
  }
  return (t: number): number => {
    if (t <= xs[0]) return ys[0];
    if (t >= xs[n - 1]) return ys[n - 1];
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= t) lo = mid; else hi = mid; }
    const s = (t - xs[lo]) / h[lo];
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * ys[lo] + (s3 - 2 * s2 + s) * h[lo] * m[lo]
      + (-2 * s3 + 3 * s2) * ys[lo + 1] + (s3 - s2) * h[lo] * m[lo + 1];
  };
}

function endSlope(h0: number, h1: number, d0: number, d1: number): number {
  let s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
  if (Math.sign(s) !== Math.sign(d0)) s = 0;
  else if (Math.sign(d0) !== Math.sign(d1) && Math.abs(s) > 3 * Math.abs(d0)) s = 3 * d0;
  return s;
}

/** A number or knots -> function of t. */
export function fnOf(v: number | Knots): (t: number) => number {
  if (typeof v === 'number') return () => v;
  return pchip(v);
}

/** Uniform Catmull-Rom through points (any dimension), returns the point at parameter t in [0, n-1]. */
export function catmullRom(pts: ReadonlyArray<ReadonlyArray<number>>, t: number, out: number[]): number[] {
  const n = pts.length;
  const dim = pts[0].length;
  if (n === 1) { for (let k = 0; k < dim; k++) out[k] = pts[0][k]; return out; }
  const f = Math.min(Math.max(t, 0), n - 1 - 1e-9);
  const i = Math.floor(f);
  const s = f - i;
  const p1 = pts[i];
  const p2 = pts[Math.min(i + 1, n - 1)];
  const p0 = i > 0 ? pts[i - 1] : null;
  const p3 = i + 2 < n ? pts[i + 2] : null;
  const s2 = s * s;
  const s3 = s2 * s;
  for (let k = 0; k < dim; k++) {
    const a = p0 ? p0[k] : 2 * p1[k] - p2[k];
    const d = p3 ? p3[k] : 2 * p2[k] - p1[k];
    out[k] = 0.5 * ((2 * p1[k]) + (-a + p2[k]) * s + (2 * a - 5 * p1[k] + 4 * p2[k] - d) * s2
      + (-a + 3 * p1[k] - 3 * p2[k] + d) * s3);
  }
  return out;
}

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerpN = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (t: number): number => { const x = clamp01(t); return x * x * (3 - 2 * x); };
/** Raised-sine bump: 0 at t=0 and t=1, 1 at 0.5. */
export const bump = (t: number): number => Math.sin(Math.PI * clamp01(t));
