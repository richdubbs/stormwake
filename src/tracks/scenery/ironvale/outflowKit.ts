/**
 * Shared building blocks for the Ironvale outflow / vortex-lift sector (build time only, nothing here runs per frame):
 *  - Pose: a local frame whose primitives route into the SceneKit chunk under the pose origin
 *  - cylinders between two points, ring / arch bands, hazard chevron panels, pixel-font block lettering
 *  - Section: the interior cross-section of a conduit shell (ctx.terrain.tunnels[].outline) with inward normals
 *  - cliff-face lookup so wall-mounted props follow the real canyon rock
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import { clamp } from '../../../core/math';
import type { TunnelShellInfo } from '../terrain/api';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { chevronProfile } from '../dynamic/propGeo';
import { IRONVALE_SECTORS } from '../../layouts/ironvale';

export const TAU = Math.PI * 2;
export const HALF_PI = Math.PI / 2;

/** Sector distances on the main loop (spline s). */
export const SEC = {
  rapids0: IRONVALE_SECTORS['outflowRapids']!.s0,
  mouth: IRONVALE_SECTORS['vortexLift']!.s0,
  exit: IRONVALE_SECTORS['vortexLift']!.s1,
  end: IRONVALE_SECTORS['finalRun']!.s1,
};

// ───────────────────────────── colours (one emissive material per (colour, intensity): keep this list short) ─────────────────────────────

export const CYAN = '#00F0FF';
export const AMBER = '#ff9b26';
export const CRIMSON = '#ff2a38';
export const ICE = '#cfeeff';

/** The few emissive looks this sector uses (matches the booster / checkpoint modules where they overlap). */
export const GLOW = {
  cyan: [CYAN, 3.4] as const,
  cyanSoft: [CYAN, 1.8] as const,
  amber: [AMBER, 6] as const,
  crimson: [CRIMSON, 5] as const,
  ice: [ICE, 4] as const,
};
export type GlowKey = keyof typeof GLOW;

// ───────────────────────────── poses ─────────────────────────────

const _a = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** A local frame (translate + yaw/pitch/roll in YXZ order). Primitive helpers take local coordinates. */
export class Pose {
  readonly base = new THREE.Matrix4();
  private readonly loc = new THREE.Matrix4();
  private readonly out = new THREE.Matrix4();

  constructor(readonly ctx: BuildContext, x: number, y: number, z: number, readonly yaw = 0, pitch = 0, roll = 0) {
    xf(x, y, z, 1, 1, 1, yaw, pitch, roll, this.base);
  }

  static fromMatrix(ctx: BuildContext, m: THREE.Matrix4): Pose {
    const p = new Pose(ctx, 0, 0, 0);
    p.base.copy(m);
    return p;
  }

  get x(): number { return this.base.elements[12]!; }
  get y(): number { return this.base.elements[13]!; }
  get z(): number { return this.base.elements[14]!; }

  /** base * local(translate, scale, yaw/pitch/roll): scratch matrix, use immediately. */
  m(lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
    xf(lx, ly, lz, sx, sy, sz, yaw, pitch, roll, this.loc);
    return this.out.multiplyMatrices(this.base, this.loc);
  }

  /** base * an arbitrary local matrix (scratch result). */
  mm(local: THREE.Matrix4): THREE.Matrix4 { return this.out.multiplyMatrices(this.base, local); }

  /** World point of a local point. */
  pt(lx: number, ly: number, lz: number, out: THREE.Vector3 = _p): THREE.Vector3 { return out.set(lx, ly, lz).applyMatrix4(this.base); }

  /** A child frame at a local offset / rotation. */
  sub(lx: number, ly: number, lz: number, yaw = 0, pitch = 0, roll = 0): Pose {
    xf(lx, ly, lz, 1, 1, 1, yaw, pitch, roll, _a);
    return Pose.fromMatrix(this.ctx, new THREE.Matrix4().multiplyMatrices(this.base, _a));
  }

  surf(kind: MaterialKind, cast = true): GeoBuilder { return this.ctx.kit.surface(kind, this.x, this.z, cast); }
  emi(key: GlowKey): GeoBuilder { return this.ctx.kit.emissive(GLOW[key][0], GLOW[key][1], this.x, this.z); }
  terr(kind: MaterialKind, waterY: number): GeoBuilder {
    const b = this.ctx.kit.terrain(kind, this.x, this.z);
    b.waterY = waterY;
    return b;
  }

