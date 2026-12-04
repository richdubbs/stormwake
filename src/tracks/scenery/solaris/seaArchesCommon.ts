/**
 * Azure Sea-Arches: shared state and helpers (lane query, keep-outs, sun, scatter spots, disposal bookkeeping).
 * Build-time only (nothing here runs per frame).
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { MaterialKind } from '../../../core/contracts';
import type { BuildContext } from '../kit/types';
import type { WaterBatch } from './plungeWater';
import { TRACK_BY_ID } from '../../trackCatalog';
import { DEG } from '../../../core/math';

export const TAU = Math.PI * 2;

/** A point on (or just inside) one of our rock surfaces with its outward normal: where props may be attached. */
export interface Spot {
  x: number; y: number; z: number;
  nx: number; ny: number; nz: number;
}

/** One swept cross-section: centre, two unit axes spanning its plane, half sizes. */
export interface Sec {
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
  ax: number; ay: number; az: number;
  rn: number; ra: number;
}

export interface Keepout { x: number; z: number; r: number; tag: string }

export interface SpotSink {
  /** Flat ledge tops on near-vertical faces (pines, shrubs, grass). */
  ledges: Spot[];
  /** Undersides of overhangs / arch soffits (hanging gardens, vines). */
  unders: Spot[];
  /** Upward facing tops (crowns of stacks and arches, cliff lips). */
  tops: Spot[];
  /** Foot of the rock at the waterline (boulders, driftwood, reeds). */
  feet: Spot[];
}

export interface FallInfo {
  /** Where the sheet meets the water. */
  x: number; y: number; z: number;
  /** Unit horizontal direction the sheet faces (toward the lagoon). */
  dx: number; dz: number;
  width: number; height: number;
}

/** Sun (catalog values) as unit vectors. */
export interface SunVec { x: number; y: number; z: number; hx: number; hz: number }

export function sunVector(): SunVec {
  const env = TRACK_BY_ID.solaris.environment;
  const az = env.sunAzimuthDeg * DEG;
  const el = env.sunElevationDeg * DEG;
  const x = Math.sin(az) * Math.cos(el);
  const y = Math.sin(el);
  const z = -Math.cos(az) * Math.cos(el);
  const h = Math.hypot(x, z) || 1;
  return { x, y, z, hx: x / h, hz: z / h };
}

/** Closest approach to the main-line channel: distance outside the water (negative inside) and signed lateral u. */
export class Lane {
  private readonly cx: Float32Array;
  private readonly cz: Float32Array;
  private readonly rx: Float32Array;
  private readonly rz: Float32Array;
  private readonly hw: Float32Array;
  private readonly sv: Float32Array;
  readonly n: number;
  readonly s0: number;
  readonly step: number;

  constructor(ctx: BuildContext, s0: number, s1: number, step = 5) {
    this.s0 = s0;
    this.step = step;
    this.n = Math.ceil((s1 - s0) / step) + 1;
    this.cx = new Float32Array(this.n);
    this.cz = new Float32Array(this.n);
    this.rx = new Float32Array(this.n);
    this.rz = new Float32Array(this.n);
    this.hw = new Float32Array(this.n);
    this.sv = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const f = ctx.frame(0, s0 + i * step, 0);
      this.cx[i] = f.cx; this.cz[i] = f.cz; this.rx[i] = f.rx; this.rz[i] = f.rz; this.hw[i] = f.halfWidth;
      this.sv[i] = s0 + i * step;
    }
  }

  /** Nearest lane sample index to (x, z). */
  nearest(x: number, z: number): number {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < this.n; i++) {
      const dx = x - this.cx[i]!;
      const dz = z - this.cz[i]!;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Metres outside the channel water (negative = inside the channel). */
  clearance(x: number, z: number): number {
    const i = this.nearest(x, z);
    return Math.hypot(x - this.cx[i]!, z - this.cz[i]!) - this.hw[i]!;
  }

  /** Pushes (x, z) radially out of the channel (plus `margin`) if it is inside; returns true when it moved. */
  pushOut(x: number, z: number, margin: number, out: { x: number; z: number }): boolean {
    const i = this.nearest(x, z);
    const dx = x - this.cx[i]!;
    const dz = z - this.cz[i]!;
    const d = Math.hypot(dx, dz);
    const lim = this.hw[i]! + margin;
    if (d >= lim) { out.x = x; out.z = z; return false; }
    if (d < 1e-3) { out.x = this.cx[i]! + this.rx[i]! * lim; out.z = this.cz[i]! + this.rz[i]! * lim; return true; }
    const k = lim / d;
    out.x = this.cx[i]! + dx * k;
    out.z = this.cz[i]! + dz * k;
    return true;
  }

  /** Signed lateral offset (+ right of travel) from the nearest centre-line sample. */
  lateral(x: number, z: number): number {
    const i = this.nearest(x, z);
    return (x - this.cx[i]!) * this.rx[i]! + (z - this.cz[i]!) * this.rz[i]!;
  }

  sAt(x: number, z: number): number { return this.sv[this.nearest(x, z)]!; }
}

