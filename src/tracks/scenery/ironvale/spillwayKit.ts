/**
 * Shared helpers for the Ironvale mega-spillway sector (spillway*.ts): the sampled chute profile, small geometry
 * primitives GeoBuilder lacks (plan-extruded prisms, struts, posts, numerals, arch frames) and constants.
 * Build-time only.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { IRONVALE_STRUCTURES } from '../../layouts/ironvale';
import { Owned, RibbonBatch, type TimeUniform } from '../dynamic/propGeo';
import { FoamBatch, WaterBatch } from '../solaris/plungeWater';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Emissive looks shared by the whole module (few distinct materials: each is one draw per 400 m chunk). */
export const EMI = {
  amber: ['#ffb347', 3.2],
  flood: ['#eaf4ff', 3.8],
  blue: ['#2fb6ff', 3.4],
  red: ['#ff2a2a', 3.0],
} as const;

export const DAM = IRONVALE_STRUCTURES.damArch;
/** Level of the plateau that the generic terrain builds around the spillway (the "dam top" of the terrain pass). */
export const PLATEAU = 100.5;
/** Crest deck level of the monumental arch dam above the plateau. */
export const CREST_Y = 142.5;

/** s range sampled for the chute profile table */
export const S0 = 1300;
export const S1 = 2300;

/** Sampled centre line of the spillway: water level, half width and plan position every 2 m. */
export class Prof {
  readonly ds = 2;
  readonly n: number;
  readonly yc: Float32Array;
  readonly hwc: Float32Array;
  readonly xc: Float32Array;
  readonly zc: Float32Array;
  readonly rx: Float32Array;
  readonly rz: Float32Array;

  constructor(ctx: BuildContext) {
    this.n = Math.round((S1 - S0) / this.ds) + 1;
    this.yc = new Float32Array(this.n);
    this.hwc = new Float32Array(this.n);
    this.xc = new Float32Array(this.n);
    this.zc = new Float32Array(this.n);
    this.rx = new Float32Array(this.n);
    this.rz = new Float32Array(this.n);
    const f = ctx.frame(0, S0, 0, 0);
    for (let i = 0; i < this.n; i++) {
      ctx.frame(0, S0 + i * this.ds, 0, 0, f);
      this.yc[i] = f.cy;
      this.hwc[i] = f.halfWidth;
      this.xc[i] = f.cx;
      this.zc[i] = f.cz;
      this.rx[i] = f.rx;
      this.rz[i] = f.rz;
    }
  }

  private at(arr: Float32Array, s: number): number {
    const t = clamp((s - S0) / this.ds, 0, this.n - 1.0001);
    const i = Math.floor(t);
    const k = t - i;
    return arr[i]! * (1 - k) + arr[i + 1]! * k;
  }

  water(s: number): number { return this.at(this.yc, s); }
  hw(s: number): number { return this.at(this.hwc, s); }
  x(s: number): number { return this.at(this.xc, s); }
  z(s: number): number { return this.at(this.zc, s); }
  rxAt(s: number): number { return this.at(this.rx, s); }
  rzAt(s: number): number { return this.at(this.rz, s); }
  /** Surface slope dy/ds (negative downhill) from a 6 m window. */
  slope(s: number): number { return (this.water(s + 3) - this.water(s - 3)) / 6; }
  /** World position at (s, u, h above the water). +u is the right of travel. */
  p(s: number, u: number, h: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.x(s) + this.rxAt(s) * u, this.water(s) + h, this.z(s) + this.rzAt(s) * u);
  }
  /** Spline distance s for a world z on the (straight, south-bound) chute. */
  sOfZ(z: number): number {
    let lo = 0;
    let hi = this.n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.zc[mid]! < z) lo = mid; else hi = mid;
    }
    const z0 = this.zc[lo]!;
    const z1 = this.zc[hi]!;
    return S0 + (lo + (z1 > z0 ? (z - z0) / (z1 - z0) : 0)) * this.ds;
  }
}

/** Shared context of the sector build. */
export interface Sw {
  ctx: BuildContext;
  prof: Prof;
  /** side-gap lists: [s0, s1] ranges (per side, +1 = right/west, -1 = left/east) where cap and rails are left open */
  gaps: { side: 1 | -1; s0: number; s1: number }[];
  hooks: SwHooks;
  /** disposal bookkeeping for every fx mesh the sector adds to ctx.root */
  owned: Owned;
  /** ribbons of animated white water (aprons, plunge collars) merged into one mesh */
  foam: RibbonBatch;
  /** layered pouring-water sheets (merged, one mesh) and impact foam patches */
  water: WaterBatch;
  patches: FoamBatch;
  /** time driver of the sector's own TSL materials (advanced by the sector's DynamicPart) */
  time: TimeUniform;
}

export interface SwHooks {
  /** warning bars that strobe with the sluice gate alarm (filled by the sluice builder, drawn by spillway.ts) */
  warnBars: { x: number; y: number; z: number; w: number; h: number; d: number; yaw: number }[];
}

// ───────────────────────────── primitives ─────────────────────────────

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

/** Box of cross-section tw x td spanning world point A to B. */
export function strut(
  g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, tw: number, td = tw,
): void {
  _a.set(bx - ax, by - ay, bz - az);
  const len = _a.length();
  if (len < 1e-5) return;
  _q.setFromUnitVectors(_up, _a.multiplyScalar(1 / len));
  _m.compose(_b.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(tw, len, td));
  g.box(_m);
}