  box(g: GeoBuilder, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void {
    g.box(this.m(lx, ly, lz, sx, sy, sz, yaw, pitch, roll));
  }

  cyl(
    g: GeoBuilder, lx: number, ly: number, lz: number, rb: number, rt: number, h: number, seg = 10,
    caps: 'both' | 'top' | 'bottom' | 'none' = 'both', yaw = 0, pitch = 0, roll = 0,
  ): void {
    g.cyl(this.m(lx, ly, lz, 1, 1, 1, yaw, pitch, roll), rb, rt, h, seg, caps);
  }

  /** Cylinder between two LOCAL points (rb at a, rt at b). */
  pipe(g: GeoBuilder, a: readonly [number, number, number], b: readonly [number, number, number], rb: number, rt = rb, seg = 8, caps: 'both' | 'none' = 'both'): void {
    _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _d.length();
    if (len < 1e-4) return;
    _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
    _a.compose(_p.set(a[0], a[1], a[2]), _q, _s.set(1, 1, 1));
    g.cyl(this.mm(_a), rb, rt, len, seg, caps);
  }

  /** Square-section beam between two LOCAL points (cross-section t x t2). */
  beam(g: GeoBuilder, a: readonly [number, number, number], b: readonly [number, number, number], t: number, t2 = t): void {
    _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _d.length();
    if (len < 1e-4) return;
    _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
    _a.compose(_p.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), _q, _s.set(t, len, t2));
    g.box(this.mm(_a));
  }

  prism(g: GeoBuilder, profile: ArrayLike<number>, depth: number, lx: number, ly: number, lz: number, yaw = 0, pitch = 0, roll = 0, sx = 1, sy = 1, sz = 1): void {
    g.prism(this.m(lx, ly, lz, sx, sy, sz, yaw, pitch, roll), profile, depth);
  }
}

/** Pose at a track frame (+X right, +Y up, -Z forward), lifted by h above the surface at (s, u). */
export function trackPose(ctx: BuildContext, s: number, u = 0, h = 0, branch = 0): Pose {
  const f = ctx.frame(branch, s, u, h);
  return new Pose(ctx, f.x, f.y, f.z, f.yaw);
}

// ───────────────────────────── ring bands ─────────────────────────────

export interface RingBandOptions {
  rIn: number; rOut: number;
  /** Arc in radians in the local XY plane (angle 0 = +X, PI/2 = +Y). */
  a0: number; a1: number;
  /** Extrusion along local Z (z1 > z0 faces +Z on the front cap). */
  z0: number; z1: number;
  seg?: number;
  /** Skip faces: 'front' (+Z cap), 'back' (-Z cap), 'in' (intrados), 'out' (extrados). */
  skip?: ReadonlyArray<'front' | 'back' | 'in' | 'out' | 'ends'>;
  /** Ring centre offset in local Y (arches stand on a spring line). */
  cy?: number;
}

/** Extruded annular arc: front/back caps, intrados, extrados and end caps. Local XY plane, extruded along Z. */
export function ringBand(g: GeoBuilder, m: THREE.Matrix4, o: RingBandOptions): void {
  const seg = Math.max(3, Math.round(o.seg ?? 24));
  const cy = o.cy ?? 0;
  const skip = o.skip ?? [];
  const cols = seg + 1;
  const P = (r: number, a: number, z: number, out: Float32Array, k: number): void => {
    out[k] = Math.cos(a) * r; out[k + 1] = Math.sin(a) * r + cy; out[k + 2] = z;
  };
  const ring = (rIn: number, rOut: number, z: number): Float32Array => {
    const pts = new Float32Array(2 * cols * 3);
    for (let j = 0; j < cols; j++) {
      const a = o.a0 + ((o.a1 - o.a0) * j) / seg;
      P(rIn, a, z, pts, j * 3);
      P(rOut, a, z, pts, (cols + j) * 3);
    }
    return pts;
  };
  const wall = (r: number): Float32Array => {
    const pts = new Float32Array(2 * cols * 3);
    for (let j = 0; j < cols; j++) {
      const a = o.a0 + ((o.a1 - o.a0) * j) / seg;
      P(r, a, o.z0, pts, j * 3);
      P(r, a, o.z1, pts, (cols + j) * 3);
    }
    return pts;
  };
  // sweep direction: for a1 < a0 everything mirrors, so flip all
  const dir = o.a1 >= o.a0;
  if (!skip.includes('front')) g.grid(2, cols, ring(o.rIn, o.rOut, o.z1), { flip: dir }, m);
  if (!skip.includes('back')) g.grid(2, cols, ring(o.rIn, o.rOut, o.z0), { flip: !dir }, m);
  if (!skip.includes('in')) g.grid(2, cols, wall(o.rIn), { flip: dir }, m);
  if (!skip.includes('out')) g.grid(2, cols, wall(o.rOut), { flip: !dir }, m);
  if (!skip.includes('ends') && Math.abs(o.a1 - o.a0) < TAU - 1e-4) {
    for (const [a, flip] of [[o.a0, !dir], [o.a1, dir]] as const) {
      const pts = new Float32Array(4 * 3);
      P(o.rIn, a, o.z0, pts, 0); P(o.rOut, a, o.z0, pts, 3);
      P(o.rIn, a, o.z1, pts, 6); P(o.rOut, a, o.z1, pts, 9);
      g.grid(2, 2, pts, { flip }, m);
    }
  }
}

