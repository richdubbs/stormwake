/**
 * Shared toolbox of the Sunken Colonnade (Solaris sector 1): local frames, the channel field that keeps decor out of
 * every racing channel, ground sampling, kit routing and a few geometry helpers.
 *
 * Physics-vs-visual rule used everywhere: nothing here is collidable. Above-water decor stays OUT of every channel
 * (|u| <= halfWidth on branch 0 and branch 1), anything inside a channel is >= 1.5 m under the local water surface, and
 * arches spanning a channel keep >= 10 m of clearance overhead.
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import { createTrackSample } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import { DRY, HONEY, marbleAt } from './colonnadeMarble';

export const TAU = Math.PI * 2;
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Random value in [a, b). */
export const rr = (rnd: () => number, a: number, b: number): number => a + (b - a) * rnd();

/**
 * Every static prop of this module is routed into ONE 400 m kit chunk (the whole sector is ~500 m long and ~60k
 * triangles), so the module costs (materials used) draw calls, not (materials x chunks).
 */
export const ANCHOR_X = -100;
export const ANCHOR_Z = -600;

/** Water clearance rules (metres). */
export const SUBMERGE = 1.6;
export const OVERHEAD = 10;

/** Routes geometry into the kit. Terrain builders get their `waterY` set on every request. */
export class Out {
  /** Local water height while inside `submerged()`, else null. */
  private sunk: number | null = null;
  constructor(readonly ctx: BuildContext) {}
  surf(kind: MaterialKind, shadow = true): GeoBuilder {
    if (this.sunk !== null) return this.terr(kind, this.sunk, shadow);
    if (kind === 'marble') return marbleAt(this.ctx, ANCHOR_X, ANCHOR_Z, shadow, DRY);
    return this.ctx.kit.surface(kind, ANCHOR_X, ANCHOR_Z, shadow);
  }
  /**
   * Honey-toned stone. It shares the dry marble builder, so ask again (`surf('marble')`) before emitting pale marble.
   */
  honey(): GeoBuilder {
    return this.sunk !== null ? this.surf('marble') : marbleAt(this.ctx, ANCHOR_X, ANCHOR_Z, true, HONEY);
  }
  terr(kind: MaterialKind, waterY: number, shadow = true): GeoBuilder {
    if (kind === 'marble') return marbleAt(this.ctx, ANCHOR_X, ANCHOR_Z, shadow, waterY);
    const b = this.ctx.kit.terrain(kind, ANCHOR_X, ANCHOR_Z, shadow);
    b.waterY = waterY;
    return b;
  }
  emis(color: string, intensity: number): GeoBuilder { return this.ctx.kit.emissive(color, intensity, ANCHOR_X, ANCHOR_Z); }

  /**
   * Build one piece that stands in water. Only terrain materials carry the underwater caustics and the wet waterline
   * band, so every `surf()` request made inside `build` (shared prop helpers included) gets the terrain material of that
   * kind at `waterY`, the water surface height at the piece. Emissive geometry is unaffected.
   */
  submerged(waterY: number, build: () => void): void {
    const outer = this.sunk;
    this.sunk = waterY;
    try {
      build();
    } finally {
      this.sunk = outer;
    }
  }
}

// ───────────────────────────── local frames ─────────────────────────────

/** A local frame (translate + yaw/pitch/roll). Model in local coordinates, `m()` yields the world matrix. */
export class LF {
  readonly base = new THREE.Matrix4();
  private readonly loc = new THREE.Matrix4();
  private readonly out = new THREE.Matrix4();

  constructor(x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0) { xf(x, y, z, 1, 1, 1, yaw, pitch, roll, this.base); }

  set(x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0): this {
    xf(x, y, z, 1, 1, 1, yaw, pitch, roll, this.base);
    return this;
  }

  /** base * local(translate, scale, yaw/pitch/roll). Shared scratch result: hand it to a GeoBuilder immediately. */
  m(lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
    xf(lx, ly, lz, sx, sy, sz, yaw, pitch, roll, this.loc);
    return this.out.multiplyMatrices(this.base, this.loc);
  }

