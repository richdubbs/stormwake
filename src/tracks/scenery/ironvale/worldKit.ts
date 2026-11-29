/**
 * Shared toolbox of the Ironvale WORLD module (floodlight towers, alarm beacons, cyan strips, rim industry):
 *  - ownership/disposal of everything created outside the SceneKit,
 *  - `strut` (4-sided tube members for lattice steel), `orient` (basis matrices),
 *  - terrain probes: channel clearance index, rim finder, wall-surface solver,
 *  - merged beam cones, billboard halos, instanced lamp lenses,
 *  - the module's own TSL node materials (lens, halo, window, beams) with the shared lightning uniform.
 * Build-time code may allocate; nothing here runs per frame except the tiny typed-array writers.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, cos, dot, float, floor, fract,
  max as tslMax, mix, mx_noise_float, normalView, normalize, positionGeometry, positionView, positionWorld, pow,
  renderGroup, sin, smoothstep, step, uniform, uv, vec3, vec4,
} from 'three/tsl';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, TrackFrame } from '../kit/types';
import type { TrackSpline } from '../../TrackSpline';

export const AMBER = '#FF9B26';
export const CRIMSON = '#FF1A2B';
export const CYAN = '#00F0FF';
export const TAU = Math.PI * 2;
/** Beacon fan revolutions (rad/s) used by both the CPU fans and the halo shader. */
export const BEACON_SPIN = 2.6;

type F1 = THREE.Node<'float'>;

// ───────────────────────────── ownership ─────────────────────────────

/** Collects everything a module creates outside the SceneKit so one dispose() frees it (never library materials). */
export class Own {
  readonly geometries: THREE.BufferGeometry[] = [];
  readonly materials: THREE.Material[] = [];
  readonly objects: THREE.Object3D[] = [];
  readonly unsubs: Array<() => void> = [];
  private done = false;

  geo<T extends THREE.BufferGeometry>(g: T): T { this.geometries.push(g); return g; }
  mat<T extends THREE.Material>(m: T): T { this.materials.push(m); return m; }
  add<T extends THREE.Object3D>(o: T, parent: THREE.Object3D): T { this.objects.push(o); parent.add(o); return o; }
  dispose(): void {
    if (this.done) return;
    this.done = true;
    for (const u of this.unsubs) u();
    for (const o of this.objects) {
      o.removeFromParent();
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    }
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.unsubs.length = 0;
    this.objects.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
  }
}

// ───────────────────────────── small math ─────────────────────────────

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Static geometry of this module goes into ONE kit chunk (the whole lap): the handful of materials below cost exactly one
 * draw call each instead of one per 400 m chunk (the geometry is only ~50k triangles, cheaper than extra draws).
 * (x, z) is accepted for symmetry with kit.surface but ignored.
 */
