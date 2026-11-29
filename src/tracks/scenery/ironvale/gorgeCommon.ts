/**
 * Shared helpers of the Ironvale gorge sector (gorge.ts and gorge*.ts): canyon / wall probing against the real
 * terrain mesh, wall-conforming frames, rectangular lattice members, lofted tubes, catenaries, merging of fx meshes
 * into one draw call and a phased blink material for aircraft warning lights. Build-time only (except where noted).
 */
import * as THREE from 'three/webgpu';
import { attribute, float, fract, mix, smoothstep, vec3 } from 'three/tsl';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { GeoBuilder as GeoBuilderClass, xf } from '../kit/GeoBuilder';
import type { BuildContext, TrackFrame } from '../kit/types';
import { LFrame } from '../dynamic/propGeo';

export const TAU = Math.PI * 2;
export const GORGE_S0 = 2280;
export const GORGE_S1 = 3520;

/**
 * All gorge kit geometry is routed through TWO kit chunks (east / west of x = 0): the kit costs one draw per
 * (material, chunk), so the module stays at ~14 kit draws instead of one per 400 m cell. Pass these as the (x, z) of a sink.
 */
export const ZONE_Z = 900;
export const zoneX = (x: number): number => (x >= 0 ? 200 : -200);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth01 = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

// ───────────────────────────── canyon probe ─────────────────────────────

export interface WallSample {
  /** World position on the wall surface. */
  x: number; y: number; z: number;
  /** Horizontal unit normal pointing from the wall INTO the canyon. */
  nx: number; nz: number;
  /** Outward lean of the face (metres of horizontal retreat per metre of height). */
  lean: number;
  /** |u| of the wall at this height and the channel half width at s. */
  u: number; hw: number;
  /** Water elevation at the channel edge on this side. */
  waterY: number;
}

const IDENT = new THREE.Matrix4();

/** Queries of the generic canyon terrain (ctx.ground) along the main branch. Allocation-light, build-time only. */
export class Canyon {
  private readonly f: TrackFrame = {} as TrackFrame;
  private readonly f2: TrackFrame = {} as TrackFrame;

  constructor(readonly ctx: BuildContext) {}

  /** Centre frame at main s (new object each call: build-time convenience). */
  centre(s: number): TrackFrame { return this.ctx.frame(0, s, 0, 0, {} as TrackFrame); }

  /** Water elevation at (s, u). */
  waterY(s: number, u: number): number { return this.ctx.frame(0, s, u, 0, this.f2).y; }

