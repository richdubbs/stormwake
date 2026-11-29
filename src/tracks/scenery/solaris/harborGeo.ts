/**
 * Geometry helpers private to the Solaris harbor sector (Bronze Colossus, cranes, quays, aqueduct, barge).
 * Build-time only. Everything draws into a GeoBuilder (static kit chunks or a GroupSink for animated parts).
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { LFrame, strut, TAU } from '../dynamic/propGeo';

export { LFrame, strut, TAU };

const _a = new THREE.Matrix4();
const _b = new THREE.Matrix4();
const _v = new THREE.Vector3();

export const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Local-frame multiply: out = F * M(local) where M is built from translate/scale/yaw/pitch/roll. Scratch result. */
export function lm(
  F: LFrame, x: number, y: number, z: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0,
): THREE.Matrix4 {
  return F.m(x, y, z, sx, sy, sz, yaw, pitch, roll);
}

/** Matrix mapping local (x, y, z) onto the basis (ex, ey, ez) at origin `p` (no scale). Scratch. */
export function basisM(
  p: THREE.Vector3, ex: THREE.Vector3, ey: THREE.Vector3, ez: THREE.Vector3, out: THREE.Matrix4 = _a,
): THREE.Matrix4 {
  out.makeBasis(ex, ey, ez);
  return out.setPosition(p);
}

/** Express `base * local` for an arbitrary local matrix. */
export function compose(base: THREE.Matrix4, local: THREE.Matrix4, out: THREE.Matrix4 = _b): THREE.Matrix4 {
  return out.multiplyMatrices(base, local);
}

/**
 * Sweep a closed 2D profile (CCW seen from +T, pairs of (a, b)) along a station path. At station j the profile point
 * (a, b) lands at P_j + a * ea_j + b * eb_j with T = ea x eb pointing to increasing j. One strip per profile edge
 * (flat across the edge, smooth along the path) so mouldings keep crisp arrises. `m` transforms the result.
 * `scale(j)` optionally scales the profile at a station (tapered ribs).
 */
export function sweep(
  g: GeoBuilder, m: THREE.Matrix4, path: ArrayLike<number>, ea: ArrayLike<number>, eb: ArrayLike<number>,
  profile: ArrayLike<number>, caps = false, scale?: (j: number) => number,
): void {
  const n = path.length / 3;
  const k = profile.length / 2;
  if (n < 2 || k < 3) return;
  const pts = new Float32Array(n * 2 * 3);
  for (let e = 0; e < k; e++) {
    const i0 = e;
    const i1 = (e + 1) % k;
    for (let j = 0; j < n; j++) {
      const sc = scale ? scale(j) : 1;
      for (let c = 0; c < 2; c++) {
        const i = c === 0 ? i0 : i1;
        const a = profile[i * 2]! * sc;
        const b = profile[i * 2 + 1]! * sc;
        const o = (j * 2 + c) * 3;
        pts[o] = path[j * 3]! + a * ea[j * 3]! + b * eb[j * 3]!;
        pts[o + 1] = path[j * 3 + 1]! + a * ea[j * 3 + 1]! + b * eb[j * 3 + 1]!;
        pts[o + 2] = path[j * 3 + 2]! + a * ea[j * 3 + 2]! + b * eb[j * 3 + 2]!;
      }
    }
    g.grid(n, 2, pts, {}, m);
  }
  if (caps) {
    const prof = Array.from(profile as ArrayLike<number>);
    for (const j of [0, n - 1]) {
      const ex = new THREE.Vector3(ea[j * 3]!, ea[j * 3 + 1]!, ea[j * 3 + 2]!);
      const ey = new THREE.Vector3(eb[j * 3]!, eb[j * 3 + 1]!, eb[j * 3 + 2]!);
      const ez = new THREE.Vector3().crossVectors(ex, ey);
      const p = new THREE.Vector3(path[j * 3]!, path[j * 3 + 1]!, path[j * 3 + 2]!);
      const cm = new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(p);
      g.prism(new THREE.Matrix4().multiplyMatrices(m, cm), prof, 0.02);
    }
  }
}

/** Circular arc stations in the local XY plane (centre (cx, cy), radius r, angles measured from +Y, clockwise). */
export interface ArcPath { path: Float32Array; ea: Float32Array; eb: Float32Array; n: number }

export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number, n: number, z = 0): ArcPath {
  const path = new Float32Array((n + 1) * 3);
  const ea = new Float32Array((n + 1) * 3);
  const eb = new Float32Array((n + 1) * 3);
  for (let j = 0; j <= n; j++) {
    const th = a0 + ((a1 - a0) * j) / n;
    const s = Math.sin(th);
    const c = Math.cos(th);
    path.set([cx + r * s, cy + r * c, z], j * 3);
    ea.set([s, c, 0], j * 3); // radial outward
    eb.set([0, 0, 1], j * 3); // depth axis
  }
  return { path, ea, eb, n: n + 1 };
}

/**
 * Stepped archivolt profile in (radial a, depth b): a plain ring body from `ri` to `ro`, half depth `hd`, with optional
 * raised bands on both faces.
 */
