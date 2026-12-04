/**
 * SECRET I, THE LOTUS CROWN: the room (part 20; the counter lotus it blooms from is ride/counter.ts, same part).
 *
 * Branch 9 ('lotus-crown'), 330 m, half width 12 to 20, water y 7-34. It exists only after the lotus blooms (catastrophe 'the-bloom',
 * triggerLap 2, about 300 m before the line: the leader crosses into lap 3 as it opens). Doorway s 90-140 on the LEFT of the
 * start straight, fed by the petal ramp (layout ramp 4, s 74 u -20, stands only after the bloom) to a ledge 7 m up (s 104,
 * u -22). Through the flower, across the inside of the Lotus Lift, landing on the lip of the Melt Drop (s 574-624).
 *
 * NOTHING OF THIS ROOM IS ON SCREEN BEFORE THE LOTUS HAS BLOOMED (the registry hides every mesh until the catastrophe has landed,
 * interiors/kit roomGate), or it would give the secret away. The great lotus that tells you the secret exists is the COUNTER,
 * in the lagoon, always on screen: ride/counter.ts opens it petal by petal while this room waits.
 *
 * WHAT IS BUILT (route metres are the Crown's own distance)
 *  - THE PETAL WALLS: tall lotus petals standing along both banks of the flume, one every 64 m on each side (the registered
 *    SYN_PATTERNS.crownPetals pitch), the left and right ones half a pitch apart. Each rises out of the sea beside the water, stays
 *    outside every channel up to 24 m over its water and only above that leans in over the route (a boat runs through the
 *    throat of the flower). Warm gold to ruby, neighbours a hue apart at one luminance. When the lotus lands they GROW: a
 *    bright front rises up each petal from the water, sweeping along the route, over BLOOM_REVEAL_S (no geometry moves, so
 *    nothing is ever in a channel while it grows). A petal that would touch any channel's volume is moved out or left out.
 *  - THE CROWN: where the basin is widest, a golden arch with a fan of spikes stands over the route, its sides outside the
 *    water and its top 36 m over it; the boat runs under it. It is the Crown the route is named after.
 *  - THE PETAL RAMP'S DRESSING (the ramp's own art is neon/ramps.ts): along the lagoon's left bank at the ramp, five closed
 *    lotus buds on thin stems glow warm, 13 m apart, and 40 m before the ramp a lotus sigil stands on a post facing the lagoon:
 *    ten petals, the ninth (this secret's petal on the counter) lit. Between them two streams of tiny golden notes glide a step
 *    toward the ramp every three seconds (clue language, design 5.1: stray notes, lotus sigil).
 *  - Lit rims on both water edges (kit.buildRims) and three steady lights.
 *
 * SHARED WITH THE COUNTER (counter.ts imports this file, never the other way round): the lotus petal blade (petalPoint and its
 * numbers), the state of the 'the-bloom' catastrophe (readBloom) and a lathe helper.
 *
 * CONTRACT with interiors/index.ts: export `buildBloomInterior` with this signature, and keep the name. The registry gives it the
 * room (RoomInfo: branch, length, doorway, catastrophe) and culls everything it adds to ctx.root by distance as one room. The
 * fairness contract holds: ceilings 24 m or more over the water (the walls lean in only above 24 m, the crown's top is 36 m), the
 * room is at least as bright as the river, no strobe (petals 64 m apart, buds and notes tiny steady emitters, the front rises
 * once), no overlay, no text, and nothing solid in any channel below 24 m (every petal and the crown is checked against all
 * channels at build, shared.clear).
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import { clamp, lerp, smoothstep } from '../../../../core/math';
import type { TrackLayout } from '../../../../core/types';
import { courseBeat, worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { BuildContext, DynamicPart, TrackFrame } from '../../kit/types';
import { AttrGrid, SYN, SYN_PATTERNS, neonNode, opaqueMaterial, type SynShared, type V3 } from '../synKit';
import { buildRims, roomGate, roomLights, sigilPetalLit, type InteriorBuilder, type RoomInfo } from './kit';
import { NeonTubes, clearPrefix, neonTubeMaterial } from './pearl';

const TAU = Math.PI * 2;

// ───────────────────────────── 1. the catastrophe the flower follows ─────────────────────────────

/** The catastrophe that opens the Lotus Crown (layouts/ride/routes.ts). */
export const BLOOM_ID = 'the-bloom';
/** Seconds the petal walls take to grow once the lotus has landed. */
export const BLOOM_REVEAL_S = 1.6;

/** Index of the bloom in layout.catastrophes (-1: the course has none). */
export function bloomIndexOf(layout: Pick<TrackLayout, 'catastrophes'>): number {
  return layout.catastrophes.findIndex((c) => c.id === BLOOM_ID);
}

/** What the flower does now: how far its petals have opened, and how far the room's petals have grown. */
export interface BloomState {
  /** 0 the half-open flower of laps 1 and 2 ... 1 fully open. Rises over the fall (phase 1), 1 once it has landed. */
  open: number;
  /** 0..1 how much of the room has grown since the landing (BLOOM_REVEAL_S). */
  reveal: number;
  phase: 0 | 1 | 2;
}

