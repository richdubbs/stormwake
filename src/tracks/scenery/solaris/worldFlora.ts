/**
 * Shared Solaris dressing primitives (start bay, harbor, islands): irregular foliage clumps, limestone crags, cypress,
 * olive and palm trees, bougainvillea and the draped hillside cover. Everything goes into the course's painted material
 * (see worldPaint.ts), so a whole garden costs no extra draws.
 */
import * as THREE from 'three/webgpu';
import { xf, type GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { P, paintAt, townPaint, type PaintIndex } from './worldPaint';

const TAU = Math.PI * 2;
type Rnd = () => number;

/** Where a patch of dressing merges: the build and the chunk anchor. */
export interface Plot { ctx: BuildContext; x: number; z: number }

const g = (at: Plot, index: PaintIndex, cast = true): GeoBuilder => paintAt(at.ctx, index, at.x, at.z, cast);

const _pts = new Float32Array(12 * 14 * 3);
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** An irregular closed lump: a latitude / longitude shell with jittered radii. `rows` x `cols` vertices. */
const _quad = new Float32Array(12);

export function lump(
  b: GeoBuilder, x: number, y: number, z: number, rx: number, ry: number, rz: number, rnd: Rnd,
  rows = 4, cols = 7, rough = 0.34, yaw = 0, pitch = 0, roll = 0, blocky = 0,
): void {
  const n = cols - 1;
  for (let i = 0; i < rows; i++) {
    const phi = (i / (rows - 1)) * Math.PI;
    const pole = i === 0 || i === rows - 1;
    let first = 1;
    for (let j = 0; j < cols; j++) {
      const a = (j / n) * TAU;
      let k = pole ? 1 : 1 + (rnd() - 0.5) * 2 * rough;
      if (j === 0) first = k;
      if (j === n) k = first;
      const o = (i * cols + j) * 3;
      const ring = pole && blocky > 0 ? 0.02 : Math.sin(phi); // a rock's poles stay a hair open: no zero normals
      _pts[o] = ring * Math.cos(a) * k;
      _pts[o + 1] = Math.cos(phi) * (pole ? 1 : 1 + (k - 1) * 0.6);
      _pts[o + 2] = ring * Math.sin(a) * k;
      if (blocky > 0) {
        // squared-off flanks and stepped beds: broken limestone, not an egg
        for (const c of [0, 2]) _pts[o + c] = Math.sign(_pts[o + c]!) * Math.abs(_pts[o + c]!) ** (1 - 0.45 * blocky);
        const y = _pts[o + 1]!;
        _pts[o + 1] = y + (Math.round(y * 2.4) / 2.4 - y) * 0.75 * blocky;
      }
    }
  }
  _e.set(pitch, yaw, roll, 'YXZ');
  _m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(rx, ry, rz));
  if (blocky <= 0) {
    b.grid(rows, cols, _pts.subarray(0, rows * cols * 3), { closeCols: true }, _m);
    return;
  }
  // rock: every facet gets its own normals, so the break lines stay crisp
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < n; j++) {
      for (let c = 0; c < 4; c++) {
        const o = ((i + (c >> 1)) * cols + j + (c & 1)) * 3;
        _quad[c * 3] = _pts[o]!; _quad[c * 3 + 1] = _pts[o + 1]!; _quad[c * 3 + 2] = _pts[o + 2]!;
      }
      b.grid(2, 2, _quad, {}, _m);
    }
  }
}

/** A shrub: two or three overlapping clumps sitting on the ground at y. */
export function shrub(at: Plot, x: number, y: number, z: number, size: number, rnd: Rnd, tint?: PaintIndex): void {
  const t = tint ?? (rnd() < 0.5 ? P.leafMaquis : rnd() < 0.5 ? P.leafOlive : P.leafDark);
  const b = g(at, t);
  lump(b, x, y + size * 0.35, z, size, size * 0.72, size * 0.9, rnd, 4, 6, 0.38, rnd() * TAU);
  if (rnd() < 0.55) {
    const a = rnd() * TAU;
    lump(b, x + Math.cos(a) * size * 0.9, y + size * 0.15, z + Math.sin(a) * size * 0.9, size * 0.65, size * 0.5, size * 0.6, rnd, 4, 5, 0.36, a);
  }
}