/**
 * The Grotto Vault's volume: the whole cave and exit chute path (branch 2, s 0..575) as a 25 m corridor around the cave
 * axis, from the cave floor up to 6 m over the roof (open-air parts of the path: 40 m over the water). Nothing of ours may
 * stand inside it; the cliff top >= 6 m above the roof is free.
 */
export class CaveCorridor {
  static readonly RADIUS = 25;
  private readonly x: Float32Array;
  private readonly z: Float32Array;
  private readonly floor: Float32Array;
  private readonly roof: Float32Array;
  private readonly px: Float32Array; // unit horizontal perpendicular of the axis
  private readonly pz: Float32Array;
  readonly n: number;

  constructor(ctx: BuildContext, branch = 2, s1 = 575, step = 4) {
    const has = ctx.layout.branches.length > branch;
    this.n = has ? Math.floor(s1 / step) + 1 : 0;
    this.x = new Float32Array(this.n);
    this.z = new Float32Array(this.n);
    this.floor = new Float32Array(this.n);
    this.roof = new Float32Array(this.n);
    this.px = new Float32Array(this.n);
    this.pz = new Float32Array(this.n);
    const tun = ctx.terrain.tunnels.find((t) => t.def.branch === branch);
    for (let i = 0; i < this.n; i++) {
      const s = i * step;
      const f = ctx.frame(branch, s, 0);
      const inside = tun !== undefined && s >= tun.def.s0 && s <= tun.def.s1;
      this.x[i] = f.x; this.z[i] = f.z;
      this.floor[i] = f.y - 6;
      this.roof[i] = (inside ? f.y + tun.roofHeightAt(s, 0) : f.y + 34) + 6;
      this.px[i] = f.rx; this.pz[i] = f.rz;
    }
  }