export function createBloomState(): BloomState {
  return { open: 0, reveal: 0, phase: 0 };
}

/**
 * The state of the bloom in `world` (null: a menu or a test with no race, which shows the half-open flower). Allocates
 * nothing; non-finite times read as the start of the fall.
 */
export function readBloom(world: Pick<WorldState, 'time' | 'catastrophes'> | null, index: number, out: BloomState): BloomState {
  const run = world && index >= 0 ? world.catastrophes[index] : undefined;
  out.open = 0;
  out.reveal = 0;
  out.phase = 0;
  if (!world || !run) return out;
  const now = Number.isFinite(world.time) ? world.time : 0;
  if (run.phase === 2) {
    out.phase = 2;
    out.open = 1;
    const since = run.impactAt >= 0 && Number.isFinite(run.impactAt) ? now - run.impactAt : BLOOM_REVEAL_S;
    out.reveal = smoothstep(0, 1, since / BLOOM_REVEAL_S);
  } else if (run.phase === 1) {
    out.phase = 1;
    const span = Math.max(0.5, run.impactAt - run.triggeredAt);
    out.open = smoothstep(0, 1, (now - run.triggeredAt) / span);
  }
  return out;
}

// ───────────────────────────── 2. the petal blade ─────────────────────────────

/**
 * A lotus petal as a blade: its centre line leaves the root at `tilt0` from the vertical and curls outward to `tilt1` at the
 * tip (radians), `length` m long; `halfWidth` at its widest; its edges curl toward the inner face by `cup`.
 */
export interface PetalShape {
  readonly length: number;
  readonly halfWidth: number;
  readonly tilt0: number;
  readonly tilt1: number;
  readonly cup: number;
}

/** Scale a shape (the counter fits the free space it stands in). */
export function scaledShape(shape: PetalShape, k: number): PetalShape {
  return { ...shape, length: shape.length * k, halfWidth: shape.halfWidth * k };
}

/** Tilt of the centre line from the vertical at `t` (0 root .. 1 tip). */
export const petalTheta = (shape: PetalShape, t: number): number => shape.tilt0 + (shape.tilt1 - shape.tilt0) * t;

/**
 * How far out (r) and up (y) the centre line is at `t`, m: the integral of (sin theta, cos theta) over a unit-speed curve
 * whose tilt grows evenly.
 */
export function petalCentre(shape: PetalShape, t: number, out: { r: number; y: number }): { r: number; y: number } {
  const d = shape.tilt1 - shape.tilt0;
  const th = petalTheta(shape, t);
  if (Math.abs(d) < 1e-6) {
    out.r = shape.length * t * Math.sin(shape.tilt0);
    out.y = shape.length * t * Math.cos(shape.tilt0);
  } else {
    out.r = (shape.length * (Math.cos(shape.tilt0) - Math.cos(th))) / d;
    out.y = (shape.length * (Math.sin(th) - Math.sin(shape.tilt0))) / d;
  }
  return out;
}

/** Half the width of a blade of the given widest half width at `t`: narrow at the root, widest near 0.4, a point at the tip. */
export function bladeHalfWidth(widest: number, t: number): number {
  const c = clamp(t, 0, 1);
  return widest * (0.14 * (1 - c) + 0.95 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(c, 0.78))), 0.85));
}

export const petalHalfWidth = (shape: PetalShape, t: number): number => bladeHalfWidth(shape.halfWidth, t);

const _centre = { r: 0, y: 0 };

/**
 * A point of a petal's surface: the blade rooted at `root` pointing out along azimuth `az` (radians, 0 along +X, growing
 * toward +Z), `t` along it and `lat` m across (negative left, with |lat| <= half width). Writes `out`.
 */
export function petalPoint(shape: PetalShape, root: Readonly<V3>, az: number, t: number, lat: number, out: V3): V3 {
  petalCentre(shape, t, _centre);
  const th = petalTheta(shape, t);
  const cr = Math.cos(az);
  const sr = Math.sin(az);
  const w = Math.max(petalHalfWidth(shape, t), 1e-6);
  const k = clamp(lat / w, -1, 1);
  // the edges curl toward the inner face (the side facing the flower's axis)
  const curl = shape.cup * w * k * k;
  const r = _centre.r - Math.cos(th) * curl;
  out[0] = root[0] + cr * r - sr * lat;
  out[1] = root[1] + _centre.y + Math.sin(th) * curl;
  out[2] = root[2] + sr * r + cr * lat;
  return out;
}

/** The unit normal of the outer face (away from the flower's axis, tipping down along the curl) at `t`. Writes `out`. */
export function petalOuterNormal(shape: PetalShape, az: number, t: number, out: V3): V3 {
  const th = petalTheta(shape, t);
  out[0] = Math.cos(az) * Math.cos(th);
  out[1] = -Math.sin(th);
  out[2] = Math.sin(az) * Math.cos(th);
  return out;
}