// ───────────────────────────── oriented grids ─────────────────────────────

/**
 * Loft a rows x cols grid so that its FRONT face looks toward (wx, wy, wz): the winding is flipped when the natural
 * (colDir x rowDir) normal of the middle quad points away from it. Avoids hand-deriving winding for every custom surface.
 */
export function facedGrid(
  g: GeoBuilder, rows: number, cols: number, pts: ArrayLike<number>, wx: number, wy: number, wz: number,
  m?: THREE.Matrix4, opts: { closeCols?: boolean; skipQuad?: (row: number, col: number) => boolean } = {},
): void {
  const i = Math.max(0, Math.min(rows - 2, (rows - 1) >> 1));
  const j = Math.max(0, Math.min(cols - 2, (cols - 1) >> 1));
  const P = (r: number, c: number, k: number): number => pts[(r * cols + c) * 3 + k]!;
  const cx = P(i, j + 1, 0) - P(i, j, 0); const cy = P(i, j + 1, 1) - P(i, j, 1); const cz = P(i, j + 1, 2) - P(i, j, 2);
  const rx = P(i + 1, j, 0) - P(i, j, 0); const ry = P(i + 1, j, 1) - P(i, j, 1); const rz = P(i + 1, j, 2) - P(i, j, 2);
  const nx = cy * rz - cz * ry;
  const ny = cz * rx - cx * rz;
  const nz = cx * ry - cy * rx;
  const flip = nx * wx + ny * wy + nz * wz < 0;
  const o = { flip, closeCols: opts.closeCols, skipQuad: opts.skipQuad };
  if (m) g.grid(rows, cols, pts, o, m);
  else g.grid(rows, cols, pts, o);
}

// ───────────────────────────── chevrons and lettering ─────────────────────────────

/**
 * Hazard chevron panel in the local XY plane facing +Z: a dark plate with `n` yellow V stripes pointing UP (rotate the
 * pose for other directions). `plate` and `stripe` are builders (e.g. rubber and hazard).
 */
export function chevronPanel(
  p: Pose, plate: GeoBuilder, stripe: GeoBuilder, cx: number, cy: number, cz: number, w: number, h: number, n: number,
  depth = 0.25, rotZ = 0,
): void {
  const base = p.sub(cx, cy, cz, 0, 0, rotZ);
  base.box(plate, 0, 0, -depth * 0.25, w, h, depth * 0.5);
  const pitch = h / n;
  const prof = chevronProfile(w * 0.46, pitch * 0.62, pitch * 0.34);
  for (let i = 0; i < n; i++) base.prism(stripe, prof, depth * 0.4, 0, -h / 2 + pitch * i, depth * 0.12);
}

const FONT: Record<string, readonly string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

interface Rect { x: number; y: number; w: number; h: number }

/** Greedy rectangle cover of a glyph: row runs merged with identical runs on the next row. */
function glyphRects(rows: readonly string[]): Rect[] {
  const out: Rect[] = [];
  const open = new Map<string, Rect>();
  for (let r = 0; r <= rows.length; r++) {
    const line = r < rows.length ? rows[r]! : '00000';
    const runs: Array<[number, number]> = [];
    for (let c = 0; c < line.length;) {
      if (line[c] === '1') {
        let e = c;
        while (e < line.length && line[e] === '1') e++;
        runs.push([c, e]);
        c = e;
      } else c++;
    }
    const nowOpen = new Set<string>();
    for (const [a, b] of runs) {
      const key = `${a}:${b}`;
      nowOpen.add(key);
      const cur = open.get(key);
      if (cur) cur.h += 1;
      else open.set(key, { x: a, y: r, w: b - a, h: 1 });
    }
    for (const key of [...open.keys()]) {
      if (!nowOpen.has(key)) { out.push(open.get(key)!); open.delete(key); }
    }
  }
  return out;
}

