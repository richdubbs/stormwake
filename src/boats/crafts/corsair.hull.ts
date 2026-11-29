/**
 * Corsair helper: the faceted stealth hull as a table of cross-sections. Each section lists the starboard
 * control points deck-ridge -> spine edge -> gunwale -> side kink -> chine -> keel; adjacent sections are
 * joined by planar quads (flat shaded), the port side is the mirror image.
 */
import { Facets, centroid, mirrorPts, type P3 } from './corsair.facet';

export interface Sec {
  z: number;
  /** deck ridge height (x = 0) */
  yr: number;
  /** spine edge (end of the cockpit plateau) */
  sx: number; sy: number;
  /** gunwale */
  gx: number; gy: number;
  /** side kink */
  mx: number; my: number;
  /** chine */
  cx: number; cy: number;
  /** keel height (x = 0) */
  yk: number;
}

const S = (z: number, yr: number, sx: number, sy: number, gx: number, gy: number, mx: number, my: number, cx: number, cy: number, yk: number): Sec =>
  ({ z, yr, sx, sy, gx, gy, mx, my, cx, cy, yk });

/** bow -> stern. z = -4.65 is the stem blade, z = 4.05 is the transom. */
export const SECTIONS: ReadonlyArray<Sec> = [
  // sheer: the bow rides high and sweeps down into a waist beside the canopy, then rises again toward the tail
  S(-4.65, 0.36, 0.00, 0.36, 0.00, 0.36, 0.00, 0.30, 0.00, 0.24, 0.24),
  S(-3.70, 0.49, 0.15, 0.475, 0.46, 0.43, 0.44, 0.27, 0.37, 0.12, 0.00),
  S(-2.70, 0.62, 0.28, 0.585, 0.84, 0.47, 0.81, 0.25, 0.72, 0.06, -0.22),
  S(-1.60, 0.72, 0.42, 0.675, 1.15, 0.45, 1.12, 0.24, 1.03, 0.04, -0.36),
  S(-0.30, 0.80, 0.50, 0.75, 1.35, 0.46, 1.32, 0.25, 1.21, 0.03, -0.40),
  S(1.00, 0.85, 0.55, 0.80, 1.45, 0.51, 1.42, 0.27, 1.31, 0.02, -0.40),
  // deck step up onto the engine hump
  S(1.14, 0.95, 0.55, 0.90, 1.45, 0.55, 1.42, 0.28, 1.31, 0.02, -0.40),
  S(2.30, 0.98, 0.57, 0.93, 1.45, 0.58, 1.42, 0.28, 1.31, 0.02, -0.33),
  S(3.30, 1.03, 0.58, 0.98, 1.40, 0.60, 1.37, 0.27, 1.26, 0.02, -0.29),
  S(3.86, 1.04, 0.58, 0.99, 1.30, 0.61, 1.27, 0.27, 1.16, 0.02, -0.27),
  S(4.05, 0.98, 0.52, 0.935, 1.17, 0.575, 1.14, 0.26, 1.05, 0.03, -0.24),
];

export const LAST = SECTIONS.length - 1;
export const Z_BOW = SECTIONS[0].z;
export const Z_TRANSOM = SECTIONS[SECTIONS.length - 1].z;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Section interpolated at z (clamped to the hull). */
export function secAt(z: number): Sec {
  const zz = Math.min(Math.max(z, Z_BOW), Z_TRANSOM);
  let i = 0;
  while (i < SECTIONS.length - 2 && zz > SECTIONS[i + 1].z) i++;
  const a = SECTIONS[i], b = SECTIONS[i + 1];
  const t = (zz - a.z) / (b.z - a.z);
  return {
    z: zz, yr: lerp(a.yr, b.yr, t), sx: lerp(a.sx, b.sx, t), sy: lerp(a.sy, b.sy, t), gx: lerp(a.gx, b.gx, t), gy: lerp(a.gy, b.gy, t),
    mx: lerp(a.mx, b.mx, t), my: lerp(a.my, b.my, t), cx: lerp(a.cx, b.cx, t), cy: lerp(a.cy, b.cy, t), yk: lerp(a.yk, b.yk, t),
  };
}

/** Starboard control ring of a section: [ridge, spine, gunwale, kink, chine, keel]. */
export function ring(s: Sec): P3[] {
  return [[0, s.yr, s.z], [s.sx, s.sy, s.z], [s.gx, s.gy, s.z], [s.mx, s.my, s.z], [s.cx, s.cy, s.z], [0, s.yk, s.z]];
}

/** Deck height at (x, z) (x >= 0): ridge -> spine plateau, then spine -> gunwale flank. */
export function deckY(x: number, z: number): number {
  const s = secAt(z);
  const ax = Math.abs(x);
  if (ax <= s.sx) return lerp(s.yr, s.sy, s.sx > 1e-6 ? ax / s.sx : 0);
  const u = Math.min(1, (ax - s.sx) / Math.max(1e-6, s.gx - s.sx));
  return lerp(s.sy, s.gy, u);
}

/** Build every planar hull facet (both sides + transom cap). */
export function buildHull(f: Facets, dark: Facets = f): void {
  const n = SECTIONS.length;
  for (let i = 0; i < n - 1; i++) {
    const A = ring(SECTIONS[i]);
    const B = ring(SECTIONS[i + 1]);
    for (let k = 0; k < A.length - 1; k++) {
      const quad: P3[] = [A[k], A[k + 1], B[k + 1], B[k]];
      const inside: P3 = [0, (SECTIONS[i].yr + SECTIONS[i].yk) * 0.5, (SECTIONS[i].z + SECTIONS[i + 1].z) * 0.5];
      // value contrast: the lower side band and every other deck-flank panel go into the darker material
      const target = k === 3 || k === 4 || (k === 1 && i % 2 === 1) ? dark : f;
      target.poly(quad, inside);
      target.poly(mirrorPts(quad), inside);
    }
  }
  // transom cap (convex octagon-ish fan)
  const T = ring(SECTIONS[n - 1]);
  const full = [...T, ...mirrorPts(T.slice(1, T.length - 1)).reverse()];
  f.poly(full, centroid([[0, 0.4, 3], [0, 0.4, 3.5]]));
}

/** Points of one control line (index into `ring`) for both sides at the given section indices. */
export function edgeLine(k: number, side: 1 | -1, from: number, to: number, lift: P3 = [0, 0, 0]): P3[] {
  const out: P3[] = [];
  for (let i = from; i <= to; i++) {
    const p = ring(SECTIONS[i])[k];
    out.push([side * p[0] + lift[0] * side, p[1] + lift[1], p[2] + lift[2]]);
  }
  return out;
}

