/**
 * SECRET A, THE RABBIT HOLE: the room (design section 3.1, A).
 *
 * Branch 1 (found by its secret id 'rabbit-hole'), 473 m, half width 11, water from y 38 down to about 9 at up to 25 degrees.
 * It leaves the outer (right) wall at the top of the Lotus Lift, doorway s 455-540, behind a cracked parapet panel that a spiral
 * pocket watch is painted on (the barricade RIDE_ROUTE_ITEMS.destructibles[0]; neon/destructibles draws it), falls down the
 * OUTSIDE of the lift through floating clocks and rejoins the half-pipe at s 866. The terrain leaves its first 170 m open
 * (SYNESTHESIA_OMIT_RANGES): it is a flume in the sky, and this file is what makes that read as a ride.
 *
 * WHAT THIS BUILDS (everything stands outside every channel's clear volume; nothing is a screen effect; nothing strobes)
 *
 *  THE TELL ON THE MAIN LOOP, readable from the Lotus Lift's first bend, 150 m and more before the commit point:
 *   - Giant toadstools grow up out of the sea beside the lift's outer wall, one every 56 m, from 204 m to 36 m before the panel,
 *     their caps 9 m over the water's edge: the stepping stones of a neon rabbit that LEADS YOU. It sits on the first cap until
 *     you are within 120 m of the next one, hops to it along the wall (56 m in 0.55 s, never more than two hops a second), and so
 *     on, always ahead of the camera. At the last cap, when you are 70 m from the panel, it leaps INTO the panel, forward along the
 *     wall first and in only at the end, shrinking as it goes (it dives into the crack), and is gone until the next lap. With no
 *     race on screen (a menu, a test) a boat's pass is simulated, so the rabbit still runs its loop. It is the one thing in this
 *     room that travels (RabbitHopper, a pure state machine that tests drive). Its mesh moves by its own matrix, so it is marked
 *     `budgetIgnore` (the room's region would be read as local to it) and gates itself by the camera's distance.
 *   - The panel is lit by a steady gold lamp while every other lamp of the room swells with the beat: a fake wall does not breathe.
 *   - A lotus mark floats over the second cap: ten petals, the one that is this secret's petal lit (clue language, design 5.1:
 *     the petal the counter lotus in the lagoon lights once the route has been found).
 *   - Stray notes: a double stream of tiny motes along the wall, 12 m apart (SYN_PATTERNS.notes), each gliding one step toward the
 *     doorway every three seconds; the stream stops where the route's own footprint begins.
 *
 *  THE FLUME (route s 0 to the end of the terrain's omit range): an enamel curb 2.2 m high on both sides with a hot lip, lit
 *  like the other rims; kit.buildRims lights both water edges for the rest of the route. Every neon part is unlit, burns white at
 *  its edge and a little deeper in the middle (a fresnel rim on the vertex normals), under the course's accent ceiling.
 *
 *  THE CLOCKS: five giant clocks 64 m apart (SYN_PATTERNS.clockFaces), one of them a hoop you drive under (its lowest point 26 m
 *  over the water). A clock stands on the side CLOCK_SPECS asks for, or on the other where a neighbouring channel (the lift
 *  beside the route's first 150 m, the half-pipe beside its end) leaves no room: today that puts all four side clocks on the
 *  right. Gold rims, a spiral dial (DMT 'tunnel'), twelve ticks and two hands that step once a beat. Pocket watches carry a
 *  crown and a bow. Each faces back down the route toward the oncoming boat.
 *
 *  THE TOADSTOOL GLOWS: giant toadstools beside the flume, four clusters 56 m apart (offset from the clocks), steady neon with a
 *  stem that fades into the sea, a glowing underside and white spots; three point lights that swell a little with the beat.
 *
 * CONTRACT with interiors/index.ts: export `buildRabbitInterior` with this signature, and keep the name. The registry gives it
 * the room (RoomInfo) and culls everything it adds to ctx.root by distance as one room. The fairness contract holds: nothing
 * stands in a channel below 24 m over the water (every placement is checked with shared.clear at build), the water is never
 * covered, the room is lit steadily and at least as brightly as the river, no strobe (clocks 64 m apart, notes 12 m apart and
 * tiny, a hand steps at most once a beat), no overlay, no text.
 */
import * as THREE from 'three/webgpu';
import { clamp, lerp, smoothstep, wrapDelta } from '../../../../core/math';
import { createTrackSample, type DestructibleDef } from '../../../../core/types';
import { worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode } from '../../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { RIDE_ROUTE_DEFS } from '../../../layouts/ride/routes';
import type { BuildContext, DynamicPart, TrackFrame } from '../../kit/types';
import {
  AttrGrid, CLEAR_H, MAX_MARGIN, SYN, SYN_PATTERNS, additiveMaterial, beatSwellOf, courseMotion, depthHaze, distanceFade,
  neonNode, opaqueMaterial, paintSurface, span, type CourseMotion, type SynShared,
} from '../synKit';
import { isOmittedRow } from '../terrainStyle';
import { buildRims, roomLights, sigilPetalLit, type InteriorBuilder, type RoomInfo } from './kit';

const TAU = Math.PI * 2;

/** The jewel wheel of the DMT palette in turns (palette.ts DMT_JEWELS: ten keys, one every 0.1). */
export const JEWEL = {
  ruby: 0, magenta: 0.1, violet: 0.2, sapphire: 0.3, azure: 0.4, turquoise: 0.5, emerald: 0.6, lime: 0.7, gold: 0.8,
  vermilion: 0.9,
} as const;

// ───────────────────────────── 1. numbers ─────────────────────────────

/** Where the toadstool stepping stones stand: metres before the panel (its main-loop distance), farthest first. */
export const LANE_BEFORE_PANEL_M: readonly number[] = [204, 148, 92, 36];
/** Centre of a stepping stone's cap beyond the water edge, m, and the cap's radius, m. */
export const LANE_OUT_M = 7;
export const LANE_CAP_R = 4.6;
/** The height of a cap's standing surface over the water at the edge, m: about eye level of the chase camera, so the rabbit stands against the sky. */
export const LANE_CAP_TOP_M = 9;
/** Height of a cap's dome over its underside, as a share of its radius. */
export const CAP_DOME = 0.6;
/** Where every stem starts, m (under the sea, so the water hides its foot). */
export const STEM_FOOT_Y = -2;

/** A model metre of the rabbit is this many metres in the world: it stands 11.5 m tall with its ears. */
export const RABBIT_SCALE = 2.8;
/** The rabbit stays this far ahead of the camera, m. */
export const RABBIT_LEAD_M = 120;
/** A hop between two caps: seconds and apex over the chord, m (at most 1.8 hops a second). */
export const HOP_S = 0.55;
export const HOP_H = 6;
/** The last leap, into the panel: seconds, apex, and the camera's distance from the panel at which it starts. */
export const LEAP_S = 0.6;
export const LEAP_H = 4.5;
export const DIVE_AT_M = 70;
/** The rabbit's pass is on while the camera is between this far before the first cap and this far past the panel, m. */
export const ACTIVE_BEFORE_M = 160;
export const ACTIVE_PAST_M = 420;
/** Seconds the rabbit takes to grow in when its pass starts. */
export const GROW_S = 0.4;
/** The simulated pass of a boat when no race is on screen: speed m/s and the length of its loop, s. */
export const SIM_SPEED_MPS = 58;
export const SIM_LOOP_S = 8;
/** Nothing in the room is updated when the camera is farther than this from its heart, m. */
export const ROOM_ACTIVE_M = 900;

