/**
 * SECRET G, THE MIRROR WORLD: the room (part 18 of the ride build, docs/tracks/synesthesia-ride-design.md section 3.1).
 *
 * The route (branch 7 of the layout, found by its secret id) leaves the Bell Tower's first bend on the right through a mirror,
 * runs through the nave UPSIDE DOWN, coils once round a mirrored carousel that drops it 20 m, and leaves through a second mirror
 * into the tomb corridor. Everything here is real geometry in the world: there is no screen flip, no overlay and no filter of
 * any kind, and no text.
 *
 *  1. THE MIRROR FRAME (twice: the first mirror on the main line, the second inside the route). Each mirror is a curtain of
 *     the layout (style 'mirror', drawn by dynamic/neon/curtains.ts); this file gives it a frame: a lintel 25 m or more over
 *     the water (the pane stays open to the channel below it), a lotus sigil with the secret's petals lit, and a CROWN of bars,
 *     the skyline of the nave standing in the mirror, which swell on the beat HALF A BEAT LATE (the tell of the room: the real
 *     monoliths beside the first mirror move on the beat, their reflection does not). The pane's own ghost skyline in the curtain
 *     art swells with the same MIRROR_LATE_BEATS. Where the lintel can stand on ground outside every channel it has posts.
 *  2. THE INVERTED NAVE. A ribbed hall (the kit's shell) with a tall crown and a wide strip between the water and the wall; in
 *     it hang the monoliths of the nave upside down: caps at the tip, the bodies growing down from the ceiling with the live
 *     spectrum delayed by half a beat (LateBandLine). A tip is 25.5 m or more over the water wherever it hangs over a channel.
 *     Mirror panels, one pair every 64 m (the registered mirrorPanels spacing), line the walls.
 *  3. THE CAROUSEL. The route coils once (found from the route's own curvature: findCarousel). The hall is roofed on its OUTER
 *     side only and has a low lip on the inner one, so the court in the middle is open: a hub of mirror facets rises from it
 *     under a big-top canopy. Where the coil passes over its own start (21 m apart) the upper leg carries a thin mirrored deck
 *     under its water (the course's other stacks have the same).
 *  4. THE EXIT. The second mirror stands 95 m before the end; a short vestibule follows it and lit rims run the rest of the way
 *     into the tomb corridor, where the route joins the main line.
 *
 * RULES KEPT (design 5.3): ceilings 24 m or more over the water (the kit's shells), the room at least as bright as the river (the
 * kit's shell paint floor; my own paint is graded like the course's walls), nothing solid in any channel below 24 m but the thin
 * deck under a stack, no strobe (every pattern keeps the registered spacing and contrast), no overlay. The only motion is the
 * beat swell and the slewed band levels of the bars: geometry, never brightness.
 */
