/**
 * Shared helpers for the Ironvale start tunnel (intake*.ts). Build-time only: nothing here runs per frame.
 *
 *  - Env:   routes every static prop of the module into ONE spatial kit chunk (one draw call per material).
 *  - Poly:  flat-shaded polygon batch (quads, fans, convex prisms) merged into a kit builder in one go.
 *  - TF:    tunnel frame at a distance s: world position from (u right, h above water, d along travel).
 *  - faceGrid / strokes / text: lofted surfaces and stroke-font signage built from quads.
 *  - Own:   disposal bookkeeping for everything the module creates (never library materials).
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext, TrackFrame } from '../kit/types';

export type V3 = readonly [number, number, number];
export const TAU = Math.PI * 2;

export const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ───────────────────────────── disposal ─────────────────────────────

export class Own {
  readonly geos: THREE.BufferGeometry[] = [];
  readonly mats: THREE.Material[] = [];
  readonly objs: THREE.Object3D[] = [];
  private done = false;
  geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }
  mat<T extends THREE.Material>(m: T): T { this.mats.push(m); return m; }
  obj<T extends THREE.Object3D>(o: T, parent?: THREE.Object3D): T {
    if (parent) parent.add(o);
    this.objs.push(o);
    return o;
  }
  get disposed(): boolean { return this.done; }
  dispose(): void {
    if (this.done) return;
    this.done = true;
    for (const o of this.objs) {
      o.removeFromParent();
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    }
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.objs.length = 0; this.geos.length = 0; this.mats.length = 0;
  }
}

// ───────────────────────────── flat polygon batch ─────────────────────────────

export class Poly {
  private pos: number[] = [];
  private nrm: number[] = [];
  private idx: number[] = [];
  private n = 0;
  constructor(private readonly g: GeoBuilder) {}

  get triangles(): number { return this.idx.length / 3; }

  private push(verts: readonly V3[], nx: number, ny: number, nz: number): void {
    const base = this.n;
    for (const v of verts) { this.pos.push(v[0], v[1], v[2]); this.nrm.push(nx, ny, nz); this.n++; }
    for (let i = 1; i + 1 < verts.length; i++) this.idx.push(base, base + i, base + i + 1);
  }

  /** Convex polygon whose FRONT faces the point t. */
  face(verts: readonly V3[], tx: number, ty: number, tz: number): this {
    const a = verts[0]!; const b = verts[1]!; const c = verts[2]!;
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) return this;
    nx /= l; ny /= l; nz /= l;
    if (nx * (tx - a[0]) + ny * (ty - a[1]) + nz * (tz - a[2]) < 0) {
      this.push([...verts].reverse(), -nx, -ny, -nz);
    } else {
      this.push(verts, nx, ny, nz);
    }
    return this;
  }

  quad(a: V3, b: V3, c: V3, d: V3, t: V3): this { return this.face([a, b, c, d], t[0], t[1], t[2]); }

  /** Polygon whose front faces AWAY from the point p (p inside the solid). */
  faceAway(verts: readonly V3[], p: V3): this {
    const a = verts[0]!;
    return this.face(verts, 2 * a[0] - p[0], 2 * a[1] - p[1], 2 * a[2] - p[2]);
  }

  /** Extrude a convex ring along (dx, dy, dz): flat sides, optional caps; every face points away from the solid. */
  prism(ring: readonly V3[], dx: number, dy: number, dz: number, caps: 'both' | 'top' | 'none' = 'both'): this {
    const n = ring.length;
    let cx = 0; let cy = 0; let cz = 0;
    for (const v of ring) { cx += v[0]; cy += v[1]; cz += v[2]; }
    const inside: V3 = [cx / n + dx / 2, cy / n + dy / 2, cz / n + dz / 2];
    const up = (v: V3): V3 => [v[0] + dx, v[1] + dy, v[2] + dz];
    for (let i = 0; i < n; i++) {
      const a = ring[i]!; const b = ring[(i + 1) % n]!;
      this.faceAway([a, b, up(b), up(a)], inside);
    }
    if (caps !== 'none') this.faceAway(ring.map(up), inside);
    if (caps === 'both') this.faceAway(ring, inside);
    return this;
  }

  /** Skin between two matching convex rings (same vertex count): flat sides, end caps, all facing away from the solid. */
  loft(a: readonly V3[], b: readonly V3[], caps: 'both' | 'none' = 'both'): this {
    const n = a.length;
    let cx = 0; let cy = 0; let cz = 0;
    for (let i = 0; i < n; i++) {
      cx += a[i]![0] + b[i]![0]; cy += a[i]![1] + b[i]![1]; cz += a[i]![2] + b[i]![2];
    }
    const inside: V3 = [cx / (2 * n), cy / (2 * n), cz / (2 * n)];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.faceAway([a[i]!, a[j]!, b[j]!, b[i]!], inside);
    }
    if (caps === 'both') { this.faceAway(a, inside); this.faceAway(b, inside); }
    return this;
  }

  flush(): void {
    if (this.idx.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    geo.setIndex(this.n < 65536 ? new THREE.Uint16BufferAttribute(this.idx, 1) : new THREE.Uint32BufferAttribute(this.idx, 1));
    this.g.add(geo);
    geo.dispose();
    this.pos = []; this.nrm = []; this.idx = []; this.n = 0;
  }
}