/** A slender Italian cypress: a ragged dark spindle on a short stem. */
export function cypress(at: Plot, x: number, y: number, z: number, h: number, rnd: Rnd): void {
  const b = g(at, rnd() < 0.8 ? P.leafDark : P.leafMaquis);
  const r = h * (0.095 + rnd() * 0.035);
  const rows = 7;
  const cols = 6;
  const prof = [0.35, 0.95, 1.0, 0.86, 0.62, 0.36, 0.02];
  const n = cols - 1;
  for (let i = 0; i < rows; i++) {
    let first = 1;
    for (let j = 0; j < cols; j++) {
      const a = (j / n) * TAU;
      let k = 1 + (rnd() - 0.5) * 0.45;
      if (j === 0) first = k;
      if (j === n) k = first;
      const o = (i * cols + j) * 3;
      // grid front = colDir x rowDir: columns turn clockwise seen from above while rows climb
      _pts[o] = Math.cos(-a) * prof[i]! * r * k;
      _pts[o + 1] = 0.25 + (i / (rows - 1)) * h;
      _pts[o + 2] = Math.sin(-a) * prof[i]! * r * k;
    }
  }
  b.grid(rows, cols, _pts.subarray(0, rows * cols * 3), { closeCols: true }, xf(x, y, z, 1, 1, 1, rnd() * TAU));
}

/** An old olive: crooked trunk and a broad silver-green crown in three clumps. */
export function olive(at: Plot, x: number, y: number, z: number, size: number, rnd: Rnd): void {
  const bark = g(at, P.bark);
  const lean = (rnd() - 0.5) * 0.5;
  bark.cyl(xf(x, y - 0.2, z, 1, 1, 1, rnd() * TAU, 0, lean), 0.24 * size, 0.13 * size, 1.9 * size, 5, 'none');
  const leaves = g(at, rnd() < 0.75 ? P.leafOlive : P.leafMaquis);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + rnd();
    const r = (0.75 + rnd() * 0.35) * size;
    lump(leaves, x + Math.cos(a) * 0.8 * size, y + (1.9 + rnd() * 0.7) * size, z + Math.sin(a) * 0.8 * size, r * 1.2, r * 0.78, r * 1.1, rnd, 4, 6, 0.38, a);
  }
}

/** A date palm: a curved ringed trunk and a crown of drooping fronds (both faces drawn). */
export function palm(at: Plot, x: number, y: number, z: number, h: number, rnd: Rnd): void {
  const bark = g(at, P.bark);
  const dir = rnd() * TAU;
  const bend = 0.1 + rnd() * 0.14;
  let px = x;
  let pz = z;
  let py = y - 0.2;
  const segs = 4;
  for (let i = 0; i < segs; i++) {
    const t = (i + 0.5) / segs;
    const tilt = bend * t * 1.4;
    const len = h / segs;
    bark.cyl(xf(px, py, pz, 1, 1, 1, dir, -tilt, 0), 0.3 - i * 0.032, 0.3 - i * 0.032 - 0.07, len + 0.12, 5, 'none');
    // pitch about local X tips the top toward local +Z for positive angles: follow the tip
    px += Math.sin(dir) * Math.sin(-tilt) * len;
    pz += Math.cos(dir) * Math.sin(-tilt) * len;
    py += Math.cos(tilt) * len;
  }
  const leaf = g(at, rnd() < 0.6 ? P.leafLime : P.leafMaquis);
  const fronds = 7;
  const pts = new Float32Array(2 * 4 * 3);
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * TAU + rnd() * 0.35;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const L = h * (0.36 + rnd() * 0.12);
    const lift = 0.35 + rnd() * 0.35;
    for (let j = 0; j < 4; j++) {
      const t = j / 3;
      const out = t * L;
      const up = Math.sin(t * Math.PI * 0.85) * L * 0.34 * lift * 2 - t * t * L * 0.36;
      const w = Math.sin(Math.min(1, t * 0.9 + 0.08) * Math.PI) * 0.46;
      for (let side = 0; side < 2; side++) {
        const k = (side * 4 + j) * 3;
        const sw = (side === 0 ? -1 : 1) * w;
        pts[k] = px + ca * out - sa * sw;
        pts[k + 1] = py + up - Math.abs(sw) * 0.35;
        pts[k + 2] = pz + sa * out + ca * sw;
      }
    }
    leaf.grid(2, 4, pts);
    leaf.grid(2, 4, pts, { flip: true });
  }
  lump(g(at, P.bark), px, py - 0.15, pz, 0.42, 0.42, 0.42, rnd, 4, 6, 0.2);
}