  private nearest(x: number, z: number): number {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < this.n; i++) {
      const dx = x - this.x[i]!; const dz = z - this.z[i]!;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Horizontal distance to the cave axis (Infinity when there is no cave). */
  distance(x: number, z: number): number {
    if (this.n === 0) return Infinity;
    const i = this.nearest(x, z);
    return Math.hypot(x - this.x[i]!, z - this.z[i]!);
  }

  /** Half width of the cave's own air (the shell's 20 m half width plus a hand): nothing of ours may cross it. */
  static readonly AIR = 21.5;

  /**
   * True when the quad (r, c) of a rows x cols vertex lattice passes through the cave's air. `pushOut` moves single
   * vertices, so a face whose corners went to opposite sides of the corridor would stretch across the cave as a wall.
   */
  cutsQuad(pts: ArrayLike<number>, cols: number, r: number, c: number): boolean {
    if (this.n === 0) return false;
    const a = (r * cols + c) * 3; const b = a + 3; const d = a + cols * 3; const e = d + 3;
    const mx = (pts[a]! + pts[b]! + pts[d]! + pts[e]!) / 4;
    const mz = (pts[a + 2]! + pts[b + 2]! + pts[d + 2]! + pts[e + 2]!) / 4;
    let reach = 0;
    for (const k of [a, b, d, e]) reach = Math.max(reach, Math.hypot(pts[k]! - mx, pts[k + 2]! - mz));
    if (this.distance(mx, mz) > CaveCorridor.AIR + reach + 3) return false;
    const steps = Math.max(2, Math.min(24, Math.ceil(reach / 2.5)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      for (let j = 0; j <= steps; j++) {
        const w = j / steps;
        const x = (pts[a]! * (1 - w) + pts[b]! * w) * (1 - t) + (pts[d]! * (1 - w) + pts[e]! * w) * t;
        const y = (pts[a + 1]! * (1 - w) + pts[b + 1]! * w) * (1 - t) + (pts[d + 1]! * (1 - w) + pts[e + 1]! * w) * t;
        const z = (pts[a + 2]! * (1 - w) + pts[b + 2]! * w) * (1 - t) + (pts[d + 2]! * (1 - w) + pts[e + 2]! * w) * t;
        const n = this.nearest(x, z);
        if (Math.hypot(x - this.x[n]!, z - this.z[n]!) < CaveCorridor.AIR && y > this.floor[n]! && y < this.roof[n]! - 4) return true;
      }
    }
    return false;
  }

  /** Is (x, y, z) inside the corridor volume (grown by `margin` m horizontally)? */
  inside(x: number, y: number, z: number, margin = 0): boolean {
    if (this.n === 0) return false;
    const i = this.nearest(x, z);
    return Math.hypot(x - this.x[i]!, z - this.z[i]!) < CaveCorridor.RADIUS + margin && y > this.floor[i]! && y < this.roof[i]!;
  }

  /**
   * Pushes a point inside the corridor volume sideways (perpendicular to the cave axis, keeping its position along it) to the
   * corridor wall on the side it already lies on; returns true when it moved.
   */
  pushOut(x: number, y: number, z: number, out: { x: number; z: number }): boolean {
    out.x = x; out.z = z;
    if (this.n === 0) return false;
    const i = this.nearest(x, z);
    const dx = x - this.x[i]!; const dz = z - this.z[i]!;
    const d = Math.hypot(dx, dz);
    if (d >= CaveCorridor.RADIUS || y <= this.floor[i]! || y >= this.roof[i]!) return false;
    const rx = this.px[i]!; const rz = this.pz[i]!;
    const u = dx * rx + dz * rz;
    const side = u < 0 ? -1 : 1;
    const lim = CaveCorridor.RADIUS + 0.6;
    out.x = x + rx * (side * lim - u);
    out.z = z + rz * (side * lim - u);
    return true;
  }
}

/** Disposal bookkeeping for the few things this module creates itself (geometries, materials, meshes). */
export class Owned {
  readonly geos: THREE.BufferGeometry[] = [];
  readonly mats: THREE.Material[] = [];
  readonly objs: THREE.Object3D[] = [];

  geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }
  mat<T extends THREE.Material>(m: T): T { this.mats.push(m); return m; }
  /** Add an object to `parent` and remember to detach it. */
  obj<T extends THREE.Object3D>(o: T, parent: THREE.Object3D): T { parent.add(o); this.objs.push(o); return o; }

  dispose(): void {
    for (const o of this.objs) o.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.objs.length = 0;
    this.geos.length = 0;
    this.mats.length = 0;
  }
}

/** Routes our static geometry into ONE coarse kit chunk (the whole sector): one draw call per material. */
export interface KitRoute {
  surface(kind: MaterialKind, x: number, z: number, castShadow?: boolean): GeoBuilder;
  terrain(kind: MaterialKind, x: number, z: number): GeoBuilder;
  emissive(color: string, intensity: number, x: number, z: number): GeoBuilder;
  customTerrain(material: THREE.Material, x: number, z: number): GeoBuilder;
}

export interface SeaState {
  readonly ctx: BuildContext;
  readonly kit: KitRoute;
  readonly lane: Lane;
  readonly cave: CaveCorridor;
  readonly sun: SunVec;
  readonly keepouts: Keepout[];
  readonly spots: SpotSink;
  readonly falls: FallInfo[];
  /** Every fall's water veils (merged into one mesh by finishFalls). */
  readonly water: WaterBatch;
  /** Footprints of our own rock masses (props on the generic terrain must stay out of them). */
  readonly occupied: Array<{ x: number; z: number; r: number }>;
  readonly owned: Owned;
  /** Shared foam material (created by the water pass). */
  foamMat: THREE.Material | null;
  /** Limestone rock (terrain material, waterY = 0 so the wet band and caustics work). */
  rock(x: number, z: number): GeoBuilder;
  /** Moss-green rock for turf caps, wet ledges and reef heads. */
  moss(x: number, z: number): GeoBuilder;
}

/** True when a disc of radius r around (x, z) is open sea (deep, outside the channel, clear of our rock and other agents' keep-outs). */
export function isFreeWater(st: SeaState, x: number, z: number, r: number, laneMargin = 14, maxGround = -18): boolean {
  if (st.lane.clearance(x, z) < laneMargin + r) return false;
  if (inKeepout(st, x, z, r)) return false;
  for (const o of st.occupied) if (Math.hypot(x - o.x, z - o.z) < o.r + r + 3) return false;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU;
    if (st.ctx.ground.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r) > maxGround) return false;
  }
  return st.ctx.ground.heightAt(x, z) < maxGround;
}

