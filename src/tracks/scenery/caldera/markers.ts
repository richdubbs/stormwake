/**
 * CALDERA ABYSS: THE VISIBILITY LAYER. The ember haze is the visibility risk of this course, so the route is lit by things that
 * do not depend on the haze or on the sky:
 *
 *   - lit edge markers on BOTH edges of the channel for the whole lap: magma-lit basalt posts on the left (red-orange) and glowing
 *     basalt cairns on the right (amber), so a boat can tell which side is which in any haze. At most `MARKER_SPACING.straight`
 *     (36 m) between two posts on an edge, 24 m in corners, 18 m in tight corners, squeezes, drops and round the geyser mounds;
 *     taller beacon posts open every zone and every fourth post of a straight is a beacon (readable from far off)
 *   - lava-glow studs every 6 m along the waterline of both edges
 *   - lit arrow boards before and through every corner on its outside edge
 *   - a point light at every other post pair and at every arrow board in the light pool (the real lights near the boat then paint
 *     the water and the hull orange: the boat reads against the glow)
 *
 * Every lit thing is a small HDR emitter (steady: nothing here pulses, see flash.ts PATTERNS). The plan is a pure function of the
 * spline and the terrain, so tests/caldera-scenery.test.ts checks counts, gaps, sides and heights on the REAL plan.
 *
 * LUMINANCE FLOOR near the route: every surface kind the course uses within 60 m of the line has albedo luminance of at least
 * ALBEDO_FLOOR (0.09; the rock the posts and walls are made of is 0.20), the catalog's ambient (#7a3a22 x 1.1) lights it, and
 * a lit marker (emissive >= 4 HDR) stands within 36 m of every point of the line. So the next 150 m of the route is always
 * delimited by lit points, whatever the fog (which is 2 % at 150 m: linear from 120 m) and the embers (small additive points) do.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, SceneryModule } from '../kit/types';
import { xf } from '../kit/GeoBuilder';
import { column, COLUMN_VARIANTS } from './art/geo';
import { cagedLantern } from './art/lamp';
import { rock } from './art/materials';
import { blocksRoute, inMouth, underRouteWater } from './clear';
import { MARKER_SPACING } from './flash';
import { PAL, lowKind, site, siteScratch, turnOver } from './common';
import { geyserSites, inCave, spacingAt, zonesOf, type Zone } from './sites';

export type PostReason = 'straight' | 'corner' | 'tight' | 'squeeze' | 'drop' | 'geyser' | 'cave' | 'start';

export interface PostSpec {
  s: number;
  side: -1 | 1;
  /** A beacon post: 7 m with a big lantern. */
  tall: boolean;
  reason: PostReason;
  /** Base of the shaft and the lantern's centre (world). */
  x: number; y: number; z: number;
  lx: number; ly: number; lz: number;
  yaw: number;
  inCave: boolean;
}

export interface StudSpec { s: number; side: -1 | 1; x: number; y: number; z: number; yaw: number }

export interface ArrowSpec {
  s: number;
  /** The edge the board stands on (the OUTSIDE of the turn). */
  side: -1 | 1;
  /** +1 the turn is to the left (the chevron points left), -1 right. */
  turn: 1 | -1;
  x: number; y: number; z: number;
  yaw: number;
  /** Height of the chevron's centre above the base. */
  h: number;
  /** How many metres before the corner starts this board stands (0 inside it). */
  lead: number;
}

export interface MarkerPlan {
  posts: PostSpec[];
  studs: StudSpec[];
  arrows: ArrowSpec[];
  lapM: number;
}

/** Heights (m): ordinary post lantern above the base, beacon lantern, arrow board centre. */
export const MARKER_H = { post: 3.5, tall: 7.5, arrow: 4.6 } as const;

const wallProbe = { x: 0, z: 0 };

/** |u| (>= hw - 1.5) at which the terrain on `side` reaches `h` metres over the local water; hw + 40 when it never does (a flat bank). */
function wallU(ctx: BuildContext, s: number, side: -1 | 1, h: number): number {
  const f = site(ctx, s, 0, 0);
  const hw = f.halfWidth;
  const base = f.cy;
  const at = (u: number): number => {
    wallProbe.x = f.cx + f.rx * side * u;
    wallProbe.z = f.cz + f.rz * side * u;
    return ctx.ground.heightAt(wallProbe.x, wallProbe.z);
  };
  let lo = Math.max(0.5, hw - 1.5);
  let hi = hw + 40;
  if (at(hi) < base + h) return hi;
  if (at(lo) >= base + h) return lo;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) >= base + h) hi = mid; else lo = mid;
  }
  return hi;
}

