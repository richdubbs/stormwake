/**
 * Grotto Vault: procedural rock + plant geometry helpers (stalactites, columns, flowstone, boulders, fronds, pines).
 * Everything draws into a GeoBuilder in WORLD space (identity transform) so the dressing modules can place pieces
 * straight from cave cross-sections. Build-time only; the only randomness is the numeric `seed` each call gets.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';

export const TAU = Math.PI * 2;
const IDENT = new THREE.Matrix4();

/** Local frame: `m` = base * local(translate, scale, yaw/pitch/roll) (shared scratch matrix), `p` maps a local point to world. */
export class Frame {
  readonly base = new THREE.Matrix4();
  private readonly loc = new THREE.Matrix4();
  private readonly out = new THREE.Matrix4();
  constructor(x: number, y: number, z: number, yaw: number) { xf(x, y, z, 1, 1, 1, yaw, 0, 0, this.base); }
  m(lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
    xf(lx, ly, lz, sx, sy, sz, yaw, pitch, roll, this.loc);
    return this.out.multiplyMatrices(this.base, this.loc);
  }
  p(lx: number, ly: number, lz: number, out = new THREE.Vector3()): THREE.Vector3 { return out.set(lx, ly, lz).applyMatrix4(this.base); }
}

/** Loft a grid and make its FRONT face point toward (wx, wy, wz): the winding is picked from the middle quad. */
export function gridFacing(
  g: GeoBuilder, rows: number, cols: number, pts: ArrayLike<number>, wx: number, wy: number, wz: number,
  opts: { closeCols?: boolean; waterYs?: ArrayLike<number>; skipQuad?: (row: number, col: number) => boolean } = {},
): void {
  const r = Math.max(0, (rows >> 1) - 1);
  const c = Math.max(0, (cols >> 1) - 1);
  const P = (i: number, j: number, k: number): number => pts[(Math.min(rows - 1, i) * cols + Math.min(cols - 1, j)) * 3 + k]!;
  const cx = P(r, c + 1, 0) - P(r, c, 0);
  const cy = P(r, c + 1, 1) - P(r, c, 1);
  const cz = P(r, c + 1, 2) - P(r, c, 2);
  const rx = P(r + 1, c, 0) - P(r, c, 0);
  const ry = P(r + 1, c, 1) - P(r, c, 1);
  const rz = P(r + 1, c, 2) - P(r, c, 2);
  const nx = cy * rz - cz * ry;
  const ny = cz * rx - cx * rz;
  const nz = cx * ry - cy * rx;
  const flip = nx * wx + ny * wy + nz * wz < 0;
  g.grid(rows, cols, pts, { flip, ...opts }, IDENT);
}

export interface SpeleoOpts {
  seed: number;
  seg: number;
  rings: number;
  /** Horizontal tip lean (m). */
  lx?: number;
  lz?: number;
  /** Surface noise 0..1 (default 0.35). */
  rough?: number;
  /** Extra root flare (default 0.5). */
  flare?: number;
}

/**
 * Stalactite (up = false, hangs from its root at by) or stalagmite (up = true, rises from its root at by).
 * `len` metres to the tip, `r` root radius. Rows run bottom to top so the lathe winding (flip) is outward.
 */
export function speleothem(g: GeoBuilder, bx: number, by: number, bz: number, len: number, r: number, up: boolean, o: SpeleoOpts): void {
  const { seg, rings } = o;
  const pts = new Float32Array((rings + 1) * (seg + 1) * 3);
  const dir = up ? 1 : -1;
  const sd = o.seed * 3.17;
  const rough = o.rough ?? 0.35;
  const flare = o.flare ?? 0.5;
  for (let j = 0; j <= rings; j++) {
    const k = j / rings;
    const tt = up ? k : 1 - k; // 0 at the root, 1 at the tip
    const y = by + dir * len * tt;
    const lean = tt * tt;
    const cx = bx + (o.lx ?? 0) * lean;
    const cz = bz + (o.lz ?? 0) * lean;
    const rr = Math.max(0.02, r * Math.pow(1 - tt, 0.8) * (1 + flare * Math.exp(-tt * 7)) * (1 + 0.09 * Math.sin(tt * 13 + sd)));
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const n = fbm3(ca * 1.2 + sd, tt * 2.4 + sd * 0.3, sa * 1.2 - sd * 0.7, 2);
      const rv = rr * (1 + rough * (n - 0.5) * 2 * (1 - 0.5 * tt));
      const q = (j * (seg + 1) + i) * 3;
      pts[q] = cx + ca * rv;
      pts[q + 1] = y;
      pts[q + 2] = cz + sa * rv;
    }
  }
  g.grid(rings + 1, seg + 1, pts, { closeCols: true, flip: true }, IDENT);
}