// ───────────────────────────── routing ─────────────────────────────

/** All static geometry of the module goes to the kit chunk containing (X, Z): one draw per material. */
export class Env {
  readonly X = 1;
  readonly Z = -200;
  private readonly polys = new Map<GeoBuilder, Poly>();
  constructor(readonly ctx: BuildContext) {}

  g(kind: MaterialKind, cast = true): GeoBuilder { return this.ctx.kit.surface(kind, this.X, this.Z, cast); }
  e(color: string, intensity: number): GeoBuilder { return this.ctx.kit.emissive(color, intensity, this.X, this.Z); }
  c(mat: THREE.Material, cast = false): GeoBuilder { return this.ctx.kit.custom(mat, this.X, this.Z, cast); }

  private poly(b: GeoBuilder): Poly {
    let p = this.polys.get(b);
    if (!p) { p = new Poly(b); this.polys.set(b, p); }
    return p;
  }
  p(kind: MaterialKind, cast = true): Poly { return this.poly(this.g(kind, cast)); }
  pe(color: string, intensity: number): Poly { return this.poly(this.e(color, intensity)); }
  pc(mat: THREE.Material, cast = false): Poly { return this.poly(this.c(mat, cast)); }

  flush(): void {
    for (const p of this.polys.values()) p.flush();
    this.polys.clear();
  }
}

// ───────────────────────────── tunnel frame ─────────────────────────────

const _base = new THREE.Matrix4();
const _loc = new THREE.Matrix4();
const _out = new THREE.Matrix4();

export class TF {
  s = 0;
  x = 0; y = 0; z = 0;
  yaw = 0;
  hw = 24;
  /** Horizontal unit forward / right. */
  fx = 0; fz = -1; rx = 1; rz = 0;
  private readonly fr: TrackFrame = {} as TrackFrame;
  private readonly base = new THREE.Matrix4();

  constructor(private readonly ctx: BuildContext, private readonly branch = 0) {}

  set(s: number): this {
    const fr = this.ctx.frame(this.branch, s, 0, 0, this.fr);
    this.s = s;
    this.x = fr.cx; this.y = fr.cy; this.z = fr.cz;
    this.yaw = fr.yaw;
    this.hw = fr.halfWidth;
    const l = Math.hypot(fr.tx, fr.tz) || 1;
    this.fx = fr.tx / l; this.fz = fr.tz / l;
    this.rx = fr.rx; this.rz = fr.rz;
    xf(this.x, this.y, this.z, 1, 1, 1, this.yaw, 0, 0, this.base);
    return this;
  }

  /** World point at lateral u (right +), height h above the water, offset d along the direction of travel. */
  p(u: number, h: number, d = 0): V3 {
    return [this.x + this.rx * u + this.fx * d, this.y + h, this.z + this.rz * u + this.fz * d];
  }

  wx(u: number, d = 0): number { return this.x + this.rx * u + this.fx * d; }
  wz(u: number, d = 0): number { return this.z + this.rz * u + this.fz * d; }

  /** Matrix of a primitive placed at (u, h, d) of this frame: local -Z is the direction of travel. Scratch result. */
  m(u: number, h: number, d: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
    xf(u, h, -d, sx, sy, sz, yaw, pitch, roll, _loc);
    _base.copy(this.base);
    return _out.multiplyMatrices(_base, _loc);
  }

  /** Axis-aligned (to the frame) box centred at (u, h, d) with sizes (su, sh, sd along travel). */
  box(g: GeoBuilder, u: number, h: number, d: number, su: number, sh: number, sd: number, yaw = 0, pitch = 0, roll = 0): void {
    g.box(this.m(u, h, d, su, sh, sd, yaw, pitch, roll));
  }