interface EdgePoint { x: number; y: number; z: number; yaw: number; u: number; cave: boolean }

/**
 * Where a marker of height `lift` stands on the `side` edge at s: on the wall face (hard walls, and the cave's clear wall), or on
 * the bank (soft walls). `y` is the foot of the shaft.
 */
function edgePoint(ctx: BuildContext, s: number, side: -1 | 1, lift: number, out: EdgePoint): EdgePoint {
  const f = site(ctx, s, 0, 0);
  const hw = f.halfWidth;
  const cave = inCave(ctx, s);
  let u: number;
  if (cave) u = hw - 0.5;
  else {
    const face = wallU(ctx, s, side, lift * 0.75);
    // a flat bank (the start basin and the landing: the water is a raised ribbon with the terrain far below it) has no wall to stand on:
    // the post stands on the water's own edge
    u = face >= hw + 39 ? hw - 0.3 : Math.min(hw + 5, Math.max(hw - 0.2, face - 0.55));
  }
  const g = siteScratch(ctx, s, side * u, 0);
  out.x = g.x; out.z = g.z; out.yaw = g.yaw; out.u = u; out.cave = cave;
  // the water is banked across the channel and holds its edge height beyond the edge (the terrain clamps u to the half width)
  const wy = u > hw ? site(ctx, s, side * hw, 0).y : g.y;
  const ground = ctx.ground.heightAt(g.x, g.z);
  // on the bank the shaft stands on the ground when that is within a metre or two of the water; against a wall on the water
  out.y = !cave && ground > wy - 0.2 && ground < wy + 1.6 ? ground - 0.25 : wy - 0.3;
  return out;
}

/** The lit marker plan of the whole lap (pure: spline + terrain, no randomness). */
export function planMarkers(ctx: BuildContext): MarkerPlan {
  const lap = ctx.spline.mainLength;
  const zones = zonesOf(ctx);
  const geysers = geyserSites(ctx);
  const posts: PostSpec[] = [];
  const studs: StudSpec[] = [];
  const arrows: ArrowSpec[] = [];
  const tmp: EdgePoint = { x: 0, y: 0, z: 0, yaw: 0, u: 0, cave: false };
  const spacing = { straight: MARKER_SPACING.straight, corner: MARKER_SPACING.corner, tight: MARKER_SPACING.tight, hot: MARKER_SPACING.hot };

  const reasonAt = (s: number): PostReason => {
    if (inCave(ctx, s)) return 'cave';
    let r: PostReason = 'straight';
    for (const z of zones) {
      if (s < z.s0 || s > z.s1) continue;
      if (z.kind === 'tight') return 'tight';
      if (z.kind === 'corner') r = r === 'straight' ? 'corner' : r;
      else r = z.kind;
    }
    for (const g of geysers) if (g.onLine && Math.abs(s - g.s) < 70) return 'geyser';
    return r;
  };

  let k = 0;
  let s = 0;
  let lastReason: PostReason = 'start';
  while (s < lap - 4) {
    const reason = reasonAt(s);
    // a beacon opens every zone (reason change) and stands at every fourth post
    const tall = reason !== lastReason || k % 4 === 0;
    for (const side of [-1, 1] as const) {
      edgePoint(ctx, s, side, tall ? MARKER_H.tall : MARKER_H.post, tmp);
      const top = tall ? MARKER_H.tall : MARKER_H.post;
      posts.push({
        s, side, tall, reason, x: tmp.x, y: tmp.y, z: tmp.z, lx: tmp.x, ly: tmp.y + top, lz: tmp.z, yaw: tmp.yaw, inCave: tmp.cave,
      });
    }
    lastReason = reason;
    k++;
    // the cave is the darkest stretch (docs/tracks/caldera-layout.md section 9): never more than the corner spacing between two posts
    s += inCave(ctx, s) ? Math.min(MARKER_SPACING.corner, spacingAt(s, zones, geysers, spacing)) : spacingAt(s, zones, geysers, spacing);
  }

  // studs along the waterline of both edges
  for (let d = 3; d < lap; d += MARKER_SPACING.stud) {
    for (const side of [-1, 1] as const) {
      edgePoint(ctx, d, side, 1.2, tmp);
      studs.push({ s: d, side, x: tmp.x, y: tmp.y + 0.55, z: tmp.z, yaw: tmp.yaw });
    }
  }

  // arrows: two boards before each corner, then every `arrow` metres through it, on the outside edge
  for (const z of zones) {
    if ((z.kind !== 'corner' && z.kind !== 'tight') || z.turn === 0) continue;
    const outer: -1 | 1 = z.turn > 0 ? 1 : -1;
    const turn: 1 | -1 = z.turn > 0 ? 1 : -1;
    const long = Math.abs(turnOver(ctx, z.s0, z.s1 - z.s0)) > 2.2;
    const inside = long ? MARKER_SPACING.arrow * 2 : MARKER_SPACING.arrow;
    const stations: Array<{ s: number; lead: number }> = [{ s: z.s0 - 90, lead: 90 }, { s: z.s0 - 45, lead: 45 }];
    for (let a = z.s0 + 8; a < z.s1 - 10; a += inside) stations.push({ s: a, lead: 0 });
    for (const st of stations) {
      const sa = ((st.s % lap) + lap) % lap;
      edgePoint(ctx, sa, outer, MARKER_H.arrow, tmp);
      arrows.push({ s: sa, side: outer, turn, x: tmp.x, y: tmp.y, z: tmp.z, yaw: tmp.yaw, h: MARKER_H.arrow, lead: st.lead });
    }
  }
  return { posts, studs, arrows, lapM: lap };
}