/** A giant clock: route s, side (-1 left, 0 a hoop over the water, +1 right), radius, height of its centre over the water. */
export interface ClockSpec {
  readonly s: number; readonly side: -1 | 0 | 1; readonly radius: number; readonly h: number; readonly pocket: boolean;
  readonly hue: number;
}
export const CLOCK_SPECS: readonly ClockSpec[] = [
  { s: 60, side: 1, radius: 7, h: 11, pocket: true, hue: JEWEL.gold },
  { s: 124, side: -1, radius: 8, h: 17, pocket: false, hue: JEWEL.magenta },
  { s: 188, side: 0, radius: 7, h: 0, pocket: false, hue: JEWEL.azure },
  { s: 252, side: 1, radius: 6.5, h: 9, pocket: true, hue: JEWEL.lime },
  { s: 316, side: -1, radius: 7.5, h: 14, pocket: false, hue: JEWEL.violet },
];
/** How far a clock stands from the channel's footprint at least, m. */
const CLOCK_GAP_M = 5;
/** A clock's face turns this far from facing straight back down the route toward the channel, radians. */
const CLOCK_TOE_IN = 0.6;
/** The lowest a hoop clock comes over its water: the clear volume and two metres more. */
export const HOOP_CLEAR_M = CLEAR_H + 2;

/** Clusters of toadstools beside the flume (route s), and how far out their near and far members stand from the edge. */
export const FOREST_S: readonly number[] = [92, 148, 204, 268];
export const FOREST_NEAR_OUT_M = 9;
export const FOREST_FAR_OUT_M = 19;

/** The lotus mark: the cap it floats over, how far over the cap (clear of the rabbit's ears), its radius and petals. */
export const SIGIL_STONE = 1;
export const SIGIL_LIFT_M = 18;
export const SIGIL_R = 5;
export const SIGIL_PETALS = 10;

/** Notes: spacing is the registered pattern's; seconds a drift takes; where the streams start and end before the panel, m. */
export const NOTE_SPACING_M = SYN_PATTERNS.notes.periodM;
export const NOTE_DRIFT_S = 3;
export const NOTE_FIRST_BEFORE_PANEL_M = 150;
export const NOTE_LAST_BEFORE_PANEL_M = 10;
/** Hand steps: every beat the minute hand moves 1/16 of a turn in the first HAND_STEP_BEAT of the beat. */
export const HAND_STEP_TURNS = 1 / 16;
export const HAND_STEP_BEAT = 0.28;

/** Height of the open flume's curb over the water edge, m. */
export const CURB_HEIGHT_M = 2.2;

// ───────────────────────────── 2. the plan ─────────────────────────────

export interface Stone {
  /** Main-loop distance of the cap's centre. */
  s: number;
  /** The cap's standing surface, where the rabbit's feet are. */
  x: number; y: number; z: number;
  /** Yaw of the rabbit standing on it (the model's +Z along the direction of travel). */
  yaw: number;
  capR: number;
  /** World y of the stem's foot and of the cap's underside. */
  stemY: number; capBaseY: number;
  /** How far beyond the water's edge the cap's centre stands, m. */
  out: number;
  /** Waypoints (x, z pairs, evenly spaced in time) of the hop to the NEXT stone, along the wall: the chord of a bend would cut the water. */
  legs?: number[];
}

export interface Toadstool {
  x: number; z: number;
  /** World y of the stem's foot and of the cap's underside; the cap's radius; the stem's top radius. */
  baseY: number; capBaseY: number; capR: number; stemR: number;
  hue: number;
  /** The route distance it belongs to (a stepping stone: the main-loop distance). */
  s: number;
}

export interface ClockPlan {
  s: number; side: -1 | 0 | 1; radius: number; pocket: boolean; hue: number;
  /** Centre of the face. */
  x: number; y: number; z: number;
  /** The face's unit normal (horizontal: back down the route and in toward the channel). */
  nx: number; nz: number;
  /** How many beats this clock's time is ahead of the song. */
  phase: number;
}

export interface MotePlan {
  x: number; y: number; z: number;
  /** One drift: where the mote glides to over NOTE_DRIFT_S. */
  dx: number; dy: number; dz: number;
  phase: number; hue: number;
  s: number;
}

export interface SigilPlan {
  x: number; y: number; z: number;
  /** Unit normal of the mark (horizontal, facing the oncoming boat). */
  nx: number; nz: number;
  radius: number;
  /** The petal that is lit. */
  petal: number;
}

export interface RabbitPlan {
  /** Where the leap ends: the top of the panel, a barricade in the doorway of the main loop, and the leap's waypoints. */
  panel: { x: number; y: number; z: number; s: number; u: number; legs?: number[] };
  lane: Stone[];
  forest: Toadstool[];
  clocks: ClockPlan[];
  motes: MotePlan[];
  sigil: SigilPlan | null;
  /** The flume's curb runs from the start of the route to here: the end of the terrain's omit range. */
  curbEndS: number;
  /** A point in the heart of the room (a camera nearer than ROOM_ACTIVE_M of it runs the animation). */
  centre: { x: number; y: number; z: number };
}

/** The panel of `room`'s doorway: the barricade on the parent branch inside the window, on the doorway's side. */
export function panelOf(ctx: BuildContext, room: RoomInfo): DestructibleDef | null {
  const [s0, s1, side] = room.door;
  let best: DestructibleDef | null = null;
  for (const d of ctx.layout.destructibles) {
    if (d.branch !== room.parent || d.s < s0 - 4 || d.s > s1 + 4 || Math.sign(d.u) !== side) continue;
    if (!best || d.s < best.s) best = d;
  }
  return best;
}

const frameOf = (ctx: BuildContext, branch: number, s: number, u: number, h: number): TrackFrame =>
  ctx.frame(branch, s, u, h, {} as TrackFrame);

const unit2 = (x: number, z: number): [number, number] => {
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
};

/** Waypoints along a hop or the leap, from one end to the other. */
const LEG_POINTS = 8;

/** The stepping stones: toadstool caps beside the doorway's wall, 56 m apart, the last 36 m before the panel. */
function planLane(ctx: BuildContext, shared: SynShared, room: RoomInfo, panelS: number): Stone[] {
  const side = room.door[2];
  const out: Stone[] = [];
  for (const before of LANE_BEFORE_PANEL_M) {
    const s = panelS - before;
    const hw = frameOf(ctx, room.parent, s, 0, 0).halfWidth;
    for (let extra = 0; extra <= 3; extra++) {
      const f = frameOf(ctx, room.parent, s, side * (hw + LANE_OUT_M + extra * 2.5), 0);
      const capTop = f.y + LANE_CAP_TOP_M;
      if (shared.clear.columnBlocked(f.x, f.z, STEM_FOOT_Y, capTop + 0.5, LANE_CAP_R + 1.5)) continue;
      out.push({
        s, x: f.x, y: capTop, z: f.z, yaw: Math.atan2(f.tx, f.tz), capR: LANE_CAP_R, stemY: STEM_FOOT_Y,
        capBaseY: capTop - LANE_CAP_R * CAP_DOME, out: LANE_OUT_M + extra * 2.5,
      });
      break;
    }
  }
  // the hop to the next cap follows the wall, at the lateral offset of the two caps, not the chord between them
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i]!;
    const b = out[i + 1]!;
    const legs: number[] = [];
    for (let j = 0; j <= LEG_POINTS; j++) {
      const k = j / LEG_POINTS;
      const s = lerp(a.s, b.s, k);
      const f = frameOf(ctx, room.parent, s, side * (frameOf(ctx, room.parent, s, 0, 0).halfWidth + lerp(a.out, b.out, k)), 0);
      legs.push(f.x, f.z);
    }
    a.legs = legs;
  }
  return out;
}

/** The leap's waypoints from the last cap to the panel: forward along the wall first, in toward the panel only at the end. */
function planLeap(ctx: BuildContext, room: RoomInfo, last: Stone, panelS: number, panelU: number): number[] {
  const side = room.door[2];
  const u0 = side * (frameOf(ctx, room.parent, last.s, 0, 0).halfWidth + last.out);
  const legs: number[] = [];
  for (let j = 0; j <= LEG_POINTS; j++) {
    const k = j / LEG_POINTS;
    const f = frameOf(ctx, room.parent, lerp(last.s, panelS, k), lerp(u0, panelU, k * k * k), 0);
    legs.push(f.x, f.z);
  }
  return legs;
}