export function newSpots(): SpotSink { return { ledges: [], unders: [], tops: [], feet: [] }; }

export function inKeepout(st: SeaState, x: number, z: number, pad = 0): boolean {
  for (const k of st.keepouts) if (Math.hypot(x - k.x, z - k.z) < k.r + pad) return true;
  return false;
}

/** Cheap deterministic hash of an integer to [0, 1). */
export function hash1(i: number): number {
  let h = Math.imul(i | 0, 0x9e3779b1) ^ 0x85ebca6b;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Heading convention of SOLARIS_STRUCTURES (0 = -Z, + = left): unit direction of travel through the opening. */
export function headingDir(deg: number): { x: number; z: number } {
  const a = deg * DEG;
  return { x: -Math.sin(a), z: -Math.cos(a) };
}

export function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
export const clampN = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export function sstep(e0: number, e1: number, x: number): number {
  const t = clampN((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Emit a (rows x cols) sheet oriented so that its front face looks toward (hx, hy, hz). */
export function emitFacing(
  b: GeoBuilder, pts: Float32Array, rows: number, cols: number, rowRef: number, hx: number, hy: number, hz: number,
  waterYs?: ArrayLike<number>, skipQuad?: (row: number, col: number) => boolean,
): void {
  const i = Math.max(1, Math.min(rows - 2, rowRef));
  const j = Math.max(0, Math.min(cols - 2, cols >> 1));
  const P = (r: number, c: number, k: number): number => pts[(r * cols + c) * 3 + k]!;
  const cx = P(i, j + 1, 0) - P(i, j, 0); const cy = P(i, j + 1, 1) - P(i, j, 1); const cz = P(i, j + 1, 2) - P(i, j, 2);
  const rx = P(i + 1, j, 0) - P(i - 1, j, 0); const ry = P(i + 1, j, 1) - P(i - 1, j, 1); const rz = P(i + 1, j, 2) - P(i - 1, j, 2);
  const nx = cy * rz - cz * ry; const ny = cz * rx - cx * rz; const nz = cx * ry - cy * rx;
  b.grid(rows, cols, pts, { flip: nx * hx + ny * hy + nz * hz < 0, waterYs, skipQuad });
}