// ───────────────────────────── building ─────────────────────────────

/** A right-pointing double chevron (profile of the prism extruded along z); mirrored by the caller for left turns. */
const CHEVRON = [
  -1.4, 1.3, -0.5, 1.3, 0.5, 0, -0.5, -1.3, -1.4, -1.3, -0.4, 0,
];
const CHEVRON_B = [
  0.1, 1.3, 1.0, 1.3, 1.9, 0, 1.0, -1.3, 0.1, -1.3, 1.0, 0,
];

const LANTERN_I = { post: 4.2, tall: 4.6, stud: 3.0, arrow: 2.7, buoy: 3.6 } as const;

/** True when a marker standing at (x, y, z) beside main distance s would stand in a doorway mouth or in a hidden route's water. */
export function markerBlocked(ctx: BuildContext, s: number, side: -1 | 1, x: number, y: number, z: number): boolean {
  return inMouth(s, side, 1) || blocksRoute(ctx, x, y + 1, z, 2.2);
}

/** In a doorway the edge is marked by a lamp float flat on the water: nothing stands where a boat may turn in. */
function buildFloat(ctx: BuildContext, s: number, side: -1 | 1): void {
  const f = site(ctx, s, 0, 0);
  const p = site(ctx, s, side * (f.halfWidth - 0.5), 0);
  // where a hidden route runs through the main's edge, that edge is the route's water: nothing is set down in it
  if (blocksRoute(ctx, p.x, p.y, p.z, -2)) return;
  const col = side < 0 ? PAL.left : PAL.right;
  rock(ctx, 'obsidian', p.x, p.z, p.y, false).cylAt(p.x, p.y - 0.2, p.z, 0.85, 0.6, 0.36, 6, 'top');
  ctx.kit.emissive(col, LANTERN_I.buoy, p.x, p.z).cylAt(p.x, p.y + 0.16, p.z, 0.4, 0.22, 0.12, 6, 'top');
}

/** A caged iron lantern seated on a stone shaft (art/lamp.ts). */
function lampHead(ctx: BuildContext, x: number, y: number, z: number, size: number, col: string, glow: number, yaw: number): void {
  const full = ctx.quality !== 'medium' && ctx.quality !== 'low';
  cagedLantern(ctx.kit.surface(lowKind(ctx, 'rustSteel'), x, z, false), ctx.kit.emissive(col, glow, x, z), x, y, z, size, yaw, full);
}