/** Giant toadstools beside the flume: a near and a far one on each side of four clusters. */
function planForest(ctx: BuildContext, shared: SynShared, room: RoomInfo): Toadstool[] {
  const rng = ctx.rng('rabbit:forest');
  const hues = [JEWEL.magenta, JEWEL.azure, JEWEL.lime, JEWEL.vermilion, JEWEL.violet, JEWEL.gold, JEWEL.turquoise];
  const out: Toadstool[] = [];
  let pick = 0;
  for (const s of FOREST_S) {
    for (const side of [-1, 1] as const) {
      for (const far of [false, true]) {
        // the far ones give way at low quality
        if (far && ctx.q.density < 0.5) continue;
        const capR = far ? 2.4 + rng() * 1.1 : 4.2 + rng() * 1.6;
        const along = (rng() - 0.5) * 14;
        const lift = far ? -3 + rng() * 5 : 0.5 + rng() * 6;
        const wobble = rng() * 3;
        const hw = frameOf(ctx, room.branch, s + along, 0, 0).halfWidth;
        for (let extra = 0; extra <= 4; extra++) {
          const out0 = (far ? FOREST_FAR_OUT_M : FOREST_NEAR_OUT_M) + capR * 0.3 + wobble + extra * 3;
          const f = frameOf(ctx, room.branch, s + along, side * (hw + out0), 0);
          const capBaseY = f.y + lift;
          if (capBaseY - STEM_FOOT_Y < 9) break;
          if (shared.clear.columnBlocked(f.x, f.z, STEM_FOOT_Y, capBaseY + capR * CAP_DOME, capR + 2)) continue;
          out.push({
            x: f.x, z: f.z, baseY: STEM_FOOT_Y, capBaseY, capR, stemR: capR * (far ? 0.26 : 0.3), hue: hues[pick++ % hues.length]!, s,
          });
          break;
        }
      }
    }
  }
  return out;
}

/**
 * The giant clocks. A face stands upright, turned back toward the oncoming boat and a little in toward the channel. A clock
 * that cannot stand on its side (the lift is close by on the left of the first ones) stands on the other.
 */
function planClocks(ctx: BuildContext, shared: SynShared, room: RoomInfo): ClockPlan[] {
  const out: ClockPlan[] = [];
  CLOCK_SPECS.forEach((spec, index) => {
    const mid = frameOf(ctx, room.branch, spec.s, 0, 0);
    const [tx, tz] = unit2(mid.tx, mid.tz);
    const sides: ReadonlyArray<-1 | 0 | 1> = spec.side === 0 ? [0] : [spec.side, spec.side === 1 ? -1 : 1];
    for (const side of sides) {
      for (let extra = 0; extra <= 6; extra++) {
        // a hoop: its lowest point clears the whole clear volume, higher where the bank asks for it
        const lateral = side === 0 ? 0 : side * (mid.halfWidth + spec.radius + CLOCK_GAP_M + extra * 3);
        const y = side === 0 ? mid.y + HOOP_CLEAR_M + spec.radius + extra * 2 : mid.y + spec.h;
        const f = frameOf(ctx, room.branch, spec.s, lateral, 0);
        if (!shared.clear.airClear(f.x, y - spec.radius, f.z, spec.radius, 2)) continue;
        // toe in: the face looks back down the route and across at the channel
        const [nx, nz] = side === 0
          ? [-tx, -tz]
          : unit2(-tx * Math.cos(CLOCK_TOE_IN) - f.rx * side * Math.sin(CLOCK_TOE_IN), -tz * Math.cos(CLOCK_TOE_IN) - f.rz * side * Math.sin(CLOCK_TOE_IN));
        out.push({
          s: spec.s, side, radius: spec.radius, pocket: spec.pocket, hue: spec.hue, x: f.x, y, z: f.z, nx: nx!, nz: nz!,
          phase: index * 3.7,
        });
        return;
      }
    }
  });
  return out;
}

/** Two streams of notes along the wall, NOTE_SPACING_M apart, drifting forward toward the doorway. */
function planNotes(ctx: BuildContext, shared: SynShared, room: RoomInfo, panelS: number): MotePlan[] {
  const side = room.door[2];
  const out: MotePlan[] = [];
  const streams: ReadonlyArray<{ out: number; lift: number; offset: number; hue: number }> = [
    { out: 1.8, lift: 1.7, offset: 0, hue: JEWEL.gold },
    { out: 3.6, lift: 3.4, offset: NOTE_SPACING_M / 2, hue: JEWEL.lime },
  ];
  const keep = Math.max(0.4, ctx.q.density);
  const at = (s: number, stream: { out: number; lift: number }): TrackFrame =>
    frameOf(ctx, room.parent, s, side * (frameOf(ctx, room.parent, s, 0, 0).halfWidth + stream.out), stream.lift);
  for (const stream of streams) {
    const last = panelS - NOTE_LAST_BEFORE_PANEL_M;
    let i = 0;
    for (let s = panelS - NOTE_FIRST_BEFORE_PANEL_M + stream.offset; s <= last; s += NOTE_SPACING_M, i++) {
      // low quality keeps a thinner stream, the same ones every time
      if (keep < 1 && (i * 0.618) % 1 >= keep) continue;
      const here = at(s, stream);
      const mid = at(s + NOTE_SPACING_M / 2, stream);
      const next = at(s + NOTE_SPACING_M, stream);
      // a mote gliding anywhere along its step stays out of every channel (the route's own footprint ends the stream)
      if ([here, mid, next].some((p) => shared.clear.blocked(p.x, p.y, p.z, 0.6))) continue;
      out.push({
        x: here.x, y: here.y, z: here.z, dx: next.x - here.x, dy: next.y - here.y, dz: next.z - here.z,
        phase: (i * 0.37 + stream.offset * 0.05) % 1, hue: stream.hue, s,
      });
    }
  }
  return out;
}

/** The lotus mark over the second cap, facing back down the lift. */
function planSigil(lane: readonly Stone[], petal: number): SigilPlan | null {
  const stone = lane[Math.min(SIGIL_STONE, lane.length - 1)];
  if (!stone) return null;
  return {
    x: stone.x, y: stone.y + SIGIL_LIFT_M, z: stone.z, nx: -Math.sin(stone.yaw), nz: -Math.cos(stone.yaw),
    radius: SIGIL_R, petal,
  };
}

/** Where the terrain stops being omitted over the route's start: the curb runs that far. */
function curbEnd(room: RoomInfo): number {
  let s = 0;
  while (s < room.length && isOmittedRow(room.branch, s + 2)) s += 2;
  return s;
}

export function planRabbitRoom(ctx: BuildContext, shared: SynShared, room: RoomInfo): RabbitPlan {
  const panelDef = panelOf(ctx, room);
  const panelS = panelDef?.s ?? (room.door[0] + room.door[1]) / 2;
  const panelU = panelDef?.u ?? room.door[2] * 20;
  const top = frameOf(ctx, room.parent, panelS, panelU, (panelDef?.height ?? 4) + 0.3);
  const def = RIDE_ROUTE_DEFS.find((d) => d.key === 'rabbit');
  const lane = planLane(ctx, shared, room, panelS);
  const heart = frameOf(ctx, room.branch, room.length * 0.4, 0, 8);
  const lastStone = lane[lane.length - 1];
  return {
    panel: {
      x: top.x, y: top.y, z: top.z, s: panelS, u: panelU,
      ...(lastStone ? { legs: planLeap(ctx, room, lastStone, panelS, panelU) } : {}),
    },
    lane,
    forest: planForest(ctx, shared, room),
    clocks: planClocks(ctx, shared, room),
    motes: planNotes(ctx, shared, room, panelS),
    sigil: planSigil(lane, def?.petal ?? 0),
    curbEndS: curbEnd(room),
    centre: { x: heart.x, y: heart.y, z: heart.z },
  };
}

