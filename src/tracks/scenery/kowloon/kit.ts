/**
 * Shared helpers of the Kowloon Deluge scenery: the neon palette, placement on the main loop (edge points, wall relief,
 * corner / squeeze / drop features), a keep-out grid so props never stand in a channel, and a few geometry shortcuts.
 *
 * Everything here is deterministic and build-time only (modules run once). No Math.random: the modules draw from `ctx.rng`.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample, type TrackSample } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { MaterialKind } from '../../../core/contracts';
import type { BuildContext, LightSource } from '../kit/types';
import { keyed } from '../terrain/styleKit';
import { KOWLOON_CREST_KEYS, kowloonSecretMouthList, kowloonTerrainStyle } from './terrainStyle';

/** The neon of the city. Hex strings: the emissive kit wants them as such. */
export const PAL = {
  cyan: '#19e6ff',
  pink: '#ff2d95',
  amber: '#ffb23a',
  sodium: '#ffd38a',
  lantern: '#ff5a2a',
  green: '#47ff9e',
  violet: '#9b6bff',
  ice: '#d8f1ff',
  red: '#ff2a2a',
  yellow: '#ffe14a',
  blue: '#3a7bff',
} as const;

/** Left edge of the channel is cyan, right edge is hot pink: which side a wall is on can never be mistaken. */
/**
 * Surface kinds only this course uses each make chunks of their own (the planner builds a plan per material); on the lower presets
 * they fold into the kind that reads the same at that distance, so the course adds no chunks beyond the shared set.
 */
export function lean<K extends MaterialKind>(ctx: BuildContext, kind: K): K | 'paintedSteel' {
  const q = ctx.q.quality;
  if (q === 'low') return kind === 'canvasCyan' || kind === 'timber' || kind === 'terracotta' ? 'paintedSteel' : kind;
  return q === 'medium' && (kind === 'canvasCyan' || kind === 'timber') ? 'paintedSteel' : kind;
}

export const sideColor = (side: -1 | 1): string => (side < 0 ? PAL.cyan : PAL.pink);

export const KOWLOON_LAP = 5149;

/** Main-loop sectors by name (copied from the layout's rides so a module reads `S.market.s0`). */
export const S = {
  boulevard: [0, 360], busJam: [360, 779], gantryRun: [779, 863], overpass: [863, 1043], torrent: [1043, 1346],
  concourse: [1346, 1723], escalator: [1723, 1914], viaduct: [1914, 2015], knot: [2015, 2416], underpass: [2416, 2542],
  market: [2542, 3266], harbor: [3266, 3577], freighter: [3577, 3697], leap: [3697, 4151], craneYard: [4151, 4629],
  canal: [4629, 4901], onRamp: [4901, 5089],
} as const;

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth01 = (x: number): number => { const t = clamp01(x); return t * t * (3 - 2 * t); };
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const TAU = Math.PI * 2;
/** Main-loop distance wrapped into [0, lap). */
export const wrapLap = (s: number): number => ((s % KOWLOON_LAP) + KOWLOON_LAP) % KOWLOON_LAP;

// ───────────────────────────── placement ─────────────────────────────

/** A point on the channel's edge or just outside it, with the frame of the wall there. */
export interface EdgePoint {
  s: number; side: -1 | 1;
  x: number; y: number; z: number;
  /** Unit horizontal tangent (direction of travel) and unit horizontal right. */
  tx: number; tz: number; rx: number; rz: number;
  /** Yaw about +Y so that local -Z points along travel. */
  yaw: number;
  /** Heading of the OUTWARD wall normal (local +Z of a panel that faces the channel points along `-side * r`). */
  hw: number;
  wall: TrackSample['wall'];
  /** Water level at the edge (banking included). */
  water: number;
  cy: number;
}

const scratch = createTrackSample();

/**
 * The edge of the main channel at distance s on `side` (-1 left, +1 right). `out` offsets the point outward from the water
 * edge (negative = into the channel: a relief on the wall). y is the water level at the edge.
 */