function buildPost(ctx: BuildContext, p: PostSpec): void {
  if (markerBlocked(ctx, p.s, p.side, p.x, p.y, p.z)) { buildFloat(ctx, p.s, p.side); return; }
  const water = p.y + 0.3;
  const g = rock(ctx, 'basalt', p.x, p.z, water, false);
  const top = p.ly - p.y;
  const v = Math.abs(Math.floor(p.s * 0.37)) % COLUMN_VARIANTS;
  if (p.side < 0) {
    // magma post (left): one stout basalt shaft with a short stub leaning on its foot
    column(g, p.x, p.y - 0.4, p.z, p.tall ? 0.82 : 0.62, top + 0.4, 0, p.yaw);
    // (performance keeps the stub for the tall posts only: there are two hundred of the others, in a mesh every view draws)
    if (ctx.quality === 'ultra' || (ctx.quality === 'high' && p.tall)) column(g, p.x + 0.66, p.y - 0.4, p.z + 0.36, 0.44, top * (p.tall ? 0.42 : 0.3), v, p.yaw + 0.5, 0.05, -0.08);
    lampHead(ctx, p.x, p.y + top - 0.08, p.z, p.tall ? 1.55 : 1.15, PAL.left, p.tall ? LANTERN_I.tall : LANTERN_I.post, p.yaw);
  } else {
    // cairn (right): rough hexagonal blocks stacked and turned, the lantern standing on the top block's crown
    const blocks = ctx.quality === 'medium' || ctx.quality === 'low' ? 2 : 3;
    let y = p.y - 0.5;
    for (let i = 0; i < blocks; i++) {
      const r = (p.tall ? 1.3 : 1.04) * (1 - i * 0.2);
      const h = ((top + 0.5) / blocks) * (i === 0 ? 1.08 : 0.97);
      column(g, p.x + Math.sin(p.s + i * 2.1) * 0.14, y, p.z + Math.cos(p.s + i * 1.7) * 0.14, r, h, (v + i) % COLUMN_VARIANTS, p.yaw + i * 0.62);
      y += h * 0.97;
    }
    lampHead(ctx, p.x, p.y + top - 0.14, p.z, p.tall ? 1.5 : 1.1, PAL.right, p.tall ? LANTERN_I.tall : LANTERN_I.post, p.yaw);
  }
}

/** True when no stud is set at a place of the plan: in a doorway mouth, in a hidden route's water, or drowned under one. */
export function studBlocked(ctx: BuildContext, st: StudSpec): boolean {
  return inMouth(st.s, st.side, 0) || blocksRoute(ctx, st.x, st.y, st.z, -1.5) || underRouteWater(ctx, st.x, st.y, st.z);
}

function buildStud(ctx: BuildContext, st: StudSpec, i: number): void {
  if (studBlocked(ctx, st)) return;
  // medium draws every other stud and low every fourth: the rows still read, at a fraction of the cost
  if (ctx.quality === 'medium' && Math.floor(i / 2) % 2 === 1) return;
  if (ctx.quality === 'low' && Math.floor(i / 2) % 4 !== 0) return;
  if (ctx.quality === 'high' && Math.floor(i / 2) % 5 === 4) return;
  const col = st.side < 0 ? PAL.left : PAL.right;
  const open = studInOpenWater(ctx, st);
  // out in open water the shard stands on a stump of rock breaking the surface: bare, it read as a bulb floating by itself
  if (open) {
    // (its crown stands half a metre clear of the water, and the swell washes round it)
    rock(ctx, 'basalt', st.x, st.z, st.y - 0.25, false).add(stumpGeo(), xf(st.x, st.y - 1.05, st.z, 0.74, 1.37, 0.64, st.yaw + st.s));
  }
  // a squat glowing shard, four facets: there are nearly two thousand of them (the raised ones burn a little lower, so the shard
  // and its stump keep their shapes through the bloom)
  ctx.kit.emissive(col, open ? LANTERN_I.stud * 0.72 : LANTERN_I.stud, st.x, st.z)
    .add(studGeo(), xf(st.x, st.y + (open ? 0.22 : -0.14), st.z, 0.4, 0.36, 0.32, st.yaw + 0.4));
}