// ───────────────────────────── 3. the rabbit's pass ─────────────────────────────

export interface HopStop {
  x: number; y: number; z: number; yaw: number; s: number;
  /** Waypoints (x, z pairs) of the hop to the next stop; absent: a straight line. */
  legs?: readonly number[];
}

/** Where k (0..1) along evenly spaced waypoints (x, z pairs) is: written to out; allocates nothing. */
function along(legs: readonly number[], k: number, out: { x: number; z: number }): void {
  const segments = legs.length / 2 - 1;
  const f = clamp(k, 0, 1) * segments;
  const i = Math.min(segments - 1, Math.floor(f));
  const r = f - i;
  out.x = lerp(legs[i * 2]!, legs[i * 2 + 2]!, r);
  out.z = lerp(legs[i * 2 + 1]!, legs[i * 2 + 3]!, r);
}

export interface RabbitPose {
  x: number; y: number; z: number; yaw: number;
  /** 0..1: how much of the rabbit there is (it grows in when its pass starts and shrinks into the panel). */
  scale: number;
  /** 0 on a cap, 1 at the top of a hop (the model stretches a little in flight). */
  air: number;
}

export type HopMode = 'lane' | 'leap' | 'gone';

/**
 * The rabbit's pass as a pure state machine: it leads the camera from cap to cap and dives into the panel. `focus` is the
 * followed boat's main-loop distance. Allocates nothing per step.
 */
export class RabbitHopper {
  mode: HopMode = 'lane';
  /** The stone it sits on, or leaves from. */
  at = 0;
  /** Seconds into the current hop or leap; negative while it sits. */
  t = -1;
  /** 0 when the pass has not started (hidden), 1 grown. */
  grow = 0;
  /** Hops finished in this pass. */
  hops = 0;
  readonly pose: RabbitPose = { x: 0, y: 0, z: 0, yaw: 0, scale: 0, air: 0 };

  constructor(
    private readonly stones: readonly HopStop[],
    private readonly panel: { x: number; y: number; z: number; s: number; legs?: readonly number[] },
  ) {
    this.reset();
  }

  /** Back to the first cap, hidden: its pass starts again when the camera comes within range. */
  reset(): void {
    this.mode = 'lane';
    this.at = 0;
    this.t = -1;
    this.grow = 0;
    this.hops = 0;
    this.place();
  }

  /** The cap the rabbit should be at (or ahead of) for a camera at `focus`. */
  wanted(focus: number): number {
    let want = 0;
    for (let i = 0; i < this.stones.length; i++) if (this.stones[i]!.s - RABBIT_LEAD_M <= focus) want = i;
    return want;
  }

  /** Is `focus` inside the stretch of the lap on which the rabbit runs? */
  active(focus: number): boolean {
    const first = this.stones[0]?.s ?? 0;
    return focus >= first - ACTIVE_BEFORE_M && focus <= this.panel.s + ACTIVE_PAST_M;
  }

  step(dt: number, focus: number): void {
    if (this.stones.length === 0 || !Number.isFinite(focus) || !(dt >= 0)) return;
    const step = Math.min(dt, 0.1);
    if (!this.active(focus)) {
      // a new lap, or nobody is looking: ready again at the first cap
      if (this.grow > 0 || this.mode !== 'lane' || this.at !== 0 || this.t >= 0) this.reset();
      return;
    }
    if (this.mode === 'gone') return;
    this.grow = Math.min(1, this.grow + step / GROW_S);
    const last = this.stones.length - 1;
    if (this.mode === 'lane') {
      if (this.t >= 0) {
        this.t += step;
        if (this.t >= HOP_S) {
          this.at = Math.min(last, this.at + 1);
          this.t = -1;
          this.hops++;
        }
      }
      if (this.t < 0) {
        if (this.at < last && this.wanted(focus) > this.at) this.t = 0;
        else if (this.at === last && focus >= this.panel.s - DIVE_AT_M) {
          this.mode = 'leap';
          this.t = 0;
        }
      }
    } else {
      this.t += step;
      if (this.t >= LEAP_S) {
        this.mode = 'gone';
        this.t = -1;
      }
    }
    this.place();
  }

  /** The pose of the current state. */
  private place(): void {
    const p = this.pose;
    const from = this.stones[this.at];
    p.air = 0;
    p.scale = this.mode === 'gone' ? 0 : this.grow;
    if (!from || this.mode === 'gone') return;
    if (this.t < 0) {
      p.x = from.x; p.y = from.y; p.z = from.z; p.yaw = from.yaw;
      return;
    }
    if (this.mode === 'leap') {
      const k = clamp(this.t / LEAP_S, 0, 1);
      const dx = this.panel.x - from.x;
      const dz = this.panel.z - from.z;
      if (this.panel.legs) along(this.panel.legs, k, p);
      else {
        p.x = from.x + dx * k;
        p.z = from.z + dz * k;
      }
      p.y = lerp(from.y, this.panel.y, k) + LEAP_H * 4 * k * (1 - k);
      p.yaw = from.yaw + wrapDelta(Math.atan2(dx, dz), from.yaw, TAU) * smoothstep(0, 0.35, k);
      // it shrinks as it goes, so what crosses the main loop's water on the way into the crack is small
      p.scale = this.grow * (1 - smoothstep(0.25, 0.9, k));
      p.air = 4 * k * (1 - k);
      return;
    }
    const to = this.stones[Math.min(this.stones.length - 1, this.at + 1)]!;
    const k = clamp(this.t / HOP_S, 0, 1);
    if (from.legs) along(from.legs, k, p);
    else {
      p.x = lerp(from.x, to.x, k);
      p.z = lerp(from.z, to.z, k);
    }
    p.y = lerp(from.y, to.y, k) + HOP_H * 4 * k * (1 - k);
    p.yaw = from.yaw + wrapDelta(to.yaw, from.yaw, TAU) * k;
    p.air = 4 * k * (1 - k);
  }
}

/** The camera's place on the main loop when no race is on screen: a boat that passes at SIM_SPEED_MPS and starts over every SIM_LOOP_S. */
export function simulatedFocus(time: number, first: number): number {
  const t = ((time % SIM_LOOP_S) + SIM_LOOP_S) % SIM_LOOP_S;
  return first - ACTIVE_BEFORE_M - 60 + t * SIM_SPEED_MPS;
}

/** Angles of a clock's two hands, radians clockwise from twelve: the minute hand steps once a beat, the hour hand creeps. */
export function handAngles(songBeat: number, phase: number, out: { minute: number; hour: number }): { minute: number; hour: number } {
  const b = (Number.isFinite(songBeat) ? songBeat : 0) + phase;
  const whole = Math.floor(b);
  const turns = (whole + smoothstep(0, HAND_STEP_BEAT, b - whole)) * HAND_STEP_TURNS;
  out.minute = turns * TAU;
  out.hour = (turns / 12) * TAU;
  return out;
}

// ───────────────────────────── 4. geometry parts ─────────────────────────────

type AttrSpec = ReadonlyArray<readonly [name: string, size: number]>;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _nm = new THREE.Matrix3();

/** Merges transformed parts into one geometry with named float attributes. Build time only. */
export class PartSink {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly values: number[][];
  private readonly idx: number[] = [];

  constructor(private readonly spec: AttrSpec) {
    this.values = spec.map(() => []);
  }

  get triangles(): number { return this.idx.length / 3; }