  /** A square-section strut from frame point a to b (u, h, d triples). */
  strut(g: GeoBuilder, a: V3, b: V3, t: number, t2 = t): void {
    const pa = this.p(a[0], a[1], a[2]);
    const pb = this.p(b[0], b[1], b[2]);
    strutWorld(g, pa, pb, t, t2);
  }
}

/** A free local frame: origin + yaw (local -Z faces forward, +X right). Plain local coordinates, no tunnel mapping. */
export class Fr {
  private readonly base = new THREE.Matrix4();
  private readonly c: number;
  private readonly sn: number;
  constructor(readonly x: number, readonly y: number, readonly z: number, readonly yaw: number) {
    xf(x, y, z, 1, 1, 1, yaw, 0, 0, this.base);
    this.c = Math.cos(yaw);
    this.sn = Math.sin(yaw);
  }

  /** Scratch matrix of a primitive at local (lx, ly, lz). */
  m(lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
    xf(lx, ly, lz, sx, sy, sz, yaw, pitch, roll, _loc);
    _base.copy(this.base);
    return _out.multiplyMatrices(_base, _loc);
  }

  p(lx: number, ly: number, lz: number): V3 {
    return [this.x + this.c * lx + this.sn * lz, this.y + ly, this.z - this.sn * lx + this.c * lz];
  }