  /**
   * |u| of the wall surface on `side` (-1 left, +1 right) at absolute height `yAbs` at distance s; NaN when the terrain
   * never reaches that height within 90 m of the channel (or the height is below the channel floor).
   */
  wallU(s: number, side: -1 | 1, yAbs: number): number {
    const f = this.ctx.frame(0, s, 0, 0, this.f);
    const g = this.ctx.ground;
    const hw = f.halfWidth;
    const at = (u: number): number => g.heightAt(f.cx + f.rx * side * u, f.cz + f.rz * side * u);
    let lo = Math.max(0.5, hw - 1.5);
    let hi = hw + 90;
    if (at(hi) < yAbs) return NaN;
    if (at(lo) >= yAbs) return lo;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid) >= yAbs) hi = mid; else lo = mid;
    }
    return hi;
  }

  /** Full wall sample (position, inward normal, lean). Returns false when the wall does not reach `yAbs`. */
  wall(s: number, side: -1 | 1, yAbs: number, out: WallSample): boolean {
    const u0 = this.wallU(s, side, yAbs);
    if (Number.isNaN(u0)) return false;
    const u1 = this.wallU(s, side, yAbs + 2.5);
    const u2 = this.wallU(s, side, yAbs - 2.5);
    const f = this.ctx.frame(0, s, 0, 0, this.f);
    out.x = f.cx + f.rx * side * u0;
    out.z = f.cz + f.rz * side * u0;
    out.y = yAbs;
    out.nx = -f.rx * side;
    out.nz = -f.rz * side;
    out.u = u0;
    out.hw = f.halfWidth;
    const hi = Number.isNaN(u1) ? u0 : u1;
    const lo = Number.isNaN(u2) ? u0 : u2;
    out.lean = Math.max(-0.25, Math.min(0.9, (hi - lo) / 5));
    out.waterY = this.ctx.frame(0, s, side * f.halfWidth, 0, this.f2).y;
    return true;
  }

  /**
   * Wall-conforming frame: origin on the wall at (s, side, yAbs), local +Z = into the canyon (horizontal), local +Y up
   * along the (leaning back) face, local +X along the wall (direction of travel for the left wall, against it for the
   * right wall: handedness). Stores the matrix in `frame.base`. Returns the sample, or null when there is no wall.
   */
  wallFrame(s: number, side: -1 | 1, yAbs: number, frame: LFrame, smp: WallSample): WallSample | null {
    if (!this.wall(s, side, yAbs, smp)) return null;
    const a = this.wallU(s - 3.5, side, yAbs);
    const b = this.wallU(s + 3.5, side, yAbs);
    const fa = this.ctx.frame(0, s - 3.5, 0, 0, this.f);
    const ax = fa.cx + fa.rx * side * (Number.isNaN(a) ? smp.u : a);
    const az = fa.cz + fa.rz * side * (Number.isNaN(a) ? smp.u : a);
    const fb = this.ctx.frame(0, s + 3.5, 0, 0, this.f);
    const bx = fb.cx + fb.rx * side * (Number.isNaN(b) ? smp.u : b);
    const bz = fb.cz + fb.rz * side * (Number.isNaN(b) ? smp.u : b);
    let tx = bx - ax;
    let tz = bz - az;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    // remove the part of the tangent along the normal
    const d = tx * smp.nx + tz * smp.nz;
    tx -= smp.nx * d; tz -= smp.nz * d;
    const tl2 = Math.hypot(tx, tz) || 1;
    tx /= tl2; tz /= tl2;
    // up along the face
    const lean = smp.lean;
    let yx = -smp.nx * lean;
    let yy = 1;
    let yz = -smp.nz * lean;
    const yl = Math.hypot(yx, yy, yz);
    yx /= yl; yy /= yl; yz /= yl;
    // choose X so that X x Y = Z points into the canyon
    let xx = tx; let xy = 0; let xz = tz;
    let zx = xy * yz - xz * yy;
    let zy = xz * yx - xx * yz;
    let zz = xx * yy - xy * yx;
    if (zx * smp.nx + zz * smp.nz < 0) {
      xx = -xx; xz = -xz;
      zx = xy * yz - xz * yy;
      zy = xz * yx - xx * yz;
      zz = xx * yy - xy * yx;
    }
    const zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    // re-orthogonalise Y
    yx = zy * xz - zz * xy;
    yy = zz * xx - zx * xz;
    yz = zx * xy - zy * xx;
    frame.base.makeBasis(_v1.set(xx, xy, xz), _v2.set(yx, yy, yz), _v3.set(zx, zy, zz)).setPosition(smp.x, smp.y, smp.z);
    return smp;
  }
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

/** Fresh sample record. */
export function newWallSample(): WallSample {
  return { x: 0, y: 0, z: 0, nx: 0, nz: 0, lean: 0, u: 0, hw: 0, waterY: 0 };
}

// ───────────────────────────── members and tubes ─────────────────────────────

const _dir = new THREE.Vector3();
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _bz = new THREE.Vector3();
const _ref = new THREE.Vector3();
const _mm = new THREE.Matrix4();

/**
 * Rectangular member from a to b (w across, h deep). `roll` is a reference vector for the section orientation
 * (default world up); `base` (optional) maps the points into world space.
 */