/**
 * Prism whose footprint (x, z) [CCW from above is NOT required] is extruded from world y0 to y1. `poly` = [x0,z0,x1,z1...].
 */
export function plan(g: GeoBuilder, poly: ArrayLike<number>, y0: number, y1: number): void {
  const prof: number[] = [];
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) prof.push(poly[i * 2]!, poly[i * 2 + 1]!);
  g.prism(xf(0, (y0 + y1) / 2, 0, 1, 1, 1, 0, Math.PI / 2, 0), prof, y1 - y0);
}

/** Two crossed vertical quads (4 triangles): a thin post / pole / cable from (x, y0, z) up to y1. */
export function post(g: GeoBuilder, x: number, y0: number, z: number, y1: number, w: number): void {
  const h = w / 2;
  g.grid(2, 2, [x - h, y0, z, x + h, y0, z, x - h, y1, z, x + h, y1, z], { flip: true });
  g.grid(2, 2, [x, y0, z - h, x, y0, z + h, x, y1, z - h, x, y1, z + h], {});
}

/** Quad grid helper: rows x cols positions filled by fn(i, j, out). */
export function loft(
  g: GeoBuilder, rows: number, cols: number, fn: (i: number, j: number, out: number[]) => void,
  opts: { flip?: boolean; closeCols?: boolean; waterY?: number } = {},
): void {
  const pts = new Float32Array(rows * cols * 3);
  const o = [0, 0, 0];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      fn(i, j, o);
      const k = (i * cols + j) * 3;
      pts[k] = o[0]!; pts[k + 1] = o[1]!; pts[k + 2] = o[2]!;
    }
  }
  const gopt: { flip?: boolean; closeCols?: boolean } = {};
  if (opts.flip) gopt.flip = true;
  if (opts.closeCols) gopt.closeCols = true;
  g.grid(rows, cols, pts, gopt);
}

// ───────────────────────────── numerals ─────────────────────────────

/** 7-segment layout: a b c d e f g. */
const SEG: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
};

export interface NumeralSink {
  hazard: GeoBuilder;
  plate: GeoBuilder;
}

/**
 * Huge hazard-striped numerals on a vertical plane. Reading direction `dir` (unit, xz plane) runs left to right as seen by a
 * viewer standing on the face side; the outward normal is n = (-dirz, dirx). Origin = bottom-left corner of the first digit
 * on the wall surface; strokes stand `depth` proud.
 */
export function numerals(
  sink: NumeralSink, text: string, ox: number, oy: number, oz: number, dirx: number, dirz: number, h: number, depth = 0.45,
): void {
  const w = h * 0.55;
  const t = h * 0.16;
  const gap = h * 0.3;
  const nx = -dirz;
  const nz = dirx;
  const ang = Math.atan2(-dirz, dirx);
  const px = (x: number, y: number, d: number): [number, number, number] => [ox + dirx * x + nx * d, oy + y, oz + dirz * x + nz * d];
  const total = text.length * (w + gap) - gap;
  const c0 = px(total / 2, h / 2, depth * 0.25);
  sink.plate.box(xf(c0[0], c0[1], c0[2], total + h * 0.55, h * 1.35, depth * 0.5, ang));
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const x0 = i * (w + gap);
    if (ch === '#') {
      for (const k of [0.3, 0.7]) {
        const c = px(x0 + w / 2, h * k, depth);
        sink.hazard.box(xf(c[0], c[1], c[2], w * 1.2, t * 0.7, depth, ang));
      }
      for (const k of [0.3, 0.7]) {
        const c = px(x0 + w * k, h / 2, depth);
        sink.hazard.box(xf(c[0], c[1], c[2], t * 0.7, h * 0.95, depth, ang));
      }
      continue;
    }
    const segs = SEG[ch];
    if (!segs) continue;
    for (const sg of segs) {
      let cx = 0; let cy = 0; let sx = 0; let sy = 0;
      switch (sg) {
        case 'a': cx = w / 2; cy = h - t / 2; sx = w; sy = t; break;
        case 'd': cx = w / 2; cy = t / 2; sx = w; sy = t; break;
        case 'g': cx = w / 2; cy = h / 2; sx = w; sy = t; break;
        case 'b': cx = w - t / 2; cy = h * 0.75; sx = t; sy = h / 2 - t / 2; break;
        case 'c': cx = w - t / 2; cy = h * 0.25; sx = t; sy = h / 2 - t / 2; break;
        case 'e': cx = t / 2; cy = h * 0.25; sx = t; sy = h / 2 - t / 2; break;
        default: cx = t / 2; cy = h * 0.75; sx = t; sy = h / 2 - t / 2; break; // f
      }
      const c = px(x0 + cx, cy, depth);
      sink.hazard.box(xf(c[0], c[1], c[2], sx, sy, depth, ang));
    }
  }
}

// ───────────────────────────── arches ─────────────────────────────

/** Half-elliptical arch outline polygon (for dark gallery openings): width w, wall height hs, rise r. Local XY, CCW. */
export function archProfile(w: number, hs: number, rise: number, seg = 6): number[] {
  const p: number[] = [-w / 2, 0, w / 2, 0, w / 2, hs];
  for (let k = 1; k < seg; k++) {
    const a = (k / seg) * Math.PI;
    p.push((w / 2) * Math.cos(a), hs + rise * Math.sin(a));
  }
  p.push(-w / 2, hs);
  return p;
}