const cq = (_v: number): number => 0;
/** Thin lattice steel does not enter the shadow pass (cost) - concrete masses do. */
export const steelB = (ctx: BuildContext, x: number, z: number): GeoBuilder => ctx.kit.surface('paintedSteel', cq(x), cq(z), false);
export const concB = (ctx: BuildContext, x: number, z: number): GeoBuilder => ctx.kit.surface('concrete', cq(x), cq(z));
export const darkB = (ctx: BuildContext, x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', cq(x), cq(z));
/** The module's three static emissive variants (few materials: crimson lamps, amber lamps, cold cyan-white glass). */
export const emCrimson = (ctx: BuildContext, x: number, z: number): GeoBuilder => ctx.kit.emissive('#FF1A2B', 6, cq(x), cq(z));
export const emAmber = (ctx: BuildContext, x: number, z: number): GeoBuilder => ctx.kit.emissive('#FF9B26', 6, cq(x), cq(z));
export const emCold = (ctx: BuildContext, x: number, z: number): GeoBuilder => ctx.kit.emissive('#8CF3FF', 3.4, cq(x), cq(z));
export const customB = (ctx: BuildContext, material: THREE.Material, x: number, z: number): GeoBuilder => ctx.kit.custom(material, cq(x), cq(z));

/** Yaw (about +Y, positive turns LEFT, 0 = -Z) of the horizontal direction (dx, dz). */
export const yawOf = (dx: number, dz: number): number => Math.atan2(-dx, -dz);

/** Column-major basis matrix: columns r*sx, u*sy, b*sz and translation p. Local -Z of the result is -b. */
export function orient(
  out: THREE.Matrix4, px: number, py: number, pz: number, r: THREE.Vector3, u: THREE.Vector3, b: THREE.Vector3,
  sx = 1, sy = 1, sz = 1,
): THREE.Matrix4 {
  return out.set(
    r.x * sx, u.x * sy, b.x * sz, px,
    r.y * sx, u.y * sy, b.y * sz, py,
    r.z * sx, u.z * sy, b.z * sz, pz,
    0, 0, 0, 1,
  );
}

/** Right/up/back basis for a look direction f (unit): local -Z = f. */
export function basisFor(f: THREE.Vector3, r: THREE.Vector3, u: THREE.Vector3, b: THREE.Vector3): void {
  b.copy(f).negate();
  r.set(0, 1, 0).cross(b);
  if (r.lengthSq() < 1e-6) r.set(1, 0, 0);
  r.normalize();
  u.copy(b).cross(r).normalize();
}

// ───────────────────────────── steel members ─────────────────────────────

const _ring = new Float32Array(30);

/**
 * Square-section tube between two points (8 triangles, smooth normals, open ends): angle iron, cables, rails.
 * `wa` / `wb` are the half widths at the two ends.
 */
export function strut(
  g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, wa: number, wb = wa,
): void {
  let dx = bx - ax;
  let dy = by - ay;
  let dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  dx /= len; dy /= len; dz /= len;
  // u = normalize(d x h), v = d x u
  let hx = 0; let hy = 1; let hz = 0;
  if (Math.abs(dy) > 0.92) { hx = 1; hy = 0; hz = 0; }
  let ux = dy * hz - dz * hy;
  let uy = dz * hx - dx * hz;
  let uz = dx * hy - dy * hx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vx = dy * uz - dz * uy;
  const vy = dz * ux - dx * uz;
  const vz = dx * uy - dy * ux;
  const s = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]] as const;
  for (let row = 0; row < 2; row++) {
    const px = row === 0 ? ax : bx;
    const py = row === 0 ? ay : by;
    const pz = row === 0 ? az : bz;
    const w = row === 0 ? wa : wb;
    for (let k = 0; k < 5; k++) {
      const a = s[k]![0] * w;
      const b = s[k]![1] * w;
      const o = (row * 5 + k) * 3;
      _ring[o] = px + ux * a + vx * b;
      _ring[o + 1] = py + uy * a + vy * b;
      _ring[o + 2] = pz + uz * a + vz * b;
    }
  }
  g.grid(2, 5, _ring, { closeCols: true });
}

const _ring3 = new Float32Array(24);
const TRI_C = [1, -0.5, -0.5, 1] as const;
const TRI_S = [0, 0.8660254, -0.8660254, 0] as const;

/** Triangular-section tube (6 triangles): braces, rails, rungs. `w` is the circumradius. */
export function strut3(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, w2 = w): void {
  let dx = bx - ax;
  let dy = by - ay;
  let dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  dx /= len; dy /= len; dz /= len;
  let hx = 0; let hy = 1; let hz = 0;
  if (Math.abs(dy) > 0.92) { hx = 1; hy = 0; hz = 0; }
  let ux = dy * hz - dz * hy;
  let uy = dz * hx - dx * hz;
  let uz = dx * hy - dy * hx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vx = dy * uz - dz * uy;
  const vy = dz * ux - dx * uz;
  const vz = dx * uy - dy * ux;
  for (let row = 0; row < 2; row++) {
    const px = row === 0 ? ax : bx;
    const py = row === 0 ? ay : by;
    const pz = row === 0 ? az : bz;
    const w0 = row === 0 ? w : w2;
    for (let k = 0; k < 4; k++) {
      const cc = TRI_C[k]!;
      const ss = TRI_S[k]!;
      const o = (row * 4 + k) * 3;
      _ring3[o] = px + (ux * cc + vx * ss) * w0;
      _ring3[o + 1] = py + (uy * cc + vy * ss) * w0;
      _ring3[o + 2] = pz + (uz * cc + vz * ss) * w0;
    }
  }
  g.grid(2, 4, _ring3, { closeCols: true });
}

// ───────────────────────────── channel / terrain probes ─────────────────────────────