/** Width (in cells) of a block-lettered string. */
export function textWidth(text: string): number { return text.length * 6 - 1; }

/**
 * Block lettering in the local XY plane facing +Z, centred on (cx, cy) at `cell` metres per pixel (letters are 5 x 7
 * cells). Draws boxes of depth `depth` into `g`. Unknown characters are skipped.
 */
export function blockText(p: Pose, g: GeoBuilder, text: string, cx: number, cy: number, cz: number, cell: number, depth = 0.3): void {
  const w = textWidth(text) * cell;
  let x0 = cx - w / 2;
  for (const ch of text) {
    const rows = FONT[ch];
    if (rows) {
      for (const r of glyphRects(rows)) {
        p.box(g, x0 + (r.x + r.w / 2) * cell, cy + (3.5 - (r.y + r.h / 2)) * cell, cz, r.w * cell, r.h * cell, depth);
      }
    }
    x0 += 6 * cell;
  }
}

// ───────────────────────────── conduit sections ─────────────────────────────

/** Interior cross-section of a conduit shell at distance s: outline points (left foot -> crown -> right foot) + inward normals. */
export class Section {
  static readonly N = 24;
  readonly pts = new Float32Array((Section.N + 1) * 3);
  readonly nrm = new Float32Array((Section.N + 1) * 3);
  readonly cum = new Float32Array(Section.N + 1);
  /** Height of each outline point above the LOCAL water (banked surface) and its lateral offset. */
  readonly lh = new Float32Array(Section.N + 1);
  readonly uu = new Float32Array(Section.N + 1);
  bankTan = 0;
  total = 0;
  s = 0;
  // frame at the section
  x = 0; y = 0; z = 0; tx = 0; ty = 0; tz = -1; rx = 1; rz = 0; ux = 0; uy = 1; uz = 0; hw = 20;
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();

  constructor(private readonly ctx: BuildContext, private readonly shell: TunnelShellInfo) {}

  fill(s: number): this {
    const ctx = this.ctx;
    const def = this.shell.def;
    this.s = clamp(s, def.s0 + 0.05, def.s1 - 0.05);
    const f = ctx.frame(def.branch, this.s, 0, 0);
    this.x = f.x; this.y = f.y; this.z = f.z;
    this.tx = f.tx; this.ty = f.ty; this.tz = f.tz; this.rx = f.rx; this.rz = f.rz; this.hw = f.halfWidth;
    // ring-plane up = right x tangent
    let ux = -f.rz * f.ty;
    let uy = f.rz * f.tx - f.rx * f.tz;
    let uz = f.rx * f.ty;
    const l = Math.hypot(ux, uy, uz) || 1;
    ux /= l; uy /= l; uz /= l;
    this.ux = ux; this.uy = uy; this.uz = uz;
    this.shell.outline(this.s, Section.N, this.pts);
    const N = Section.N;
    this.bankTan = (ctx.frame(def.branch, this.s, 1, 0).y - ctx.frame(def.branch, this.s, -1, 0).y) / 2;
    const cx = this.x + ux * 3;
    const cy = this.y + uy * 3;
    const cz = this.z + uz * 3;
    this.total = 0;
    this.cum[0] = 0;
    for (let i = 0; i <= N; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(N, i + 1);
      this.a.set(this.pts[i1 * 3]! - this.pts[i0 * 3]!, this.pts[i1 * 3 + 1]! - this.pts[i0 * 3 + 1]!, this.pts[i1 * 3 + 2]! - this.pts[i0 * 3 + 2]!);
      this.b.set(f.tx, f.ty, f.tz).cross(this.a).normalize();
      const px = this.pts[i * 3]!; const py = this.pts[i * 3 + 1]!; const pz = this.pts[i * 3 + 2]!;
      if (this.b.x * (cx - px) + this.b.y * (cy - py) + this.b.z * (cz - pz) < 0) this.b.negate();
      this.nrm[i * 3] = this.b.x; this.nrm[i * 3 + 1] = this.b.y; this.nrm[i * 3 + 2] = this.b.z;
      if (i > 0) {
        this.total += Math.hypot(px - this.pts[(i - 1) * 3]!, py - this.pts[(i - 1) * 3 + 1]!, pz - this.pts[(i - 1) * 3 + 2]!);
        this.cum[i] = this.total;
      }
      const u = (px - f.x) * f.rx + (pz - f.z) * f.rz;
      this.uu[i] = u;
      this.lh[i] = py - (f.y + clamp(u, -f.halfWidth, f.halfWidth) * this.bankTan);
    }
    return this;
  }