/** Bougainvillea spilling over an edge: a loose run of magenta blossom clumps with a little green. */
export function bougainvillea(at: Plot, x: number, y: number, z: number, tx: number, tz: number, len: number, rnd: Rnd): void {
  const bloom = g(at, P.bougain, false);
  const leaf = g(at, P.leafMaquis, false);
  const n = Math.max(3, Math.round(len / 0.95));
  for (let i = 0; i < n; i++) {
    const t = (i / Math.max(1, n - 1) - 0.5) * len;
    const drop = rnd() * rnd() * 1.9;
    const r = 0.24 + rnd() * 0.36;
    lump(rnd() < 0.74 ? bloom : leaf, x + tx * t + (rnd() - 0.5) * 0.3, y - drop, z + tz * t + (rnd() - 0.5) * 0.3, r * 1.15, r * (0.7 + rnd() * 0.6), r * 0.78, rnd, 4, 5, 0.45, Math.atan2(-tz, tx));
  }
}

/** A weathered limestone crag / boulder (centre at y). */
export function crag(
  at: Plot, x: number, y: number, z: number, rx: number, ry: number, rz: number, rnd: Rnd,
  yaw = 0, pitch = 0, roll = 0, rows = 6, cols = 9,
): void {
  lump(g(at, P.crag), x, y, z, rx * 0.92, ry, rz * 0.92, rnd, rows, cols, 0.44, yaw, pitch, roll, 1);
}

export interface CoverSample { x: number; y: number; z: number; cover: number }

/**
 * Drape the cut-out cover blanket over a surface sampled on a rows x cols lattice. `sample` returns null where there is
 * no ground. Quads whose corners are all bare are skipped, so the cost follows the vegetation.
 */
export function drapeCover(
  at: Plot, rows: number, cols: number, sample: (i: number, j: number, out: CoverSample) => boolean, maxStep = 7,
): number {
  const pts = new Float32Array(rows * cols * 3);
  const cov = new Float32Array(rows * cols);
  const ok = new Uint8Array(rows * cols);
  const s: CoverSample = { x: 0, y: 0, z: 0, cover: 0 };
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const k = i * cols + j;
      if (!sample(i, j, s)) continue;
      ok[k] = 1;
      pts[k * 3] = s.x; pts[k * 3 + 1] = s.y; pts[k * 3 + 2] = s.z;
      cov[k] = s.cover;
    }
  }
  // holes keep no stray vertex at the world origin: each borrows the position of the nearest sampled point
  let last = -1;
  for (let k = 0; k < rows * cols; k++) if (ok[k]) { last = k; break; }
  if (last < 0) return 0;
  for (let k = 0; k < rows * cols; k++) {
    if (ok[k]) { last = k; continue; }
    pts.copyWithin(k * 3, last * 3, last * 3 + 3);
  }
  const skip = (i: number, j: number): boolean => {
    const a = i * cols + j;
    const c = [a, a + 1, a + cols, a + cols + 1];
    if (c.some((k) => !ok[k])) return true;
    if (Math.max(cov[c[0]!]!, cov[c[1]!]!, cov[c[2]!]!, cov[c[3]!]!) < 0.18) return true;
    const ys = c.map((k) => pts[k * 3 + 1]!);
    return Math.max(...ys) - Math.min(...ys) > maxStep; // never stretch a curtain across a vertical face
  };
  let flip: boolean | null = null;
  let quads = 0;
  for (let i = 0; i + 1 < rows; i++) {
    for (let j = 0; j + 1 < cols; j++) {
      if (skip(i, j)) continue;
      quads++;
      if (flip === null) {
        const a = (i * cols + j) * 3;
        const b = a + 3;
        const c = a + cols * 3;
        // front face of GeoBuilder.grid is colDir x rowDir: it must look upward
        const cx = pts[b]! - pts[a]!;
        const cz = pts[b + 2]! - pts[a + 2]!;
        const rx = pts[c]! - pts[a]!;
        const rz = pts[c + 2]! - pts[a + 2]!;
        flip = cz * rx - cx * rz < 0;
      }
    }
  }
  if (quads === 0) return 0;
  const b = at.ctx.kit.customTerrain(townPaint(at.ctx).cover, at.x, at.z, false);
  b.grid(rows, cols, pts, { waterYs: cov, skipQuad: skip, flip: flip === true });
  return quads * 2;
}