export function ringProfile(ri: number, ro: number, hd: number): number[] {
  return [ri, -hd, ro, -hd, ro, hd, ri, hd];
}

/**
 * Pleated drapery skirt / kilt: a lathe whose radius carries `folds` sine pleats. Radius goes from r0 (top) to r1 (hem)
 * over height h; the hem is scalloped. Lies between y0 (hem) and y0 + h (top) in the local frame.
 */
export function drapery(
  g: GeoBuilder, m: THREE.Matrix4, y0: number, h: number, rTop: number, rHem: number, folds: number, depth: number,
  rows = 8, seg = 48, seed = 0,
): void {
  const cols = seg + 1;
  const pts = new Float32Array((rows + 1) * cols * 3);
  for (let i = 0; i <= rows; i++) {
    const t = i / rows; // 0 = top, 1 = hem
    const r0 = lerp(rTop, rHem, Math.pow(t, 0.8));
    const amp = depth * (0.15 + 0.85 * t);
    const y = y0 + h * (1 - t);
    for (let j = 0; j < cols; j++) {
      const a = (j / seg) * TAU;
      const fold = Math.sin(folds * a + t * 1.3 + seed) * 0.62 + Math.sin(folds * 2.1 * a + seed * 2.0 + t * 2.0) * 0.18;
      const hem = i === rows ? Math.sin(folds * a + seed) * 0.12 * h : 0;
      const r = r0 + amp * fold;
      const k = (i * cols + j) * 3;
      pts[k] = Math.cos(a) * r;
      pts[k + 1] = y + hem;
      pts[k + 2] = Math.sin(a) * r;
    }
  }
  g.grid(rows + 1, cols, pts, { closeCols: true, flip: true }, m);
}

/** Cylinder / cone between two world points. */
export function rod(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, seg = 6): void {
  _v.set(bx - ax, by - ay, bz - az);
  const len = _v.length();
  if (len < 1e-5) return;
  _v.multiplyScalar(1 / len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), _v);
  const mat = new THREE.Matrix4().compose(new THREE.Vector3(ax, ay, az), q, new THREE.Vector3(1, 1, 1));
  g.cyl(mat, r, r, len, seg, 'both');
}

/** Cylinder along a direction in a frame matrix: radius r, from p to p + dir * len, with a cap style. */
export function cylAlong(
  g: GeoBuilder, base: THREE.Matrix4, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  rA: number, rB: number, seg = 8, caps: 'both' | 'top' | 'bottom' | 'none' = 'both',
): void {
  const d = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const len = d.length();
  if (len < 1e-5) return;
  d.multiplyScalar(1 / len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
  const mat = new THREE.Matrix4().compose(new THREE.Vector3(ax, ay, az), q, new THREE.Vector3(1, 1, 1));
  g.cyl(new THREE.Matrix4().multiplyMatrices(base, mat), rA, rB, len, seg, caps);
}

/** Wheel with spokes in the local XY plane (axis +Z) centred on the origin: rim torus, hub and spokes. */
export function spokedWheel(
  rim: GeoBuilder, spokes: GeoBuilder, base: THREE.Matrix4, R: number, nSpokes: number, rimR: number, seg = 20,
): void {
  const torusM = new THREE.Matrix4().multiplyMatrices(base, xf(0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4()));
  rim.torus(torusM, R, rimR, seg, 5);
  spokes.cyl(new THREE.Matrix4().multiplyMatrices(base, xf(0, 0, -rimR * 1.4, 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4())), R * 0.12, R * 0.12, rimR * 2.8, 8, 'both');
  for (let i = 0; i < nSpokes; i++) {
    const a = (i / nSpokes) * TAU;
    const sm = new THREE.Matrix4().multiplyMatrices(base, xf(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, 0, rimR * 0.9, R * 0.9, rimR * 0.9, 0, 0, a - Math.PI / 2, new THREE.Matrix4()));
    spokes.box(sm);
  }
}

/** Frame at (branch, s, u, h) as an LFrame (yaw so local -Z points downstream). */
export function frameAt(ctx: BuildContext, branch: number, s: number, u = 0, h = 0, pitch = 0): LFrame {
  const f = ctx.frame(branch, s, u, h);
  return new LFrame(f.x, f.y, f.z, f.yaw, pitch, 0);
}

/** Deterministic hash in [0,1) for integers (per-prop variation without consuming an rng stream). */
export function hash(i: number, salt = 0): number {
  let h = Math.imul(i + 0x9e3779b9 + salt * 0x85ebca6b, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Round arch ring (voussoirs as one smooth sweep) + piers' arrises are the caller's job. XY-plane arc ring through (cx, cy). */
export function archRing(
  g: GeoBuilder, m: THREE.Matrix4, cx: number, cy: number, ri: number, ro: number, hd: number, a0: number, a1: number, n: number,
): void {
  const ap = arcPath(cx, cy, (ri + ro) / 2, a0, a1, n);
  const half = (ro - ri) / 2;
  sweep(g, m, ap.path, ap.ea, ap.eb, ringProfile(-half, half, hd), false);
}