  /** Height of outline point i above the section water level along the ring-plane up axis. */
  rel(i: number): number {
    return (this.pts[i * 3]! - this.x) * this.ux + (this.pts[i * 3 + 1]! - this.y) * this.uy + (this.pts[i * 3 + 2]! - this.z) * this.uz;
  }

  /** Point and inward normal at arc-length fraction f (0 left foot .. 1 right foot). */
  at(f: number, p: THREE.Vector3, n: THREE.Vector3): void {
    const d = clamp(f, 0, 1) * this.total;
    let i = 0;
    while (i < Section.N - 1 && this.cum[i + 1]! < d) i++;
    const seg = this.cum[i + 1]! - this.cum[i]!;
    const k = seg > 1e-6 ? (d - this.cum[i]!) / seg : 0;
    const P = this.pts;
    const Q = this.nrm;
    p.set(P[i * 3]! + (P[i * 3 + 3]! - P[i * 3]!) * k, P[i * 3 + 1]! + (P[i * 3 + 4]! - P[i * 3 + 1]!) * k, P[i * 3 + 2]! + (P[i * 3 + 5]! - P[i * 3 + 2]!) * k);
    n.set(Q[i * 3]! + (Q[i * 3 + 3]! - Q[i * 3]!) * k, Q[i * 3 + 1]! + (Q[i * 3 + 4]! - Q[i * 3 + 1]!) * k, Q[i * 3 + 2]! + (Q[i * 3 + 5]! - Q[i * 3 + 2]!) * k).normalize();
  }

  /** Arc-length fraction at which the wall reaches height h above the LOCAL water on one side (-1 left, +1 right); -1 when none. */
  fracAtHeight(side: -1 | 1, h: number): number {
    const N = Section.N;
    const step = side < 0 ? 1 : -1;
    let i = side < 0 ? 0 : N;
    for (let k = 0; k < N; k++, i += step) {
      const j = i + step;
      const r0 = this.lh[i]!;
      const r1 = this.lh[j]!;
      if (r0 <= h && r1 >= h && r1 > r0) {
        const f = (h - r0) / (r1 - r0);
        const c0 = this.cum[i]!;
        const c1 = this.cum[j]!;
        return (c0 + (c1 - c0) * f) / this.total;
      }
    }
    return -1;
  }

  /**
   * Band hugging the wall between arc fractions f0..f1 (inward facing): `width` along the track, standing `off` m off the
   * wall, with an optional raised ridge. m points along the arc; 2 rows (flat) or 3 rows (ridge).
   */
  band(g: GeoBuilder, f0: number, f1: number, width: number, off: number, ridge = 0, m = 10): void {
    const rows = ridge > 0 ? 3 : 2;
    const pts = new Float32Array(rows * (m + 1) * 3);
    const p = this.a;
    const n = this.b;
    const hw = width / 2;
    for (let i = 0; i <= m; i++) {
      this.at(f0 + ((f1 - f0) * i) / m, p, n);
      for (let r = 0; r < rows; r++) {
        const along = rows === 2 ? (r === 0 ? -hw : hw) : (r - 1) * hw;
        const out = off + (rows === 3 && r === 1 ? ridge : 0);
        const k = (r * (m + 1) + i) * 3;
        pts[k] = p.x + n.x * out + this.tx * along;
        pts[k + 1] = p.y + n.y * out + this.ty * along;
        pts[k + 2] = p.z + n.z * out + this.tz * along;
      }
    }
    g.grid(rows, m + 1, pts, { flip: true });
  }
}