/** Planar distance to the nearest channel EDGE over every branch (negative inside a channel). */
export class Course {
  private readonly cell = 256;
  private readonly cells = new Map<number, number[]>();
  private readonly nx: number[] = [];
  private readonly nz: number[] = [];
  private readonly nw: number[] = [];
  private readonly ny: number[] = [];

  constructor(spline: TrackSpline) {
    for (let b = 0; b < spline.branchCount; b++) {
      for (const n of spline.samples(b)) {
        const i = this.nx.length;
        this.nx.push(n.x); this.nz.push(n.z); this.nw.push(n.w); this.ny.push(n.y);
        const k = this.key(Math.floor(n.x / this.cell), Math.floor(n.z / this.cell));
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(i);
      }
    }
  }

  private key(ix: number, iz: number): number { return (ix + 512) * 1024 + (iz + 512); }

  /** Exact for results below ~190 m; larger distances are reported as 190. */
  clearance(x: number, z: number): number {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best = 190;
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const i = list[k]!;
          const d = Math.hypot(this.nx[i]! - x, this.nz[i]! - z) - this.nw[i]!;
          if (d < best) best = d;
        }
      }
    }
    return best;
  }

  /** Water height of the nearest node (any branch) within 130 m, or `fallback`. */
  waterNear(x: number, z: number, fallback: number): number {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best = Infinity;
    let y = fallback;
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const i = list[k]!;
          const d = Math.hypot(this.nx[i]! - x, this.nz[i]! - z);
          if (d < best) { best = d; y = this.ny[i]!; }
        }
      }
    }
    return y;
  }
}

export interface Site {
  x: number; y: number; z: number;
  /** Lateral offset (signed, + right) and the distance beyond the channel edge. */
  u: number; d: number;
  /** Local water height at the centreline and the horizontal direction pointing at the channel (unit). */
  waterY: number;
  inX: number; inZ: number;
  /** Tangent (direction of travel, horizontal unit). */
  tx: number; tz: number;
  s: number; side: number; hw: number;
  /** Ground relief within a 3 m radius (max - min). */
  relief: number;
}

export interface RimOptions {
  /** Metres beyond the detected crest to stand (footing setback). */
  setback?: number;
  /** Minimum distance from the channel edge. */
  dMin?: number;
  dMax?: number;
  /** Minimum height above the local water for the rim. */
  minRise?: number;
  /** Fraction of the max height in the search window the rim must reach. */
  reach?: number;
}

/**
 * Stand-point on the bank beside the channel at distance s: the first place beyond the wall/embankment where the ground
 * has levelled off near its crest. Returns null when there is no ground (tunnels, holes).
 */
export function findRim(ctx: BuildContext, course: Course, s: number, side: -1 | 1, o: RimOptions = {}): Site | null {
  const f = ctx.frame(0, s, 0);
  const hw = f.halfWidth;
  const dMin = o.dMin ?? 4;
  const dMax = o.dMax ?? 150;
  const waterY = f.cy;
  const probe = (d: number): number => {
    const u = side * (hw + d);
    return ctx.ground.heightAt(f.cx + f.rx * u, f.cz + f.rz * u);
  };
  let top = -1000;
  const gs: number[] = [];
  const ds: number[] = [];
  for (let d = dMin; d <= dMax; d += 2) {
    const g = probe(d);
    gs.push(g); ds.push(d);
    if (g > top) top = g;
  }
  if (top < waterY + 4) return null;
  const want = Math.max(waterY + (o.minRise ?? 14), waterY + (top - waterY) * (o.reach ?? 0.9));
  let pick = -1;
  for (let i = 1; i < gs.length - 1; i++) {
    if (gs[i]! < want) continue;
    const slope = Math.abs(gs[i + 1]! - gs[i - 1]!) / 4;
    if (slope > 0.32) continue;
    pick = i;
    break;
  }
  if (pick < 0) return null;
  const d = ds[pick]! + (o.setback ?? 6);
  const u = side * (hw + d);
  const x = f.cx + f.rx * u;
  const z = f.cz + f.rz * u;
  const y = ctx.ground.heightAt(x, z);
  if (y < -900) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const [ox, oz] of [[3, 0], [-3, 0], [0, 3], [0, -3]] as const) {
    const h = ctx.ground.heightAt(x + ox, z + oz);
    if (h < lo) lo = h;
    if (h > hi) hi = h;
  }
  const horiz = Math.hypot(f.rx, f.rz) || 1;
  const inx = -side * f.rx / horiz;
  const inz = -side * f.rz / horiz;
  if (course.clearance(x, z) < 8) return null;
  return {
    x, y, z, u, d, waterY, inX: inx, inZ: inz, tx: f.tx, tz: f.tz, s, side, hw, relief: hi - lo,
  };
}

