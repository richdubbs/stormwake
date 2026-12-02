/**
 * CALDERA ABYSS scenery: palette, sites on the main loop, small geometry helpers. Everything anchors on
 * layouts/caldera/landmarks.ts (the sectors, the set pieces, the catastrophe) and on the layout's own items; no distance is typed twice.
 * Build time only (nothing here runs per frame).
 */
import * as THREE from 'three/webgpu';
import { clamp, smoothstep } from '../../../core/math';
import type { MaterialKind } from '../../../core/contracts';
import type { TrackLayout } from '../../../core/types';
import {
  CALDERA_LAP_M, CALDERA_LIP_S, CALDERA_FACE_FOOT_S, CATASTROPHE, CAVERN_SHELL, SECTORS, SET_PIECES, STRETCHES, calderaS,
} from '../../layouts/caldera/landmarks';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, TrackFrame } from '../kit/types';

export { CALDERA_LAP_M, CALDERA_LIP_S, CALDERA_FACE_FOOT_S, CATASTROPHE, CAVERN_SHELL, SECTORS, SET_PIECES, STRETCHES, calderaS };

// ───────────────────────────── palette ─────────────────────────────

/** Every colour of the course. Lit things are HDR-bright hues of the one fire; the rock never goes darker than its material. */
export const PAL = {
  /** Left edge marker (red-orange) and right edge marker (amber): a boat can tell its side in any haze. */
  left: '#ff5a1c',
  right: '#ffc24a',
  magma: '#ff6a1a',
  magmaHot: '#ffb347',
  core: '#ffe08a',
  ember: '#ff8a30',
  steam: '#d9c8b8',
  ash: '#4a3630',
  sulfur: '#c8d84a',
  obsidian: '#22201c',
  wreck: '#e8782a',
  arrow: '#ffd27a',
  rigLamp: '#ff3a1a',
  gate: '#ffb86a',
} as const;

/** Albedo kinds the course may use within 60 m of the route: relative luminance of each is at least ALBEDO_FLOOR (flat look table). */
export const NEAR_ROUTE_KINDS = ['rock', 'mossRock', 'concrete', 'rustSteel', 'timber', 'terracotta', 'sand', 'limestone', 'hazard', 'brass'] as const;
export const ALBEDO_FLOOR = 0.09;

// ───────────────────────────── the main loop ─────────────────────────────

export interface Site extends TrackFrame {
  /** Slope of the water along travel (rise per metre). */
  slope: number;
}

const scratch: TrackFrame = {} as TrackFrame;

/** World frame of main-loop distance `s` (wraps) at lateral offset `u` and height `h` above the local water. */
/**
 * The material a static part is built in. On LOW every material kind is one more static chunk (the preset's kit-mesh ceiling), so the
 * rare kinds fold into the common ones there: brass and timber into rustSteel, limestone and terracotta into concrete,
 * mossRock into rock (hazard stays: other modules' hazard parts decide how that material is chunked). Every other preset keeps the kind it was asked for.
 */
export function lowKind(ctx: BuildContext, kind: MaterialKind): MaterialKind {
  if (ctx.quality !== 'low') return kind;
  switch (kind) {
    case 'brass': case 'timber': return 'rustSteel';
    case 'limestone': case 'terracotta': case 'concrete': case 'mossRock': return 'rock';
    default: return kind;
  }
}

export function site(ctx: BuildContext, s: number, u = 0, h = 0, out?: TrackFrame): TrackFrame {
  const len = ctx.spline.mainLength;
  return ctx.frame(0, ((s % len) + len) % len, u, h, out ?? ({} as TrackFrame));
}

/** The shared scratch frame (valid until the next call that passes none). */
export function siteScratch(ctx: BuildContext, s: number, u = 0, h = 0): TrackFrame {
  return site(ctx, s, u, h, scratch);
}

/** The height of the water under (s, u) including the bank (what a prop standing at the edge stands on). */
export function waterY(ctx: BuildContext, s: number, u = 0): number {
  return siteScratch(ctx, s, u, 0).y;
}

/** Heading of the tangent (radians, atan2(x, z)) and the horizontal unit tangent. */
export function tangent(f: TrackFrame): { x: number; z: number } {
  const l = Math.hypot(f.tx, f.tz) || 1;
  return { x: f.tx / l, z: f.tz / l };
}