/** Local frame lying ON the shell wall at arc fraction f: local +Z = inward normal, +X along the track (or against it), +Y up the wall. */
export function wallPose(ctx: BuildContext, sec: Section, f: number, along: number, off = 0, flipX = false): Pose {
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  sec.at(f, p, n);
  p.addScaledVector(n, off);
  p.x += sec.tx * along; p.y += sec.ty * along; p.z += sec.tz * along;
  const z = n.clone();
  const x = new THREE.Vector3(sec.tx, sec.ty, sec.tz);
  if (flipX) x.negate();
  const y = new THREE.Vector3().crossVectors(z, x).normalize();
  // re-orthogonalise x
  x.crossVectors(y, z).normalize();
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  m.setPosition(p);
  return Pose.fromMatrix(ctx, m);
}

// ───────────────────────────── canyon wall lookup ─────────────────────────────

export interface WallSample {
  /** Signed lateral offset (m) of the rock face at the requested height above the local edge water. */
  u: number;
  /** World position of that point and the local edge water height. */
  x: number; y: number; z: number; waterY: number;
  /** Face lean: horizontal run per metre of rise (0 = vertical). */
  lean: number;
  /** Horizontal unit vector pointing from the rock into the channel. */
  nx: number; nz: number;
}

/**
 * Where the canyon rock stands at main distance s, `h` m above the water at the channel edge, on one side
 * (-1 left, +1 right). Walks outward from the half-width until the terrain surface reaches the height.
 */
export function wallFace(ctx: BuildContext, s: number, side: -1 | 1, h: number, out: Partial<WallSample> = {}): WallSample {
  const c = ctx.frame(0, s, 0, 0);
  const hw = c.halfWidth;
  const edge = ctx.frame(0, s, side * hw, 0);
  const target = edge.y + h;
  const gi = ctx.ground as unknown as { lowestAbove?: (x: number, z: number, y: number) => number };
  // the first surface at or above the target height that is within a few metres of it (the rock face, not a roof far above)
  const probe = (u: number): number => {
    const f = ctx.frame(0, s, side * u, 0);
    if (gi.lowestAbove) {
      const v = gi.lowestAbove(f.x, f.z, target);
      return v > -900 && v <= target + 9 ? v : -1000;
    }
    const v = ctx.ground.heightAt(f.x, f.z);
    return v >= target ? v : -1000;
  };
  let u = hw + 60;
  let found = false;
  for (let k = 0; k <= 160 && !found; k++) {
    const uu = hw + k * 0.5;
    if (probe(uu) > -900) {
      u = uu;
      found = true;
    }
  }
  const f = ctx.frame(0, s, side * u, 0);
  const above = probe(u + 1.5);
  const rise = above > -900 ? Math.max(0.2, above - target) : 30;
  out.u = side * u;
  out.x = f.x; out.z = f.z; out.waterY = edge.y; out.y = target;
  out.lean = clamp(1.5 / rise, 0, 1.5);
  const len = Math.hypot(c.rx, c.rz) || 1;
  out.nx = (-side * c.rx) / len;
  out.nz = (-side * c.rz) / len;
  return out as WallSample;
}

/**
 * Pose on a canyon wall: local +Z points from the rock INTO the channel, +Y up, +X along the wall (against the travel
 * direction on the right wall, with it on the left). The pose is tilted by the face lean so flat panels lie on the rock.
 */
export function wallMount(ctx: BuildContext, s: number, side: -1 | 1, h: number, push = 0): { pose: Pose; face: WallSample } {
  const face = wallFace(ctx, s, side, h);
  const yaw = Math.atan2(face.nx!, face.nz!);
  const lean = Math.atan(face.lean!);
  const pose = new Pose(ctx, face.x! + face.nx! * push, face.y!, face.z! + face.nz! * push, yaw, -lean * 0.85, 0);
  return { pose, face };
}

// ───────────────────────────── small shared bits ─────────────────────────────

/** Deterministic hash in [0, 1). */
export function h01(i: number, salt = 0): number {
  let h = Math.imul(i + 0x9e3779b9 + salt * 7919, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Count scaled by the quality density (at least `min`). */
export const dens = (ctx: BuildContext, n: number, min = 1): number => Math.max(min, Math.round(n * ctx.q.density));
/** Radial segment count scaled by the quality detail (at least 5). */
export const segs = (ctx: BuildContext, n: number): number => Math.max(5, Math.round(n * ctx.q.detail));

/** Evenly spread subset selector: true for about `density` of the indices (always true on ultra). */
export const keep = (ctx: BuildContext, i: number, bias = 0.1): boolean => ctx.q.density >= 1 || ((i * 0.618034 + 0.17) % 1) < Math.min(1, ctx.q.density + bias);