/** The horizontal axis a petal hinges about at its root: turning by + angle tips its tip outward. */
export function petalHingeAxis(az: number, out: V3): V3 {
  out[0] = Math.sin(az);
  out[1] = 0;
  out[2] = -Math.cos(az);
  return out;
}

/** Rotate `p` about the axis through `hinge` (unit `axis`) by `angle` (Rodrigues). Writes `out`; `out` may be `p`. */
export function rotateAbout(p: Readonly<V3>, hinge: Readonly<V3>, axis: Readonly<V3>, angle: number, out: V3): V3 {
  const rx = p[0] - hinge[0];
  const ry = p[1] - hinge[1];
  const rz = p[2] - hinge[2];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = (axis[0] * rx + axis[1] * ry + axis[2] * rz) * (1 - c);
  const cx = axis[1] * rz - axis[2] * ry;
  const cy = axis[2] * rx - axis[0] * rz;
  const cz = axis[0] * ry - axis[1] * rx;
  out[0] = hinge[0] + rx * c + cx * s + axis[0] * d;
  out[1] = hinge[1] + ry * c + cy * s + axis[1] * d;
  out[2] = hinge[2] + rz * c + cz * s + axis[2] * d;
  return out;
}

// ───────────────────────────── 3. a lathe, for buds, stems and the like ─────────────────────────────

export interface LathePoint {
  /** Radius and height of this ring, m (height relative to the centre). */
  readonly r: number;
  readonly y: number;
  /** The attribute values of the ring's vertices, in the grid's own order. */
  readonly attrs: readonly number[];
}

/** A solid of revolution about the vertical through `centre`, `sides` around, one ring per profile point. */
export function latheGrid(grid: AttrGrid, centre: Readonly<V3>, profile: readonly LathePoint[], sides: number, yaw = 0): void {
  grid.grid(profile.length, sides + 1, (r, c, out) => {
    const p = profile[r]!;
    const a = yaw + (c / sides) * TAU;
    out[0] = centre[0] + Math.cos(a) * p.r;
    out[1] = centre[1] + p.y;
    out[2] = centre[2] + Math.sin(a) * p.r;
    return p.attrs;
  });
}

// ───────────────────────────── 4. numbers of the room ─────────────────────────────

/** Hue of the room, palette turns (the jewel wheel: gold 0.8, vermilion 0.9, ruby 0, magenta 0.1). */
export const BLOOM_HUE = 0.8;
/** The warm run the petals walk through, by petal number. */
export const BLOOM_WALL_HUES: readonly number[] = [0.8, 0.9, 1.0, 1.1];

/**
 * One wall petal: rooted `outside` m past the water edge and `root` m under the water, `height` m tall; its centre line leans in by
 * `leanLow` at 24 m and by `leanTop` more at the top, and only the part over 24 m ever crosses the water's edge.
 */
export const WALL_PETAL = {
  pitchM: SYN_PATTERNS.crownPetals.periodM,
  height: 38,
  root: -3,
  halfWidth: 5.2,
  outside: 4.5,
  /** The most it is pushed out from the water's edge to find a clear place, m, in steps of `extraStep`. */
  extraMax: 6,
  extraStep: 2,
  leanLow: 2.6,
  leanTop: 8.5,
  /** Where the blade starts to lean in, and where the low lean is done, m over the water. */
  leanFrom: 8,
  leanHigh: 24,
  /** Rows along the blade and columns across it. */
  rows: 12,
  cols: 7,
  /** The first petal's distance and the two sides' offset, m. */
  firstS: 32,
  sideOffset: SYN_PATTERNS.crownPetals.periodM / 2,
  /** The reveal front reaches a petal a little later each petal along the route (share of the reveal, per petal, and its cap). */
  stagger: 0.045,
  staggerMax: 0.34,
  /** The edges of a blade curl toward the route by this share of the width. */
  curl: 0.15,
} as const;

/** How far the walls start from the ends of the route, m (the mouth is the ledge; the end merges into the Melt Drop). */
export const WALL_LEAD_M = 14;
export const WALL_TAIL_M = 50;
/** How far a wall petal's points are kept from every channel, m. */
const WALL_MARGIN_M = 1.2;

/** The crown: how far over the basin its top is, how far outside the water its feet stand, its tube and spike size, m. */
export const CROWN = {
  top: 36,
  feet: 4.6,
  tube: 0.55,
  spikes: 9,
  spikeLength: 6,
  spikeRadius: 0.5,
  /** The first route distance the crown looks for its widest basin from. */
  from: 30,
  segments: 28,
  exponent: 0.4,
} as const;

/** The dressing at the ramp: five buds along the bank, a sigil before the ramp, notes between. */
export const RAMP_DRESS = {
  budOffsets: [-26, -13, 0, 13, 26] as readonly number[],
  budOutside: 4,
  budStagger: 2.5,
  budHeight: 7,
  budRadius: 1.5,
  sigilBefore: 40,
  sigilOutside: 7,
  sigilHeight: 14,
  sigilRadius: 5.5,
  sigilPetals: 10,
  /** The petal of the Lotus Crown on the counter (routes.ts RIDE_ROUTE_DEFS.bloom.petal). */
  sigilLit: 8,
  postRadius: 0.4,
  notePitch: SYN_PATTERNS.notes.periodM,
  noteLead: 76,
  noteStop: 12,
  noteDriftS: 3,
  noteRadius: 0.55,
} as const;