export function member(
  g: GeoBuilder, base: THREE.Matrix4 | null,
  ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  w: number, h: number = w, rx = 0, ry = 1, rz = 0,
): GeoBuilder {
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  if (len < 1e-5) return g;
  _by.copy(_dir).multiplyScalar(1 / len);
  _ref.set(rx, ry, rz);
  if (Math.abs(_by.dot(_ref)) > 0.96) _ref.set(Math.abs(_by.x) < 0.9 ? 1 : 0, 0, Math.abs(_by.x) < 0.9 ? 0 : 1);
  _bz.crossVectors(_ref, _by).normalize();
  _bx.crossVectors(_by, _bz);
  _mm.makeBasis(_bx.multiplyScalar(w), _by.multiplyScalar(len), _bz.multiplyScalar(h));
  _mm.setPosition((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
  if (base) _mm.premultiply(base);
  return g.box(_mm);
}

/** Loft a circular tube through the polyline `pts` (xyz triples). Parallel-transport frames, smooth normals. */
export function tubePath(
  g: GeoBuilder, pts: ArrayLike<number>, radius: number, seg = 6, base?: THREE.Matrix4,
  radiusAt?: (t: number) => number,
): void {
  const n = Math.floor(pts.length / 3);
  if (n < 2) return;
  const out = new Float32Array(n * (seg + 1) * 3);
  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  const P = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n - 1, i + 1);
    T.set(pts[i1 * 3]! - pts[i0 * 3]!, pts[i1 * 3 + 1]! - pts[i0 * 3 + 1]!, pts[i1 * 3 + 2]! - pts[i0 * 3 + 2]!).normalize();
    if (i === 0) {
      N.set(0, 1, 0);
      if (Math.abs(T.y) > 0.95) N.set(1, 0, 0);
      N.addScaledVector(T, -N.dot(T)).normalize();
    } else {
      N.addScaledVector(T, -N.dot(T)).normalize();
    }
    B.crossVectors(T, N);
    const r = radiusAt ? radiusAt(i / (n - 1)) : radius;
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * TAU;
      const c = Math.cos(a) * r;
      const s = Math.sin(a) * r;
      P.set(pts[i * 3]! + N.x * c + B.x * s, pts[i * 3 + 1]! + N.y * c + B.y * s, pts[i * 3 + 2]! + N.z * c + B.z * s);
      const k = (i * (seg + 1) + j) * 3;
      out[k] = P.x; out[k + 1] = P.y; out[k + 2] = P.z;
    }
  }
  g.grid(n, seg + 1, out, { closeCols: true }, base ?? IDENT);
}

/** Parabolic sag between two points (n samples, xyz triples); `sag` metres below the chord at mid span. */
export function sagLine(
  x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, sag: number, n: number, out?: Float32Array,
): Float32Array {
  const a = out ?? new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    a[i * 3] = lerp(x0, x1, t);
    a[i * 3 + 1] = lerp(y0, y1, t) - sag * 4 * t * (1 - t);
    a[i * 3 + 2] = lerp(z0, z1, t);
  }
  return a;
}

/** Small rounded-end pipe: cylinder along a to b. */
export function pipeBetween(
  g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, seg = 8,
  caps: 'both' | 'none' = 'both',
): void {
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  if (len < 1e-5) return;
  _by.copy(_dir).multiplyScalar(1 / len);
  const q = new THREE.Quaternion().setFromUnitVectors(_UP, _by);
  _mm.compose(_v1.set(ax, ay, az), q, _v2.set(1, 1, 1));
  g.cyl(_mm, r, r, len, seg, caps);
}
const _UP = new THREE.Vector3(0, 1, 0);

// ───────────────────────────── merging fx meshes ─────────────────────────────

/**
 * Merge mesh geometries (same attribute set) with baked matrices into ONE BufferGeometry. Used to put dozens of fx
 * waterfall strands into a single draw call. The caller owns (disposes) the result.
 */
