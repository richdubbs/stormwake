/**
 * BELL TOWER HELIX (ride 11, s 3038-3529): a main-line set piece (part 22).
 *
 * A 360 degree left turn of radius 78 falling from y 30 to 5 (RIDE_ARC_CENTRES.bellTower), inside a stained-glass tower, ending 22.6 m
 * UNDER where it began (stack naveOverTowerFoot: RIDE_LANDMARKS.towerFoot s 3445). Two stained-glass veils (RIDE_LANDMARKS.veilTowerA
 * s 3200 and veilTowerB s 3380: the layout's 'veil' curtains, drawn by neon/curtains.ts) and a cache near s 3300 (neon/destructibles.ts).
 * The mouth of the Mirror World is on the OUTSIDE of the first bend (RIDE_LANDMARKS.mouthMirror, s 2996-3062, right): left open and
 * unmarked (the drum stands where nothing is, and begins after the first bend: see DRUM).
 *
 * WHAT IS BUILT: ONE GLASS MESH, ONE OF NEON TUBES AND THE BELL (three draws in all: the budget counts every draw a camera can see)
 *  - THE DRUM: a great round wall of stained-glass windows 9 m outside the helix's outer water edge (radius 112), 90 m tall: bays of 42
 *    degrees (82 m of wall), each a pointed lancet 44 m wide and 78 m tall of leaded quasicrystal glass between two piers of violet
 *    lattice, in the rhythm of SYN_PATTERNS.glassPanes, each outlined in neon. It stands only where nothing else does: not over the first
 *    bend, where the nave's equalizer monoliths run on to s 3200 (the first bay starts 5 degrees after them), and a bay is left out whole
 *    wherever any channel (the nave and the crypt entering and leaving, the Mirror World, the Organ Pipes' plunge) passes through its
 *    footprint. What is left is an open arcade on the west and a wall of glass on the east, as the helix turns round it.
 *  - THE BELFRY, in the middle of the helix: a stout stone FOOT of eight bays (26 m round, up to y 34, under the Organ Pipes' flight over the
 *    middle, which passes at y 46 and more), a slim SHAFT of six (10.5 m round, to y 62, the middle 12 m clear of every channel at
 *    every height), an open lantern with four posts, a spire to y 98 and a BELL in the lantern. Both stages have small leaded windows. The
 *    bell swings once per two beats (a sway of 0.14 rad), the only thing in the piece that moves; geometry only, never light.
 *  - TWO STAINED-GLASS ARCHES, one over each veil (s 3200 and s 3380): a pair of legs outside the water, a pointed arch of neon over
 *    the lane at 27.5 m and more over the water, and a glass tympanum between the beam and the arch. The veil hangs from the beam.
 *  - FOUR LAMPS (violet, gold, cyan, magenta) on the four windows nearest the course light the water and the boat.
 *
 * THE RULES. Nothing solid is in any channel below 24 m over its water: the drum stands 9 m outside the water's edge and is cut by the
 * clearance index, the belfry is placed by it, and an arch whose legs would touch a channel is left out. Every window repeats no more
 * often than the registered pattern allows (a pass every 2.2 Hz at the helix's own turning rate, under the 2.5 Hz of the rule). The glass
 * is held under the WALL ceiling of the course (courseDmt: "towers, glass") and its pane colours differ in hue, not in light. Leads are never
 * thinner than a pixel, so a far window does not shimmer. No screen effect, no strobe, no text.
 *
 * CONTRACT with ride/index.ts: export `buildSynTower`, a SceneryModule (ctx) => void, and keep the name. The registry culls everything it
 * adds to ctx.root by distance as one piece (420 m from its bounding sphere).
 */
import * as THREE from 'three/webgpu';
import { PATTERN_TRAVEL_MPS } from '../../../../core/flashSafety';
import { lerp } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { dmtPixelNode } from '../../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { RIDE_ARC_CENTRES, RIDE_LANDMARKS, RIDE_RIDES } from '../../../layouts/ride/landmarks';
import type { BuildContext, SceneryModule } from '../../kit/types';
import {
  AttrGrid, SYN, courseMotion, depthHaze, neonNode, opaqueMaterial, paintSurface, synShared, trackPoint,
  type CourseMotion, type SynShared, type V3,
} from '../synKit';
import { PieceTubes, pieceFloorNode, pieceTubeMaterial } from './belly';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// ───────────────────────────── 1. numbers ─────────────────────────────