// ───────────────────────────── 5. the wall petals ─────────────────────────────

export interface WallPetal {
  /** Which petal, in the order of the route. */
  readonly k: number;
  readonly side: -1 | 1;
  readonly s: number;
  /** Half width of the route at s, m. */
  readonly hw: number;
  /** How far past the water edge its centre line stands at the root, m. */
  readonly outside: number;
}

/** Lateral lean of a wall petal's centre line at `h` m over the water, m: none low, `leanLow` by 24 m, `leanTop` more above. */
export function wallLean(h: number): number {
  const W = WALL_PETAL;
  return W.leanLow * smoothstep(W.leanFrom, W.leanHigh, h) + W.leanTop * smoothstep(W.leanHigh, W.height, h);
}

/** Height over the local water of the blade at `t`. */
export const wallHeight = (t: number): number => lerp(WALL_PETAL.root, WALL_PETAL.height, t);

/** Where a wall petal's surface point `t` (0 root .. 1 tip), `across` (-1..1) is, written to `out` (and `f` is scratch). */
export function wallPetalPoint(ctx: BuildContext, branch: number, p: WallPetal, t: number, across: number, f: TrackFrame, out: V3): V3 {
  const h = wallHeight(t);
  const w = bladeHalfWidth(WALL_PETAL.halfWidth, t);
  // the edges of the blade curl a little toward the route: a cup around the boat
  const u = p.side * (p.hw + p.outside - wallLean(h) - WALL_PETAL.curl * across * across * w);
  ctx.frame(branch, p.s + across * w, u, h, f);
  out[0] = f.x;
  out[1] = f.y;
  out[2] = f.z;
  return out;
}

/** Whether any point of the petal (corners and the middles of cells) is in any channel's volume. */
function wallPetalBlocked(ctx: BuildContext, shared: SynShared, branch: number, p: WallPetal): boolean {
  const W = WALL_PETAL;
  const f = {} as TrackFrame;
  const a: V3 = [0, 0, 0];
  const b: V3 = [0, 0, 0];
  for (let r = 0; r <= W.rows; r++) {
    const t = r / W.rows;
    for (let q = 0; q <= W.cols * 2; q++) {
      const across = (q / (W.cols * 2)) * 2 - 1;
      wallPetalPoint(ctx, branch, p, t, across, f, a);
      if (shared.clear.blocked(a[0], a[1], a[2], WALL_MARGIN_M)) return true;
      if (r < W.rows) {
        wallPetalPoint(ctx, branch, p, (r + 0.5) / W.rows, across, f, b);
        if (shared.clear.blocked(b[0], b[1], b[2], WALL_MARGIN_M)) return true;
      }
    }
  }
  return false;
}

/**
 * The petals that stand: every 64 m on each side, the sides half a pitch apart, each moved out from the water in steps until it
 * clears every channel, or left out when it never does.
 */
export function planWallPetals(ctx: BuildContext, shared: SynShared, room: Pick<RoomInfo, 'branch' | 'length'>): WallPetal[] {
  const W = WALL_PETAL;
  const out: WallPetal[] = [];
  const f = {} as TrackFrame;
  const candidates: Array<{ s: number; side: -1 | 1 }> = [];
  for (let i = 0; ; i++) {
    const s = W.firstS + i * W.pitchM;
    if (s > room.length - WALL_TAIL_M) break;
    if (s >= WALL_LEAD_M) candidates.push({ s, side: -1 });
    if (s + W.sideOffset <= room.length - WALL_TAIL_M) candidates.push({ s: s + W.sideOffset, side: 1 });
  }
  candidates.sort((a, b) => a.s - b.s);
  let k = 0;
  for (const c of candidates) {
    ctx.frame(room.branch, c.s, 0, 0, f);
    for (let extra = 0; extra <= W.extraMax + 1e-9; extra += W.extraStep) {
      const petal: WallPetal = { k, side: c.side, s: c.s, hw: f.halfWidth, outside: W.outside + extra };
      if (wallPetalBlocked(ctx, shared, room.branch, petal)) continue;
      out.push(petal);
      k++;
      break;
    }
  }
  return out;
}

/** The height share the reveal front has climbed to on petal `k` at `reveal` (0..1), as the shader computes it: 0 to 1.05. */
export function revealFront(k: number, reveal: number): number {
  const W = WALL_PETAL;
  return clamp(reveal * 1.4 - Math.min(k * W.stagger, W.staggerMax), 0, 1.05);
}