/** Signed turning of the course over [s, s + span]: radians, + left (heading follows landmarks: 0 north, + left). */
export function turnOver(ctx: BuildContext, s: number, span: number): number {
  const a = site(ctx, s, 0, 0);
  const b = site(ctx, s + span, 0, 0);
  const ha = Math.atan2(-a.tx, -a.tz);
  const hb = Math.atan2(-b.tx, -b.tz);
  let d = hb - ha;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Wrap a main-loop distance into [0, lap). */
export function wrapS(ctx: BuildContext, s: number): number {
  const len = ctx.spline.mainLength;
  return ((s % len) + len) % len;
}

/** True when main-loop distance `s` lies in [s0, s1]. */
export const within = (s: number, s0: number, s1: number): boolean => s >= s0 && s <= s1;

/** The world position of the centre of the whirlpool basin (the 270 degree arc of landmarks `whirl`), and its radius. */
export function whirlpoolCentre(ctx: BuildContext): { x: number; z: number; y: number; radius: number; s0: number; s1: number } {
  const s0 = SECTORS.whirlpoolSlingshot.s0 + 4;
  const a = site(ctx, s0, 0, 0);
  const radius = 250;
  return { x: a.cx - a.rx * radius, z: a.cz - a.rz * radius, y: a.cy, radius, s0: calderaS('whirl', 0), s1: calderaS('whirl', 1) };
}

// ───────────────────────────── layout items the art follows ─────────────────────────────

export interface ItemSite { s: number; u: number; branch: number; index: number }

/** Distance of a layout position along the main loop (a main-branch item's own s). Items on other branches are skipped by callers. */
export function mainItems<T extends { branch: number; s: number; u: number }>(list: readonly T[], s0: number, s1: number): Array<T & { index: number }> {
  const out: Array<T & { index: number }> = [];
  list.forEach((it, index) => { if (it.branch === 0 && it.s >= s0 && it.s <= s1) out.push({ ...it, index }); });
  return out;
}

export function layoutOf(ctx: BuildContext): TrackLayout { return ctx.layout; }

// ───────────────────────────── geometry helpers ─────────────────────────────

const _m = new THREE.Matrix4();

/** A tapered basalt column (hexagonal prism of `seg` sides) standing at (x, y, z). */
export function column(g: GeoBuilder, x: number, y: number, z: number, rBottom: number, rTop: number, h: number, seg = 6, yaw = 0): void {
  g.cyl(xf(x, y, z, 1, 1, 1, yaw), rBottom, rTop, h, seg, 'top');
}

/** A jagged spire: a stack of `tiers` shrinking frusta with a leaning top. */
export function spire(g: GeoBuilder, x: number, y: number, z: number, r: number, h: number, tiers: number, lean: number, yaw: number, seg = 6): void {
  let cx = x;
  let cz = z;
  let cy = y;
  const dx = Math.cos(yaw) * lean;
  const dz = Math.sin(yaw) * lean;
  for (let i = 0; i < tiers; i++) {
    const t0 = i / tiers;
    const t1 = (i + 1) / tiers;
    const r0 = r * (1 - 0.82 * t0);
    const r1 = r * (1 - 0.82 * t1);
    const hh = h / tiers;
    g.cyl(xf(cx, cy, cz, 1, 1, 1, yaw + i * 0.4), r0, r1, hh, seg, i === tiers - 1 ? 'top' : 'none');
    cy += hh;
    cx += dx * hh;
    cz += dz * hh;
  }
}

/** A flat beam from (ax, ay, az) to (bx, by, bz), cross-section `t` x `t`. */
export function beam(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-5) return;
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(dx / len, dy / len, dz / len));
  _m.compose(new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q, new THREE.Vector3(t, len, t));
  g.box(_m);
}

/** Smooth 0..1 band: 1 between a and b, 0 beyond the soft ends. */
export const band = (x: number, a: number, b: number, soft: number): number => smoothstep(a - soft, a, x) * (1 - smoothstep(b, b + soft, x));

export { clamp, smoothstep };

/** A quality-scaled count (never below `min`). */
export function scaled(n: number, density: number, min = 1): number {
  return Math.max(min, Math.round(n * density));
}

/** The lap length the plan was built for, from the layout's spline. */
export const lapOf = (ctx: BuildContext): number => ctx.spline.mainLength;

export { xf };