/**
 * Lateral offset (beyond the channel edge, >= 0) at which the generic wall reaches `hAbove` metres over the edge
 * water: marches outward from the water and returns the first crossing. Null when there is no wall (open water).
 */
export function wallOffset(ctx: BuildContext, f: TrackFrame, side: -1 | 1, edgeWaterY: number, hAbove: number): number | null {
  const target = edgeWaterY + hAbove;
  let prevD = -1.5;
  let prevG = ground(ctx, f, side, prevD);
  for (let d = -1; d <= 40; d += 0.5) {
    const g = ground(ctx, f, side, d);
    if (g >= target && prevG < target) {
      const t = (target - prevG) / Math.max(1e-6, g - prevG);
      return prevD + (d - prevD) * t;
    }
    prevD = d;
    prevG = g;
  }
  return null;
}

function ground(ctx: BuildContext, f: TrackFrame, side: -1 | 1, d: number): number {
  const u = side * (f.halfWidth + d);
  return ctx.ground.heightAt(f.cx + f.rx * u, f.cz + f.rz * u);
}

export interface Spot { x: number; y: number; z: number; yMin: number; yMax: number }

/**
 * Nearest usable plot around (ax, az): a (2 half)^2 patch whose ground relief is <= maxRelief, with solid ground everywhere
 * and at least `minClear` metres from every channel edge. Searches outward in rings of 24 m.
 */
export function flatSpot(
  ctx: BuildContext, course: Course, ax: number, az: number, half: number, maxRelief: number, minClear: number, reach = 280,
): Spot | null {
  for (let r = 0; r <= reach; r += 24) {
    const n = r === 0 ? 1 : Math.max(8, Math.round((r * TAU) / 40));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU;
      const x = ax + Math.cos(a) * r;
      const z = az + Math.sin(a) * r;
      let lo = Infinity;
      let hi = -Infinity;
      let ok = true;
      for (let i = -1; i <= 1 && ok; i++) {
        for (let j = -1; j <= 1; j++) {
          const h = ctx.ground.heightAt(x + i * half, z + j * half);
          if (h < -900) { ok = false; break; }
          if (h < lo) lo = h;
          if (h > hi) hi = h;
        }
      }
      if (!ok || hi - lo > maxRelief) continue;
      if (course.clearance(x, z) < minClear + half) continue;
      return { x, y: ctx.ground.heightAt(x, z), z, yMin: lo, yMax: hi };
    }
  }
  return null;
}

/** Rotate a local (lx, lz) by yaw (about +Y, positive turns left) into world offsets. */
export function rotYaw(lx: number, lz: number, yaw: number, out: { x: number; z: number }): { x: number; z: number } {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  out.x = lx * c + lz * s;
  out.z = -lx * s + lz * c;
  return out;
}

// ───────────────────────────── merged strip geometry ─────────────────────────────

/** Triangle soup of every cyan strip (ribbons on walls, boxes on the powerhouse): one mesh with `fx.pulseStrip`. */
export class StripSink {
  readonly pos: number[] = [];
  readonly uvs: number[] = [];
  readonly idx: number[] = [];
  /** uv.x runs one pulse cycle per `period` metres. */
  readonly period = 22;
  get triangles(): number { return this.idx.length / 3; }