function wallGeometry(ctx: BuildContext, branch: number, petals: readonly WallPetal[]): THREE.BufferGeometry | null {
  const W = WALL_PETAL;
  const grid = new AttrGrid([['aPetal', 4]]);
  const f = {} as TrackFrame;
  for (const p of petals) {
    const hue = BLOOM_WALL_HUES[p.k % BLOOM_WALL_HUES.length]! + 0.013 * Math.floor(p.k / BLOOM_WALL_HUES.length);
    grid.grid(W.rows + 1, W.cols + 1, (r, c, out) => {
      const t = r / W.rows;
      const across = (c / W.cols) * 2 - 1;
      wallPetalPoint(ctx, branch, p, t, across, f, out);
      return [p.k, across, t, hue];
    });
  }
  return grid.build();
}

function wallMaterial(shared: SynShared, reveal: Node): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:bloom:petals', true);
  const a: Node = T.attribute('aPetal', 'vec4'); // petal number, across -1..1, height share 0..1, hue turns
  m.colorNode = T.Fn(() => {
    // a bright front climbs each petal out of the water, a little later along the route; nothing moves, the petal is revealed
    const front = T.clamp(reveal.mul(1.4).sub(T.min(a.x.mul(WALL_PETAL.stagger), WALL_PETAL.staggerMax)), 0, 1.05).toVar();
    T.Discard(a.z.greaterThan(front));
    const edge = T.smoothstep(0.72, 1, T.abs(a.y));
    const tip = T.smoothstep(0.78, 1, a.z);
    const climbing = T.float(1).sub(T.smoothstep(0, 0.07, front.sub(a.z))).mul(T.select(reveal.lessThan(0.98), T.float(1), T.float(0)));
    const paint = worldGradeNode(trip, dmtJewelNode(a.w.add(trip.dmt.hue)), 'wall').mul(trip.uGlow);
    const body = paint.mul(T.mix(T.float(0.74), T.float(1), T.smoothstep(0, 0.7, a.z)));
    const glow = neonNode(trip, a.w).mul(edge.mul(0.55).add(tip.mul(0.4)).add(climbing.mul(0.7)));
    return T.vec4(body.add(glow), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 6. the crown ─────────────────────────────

export interface CrownPlan {
  /** Where its arch stands on the route and the half width there, m. */
  readonly s: number;
  readonly hw: number;
}

/** The widest stretch of the route (the basin): the first station of the widest half width from CROWN.from to the tail. */
export function planCrown(ctx: BuildContext, room: Pick<RoomInfo, 'branch' | 'length'>): CrownPlan {
  const f = {} as TrackFrame;
  let best: CrownPlan = { s: room.length * 0.4, hw: 0 };
  for (let s = CROWN.from; s <= room.length - WALL_TAIL_M; s += 4) {
    ctx.frame(room.branch, s, 0, 0, f);
    if (f.halfWidth > best.hw + 0.05) best = { s, hw: f.halfWidth };
  }
  return best;
}

/** A point of the crown's arch at `phi` (0..pi: one foot over the top to the other), as world coordinates. */
export function crownPoint(ctx: BuildContext, room: Pick<RoomInfo, 'branch'>, plan: CrownPlan, phi: number): V3 {
  const f = {} as TrackFrame;
  const c = Math.cos(phi);
  const legU = plan.hw + CROWN.feet;
  const u = legU * Math.sign(c) * Math.pow(Math.abs(c), CROWN.exponent);
  ctx.frame(room.branch, plan.s, u, 2 + (CROWN.top - 2) * Math.sin(phi), f);
  return [f.x, f.y, f.z];
}

function addCrown(ctx: BuildContext, shared: SynShared, room: RoomInfo): void {
  const plan = planCrown(ctx, room);
  const tubes = new NeonTubes();
  const arch: V3[] = [];
  const segs = CROWN.segments;
  for (let i = 0; i <= segs; i++) arch.push(crownPoint(ctx, room, plan, (Math.PI * i) / segs));
  const radii = arch.map(() => CROWN.tube);
  // the arch is symmetrical: it stands only if the whole of it clears (a half crown would read as a broken arch)
  if (clearPrefix(shared, arch, radii, 0.4) < arch.length) return;
  tubes.add(arch, radii, BLOOM_HUE, plan.s);
  // a fan of spikes along the top, each leaning away from the middle of the arch
  for (let i = 0; i < CROWN.spikes; i++) {
    const phi = Math.PI * (0.16 + (0.68 * i) / (CROWN.spikes - 1));
    const base = crownPoint(ctx, room, plan, phi);
    const near = crownPoint(ctx, room, plan, phi + 0.02);
    const dx = near[0] - base[0];
    const dz = near[2] - base[2];
    const dl = Math.hypot(dx, dz) || 1;
    const lean = Math.cos(phi) * 0.5;
    const tip: V3 = [
      base[0] + (dx / dl) * lean * 0.6, base[1] + CROWN.spikeLength * (0.8 + 0.2 * Math.sin(phi)), base[2] + (dz / dl) * lean * 0.6,
    ];
    const mid: V3 = [(base[0] + tip[0]) / 2, (base[1] + tip[1]) / 2, (base[2] + tip[2]) / 2];
    const radii3 = [CROWN.spikeRadius, CROWN.spikeRadius * 0.5, 0.06];
    if (clearPrefix(shared, [base, mid, tip], radii3, 0.3) < 3) continue;
    tubes.add([base, mid, tip], radii3, BLOOM_HUE + 0.05 * (i % 3), plan.s);
  }
  const geometry = tubes.build();
  if (geometry) {
    shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(neonTubeMaterial(shared, 'syn:room:bloom:crown'))), 'syn:room:bloom:crown');
  }
}

// ───────────────────────────── 7. the petal ramp's dressing ─────────────────────────────

/** The ramp the lotus turns into: the layout's ramp that a bloom stands up. */
export function petalRampOf(layout: Pick<TrackLayout, 'ramps'>): TrackLayout['ramps'][number] | null {
  return layout.ramps.find((r) => r.catastrophe === BLOOM_ID) ?? null;
}

/** A neon solid's vertex: hue turns and a glow factor, the two numbers its material reads (`aTone`). */
const tone = (hue: number, glow: number): readonly number[] => [hue, glow];

function neonSolidMaterial(shared: SynShared): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:bloom:neon', true);
  const a: Node = T.attribute('aTone', 'vec2'); // hue turns, glow share
  m.colorNode = T.Fn(() => T.vec4(neonNode(trip, a.x).mul(a.y).mul(courseBeat(trip).mul(0.2).add(0.9)), 1))() as THREE.Node<'vec4'>;
  return m;
}