/** The ride this piece dresses (s 3038-3529). */
const BELL_RIDE = RIDE_RIDES.find((r) => r.id === 'bellTower')!;
/** The middle of the helix (world x, z) and its planar radius. */
export const TOWER_CENTRE = RIDE_ARC_CENTRES.bellTower;

/** The sea the tower stands in, and the top of the drum, y in metres. */
export const DRUM_BASE_Y = -6;
export const DRUM_TOP_Y = 84;
/** How far outside the helix's outer water edge the drum's wall stands, m. */
export const DRUM_GAP_M = 9;
/** One bay of the drum, in degrees of the circle: 42 degrees is 82 m of wall at the drum's radius (the registered pane rhythm is 64 m). */
export const BAY_PITCH_DEG = 42;
/** The first bay starts this many degrees past the last monolith of the nave's row (RIDE_LANDMARKS.monoliths.s1), turning with the helix. */
export const BAY_MONOLITH_PAD_DEG = 5;
/** A window of the drum: width m, the sill above the sea, and how tall the straight part of its lancet is (a share of its width). */
export const WINDOW_W = 44;
export const WINDOW_SILL_Y = 4;
export const SPRING_PER_W = 0.9;
/** How far a bay's footprint keeps from every channel's water (m) before it may stand. */
export const BAY_MARGIN_M = 2;

/**
 * The belfry: a stout stone FOOT of eight bays (up to y 34, 26 m round, under the Organ Pipes' flight over the middle of the helix,
 * which passes at y 46 and more), a slim SHAFT of six, an open lantern and a spire (y in metres above the sea).
 */
export const BELFRY = {
  foot: { y0: -10, y1: 34, r0: 26, r1: 24, bays: 8, w: 11, sill: 6 },
  shaft: { y0: 34, y1: 62, r0: 10.5, r1: 8.2, bays: 6, w: 4.4, sill: 40 },
  lantern: { y0: 62, y1: 74, radius: 6.4, posts: 4, postRadius: 0.6 },
  roof: { y0: 74, y1: 98, r0: 8.4, r1: 0.4 },
  /** The bell hangs from this height, and swings by this much (radians), once every two beats. */
  bell: { pivotY: 72.5, swing: 0.14, radius: 4.4, height: 5.9 },
} as const;
/**
 * How far the foot, and above it the shaft, stand out from the helix's middle (m): the Organ Pipes' plunge passes over the middle of the
 * helix at y 46-49 and 13 m from its axis at the nearest, so nothing above the foot is wider than the shaft.
 */
export const FOOT_MAX_RADIUS_M = BELFRY.foot.r0;
export const BELFRY_MAX_RADIUS_M = BELFRY.shaft.r0;

/**
 * The arches over the two veils: legs this far outside the water, springing and rise (m over the local water). The rise is more
 * than the arch's half span (about 28 m), so the two arcs of the arch meet in a point (a lancet): a smaller rise would make a
 * round arch whose two halves bulge past the apex.
 */
export const ARCH_LEG_OUTSIDE_M = 3.2;
export const ARCH_SPRING_H = 27.5;
export const ARCH_RISE_M = 34;
/** The veils the arches stand over. */
export const VEIL_LANDMARKS = [RIDE_LANDMARKS.veilTowerA, RIDE_LANDMARKS.veilTowerB] as const;

export const TOWER_HUE = 0.62;
/** The stone of the drum and the belfry keeps to deep violets and sapphires (hue 0.25 on the jewel wheel), so that the glass in it is the one thing with every colour. */
export const STONE_FAMILY: readonly [number, number] = [0.25, 0.14];
const BELL_HUE = 0.8;

// ───────────────────────────── 2. where the drum stands ─────────────────────────────

/** The angle (radians, from +x toward +z, as atan2(dz, dx)) of the helix's centre line at main distance s. */
export function helixAngle(ctx: BuildContext, s: number): number {
  const q = createTrackSample();
  ctx.spline.sampleAt(0, s, 0, q);
  return Math.atan2(q.cz - TOWER_CENTRE.z, q.cx - TOWER_CENTRE.x);
}