  /** A new frame whose base is this frame composed with a local placement. */
  child(lx: number, ly: number, lz: number, yaw = 0, pitch = 0, roll = 0): LF {
    const c = new LF();
    xf(lx, ly, lz, 1, 1, 1, yaw, pitch, roll, this.loc);
    c.base.multiplyMatrices(this.base, this.loc);
    return c;
  }

  /** Local point to world. */
  point(lx: number, ly: number, lz: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(lx, ly, lz).applyMatrix4(this.base);
  }
}

// ───────────────────────────── channel field ─────────────────────────────

export interface ChannelHit {
  /** Signed clearance to the nearest channel edge (negative = inside the channel). */
  clearance: number;
  branch: number;
  s: number;
  u: number;
  halfWidth: number;
  /** Water surface height of that channel at the sample's (s, u), banking included. */
  water: number;
}

/**
 * Dense centre-line samples of the racing channels near the sector. `clearance(x, z)` is the distance to the nearest
 * channel edge (the union of discs of radius halfWidth about the samples), so a point is "in a channel" when it is < 0.
 */
export class ChannelField {
  private readonly px: Float32Array;
  private readonly pz: Float32Array;
  private readonly hw: Float32Array;
  private readonly cy: Float32Array;
  private readonly bt: Float32Array;
  private readonly rx: Float32Array;
  private readonly rz: Float32Array;
  private readonly sv: Float32Array;
  private readonly br: Uint8Array;
  readonly count: number;

  constructor(spline: TrackSpline, parts: ReadonlyArray<readonly [branch: number, s0: number, s1: number]>, step = 3) {
    const q = createTrackSample();
    const list: number[][] = [];
    for (const [b, s0, s1] of parts) {
      for (let s = s0; s <= s1 + 1e-6; s += step) {
        spline.sampleAt(b, s, 0, q);
        list.push([q.cx, q.cz, q.halfWidth, q.cy, q.bankTan, q.rx, q.rz, s, b]);
      }
    }
    const n = list.length;
    this.count = n;
    this.px = new Float32Array(n); this.pz = new Float32Array(n); this.hw = new Float32Array(n);
    this.cy = new Float32Array(n); this.bt = new Float32Array(n); this.rx = new Float32Array(n);
    this.rz = new Float32Array(n); this.sv = new Float32Array(n); this.br = new Uint8Array(n);
    list.forEach((r, i) => {
      this.px[i] = r[0]!; this.pz[i] = r[1]!; this.hw[i] = r[2]!; this.cy[i] = r[3]!; this.bt[i] = r[4]!;
      this.rx[i] = r[5]!; this.rz[i] = r[6]!; this.sv[i] = r[7]!; this.br[i] = r[8]!;
    });
  }

  private nearest(x: number, z: number): number {
    let best = 1e9;
    let bi = 0;
    for (let i = 0; i < this.count; i++) {
      const dx = x - this.px[i]!;
      const dz = z - this.pz[i]!;
      const c = Math.sqrt(dx * dx + dz * dz) - this.hw[i]!;
      if (c < best) { best = c; bi = i; }
    }
    return bi;
  }

  clearance(x: number, z: number): number {
    let best = 1e9;
    for (let i = 0; i < this.count; i++) {
      const dx = x - this.px[i]!;
      const dz = z - this.pz[i]!;
      const c = Math.sqrt(dx * dx + dz * dz) - this.hw[i]!;
      if (c < best) best = c;
    }
    return best;
  }

  hit(x: number, z: number, out: ChannelHit): ChannelHit {
    const i = this.nearest(x, z);
    const hw = this.hw[i]!;
    const u = (x - this.px[i]!) * this.rx[i]! + (z - this.pz[i]!) * this.rz[i]!;
    out.clearance = Math.hypot(x - this.px[i]!, z - this.pz[i]!) - hw;
    out.branch = this.br[i]!;
    out.s = this.sv[i]!;
    out.u = u;
    out.halfWidth = hw;
    out.water = this.cy[i]! + clamp(u, -hw, hw) * this.bt[i]!;
    return out;
  }
}