/** A very thin soda straw: a 4-sided tapering tube, 8 triangles. */
export function straw(g: GeoBuilder, bx: number, by: number, bz: number, len: number, r: number, lx = 0, lz = 0): void {
  const pts = new Float32Array(3 * 5 * 3);
  for (let j = 0; j < 3; j++) {
    const tt = 1 - j / 2;
    const y = by - len * tt;
    const rr = Math.max(0.01, r * (1 - tt * 0.85));
    for (let i = 0; i <= 4; i++) {
      const a = (i / 4) * TAU;
      const q = (j * 5 + i) * 3;
      pts[q] = bx + lx * tt * tt + Math.cos(a) * rr;
      pts[q + 1] = y;
      pts[q + 2] = bz + lz * tt * tt + Math.sin(a) * rr;
    }
  }
  g.grid(3, 5, pts, { closeCols: true, flip: true }, IDENT);
}

export interface ColumnOpts {
  seed: number;
  seg: number;
  rings: number;
  rBase: number;
  rWaist: number;
  rTop: number;
  /** Where the stalactite and stalagmite halves fuse (0..1 of the height). */
  join?: number;
  lobes?: number;
}

/** Floor-to-roof pier: flared at both ends, thin where the two speleothems fused, fluted by lobes + noise. */
export function column(g: GeoBuilder, cx: number, cz: number, yBot: number, yTop: number, o: ColumnOpts): void {
  const { seg, rings } = o;
  const join = o.join ?? 0.5;
  const lobes = o.lobes ?? 5;
  const sd = o.seed * 2.31;
  const pts = new Float32Array((rings + 1) * (seg + 1) * 3);
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    const toBase = Math.pow(Math.max(0, 1 - t / Math.max(0.05, join)), 2.6);
    const toTop = Math.pow(Math.max(0, (t - join) / Math.max(0.05, 1 - join)), 2.6);
    const wob = 1 + 0.12 * Math.sin(t * 11 + sd) + 0.06 * Math.sin(t * 29 + sd * 2);
    const rr = (o.rWaist + (o.rBase - o.rWaist) * toBase + (o.rTop - o.rWaist) * toTop) * wob;
    const y = yBot + (yTop - yBot) * t;
    const sx = Math.sin(t * 3.1 + sd) * 0.18;
    const sz = Math.cos(t * 2.3 + sd) * 0.18;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const n = fbm3(ca * 1.1 + sd, t * 3.1 + sd, sa * 1.1, 2);
      const rv = rr * (1 + 0.1 * Math.sin(a * lobes + t * 4 + sd) + 0.2 * (n - 0.5));
      const q = (j * (seg + 1) + i) * 3;
      pts[q] = cx + sx + ca * rv;
      pts[q + 1] = y;
      pts[q + 2] = cz + sz + sa * rv;
    }
  }
  g.grid(rings + 1, seg + 1, pts, { closeCols: true, flip: true }, IDENT);
}

/** Noise-displaced boulder (flat-ish bottom) at (x, y, z) with radii rx, ry, rz, yawed. y is the centre. */
export function blob(
  g: GeoBuilder, x: number, y: number, z: number, rx: number, ry: number, rz: number, yaw: number, seed: number,
  seg = 8, rings = 5, amp = 0.3, strata = 0.05,
): void {
  const so = seed * 7.13;
  const pts = new Float32Array((rings + 1) * (seg + 1) * 3);
  for (let j = 0; j <= rings; j++) {
    const phi = Math.PI * (1 - j / rings);
    const uy = Math.cos(phi);
    const sr = Math.sin(phi);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      const ux = sr * Math.cos(a);
      const uz = sr * Math.sin(a);
      const n = fbm3(ux * 1.5 + so, uy * 1.5 + so * 0.37, uz * 1.5 - so * 0.61, 3);
      const r = (1 + amp * (n - 0.5) * 2) * (1 + strata * Math.sin(uy * 8 + so));
      const q = (j * (seg + 1) + i) * 3;
      pts[q] = ux * r;
      pts[q + 1] = Math.max(uy * r, -0.55 * r);
      pts[q + 2] = uz * r;
    }
  }
  g.grid(rings + 1, seg + 1, pts, { closeCols: true, flip: true }, xf(x, y, z, rx, ry, rz, yaw));
}

/**
 * Arching lanceolate frond (fern leaf): rises at `pitch` from (x, y, z) heading `yaw` (radians, atan2(dz, dx) in the
 * XZ plane), drooping by `droop` x length. V-folded along its midrib; emitted double-sided so it reads from below.
 */