/** True when a stud has water under it and no bank within a couple of metres behind it (the cave, the open basins). */
export function studInOpenWater(ctx: BuildContext, st: StudSpec): boolean {
  if (inCave(ctx, st.s)) return true;
  const f = site(ctx, st.s, 0, 0);
  const water = st.y - 0.25;
  if (ctx.ground.heightAt(st.x, st.z) > water - 0.2) return false;
  return ctx.ground.heightAt(st.x + f.rx * st.side * 2.4, st.z + f.rz * st.side * 2.4) < water - 0.1;
}

let stump: THREE.BufferGeometry | null = null;
/** An uneven five-sided stump (no base): radius about 1 at the foot and 0.6 at its tilted crown, 1 tall. 13 triangles. */
function stumpGeo(): THREE.BufferGeometry {
  if (stump) return stump;
  const foot: Array<[number, number, number]> = [];
  const crown: Array<[number, number, number]> = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const r = 1 + 0.28 * Math.sin(k * 2.7 + 0.6);
    foot.push([Math.cos(a) * r, 0, Math.sin(a) * r]);
    crown.push([Math.cos(a + 0.25) * r * 0.6, 0.94 + 0.09 * Math.sin(k * 1.9), Math.sin(a + 0.25) * r * 0.6]);
  }
  const v: number[] = [];
  for (let k = 0; k < 5; k++) {
    const n = (k + 1) % 5;
    v.push(...foot[k]!, ...crown[n]!, ...foot[n]!, ...foot[k]!, ...crown[k]!, ...crown[n]!);
  }
  for (let k = 1; k < 4; k++) v.push(...crown[0]!, ...crown[k + 1]!, ...crown[k]!);
  stump = new THREE.BufferGeometry();
  stump.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  stump.computeVertexNormals();
  return stump;
}

let stud: THREE.BufferGeometry | null = null;
/** Unit four-sided pyramid (no base): half widths 1, height 1. */
function studGeo(): THREE.BufferGeometry {
  if (stud) return stud;
  const c: Array<[number, number, number]> = [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]];
  const v: number[] = [];
  for (let k = 0; k < 4; k++) v.push(0, 1, 0, ...c[(k + 1) % 4]!, ...c[k]!);
  stud = new THREE.BufferGeometry();
  stud.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  stud.computeVertexNormals();
  return stud;
}

function buildArrow(ctx: BuildContext, a: ArrowSpec): void {
  // the board faces the oncoming boat: local +Z points back along the course at this yaw; right turns point +X, left turns -X
  const flip = a.turn > 0 ? -1 : 1;
  if (markerBlocked(ctx, a.s, a.side, a.x, a.y, a.z)) {
    // in a doorway the chevron lies flat on the water just inside the edge
    const f = site(ctx, a.s, 0, 0);
    const p = site(ctx, a.s, a.side * (f.halfWidth - 3.2), 0);
    if (blocksRoute(ctx, p.x, p.y, p.z, -3)) return;
    // dimmer and smaller than a board's: at the boat's own height a board's brightness bloomed into a pale slab on the water
    const em = ctx.kit.emissive(PAL.arrow, LANTERN_I.arrow * 0.5, p.x, p.z);
    for (const prof of [CHEVRON, CHEVRON_B]) {
      const pts = prof.slice();
      if (flip < 0) for (let i = 0; i < pts.length; i += 2) pts[i] = -pts[i]!;
      em.prism(xf(p.x, p.y + 0.14, p.z, 0.6, 0.6, 1, a.yaw, -Math.PI / 2), flip < 0 ? mirrorWinding(pts) : pts, 0.08);
    }
    return;
  }
  const g = rock(ctx, 'basalt', a.x, a.z, a.y + 0.3, false);
  const cy = Math.cos(a.yaw);
  const sy = Math.sin(a.yaw);
  for (const sg of [-1.5, 1.5]) column(g, a.x + cy * sg, a.y - 0.5, a.z - sy * sg, 0.44, a.h - 0.8, sg > 0 ? 1 : 2, a.yaw);
  // a dark glass backing slab in a stone frame, so the chevron reads against any glow behind it
  rock(ctx, 'obsidian', a.x, a.z, -1000, false).boxAt(a.x, a.y + a.h, a.z, 4.6, 3.3, 0.28, a.yaw);
  const cap = rock(ctx, 'basalt', a.x, a.z, -1000, false);
  cap.boxAt(a.x, a.y + a.h + 1.86, a.z, 5.1, 0.46, 0.62, a.yaw);
  cap.boxAt(a.x, a.y + a.h - 1.82, a.z, 4.9, 0.36, 0.56, a.yaw);
  const em = ctx.kit.emissive(PAL.arrow, LANTERN_I.arrow, a.x, a.z);
  for (const prof of [CHEVRON, CHEVRON_B]) {
    const pts = prof.slice();
    if (flip < 0) for (let i = 0; i < pts.length; i += 2) pts[i] = -pts[i]!;
    // 0.2 m in front of the slab (local +Z toward the boat) so the two never fight for the same pixels
    em.prism(xf(a.x + sy * 0.2, a.y + a.h, a.z + cy * 0.2, 0.92, 0.92, 1, a.yaw), flip < 0 ? mirrorWinding(pts) : pts, 0.12);
  }
}

