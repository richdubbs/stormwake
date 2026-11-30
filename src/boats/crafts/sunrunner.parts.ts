/**
 * SUNRUNNER build helpers: a hollow half-cowl shell (clamshell engine hood) and a closed gull-wing sponson loft.
 * Build-time only, hull REST frame (bow -Z, +X starboard, +Y up).
 */
import type * as THREE from 'three/webgpu';
import { gridToGeometry } from '../kit/grid';

export const sstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ───────────────────────────── half cowl shell ─────────────────────────────

export interface ShellRow {
  z: number;
  /** Half-width of the half-shell (from the seam outward to the hinge edge). */
  w: number;
  /** Height of the crown above `y0`. */
  h: number;
  /** Base (hinge-side) y of this row. */
  y0: number;
}

export interface HalfShell {
  /** Visible painted skin. */
  outer: THREE.BufferGeometry;
  /** Underside of the skin (faces the bay). */
  inner: THREE.BufferGeometry;
  /** Cut face along the centre seam. */
  lip: THREE.BufferGeometry;
  /** Hinge-side edge strip. */
  base: THREE.BufferGeometry;
  /** Closing walls across the nose and the tail (outer skin -> inner skin), so the shell has no open ends. */
  endNose: THREE.BufferGeometry;
  endTail: THREE.BufferGeometry;
}

/**
 * Starboard half of a hood: a superelliptic quadrant lofted along Z with real wall thickness. Outer skin runs from the seam
 * crown (x = seam) down the shoulder to the hinge edge (x = seam + w); the inner skin is offset inward by `thick`.
 */
export function halfShell(rows: ReadonlyArray<ShellRow>, o: { thick: number; around: number; n: number; seam: number }): HalfShell {
  const M = rows.length;
  const m = o.around;
  const ex = 2 / o.n;
  const Po = new Float32Array(M * m * 3);
  const Pi = new Float32Array(M * m * 3);
  const Pl = new Float32Array(M * 2 * 3);
  const Pb = new Float32Array(M * 2 * 3);
  const Pn = new Float32Array(2 * m * 3);
  const Pt = new Float32Array(2 * m * 3);
  for (let i = 0; i < M; i++) {
    const r = rows[i];
    const wi = Math.max(0.002, r.w - o.thick);
    const hi = Math.max(0.002, r.h - o.thick);
    for (let j = 0; j < m; j++) {
      const th = (Math.PI / 2) * (1 - j / (m - 1));
      const cs = Math.pow(Math.max(0, Math.cos(th)), ex);
      const sn = Math.pow(Math.max(0, Math.sin(th)), ex);
      const k = (i * m + j) * 3;
      Po[k] = o.seam + r.w * cs; Po[k + 1] = r.y0 + r.h * sn; Po[k + 2] = r.z;
      Pi[k] = o.seam + wi * cs; Pi[k + 1] = r.y0 + hi * sn; Pi[k + 2] = r.z;
    }
    if (i === 0 || i === M - 1) {
      const dst = i === 0 ? Pn : Pt;
      for (let j = 0; j < m; j++) {
        const k = (i * m + j) * 3;
        const q = j * 3;
        dst[q] = Po[k]; dst[q + 1] = Po[k + 1]; dst[q + 2] = Po[k + 2];
        dst[(m + j) * 3] = Pi[k]; dst[(m + j) * 3 + 1] = Pi[k + 1]; dst[(m + j) * 3 + 2] = Pi[k + 2];
      }
    }
    const a = i * 6;
    Pl[a] = o.seam; Pl[a + 1] = r.y0 + r.h; Pl[a + 2] = r.z;
    Pl[a + 3] = o.seam; Pl[a + 4] = r.y0 + hi; Pl[a + 5] = r.z;
    Pb[a] = o.seam + r.w; Pb[a + 1] = r.y0; Pb[a + 2] = r.z;
    Pb[a + 3] = o.seam + wi; Pb[a + 4] = r.y0; Pb[a + 5] = r.z;
  }
  return {
    outer: gridToGeometry(Po, M, m),
    inner: gridToGeometry(Pi, M, m, { flip: true }),
    lip: gridToGeometry(Pl, M, 2, { flip: true }),
    base: gridToGeometry(Pb, M, 2),
    endNose: gridToGeometry(Pn, 2, m, { flip: true }),
    endTail: gridToGeometry(Pt, 2, m),
  };
}

// ───────────────────────────── gull-wing sponson ─────────────────────────────

export interface SponsonOpts {
  z0: number;
  span: number;
  stations: number;
  /** Half-samples of the airfoil ring (total ring = 2 x around). */
  around: number;
  /** Plane (x) of the flat hull-facing side as a function of s in [0,1]. */
  xc: (s: number) => number;
  /** y of the trailing edge (top, at the sheer) and of the leading edge (bottom, rounded). */
  yTE: (s: number) => number;
  yLE: (s: number) => number;
  /** Maximum outward thickness (m) as a function of s. */
  thick: (s: number) => number;
  /** Fraction of the thickness the hull-facing side bulges inward (0 = flat). */
  inner?: number;
}

/** NACA-4 thickness shape normalised to a peak of 1 (at c ~ 0.3 from the leading edge). */
export function nacaP(c: number): number {
  const t = 0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1036 * c * c * c * c;
  return Math.max(0, t) / 0.0983;
}

/**
 * Closed plano-convex wing lofted along +Z in its STOWED orientation: chord vertical (leading edge down, trailing edge up),
 * flat side facing the hull (-X), convex side outward. Rolled +90 deg about its span it becomes a cambered wing, so
 * `xc` growth along s (a gull curve) turns into upward dihedral when deployed.
 */
export function sponsonLoft(o: SponsonOpts): THREE.BufferGeometry {
  const M = o.stations;
  const half = o.around;
  const N = half * 2;
  const q = o.inner ?? 0.16;
  const P = new Float32Array(M * N * 3);
  const breakCol: boolean[] = new Array<boolean>(N).fill(false);
  breakCol[0] = true; // sharp trailing edge
  for (let i = 0; i < M; i++) {
    const s = i / (M - 1);
    const xc = o.xc(s);
    const yle = o.yLE(s);
    const chord = Math.max(0.02, o.yTE(s) - yle);
    const T = o.thick(s);
    const z = o.z0 + o.span * s;
    for (let j = 0; j < N; j++) {
      const phi = (Math.PI * j) / half; // 0 = TE, pi = LE, 2pi = TE
      const c = (1 + Math.cos(phi)) / 2;
      const outer = phi <= Math.PI;
      const p = nacaP(c);
      const k = (i * N + j) * 3;
      P[k] = xc + T * p * (outer ? 1 : -q);
      P[k + 1] = yle + c * chord;
      P[k + 2] = z;
    }
  }
  return gridToGeometry(P, M, N, { closedCols: true, breakCol, capStart: true, capEnd: true });
}