export function edgeAt(spline: TrackSpline, s: number, side: -1 | 1, out = 0, e: EdgePoint = {} as EdgePoint): EdgePoint {
  const w = wrapLap(s);
  const hw0 = spline.sampleAt(0, w, 0, scratch).halfWidth;
  const q = spline.sampleAt(0, w, side * hw0, scratch);
  const u = side * (q.halfWidth + out);
  e.s = w; e.side = side;
  e.x = q.cx + q.rx * u; e.z = q.cz + q.rz * u;
  e.water = q.cy + q.bankTan * side * q.halfWidth;
  e.y = e.water;
  e.cy = q.cy;
  const h = Math.hypot(q.tx, q.tz) || 1;
  e.tx = q.tx / h; e.tz = q.tz / h; e.rx = q.rx; e.rz = q.rz;
  e.yaw = Math.atan2(-q.tx, -q.tz);
  e.hw = q.halfWidth;
  e.wall = q.wall;
  return e;
}

/** A world point on the main loop at (s, u, h over the local water). */
export function pointAt(spline: TrackSpline, s: number, u: number, h = 0, out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
  const w = wrapLap(s);
  const q = spline.sampleAt(0, w, u, scratch);
  return out.set(q.cx + q.rx * u, q.cy + q.bankTan * u + h, q.cz + q.rz * u);
}

export function sampleMain(spline: TrackSpline, s: number, u = 0, out: TrackSample = createTrackSample()): TrackSample {
  return spline.sampleAt(0, wrapLap(s), u, out);
}

/** Heading of travel at s, radians, positive toward the left (west), unwrapped by the caller via `wrapPi`. */
export function headingAt(spline: TrackSpline, s: number): number {
  const q = spline.sampleAt(0, wrapLap(s), 0, scratch);
  return Math.atan2(-q.tx, -q.tz);
}

export const wrapPi = (a: number): number => { let d = a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; };

// ───────────────────────────── features: corners, squeezes, drops ─────────────────────────────

export interface Feature {
  kind: 'corner' | 'squeeze' | 'drop';
  s0: number; s1: number;
  /** Corner: +1 turns left, -1 turns right. Squeeze / drop: 0. */
  turn: -1 | 0 | 1;
}

const CORNER_KAPPA = 0.0042;
let featureMemo: { spline: TrackSpline; list: Feature[] } | null = null;

/** Corner, squeeze and drop stretches of the main loop, in lap order (memoized per spline). */
export function mainFeatures(spline: TrackSpline): Feature[] {
  if (featureMemo?.spline === spline) return featureMemo.list;
  const list: Feature[] = [];
  const L = Math.floor(spline.mainLength);
  const STEP = 5;
  const n = Math.floor(L / STEP);
  const theta: number[] = [];
  const hwv: number[] = [];
  const yv: number[] = [];
  for (let i = 0; i < n; i++) {
    const q = spline.sampleAt(0, i * STEP, 0, scratch);
    theta.push(Math.atan2(-q.tx, -q.tz)); hwv.push(q.halfWidth); yv.push(q.cy);
  }
  const at = (a: number[], i: number): number => a[((i % n) + n) % n]!;
  const run = (kind: Feature['kind'], pred: (i: number) => 0 | -1 | 1, minLen: number, gap: number): void => {
    let start = -1; let turn: 0 | -1 | 1 = 0; let last = -1;
    const flush = (): void => {
      if (start >= 0 && (last - start + 1) * STEP >= minLen) list.push({ kind, s0: start * STEP, s1: (last + 1) * STEP, turn });
      start = -1;
    };
    for (let i = 0; i < n; i++) {
      const p = pred(i);
      if (p !== 0 && (start < 0 || p === turn || kind !== 'corner')) {
        if (start < 0) { start = i; turn = p; }
        last = i;
      } else if (start >= 0 && (i - last) * STEP > gap) flush();
    }
    flush();
  };
  run('corner', (i) => {
    const k = wrapPi(at(theta, i + 3) - at(theta, i - 3)) / (6 * STEP);
    return Math.abs(k) > CORNER_KAPPA ? (k > 0 ? 1 : -1) : 0;
  }, 25, 30);
  run('squeeze', (i) => (at(hwv, i) - at(hwv, i + 12) > 2.2 ? 1 : 0), 20, 30);
  run('drop', (i) => (at(yv, i) - at(yv, i + 8) > 2.2 ? 1 : 0), 20, 30);
  list.sort((a, b) => a.s0 - b.s0);
  featureMemo = { spline, list };
  return list;
}