/** Radius of the drum: the helix's radius plus its widest half width over the ride, plus DRUM_GAP_M. */
export function drumRadius(ctx: BuildContext): number {
  const q = createTrackSample();
  let hw = 0;
  for (let s = BELL_RIDE.s0; s <= BELL_RIDE.s1; s += 10) {
    ctx.spline.sampleAt(0, s, 0, q);
    hw = Math.max(hw, q.halfWidth);
  }
  return TOWER_CENTRE.radius + hw + DRUM_GAP_M;
}

export interface DrumBay {
  index: number;
  /** Angle of the middle of the bay (radians). The helix turns toward falling angles. */
  angle: number;
  /** Half of the bay's angle, radians. */
  half: number;
  /** True when the bay stands; otherwise `reason` says which rule left it out. */
  built: boolean;
  reason: string;
}

export interface DrumPlan {
  radius: number;
  bays: DrumBay[];
}

/** The world point of the drum's wall at angle `a` (radians) and height y. */
export const drumPoint = (radius: number, a: number, y: number): V3 => [
  TOWER_CENTRE.x + Math.cos(a) * radius, y, TOWER_CENTRE.z + Math.sin(a) * radius,
];

/** The bays of the drum, in the order the helix turns past them; a bay is left out whole when any channel's volume touches its wall. */
export function planDrum(ctx: BuildContext, shared: SynShared): DrumPlan {
  const radius = drumRadius(ctx);
  const pitch = BAY_PITCH_DEG * DEG;
  // the first bay starts past the last monolith of the nave's rows, turning along with the helix (angle falls with s)
  const start = helixAngle(ctx, RIDE_LANDMARKS.monoliths.s1) - BAY_MONOLITH_PAD_DEG * DEG;
  const bays: DrumBay[] = [];
  const count = Math.floor(TAU / pitch);
  for (let k = 0; k < count; k++) {
    const angle = start - (k + 0.5) * pitch;
    let reason = '';
    for (let x = -pitch / 2; x <= pitch / 2 + 1e-9 && !reason; x += (2.5 / radius)) {
      const p = drumPoint(radius, angle + x, 0);
      if (shared.clear.columnBlocked(p[0], p[2], DRUM_BASE_Y, DRUM_TOP_Y, BAY_MARGIN_M)) reason = 'a channel passes through it';
    }
    bays.push({ index: k, angle, half: pitch / 2, built: reason === '', reason });
  }
  return { radius, bays };
}

/** The pass rate of the drum's windows at the helix's own turning rate, Hz (what a boat at the registered travel speed sees). */
export function drumPassHz(): number {
  return PATTERN_TRAVEL_MPS / TOWER_CENTRE.radius / (BAY_PITCH_DEG * DEG);
}

/** The pass rate of the belfry's windows, Hz. */
export function belfryPassHz(): number {
  return PATTERN_TRAVEL_MPS / TOWER_CENTRE.radius / (TAU / BELFRY.foot.bays);
}

// ───────────────────────────── 3. the glass ─────────────────────────────

/**
 * Stained glass and stone in one material. The geometry carries `aGlass` = [x m across the bay (0 in the middle), y m above the sill,
 * hue turns, W]: W > 0 is a lancet window W metres wide in the stone around it, W = 0 a panel of glass all over, W < 0 plain stone.
 * A lancet is straight to its springing (SPRING_PER_W x W) and a pointed arch above; it is bordered by lead, crossed by three
 * mullions and, every 12 m, a transom; its four lights differ in hue, not in light. The glass wears the quasicrystal of the
 * nave's lancets at the same tile and drift, blurred by speed, on the WALL ceiling (courseDmt: "towers, glass"), never the accent's:
 * these windows are the size of a hillside; the stone a lattice held at the wall's brightness floor.
 */