export function mergeWithMatrices(items: ReadonlyArray<{ geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }>): THREE.BufferGeometry | null {
  if (items.length === 0) return null;
  const first = items[0]!.geo;
  const names = Object.keys(first.attributes);
  const sizes = names.map((k) => first.getAttribute(k).itemSize);
  let nv = 0;
  let ni = 0;
  for (const it of items) {
    nv += it.geo.getAttribute('position').count;
    ni += it.geo.getIndex()!.count;
  }
  const arrays = names.map((_, k) => new Float32Array(nv * sizes[k]!));
  const idx = new Uint32Array(ni);
  const v = new THREE.Vector3();
  let vo = 0;
  let io = 0;
  for (const it of items) {
    const pos = it.geo.getAttribute('position');
    names.forEach((name, k) => {
      const at = it.geo.getAttribute(name);
      const sz = sizes[k]!;
      const arr = arrays[k]!;
      for (let i = 0; i < at.count; i++) {
        if (name === 'position') {
          v.set(at.getX(i), at.getY(i), at.getZ(i)).applyMatrix4(it.matrix);
          arr[(vo + i) * 3] = v.x; arr[(vo + i) * 3 + 1] = v.y; arr[(vo + i) * 3 + 2] = v.z;
        } else {
          for (let c = 0; c < sz; c++) arr[(vo + i) * sz + c] = c === 0 ? at.getX(i) : c === 1 ? at.getY(i) : c === 2 ? at.getZ(i) : at.getW(i);
        }
      }
    });
    const ix = it.geo.getIndex()!;
    for (let i = 0; i < ix.count; i++) idx[io + i] = ix.getX(i) + vo;
    vo += pos.count;
    io += ix.count;
  }
  const out = new THREE.BufferGeometry();
  names.forEach((name, k) => out.setAttribute(name, new THREE.BufferAttribute(arrays[k]!, sizes[k]!)));
  out.setIndex(new THREE.BufferAttribute(nv < 65536 ? Uint16Array.from(idx) : idx, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// ───────────────────────────── blinking aircraft lights ─────────────────────────────

/** Many small emissive lamps in ONE draw call, each blinking with its own phase (vertex attribute) off the fx clock. */
export class BlinkerBatch {
  private readonly b = new GeoBuilderClass();
  private readonly ph: number[] = [];
  private count = 0;

  get lamps(): number { return this.count; }

  /** Add a lamp (small sphere + collar) at world (x, y, z) with a phase in [0, 1). */
  add(x: number, y: number, z: number, r: number, phase: number, seg = 8): void {
    const before = this.b.vertexCount;
    this.b.sphere(xf(x, y, z, r, r * 0.9, r), seg, Math.max(3, Math.floor(seg / 2)));
    const added = this.b.vertexCount - before;
    for (let i = 0; i < added; i++) this.ph.push(phase);
    this.count++;
  }

  build(time: { value: number }, color: string, gain: number, period: number): { mesh: THREE.Mesh; material: THREE.MeshBasicNodeMaterial } | null {
    if (this.count === 0) return null;
    const geo = this.b.build(false);
    geo.setAttribute('aPh', new THREE.BufferAttribute(Float32Array.from(this.ph), 1));
    const m = new THREE.MeshBasicNodeMaterial();
    m.name = 'gorge:blinker';
    const t = time as unknown as THREE.Node<'float'>;
    const ph = attribute('aPh', 'float');
    // slow double-flash obstruction-light cadence (smooth, 0 .. 1)
    const x = fract(t.div(period).add(ph));
    // WGSL rejects smoothstep with descending constant edges: falling ramps are written as (1 - rising)
    const flash = smoothstep(0.0, 0.05, x).mul(smoothstep(0.12, 0.2, x).oneMinus())
      .add(smoothstep(0.3, 0.35, x).mul(smoothstep(0.42, 0.5, x).oneMinus()));
    const c = new THREE.Color(color);
    m.colorNode = vec3(c.r, c.g, c.b).mul(mix(float(0.12), float(gain), flash));
    m.fog = false;
    const mesh = new THREE.Mesh(geo, m);
    mesh.name = 'gorge:blinkers';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return { mesh, material: m };
  }
}

/** Pulse multiplier helper for registered lights: a 0..1 envelope that mirrors the BlinkerBatch cadence. */
export function blinkPulse(time: number, period: number, phase: number): number {
  const x = (time / period + phase) % 1;
  const a = Math.min(1, Math.max(0, x / 0.05)) * Math.min(1, Math.max(0, (0.2 - x) / 0.08));
  const b = Math.min(1, Math.max(0, (x - 0.3) / 0.05)) * Math.min(1, Math.max(0, (0.5 - x) / 0.08));
  return Math.max(0, Math.min(1, a + b));
}

/** Cheap deterministic hash in [0,1) from integers. */
export function hash2(a: number, b = 0): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

export function newFrame(): LFrame { return new LFrame(); }
