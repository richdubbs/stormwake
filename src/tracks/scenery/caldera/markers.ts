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
import type { BuildContext, SceneryModule } from '../kit/types';
import { xf } from '../kit/GeoBuilder';
import { MARKER_SPACING } from './flash';
import { PAL, site, siteScratch, column, turnOver } from './common';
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

const LANTERN_I = { post: 5.0, tall: 8.0, stud: 3.2, band: 3.0, arrow: 4.6, seam: 3.6 } as const;

function buildPost(ctx: BuildContext, p: PostSpec): void {
  const rock = ctx.kit.surface('rock', p.x, p.z, false);
  const col = p.side < 0 ? PAL.left : PAL.right;
  const top = p.ly - p.y;
  if (p.side < 0) {
    // magma-lit post: a basalt column, a glowing band and a lantern cap
    column(rock, p.x, p.y, p.z, p.tall ? 0.62 : 0.5, p.tall ? 0.46 : 0.38, top, 6, p.yaw);
    const em = ctx.kit.emissive(col, p.tall ? LANTERN_I.tall : LANTERN_I.post, p.x, p.z);
    const sz = p.tall ? 1.7 : 1.05;
    em.boxAt(p.lx, p.ly + sz * 0.5, p.lz, sz, sz * 0.85, sz, p.yaw);
    ctx.kit.emissive(col, LANTERN_I.band, p.x, p.z).cylAt(p.x, p.y + top * 0.5, p.z, 0.56, 0.56, 0.3, 6, 'both');
  } else {
    // glowing basalt cairn: three stacked rock discs with glowing seams and a glowing crown
    const discs = p.tall ? 5 : 3;
    const dh = top / discs;
    for (let i = 0; i < discs; i++) {
      const r = (p.tall ? 0.9 : 0.78) * (1 - i * 0.14);
      column(rock, p.x, p.y + i * dh, p.z, r, r * 0.82, dh * 0.82, 6, p.yaw + i * 0.5);
      ctx.kit.emissive(col, LANTERN_I.seam, p.x, p.z).cylAt(p.x, p.y + i * dh + dh * 0.82, p.z, r * 0.8, r * 0.8, dh * 0.18, 6, 'both');
    }
    const cr = p.tall ? 1.1 : 0.7;
    ctx.kit.emissive(col, p.tall ? LANTERN_I.tall : LANTERN_I.post, p.x, p.z).sphereAt(p.lx, p.ly + cr * 0.55, p.lz, cr, cr * 0.8, cr, 8, 5);
  }
}

function buildStud(ctx: BuildContext, st: StudSpec): void {
  const col = st.side < 0 ? PAL.left : PAL.right;
  ctx.kit.emissive(col, LANTERN_I.stud, st.x, st.z).boxAt(st.x, st.y, st.z, 0.7, 0.34, 0.5, st.yaw);
}

function buildArrow(ctx: BuildContext, a: ArrowSpec): void {
  const rock = ctx.kit.surface('rock', a.x, a.z, false);
  column(rock, a.x, a.y, a.z, 0.5, 0.38, a.h - 1.6, 6, a.yaw);
  // the board faces the oncoming boat: local +Z points back along the course at this yaw; right turns point +X, left turns -X
  const flip = a.turn > 0 ? -1 : 1;
  const em = ctx.kit.emissive(PAL.arrow, LANTERN_I.arrow, a.x, a.z);
  for (const prof of [CHEVRON, CHEVRON_B]) {
    const pts = prof.slice();
    if (flip < 0) for (let i = 0; i < pts.length; i += 2) pts[i] = -pts[i]!;
    // 0.2 m in front of the slab (local +Z toward the boat) so the two never fight for the same pixels
    em.prism(xf(a.x + Math.sin(a.yaw) * 0.2, a.y + a.h, a.z + Math.cos(a.yaw) * 0.2, 1, 1, 1, a.yaw), flip < 0 ? mirrorWinding(pts) : pts, 0.2);
  }
  // a dark-lit backing slab so the chevron reads against any glow behind it
  rock.boxAt(a.x, a.y + a.h, a.z, 4.4, 3.2, 0.3, a.yaw);
}

/** Mirroring flips the winding of a profile; the prism handles either, so this only keeps the vertex order tidy. */
function mirrorWinding(p: number[]): number[] {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i]!, p[i + 1]!);
  return out;
}

/** The light-pool sources of the markers: a point light at every other post pair and at every arrow board (steady, no pulse). */
function addMarkerLights(ctx: BuildContext, plan: MarkerPlan): void {
  for (let i = 0; i < plan.posts.length; i += 4) {
    for (let j = 0; j < 2 && i + j < plan.posts.length; j++) {
      const p = plan.posts[i + j]!;
      ctx.lights.add({
        x: p.lx, y: p.ly + 0.3, z: p.lz, color: p.side < 0 ? PAL.left : PAL.right,
        intensity: p.tall ? 520 : 360, distance: p.tall ? 54 : 40,
      });
    }
  }
  for (const a of plan.arrows) {
    if (a.lead === 0 && Math.round(a.s) % 2 === 1) continue;
    ctx.lights.add({ x: a.x, y: a.y + a.h, z: a.z, color: PAL.arrow, intensity: 380, distance: 44 });
  }
}

/** Build the lit marker rows for the whole lap. The plan is returned for the tests (`buildMarkers` is also the module). */
export function buildMarkers(ctx: BuildContext): MarkerPlan {
  const plan = planMarkers(ctx);
  for (const p of plan.posts) buildPost(ctx, p);
  for (const st of plan.studs) buildStud(ctx, st);
  for (const a of plan.arrows) buildArrow(ctx, a);
  addMarkerLights(ctx, plan);
  return plan;
}

export const markersModule: SceneryModule = (ctx) => { buildMarkers(ctx); };

export type { Zone };