/** A closed lotus bud on a thin stem: the stem from under the sea, the bud with a pointed tip. Vertices carry `aTone`. */
function addBud(grid: AttrGrid, base: Readonly<V3>, height: number, radius: number, hue: number, sides: number): void {
  const stem = tone(hue + 0.55, 0.45);
  const bud = (g: number): readonly number[] => tone(hue, g);
  const neck = height - radius * 3.4;
  latheGrid(grid, base, [
    { r: 0.34, y: -3, attrs: stem }, { r: 0.28, y: neck * 0.5, attrs: stem }, { r: 0.26, y: neck, attrs: stem },
  ], 5);
  latheGrid(grid, base, [
    { r: 0.26, y: neck, attrs: bud(0.5) }, { r: radius * 0.8, y: neck + radius * 0.8, attrs: bud(0.8) },
    { r: radius, y: neck + radius * 1.7, attrs: bud(1) }, { r: radius * 0.85, y: neck + radius * 2.5, attrs: bud(1.1) },
    { r: radius * 0.45, y: neck + radius * 3.1, attrs: bud(1.2) }, { r: 0.04, y: height, attrs: bud(1.3) },
  ], sides);
}

/** A flat lens-shaped petal of the sigil: root at `r0`, tip at `r1` along `dir`, `half` wide across `side`. */
function addFlatPetal(
  grid: AttrGrid, centre: Readonly<V3>, dir: Readonly<V3>, side: Readonly<V3>, r0: number, r1: number, half: number,
  hue: number, glow: number,
): void {
  const rows = 6;
  grid.grid(rows + 1, 3, (r, c, out) => {
    const t = r / rows;
    const w = half * Math.sin(Math.PI * Math.pow(t, 0.8)) * (c - 1);
    const d = lerp(r0, r1, t);
    out[0] = centre[0] + dir[0] * d + side[0] * w;
    out[1] = centre[1] + dir[1] * d + side[1] * w;
    out[2] = centre[2] + dir[2] * d + side[2] * w;
    return tone(hue, glow * (0.8 + 0.4 * t));
  });
}

export interface SigilPlan {
  /** The middle of the flower's face and the unit horizontal normal it faces along (toward the oncoming boat and the lagoon). */
  readonly x: number; readonly y: number; readonly z: number;
  readonly nx: number; readonly nz: number;
  /** The post's foot, under the sea. */
  readonly footY: number;
}

export interface BudPlan { readonly s: number; readonly x: number; readonly y: number; readonly z: number; readonly hue: number }

export interface NotePlan {
  readonly x: number; readonly y: number; readonly z: number;
  /** One glide: where the mote goes over RAMP_DRESS.noteDriftS. */
  readonly dx: number; readonly dy: number; readonly dz: number;
  readonly phase: number;
  readonly stage: number;
  /** 1 the first mote of a stream, 2 the last, 3 both. */
  readonly ends: number;
}

/** Where the ramp's dressing stands, from the layout's petal ramp. */
export interface RampDressPlan {
  readonly side: -1 | 1;
  readonly buds: readonly BudPlan[];
  readonly sigil: SigilPlan | null;
  readonly notes: readonly NotePlan[];
}

/** A point on the bank of the main loop at `s`: the water edge plus `outside` m, `h` m over the water. Writes and returns `f`. */
function bankPoint(ctx: BuildContext, s: number, side: -1 | 1, outside: number, h: number, f: TrackFrame): TrackFrame {
  ctx.frame(0, s, 0, 0, f);
  return ctx.frame(0, s, side * (f.halfWidth + outside), h, f);
}