  /** `fill` returns the attribute values (flattened, in spec order) of a vertex from its LOCAL position. */
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4, fill: (x: number, y: number, z: number) => readonly number[]): void {
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const base = this.pos.length / 3;
    _nm.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const values = fill(_v.x, _v.y, _v.z);
      _v.applyMatrix4(m);
      this.pos.push(_v.x, _v.y, _v.z);
      _w.fromBufferAttribute(n, i).applyMatrix3(_nm).normalize();
      this.nrm.push(_w.x, _w.y, _w.z);
      let o = 0;
      for (let a = 0; a < this.spec.length; a++) {
        for (let k = 0; k < this.spec[a]![1]; k++) this.values[a]!.push(values[o++]!);
      }
    }
    this.indices(geo, base);
  }

  /** Copy a built geometry whose attributes carry the spec's names (a grid). */
  copy(geo: THREE.BufferGeometry): void {
    const p = geo.getAttribute('position');
    const base = this.pos.length / 3;
    const n = geo.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nrm.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    this.spec.forEach(([name, size], a) => {
      const attr = geo.getAttribute(name);
      for (let i = 0; i < p.count; i++) for (let k = 0; k < size; k++) this.values[a]!.push(attr.getComponent(i, k));
    });
    this.indices(geo, base);
  }

  private indices(geo: THREE.BufferGeometry, base: number): void {
    const index = geo.getIndex();
    const count = geo.getAttribute('position').count;
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i));
    else for (let i = 0; i < count; i++) this.idx.push(base + i);
  }

  build(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    this.spec.forEach(([name, size], a) => g.setAttribute(name, new THREE.Float32BufferAttribute(this.values[a]!, size)));
    g.setIndex(new THREE.BufferAttribute(this.pos.length / 3 < 65536 ? Uint16Array.from(this.idx) : Uint32Array.from(this.idx), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

const NEON_SPEC: AttrSpec = [['aNeon', 3]];
const DIAL_SPEC: AttrSpec = [['aDial', 4]];

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** A fresh matrix: scale, then yaw (about +Y), pitch (about +X) and roll (about +Z) in YXZ order, then translate. */
export function placed(x: number, y: number, z: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
  _e.set(pitch, yaw, roll, 'YXZ');
  _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}

/** Constant neon attributes: (hue in turns, white 0..1, glow multiplier). */
const neon = (hue: number, white: number, glow: number) => (): readonly number[] => [hue, white, glow];

/** A giant toadstool: a stem that fades into the sea, a cap with a glowing underside and white spots. */
function addToadstool(sink: PartSink, t: Toadstool, detail: number, rng: () => number): void {
  const seg = Math.max(6, Math.round(10 * detail));
  const stemH = t.capBaseY - t.baseY;
  const stem = new THREE.CylinderGeometry(t.stemR * 0.62, t.stemR * 1.5, stemH, seg, 5, true);
  sink.add(stem, placed(t.x, t.baseY + stemH / 2, t.z), (_x, y) => {
    const f = clamp(y / stemH + 0.5, 0, 1);
    return [t.hue - 0.04, 0.22, 0.18 + f * f * 1.1];
  });
  const rings = Math.max(3, Math.round(6 * detail));
  const dome = new THREE.SphereGeometry(1, Math.max(8, Math.round(16 * detail)), rings, 0, TAU, 0, Math.PI / 2);
  sink.add(dome, placed(t.x, t.capBaseY, t.z, t.capR, t.capR * CAP_DOME, t.capR), (_x, y) => [t.hue, 0.02 + 0.12 * y, 1.25 + 0.2 * y]);
  const under = new THREE.CircleGeometry(1, Math.max(8, Math.round(16 * detail)));
  sink.add(under, placed(t.x, t.capBaseY - 0.04, t.z, t.capR * 0.99, t.capR * 0.99, 1, 0, -Math.PI / 2), (x, y) =>
    [t.hue + 0.12, 0.02, 1.5 - 0.6 * Math.hypot(x, y)]);
  // white spots on the dome, each lying in the dome's surface
  const spot = new THREE.CircleGeometry(1, 8);
  const spots = Math.max(3, Math.round(6 * detail));
  const normal = new THREE.Vector3();
  const alongZ = new THREE.Vector3(0, 0, 1);
  const quat = new THREE.Quaternion();
  for (let k = 0; k < spots; k++) {
    const phi = (k / spots) * TAU + rng() * 0.6;
    const theta = 0.35 + rng() * 0.5; // from the top of the dome
    const px = Math.sin(theta) * Math.cos(phi);
    const py = Math.cos(theta);
    const pz = Math.sin(theta) * Math.sin(phi);
    normal.set(px, py / CAP_DOME, pz).normalize(); // the normal of an ellipsoid
    quat.setFromUnitVectors(alongZ, normal);
    const r = t.capR * (0.1 + rng() * 0.08);
    const m = new THREE.Matrix4().compose(
      _p.set(t.x + px * t.capR * 1.01, t.capBaseY + py * t.capR * CAP_DOME * 1.01, t.z + pz * t.capR * 1.01), quat, _s.set(r, r, r),
    );
    sink.add(spot, m, neon(0, 1, 1.35));
  }
  stem.dispose();
  dome.dispose();
  under.dispose();
  spot.dispose();
}

/** One part of the model rabbit, in model metres: an ellipsoid. */
interface RabbitPart {
  c: readonly [number, number, number];
  r: readonly [number, number, number];
  /** yaw, pitch, roll of the ellipsoid. */
  rot?: readonly [number, number, number];
  hue: number; white: number; glow: number;
}

/** The white rabbit, facing +Z, standing on y 0, about 4 m tall with its ears (RABBIT_SCALE makes it 11.5). */
export const RABBIT_PARTS: readonly RabbitPart[] = [
  { c: [0, 1.05, 0], r: [1.0, 0.95, 1.45], hue: JEWEL.magenta, white: 0.28, glow: 1.4 }, // body
  { c: [0, 1.0, 0.3], r: [0.78, 0.7, 0.9], hue: JEWEL.magenta, white: 0.1, glow: 1.3 }, // waistcoat
  { c: [0, 1.85, 1.3], r: [0.68, 0.64, 0.7], hue: JEWEL.magenta, white: 0.32, glow: 1.45 }, // head
  { c: [-0.26, 3.0, 1.15], r: [0.2, 1.1, 0.13], rot: [0, -0.28, -0.1], hue: JEWEL.magenta, white: 0.28, glow: 1.4 }, // ears
  { c: [0.26, 3.0, 1.15], r: [0.2, 1.1, 0.13], rot: [0, -0.28, 0.1], hue: JEWEL.magenta, white: 0.28, glow: 1.4 },
  { c: [-0.26, 3.0, 1.2], r: [0.11, 0.9, 0.06], rot: [0, -0.28, -0.1], hue: JEWEL.ruby, white: 0.1, glow: 1.5 }, // inner ears
  { c: [0.26, 3.0, 1.2], r: [0.11, 0.9, 0.06], rot: [0, -0.28, 0.1], hue: JEWEL.ruby, white: 0.1, glow: 1.5 },
  { c: [0, 1.15, -1.55], r: [0.45, 0.45, 0.45], hue: JEWEL.magenta, white: 0.9, glow: 1.5 }, // tail
  { c: [-0.8, 0.65, -0.55], r: [0.4, 0.62, 0.95], hue: JEWEL.magenta, white: 0.24, glow: 1.35 }, // haunches
  { c: [0.8, 0.65, -0.55], r: [0.4, 0.62, 0.95], hue: JEWEL.magenta, white: 0.24, glow: 1.35 },
  { c: [-0.4, 0.3, 1.0], r: [0.28, 0.3, 0.45], hue: JEWEL.magenta, white: 0.28, glow: 1.35 }, // front paws
  { c: [0.4, 0.3, 1.0], r: [0.28, 0.3, 0.45], hue: JEWEL.magenta, white: 0.28, glow: 1.35 },
  { c: [-0.36, 2.0, 1.88], r: [0.13, 0.15, 0.1], hue: JEWEL.azure, white: 0.1, glow: 1.7 }, // eyes
  { c: [0.36, 2.0, 1.88], r: [0.13, 0.15, 0.1], hue: JEWEL.azure, white: 0.1, glow: 1.7 },
  { c: [0, 1.82, 1.95], r: [0.11, 0.09, 0.1], hue: JEWEL.ruby, white: 0.2, glow: 1.5 }, // nose
  { c: [0.5, 1.5, 1.5], r: [0.34, 0.34, 0.05], hue: JEWEL.gold, white: 0.2, glow: 1.6 }, // the pocket watch
  { c: [0, 1.47, 1.82], r: [0.42, 0.14, 0.16], hue: JEWEL.violet, white: 0.1, glow: 1.3 }, // the bow tie
];

/** The rabbit as one geometry in WORLD coordinates, standing at `rest` at full size. */
export function rabbitGeometry(rest: HopStop, detail: number): THREE.BufferGeometry | null {
  const sink = new PartSink(NEON_SPEC);
  const sphere = new THREE.SphereGeometry(1, Math.max(6, Math.round(12 * detail)), Math.max(4, Math.round(8 * detail)));
  const pose = placed(rest.x, rest.y, rest.z, RABBIT_SCALE, RABBIT_SCALE, RABBIT_SCALE, rest.yaw);
  for (const part of RABBIT_PARTS) {
    const local = placed(
      part.c[0], part.c[1], part.c[2], part.r[0], part.r[1], part.r[2], part.rot?.[0] ?? 0, part.rot?.[1] ?? 0, part.rot?.[2] ?? 0,
    );
    sink.add(sphere, pose.clone().multiply(local), neon(part.hue, part.white, part.glow));
  }
  sphere.dispose();
  return sink.build();
}

/** The basis of a face: x to the viewer's right, y up, z the normal toward the viewer, at (cx, cy, cz). */
function faceMatrix(cx: number, cy: number, cz: number, nx: number, nz: number): THREE.Matrix4 {
  const up = new THREE.Vector3(0, 1, 0);
  const n = new THREE.Vector3(nx, 0, nz);
  const bx = new THREE.Vector3().crossVectors(up, n).normalize();
  const by = new THREE.Vector3().crossVectors(n, bx).normalize();
  return new THREE.Matrix4().makeBasis(bx, by, n).setPosition(cx, cy, cz);
}

/** The static neon of a clock (rims, a boss, a crown and a bow on pocket watches) and its dial. */
function addClock(neonSink: PartSink, dialSink: PartSink, c: ClockPlan, detail: number): void {
  const m = faceMatrix(c.x, c.y, c.z, c.nx, c.nz).multiply(new THREE.Matrix4().makeScale(c.radius, c.radius, c.radius));
  const radial = Math.max(8, Math.round(36 * detail));
  const rim = new THREE.TorusGeometry(1, 0.075, 6, radial);
  neonSink.add(rim, m, neon(JEWEL.gold, 0.25, 1.3));
  const inner = new THREE.TorusGeometry(0.93, 0.028, 4, radial);
  neonSink.add(inner, m, neon(JEWEL.turquoise, 0.1, 1.25));
  const boss = new THREE.CircleGeometry(0.06, 10);
  neonSink.add(boss, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.03)), neon(JEWEL.gold, 0.3, 1.4));
  if (c.pocket) {
    const crown = new THREE.CylinderGeometry(0.1, 0.13, 0.22, 8);
    neonSink.add(crown, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 1.12, 0)), neon(JEWEL.gold, 0.25, 1.35));
    const bow = new THREE.TorusGeometry(0.2, 0.04, 6, 16);
    neonSink.add(bow, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 1.34, 0)), neon(JEWEL.gold, 0.25, 1.35));
    crown.dispose();
    bow.dispose();
  }
  const dial = new THREE.CircleGeometry(0.93, Math.max(12, Math.round(40 * detail)));
  dialSink.add(dial, m, (x, y) => [x, y, c.hue, 0]);
  rim.dispose();
  inner.dispose();
  boss.dispose();
  dial.dispose();
}