import * as THREE from 'three/webgpu';
import { BEAT_S } from '../../../../core/beatClock';
import { clamp, lerp, smoothstep } from '../../../../core/math';
import { TRIP_BAND_COUNT } from '../../../../core/trip';
import { createTrackSample, type CurtainDef } from '../../../../core/types';
import { WORLD_SOFTEN, courseColor, worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { MIRROR_LATE_BEATS, lateSwellAt } from '../../dynamic/neon/curtains';
import type { BuildContext } from '../../kit/types';
import { slewLevels } from '../monoliths';
import {
  CLEAR_H, SYN, SYN_PATTERNS, courseMotion, depthHaze, neonNode, opaqueMaterial, type CourseMotion, type SynShared,
} from '../synKit';
import {
  ROOM_FLOOR_SHARE, ROOM_PROFILE, buildRails, buildRims, buildShell, roomLights, roomSection,
  type InteriorBuilder, type RoomInfo, type RoomProfile, type RoomSection, type ShellSpec,
} from './kit';

// ───────────────────────────── 1. numbers ─────────────────────────────

/** Crown of the hall's ceiling over the centre-line water, m, and of the roofed side of the carousel. */
export const HALL_CROWN_M = 40;
export const RING_CROWN_M = 46;
/** Clear width between the water edge and the wall: the strip the hanging monoliths use, m. */
export const WALL_GAP_M = 7;
/** Where the wall turns into the arch, as a share of the climb to the crown: the hall's, and the carousel's low inner lip. */
const HALL_SPRING = 0.62;
const LIP_SPRING = 0.2;
/** Arch closure (1 closes the ceiling): the roofed side of the carousel stops short of the middle, the inner lip hardly curls. */
const RING_ROOF_CLOSURE = 0.9;
const RING_LIP_CLOSURE = 0.18;
/** Metres over which the hall turns into the carousel's shape and back. */
const BLEND_M = 36;
/** A tip over a channel stays this far over the water (the rule says 24), m. */
export const TIP_CLEAR_M = CLEAR_H + 1.5;
/** A tip outside the channels stays this far over the water, m. */
const TIP_SIDE_M = 7;
/** Frames: lintel bottom over the water (the rule says 24), lintel size, post width. */
export const LINTEL_MIN_M = CLEAR_H + 1.2;
const LINTEL_H = 1.8;
const LINTEL_DEPTH = 2.2;
const POST_W = 1.8;
/** Bars (hanging monoliths and the crown) share one unit geometry of half width 1 m, scaled per instance. */
const BAR_CAP_H = 0.55;
const BAR_HANG_HALF = 1.9;
const BAR_CROWN_HALF = 0.5;
const BAR_AMPLITUDE = 0.78;
const BAR_BEAT_JUMP = 0.2;
const BAR_TILE_M = 4;
/** The panels: one pair every `mirrorPanels.periodM` metres, this wide and at most this tall, in strips along the wall. */
export const PANEL_W_M = 20;
const PANEL_H_MAX = 18;
const PANEL_STRIPS = 5;
const PANEL_ROWS = 3;
/** The carousel hub: facets, drum radius, the canopy's radius (shrunk until it is clear of the coil) and its height. */
const HUB_SIDES = 14;
const HUB_DRUM_R = 12;
const HUB_CANOPY_R = 36;
const HUB_TOP_OVER_RING_M = 42;
const HUB_FOOT_Y = -6;
/**
 * THE DECK UNDER THE UPPER LEG OF THE COIL IS BUILT ONLY WHEN `MIRROR_DECK.on` IS TRUE, AND IT IS OFF, for the reason ride/index.ts
 * gives for `STACK_DECKS` (the course's two other stacks): tests/synesthesia-scenery.test.ts excuses "another channel's own deck" only
 * at a point within +-1.05 m along one of the upper channel's cross-sections, which it samples every 2 m, and on the outside of a
 * bend those windows fan out past 2.1 m apart, so a few lattice points of a slab that is exactly where it should be have no window
 * and are flagged. Widen `Math.abs(along) > 1.05` in Channels.isOtherDeck to `> 2.2`, then set STACK_DECKS.on and MIRROR_DECK.on to
 * true together. (tests/ride-interior-mirror.test.ts builds it with the switch on and holds it to that wider window.)
 */
export const MIRROR_DECK = { on: false };
/** The deck under the upper leg where the coil passes over itself: depth under its water (top, bottom) and side overhang, m. */
const DECK_TOP_M = -1.3;
const DECK_BOTTOM_M = -3.4;
const DECK_SIDE_M = 1.8;

/** Every registered pattern the room repeats (tests/ride-interior-mirror.test.ts checks that each is safe). */
export const MIRROR_PATTERNS = [
  SYN_PATTERNS.mirrorPanels, SYN_PATTERNS.monolithFaces, SYN_PATTERNS.monolithCaps, SYN_PATTERNS.roomShell,
  SYN_PATTERNS.roomRibs, SYN_PATTERNS.roomRims, SYN_PATTERNS.crownPetals,
] as const;

/** The late reflection: the bars follow the spectrum and the beat this far behind it, s. */
export const MIRROR_DELAY_S = MIRROR_LATE_BEATS * BEAT_S;

// ───────────────────────────── 2. small vector helpers ─────────────────────────────

type Vec = [number, number, number];
const vadd = (a: Readonly<Vec>, b: Readonly<Vec>): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vsub = (a: Readonly<Vec>, b: Readonly<Vec>): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vmul = (a: Readonly<Vec>, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const vdot = (a: Readonly<Vec>, b: Readonly<Vec>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a: Readonly<Vec>, b: Readonly<Vec>): Vec => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
const vlen = (a: Readonly<Vec>): number => Math.hypot(a[0], a[1], a[2]);
const vnorm = (a: Readonly<Vec>): Vec => {
  const l = vlen(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const vlerp = (a: Readonly<Vec>, b: Readonly<Vec>, t: number): Vec => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// ───────────────────────────── 3. the plan (pure: no mesh and no GPU object) ─────────────────────────────

/** The coil of the route: the stretch where it turns round one centre, found from its own curvature. */
export interface Carousel {
  s0: number;
  s1: number;
  cx: number;
  cz: number;
  radius: number;
  /** Largest channel half width on the coil, m. */
  hw: number;
  /** +1: the centre is on the right of travel; -1: on the left. */
  inner: 1 | -1;
  turnDeg: number;
  yMin: number;
  yMax: number;
}

const wrapPi = (a: number): number => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/** The longest stretch of `branch` that turns one way tighter than R110 and turns at least 270 degrees in all; else null. */
export function findCarousel(ctx: Pick<BuildContext, 'spline'>, branch: number, length: number): Carousel | null {
  const step = 4;
  const n = Math.floor(length / step);
  if (n < 20) return null;
  const q = createTrackSample();
  const px: number[] = [];
  const pz: number[] = [];
  const py: number[] = [];
  const hw: number[] = [];
  const heading: number[] = [];
  for (let i = 0; i <= n; i++) {
    ctx.spline.sampleAt(branch, i * step, 0, q);
    px.push(q.cx); pz.push(q.cz); py.push(q.cy); hw.push(q.halfWidth);
    heading.push(Math.atan2(q.tz, q.tx));
  }
  const k: number[] = [];
  for (let i = 0; i < n; i++) k.push(wrapPi(heading[i + 1]! - heading[i]!) / step);
  const threshold = 1 / 110;
  let best: { a: number; b: number; turn: number } | null = null;
  let i = 0;
  while (i < n) {
    if (Math.abs(k[i]!) < threshold) { i++; continue; }
    const sign = Math.sign(k[i]!);
    const a = i;
    let b = i;
    let gap = 0;
    for (let j = i; j < n; j++) {
      if (Math.sign(k[j]!) === sign && Math.abs(k[j]!) >= threshold) { b = j; gap = 0; } else if (++gap > 2) break;
    }
    let turn = 0;
    for (let j = a; j <= b; j++) turn += k[j]! * step;
    if (!best || Math.abs(turn) > Math.abs(best.turn)) best = { a, b, turn };
    i = b + 1;
  }
  if (!best || Math.abs(best.turn) < (270 * Math.PI) / 180) return null;
  // centre and radius from the middle 60 % of the run (its ends blend into the legs that lead in and out)
  const span = best.b - best.a;
  const from = best.a + Math.floor(span * 0.2);
  const to = best.b - Math.floor(span * 0.2);
  let cx = 0;
  let cz = 0;
  let radius = 0;
  let count = 0;
  for (let j = from; j <= to; j++) {
    const kj = k[j]!;
    if (Math.abs(kj) < 1e-6) continue;
    const tx = Math.cos(heading[j]!);
    const tz = Math.sin(heading[j]!);
    cx += px[j]! + -tz / kj;
    cz += pz[j]! + tx / kj;
    radius += 1 / Math.abs(kj);
    count++;
  }
  if (count === 0) return null;
  cx /= count; cz /= count; radius /= count;
  ctx.spline.sampleAt(branch, Math.floor((from + to) / 2) * step, 0, q);
  const inner: 1 | -1 = (cx - q.cx) * q.rx + (cz - q.cz) * q.rz >= 0 ? 1 : -1;
  let yMin = Infinity;
  let yMax = -Infinity;
  let width = 0;
  for (let j = best.a; j <= best.b + 1; j++) {
    yMin = Math.min(yMin, py[j]!); yMax = Math.max(yMax, py[j]!); width = Math.max(width, hw[j]!);
  }
  return {
    s0: best.a * step, s1: (best.b + 1) * step, cx, cz, radius, hw: width, inner,
    turnDeg: (Math.abs(best.turn) * 180) / Math.PI, yMin, yMax,
  };
}

/** One mirror: the layout's curtain and what stands around it. */
export interface FramePlan {
  id: 'first' | 'second';
  branch: number;
  /** The pane's distance on its own branch and its lateral edges (u0 < u1), m. */
  s: number;
  u0: number;
  u1: number;
  paneH: number;
  /** Lintel bottom over the water at the pane, m (at least LINTEL_MIN_M). */
  lintelY: number;
  hue: number;
  /** Lit petals of the sigil: the secret's petal number plus one. */
  petals: number;
  /** Which posts may stand (outside every channel): [left, right]. */
  posts: [boolean, boolean];
}

/** An instanced bar: a hanging monolith or a bar of a crown. `dir` -1 hangs from `y`, +1 stands on it. */
export interface BarPlan {
  x: number;
  y: number;
  z: number;
  yaw: number;
  band: number;
  minLen: number;
  rangeLen: number;
  dir: 1 | -1;
  half: number;
  kind: 'hall' | 'ring' | 'crown';
}

/** A mirror panel on a wall: its strips are built from the track, `s` is the centre. */
export interface PanelPlan {
  s: number;
  side: -1 | 1;
  hue: number;
}

/** A stretch of the route that is the upper leg of a stack: a deck goes under its water. */
export interface DeckPlan {
  s0: number;
  s1: number;
}

export interface HubPlan {
  cx: number;
  cz: number;
  yFoot: number;
  yTop: number;
  drumR: number;
  canopyR: number;
}

export interface MirrorPlan {
  room: RoomInfo;
  ring: Carousel | null;
  frames: FramePlan[];
  /** The shell runs from `shellS0` to `shellS1`; lit rims alone from `tailS0` to the end. */
  shellS0: number;
  shellS1: number;
  tailS0: number;
  pendants: BarPlan[];
  crowns: BarPlan[];
  panels: PanelPlan[];
  decks: DeckPlan[];
  hub: HubPlan | null;
}

/** 1 inside the carousel, 0 in the halls, smooth between. */
export function ringWeight(ring: Carousel | null, s: number): number {
  if (!ring) return 0;
  return smoothstep(ring.s0 - 8, ring.s0 + BLEND_M - 8, s) * (1 - smoothstep(ring.s1 - BLEND_M + 8, ring.s1 + 8, s));
}

/** The profile of one side of the hall at distance s: 'roofed' is the closed hall and the carousel's outer side. */
export function sideProfile(ring: Carousel | null, roofed: boolean, s: number): Partial<RoomProfile> {
  const w = ringWeight(ring, s);
  if (roofed) {
    return {
      crownH: lerp(HALL_CROWN_M, RING_CROWN_M, w), spring: HALL_SPRING, wallGap: WALL_GAP_M,
      closure: lerp(1, RING_ROOF_CLOSURE, w),
    };
  }
  return {
    crownH: lerp(HALL_CROWN_M, 27, w), spring: lerp(HALL_SPRING, LIP_SPRING, w), wallGap: WALL_GAP_M,
    closure: lerp(1, RING_LIP_CLOSURE, w),
  };
}

/** Which side (-1 left, +1 right) of the carousel is roofed: the outer one. */
export const outerSide = (ring: Carousel | null): -1 | 1 => (ring ? (ring.inner > 0 ? -1 : 1) : 1);

/** Is `side` of the hall roofed at distance s (always in the halls, only the outer side inside the coil)? */
function roofedAt(ring: Carousel | null, side: -1 | 1, s: number): boolean {
  return !ring || ringWeight(ring, s) < 0.5 || side === outerSide(ring);
}

/** The two shells of the room (left half, right half), exactly as the builder asks the kit for them. */
export function mirrorShellSpecs(plan: MirrorPlan): { left: ShellSpec; right: ShellSpec } {
  const { ring } = plan;
  const common = { s0: plan.shellS0, s1: plan.shellS1, hue: 0.5, pattern: 'quasicrystal', accent: 'lattice' } as const;
  return {
    left: { ...common, name: 'left', sides: 'left', profile: (s) => sideProfile(ring, roofedAt(ring, -1, s), s) },
    right: { ...common, name: 'right', sides: 'right', profile: (s) => sideProfile(ring, roofedAt(ring, 1, s), s) },
  };
}

const archSegsOf = (ctx: Pick<BuildContext, 'q'>): number => Math.max(8, Math.round(16 * ctx.q.detail));

/** Height over the centre-line water of the arch at lateral `u` on side `side`; null where the arch does not reach (open top). */
function archHeightAt(section: RoomSection, side: -1 | 1, u: number): number | null {
  const poly = side < 0 ? section.left.slice(4) : section.right.slice(0, section.right.length - 4).reverse();
  const a = Math.abs(u);
  for (let i = 0; i + 1 < poly.length; i++) {
    const p = Math.abs(poly[i]!.u);
    const r = Math.abs(poly[i + 1]!.u);
    if (a <= p + 1e-9 && a >= r - 1e-9) {
      const f = p - r < 1e-9 ? 0 : (p - a) / (p - r);
      return lerp(poly[i]!.h, poly[i + 1]!.h, f);
    }
  }
  return null;
}

/** The mirrors of the layout that belong to this room: the first (on the main line at the doorway) and the second (on the route). */
function mirrorCurtains(ctx: BuildContext, room: RoomInfo): { first: CurtainDef | null; second: CurtainDef | null } {
  const mirrors = (ctx.layout.curtains ?? []).filter((c) => c.style === 'mirror');
  const first = mirrors.find((c) => c.branch === room.parent && c.s >= room.door[0] - 40 && c.s <= room.door[1] + 40) ?? null;
  const second = mirrors.find((c) => c.branch === room.branch) ?? null;
  return { first, second };
}

/** The route distance at which the route passes through the pane of the first mirror. */
function routeSAtPane(ctx: BuildContext, room: RoomInfo, pane: CurtainDef): number {
  const w = ctx.frame(pane.branch, pane.s, pane.u, 0);
  const q = createTrackSample();
  let best = 0;
  let bestD = Infinity;
  for (let s = 0; s <= Math.min(room.length, 160); s += 2) {
    ctx.spline.sampleAt(room.branch, s, 0, q);
    const d = (q.cx - w.x) ** 2 + (q.cz - w.z) ** 2;
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

function planFrame(ctx: BuildContext, shared: SynShared, room: RoomInfo, def: CurtainDef, id: 'first' | 'second'): FramePlan {
  const u0 = def.u - def.width / 2;
  const u1 = def.u + def.width / 2;
  const lintelY = Math.max(def.height + 0.6, LINTEL_MIN_M);
  const post = (u: number): boolean => {
    const f = ctx.frame(def.branch, def.s, u, 0);
    return !shared.clear.columnBlocked(f.x, f.z, f.y - 4, f.y + lintelY + LINTEL_H, POST_W + 1.2);
  };
  return {
    id, branch: def.branch, s: def.s, u0, u1, paneH: def.height, lintelY, hue: id === 'first' ? 0.5 : 0.12,
    petals: room.letter.charCodeAt(0) - 'A'.charCodeAt(0) + 1, posts: [post(u0 - 1.4), post(u1 + 1.4)],
  };
}

/** The stretches of `branch` that pass over another stretch of themselves 12-30 m below (a stack): where a deck belongs. */
export function findOverpasses(ctx: Pick<BuildContext, 'spline'>, branch: number, length: number): DeckPlan[] {
  const step = 6;
  const q = createTrackSample();
  const cuts: Array<{ s: number; x: number; z: number; y: number; hw: number }> = [];
  for (let s = 0; s <= length; s += step) {
    ctx.spline.sampleAt(branch, s, 0, q);
    cuts.push({ s, x: q.cx, z: q.cz, y: q.cy, hw: q.halfWidth });
  }
  const over: number[] = [];
  for (const a of cuts) {
    for (const b of cuts) {
      if (Math.abs(a.s - b.s) < 160) continue;
      const gap = a.y - b.y;
      if (gap < 12 || gap > 30) continue;
      if (Math.hypot(a.x - b.x, a.z - b.z) < a.hw + b.hw + 3) { over.push(a.s); break; }
    }
  }
  const out: DeckPlan[] = [];
  for (const s of over) {
    const last = out[out.length - 1];
    if (last && s - last.s1 <= 14) last.s1 = s;
    else out.push({ s0: s, s1: s });
  }
  return out.map((d) => ({ s0: Math.max(0, d.s0 - 10), s1: Math.min(length, d.s1 + 10) }));
}

function planHub(shared: SynShared, ring: Carousel): HubPlan | null {
  // the canopy must stay clear of the coil: shrink it until nothing under its rim is in a channel
  const yTop = ring.yMax + HUB_TOP_OVER_RING_M;
  let canopyR = Math.min(HUB_CANOPY_R, ring.radius - ring.hw - 6);
  const clearAt = (r: number): boolean => {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      if (shared.clear.columnBlocked(ring.cx + Math.cos(a) * r, ring.cz + Math.sin(a) * r, HUB_FOOT_Y, yTop + 20, 2.5)) return false;
    }
    return true;
  };
  while (canopyR >= HUB_DRUM_R + 6 && !clearAt(canopyR)) canopyR -= 2;
  if (canopyR < HUB_DRUM_R + 6 || !clearAt(HUB_DRUM_R)) return null;
  return { cx: ring.cx, cz: ring.cz, yFoot: HUB_FOOT_Y, yTop, drumR: HUB_DRUM_R, canopyR };
}

/** The plan of the whole room. Pure and deterministic; the tests read it. */
export function planMirrorRoom(ctx: BuildContext, shared: SynShared, room: RoomInfo): MirrorPlan {
  const ring = findCarousel(ctx, room.branch, room.length);
  const { first, second } = mirrorCurtains(ctx, room);
  const frames: FramePlan[] = [];
  if (first) frames.push(planFrame(ctx, shared, room, first, 'first'));
  if (second) frames.push(planFrame(ctx, shared, room, second, 'second'));
  const plan: MirrorPlan = {
    room, ring, frames,
    shellS0: first ? routeSAtPane(ctx, room, first) + 4 : 40,
    shellS1: second ? Math.min(room.length, second.s + 26) : room.length,
    tailS0: second ? Math.min(room.length, second.s + 10) : room.length,
    pendants: [], crowns: [], panels: [],
    decks: findOverpasses(ctx, room.branch, room.length), hub: ring ? planHub(shared, ring) : null,
  };
  planPendants(ctx, shared, plan);
  planCrowns(ctx, shared, plan);
  planPanels(plan);
  return plan;
}

// ----- the hanging monoliths -----

function planPendants(ctx: BuildContext, shared: SynShared, plan: MirrorPlan): void {
  const { room, ring } = plan;
  const outer = outerSide(ring);
  const spacing = 14 / Math.max(0.3, ctx.q.density);
  const segs = archSegsOf(ctx);
  const q = createTrackSample();
  let n = 0;
  for (let s = plan.shellS0 + 8; s < plan.shellS1 - 6; s += spacing, n++) {
    ctx.spline.sampleAt(room.branch, s, 0, q);
    const w = ringWeight(ring, s);
    const hw = q.halfWidth;
    const section = {
      left: roomSection(hw, q.bankTan, { ...ROOM_PROFILE, ...sideProfile(ring, roofedAt(ring, -1, s), s) }, segs),
      right: roomSection(hw, q.bankTan, { ...ROOM_PROFILE, ...sideProfile(ring, roofedAt(ring, 1, s), s) }, segs),
    };
    // the wall strips of every roofed side, and a lane over the channel on every other station, so the rows stagger
    const lanes: number[] = [];
    const sides: Array<-1 | 1> = !ring || w < 0.5 ? [-1, 1] : [outer];
    for (const side of sides) lanes.push(side * (hw + WALL_GAP_M / 2));
    if (n % 2 === 0) lanes.push(!ring || w < 0.5 ? 0 : outer * hw * 0.55);
    for (const u of lanes) {
      const side: -1 | 1 = u === 0 ? 1 : u < 0 ? -1 : 1;
      let top = archHeightAt(side < 0 ? section.left : section.right, side, u);
      // the centre lane hangs under the crown of whichever half reaches it
      if (top === null && u === 0) top = archHeightAt(section.left, -1, 0);
      if (top === null) continue;
      const wx = q.cx + q.rx * u;
      const wz = q.cz + q.rz * u;
      const waterAtU = q.cy + u * q.bankTan;
      const anchor = q.cy + top + 0.6;
      const floor = waterAtU + (Math.abs(u) <= hw + 1.5 ? TIP_CLEAR_M : TIP_SIDE_M);
      const maxLen = anchor - floor - BAR_CAP_H - 0.2;
      if (maxLen < 4) continue;
      if (shared.clear.columnBlocked(wx, wz, floor, anchor, BAR_HANG_HALF + 0.3)) continue;
      const minLen = Math.min(3, maxLen * 0.4);
      plan.pendants.push({
        x: wx, y: anchor, z: wz, yaw: Math.atan2(-q.tx, -q.tz), band: (n * 3 + (u < 0 ? 0 : u > 0 ? 1 : 2) * 11) % TRIP_BAND_COUNT,
        minLen, rangeLen: maxLen - minLen, dir: -1, half: BAR_HANG_HALF, kind: w > 0.5 ? 'ring' : 'hall',
      });
    }
  }
}

// ----- the crown of each frame: the nave's skyline standing in the mirror -----

/** Half width of the sigil's medallion, m: no bar stands in it. */
const MEDALLION_HALF = 3.4;

function planCrowns(ctx: BuildContext, shared: SynShared, plan: MirrorPlan): void {
  for (const f of plan.frames) {
    const left = ctx.frame(f.branch, f.s, f.u0 - 0.9, 0);
    const right = ctx.frame(f.branch, f.s, f.u1 + 0.9, 0);
    const span = Math.hypot(right.x - left.x, right.z - left.z);
    const count = Math.max(5, Math.floor(span / 1.6));
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      if (Math.abs((t - 0.5) * span) < MEDALLION_HALF + 0.8) continue;
      const x = lerp(left.x, right.x, t);
      const z = lerp(left.z, right.z, t);
      const y = lerp(left.y, right.y, t) + f.lintelY + LINTEL_H;
      if (shared.clear.columnBlocked(x, z, y, y + 9, 0.2)) continue;
      plan.crowns.push({
        x, y, z, yaw: Math.atan2(-left.tx, -left.tz), band: (i * 2) % TRIP_BAND_COUNT, minLen: 1.2, rangeLen: 6.5,
        dir: 1, half: BAR_CROWN_HALF, kind: 'crown',
      });
    }
  }
}

// ----- the mirror panels on the walls -----

function planPanels(plan: MirrorPlan): void {
  const { ring } = plan;
  const period = SYN_PATTERNS.mirrorPanels.periodM;
  let k = 0;
  for (let s = plan.shellS0 + period / 2 + 14; s < plan.shellS1 - PANEL_W_M; s += period, k++) {
    // two walls in the halls, only the tall outer one inside the coil (the inner lip is a parapet)
    const both = !ring || ringWeight(ring, s) < 0.15;
    const sides: Array<-1 | 1> = both ? [-1, 1] : ringWeight(ring, s) > 0.85 ? [outerSide(ring)] : [];
    for (const side of sides) plan.panels.push({ s, side, hue: 0.42 + 0.07 * (k % 5) });
  }
}

// ───────────────────────────── 4. the late line: the bars follow the spectrum half a beat behind ─────────────────────────────

/**
 * A delay line over the live band levels: read() gives the values `delayS` seconds old. It keeps one snapshot every 1/60 s in a
 * ring (the highest level seen since the last one, so a short peak between two snapshots is not lost) and allocates nothing
 * after construction. The bars of the room (the hanging monoliths and the crowns of the two mirror
 * frames) are driven by it, so they swell half a beat after the monoliths of the nave outside.
 */
export class LateBandLine {
  static readonly RATE_HZ = 60;
  readonly delaySteps: number;
  private readonly slots: number;
  private readonly width: number;
  private readonly data: Float32Array;
  private readonly pending: Float32Array;
  private readonly latest: Float32Array;
  private head = 0;
  private written = 0;
  private acc = 0;

  constructor(readonly delayS: number = MIRROR_DELAY_S, width: number = TRIP_BAND_COUNT) {
    this.delaySteps = Math.max(1, Math.round(delayS * LateBandLine.RATE_HZ));
    this.slots = this.delaySteps + 2;
    this.width = width;
    this.data = new Float32Array(this.slots * width);
    this.pending = new Float32Array(width);
    this.latest = new Float32Array(width);
  }

  /** Advance by `dt` seconds with the live levels `current` (any length up to the width). */
  push(dt: number, current: ArrayLike<number>): void {
    const step = 1 / LateBandLine.RATE_HZ;
    for (let i = 0; i < this.width; i++) {
      const v = i < current.length && Number.isFinite(current[i]!) ? current[i]! : 0;
      this.latest[i] = v;
      if (v > this.pending[i]!) this.pending[i] = v;
    }
    this.acc += clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
    while (this.acc >= step) {
      this.acc -= step;
      const base = this.head * this.width;
      for (let i = 0; i < this.width; i++) {
        this.data[base + i] = this.pending[i]!;
        this.pending[i] = this.latest[i]!;
      }
      this.head = (this.head + 1) % this.slots;
      this.written++;
    }
  }

  /** The levels `delayS` ago into `out`; zeros until that much has been recorded. */
  read(out: number[]): void {
    const ready = this.written > this.delaySteps;
    const at = (this.head - 1 - this.delaySteps + this.slots * 2) % this.slots;
    for (let i = 0; i < out.length; i++) out[i] = ready && i < this.width ? this.data[at * this.width + i]! : 0;
  }
}

// ───────────────────────────── 5. geometry batch ─────────────────────────────

/** Per-vertex attribute of the frame mesh: kind (0 stone, 1 neon, 2 glass, 3 dim neon), two paint coordinates (m), hue (turns). */
type Attr = readonly [kind: number, u: number, v: number, hue: number];

const KIND_STONE = 0;
const KIND_NEON = 1;
const KIND_GLASS = 2;
const KIND_DIM = 3;

export class FrameBatch {
  private readonly pos: number[] = [];
  private readonly att: number[] = [];
  triangles = 0;

  private tri(p: readonly [Vec, Vec, Vec], a: readonly [Attr, Attr, Attr]): void {
    for (let k = 0; k < 3; k++) {
      this.pos.push(p[k]![0], p[k]![1], p[k]![2]);
      this.att.push(a[k]![0], a[k]![1], a[k]![2], a[k]![3]);
    }
    this.triangles++;
  }

  /** A triangle wound to face away from `inside` (and, when `both`, its back as well). */
  triangle(p0: Vec, p1: Vec, p2: Vec, a: readonly [Attr, Attr, Attr], inside: Vec, both = false): void {
    const n = vcross(vsub(p1, p0), vsub(p2, p0));
    const mid: Vec = [(p0[0] + p1[0] + p2[0]) / 3, (p0[1] + p1[1] + p2[1]) / 3, (p0[2] + p1[2] + p2[2]) / 3];
    const out = vdot(n, vsub(mid, inside)) >= 0;
    if (out || both) this.tri([p0, p1, p2], a);
    if (!out || both) this.tri([p0, p2, p1], [a[0], a[2], a[1]]);
  }

  /** A quad wound to face away from `inside` (and, when `both`, its back as well). */
  quad(p0: Vec, p1: Vec, p2: Vec, p3: Vec, a: readonly [Attr, Attr, Attr, Attr], inside: Vec, both = false): void {
    this.triangle(p0, p1, p2, [a[0], a[1], a[2]], inside, both);
    this.triangle(p0, p2, p3, [a[0], a[2], a[3]], inside, both);
  }

  /** A box with unit axes ex, ey, ez and half sizes; one paint kind and hue. */
  box(c: Vec, ex: Vec, ey: Vec, ez: Vec, hx: number, hy: number, hz: number, kind: number, hue: number): void {
    const axes = [ex, ey, ez];
    const half = [hx, hy, hz];
    for (let i = 0; i < 3; i++) {
      for (const sg of [-1, 1]) {
        const j = (i + 1) % 3;
        const k = (i + 2) % 3;
        const at = (a: number, b: number): Vec => {
          const s = [0, 0, 0];
          s[i] = sg; s[j] = a; s[k] = b;
          return vadd(c, vadd(vadd(vmul(axes[0]!, s[0]! * half[0]!), vmul(axes[1]!, s[1]! * half[1]!)), vmul(axes[2]!, s[2]! * half[2]!)));
        };
        const attr = (a: number, b: number): Attr => [kind, a * half[j]! * 2, b * half[k]! * 2, hue];
        this.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), [attr(0, 0), attr(1, 0), attr(1, 1), attr(0, 1)], c);
      }
    }
  }

  build(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aFrame', new THREE.Float32BufferAttribute(this.att, 4));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

export function buildFrameGeometry(
  ctx: BuildContext, shared: SynShared, plan: MirrorPlan,
): { geometry: THREE.BufferGeometry | null; triangles: number } {
  const b = new FrameBatch();
  for (const f of plan.frames) addFrame(ctx, b, f);
  const segs = archSegsOf(ctx);
  for (const p of plan.panels) addPanel(ctx, shared, b, plan, p, segs);
  if (MIRROR_DECK.on) for (const d of plan.decks) addDeck(ctx, b, plan, d);
  if (plan.hub) addHub(b, plan.hub);
  return { geometry: b.build(), triangles: b.triangles };
}

/** The deck slabs alone (whatever the switch says), for the tests and for a layout that turns the switch on. */
export function buildDeckGeometry(ctx: BuildContext, plan: MirrorPlan): { geometry: THREE.BufferGeometry | null; triangles: number } {
  const b = new FrameBatch();
  for (const d of plan.decks) addDeck(ctx, b, plan, d);
  return { geometry: b.build(), triangles: b.triangles };
}

// ----- one mirror frame -----

function addFrame(ctx: BuildContext, b: FrameBatch, f: FramePlan): void {
  const left = ctx.frame(f.branch, f.s, f.u0 - 0.9, f.lintelY + LINTEL_H / 2);
  const right = ctx.frame(f.branch, f.s, f.u1 + 0.9, f.lintelY + LINTEL_H / 2);
  const span = vsub([right.x, right.y, right.z], [left.x, left.y, left.z]);
  const len = vlen(span);
  const centre: Vec = vadd([left.x, left.y, left.z], vmul(span, 0.5));
  const ez = vnorm([left.tx, 0, left.tz]);
  const ex = vnorm(span);
  const ey = vnorm(vcross(ex, ez));
  // the lintel and the light strip under it, the medallion that carries the sigil
  b.box(centre, ex, ey, ez, len / 2, LINTEL_H / 2, LINTEL_DEPTH / 2, KIND_STONE, f.hue);
  b.box(vadd(centre, vmul(ey, -LINTEL_H / 2 - 0.1)), ex, ey, ez, len / 2 - 0.3, 0.1, LINTEL_DEPTH / 2 + 0.05, KIND_NEON, f.hue + 0.12);
  const medH = 3.8;
  const medC = vadd(centre, vmul(ey, LINTEL_H / 2 + medH / 2));
  const medD = LINTEL_DEPTH / 2 - 0.2;
  b.box(medC, ex, ey, ez, MEDALLION_HALF, medH / 2, medD, KIND_STONE, f.hue + 0.2);
  // the sigil: a fan of ten petals on the face the oncoming boat sees (-ez); the secret's petals are lit
  const face = vsub(medC, vmul(ez, medD + 0.04));
  const root = vadd(face, vmul(ey, -medH / 2 + 0.5));
  for (let k = 0; k < 10; k++) {
    const a = Math.PI * (0.94 - (k / 9) * 0.88);
    const dir = vadd(vmul(ex, Math.cos(a)), vmul(ey, Math.sin(a)));
    const across = vcross(dir, ez);
    const kind = k < f.petals ? KIND_NEON : KIND_DIM;
    const hue = f.hue + 0.07 * k;
    const at: Attr[] = [[kind, 0, 0, hue], [kind, 1, 0, hue], [kind, 1, 1, hue], [kind, 0, 1, hue]];
    const mid = vadd(root, vmul(dir, 1.5));
    b.quad(
      vadd(root, vmul(dir, 0.5)), vadd(mid, vmul(across, 0.55)), vadd(root, vmul(dir, 2.7)), vadd(mid, vmul(across, -0.55)),
      [at[0]!, at[1]!, at[2]!, at[3]!], vadd(face, ez),
    );
  }
  // posts where the ground outside every channel allows them
  const posts: Array<[boolean, number]> = [[f.posts[0], f.u0 - 1.4], [f.posts[1], f.u1 + 1.4]];
  for (const [ok, u] of posts) {
    if (!ok) continue;
    const base = ctx.frame(f.branch, f.s, u, -4);
    const height = f.lintelY + LINTEL_H + 4;
    const c: Vec = [base.x, base.y + height / 2, base.z];
    b.box(c, ex, [0, 1, 0], ez, POST_W / 2, height / 2, POST_W / 2, KIND_STONE, f.hue);
    b.box(c, ex, [0, 1, 0], ez, POST_W / 2 + 0.08, height / 2 - 0.5, 0.12, KIND_NEON, f.hue + 0.12);
  }
}

// ----- one panel: a mirror on a wall -----

function addPanel(ctx: BuildContext, shared: SynShared, b: FrameBatch, plan: MirrorPlan, p: PanelPlan, segs: number): void {
  const { room, ring } = plan;
  const q = createTrackSample();
  const stripS = PANEL_W_M / PANEL_STRIPS;
  interface Corner { pos: Vec; across: number; up: number; blocked: boolean }
  const corner = (j: number, row: number): Corner => {
    const s = p.s - PANEL_W_M / 2 + j * stripS;
    ctx.spline.sampleAt(room.branch, s, 0, q);
    const hw = q.halfWidth;
    const section = roomSection(hw, q.bankTan, { ...ROOM_PROFILE, ...sideProfile(ring, roofedAt(ring, p.side, s), s) }, segs);
    // the wall's top is the spring (vertex 4 counted from the foot): the panel stands on the wall below it
    const spring = (p.side < 0 ? section.left : section.right.slice().reverse())[4]!;
    const low = p.side * hw * q.bankTan + 3.5;
    const high = Math.max(low + 4, Math.min(low + PANEL_H_MAX, spring.h - 3));
    const h = lerp(low, high, row / PANEL_ROWS);
    const u = p.side * (Math.abs(spring.u) - 0.35);
    const pos: Vec = [q.cx + q.rx * u, q.cy + h, q.cz + q.rz * u];
    // a wall beside another channel (the main line runs 25 m from the coil's last quarter) or under the upper leg of the stack
    // keeps no panel there: the same rule as the shell's own quads
    return { pos, across: j * stripS, up: h - low, blocked: shared.clear.blockedByOthers(pos[0], pos[1], pos[2], 3.2, room.branch, s) };
  };
  const grid: Corner[][] = [];
  for (let j = 0; j <= PANEL_STRIPS; j++) {
    const col: Corner[] = [];
    for (let r = 0; r <= PANEL_ROWS; r++) col.push(corner(j, r));
    grid.push(col);
  }
  // a panel faces the channel: away from a point far out on the wall's own side
  const mid = ctx.frame(room.branch, p.s, 0, 0);
  const behind: Vec = [mid.x + mid.rx * p.side * 80, grid[0]![1]!.pos[1], mid.z + mid.rz * p.side * 80];
  const glass = (c: Corner): Attr => [KIND_GLASS, c.across, c.up, p.hue];
  for (let j = 0; j < PANEL_STRIPS; j++) {
    for (let r = 0; r < PANEL_ROWS; r++) {
      const a = grid[j]![r]!;
      const c = grid[j + 1]![r]!;
      const d = grid[j + 1]![r + 1]!;
      const e = grid[j]![r + 1]!;
      if (a.blocked || c.blocked || d.blocked || e.blocked) continue;
      b.quad(a.pos, c.pos, d.pos, e.pos, [glass(a), glass(c), glass(d), glass(e)], behind);
    }
  }
  // the light frame of the panel: a thin neon line up both ends
  const line: Attr = [KIND_NEON, 0, 0, p.hue + 0.15];
  const along = vmul(vnorm([mid.tx, 0, mid.tz]), 0.4);
  for (const [col, dir] of [[grid[0]!, 1], [grid[PANEL_STRIPS]!, -1]] as const) {
    if (col.some((c) => c.blocked)) continue;
    const lo = col[0]!.pos;
    const hi = col[PANEL_ROWS]!.pos;
    b.quad(lo, vadd(lo, vmul(along, dir)), vadd(hi, vmul(along, dir)), hi, [line, line, line, line], behind);
  }
}

// ----- the deck under the upper leg of a stack -----

function addDeck(ctx: BuildContext, b: FrameBatch, plan: MirrorPlan, d: DeckPlan): void {
  const { room } = plan;
  const step = 5;
  const n = Math.max(1, Math.ceil((d.s1 - d.s0) / step));
  const q = createTrackSample();
  interface Row { l: Vec; m: Vec; r: Vec; li: Vec; ri: Vec; lt: Vec; rt: Vec; wd: number }
  const rows: Row[] = [];
  for (let i = 0; i <= n; i++) {
    ctx.spline.sampleAt(room.branch, d.s0 + ((d.s1 - d.s0) * i) / n, 0, q);
    const wd = q.halfWidth + DECK_SIDE_M;
    const at = (u: number, h: number): Vec => [q.cx + q.rx * u, q.cy + u * q.bankTan + h, q.cz + q.rz * u];
    const l = at(-wd, DECK_BOTTOM_M);
    const m = at(0, DECK_BOTTOM_M);
    const r = at(wd, DECK_BOTTOM_M);
    const k = 1 - 0.7 / wd;
    rows.push({ l, m, r, li: vlerp(m, l, k), ri: vlerp(m, r, k), lt: at(-wd, DECK_TOP_M), rt: at(wd, DECK_TOP_M), wd });
  }
  const glass = (u: number, v: number): Attr => [KIND_GLASS, u, v, 0.55];
  const edge: Attr = [KIND_NEON, 0, 0, 0.62];
  for (let i = 0; i < n; i++) {
    const a = rows[i]!;
    const c = rows[i + 1]!;
    const above: Vec = [a.m[0], a.m[1] + 8, a.m[2]];
    const centre: Vec = [a.m[0], a.m[1] + (DECK_TOP_M - DECK_BOTTOM_M) / 2, a.m[2]];
    // the soffit: two strips of mirror, a neon line along each edge, and the slab's two sides
    b.quad(a.li, a.m, c.m, c.li, [glass(0, 0), glass(a.wd, 0), glass(a.wd, step), glass(0, step)], above);
    b.quad(a.m, a.ri, c.ri, c.m, [glass(a.wd, 0), glass(0, 0), glass(0, step), glass(a.wd, step)], above);
    b.quad(a.l, a.li, c.li, c.l, [edge, edge, edge, edge], above);
    b.quad(a.ri, a.r, c.r, c.ri, [edge, edge, edge, edge], above);
    b.quad(a.lt, a.l, c.l, c.lt, [edge, edge, edge, edge], centre);
    b.quad(a.rt, a.r, c.r, c.rt, [edge, edge, edge, edge], centre);
  }
}

// ----- the hub of the carousel -----

function addHub(b: FrameBatch, hub: HubPlan): void {
  const hueBase = 0.58;
  const ring = (r: number, y: number, a: number): Vec => [hub.cx + Math.cos(a) * r, y, hub.cz + Math.sin(a) * r];
  const axis = (y: number): Vec => [hub.cx, y, hub.cz];
  const height = hub.yTop - hub.yFoot;
  const seam: Attr = [KIND_NEON, 0, 0, hueBase + 0.12];
  // the drum: tall mirror facets, a neon seam between each pair and two neon bands round it
  for (let i = 0; i < HUB_SIDES; i++) {
    const a0 = (i / HUB_SIDES) * Math.PI * 2;
    const a1 = ((i + 1) / HUB_SIDES) * Math.PI * 2;
    const w = hub.drumR * 2 * Math.sin(Math.PI / HUB_SIDES);
    const hue = hueBase + 0.05 * (i % 6);
    const at = (u: number, v: number): Attr => [KIND_GLASS, u, v, hue];
    b.quad(
      ring(hub.drumR, hub.yFoot, a0), ring(hub.drumR, hub.yFoot, a1), ring(hub.drumR, hub.yTop, a1), ring(hub.drumR, hub.yTop, a0),
      [at(0, 0), at(w, 0), at(w, height), at(0, height)], axis(hub.yFoot + height / 2),
    );
    const r = hub.drumR + 0.12;
    b.quad(ring(r, hub.yFoot, a0 - 0.012), ring(r, hub.yFoot, a0 + 0.012), ring(r, hub.yTop, a0 + 0.012), ring(r, hub.yTop, a0 - 0.012), [seam, seam, seam, seam], axis(hub.yFoot + height / 2));
    for (const f of [0.38, 0.7]) {
      const y = hub.yFoot + height * f;
      b.quad(ring(r, y - 0.5, a0), ring(r, y - 0.5, a1), ring(r, y + 0.5, a1), ring(r, y + 0.5, a0), [seam, seam, seam, seam], axis(y));
    }
  }
  // the canopy: a big top, glass and stone gores alternating, a neon scallop round its rim, a finial on the apex
  const rimY = hub.yTop - 8;
  const apexY = hub.yTop + 14;
  const apex = axis(apexY);
  const slant = Math.hypot(hub.canopyR, apexY - rimY);
  for (let i = 0; i < HUB_SIDES; i++) {
    const a0 = (i / HUB_SIDES) * Math.PI * 2;
    const a1 = ((i + 1) / HUB_SIDES) * Math.PI * 2;
    const hue = hueBase + 0.04 * (i % 7);
    const kind = i % 2 === 0 ? KIND_GLASS : KIND_STONE;
    const w = hub.canopyR * 2 * Math.sin(Math.PI / HUB_SIDES);
    const p0 = ring(hub.canopyR, rimY, a0);
    const p1 = ring(hub.canopyR, rimY, a1);
    b.triangle(p0, p1, apex, [[kind, 0, 0, hue], [kind, w, 0, hue], [kind, w / 2, slant, hue]], axis(rimY - 20), true);
    const rim: Attr = [KIND_NEON, 0, 0, hue + 0.2];
    b.quad(ring(hub.canopyR, rimY - 1.4, a0), ring(hub.canopyR, rimY - 1.4, a1), p1, p0, [rim, rim, rim, rim], axis(rimY - 20), true);
  }
  b.box(axis(apexY + 2.5), [1, 0, 0], [0, 1, 0], [0, 0, 1], 0.5, 3, 0.5, KIND_NEON, hueBase + 0.3);
}

// ───────────────────────────── 6. materials ─────────────────────────────

const TAU = Math.PI * 2;
const PAINT_TILE_M = 15;

/** The brightness rule of the rooms: no paint of mine is darker than the kit's shell paint (ROOM_FLOOR_SHARE of the wall ceiling). */
function floorNode(shared: SynShared, hue: Node): Node {
  const trip = shared.trip;
  return worldGradeNode(trip, dmtJewelNode(hue.add(trip.dmt.hue)), 'wall').mul(ROOM_FLOOR_SHARE).mul(trip.uGlow);
}

/** The paint of the frames, panels, decks, hub and canopy: stone, neon, mirror glass and dim neon, by the kind attribute. */
function frameMaterial(shared: SynShared, motion: CourseMotion): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:mirror:frame');
  const a: Node = T.attribute('aFrame', 'vec4'); // kind, paint u (m), paint v (m), hue (turns)
  const sheen = SYN_PATTERNS.mirrorPanels;
  m.colorNode = T.Fn(() => {
    const p = T.vec2(a.y.div(PAINT_TILE_M), a.z.div(PAINT_TILE_M));
    const px = T.max(dmtPixelNode(p), motion.blur.div(PAINT_TILE_M)).mul(WORLD_SOFTEN).toVar();
    const stone = T.max(
      courseColor(trip, dmtSignalNode('girih', p, px, trip.dmt, trip.detail), { hue: a.w, glow: 0.18, level: 0.95 }),
      floorNode(shared, a.w),
    );
    // mirror glass: one slow sweep of hue across the panel (one cycle every 64 m) over a faint pattern
    const sweep = T.sin(a.y.add(a.z.mul(0.5)).mul(TAU / sheen.periodM)).mul(0.5).add(0.5);
    const glass = T.max(
      courseColor(
        trip, dmtSignalNode('quasicrystal', p.mul(0.8), px, trip.dmt, trip.detail),
        { hue: a.w.add(sweep.mul(0.12)), glow: 0.3, level: sweep.mul(0.12).add(1.08) },
      ),
      floorNode(shared, a.w.add(0.1)),
    );
    const neon = neonNode(trip, a.w);
    const lit = T.select(
      a.x.lessThan(0.5), stone,
      T.select(a.x.lessThan(1.5), neon, T.select(a.x.lessThan(2.5), glass, neon.mul(0.28))),
    );
    return T.vec4(depthHaze(shared, lit, 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The unit bar: a body of half width 1 from y 0 to 1 (the shader stretches it) and a bright cap, like the nave's monoliths. */
function barGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const cap: number[] = [];
  const isCap: number[] = [];
  const box = (half: number, y0: number, y1: number, lift0: number, lift1: number, kind: number): void => {
    const g = new THREE.BoxGeometry(half * 2, 1, half * 2).toNonIndexed();
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const top = p.getY(i) > 0;
      pos.push(p.getX(i), top ? y1 : y0, p.getZ(i));
      cap.push(top ? lift1 : lift0);
      isCap.push(kind);
    }
    g.dispose();
  };
  box(1, 0, 1, 0, 0, 0);
  box(1.12, 1, 1, 0.02, BAR_CAP_H, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCap', new THREE.Float32BufferAttribute(cap, 1));
  g.setAttribute('aIsCap', new THREE.Float32BufferAttribute(isCap, 1));
  g.computeVertexNormals();
  return g;
}

/**
 * The bars: the nave's monoliths, standing (the crowns) or upside down (the hall). Height = minimum + range x (the DELAYED band
 * level of the instance's band plus a beat swell that is also half a beat late), in the vertex shader; the caps blaze. Faces
 * use the monolith patterns (neighbours differ in hue at equal brightness), the caps are small bright emitters.
 */
function barMaterial(shared: SynShared, motion: CourseMotion, levels: Node, late: Node): THREE.Material {
  const trip = shared.trip;
  const u = trip.dmt;
  const m = opaqueMaterial('syn:room:mirror:bars', true);
  const pg: Node = T.positionGeometry;
  const info: Node = T.attribute('aBar', 'vec4'); // band, minimum length, range, direction (+1 stands, -1 hangs)
  const lift: Node = T.attribute('aCap', 'float');
  const isCap: Node = T.attribute('aIsCap', 'float');
  const level = levels.element(T.int(info.x));
  const raised = T.min(level.mul(BAR_AMPLITUDE).add(late.mul(BAR_BEAT_JUMP)), 1); // flash-safe: geometry
  const tall = info.y.add(raised.mul(info.z));
  // three applies the instance matrix first and then positionNode, so positionLocal here already stands at the instance: only
  // the stretch is added (a bar of length `tall`, caps lifted, upward for +1 and downward for -1 from where it is fixed)
  m.positionNode = T.positionLocal.add(T.vec3(0, info.w.mul(pg.y.mul(tall).add(lift)).sub(pg.y), 0));
  const vBand: Node = T.varying(info.x, 'vMirBand');
  const vLevel: Node = T.varying(level, 'vMirLevel');
  m.colorNode = T.Fn(() => {
    const across = T.select(T.abs(T.normalLocal.x).greaterThan(0.5), pg.z, pg.x);
    const up = T.positionWorld.y.div(BAR_TILE_M);
    const tile = T.floor(up).toVar();
    const zoom = T.float(1.2).sub(vLevel.mul(0.34)); // flash-safe: geometry
    const p = T.vec2(across, T.fract(up).mul(2).sub(1)).mul(zoom).toVar();
    const px = T.max(dmtPixelNode(T.vec2(across, up.mul(2))), motion.blur).mul(WORLD_SOFTEN).toVar();
    const hue = vBand.mul(1 / TRIP_BAND_COUNT).add(tile.mul(0.13)).add(0.55).toVar();
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(T.abs(T.mod(tile.add(vBand), 3)).lessThan(0.5), () => {
      signal.assign(dmtSignalNode('mandala', p, px, u, trip.detail));
    }).Else(() => {
      signal.assign(dmtSignalNode('girih', p.mul(1.25).add(T.vec2(0, u.a.x.mul(0.2))), px.mul(1.25), u, trip.detail));
    });
    const face = courseColor(trip, signal, { hue, glow: 0.18, level: 0.8 })
      .mul(T.abs(T.normalLocal.x).mul(0.14).add(0.9)).toVar();
    // dim where the bar is fixed (y 0 of the body), brightest toward the free end
    face.mulAssign(T.smoothstep(-0.02, 0.5, pg.y).mul(0.45).add(0.55));
    face.assign(T.max(face, floorNode(shared, hue)));
    const crown = neonNode(trip, hue.add(0.18));
    return T.vec4(depthHaze(shared, T.mix(face, crown, isCap), 190, 620), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 7. the builder ─────────────────────────────

function barMesh(
  ctx: BuildContext, shared: SynShared, motion: CourseMotion, bars: readonly BarPlan[], levels: Node, late: Node,
): THREE.InstancedMesh | null {
  if (bars.length === 0) return null;
  const geometry = barGeometry();
  const info = new Float32Array(bars.length * 4);
  let reach = 0;
  bars.forEach((p, i) => {
    info[i * 4] = p.band;
    info[i * 4 + 1] = p.minLen;
    info[i * 4 + 2] = p.rangeLen;
    info[i * 4 + 3] = p.dir;
    reach = Math.max(reach, p.minLen + p.rangeLen + BAR_CAP_H);
  });
  geometry.setAttribute('aBar', new THREE.InstancedBufferAttribute(info, 4));
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-1.2, -reach, -1.2), new THREE.Vector3(1.2, reach, 1.2));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  const mesh = new THREE.InstancedMesh(geometry, barMaterial(shared, motion, levels, late), bars.length);
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  bars.forEach((p, i) => {
    quat.setFromAxisAngle(up, p.yaw);
    mesh.setMatrixAt(i, matrix.compose(pos.set(p.x, p.y, p.z), quat, scale.set(p.half, 1, p.half)));
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  shared.addMesh(ctx, mesh, 'syn:room:mirror:bars');
  shared.own(mesh);
  return mesh;
}

export const buildMirrorInterior: InteriorBuilder = (ctx, shared, room) => {
  const plan = planMirrorRoom(ctx, shared, room);
  const motion = courseMotion(ctx, shared);

  // 1. the halls and the roofed carousel: two halves of the kit's shell (left and right), each with its own profile
  const specs = mirrorShellSpecs(plan);
  buildShell(ctx, shared, room, specs.left);
  buildShell(ctx, shared, room, specs.right);
  // the tomb corridor end: lit rims all the way to where the route joins the main line
  if (plan.tailS0 < room.length - 4) buildRims(ctx, shared, room, { name: 'tail', s0: plan.tailS0, s1: room.length, hue: 0.12 });
  // the terrain's beige marble parapet of the tail (and of any stretch with a hard wall) is painted over in the course's neon style
  buildRails(ctx, shared, room, { name: 'rails' });

  // 2. frames, panels, decks and the hub: one mesh
  const frames = buildFrameGeometry(ctx, shared, plan);
  if (frames.geometry) {
    const mesh = shared.addMesh(ctx, new THREE.Mesh(frames.geometry, frameMaterial(shared, motion)), 'syn:room:mirror:frame');
    mesh.userData.triangles = frames.triangles;
  }

  // 3. the bars, hanging and crowning, and the delay line that drives them
  const live = new Array<number>(TRIP_BAND_COUNT).fill(0);
  const levels: Node = T.uniformArray(live, 'float');
  const lateSwell: Node = T.uniform(0);
  const bars = barMesh(ctx, shared, motion, [...plan.pendants, ...plan.crowns], levels, lateSwell);
  if (bars) {
    bars.userData.lateLevels = levels.array as number[];
    bars.userData.lateSwell = lateSwell;
  }
  const line = new LateBandLine();
  const delayed = new Array<number>(TRIP_BAND_COUNT).fill(0);
  const lamp = levels.array as number[];
  ctx.addDynamic({
    update(dt, time): void {
      const trip = shared.trip;
      line.push(dt, trip.uBands.array as number[]);
      line.read(delayed);
      slewLevels(lamp, delayed, dt, (trip.uReduce.value as number) > 0.5); // flash-safe: geometry
      lateSwell.value = lateSwellAt(trip, time, MIRROR_LATE_BEATS);
    },
    dispose(): void {},
  });

  // 4. light: the shells paint their own light; these colour the boats
  roomLights(ctx, room, 5, SYN.ice, 1400, 90);
  for (const f of plan.frames) {
    const at = ctx.frame(f.branch, f.s, (f.u0 + f.u1) / 2, f.lintelY + 4);
    ctx.lights.add({ x: at.x, y: at.y, z: at.z, color: f.id === 'first' ? SYN.cyan : SYN.gold, intensity: 1800, distance: 70 });
  }
  if (plan.hub) {
    ctx.lights.add({ x: plan.hub.cx, y: plan.hub.yTop - 14, z: plan.hub.cz, color: SYN.violet, intensity: 3200, distance: 150 });
  }
};