/** Features of one kind (or all) within `reach` m ahead of s (s inside or before the feature). */
export function featureNear(list: readonly Feature[], s: number, before: number, after = 0): Feature | null {
  for (const f of list) {
    if (s >= f.s0 - before && s <= f.s1 + after) return f;
  }
  return null;
}

// ───────────────────────────── doorways, omitted rows, tunnels ─────────────────────────────

export interface Doorway { s0: number; s1: number; side: -1 | 1 }
const DOORWAY_GAP_M = 2;

/** Doorways of the hidden routes cut into the main loop's walls: left open and unmarked. */
export function mainDoorways(ctx: BuildContext): Doorway[] {
  const out: Doorway[] = [];
  ctx.layout.branches.forEach((def, b) => {
    if (b === 0 || !def.doorway) return;
    if ((def.secret?.parent ?? 0) !== 0) return;
    out.push({ s0: def.doorway.s0, s1: def.doorway.s1, side: def.doorway.side });
  });
  // the level routes' mouths the secrets agent exports (the terrain style cuts its wall skips over the same ranges)
  for (const m of kowloonSecretMouthList()) out.push({ s0: m.s0, s1: m.s1, side: m.side });
  return out;
}

export function inDoorway(list: readonly Doorway[], side: -1 | 1, s: number): boolean {
  for (const d of list) if (d.side === side && s >= d.s0 - DOORWAY_GAP_M && s <= d.s1 + DOORWAY_GAP_M) return true;
  return false;
}

/** True where the generic terrain is omitted for the secrets' own shells (no wall to hang anything on). */
export function omitted(s: number): boolean { return kowloonTerrainStyle.omitRow?.(0, s) === true; }

/** True inside a roofed tunnel of the main loop. */
export function inTunnel(ctx: BuildContext, s: number): boolean {
  return ctx.layout.tunnels.some((t) => t.branch === 0 && s >= t.s0 && s <= t.s1);
}

// ───────────────────────────── keep-out grid ─────────────────────────────

const CELL = 24;
const CLEAR_ABOVE = 16;
const BELOW_OK = 1.2;
const ckey = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

interface ClearNode { x: number; y: number; z: number; w: number; tx: number; tz: number; rx: number; rz: number; bank: number; s: number; b: number }

/** Every channel of the layout (the main loop, the hidden routes) as a footprint: props never stand inside one. */
export class Clear {
  private readonly cells = new Map<number, ClearNode[]>();
  constructor(spline: TrackSpline, readonly margin = 16) {
    for (let b = 0; b < spline.branchCount; b++) {
      for (const n of spline.samples(b)) {
        const node: ClearNode = { x: n.x, y: n.y, z: n.z, w: n.w, tx: n.tx, tz: n.tz, rx: n.rx, rz: n.rz, bank: n.bankTan, s: n.s, b };
        const reach = n.w + margin + 2.7;
        for (let ix = Math.floor((n.x - reach) / CELL); ix <= Math.floor((n.x + reach) / CELL); ix++) {
          for (let iz = Math.floor((n.z - reach) / CELL); iz <= Math.floor((n.z + reach) / CELL); iz++) {
            const k = ckey(ix, iz);
            const l = this.cells.get(k);
            if (l) l.push(node); else this.cells.set(k, [node]);
          }
        }
      }
    }
  }