/** The lotus mark: ten petals around a gold ring, the first petal + 1 of them lit (kit.sigilPetalLit: one reading for every mouth). */
function addSigil(sink: PartSink, sig: SigilPlan): void {
  const m = faceMatrix(sig.x, sig.y, sig.z, sig.nx, sig.nz).multiply(new THREE.Matrix4().makeScale(sig.radius, sig.radius, sig.radius));
  const ring = new THREE.TorusGeometry(1, 0.05, 5, 36);
  sink.add(ring, m, neon(JEWEL.gold, 0.3, 1.25));
  const centre = new THREE.CircleGeometry(0.16, 10);
  sink.add(centre, m, neon(JEWEL.gold, 0.5, 1.5));
  // a petal: a kite from near the centre out to the ring
  const kite = new THREE.BufferGeometry();
  kite.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.28, 0, -0.2, 0.6, 0, 0, 0.93, 0, 0.2, 0.6, 0], 3));
  kite.setIndex([0, 1, 2, 0, 2, 3]);
  for (let i = 0; i < SIGIL_PETALS; i++) {
    const turn = new THREE.Matrix4().makeRotationZ(-(i / SIGIL_PETALS) * TAU);
    sink.add(kite, m.clone().multiply(turn), sigilPetalLit(i, sig.petal) ? neon(JEWEL.gold, 0.45, 1.9) : neon(JEWEL.violet, 0.0, 0.45));
  }
  ring.dispose();
  centre.dispose();
  kite.dispose();
}

/** The curb's cross-section from the channel edge outward: [du, dh, white, glow]. */
const CURB_SECTION: ReadonlyArray<readonly [du: number, dh: number, white: number, glow: number]> = [
  [-0.2, -2.6, 0, 0.25],
  [0.45, -0.4, 0.3, 0.4],
  [0.55, CURB_HEIGHT_M - 0.5, 0.3, 0.6],
  [1.0, CURB_HEIGHT_M, 0.1, 1.5],
  [1.9, CURB_HEIGHT_M, 0.1, 1.5],
  [2.4, 0, 0.3, 0.45],
  [2.4, -4, 0, 0.2],
];

/** The enamel curb of the open flume, both sides, from the route's start to `s1`; quads that touch another channel are left out. */
function curbGeometry(ctx: BuildContext, shared: SynShared, room: RoomInfo, s1: number, step: number): THREE.BufferGeometry | null {
  if (s1 < step) return null;
  const stations = span(0, s1, step);
  const grid = new AttrGrid(NEON_SPEC);
  const q = createTrackSample();
  const margin = clamp(step * 0.75 + 1, 2, MAX_MARGIN);
  for (const side of [-1, 1] as const) {
    grid.grid(
      stations.length, CURB_SECTION.length,
      (r, c, out) => {
        const s = stations[r]!;
        ctx.spline.sampleAt(room.branch, s, 0, q);
        const [du, dh, white, glow] = CURB_SECTION[c]!;
        const u = side * (q.halfWidth + du);
        out[0] = q.cx + q.rx * u;
        out[1] = q.cy + side * q.halfWidth * q.bankTan + dh;
        out[2] = q.cz + q.rz * u;
        // the hue turns slowly along the flume (it never repeats), and differs a little between the two sides
        return [JEWEL.magenta + s * 0.0028 + (side > 0 ? 0 : 0.22), white, glow];
      },
      (r, _c, p) => !shared.clear.blockedByOthers(p[0], p[1], p[2], margin, room.branch, stations[r]!),
    );
  }
  return grid.build();
}

/** The notes: small octahedra, each with the drift of one step and a phase. */
function moteGeometry(motes: readonly MotePlan[]): THREE.BufferGeometry | null {
  const sink = new PartSink([['aDrift', 3], ['aMote', 2]]);
  const gem = new THREE.OctahedronGeometry(0.42, 0);
  for (const m of motes) sink.add(gem, placed(m.x, m.y, m.z), () => [m.dx, m.dy, m.dz, m.phase, m.hue]);
  gem.dispose();
  return sink.build();
}