export function towerGlassMaterial(shared: SynShared, motion: CourseMotion): THREE.Material {
  const trip = shared.trip;
  const dmt = trip.dmt;
  const m = opaqueMaterial('syn:tower:glass', true);
  const a: Node = T.attribute('aGlass', 'vec4');
  m.colorNode = T.Fn(() => {
    const x = a.x;
    const y = a.y;
    const W = a.w;
    const half = W.mul(0.5);
    const spring = W.mul(SPRING_PER_W);
    // how far inside the opening a point is (m): the straight sides, then the pointed arch (two arcs of radius W), and the sill
    const centreX = T.select(x.greaterThanEqual(0), half.negate(), half);
    const archD = W.sub(T.length(T.vec2(x.sub(centreX), y.sub(spring))));
    const sideD = half.sub(T.abs(x));
    const inside = T.min(T.select(y.greaterThan(spring), archD, sideD), y);
    const isPanel = W.greaterThan(-0.5).and(W.lessThan(0.5));
    const isStone = W.lessThan(-0.5);
    const depth = T.select(isPanel, T.float(9), T.select(isStone, T.float(-1), inside));
    // metres of glass to a pixel: a line of lead is never thinner than one, so far windows do not shimmer in dotted lines
    const mpp = dmtPixelNode(T.vec2(x, y)).toVar();
    const lead = T.max(W.mul(0.025), 0.3).max(mpp.mul(1.3));
    // mullions (three), transoms (every 12 m)
    const mullion = T.min(T.abs(x), T.abs(T.abs(x).sub(half.mul(0.5))));
    const transom = T.abs(T.fract(y.div(12).add(0.5)).sub(0.5)).mul(12);
    const barred = T.min(mullion, transom).lessThan(lead.mul(0.5).max(mpp.mul(0.8))).and(isPanel.not());
    const px = T.max(dmtPixelNode(T.vec2(x, y).div(2.3)), motion.blur.div(2.3)).toVar();
    const stonePx = T.max(dmtPixelNode(T.vec2(x, y).div(9)), motion.blur.div(9)).toVar();
    // the four lights of a lancet (and the courses of a panel) differ in hue: neighbours differ in colour, not in light
    const light = T.floor(x.add(half.max(6)).div(half.max(6).mul(0.5))).mul(0.21).add(T.floor(y.div(12)).mul(0.13));
    const color = T.vec3(0).toVar();
    T.If(depth.greaterThan(lead).and(barred.not()), () => {
      const p = T.vec2(x.div(2.3), y.div(2.3).sub(dmt.a.x.mul(0.3)));
      color.assign(paintSurface(shared, 'quasicrystal', p, px, { hue: a.z.add(light), level: 0.95, glow: 0.3 }));
    }).ElseIf(depth.greaterThan(0), () => {
      // the lead and the mullions: a deep indigo
      color.assign(pieceFloorNode(shared, a.z.add(0.62)).mul(0.55));
    }).Else(() => {
      const p = T.vec2(x.div(9), y.div(9).sub(dmt.a.x.mul(0.1)));
      const stone = paintSurface(shared, 'lattice', p, stonePx, { hue: a.z.add(0.5), level: 0.85, palette: T.vec2(STONE_FAMILY[0], STONE_FAMILY[1]) });
      color.assign(T.max(stone, pieceFloorNode(shared, T.float(STONE_FAMILY[0]))));
    });
    return T.vec4(depthHaze(shared, color, 260, 760, 0.3), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** One bell: a lathe of a bell's profile, `aNeon` = [arc m, across -1..1, hue] like the tubes; it swings about its yoke. */
export function bellMaterial(shared: SynShared, pivot: Readonly<V3>): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:tower:bell', true);
  const a: Node = T.attribute('aNeon', 'vec3');
  // one swing every two beats, geometry only: the whole bell turns about the horizontal axis through its yoke
  const angle = T.sin(trip.uSongBeat.mul(Math.PI)).mul(BELFRY.bell.swing);
  const c = T.cos(angle);
  const s = T.sin(angle);
  const p: Node = T.positionLocal;
  const dx = p.x.sub(pivot[0]);
  const dy = p.y.sub(pivot[1]);
  m.positionNode = T.vec3(c.mul(dx).sub(s.mul(dy)).add(pivot[0]), s.mul(dx).add(c.mul(dy)).add(pivot[1]), p.z);
  m.colorNode = T.Fn(() => {
    const band = T.smoothstep(0.35, 0.5, T.abs(T.fract(a.x.div(0.9)).sub(0.5))).mul(0.25).add(0.75);
    return T.vec4(neonNode(trip, a.z).mul(band), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 4. geometry ─────────────────────────────

/** One bay of the drum as quads along its wall: 6 m of wall a column, two rows (the mask is per pixel). */
function drumBay(grid: AttrGrid, radius: number, bay: DrumBay, hue: number): void {
  const arcM = bay.half * 2 * radius;
  const cols = Math.max(2, Math.ceil(arcM / 6));
  grid.grid(2, cols + 1, (r, c, out) => {
    const x = (c / cols - 0.5) * arcM;
    const y = r === 0 ? DRUM_BASE_Y : DRUM_TOP_Y;
    const p = drumPoint(radius, bay.angle + x / radius, y);
    out[0] = p[0];
    out[1] = p[1];
    out[2] = p[2];
    return [x, y - WINDOW_SILL_Y, hue, WINDOW_W];
  });
}

/** The outline of one bay's lancet as a neon path just in front of the wall (inside the drum): sill, sides, springing, both arcs. */
export function lancetOutline(radius: number, bay: DrumBay): V3[] {
  const half = WINDOW_W / 2;
  const spring = WINDOW_W * SPRING_PER_W;
  const inward = radius - 0.35;
  const at = (x: number, y: number): V3 => drumPoint(inward, bay.angle + x / radius, WINDOW_SILL_Y + y);
  // the sill follows the wall (a chord across 44 m would sag 2 m inside it), then the right side up to the springing
  const out: V3[] = [];
  const sill = 8;
  for (let i = 0; i <= sill; i++) out.push(at(-half + (WINDOW_W * i) / sill, 0));
  out.push(at(half, spring));
  // the right arc is centred on the left springing point with radius W (60 degrees up to the apex); the left arc mirrors it
  const steps = 14;
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * (Math.PI / 3);
    out.push(at(-half + WINDOW_W * Math.cos(t), spring + WINDOW_W * Math.sin(t)));
  }
  for (let i = steps - 1; i >= 0; i--) {
    const t = (i / steps) * (Math.PI / 3);
    out.push(at(half - WINDOW_W * Math.cos(t), spring + WINDOW_W * Math.sin(t)));
  }
  out.push(at(-half, 0));
  return out;
}

/** A ring of `n` points (a circle round the tower's axis) at height y. */
function ring(radius: number, y: number, n: number): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) out.push(drumPoint(radius, (i / n) * TAU, y));
  return out;
}

/** One stage of the belfry as quads: `bays` bays round the axis, each `cols` columns, two rows, the window mask per pixel. */
function stage(
  grid: AttrGrid, spec: { y0: number; y1: number; r0: number; r1: number; bays: number; w: number; sill: number }, hue: number,
): void {
  const cols = 6;
  for (let k = 0; k < spec.bays; k++) {
    const centre = ((k + 0.5) / spec.bays) * TAU;
    grid.grid(2, cols + 1, (r, c, out) => {
      const a = centre + (c / cols - 0.5) * (TAU / spec.bays);
      const y = r === 0 ? spec.y0 : spec.y1;
      const radius = r === 0 ? spec.r0 : spec.r1;
      const p = drumPoint(radius, a, y);
      out[0] = p[0];
      out[1] = p[1];
      out[2] = p[2];
      return [(c / cols - 0.5) * (TAU / spec.bays) * radius, y - spec.sill, hue + k * 0.17, spec.w];
    });
  }
}

/** The pointed roof of the belfry: a cone of plain stone (W below zero). */
function roof(grid: AttrGrid, hue: number): void {
  const cols = 24;
  const r = BELFRY.roof;
  grid.grid(2, cols + 1, (row, c, out) => {
    const p = drumPoint(row === 0 ? r.r0 : r.r1, (c / cols) * TAU, row === 0 ? r.y0 : r.y1);
    out[0] = p[0];
    out[1] = p[1];
    out[2] = p[2];
    return [0, 0, hue, -1];
  });
}

/** The bell: a lathe of the profile of a bell around the axis, hung under its yoke. */
export function bellGeometry(detail: number): THREE.BufferGeometry {
  const b = BELFRY.bell;
  // (radius share, height share) from the lip up to the crown
  const profile: ReadonlyArray<readonly [number, number]> = [
    [1, 0], [0.93, 0.15], [0.77, 0.41], [0.55, 0.64], [0.34, 0.81], [0.14, 0.93], [0.06, 1],
  ];
  const sides = Math.max(10, Math.round(22 * detail));
  const top = BELFRY.bell.pivotY - 1;
  const base = top - b.height;
  const pos: number[] = [];
  const neon: number[] = [];
  const index: number[] = [];
  let arc = 0;
  profile.forEach(([rs, hs], i) => {
    if (i > 0) arc += Math.hypot((rs - profile[i - 1]![0]) * b.radius, (hs - profile[i - 1]![1]) * b.height);
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * TAU;
      pos.push(TOWER_CENTRE.x + Math.cos(a) * rs * b.radius, base + hs * b.height, TOWER_CENTRE.z + Math.sin(a) * rs * b.radius);
      neon.push(arc, Math.sin(a), BELL_HUE);
    }
  });
  for (let i = 0; i + 1 < profile.length; i++) {
    for (let j = 0; j < sides; j++) {
      const j1 = (j + 1) % sides;
      const a = i * sides + j;
      const bb = i * sides + j1;
      const c = (i + 1) * sides + j;
      const d = (i + 1) * sides + j1;
      index.push(a, c, bb, bb, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aNeon', new THREE.Float32BufferAttribute(neon, 3));
  g.setIndex(index);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── 5. the arches over the veils ─────────────────────────────

export interface VeilArch {
  /** Main distance of the veil it stands over, and the lateral offset of each leg (+ right), m. */
  s: number;
  legU: number;
  /** The arch's points over the right half, apex to springing: [u, h over the water of that u]; mirror them for the left. */
  half: Array<readonly [u: number, h: number]>;
  /** False when a leg would touch a channel's volume. */
  fits: boolean;
}

/** The right half of a pointed arch of half span `legU` springing at ARCH_SPRING_H and rising ARCH_RISE_M: points from the apex out. */
export function archHalf(legU: number, steps = 14): Array<readonly [number, number]> {
  // the arc's centre sits at u = -c, springing height; r = legU + c; the apex rise is sqrt(r^2 - c^2)
  const c = (ARCH_RISE_M * ARCH_RISE_M - legU * legU) / (2 * legU);
  const r = legU + c;
  const phiEnd = Math.atan2(ARCH_RISE_M, c);
  const out: Array<readonly [number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const phi = phiEnd * (1 - i / steps);
    out.push([-c + r * Math.cos(phi), ARCH_SPRING_H + r * Math.sin(phi)]);
  }
  return out;
}

/** The glass of an arch stops this far under the arch's own line (its neon tube covers the edge), m. */
export const TYMPANUM_GAP_M = 0.9;

/** The height over the water of an arch (the half `archHalf` listed, apex first) at lateral offset u (either side), m. */
export function archHeightAt(half: ReadonlyArray<readonly [number, number]>, u: number): number {
  const au = Math.abs(u);
  if (au <= half[0]![0]) return half[0]![1];
  for (let i = 0; i + 1 < half.length; i++) {
    const p = half[i]!;
    const q = half[i + 1]!;
    if (au >= p[0] && au <= q[0]) return lerp(p[1], q[1], (au - p[0]) / Math.max(1e-6, q[0] - p[0]));
  }
  return half[half.length - 1]![1];
}

/** The two arches over the veils of the tower, each checked against every channel (a frame that would stand in one is `fits: false`). */
export function planArches(ctx: BuildContext, shared: SynShared): VeilArch[] {
  return VEIL_LANDMARKS.map((mark) => {
    const hw = trackPoint(ctx, 0, mark.s, 0, 0).halfWidth;
    const legU = hw + ARCH_LEG_OUTSIDE_M;
    const half = archHalf(legU);
    let fits = true;
    for (const side of [-1, 1] as const) {
      // both legs from the sea to the springing, and the whole arch, clear of every channel by the tube's own thickness
      for (let h = -6; h <= ARCH_SPRING_H; h += 3) {
        const p = trackPoint(ctx, 0, mark.s, side * legU, h);
        if (shared.clear.blocked(p.x, p.y, p.z, PIECE_ARCH_MARGIN_M)) fits = false;
      }
      for (const [u, h] of half) {
        const p = trackPoint(ctx, 0, mark.s, side * u, h);
        if (shared.clear.blocked(p.x, p.y, p.z, PIECE_ARCH_MARGIN_M)) fits = false;
      }
    }
    return { s: mark.s, legU, half, fits };
  });
}

const PIECE_ARCH_MARGIN_M = 1.2;
/** Radius of an arch's neon tube and of its legs, m. */
export const ARCH_TUBE_R = 0.8;

// ───────────────────────────── 6. the set piece ─────────────────────────────

export const buildSynTower: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const motion = courseMotion(ctx, shared);
  const grid = new AttrGrid([['aGlass', 4]]);
  const tubes = new PieceTubes();

  // the drum: one quad strip a bay, and the outline of each lancet in neon
  const plan = planDrum(ctx, shared);
  const lit: Array<{ bay: DrumBay; hue: number }> = [];
  for (const bay of plan.bays) {
    if (!bay.built) continue;
    const hue = TOWER_HUE + bay.index * 0.19;
    drumBay(grid, plan.radius, bay, hue);
    tubes.add(lancetOutline(plan.radius, bay), [0.45], hue + 0.5);
    lit.push({ bay, hue });
  }

  // the belfry
  stage(grid, BELFRY.foot, TOWER_HUE + 0.3);
  stage(grid, BELFRY.shaft, TOWER_HUE + 0.45);
  roof(grid, TOWER_HUE + 0.1);
  const lantern = BELFRY.lantern;
  for (let k = 0; k < lantern.posts; k++) {
    const a = ((k + 0.5) / lantern.posts) * TAU;
    tubes.add(
      [drumPoint(lantern.radius, a, lantern.y0), drumPoint(lantern.radius, a, lantern.y1)], [lantern.postRadius], TOWER_HUE + 0.6 + k * 0.05,
    );
  }
  tubes.add(ring(lantern.radius, lantern.y0, 24), [0.5], TOWER_HUE + 0.2);
  tubes.add(ring(lantern.radius, lantern.y1, 24), [0.5], TOWER_HUE + 0.2);
  tubes.add(ring(BELFRY.foot.r1, BELFRY.foot.y1, 32), [0.5], TOWER_HUE + 0.8);
  tubes.add(ring(BELFRY.shaft.r1, BELFRY.shaft.y1, 24), [0.4], TOWER_HUE + 0.8);

  // the arches over the veils: neon legs and arch, and a glass tympanum in the arch above the beam
  for (const arch of planArches(ctx, shared)) {
    if (!arch.fits) continue;
    const hue = TOWER_HUE + 0.35;
    for (const side of [-1, 1] as const) {
      const leg: V3[] = [];
      const radii: number[] = [];
      for (let h = -6; h <= ARCH_SPRING_H; h += 3) {
        const p = trackPoint(ctx, 0, arch.s, side * arch.legU, h);
        leg.push([p.x, p.y, p.z]);
        radii.push(ARCH_TUBE_R);
      }
      const curve: V3[] = [...arch.half].reverse().map(([u, h]) => {
        const p = trackPoint(ctx, 0, arch.s, side * u, h);
        return [p.x, p.y, p.z] as V3;
      });
      // the leg continues into the arch, which runs from the springing to the apex
      tubes.add([...leg, ...curve.slice(1)], [...radii, ...curve.slice(1).map(() => ARCH_TUBE_R)], hue);
    }
    // the tympanum: glass between the beam (springing height) and the arch, a column every 3.5 m
    const cols = 16;
    const L = arch.legU;
    grid.grid(2, cols + 1, (r, c, out) => {
      const u = -L + (2 * L * c) / cols;
      const h = r === 0 ? ARCH_SPRING_H : Math.max(ARCH_SPRING_H + 0.5, archHeightAt(arch.half, u) - TYMPANUM_GAP_M);
      const p = trackPoint(ctx, 0, arch.s, u, h);
      out[0] = p.x;
      out[1] = p.y;
      out[2] = p.z;
      return [u, h - ARCH_SPRING_H, hue + 0.2, 0];
    });
  }

  const glass = grid.build();
  if (glass) shared.addMesh(ctx, new THREE.Mesh(glass, shared.own(towerGlassMaterial(shared, motion))), 'syn:tower:glass');
  const neon = tubes.build();
  if (neon) shared.addMesh(ctx, new THREE.Mesh(neon, shared.own(pieceTubeMaterial(shared, 'syn:tower:neon'))), 'syn:tower:neon');

  // the bell, hung in the lantern
  const pivot: V3 = [TOWER_CENTRE.x, BELFRY.bell.pivotY, TOWER_CENTRE.z];
  shared.addMesh(ctx, new THREE.Mesh(bellGeometry(ctx.q.detail), shared.own(bellMaterial(shared, pivot))), 'syn:tower:bell');

  // four lamps of coloured light on the four windows nearest the course
  const colours = [SYN.violet, SYN.gold, SYN.cyan, SYN.magenta];
  lit.forEach(({ bay }, i) => {
    const p = drumPoint(plan.radius - 12, bay.angle, 22);
    ctx.lights.add({ x: p[0], y: p[1], z: p[2], color: colours[i % colours.length]!, intensity: 1800, distance: 110 });
  });
};