  /**
   * True when (x, y, z) lies over a channel footprint widened by `margin`, between its water - 1.2 and water + 16. With `own`
   * (the main loop's distance of the prop) the stretch of the MAIN LOOP within `reach` m of it does not count: a prop that
   * belongs to a stretch is built clear of it, and every other channel (a hidden route, the lap passing over itself) does.
   */
  blocked(x: number, y: number, z: number, margin = 0, own = -1, reach = 120): boolean {
    const list = this.cells.get(ckey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return false;
    const m = Math.min(margin, this.margin);
    for (const n of list) {
      const dx = x - n.x; const dz = z - n.z;
      const rr = n.w + m + 2.7;
      if (dx * dx + dz * dz > rr * rr) continue;
      const h = Math.hypot(n.tx, n.tz) || 1;
      const along = (dx * n.tx + dz * n.tz) / h;
      if (Math.abs(along) > 2.7) continue;
      const u = dx * n.rx + dz * n.rz;
      if (Math.abs(u) > n.w + m) continue;
      const water = n.y + Math.max(-n.w, Math.min(n.w, u)) * n.bank;
      if (!(y > water - BELOW_OK && y < water + CLEAR_ABOVE)) continue;
      if (own >= 0 && n.b === 0) {
        const d = Math.abs(n.s - own);
        if (Math.min(d, KOWLOON_LAP - d) < reach) continue;
      }
      return true;
    }
    return false;
  }
}

let clearMemo: { spline: TrackSpline; clear: Clear } | null = null;
export function clearOf(ctx: BuildContext): Clear {
  if (clearMemo?.spline !== ctx.spline) clearMemo = { spline: ctx.spline, clear: new Clear(ctx.spline) };
  return clearMemo.clear;
}

// ───────────────────────────── geometry shortcuts ─────────────────────────────

export type V3 = readonly [number, number, number];

/** One flat quad a(row 0, col 0), b(row 0, col 1), c(row 1, col 0), d(row 1, col 1) whose FRONT faces `face`. */
export function quad(b: GeoBuilder, a: V3, bb: V3, c: V3, d: V3, face: V3): void {
  const e1x = bb[0] - a[0]; const e1y = bb[1] - a[1]; const e1z = bb[2] - a[2];
  const e2x = c[0] - a[0]; const e2y = c[1] - a[1]; const e2z = c[2] - a[2];
  // front of grid = colDir x rowDir = (bb - a) x (c - a)
  const nx = e1y * e2z - e1z * e2y; const ny = e1z * e2x - e1x * e2z; const nz = e1x * e2y - e1y * e2x;
  const flip = nx * face[0] + ny * face[1] + nz * face[2] < 0;
  b.grid(2, 2, [a[0], a[1], a[2], bb[0], bb[1], bb[2], c[0], c[1], c[2], d[0], d[1], d[2]], { flip });
}

/**
 * A vertical rectangle standing at (x, y, z) (bottom centre) of width w along the horizontal direction (dx, dz) and height h,
 * its front facing (nx, nz).
 */
export function panel(b: GeoBuilder, x: number, y: number, z: number, dx: number, dz: number, w: number, h: number, nx: number, nz: number): void {
  const hx = dx * w * 0.5; const hz = dz * w * 0.5;
  quad(b, [x - hx, y, z - hz], [x + hx, y, z + hz], [x - hx, y + h, z - hz], [x + hx, y + h, z + hz], [nx, 0, nz]);
}

/**
 * A vertical ribbon along a polyline (bottom points `pts`, each `h` tall), its front facing `faceSide` of the direction of
 * travel (-1 left, +1 right). Rows must run in the direction of travel.
 */
export function ribbon(b: GeoBuilder, pts: readonly V3[], h: number, faceSide: -1 | 1): void {
  if (pts.length < 2) return;
  const flat: number[] = [];
  for (const p of pts) flat.push(p[0], p[1], p[2], p[0], p[1] + h, p[2]);
  // rows along travel, cols (bottom, top): front = up x travel = left of travel, so a right-facing ribbon is flipped
  b.grid(pts.length, 2, flat, { flip: faceSide > 0 });
}

/** A box helper with yaw about +Y: centre (x, y, z), size (sx lateral, sy up, sz along local -Z). */
export function box(b: GeoBuilder, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void {
  b.boxAt(x, y, z, sx, sy, sz, yaw, pitch, roll);
}

/** Cylinder standing on (x, y, z). */
export function post(b: GeoBuilder, x: number, y: number, z: number, r: number, h: number, seg = 6): void {
  b.cylAt(x, y, z, r, r, h, seg, 'top');
}

// ───────────────────────────── lights ─────────────────────────────

/** Register a light. The pool ranks every source by distance to the camera, so registering many costs nothing at run time. */
export function addLight(ctx: BuildContext, l: LightSource): void { ctx.lights.add(l); }

/** Smooth neon swell (never a strobe): `rate` Hz at most 0.8, between `lo` and 1. */
export function swell(time: number, rate: number, phase: number, lo = 0.72): number {
  return lo + (1 - lo) * (0.5 + 0.5 * Math.sin(time * TAU * rate + phase));
}

/** Seconds-since-start of a spline-wide quantity: a cheap hash for per-prop phases. */
export function hash01(n: number): number { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

/** Anchor cell for kit builders: the kit re-partitions by position, so any point of the prop will do. */
export const anchor = (v: number): number => Math.round(v / 40) * 40;

// ───────────────────────────── dressing rules ─────────────────────────────

const doorwayMemo = new WeakMap<object, Doorway[]>();
/** True when a wall mark may hang on `side` of the main loop at s: not over a doorway, an omitted row or inside a tunnel. */
export function dressable(ctx: BuildContext, s: number, side: -1 | 1, allowTunnel = false): boolean {
  let dw = doorwayMemo.get(ctx.layout);
  if (!dw) { dw = mainDoorways(ctx); doorwayMemo.set(ctx.layout, dw); }
  return !inDoorway(dw, side, s) && !omitted(s) && (allowTunnel || !inTunnel(ctx, s));
}

/** Absolute crest elevation of the facades at main distance s (terrain style keys). */
export const crestAt = (s: number): number => keyed(KOWLOON_CREST_KEYS, wrapLap(s));

/** Main distances inside any of the half-open ranges. */
export function inRanges(s: number, ranges: ReadonlyArray<readonly [number, number]>): boolean {
  for (const r of ranges) if (s >= r[0] && s < r[1]) return true;
  return false;
}

/** Emissive tint choices of a lit window. */
export const WINDOW_TINTS: ReadonlyArray<readonly [string, number]> = [
  [PAL.sodium, 0.5], [PAL.cyan, 0.68], [PAL.pink, 0.82], [PAL.ice, 0.94], [PAL.green, 1],
];
export function pickTint(r: number): string {
  for (const [c, edge] of WINDOW_TINTS) if (r < edge) return c;
  return PAL.sodium;
}

// ───────────────────────────── span beams ─────────────────────────────

export interface SpanOptions {
  /** Height of the beam's underside over the higher water of the two walls, m. */
  height: number;
  /** Pulse-strip material for a lit strip under the beam (null: none). */
  strip: THREE.Material | null;
  /** Emissive colour of the beam's top line. */
  line: string;
  /** Legs against both walls (default true). */
  legs?: boolean;
}

/** A beam across the whole channel at main distance s, resting on legs against both walls. Returns its middle. */
export function spanBeam(ctx: BuildContext, s: number, o: SpanOptions): { x: number; y: number; z: number; len: number; yaw: number } {
  const { kit, spline } = ctx;
  const l = edgeAt(spline, s, -1, -0.5, {} as EdgePoint);
  const r = edgeAt(spline, s, 1, -0.5, {} as EdgePoint);
  const dx = r.x - l.x; const dz = r.z - l.z;
  const len = Math.hypot(dx, dz);
  const yaw = Math.atan2(-dz, dx);
  const y = Math.max(l.water, r.water) + o.height;
  const mx = (l.x + r.x) / 2; const mz = (l.z + r.z) / 2;
  const steel = kit.surface('paintedSteel', mx, mz);
  steel.boxAt(mx, y + 0.35, mz, len, 0.7, 0.9, yaw);
  if (o.legs !== false) for (const p of [l, r]) steel.boxAt(p.x, (p.water + y) / 2, p.z, 0.8, y - p.water, 0.8, p.yaw);
  if (o.strip) {
    const b = kit.custom(o.strip, mx, mz);
    b.uvScale = 0.012;
    b.boxAt(mx, y - 0.08, mz, len - 1.2, 0.12, 0.6, yaw);
  }
  kit.emissive(o.line, 2.6, mx, mz).boxAt(mx, y + 0.78, mz, len - 0.6, 0.1, 0.1, yaw);
  return { x: mx, y, z: mz, len, yaw };
}