export function frond(
  g: GeoBuilder, x: number, y: number, z: number, yaw: number, pitch: number, len: number, width: number, droop: number,
  rows = 3,
): void {
  const dx = Math.cos(yaw);
  const dz = Math.sin(yaw);
  const px = -dz;
  const pz = dx;
  const pts = new Float32Array((rows + 1) * 3 * 3);
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const hd = len * Math.cos(pitch) * t;
    const mx = x + dx * hd;
    const mz = z + dz * hd;
    const my = y + len * (Math.sin(pitch) * t - droop * t * t);
    const w = width * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + 0.9 * t)), 0.75) * (1 - 0.25 * t);
    for (let c = 0; c < 3; c++) {
      const side = c - 1;
      const q = (r * 3 + c) * 3;
      pts[q] = mx + px * w * side;
      pts[q + 1] = my + (c === 1 ? 0.14 * w : 0);
      pts[q + 2] = mz + pz * w * side;
    }
  }
  g.grid(rows + 1, 3, pts, { flip: false }, IDENT);
  g.grid(rows + 1, 3, pts, { flip: true }, IDENT);
}

/** A radial fern clump of n fronds. Returns the triangle count it emitted (approx). */
export function fernClump(
  g: GeoBuilder, x: number, y: number, z: number, n: number, len: number, seed: number, rnd: () => number, hang = false,
): void {
  for (let k = 0; k < n; k++) {
    const yaw = (k / n) * TAU + rnd() * 0.6 + seed;
    const l = len * (0.7 + rnd() * 0.5);
    const pitch = hang ? -0.15 + rnd() * 0.35 : 0.5 + rnd() * 0.6;
    frond(g, x, y, z, yaw, pitch, l, l * 0.16, hang ? 0.9 : 0.75 + rnd() * 0.4, 3);
  }
}

/** Thin hanging vine: a tapered 3-sided strand with sparse leaf pairs. */
export function vine(g: GeoBuilder, leaf: GeoBuilder, x: number, y: number, z: number, len: number, rnd: () => number, sway = 0.5): void {
  const rows = Math.max(3, Math.round(len / 1.6));
  const pts = new Float32Array((rows + 1) * 4 * 3);
  const sx = (rnd() - 0.5) * sway;
  const sz = (rnd() - 0.5) * sway;
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const rad = 0.03 * (1 - t * 0.6);
    const cx = x + sx * t * t * len * 0.3;
    const cz = z + sz * t * t * len * 0.3;
    for (let i = 0; i <= 3; i++) {
      const a = (i / 3) * TAU;
      const q = (r * 4 + i) * 3;
      pts[q] = cx + Math.cos(a) * rad;
      pts[q + 1] = y - len * t;
      pts[q + 2] = cz + Math.sin(a) * rad;
    }
  }
  // rows run top to bottom: reverse the winding of a lathe (which runs bottom to top)
  g.grid(rows + 1, 4, pts, { closeCols: true, flip: false }, IDENT);
  for (let r = 1; r < rows; r += 2) {
    const t = r / rows;
    const cx = x + sx * t * t * len * 0.3;
    const cz = z + sz * t * t * len * 0.3;
    const yaw = rnd() * TAU;
    frond(leaf, cx, y - len * t, cz, yaw, -0.2, 0.55 + rnd() * 0.4, 0.13, 0.5, 2);
  }
}

/**
 * Stylised coastal pine (stone pine / Aleppo style): leaning trunk with a few ragged crown tiers.
 * `trunk` receives the bark; `needles` the foliage. Base at (x, y, z).
 */
export function pine(
  trunk: GeoBuilder, needles: GeoBuilder, x: number, y: number, z: number, height: number, lean: number, yaw: number, seed: number,
  seg = 7,
): void {
  const lx = Math.cos(yaw) * lean;
  const lz = Math.sin(yaw) * lean;
  trunk.cyl(xf(x, y, z, 1, 1, 1, 0, 0, 0), height * 0.028, height * 0.016, height * 0.74, 5, 'none');
  const tiers = 5;
  for (let k = 0; k < tiers; k++) {
    const t = 0.34 + (k / tiers) * 0.62;
    const ty = y + height * t;
    const rad = height * (0.2 - k * 0.028) * (0.85 + 0.3 * fbm3(seed + k, 2, seed, 2));
    const th = height * (0.16 - k * 0.012);
    const cx = x + lx * t * height * 0.1;
    const cz = z + lz * t * height * 0.1;
    needles.cyl(xf(cx, ty, cz, 1, 1, 1, k * 1.1 + seed, 0, 0), rad, rad * 0.06, th, seg, 'bottom');
  }
}

/** Convert linear hash noise to a 0..1 value for placement code. */
export const nz = (x: number, y: number, z: number, oct = 2): number => fbm3(x, y, z, oct);