/** Mirroring flips the winding of a profile; the prism handles either, so this only keeps the vertex order tidy. */
function mirrorWinding(p: number[]): number[] {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i]!, p[i + 1]!);
  return out;
}

/**
 * Places where the main channel runs hard by a hidden route behind a thin wall. A pool light casts no shadow, so a marker lamp
 * standing there lit the underside of the overhang on the far side into a bare yellow beam: within `r` of the spot the lamps'
 * lights burn lower and reach less far.
 */
const THIN_WALLS: ReadonlyArray<{ branch: number; s: number; u: number; r: number }> = [{ branch: 5, s: 413.5, u: -11, r: 20 }];

/**
 * The light-pool sources of the markers: a point light at every other post pair and at every arrow board (steady, no pulse). Each
 * hangs out over the water below its lantern: against the rock it only burns a hot oval into the wall.
 */
function addMarkerLights(ctx: BuildContext, plan: MarkerPlan): void {
  const walls = THIN_WALLS.filter((w) => w.branch < ctx.layout.branches.length).map((w) => {
    const f = ctx.frame(w.branch, w.s, w.u, 0);
    return { x: f.x, z: f.z, r: w.r };
  });
  const lamp = (x: number, y: number, z: number, color: string, intensity: number, distance: number): void => {
    const thin = walls.some((w) => Math.hypot(x - w.x, z - w.z) < w.r);
    ctx.lights.add({ x, y, z, color, intensity: thin ? intensity * 0.6 : intensity, distance: thin ? distance * 0.45 : distance });
  };
  const inward = (s: number, side: -1 | 1, x: number, z: number, d: number): [number, number] => {
    const f = siteScratch(ctx, s, 0, 0);
    return [x - f.rx * side * d, z - f.rz * side * d];
  };
  for (let i = 0; i < plan.posts.length; i += 4) {
    for (let j = 0; j < 2 && i + j < plan.posts.length; j++) {
      const p = plan.posts[i + j]!;
      const [x, z] = inward(p.s, p.side, p.lx, p.lz, 3.4);
      lamp(x, p.y + Math.min(p.ly - p.y, 3.2), z, p.side < 0 ? PAL.left : PAL.right, p.tall ? 360 : 250, p.tall ? 54 : 40);
    }
  }
  for (const a of plan.arrows) {
    if (a.lead === 0 && Math.round(a.s) % 2 === 1) continue;
    const [x, z] = inward(a.s, a.side, a.x, a.z, 3.8);
    lamp(x, a.y + a.h - 1.6, z, PAL.arrow, 240, 44);
  }
}

/** Build the lit marker rows for the whole lap. The plan is returned for the tests (`buildMarkers` is also the module). */
export function buildMarkers(ctx: BuildContext): MarkerPlan {
  const plan = planMarkers(ctx);
  for (const p of plan.posts) buildPost(ctx, p);
  plan.studs.forEach((st, i) => buildStud(ctx, st, i));
  for (const a of plan.arrows) buildArrow(ctx, a);
  addMarkerLights(ctx, plan);
  return plan;
}

export const markersModule: SceneryModule = (ctx) => { buildMarkers(ctx); };

export type { Zone };