  box(g: GeoBuilder, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void {
    g.box(this.m(lx, ly, lz, sx, sy, sz, yaw, pitch, roll));
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _dv = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qp = new THREE.Vector3();
const _qs = new THREE.Vector3();
const _qm = new THREE.Matrix4();

/** Box of cross-section t x t2 spanning world points a to b. */
export function strutWorld(g: GeoBuilder, a: V3, b: V3, t: number, t2 = t): void {
  _dv.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _dv.length();
  if (len < 1e-5) return;
  _q.setFromUnitVectors(_up, _dv.multiplyScalar(1 / len));
  _qm.compose(_qp.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), _q, _qs.set(t, len, t2));
  g.box(_qm);
}

/**
 * Long box from world point a to b whose lateral axis stays horizontal and whose vertical axis stays up:
 * `w` is the horizontal width (perpendicular to the run), `h` the height.
 */
export function beamWorld(g: GeoBuilder, a: V3, b: V3, w: number, h: number): void {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const dz = b[2] - a[2];
  const hl = Math.hypot(dx, dz);
  const len = Math.hypot(hl, dy);
  if (len < 1e-5) return;
  xf((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, w, h, len, Math.atan2(-dx, -dz), Math.atan2(dy, hl), 0, _qm2);
  g.box(_qm2);
}
const _qm2 = new THREE.Matrix4();

/** Cylinder of radius r (top radius r1 optional) from world point a to b. */
export function cylWorld(g: GeoBuilder, a: V3, b: V3, r: number, seg = 8, r1 = r, caps: 'both' | 'none' = 'both'): void {
  _dv.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _dv.length();
  if (len < 1e-5) return;
  _q.setFromUnitVectors(_up, _dv.multiplyScalar(1 / len));
  _qm.compose(_qp.set(a[0], a[1], a[2]), _q, _qs.set(1, 1, 1));
  g.cyl(_qm, r, r1, len, seg, caps);
}

// ───────────────────────────── lofted grids ─────────────────────────────

/**
 * Loft a rows x cols grid whose FRONT face looks toward `ref` (a world point on the visible side), smooth normals.
 * Orientation is probed on the middle quad so callers never have to reason about winding.
 */
export function faceGrid(g: GeoBuilder, rows: number, cols: number, pts: Float32Array, ref: V3): void {
  const r = Math.max(0, Math.min(rows - 2, (rows - 1) >> 1));
  const P = (i: number, j: number, c: number): number => pts[(i * cols + j) * 3 + c]!;
  const ax = P(r, 0, 0); const ay = P(r, 0, 1); const az = P(r, 0, 2);
  const bx = P(r, 1, 0) - ax; const by = P(r, 1, 1) - ay; const bz = P(r, 1, 2) - az;
  const cx = P(r + 1, 0, 0) - ax; const cy = P(r + 1, 0, 1) - ay; const cz = P(r + 1, 0, 2) - az;
  const nx = by * cz - bz * cy; const ny = bz * cx - bx * cz; const nz = bx * cy - by * cx;
  const flip = nx * (ref[0] - ax) + ny * (ref[1] - ay) + nz * (ref[2] - az) < 0;
  g.grid(rows, cols, pts, { flip });
}

// ───────────────────────────── stroke font ─────────────────────────────

const SEG: Record<string, number[]> = {
  a: [0.3, 6, 3.1, 6], b: [3.2, 5.8, 3.2, 3.2], c: [3.2, 2.8, 3.2, 0.2], d: [0.3, 0, 3.1, 0],
  e: [0, 2.8, 0, 0.2], f: [0, 5.8, 0, 3.2], g: [0.3, 3, 3.1, 3],
};
const DIGITS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
const OCT = [[0.8, 0, 2.6, 0], [2.6, 0, 3.4, 1], [3.4, 1, 3.4, 5], [3.4, 5, 2.6, 6], [2.6, 6, 0.8, 6], [0.8, 6, 0, 5], [0, 5, 0, 1], [0, 1, 0.8, 0]];

const GLYPHS: Record<string, number[][]> = {
  A: [[0, 0, 1.7, 6], [1.7, 6, 3.4, 0], [0.6, 2.2, 2.8, 2.2]],
  B: [[0, 0, 0, 6], [0, 6, 2.6, 6], [2.6, 6, 3.4, 5.2], [3.4, 5.2, 3.4, 4.2], [3.4, 4.2, 2.6, 3.2], [2.6, 3.2, 0, 3.2], [2.6, 3.2, 3.4, 2.4], [3.4, 2.4, 3.4, 0.8], [3.4, 0.8, 2.6, 0], [2.6, 0, 0, 0]],
  C: [[3.4, 5, 2.6, 6], [2.6, 6, 0.8, 6], [0.8, 6, 0, 5], [0, 5, 0, 1], [0, 1, 0.8, 0], [0.8, 0, 2.6, 0], [2.6, 0, 3.4, 1]],
  D: [[0, 0, 0, 6], [0, 6, 2.4, 6], [2.4, 6, 3.2, 4.6], [3.2, 4.6, 3.2, 1.4], [3.2, 1.4, 2.4, 0], [2.4, 0, 0, 0]],
  E: [[0, 0, 0, 6], [0, 6, 3.2, 6], [0, 3, 2.6, 3], [0, 0, 3.2, 0]],
  F: [[0, 0, 0, 6], [0, 6, 3.2, 6], [0, 3, 2.6, 3]],
  G: [[3.4, 5, 2.6, 6], [2.6, 6, 0.8, 6], [0.8, 6, 0, 5], [0, 5, 0, 1], [0, 1, 0.8, 0], [0.8, 0, 2.6, 0], [2.6, 0, 3.4, 1], [3.4, 1, 3.4, 2.8], [3.4, 2.8, 1.8, 2.8]],
  H: [[0, 0, 0, 6], [3.2, 0, 3.2, 6], [0, 3, 3.2, 3]],
  I: [[1.2, 0, 1.2, 6], [0.2, 6, 2.2, 6], [0.2, 0, 2.2, 0]],
  K: [[0, 0, 0, 6], [0, 2.8, 3.2, 6], [0.9, 3.6, 3.4, 0]],
  L: [[0, 6, 0, 0], [0, 0, 3.2, 0]],
  M: [[0, 0, 0, 6], [0, 6, 1.7, 2.8], [1.7, 2.8, 3.4, 6], [3.4, 6, 3.4, 0]],
  N: [[0, 0, 0, 6], [0, 6, 3.2, 0], [3.2, 0, 3.2, 6]],
  O: OCT,
  P: [[0, 0, 0, 6], [0, 6, 2.8, 6], [2.8, 6, 3.2, 4.8], [3.2, 4.8, 2.8, 3.4], [2.8, 3.4, 0, 3.4]],
  R: [[0, 0, 0, 6], [0, 6, 2.8, 6], [2.8, 6, 3.2, 4.8], [3.2, 4.8, 2.8, 3.4], [2.8, 3.4, 0, 3.4], [1, 3.4, 3.3, 0]],
  S: [[3.2, 5.2, 2.6, 6], [2.6, 6, 0.8, 6], [0.8, 6, 0, 5], [0, 5, 0, 3.8], [0, 3.8, 0.8, 3], [0.8, 3, 2.6, 3], [2.6, 3, 3.4, 2.2], [3.4, 2.2, 3.4, 1], [3.4, 1, 2.6, 0], [2.6, 0, 0.8, 0], [0.8, 0, 0, 0.8]],
  T: [[0, 6, 3.4, 6], [1.7, 6, 1.7, 0]],
  U: [[0, 6, 0, 1], [0, 1, 0.8, 0], [0.8, 0, 2.6, 0], [2.6, 0, 3.4, 1], [3.4, 1, 3.4, 6]],
  V: [[0, 6, 1.7, 0], [3.4, 6, 1.7, 0]],
  W: [[0, 6, 0.9, 0], [0.9, 0, 1.7, 3.2], [1.7, 3.2, 2.5, 0], [2.5, 0, 3.4, 6]],
  X: [[0, 6, 3.4, 0], [3.4, 6, 0, 0]],
  Y: [[0, 6, 1.7, 3], [3.4, 6, 1.7, 3], [1.7, 3, 1.7, 0]],
  Z: [[0, 6, 3.2, 6], [3.2, 6, 0, 0], [0, 0, 3.2, 0]],
  '-': [[0.2, 3, 3, 3]],
  '>': [[0.2, 6, 3.2, 3], [3.2, 3, 0.2, 0]],
  '<': [[3.2, 6, 0.2, 3], [0.2, 3, 3.2, 0]],
  '!': [[1, 6, 1, 1.8], [1, 0.4, 1, 0]],
  '/': [[0, 0, 3.2, 6]],
  '^': [[0, 0, 1.7, 6], [1.7, 6, 3.4, 0]],
  ' ': [],
};

function glyph(ch: string): number[][] {
  if (ch >= '0' && ch <= '9') {
    const mask = DIGITS[ch.charCodeAt(0) - 48]!;
    return [...mask].map((k) => SEG[k]!);
  }
  return GLYPHS[ch] ?? [];
}

/** Advance of one character in glyph units (glyph height is 6). */
const ADV = 4.7;

export interface TextOpts {
  /** Letter height (m). */
  size: number;
  /** Stroke thickness as a fraction of the height (default 0.17). */
  weight?: number;
  /** Text anchor: 0 = origin at the left, 0.5 = centred, 1 = right. */
  anchor?: number;
}

/** Width in metres of a string at the given size. */
export function textWidth(text: string, size: number): number {
  return ((text.length * ADV - (ADV - 3.4)) * size) / 6;
}

/**
 * Stroke-font text built from flat quads on the plane spanned by `right` and `up` (unit vectors), baseline start
 * `origin`; the front faces `facing` (a world point on the reading side).
 */
export function drawText(poly: Poly, text: string, origin: V3, right: V3, up: V3, o: TextOpts, facing: V3): number {
  const k = o.size / 6;
  const w = (o.weight ?? 0.17) * 6 * k;
  const total = textWidth(text, o.size);
  const x0 = -(o.anchor ?? 0) * total;
  const P = (gx: number, gy: number): V3 => [
    origin[0] + right[0] * (x0 + gx * k) + up[0] * gy * k,
    origin[1] + right[1] * (x0 + gx * k) + up[1] * gy * k,
    origin[2] + right[2] * (x0 + gx * k) + up[2] * gy * k,
  ];
  for (let i = 0; i < text.length; i++) {
    const ox = i * ADV;
    for (const s of glyph(text[i]!)) {
      const ax = ox + s[0]!; const ay = s[1]!; const bx = ox + s[2]!; const by = s[3]!;
      let dx = bx - ax; let dy = by - ay;
      const l = Math.hypot(dx, dy) || 1;
      dx /= l; dy /= l;
      const hw = w / (2 * k);
      const ex = dx * hw; const ey = dy * hw; // square caps
      const nx = -dy * hw; const ny = dx * hw;
      poly.quad(
        P(ax - ex + nx, ay - ey + ny), P(bx + ex + nx, by + ey + ny), P(bx + ex - nx, by + ey - ny), P(ax - ex - nx, ay - ey - ny),
        facing,
      );
    }
  }
  return total;
}

// ───────────────────────────── misc ─────────────────────────────

export const smooth01 = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/** s samples covering [a, b] with a step of at most `step`. */
export function sSamples(a: number, b: number, step: number): number[] {
  const n = Math.max(1, Math.ceil((b - a) / step));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(a + ((b - a) * i) / n);
  return out;
}

/** The flat-shaded unit of a hazard chevron ">" pointing along +x, as a polygon ring in (x, y). */
export function chevronRing(w: number, h: number, t: number): Array<[number, number]> {
  return [[-w / 2, -h / 2], [w / 2 - t, -h / 2], [w / 2 + t * 0.2, 0], [w / 2 - t, h / 2], [-w / 2, h / 2], [-w / 2 + t, 0]];
}