export const newHit = (): ChannelHit => ({ clearance: 0, branch: 0, s: 0, u: 0, halfWidth: 0, water: 0 });

// ───────────────────────────── ground ─────────────────────────────

/** Terrain height at (x, z) or `fallback` when the generic pass built nothing there. */
export function groundAt(ctx: BuildContext, x: number, z: number, fallback: number): number {
  const g = ctx.ground.heightAt(x, z);
  return g > -900 ? g : fallback;
}

export function groundMin(ctx: BuildContext, x: number, z: number, r: number, fallback: number): number {
  let m = groundAt(ctx, x, z, fallback);
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI * 0.5 + 0.4;
    m = Math.min(m, groundAt(ctx, x + Math.cos(a) * r, z + Math.sin(a) * r, fallback));
  }
  return m;
}

export const noise2 = (x: number, z: number, seed: number, freq = 0.1, oct = 3): number =>
  fbm3(x * freq + seed * 3.7, seed * 1.3, z * freq - seed * 2.1, oct);

// ───────────────────────────── geometry helpers ─────────────────────────────

const _up = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _l = new THREE.Matrix4();
const _o = new THREE.Matrix4();

/** Box of cross-section tx x tz spanning point a to point b (both in the space of `base`). */
export function strut(
  g: GeoBuilder, base: THREE.Matrix4, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  tx: number, tz = tx,
): void {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length();
  if (len < 1e-5) return;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  _l.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(tx, len, tz));
  g.box(_o.multiplyMatrices(base, _l));
}

/** Round strut: tapered cylinder (rA at a, rB at b) from point a to point b in the space of `base`. */
export function rod(
  g: GeoBuilder, base: THREE.Matrix4, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  rA: number, rB: number, seg = 6,
): void {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length();
  if (len < 1e-5) return;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  _l.compose(_p.set(ax, ay, az), _q, _s.set(1, 1, 1));
  g.cyl(_o.multiplyMatrices(base, _l), rA, rB, len, seg, 'both');
}

/** Noise-displaced unit blob (rocks, foliage clumps, rubble). Rows run bottom pole to top pole. */
export function blob(
  g: GeoBuilder, m: THREE.Matrix4, seed: number, seg = 8, rings = 5, amp = 0.28, freq = 1.4,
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
      const n = fbm3(ux * freq + so, uy * freq + so * 0.37, uz * freq - so * 0.61, 2);
      const r = 1 + amp * (n - 0.5) * 2;
      const k = (j * (seg + 1) + i) * 3;
      pts[k] = ux * r;
      pts[k + 1] = uy * r;
      pts[k + 2] = uz * r;
    }
  }
  g.grid(rings + 1, seg + 1, pts, { closeCols: true, flip: true }, m);
}

/** Shared per-module bookkeeping of what has been built where (exclusion discs and triangle accounting). */
export interface Occupied { x: number; z: number; r: number }

export class Occupancy {
  readonly items: Occupied[] = [];
  add(x: number, z: number, r: number): void { this.items.push({ x, z, r }); }
  free(x: number, z: number, r: number): boolean {
    for (const o of this.items) if (Math.hypot(o.x - x, o.z - z) < o.r + r) return false;
    return true;
  }
}

/** Everything the sub-builders share. */
export interface Shared {
  ctx: BuildContext;
  out: Out;
  field: ChannelField;
  occ: Occupancy;
  detail: number;
  density: number;
  /** Medium / low quality: optional dressing is thinned out. */
  lite: boolean;
  /** Registered by builders that make animated parts, disposed with the module. */
  disposers: Array<() => void>;
  /** Per-frame updaters (no allocation). */
  updaters: Array<(dt: number, time: number, camera: THREE.Camera) => void>;
  /** Highest above-water y written so far per category is tracked by the test instead. */
  stats: { flames: number; lights: number };
}

/** Radial segment count scaled by detail with a floor. */
export const segs = (base: number, detail: number, min = 6): number => Math.max(min, Math.round(base * detail));