/** The ramp's dressing (null when the layout has no ramp that a bloom stands up). */
export function planRampDress(ctx: BuildContext, shared: SynShared): RampDressPlan | null {
  const ramp = petalRampOf(ctx.layout);
  if (!ramp) return null;
  const side: -1 | 1 = ramp.u < 0 ? -1 : 1;
  const f = {} as TrackFrame;
  const D = RAMP_DRESS;
  const buds: BudPlan[] = [];
  D.budOffsets.forEach((offset, i) => {
    const s = ramp.s + offset;
    for (let extra = 0; extra <= 6; extra += 2) {
      bankPoint(ctx, s, side, D.budOutside + (i % 2) * D.budStagger + extra, 0, f);
      if (shared.clear.columnBlocked(f.x, f.z, f.y - 3, f.y + D.budHeight + 1, D.budRadius + 0.8)) continue;
      buds.push({ s, x: f.x, y: f.y, z: f.z, hue: BLOOM_WALL_HUES[i % BLOOM_WALL_HUES.length]! });
      break;
    }
  });
  let sigil: SigilPlan | null = null;
  const sigilS = ramp.s - D.sigilBefore;
  for (let extra = 0; extra <= 8 && !sigil; extra += 2) {
    bankPoint(ctx, sigilS, side, D.sigilOutside + extra, 0, f);
    if (shared.clear.columnBlocked(f.x, f.z, f.y - 3, f.y + D.sigilHeight + D.sigilRadius + 1, D.sigilRadius + 1.2)) continue;
    // it faces back down the lagoon and across it
    const tl = Math.hypot(f.tx, f.tz) || 1;
    let nx = (-f.tx / tl) * 0.55 - f.rx * side * 0.83;
    let nz = (-f.tz / tl) * 0.55 - f.rz * side * 0.83;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    sigil = { x: f.x, y: f.y + D.sigilHeight, z: f.z, nx, nz, footY: f.y - 3 };
  }
  // stray notes: two streams along the bank, a step toward the ramp every few seconds; the last of a stream fades out
  const notes: NotePlan[] = [];
  const keep = Math.max(0.5, ctx.q.density);
  const streams: ReadonlyArray<readonly [stage: number, out: number, lift: number, offset: number]> = [
    [0, 1.8, 1.7, 0], [1, 3.6, 3.4, D.notePitch / 2],
  ];
  for (const [stage, out, lift, offset] of streams) {
    const first = ramp.s - D.noteLead + offset;
    const count = Math.floor((ramp.s - D.noteStop - first) / D.notePitch) + 1;
    for (let i = 0; i < count; i++) {
      // low quality keeps a thinner stream, the same ones every time
      if (keep < 1 && (i * 0.618) % 1 >= keep) continue;
      const s = first + i * D.notePitch;
      const a = bankPoint(ctx, s, side, out, lift, {} as TrackFrame);
      const b = bankPoint(ctx, s + D.notePitch, side, out, lift, {} as TrackFrame);
      // a mote gliding anywhere along its step stays out of every channel
      if (shared.clear.blocked(a.x, a.y, a.z, 0.5) || shared.clear.blocked(b.x, b.y, b.z, 0.5)) continue;
      notes.push({
        x: a.x, y: a.y, z: a.z, dx: b.x - a.x, dy: b.y - a.y, dz: b.z - a.z, phase: (i * 0.37 + stage * 0.21) % 1, stage,
        ends: (i === 0 ? 1 : 0) + (i === count - 1 ? 2 : 0),
      });
    }
  }
  return { side, buds, sigil, notes };
}

function noteMaterial(shared: SynShared): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:bloom:notes', true);
  const drift: Node = T.attribute('aDrift', 'vec4'); // the glide of one step (xyz), its phase
  const mark: Node = T.attribute('aMark', 'vec3'); // hue turns, stream, ends (1 first, 2 last of a stream, 3 both)
  const centre: Node = T.attribute('aCentre', 'vec3');
  // every note glides one step in the first third of its three seconds and rests for the rest
  const glide = T.smoothstep(0, 0.34, T.fract(shared.time.mul(1 / RAMP_DRESS.noteDriftS).add(drift.w)));
  // the first mote of a stream grows in as it glides, the last shrinks out: a stream never ends in a pop
  const first = T.select(T.mod(mark.z, 2).greaterThan(0.5), glide, T.float(1));
  const last = T.select(mark.z.greaterThan(1.5), T.float(1).sub(glide), T.float(1));
  const size = T.max(first.mul(last), 0.05);
  m.positionNode = centre.add(T.positionLocal.sub(centre).mul(size)).add(drift.xyz.mul(glide));
  m.colorNode = T.Fn(() => T.vec4(neonNode(trip, mark.x).mul(1.15), 1))() as THREE.Node<'vec4'>;
  return m;
}

/** An octahedron of radius r at `at` (a mote): three rings of a lathe. */
function addMote(grid: AttrGrid, at: Readonly<V3>, r: number, attrs: readonly number[]): void {
  latheGrid(grid, at, [{ r: 0.001, y: -r, attrs }, { r, y: 0, attrs }, { r: 0.001, y: r, attrs }], 4);
}