// ───────────────────────────── 5. materials ─────────────────────────────

/** Unlit neon parts: aNeon = (hue in turns, white 0..1, glow multiplier). The accent ceiling of the course holds them. */
function neonMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:rabbit:neon', true);
  const a: Node = T.attribute('aNeon', 'vec3');
  m.colorNode = T.Fn(() => {
    const lit = neonNode(trip, a.x);
    const white = worldGradeNode(trip, T.vec3(1.0, 0.97, 0.94), 'accent').mul(trip.uGlow);
    // a neon part burns white at its edge (where the view grazes it) and is a little deeper in the middle: it reads as a shape, not a
    // flat cut-out, and a dim part (the foot of a stem) stays dim
    const facing = T.abs(T.dot(T.normalize(T.normalView), T.normalize(T.positionView.negate())));
    const rim = T.pow(T.float(1).sub(facing), 2.2).mul(0.7).mul(T.clamp(a.z, 0, 1));
    const body = T.mix(T.mix(lit, white, a.y).mul(a.z).mul(0.85), white.mul(1.5), rim);
    return T.vec4(depthHaze(shared, body, 380, 900, 0.2), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The dial of a clock: a spiral (the DMT tunnel pattern) in the face's own hue, with twelve gold ticks near the rim. */
function dialMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:rabbit:dial', true);
  const a: Node = T.attribute('aDial', 'vec4'); // x, y in radii of the clock, hue in turns, spare
  m.colorNode = T.Fn(() => {
    const p = a.xy.toVar();
    const px = T.max(dmtPixelNode(p), motion.blur.div(8)).toVar();
    const spiral = paintSurface(shared, 'tunnel', p.mul(1.05), px.mul(1.05), {
      hue: a.z, level: 0.62, glow: 0.2, surface: 'accent',
    }).toVar();
    const r = T.length(p);
    // twelve ticks: a thin line in the angle (distance to the nearest hour, in hours), between the radii 0.72 and 0.9
    const hour = T.abs(T.fract(T.atan(p.y, p.x).mul(12 / TAU).add(0.5)).sub(0.5));
    const tick = T.float(1).sub(T.smoothstep(0.03, 0.06, hour))
      .mul(T.smoothstep(0.72, 0.75, r)).mul(T.float(1).sub(T.smoothstep(0.89, 0.92, r)));
    const dim = T.float(1).sub(T.smoothstep(0.7, 0.93, r).mul(0.35));
    const gold = neonNode(trip, T.float(JEWEL.gold));
    return T.vec4(depthHaze(shared, T.mix(spiral.mul(dim), gold, tick), 380, 900, 0.2), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The notes: additive motes that glide one step along their stream every NOTE_DRIFT_S, fading in and out at the ends. */
function noteMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = additiveMaterial('syn:rabbit:notes');
  const drift: Node = T.attribute('aDrift', 'vec3');
  const mote: Node = T.attribute('aMote', 'vec2'); // phase, hue
  const along = (): Node => T.fract(shared.time.mul(1 / NOTE_DRIFT_S).add(mote.x));
  m.positionNode = T.positionLocal.add(drift.mul(along()));
  m.colorNode = T.Fn(() => {
    const fade = T.sin(along().mul(Math.PI));
    return T.vec4(neonNode(trip, mote.y).mul(fade.mul(1.1)).mul(distanceFade(260, 520)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 6. the hands ─────────────────────────────

const HAND_VERTS = 4;
/** A hand is a kite: along the hand (in lengths) and across it (in widths) of its four corners. */
const HAND_ALONG: readonly number[] = [-0.14, 0.2, 1, 0.2];
const HAND_ACROSS: readonly number[] = [0, 1, 0, -1];
/** Lengths and widths of the minute and hour hand, in clock radii. */
const MINUTE_HAND = { length: 0.78, width: 0.045 } as const;
const HOUR_HAND = { length: 0.5, width: 0.06 } as const;
/** How far in front of the dial the hands stand, in radii. */
const HAND_LIFT = 0.04;

interface ClockBasis {
  cx: number; cy: number; cz: number;
  bx: THREE.Vector3; by: THREE.Vector3; n: THREE.Vector3;
  r: number; phase: number;
}

/** Two hands for every clock as one dynamic geometry: four vertices a hand, rewritten in place as the song's beat goes by. */
export class Hands {
  readonly geometry: THREE.BufferGeometry;
  private readonly pos: Float32Array;
  private readonly basis: ClockBasis[] = [];
  private readonly angles = { minute: 0, hour: 0 };

  constructor(clocks: readonly ClockPlan[]) {
    const up = new THREE.Vector3(0, 1, 0);
    for (const c of clocks) {
      const n = new THREE.Vector3(c.nx, 0, c.nz);
      const bx = new THREE.Vector3().crossVectors(up, n).normalize();
      const by = new THREE.Vector3().crossVectors(n, bx).normalize();
      this.basis.push({ cx: c.x, cy: c.y, cz: c.z, bx, by, n, r: c.radius, phase: c.phase });
    }
    const hands = this.basis.length * 2;
    this.pos = new Float32Array(hands * HAND_VERTS * 3);
    this.geometry = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(this.pos, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', attr);
    const look: number[] = [];
    const index: number[] = [];
    for (let h = 0; h < hands; h++) {
      const minute = h % 2 === 0;
      for (let v = 0; v < HAND_VERTS; v++) look.push(minute ? JEWEL.magenta : JEWEL.azure, minute ? 0.35 : 0.3, minute ? 1.6 : 1.5);
      const b = h * HAND_VERTS;
      index.push(b, b + 1, b + 3, b + 1, b + 2, b + 3);
    }
    this.geometry.setAttribute('aNeon', new THREE.Float32BufferAttribute(look, 3));
    // a hand is flat and faces the viewer: the rim of the neon material has nothing to brighten on it
    const facing: number[] = [];
    for (let h = 0; h < hands; h++) {
      const c = this.basis[h >> 1]!;
      for (let v = 0; v < HAND_VERTS; v++) facing.push(c.n.x, c.n.y, c.n.z);
    }
    this.geometry.setAttribute('normal', new THREE.Float32BufferAttribute(facing, 3));
    this.geometry.setIndex(index);
    this.write(0);
    // the hands never leave their dials: the sphere of the first pose, widened by the biggest radius, holds them all
    this.geometry.computeBoundingSphere();
    const sphere = this.geometry.boundingSphere;
    if (sphere) sphere.radius += this.basis.reduce((w, b) => Math.max(w, b.r), 0);
  }

  /** The number of clocks. */
  get count(): number { return this.basis.length; }

  /** Rewrite every hand for the song beat. Allocates nothing. */
  write(songBeat: number): void {
    const a = this.angles;
    for (let i = 0; i < this.basis.length; i++) {
      const c = this.basis[i]!;
      handAngles(songBeat, c.phase, a);
      this.hand(i * 2, c, a.minute, MINUTE_HAND.length, MINUTE_HAND.width);
      this.hand(i * 2 + 1, c, a.hour, HOUR_HAND.length, HOUR_HAND.width);
    }
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  private hand(h: number, c: ClockBasis, angle: number, length: number, width: number): void {
    // direction along the hand and across it in the face's own plane (x to the viewer's right, y up), clockwise from twelve
    const dx = Math.sin(angle);
    const dy = Math.cos(angle);
    for (let v = 0; v < HAND_VERTS; v++) {
      const along = HAND_ALONG[v]! * length;
      const across = HAND_ACROSS[v]! * width;
      const lx = dx * along + dy * across;
      const ly = dy * along - dx * across;
      const o = (h * HAND_VERTS + v) * 3;
      this.pos[o] = c.cx + (c.bx.x * lx + c.by.x * ly + c.n.x * HAND_LIFT) * c.r;
      this.pos[o + 1] = c.cy + (c.bx.y * lx + c.by.y * ly + c.n.y * HAND_LIFT) * c.r;
      this.pos[o + 2] = c.cz + (c.bx.z * lx + c.by.z * ly + c.n.z * HAND_LIFT) * c.r;
    }
  }
}

// ───────────────────────────── 7. the room ─────────────────────────────

/** The one animated part of the room: the rabbit, the hands, and the swell the lights ride. Allocates nothing per frame. */
export class RabbitRoomPart implements DynamicPart {
  /** 0..1 gentle swell once a beat (geometry and light only, never a flash). */
  swell = 0;
  readonly hopper: RabbitHopper;
  private readonly restInverse = new THREE.Matrix4();
  private readonly pose = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly pos = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(
    private readonly shared: SynShared,
    private readonly plan: RabbitPlan,
    private readonly rabbit: THREE.Mesh | null,
    private readonly hands: Hands | null,
  ) {
    this.hopper = new RabbitHopper(plan.lane, plan.panel);
    const rest = plan.lane[0];
    if (rest) this.restInverse.copy(placed(rest.x, rest.y, rest.z, RABBIT_SCALE, RABBIT_SCALE, RABBIT_SCALE, rest.yaw)).invert();
    if (rabbit) {
      // The rabbit's mesh moves by its matrix, so the budget pass must not give it a region of the room's: that region would be
      // read as local to the mesh and move with it. Its own distance gate is the update below; three's frustum test is exact.
      rabbit.userData.budgetIgnore = true;
      rabbit.visible = false;
    }
  }

  update(dt: number, time: number, camera: THREE.Camera): void {
    const c = this.plan.centre;
    const cp = camera.position;
    if ((cp.x - c.x) ** 2 + (cp.y - c.y) ** 2 + (cp.z - c.z) ** 2 > ROOM_ACTIVE_M * ROOM_ACTIVE_M) {
      if (this.rabbit) this.rabbit.visible = false;
      return;
    }
    const trip = this.shared.trip;
    this.swell = beatSwellOf(trip);
    const course = trip.course;
    const focus = course.active ? course.focusMainS : simulatedFocus(time, this.plan.lane[0]?.s ?? 0);
    this.hopper.step(dt, focus);
    this.apply();
    if (this.hands) this.hands.write(trip.uSongBeat.value as number);
  }

  /** Put the rabbit's mesh where the hopper says: its geometry stands on the first cap, so the matrix is the pose over that rest. */
  private apply(): void {
    const mesh = this.rabbit;
    if (!mesh) return;
    const p = this.hopper.pose;
    const stretch = 1 + 0.12 * p.air + 0.035 * this.swell;
    const k = Math.max(1e-4, p.scale) * RABBIT_SCALE;
    const girth = k * Math.sqrt(2 - stretch);
    this.euler.set(0, p.yaw, 0);
    this.q.setFromEuler(this.euler);
    this.pose.compose(this.pos.set(p.x, p.y, p.z), this.q, this.scale.set(girth, k * stretch, girth));
    mesh.matrix.multiplyMatrices(this.pose, this.restInverse);
    mesh.matrixWorldNeedsUpdate = true;
    mesh.visible = p.scale > 0.02;
  }

  dispose(): void {}
}

/** Quality steps of the flume curb, m between stations. */
function curbStep(ctx: BuildContext): number {
  const q = ctx.q.quality;
  return q === 'ultra' ? 4 : q === 'high' ? 6 : q === 'medium' ? 9 : 12;
}

/** The hues of the four stepping stones' caps. */
const LANE_HUES: readonly number[] = [JEWEL.magenta, JEWEL.azure, JEWEL.gold, JEWEL.lime];

export const buildRabbitInterior: InteriorBuilder = (ctx, shared, room) => {
  const plan = planRabbitRoom(ctx, shared, room);
  const detail = ctx.q.detail;
  const rng = ctx.rng('rabbit:spots');

  // the neon: toadstools (the stepping stones among them), clock rims, the lotus mark, the flume's curb
  const neonSink = new PartSink(NEON_SPEC);
  for (const t of plan.forest) addToadstool(neonSink, t, detail, rng);
  plan.lane.forEach((stone, i) => {
    addToadstool(neonSink, {
      x: stone.x, z: stone.z, baseY: stone.stemY, capBaseY: stone.capBaseY, capR: stone.capR, stemR: 1.5,
      hue: LANE_HUES[i % LANE_HUES.length]!, s: stone.s,
    }, detail, rng);
  });
  const dialSink = new PartSink(DIAL_SPEC);
  for (const c of plan.clocks) addClock(neonSink, dialSink, c, detail);
  if (plan.sigil) addSigil(neonSink, plan.sigil);
  const curb = curbGeometry(ctx, shared, room, plan.curbEndS, curbStep(ctx));
  if (curb) {
    neonSink.copy(curb);
    curb.dispose();
  }
  const neonMat = shared.own(neonMaterial(shared));
  const neonGeo = neonSink.build();
  if (neonGeo) shared.addMesh(ctx, new THREE.Mesh(neonGeo, neonMat), `syn:room:${room.key}:neon`);
  const dialGeo = dialSink.build();
  if (dialGeo) {
    shared.addMesh(ctx, new THREE.Mesh(dialGeo, shared.own(dialMaterial(shared, courseMotion(ctx, shared)))), `syn:room:${room.key}:dials`);
  }

  // the rabbit: a rigid mesh whose geometry stands on the first cap; the part moves it
  let rabbit: THREE.Mesh | null = null;
  const rest = plan.lane[0];
  const rabbitGeo = rest ? rabbitGeometry(rest, detail) : null;
  if (rabbitGeo) rabbit = shared.addMesh(ctx, new THREE.Mesh(rabbitGeo, neonMat), `syn:room:${room.key}:rabbit`);

  // the hands of the clocks
  let hands: Hands | null = null;
  if (plan.clocks.length > 0) {
    hands = new Hands(plan.clocks);
    shared.addMesh(ctx, new THREE.Mesh(hands.geometry, neonMat), `syn:room:${room.key}:hands`);
  }

  // the notes
  const motes = moteGeometry(plan.motes);
  if (motes) shared.addMesh(ctx, new THREE.Mesh(motes, shared.own(noteMaterial(shared))), `syn:room:${room.key}:notes`);

  // lit rims on both water edges where the flume has no curb
  buildRims(ctx, shared, room, { s0: plan.curbEndS, hue: JEWEL.magenta, name: 'flume' });

  // lights: the kit's two along the route, and the toadstool glows, which swell a little once a beat
  roomLights(ctx, room, 2, SYN.magenta);
  const part = new RabbitRoomPart(shared, plan, rabbit, hands);
  ctx.addDynamic(part);
  // the panel: a steady gold lamp, the one light of the room that does not swell with the beat
  ctx.lights.add({ x: plan.panel.x, y: plan.panel.y + 2, z: plan.panel.z, color: SYN.gold, intensity: 800, distance: 50 });
  const glows: Array<{ x: number; y: number; z: number; color: string }> = [];
  if (plan.lane[0]) glows.push({ x: plan.lane[0].x, y: plan.lane[0].y + 5, z: plan.lane[0].z, color: SYN.magenta });
  if (plan.lane[2]) glows.push({ x: plan.lane[2].x, y: plan.lane[2].y + 5, z: plan.lane[2].z, color: SYN.cyan });
  const grove = plan.forest[Math.min(2, plan.forest.length - 1)];
  if (grove) glows.push({ x: grove.x, y: grove.capBaseY + 6, z: grove.z, color: SYN.lime });
  for (const g of glows) {
    ctx.lights.add({ ...g, intensity: 1400, distance: 85, pulse: () => 0.85 + 0.2 * part.swell });
  }
};