  /** A thin box along the horizontal direction (dx, dz) (unit), centred at (x, y, z); uv.x along its length. */
  box(x: number, y: number, z: number, length: number, thick: number, dx: number, dz: number): void {
    const hl = length / 2;
    const ht = thick / 2;
    const cx = -dz;
    const cz = dx;
    const u1 = length / this.period;
    // corners: (along -/+) x (up -/+) x (across -/+)
    const P = (a: number, b: number, c: number): [number, number, number] => [x + dx * a + cx * c, y + b, z + dz * a + cz * c];
    const faces: Array<Array<[number, number, number]>> = [
      [P(-hl, ht, -ht), P(hl, ht, -ht), P(hl, ht, ht), P(-hl, ht, ht)], // top
      [P(-hl, -ht, ht), P(hl, -ht, ht), P(hl, -ht, -ht), P(-hl, -ht, -ht)], // bottom
      [P(-hl, -ht, ht), P(hl, -ht, ht), P(hl, ht, ht), P(-hl, ht, ht)], // +across
      [P(hl, -ht, -ht), P(-hl, -ht, -ht), P(-hl, ht, -ht), P(hl, ht, -ht)], // -across
    ];
    for (const f of faces) {
      const base = this.pos.length / 3;
      f.forEach((v, i) => {
        this.pos.push(v[0], v[1], v[2]);
        this.uvs.push(i === 0 || i === 3 ? 0 : u1, i < 2 ? 0 : 1);
      });
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  build(own: Own, parent: THREE.Object3D, material: THREE.Material, name: string): THREE.Mesh | null {
    if (this.idx.length === 0) return null;
    const g = own.geo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setIndex(this.pos.length / 3 < 65536 ? new THREE.Uint16BufferAttribute(this.idx, 1) : new THREE.Uint32BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 1;
    return own.add(mesh, parent);
  }
}

// ───────────────────────────── beams ─────────────────────────────

/** Many additive cones merged into ONE geometry (uv.x around the axis, uv.y 0 at the lamp -> 1 at the far end). */
export class BeamBatch {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly uvs: number[] = [];
  private readonly ph: number[] = [];
  private readonly idx: number[] = [];
  get count(): number { return this.idx.length / 6; }
  get triangles(): number { return this.idx.length / 3; }

  add(
    px: number, py: number, pz: number, dx: number, dy: number, dz: number, length: number, r0: number, r1: number,
    phase: number, segs: number, rows: number,
  ): void {
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;
    let hx = 0; let hy = 1; let hz = 0;
    if (Math.abs(dy) > 0.92) { hx = 1; hy = 0; hz = 0; }
    let ax = dy * hz - dz * hy;
    let ay = dz * hx - dx * hz;
    let az = dx * hy - dy * hx;
    const al = Math.hypot(ax, ay, az) || 1;
    ax /= al; ay /= al; az /= al;
    const bx = dy * az - dz * ay;
    const by = dz * ax - dx * az;
    const bz = dx * ay - dy * ax;
    const base = this.pos.length / 3;
    const slope = (r1 - r0) / length;
    for (let j = 0; j <= rows; j++) {
      const t = j / rows;
      const r = r0 + (r1 - r0) * t;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * TAU;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const rx = ax * c + bx * s;
        const ry = ay * c + by * s;
        const rz = az * c + bz * s;
        this.pos.push(px + dx * t * length + rx * r, py + dy * t * length + ry * r, pz + dz * t * length + rz * r);
        const nx = rx - dx * slope;
        const ny = ry - dy * slope;
        const nz = rz - dz * slope;
        const nl = Math.hypot(nx, ny, nz) || 1;
        this.nrm.push(nx / nl, ny / nl, nz / nl);
        this.uvs.push(i / segs, t);
        this.ph.push(phase);
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < segs; i++) {
        const a = base + j * (segs + 1) + i;
        const b = a + 1;
        const c = a + segs + 1;
        const d = c + 1;
        this.idx.push(a, c, b, b, c, d);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aBeam', new THREE.Float32BufferAttribute(this.ph, 1));
    g.setIndex(this.pos.length / 3 < 65536 ? new THREE.Uint16BufferAttribute(this.idx, 1) : new THREE.Uint32BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

// ───────────────────────────── halos (billboards) ─────────────────────────────

export const HALO_SODIUM = 0;
export const HALO_AIRCRAFT = 1;
export const HALO_BEACON = 2;
export const HALO_STEADY = 3;

/**
 * Instanced camera-facing glare quads in ONE draw call. Per instance: centre, (size, phase, mode, spin) and an HDR colour.
 * The vertex shader builds the quad in view space, so no per-frame CPU work is needed for static lamps; dynamic fields
 * (vehicle lights) just rewrite their arrays and flag the attributes.
 */
export class HaloField {
  readonly centers: Float32Array;
  readonly params: Float32Array;
  readonly colors: Float32Array;
  readonly geometry: THREE.InstancedBufferGeometry;
  readonly mesh: THREE.Mesh;
  private readonly aCenter: THREE.InstancedBufferAttribute;
  private readonly aHalo: THREE.InstancedBufferAttribute;
  private readonly aColor: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor(readonly capacity: number, material: THREE.Material, dynamic: boolean, name: string) {
    const cap = Math.max(1, capacity);
    this.centers = new Float32Array(cap * 3);
    this.params = new Float32Array(cap * 4);
    this.colors = new Float32Array(cap * 3);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aCenter = new THREE.InstancedBufferAttribute(this.centers, 3);
    this.aHalo = new THREE.InstancedBufferAttribute(this.params, 4);
    this.aColor = new THREE.InstancedBufferAttribute(this.colors, 3);
    if (dynamic) {
      this.aCenter.setUsage(THREE.DynamicDrawUsage);
      this.aColor.setUsage(THREE.DynamicDrawUsage);
    }
    g.setAttribute('aCenter', this.aCenter);
    g.setAttribute('aHalo', this.aHalo);
    g.setAttribute('aColor', this.aColor);
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
    this.geometry = g;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 7;
  }

  get count(): number { return this.n; }

  /** Appends a halo; returns its index (or -1 when full). `col` is linear HDR rgb. */
  add(x: number, y: number, z: number, size: number, phase: number, mode: number, spin: number, r: number, g: number, b: number): number {
    if (this.n >= this.capacity) return -1;
    const i = this.n++;
    this.centers[i * 3] = x; this.centers[i * 3 + 1] = y; this.centers[i * 3 + 2] = z;
    this.params[i * 4] = size; this.params[i * 4 + 1] = phase; this.params[i * 4 + 2] = mode; this.params[i * 4 + 3] = spin;
    this.colors[i * 3] = r; this.colors[i * 3 + 1] = g; this.colors[i * 3 + 2] = b;
    this.geometry.instanceCount = this.n;
    return i;
  }

  /** Dynamic update of one halo's position (and size). */
  move(i: number, x: number, y: number, z: number): void {
    this.centers[i * 3] = x; this.centers[i * 3 + 1] = y; this.centers[i * 3 + 2] = z;
  }

  flag(): void { this.aCenter.needsUpdate = true; }
  flagAll(): void { this.aCenter.needsUpdate = true; this.aHalo.needsUpdate = true; this.aColor.needsUpdate = true; }
}

// ───────────────────────────── materials ─────────────────────────────

export interface WorldMaterials {
  /** Lightning flash 0..1: brightens windows and aircraft/beacon halos. */
  readonly lightning: { value: number };
  readonly lens: THREE.MeshBasicNodeMaterial;
  readonly halo: THREE.MeshBasicNodeMaterial;
  readonly window: THREE.MeshBasicNodeMaterial;
  readonly floodBeam: THREE.MeshBasicNodeMaterial;
  readonly fanBeam: THREE.MeshBasicNodeMaterial;
  dispose(): void;
}

const lin = (hex: string): THREE.Color => new THREE.Color(hex);

const hash1 = (p: F1): F1 => fract(sin(p.mul(12.9898)).mul(43758.5453));

/** Additive cone material: soft fresnel edges, rain streaks drifting down through the shaft. */
function beamMaterial(
  T: F1, color: string, gain: number, strength: number, rain: number, name: string, fan = false,
): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.fog = false;
  const h01 = uv().y;
  const around = uv().x;
  const phase = attribute('aBeam', 'float');
  const viewDir = normalize(positionView.negate());
  const facing = abs(dot(normalView, viewDir));
  // radial gradient: opaque only where the shell faces the eye, exactly zero at the silhouette (no hard cone edge)
  const radial = pow(facing, 2.1);
  // longitudinal gradient: soft start at the lamp, long smooth fade to nothing at the open far end (no capped tip)
  const along = smoothstep(0.0, 0.16, h01).mul(pow(h01.oneMinus(), 1.6));
  const streak = mx_noise_float(vec3(around.mul(31).add(phase.mul(7)), positionWorld.y.mul(0.16).add(T.mul(8.5)), phase)).mul(0.5).add(0.5);
  const billow = mx_noise_float(vec3(around.mul(4.5).add(phase), h01.mul(3.2).sub(T.mul(0.35)), phase.mul(1.7))).mul(0.5).add(0.5);
  const rainK = mix(float(1), streak.mul(1.4).add(0.25), rain).mul(billow.mul(0.8).add(0.5));
  const flick = sin(T.mul(9).add(phase.mul(17))).mul(0.5).add(sin(T.mul(23.7).add(phase.mul(31))).mul(0.5)).mul(0.05).add(1);
  // thinner / dimmer close to the camera, fully developed from ~45 m
  const nearFade = smoothstep(5.0, 45.0, positionView.length());
  const c = lin(color);
  m.colorNode = vec3(c.r, c.g, c.b).mul(gain);
  let op = radial.mul(along).mul(rainK).mul(flick).mul(nearFade).mul(strength);
  if (fan) op = op.mul(attribute('aFan', 'float'));
  m.opacityNode = clamp(op, 0, 1);
  return m;
}

export function makeWorldMaterials(ctx: BuildContext): WorldMaterials {
  const T = ctx.fx.time as unknown as F1;
  const uLight = uniform(0).setGroup(renderGroup);
  const L = uLight as unknown as F1;

  // ── lamp lens quads (instanced; per-instance phase, tone, gain) ──
  const lens = new THREE.MeshBasicNodeMaterial();
  lens.name = 'ironvale:lens';
  {
    const lamp = attribute('aLamp', 'vec4');
    const deep = lin('#FF8A1C');
    const pale = lin('#FFC983');
    const flick = sin(T.mul(lamp.x.mul(5).add(8)).add(lamp.x.mul(61))).mul(0.045).add(0.955);
    const e = abs(uv().x.sub(0.5)).max(abs(uv().y.sub(0.5))).mul(2);
    const rim = smoothstep(0.55, 1.0, e).mul(0.45).oneMinus();
    lens.colorNode = mix(vec3(deep.r, deep.g, deep.b), vec3(pale.r, pale.g, pale.b), lamp.y).mul(lamp.z.mul(flick).mul(rim));
  }

  // ── halo / glare billboards ──
  const halo = new THREE.MeshBasicNodeMaterial();
  halo.name = 'ironvale:halo';
  halo.transparent = true;
  halo.depthWrite = false;
  halo.blending = THREE.AdditiveBlending;
  halo.side = THREE.DoubleSide;
  halo.fog = false;
  {
    const centre = attribute('aCenter', 'vec3');
    const hp = attribute('aHalo', 'vec4');
    const col = attribute('aColor', 'vec3');
    const mv = cameraViewMatrix.mul(vec4(centre, 1));
    const distV = mv.z.negate();
    // never bigger than ~9 % of the viewing distance: close glares stay small instead of filling the frame
    const size = hp.x.min(distV.mul(0.09).max(0.6));
    const q = positionGeometry.xy;
    const push = size.mul(0.6).min(8);
    halo.vertexNode = cameraProjectionMatrix.mul(vec4(mv.x.add(q.x.mul(size)), mv.y.add(q.y.mul(size)), mv.z.add(push), 1));

    const d = uv().sub(0.5).mul(2);
    const r = d.length();
    const falloff = smoothstep(0.0, 1.0, clamp(r.oneMinus(), 0, 1));
    const glow = pow(falloff, 2.6).mul(0.7).add(pow(clamp(r.mul(3).oneMinus(), 0, 1), 2.5)).mul(0.55);
    const phase = hp.y;
    const mode = hp.z;
    const sodium = sin(T.mul(phase.mul(3).add(5.5)).add(phase.mul(40))).mul(0.06).add(0.94);
    const blink = pow(tslMax(sin(T.mul(2.4).add(phase.mul(6.283))), 0), 9).mul(0.85).add(0.15);
    const air = blink.mul(L.mul(7).add(1));
    const toCam = cameraPosition.sub(centre);
    const dirA = toCam.x.mul(sin(T.mul(hp.w).add(phase.mul(6.283)))).negate().sub(toCam.z.mul(cos(T.mul(hp.w).add(phase.mul(6.283)))));
    const align = abs(dirA).div(toCam.xz.length().max(0.001));
    const beacon = pow(clamp(align, 0, 1), 7).mul(0.6).add(0.1).mul(L.mul(3).add(1));
    const sel0 = step(0.5, mode).oneMinus();
    const sel1 = step(0.5, mode).mul(step(1.5, mode).oneMinus());
    const sel2 = step(1.5, mode).mul(step(2.5, mode).oneMinus());
    const sel3 = step(2.5, mode);
    const inten = sodium.mul(sel0).add(air.mul(sel1)).add(beacon.mul(sel2)).add(sel3);
    const dist = mv.z.negate();
    const nearEnd = mix(float(70.0), float(140.0), sel2);
    const fade = smoothstep(8.0, nearEnd, dist).mul(smoothstep(1800.0, 3600.0, dist).oneMinus());
    halo.colorNode = col.mul(inten).mul(glow);
    halo.opacityNode = clamp(glow.mul(inten).mul(fade).mul(0.9), 0, 1);
  }

  // ── lit windows (merged static geometry; windows that exist are lit) ──
  const win = new THREE.MeshBasicNodeMaterial();
  win.name = 'ironvale:window';
  {
    const cell = floor(positionWorld.x.add(positionWorld.z).mul(0.25)).add(floor(positionWorld.y.mul(0.28)).mul(17.0));
    const h = hash1(cell);
    const warm = lin('#FFC46B');
    const cold = lin('#BFE9FF');
    const tint = mix(vec3(warm.r, warm.g, warm.b), vec3(cold.r, cold.g, cold.b), step(0.78, h));
    const level = h.mul(0.8).add(0.6);
    win.colorNode = tint.mul(level.mul(2.6).add(L.mul(14)));
  }

  const floodBeam = beamMaterial(T, AMBER, 0.9, 0.16, 0.85, 'ironvale:floodBeam');
  const fanBeam = beamMaterial(T, CRIMSON, 1.3, 0.34, 0.35, 'ironvale:fanBeam', true);

  const all = [lens, halo, win, floodBeam, fanBeam];
  return {
    lightning: uLight, lens, halo, window: win, floodBeam, fanBeam,
    dispose() { for (const m of all) m.dispose(); },
  };
}

// ───────────────────────────── lamp lenses (instanced quads) ─────────────────────────────

export class LensField {
  private readonly mats: number[] = [];
  private readonly attr: number[] = [];
  get count(): number { return this.attr.length / 4; }

  /** A lens quad at p facing -b (matrix from `orient`). */
  add(m: THREE.Matrix4, phase: number, tone: number, gain: number): void {
    for (let i = 0; i < 16; i++) this.mats.push(m.elements[i]!);
    this.attr.push(phase, tone, gain, 0);
  }

  build(material: THREE.Material, own: Own, parent: THREE.Object3D): THREE.InstancedMesh | null {
    const n = this.count;
    if (n === 0) return null;
    const geo = own.geo(new THREE.PlaneGeometry(1, 1));
    geo.rotateY(Math.PI); // front face toward local -Z
    geo.setAttribute('aLamp', new THREE.InstancedBufferAttribute(new Float32Array(this.attr), 4));
    const mesh = new THREE.InstancedMesh(geo, material, n);
    mesh.name = 'ironvale:lamps';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const mm = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      mm.fromArray(this.mats, i * 16);
      mesh.setMatrixAt(i, mm);
    }
    mesh.instanceMatrix.needsUpdate = true;
    own.add(mesh, parent);
    return mesh;
  }
}

/** Per-build accumulators the sub-builders write into; `world.ts` turns them into the module's few draw calls. */
export interface Accum {
  lenses: LensField;
  halos: HaloField;
  flood: BeamBatch;
  strips: StripSink;
  /** Footprints already used by towers / beacons / big props: later builders keep clear. */
  taken: Array<{ x: number; z: number; r: number }>;
}

/** True when no taken footprint overlaps the disc (x, z, r). */
export function isFree(acc: Accum, x: number, z: number, r: number): boolean {
  for (const t of acc.taken) if (Math.hypot(t.x - x, t.z - z) < t.r + r) return false;
  return true;
}

/** Linear-space colour triple of an sRGB hex string, for HDR halo colours. */
export function linRgb(hex: string, gain = 1): [number, number, number] {
  const c = lin(hex);
  return [c.r * gain, c.g * gain, c.b * gain];
}

/** Per-lamp deterministic hash in [0,1). */
export function hashN(n: number): number {
  let h = Math.imul(Math.floor(n) + 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