function addRampDress(ctx: BuildContext, shared: SynShared, room: RoomInfo): void {
  const plan = planRampDress(ctx, shared);
  if (!plan) return;
  const D = RAMP_DRESS;
  const neon = new AttrGrid([['aTone', 2]]);
  const sides = Math.max(5, Math.round(8 * ctx.q.detail));
  for (const bud of plan.buds) addBud(neon, [bud.x, bud.y, bud.z], D.budHeight, D.budRadius, bud.hue, sides);
  const sigil = plan.sigil;
  if (sigil) {
    // the post, then ten flat petals in the plane that faces (nx, nz), the lit ones (kit.sigilPetalLit: nine of ten) brighter and a hue away
    latheGrid(neon, [sigil.x, sigil.footY, sigil.z], [
      { r: D.postRadius, y: 0, attrs: tone(BLOOM_HUE + 0.5, 0.4) },
      { r: D.postRadius * 0.8, y: sigil.y - sigil.footY - D.sigilRadius, attrs: tone(BLOOM_HUE + 0.5, 0.4) },
    ], 5);
    const n: V3 = [sigil.nx, 0, sigil.nz];
    const side: V3 = [-sigil.nz, 0, sigil.nx];
    const centre: V3 = [sigil.x, sigil.y, sigil.z];
    for (let k = 0; k < D.sigilPetals; k++) {
      const a = (k / D.sigilPetals) * TAU;
      const dir: V3 = [Math.sin(a) * side[0], Math.cos(a), Math.sin(a) * side[2]];
      const lit = sigilPetalLit(k, D.sigilLit);
      addFlatPetal(neon, centre, dir, n, 0.9, D.sigilRadius, 1.15, lit ? BLOOM_HUE + 0.05 : BLOOM_HUE + 0.62, lit ? 1.5 : 0.38);
    }
    latheGrid(neon, centre, [
      { r: 0.001, y: -0.5, attrs: tone(BLOOM_HUE, 0.9) }, { r: 0.9, y: 0, attrs: tone(BLOOM_HUE, 1.1) },
      { r: 0.001, y: 0.5, attrs: tone(BLOOM_HUE, 0.9) },
    ], 8);
    // like every light of a room that a catastrophe opens, it casts nothing before the lotus has landed
    const gate = roomGate(ctx, room);
    ctx.lights.add({
      x: sigil.x, y: sigil.y, z: sigil.z, color: SYN.gold, intensity: 1100, distance: 60,
      ...(gate.catastrophe === null ? {} : { pulse: () => (gate.open ? 1 : 0) }),
    });
  }
  const geometry = neon.build();
  if (geometry) shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(neonSolidMaterial(shared))), 'syn:room:bloom:ramp');
  if (plan.notes.length > 0) {
    const motes = new AttrGrid([['aCentre', 3], ['aDrift', 4], ['aMark', 3]]);
    for (const note of plan.notes) {
      addMote(motes, [note.x, note.y, note.z], D.noteRadius, [
        note.x, note.y, note.z, note.dx, note.dy, note.dz, note.phase, BLOOM_HUE + 0.02 * note.stage, note.stage, note.ends,
      ]);
    }
    const geo = motes.build();
    if (geo) {
      // a mote glides one pitch from where it stands: the sphere covers every place it reaches
      geo.boundingSphere!.radius += D.notePitch + 2;
      shared.addMesh(ctx, new THREE.Mesh(geo, shared.own(noteMaterial(shared))), 'syn:room:bloom:notes');
    }
  }
}

// ───────────────────────────── 8. the room ─────────────────────────────

/** The reveal uniform of the room built on a runtime's root (the tests read it; the runtime does not). */
const reveals = new WeakMap<object, Node>();
export const bloomRevealOf = (ctx: Pick<BuildContext, 'root'>): Node | undefined => reveals.get(ctx.root);

export const buildBloomInterior: InteriorBuilder = (ctx, shared, room) => {
  const reveal: Node = T.uniform(1);
  reveals.set(ctx.root, reveal);
  // lit rims on both water edges of the whole flume
  buildRims(ctx, shared, room, { hue: BLOOM_HUE });
  const geometry = wallGeometry(ctx, room.branch, planWallPetals(ctx, shared, room));
  if (geometry) shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(wallMaterial(shared, reveal))), 'syn:room:bloom:petals');
  addCrown(ctx, shared, room);
  addRampDress(ctx, shared, room);
  roomLights(ctx, room, 3, SYN.gold);
  const index = bloomIndexOf(ctx.layout);
  const state = createBloomState();
  const part: DynamicPart = {
    update(_dt: number, _time: number, _camera: THREE.Camera, world: WorldState | null): void {
      // a menu has no world: the room is whole (and held back by its gate)
      reveal.value = world === null ? 1 : readBloom(world, index, state).reveal;
    },
    dispose(): void {
      reveals.delete(ctx.root);
    },
  };
  ctx.addDynamic(part);
};
