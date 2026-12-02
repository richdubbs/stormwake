/**
 * The Synesthesia Rapids water style, as TSL node builders for MasterWaterShader (opt-in build-time branch,
 * WaterSystemOptions.surfaceStyle === 'trip').
 *
 * THE WATER IS THE CALMEST, DARKEST THING ON SCREEN, so that the boats, hazards, rings, pickups and the course's own
 * edges stand out of it. Its DMT look is soft and big: on a honeycomb, petalled mandala rings pour slowly out of each
 * bloom, with slow currents winding between them, in deep jewel colours under a low brightness ceiling (courseDmt
 * WORLD_CEIL.water). It is drawn in TRACK coordinates (lateral u, main-line distance), so it runs with the course.
 * Zones add to it, held under nearly the same ceiling:
 *   mobius     mercury disks holding a {8,3} hyperbolic world
 *   cathedral  star-polygon tilework between the blooms
 *   ego        a log-polar funnel converging on the Ego Lip, then a 68 m chrysanthemum in the splashdown that
 *              blooms on touchdown
 * The far sea (the horizon sheet) is a dim quasicrystal with one giant mandala under the sky river.
 *
 * THE ROUTE IS UNMISTAKABLE. Inside the channel the water is a little brighter than the sea outside it, and both
 * edges carry a rim that is far brighter than anything on the water: a dark road, a blazing core line and a lane of
 * arrows flowing down the course. CYAN is the left edge, HOT PINK the right.
 * The channel's half width travels in the length of aTrip's tangent, so this costs no new attribute.
 *
 * NO STROBING: brightness pulses only gently with the DMT beat swell and the slow governed glow. The rings and arrows
 * ride dream offsets (courseDmt), so none passes a boat more than DREAM_HZ times a second, and fine detail is blurred
 * to its mean by the speed (uMotion).
 *
 * BINDING BUDGET: the ribbon vertex stage already uses all 12 uniform buffers. The vertex side here adds one
 * vertex attribute (aTrip) and plain uniforms (numbers and vectors) in the object group only: no uniformArray,
 * buffer() or new group.
 * The fragment side adds no texture and no uniform array: everything is procedural.
 */
import * as THREE from 'three/webgpu';
import { junctionWeight, swellAmplitude, swellPhase, SWELL_MAX_M, type BeatSwellField } from '../core/beatClock';
import { clamp, smoothstep, wrap, wrapDelta } from '../core/math';
import { ZONE_KEYS, type ZoneDef, type ZoneWeights } from '../core/trip';
import type { TrackSample } from '../core/types';
import {
  DREAM_HZ, WORLD_SOFTEN, band, dreamAdvance, worldCeilingNode, worldCeilingUniformNode, worldLevelNode,
} from '../rendering/trip/courseDmt';
import { RIDE_LANDMARKS } from '../tracks/layouts/ride/landmarks';
import { hexCell } from '../rendering/trip/dmt/core';
import { dmtSignalNode } from '../rendering/trip/dmt/mapping';
import { dmtColorNode, dmtJewelNode } from '../rendering/trip/dmt/palette';
import { DMT_POOL_SPACING_M } from '../rendering/trip/dmt/water';
import { equalLumaNode } from '../rendering/trip/PostTrip';
import type { TripUniforms } from '../rendering/trip/TripUniforms';
import { T, type Node } from '../rendering/vfx/tsl';

const TAU = Math.PI * 2;

// ───────────────────────────── authored constants ─────────────────────────────

/** Per-vertex vec4 (mainS, junction weight, tangent x, tangent z). */
export const TRIP_ATTRIBUTE = 'aTrip';

/** Visual-only ripple driven by live bass, m of amplitude at full bass. */
export const BASS_RIPPLE_M = 0.24;
export const BASS_RIPPLE_WAVELENGTH_M = 9.6;
export const BASS_RIPPLE_HZ = 1.4;

/**
 * THE HULL HOLLOW. For moments this course carries the followed hull under its surface (up to 2.7 m: the Ascension
 * climb, the foot of The Fall, the Lotus Slipstream). This water is close to opaque, so the boat vanished. While, and
 * only while, the surface lies over the followed hull, the DRAWN water opens into a short trough round it: full depth
 * round the hull, shallowing away astern, so the chase view looks down into it. It is drawn only: physics, spray and
 * every other boat keep the true surface. Lengths in m, `along` ahead of the hull's origin, `across` to either side.
 */
export const HULL_HOLLOW = {
  aheadFull: 5.2, aheadZero: 9,
  /** Full depth back to aftFull, then shallowing to nothing at tailEnd (both m behind). */
  aftFull: 5.2, tailEnd: 17,
  halfFull: 2.1, halfZero: 5,
  /** The trough widens by this much per metre astern of aftFull. */
  flare: 0.12,
  /** The surface may lie this far over the hull's origin before the water opens. */
  freeboard: 0.15,
  maxDepth: 3.2,
  /** Water further than levelFull..levelZero from the hull's own surface (a channel above or below) stays whole. */
  levelFull: 4.5, levelZero: 6.5,
  /** Share of the trough's true slope used for shading, so that its walls never flare into bright reflections. */
  shadeSlope: 0.55,
} as const;

/**
 * THE HOLLOW HAS NO FLOOR SHOWING THROUGH IT. The horizon sheet lies a short way under every sea-level channel, flat
 * and coarse. A hollow deeper than that gap let it through as hard-edged striped slabs round the boat (the superjump
 * splashdown). So the sheet goes down with the hollow, and it must go down AT LEAST as far as any ribbon water drawn
 * over it. Both are drawn triangle by triangle from their corners, so each sheet vertex takes the hollow's footprint
 * grown by the longest sheet edge at that vertex plus the longest ribbon edge: every corner of a sheet triangle then
 * reads no less than any corner of any ribbon triangle over the same spot. Sea-level ribbon rims, which tuck under
 * the sheet, go down too, so that no gap opens between the two.
 */
export const HULL_FLOOR = {
  /** At least the longest ribbon edge drawn near the lens, m: LOD 1, which LOW and WebGL2 draw close by. */
  ribbonReachM: 7.2,
  /** No sheet edge at a vertex is longer than this share of its aSpacing, nor than sheetEdgeMinM (the middle fan). */
  sheetEdgePerSpacing: 1.5,
  sheetEdgeMinM: 3.2,
  /** Ribbon rims go all the way down within rimFullM of the hull and not at all beyond rimZeroM, m. */
  rimFullM: 45,
  rimZeroM: 60,
} as const;

/** Metres by which a sheet vertex of local spacing `spacing` grows the hollow's footprint. */
export function sheetHollowGrow(spacing: number): number {
  return Math.max(spacing * HULL_FLOOR.sheetEdgePerSpacing, HULL_FLOOR.sheetEdgeMinM) + HULL_FLOOR.ribbonReachM;
}

/** Seconds of water time after which a hollow with no new report of its boat closes. */
const HULL_STALE_S = 0.25;

/** How deep the hollow is for a surface `submerged` metres over the hull's origin. */
export function hullHollowDepth(submerged: number): number {
  return Number.isFinite(submerged) ? clamp(submerged - HULL_HOLLOW.freeboard, 0, HULL_HOLLOW.maxDepth) : 0;
}

/**
 * CPU mirror of the hollow's footprint: the share of its depth at (along, across) from the hull. With `grow`, the
 * share is never less than the plain share anywhere within `grow` metres.
 */
export function hullHollowShare(along: number, across: number, grow = 0): number {
  const h = HULL_HOLLOW;
  const ahead = 1 - smoothstep(h.aheadFull + grow, h.aheadZero + grow, along);
  const astern = 1 - smoothstep(h.aftFull + grow, h.tailEnd + grow, -along);
  const half = h.halfFull + Math.max(0, grow - along - h.aftFull) * h.flare + grow;
  return ahead * astern * (1 - smoothstep(half, half + h.halfZero - h.halfFull, Math.abs(across)));
}

/** RMS slope of the two specular ripple layers. Constant: the beat and highs only move energy between them. */
export const SPEC_RIPPLE_SLOPE = 0.05;
export const SPEC_RIPPLES = [
  { wavelength: 1.45, dirX: 0.8, dirZ: 0.6, rate: 5.1 },
  { wavelength: 0.62, dirX: -0.35, dirZ: 0.936750, rate: 8.3 },
] as const;

/** Rows of pools repeat every this many metres along the course (the honeycomb's long period). */
export const POOL_ROW_M = DMT_POOL_SPACING_M * Math.sqrt(3);

/**
 * The rim of both channel edges, in metres from the edge toward the middle: a black road from inkFrom to inkTo, the
 * blazing core line, a lane of arrows, and a fine inner thread.
 */
export const EDGE_RIM = {
  inkFrom: -0.3, inkTo: 3.4, core: 0.85, coreHalf: 0.36, laneFrom: 1.5, laneTo: 2.55, thread: 2.95, threadHalf: 0.11,
  /** Metres from one arrow to the next (before the lap is divided into a whole number of them). */
  arrowM: 12.9,
  /** How fast the arrows run down the course on their own, m/s. */
  arrowFlowMps: 7,
  /** How far the arrow's tip leads its wings, m per metre across the lane. */
  arrowSlant: 4.2,
} as const;
/** Linear light of the two edges: cyan on the left, hot pink on the right. */
export const EDGE_LEFT: readonly [number, number, number] = [0.0, 0.88, 1.0];
export const EDGE_RIGHT: readonly [number, number, number] = [1.0, 0.03, 0.42];

/** Sea outside the channel and inside it: shares of the water's light. */
export const SEA_LEVEL_OUTSIDE = 0.45;
export const SEA_LEVEL_INSIDE = 1;
/** The most the water's reflection covers its own patterns. */
export const MAX_REFLECTION = 0.14;
/** Share of one frame's travel (at 60 frames a second) that blurs the water's fine detail. */
export const MOTION_BLUR_SHARE = 0.14;
/**
 * Whitewater wears one dim colour per zone, this share of the zone's foam hue times the water's own foam lighting.
 * One colour, so the foam that lies all over the water never turns into coloured confetti, and low enough that a
 * wake never turns into a white sheet.
 */
export const FOAM_LEVEL = 0.11;
/** How far each foam hue is pushed from white toward its zone's colour. */
export const FOAM_HUE_SHARE = 0.7;
/**
 * The Melting Spillway is the opening water, with the whole field's wakes on it: it carries this much less of the
 * water's pattern than the other zones.
 */
export const MELT_CALM = 0.45;

/**
 * The calm pattern of the water: metres from one petalled ring to the next, how far the petals bend a ring, and the
 * linear light of the rings, of the currents between the blooms and of each bloom's heart, at Trip Intensity 1.
 * WATER_PATTERN is the share of that light left at Trip Intensity [0, 1].
 */
export const WATER_CALM = {
  ringM: 5.4, petalM: 0.7, petals: 8, flowRings: 0.3,
  ring: 0.17, current: 0.07, heart: 0.1,
  /** The beat lifts the pattern by this share at most: a gentle swell. */
  beat: 0.2,
} as const;
export const WATER_PATTERN: readonly [number, number] = [0.35, 1];

/** The dark body of the water per zone, linear light, ZONE_KEYS order: deep violet, teal blue, wine, emerald. */
export const WATER_BODY: readonly (readonly [number, number, number])[] = [
  [0.024, 0.014, 0.078], [0.003, 0.03, 0.068], [0.048, 0.012, 0.066], [0.004, 0.033, 0.044],
];

/** The mercury disks of the Mobius Rapids: metres between centres, and radius. */
export const HYPER_DISK = { spacingM: 90, radiusM: 24 } as const;
/**
 * Where the funnel of the Ego climb converges, and the splashdown mandala. Everything hangs on the ride's named Ego Lip
 * (tracks/layouts/ride/landmarks.ts: real s 4412, 230 m of light waterfall up to it) by OFFSETS, so moving the lip moves
 * the funnel and the mandala with it. tests pin the landmark to the geometry.
 */
export const EGO_LIP_S: number = RIDE_LANDMARKS.lip.s;
/**
 * The funnel's fade, as offsets from the lip, m. It fades in a few metres after the climb starts (the Kaleidoscope Vortex
 * has just let go of the boat at lip - 224), over 68 m, and out as the boat reaches the lip.
 */
export const EGO_FUNNEL_FADE = { inFrom: -222, inTo: -154, outFrom: -4, outTo: 20 } as const;
/** Centre of the splashdown mandala, m past the lip: the median flight with no vault lands about 325 m past it. */
export const SPLASH_PAST_LIP_M = 330;
export const SPLASH_MANDALA = { s: EGO_LIP_S + SPLASH_PAST_LIP_M, radiusM: 34 } as const;

/** Jewel families per zone, ZONE_KEYS order: [centre, span] in turns of the jewel wheel. */
export const ZONE_PALETTES: readonly (readonly [number, number])[] = [
  [0.5, 0.998], [0.34, 0.74], [0.93, 0.84], [0.5, 0.998],
];

/** Large-area hues (sRGB hex), exported for the palette lint. */
export const TRIP_WATER_HUES = {
  foam: ['#b48cff', '#35b8ff', '#ff4fd8', '#20ff9a'],
} as const;

// ───────────────────────────── CPU: vertex data ─────────────────────────────

/**
 * Writes one vertex of aTrip: (mainS, junction weight, tangent x, tangent z), the tangent as long as the channel is
 * half wide. The junction weight is 0 on side branches, which carry no swell.
 */
export function writeTripVertex(
  out: Float32Array, vertex: number, branch: number, mainS: number, tx: number, tz: number, field: BeatSwellField,
  halfWidth = 1,
): void {
  const o = vertex * 4;
  const length = Math.hypot(tx, tz);
  out[o] = mainS;
  out[o + 1] = branch === 0 ? junctionWeight(mainS, field.joints, field.length) : 0;
  // the tangent's LENGTH carries the channel's half width; the shader normalises the direction
  const reach = Number.isFinite(halfWidth) && halfWidth > 0.5 ? halfWidth : 1;
  out[o + 2] = length > 1e-6 ? (tx / length) * reach : 0;
  out[o + 3] = length > 1e-6 ? (tz / length) * reach : reach;
}

export interface TripSplineSource {
  sampleAt(branch: number, s: number, u: number, out: TrackSample): TrackSample;
  /** With these two (TrackSpline has them), skirts that hang over a lower channel are tucked under it. */
  readonly branchCount?: number;
  samples?(branch: number): readonly TuckNode[];
}

/** What tuckSkirtsUnderRoutes reads of a spline node. */
export interface TuckNode { x: number; y: number; z: number; rx: number; rz: number; w: number; bankTan: number }

export interface TripRibbonSource {
  branch: number;
  columns: number;
  rows: number;
  geo: Float32Array; // (s, u, seabed depth, shore distance) per vertex
  /** xyz per vertex; with it, buildTripAttribute also tucks this ribbon's skirt under any lower channel. */
  position?: Float32Array;
  /** Per vertex, m to add to the row's main-line distance to get what physics reports there (own vertices only). */
  mainShift?: Float32Array;
}

/** Where a merged vertex takes its water from, when it is not its own ribbon. */
export interface TripWinner { branch: number; s: number; u: number }

/** How far a skirt vertex must stand over another channel's water to be tucked, and where it is put, m. */
export const SKIRT_TUCK = { over: 0.35, under: 0.3, most: 6, margin: 1.5 } as const;
const TUCK_CELL = 24;
/** How far past a segment's ends (as a share of its length) a skirt vertex still counts as over it. */
const TUCK_END_PAD = 0.15;

/**
 * A channel's skirt (outside its half width) is only scenery water, but the mesh builder merges two sheets only when
 * they are within 0.4 m of each other. Where a skirt hangs further than that OVER another channel's racing water, a
 * boat down there is drawn under it: at the Mirror Aisle mouth the main channel's open-water skirt lay up to 2.2 m
 * over the water physics floats boats on, and hid them. Such vertices are put just under the lower channel's water.
 * Only this course's ribbons come through here, and no channel's own water moves. Returns how many it moved.
 */
export function tuckSkirtsUnderRoutes(spline: TripSplineSource, ribbon: TripRibbonSource, scratch: TrackSample): number {
  const { branch, columns, rows, geo, position } = ribbon;
  const count = spline.branchCount;
  if (!position || !spline.samples || !count) return 0;
  const grid = new Map<string, { a: TuckNode; b: TuckNode }[]>();
  for (let other = 0; other < count; other++) {
    if (other === branch) continue;
    const nodes = spline.samples(other);
    for (let i = 0; i + 1 < nodes.length; i++) {
      const segment = { a: nodes[i]!, b: nodes[i + 1]! };
      const reach = Math.max(segment.a.w, segment.b.w) + SKIRT_TUCK.margin + 3;
      const { a, b } = segment;
      // every cell the segment's box (grown by the reach) touches, not just the ones round its first node: a route's nodes
      // are 16 m apart, and a skirt vertex beside the far end of a segment would otherwise find nothing to tuck under
      for (let ix = Math.floor((Math.min(a.x, b.x) - reach) / TUCK_CELL); ix <= Math.floor((Math.max(a.x, b.x) + reach) / TUCK_CELL); ix++) {
        for (let iz = Math.floor((Math.min(a.z, b.z) - reach) / TUCK_CELL); iz <= Math.floor((Math.max(a.z, b.z) + reach) / TUCK_CELL); iz++) {
          const key = ix + "," + iz;
          const list = grid.get(key);
          if (list) list.push(segment);
          else grid.set(key, [segment]);
        }
      }
    }
  }
  let moved = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const v = r * columns + c;
      const x = position[v * 3]!;
      const y = position[v * 3 + 1]!;
      const z = position[v * 3 + 2]!;
      const near = grid.get(Math.floor(x / TUCK_CELL) + "," + Math.floor(z / TUCK_CELL));
      if (!near) continue;
      if (Math.abs(geo[v * 4 + 1]!) <= spline.sampleAt(branch, geo[v * 4]!, 0, scratch).halfWidth) continue;
      let target = y;
      for (const { a, b } of near) {
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const len2 = abx * abx + abz * abz;
        if (len2 < 1e-9) continue;
        const t = ((x - a.x) * abx + (z - a.z) * abz) / len2;
        // A little past either end still counts: on the outside of a bend two neighbouring segments leave a wedge that no
        // perpendicular reaches (0.8 m wide at 8 m out on a 110 m turn), and a skirt vertex in it was never tucked.
        if (t < -TUCK_END_PAD || t > 1 + TUCK_END_PAD) continue;
        const k = clamp(t, 0, 1);
        const u = (x - a.x - abx * t) * (a.rx + (b.rx - a.rx) * k) + (z - a.z - abz * t) * (a.rz + (b.rz - a.rz) * k);
        const half = a.w + (b.w - a.w) * k;
        if (Math.abs(u) > half + SKIRT_TUCK.margin) continue;
        const surface = a.y + (b.y - a.y) * k
          + clamp(u, -half, half) * (a.bankTan + (b.bankTan - a.bankTan) * k);
        const over = y - surface;
        if (over > SKIRT_TUCK.over && over < SKIRT_TUCK.most) target = Math.min(target, surface - SKIRT_TUCK.under);
      }
      if (target < y) {
        position[v * 3 + 1] = target;
        moved++;
      }
    }
  }
  return moved;
}

/**
 * aTrip for one ribbon. mainS is unwrapped along each column, so no triangle ever interpolates from L back to 0:
 * the closing row of the main loop (written with s = 0) gets the lap length, and a branch or merged vertex across
 * the line may fall just outside 0..L. Every swell and zone function is periodic over L, so heights still match.
 * `winnerOf` returns the owner of a merged vertex, or null.
 */
export function buildTripAttribute(
  spline: TripSplineSource, ribbon: TripRibbonSource, field: BeatSwellField,
  scratch: TrackSample, winnerOf?: (vertex: number) => TripWinner | null,
): Float32Array {
  const { branch, columns, rows, geo } = ribbon;
  tuckSkirtsUnderRoutes(spline, ribbon, scratch);
  const out = new Float32Array(rows * columns * 4);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const v = r * columns + c;
      const winner = winnerOf?.(v) ?? null;
      const owner = winner ? winner.branch : branch;
      const sample = spline.sampleAt(owner, winner ? winner.s : geo[v * 4]!, winner ? winner.u : geo[v * 4 + 1]!, scratch);
      // an owner's s is already the projected one
      const mainS = sample.mainS + (winner ? 0 : ribbon.mainShift?.[v] ?? 0);
      writeTripVertex(out, v, owner, mainS, sample.tx, sample.tz, field, sample.halfWidth);
      if (r > 0) {
        const previous = out[(v - columns) * 4]!;
        out[v * 4] = previous + wrapDelta(mainS, previous, field.length);
      }
    }
  }
  return out;
}

/** CPU mirror of the vertex shader's swell, m. Equals beatSwell().h where `weight` is the junction weight. */
export function tripSwellHeightCpu(mainS: number, weight: number, time: number, field: BeatSwellField): number {
  const w = (mainS * TAU) / field.wavelength + swellPhase(time);
  return (swellAmplitude(time, field.gain) * weight * (Math.cos(w) + 0.2 * Math.cos(2 * w))) / 1.2;
}

/** Add this to the water's waveBound (the deepest possible trough). */
export function tripWaveBound(field: BeatSwellField): number {
  return SWELL_MAX_M * field.gain + BASS_RIPPLE_M;
}

// ───────────────────────────── CPU: zones, sparkle, ripples ─────────────────────────────

/** Zone centres and half spans in ZONE_KEYS order, the form the shader evaluates without branches. */
export interface TripZoneSlots {
  mid: [number, number, number, number];
  half: [number, number, number, number];
}

const ABSENT = -1e6;

export function tripZoneSlots(zones: readonly ZoneDef[], lapLength: number): TripZoneSlots {
  const slots: TripZoneSlots = { mid: [0, 0, 0, 0], half: [ABSENT, ABSENT, ABSENT, ABSENT] };
  if (zones.length === 0) {
    slots.half[0] = lapLength;
    return slots;
  }
  zones.forEach((zone, i) => {
    const k = Math.max(0, ZONE_KEYS.indexOf(zone.key));
    const span = zones.length === 1 ? lapLength : wrap(zones[(i + 1) % zones.length]!.s0 - zone.s0, lapLength);
    slots.mid[k] = wrap(zone.s0 + span / 2, lapLength);
    // a single zone covers the whole lap, with no seam to blend across
    slots.half[k] = zones.length === 1 ? lapLength : span / 2;
  });
  return slots;
}

/** CPU mirror of tripZoneWeightsNode. Agrees with core/trip zoneWeights for zones longer than the blend. */
export function tripZoneWeightsCpu(
  mainS: number, slots: TripZoneSlots, blendM: number, lapLength: number, out: ZoneWeights,
): ZoneWeights {
  const h = Math.max(blendM / 2, 0.01);
  let sum = 0;
  for (let k = 0; k < 4; k++) {
    const d = Math.abs(wrapDelta(mainS, slots.mid[k]!, lapLength));
    const half = slots.half[k]!;
    out[k] = 1 - smoothstep(half - h, half + h, d);
    sum += out[k]!;
  }
  for (let k = 0; k < 4; k++) out[k] = out[k]! / Math.max(sum, 1e-4);
  return out;
}

/** Amplitude shares of the two specular ripple layers; their squares always sum to 1. */
export function specRippleWeights(highs: number, kick: number): [number, number] {
  const angle = 0.3 + 0.7 * clamp(kick, 0, 1) + 0.35 * clamp(highs, 0, 1);
  return [Math.cos(angle), Math.sin(angle)];
}

// ───────────────────────────── uniforms ─────────────────────────────

export interface TripWaterSetup {
  trip: TripUniforms;
  zones: readonly ZoneDef[];
  blendM: number;
  lapLength: number;
  swell: BeatSwellField;
}

/** Everything the trip water adds to the shader, beyond TripUniforms. One per water system. */
export class TripWaterUniforms {
  readonly trip: TripUniforms;
  readonly field: BeatSwellField;
  // vertex and fragment scalars (object group)
  readonly uSwellAmp: Node = T.uniform(0);
  readonly uSwellPhase: Node = T.uniform(0);
  readonly uSwellK: Node;
  readonly uRipplePhase: Node = T.uniform(0);
  readonly uRippleK: Node;
  // fragment only
  readonly uZoneMid: Node;
  readonly uZoneHalf: Node;
  readonly uBlendHalf: Node;
  readonly uLapLength: Node;
  /** Metres of pattern per metre of course, so that whole rows of pools fit the lap. */
  readonly uAlongScale: Node;
  /** Dream offsets, m: of the pools and weave, and of the rim's arrows (which also flow on their own). */
  readonly uDream: Node = T.uniform(0);
  readonly uArrowShift: Node = T.uniform(0);
  /** Metres between arrows and between mercury disks, so that whole ones fit the lap. */
  readonly uArrowM: Node;
  readonly uDiskM: Node;
  /** Metres of motion blur: the footprint no water detail goes below. */
  readonly uMotion: Node = T.uniform(0);
  readonly uSpecPhaseA: Node = T.uniform(0);
  readonly uSpecPhaseB: Node = T.uniform(0);
  /** The hull hollow: the followed hull (x, z, heading x, z)... */
  readonly uHull: Node = T.uniform(new THREE.Vector4(0, 0, 0, -1));
  /** ...and its surface (height at the hull, rise per m toward +x, +z) with the hollow's depth, 0 when none. */
  readonly uHullPlane: Node = T.uniform(new THREE.Vector4(-1e6, 0, 0, 0));
  private hullSeen = 0;
  private hullAt = NaN;
  readonly slots: TripZoneSlots;
  private dream = 0;
  private carried = 0;
  private speed = 0;
  private lastTime = NaN;
  private lastS = 0;
  private readonly arrowM: number;

  constructor(setup: TripWaterSetup) {
    this.trip = setup.trip;
    this.field = setup.swell;
    const L = setup.lapLength;
    this.slots = tripZoneSlots(setup.zones, L);
    const rippleLength = L / Math.max(1, Math.round(L / BASS_RIPPLE_WAVELENGTH_M));
    this.uSwellK = T.uniform(TAU / setup.swell.wavelength);
    this.uRippleK = T.uniform(TAU / rippleLength);
    this.uZoneMid = T.uniform(new THREE.Vector4(...this.slots.mid));
    this.uZoneHalf = T.uniform(new THREE.Vector4(...this.slots.half));
    this.uBlendHalf = T.uniform(Math.max(setup.blendM / 2, 0.01));
    this.uLapLength = T.uniform(L);
    this.uAlongScale = T.uniform((Math.max(1, Math.round(L / POOL_ROW_M)) * POOL_ROW_M) / L);
    this.arrowM = L / Math.max(1, Math.round(L / EDGE_RIM.arrowM));
    this.uArrowM = T.uniform(this.arrowM);
    this.uDiskM = T.uniform(L / Math.max(1, Math.round(L / HYPER_DISK.spacingM)));
    this.update(0);
  }

  /** The pools' dream offset and the arrows' shift, m (diagnostics and tests). */
  offsets(): { dream: number; arrows: number; speed: number } {
    return { dream: this.dream, arrows: this.carried, speed: this.speed };
  }

  /** Once per frame with the same time the physics water uses. Allocates nothing. */
  update(time: number): void {
    const t = Number.isFinite(time) ? time : 0;
    this.uSwellAmp.value = swellAmplitude(t, this.field.gain);
    this.uSwellPhase.value = swellPhase(t);
    this.uRipplePhase.value = wrap(-TAU * BASS_RIPPLE_HZ * t, TAU);
    this.uSpecPhaseA.value = wrap(t * SPEC_RIPPLES[0].rate, TAU);
    this.uSpecPhaseB.value = wrap(t * SPEC_RIPPLES[1].rate, TAU);

    // how fast the camera runs along the course, from the followed boat; cuts and teleports do not count
    const along = this.trip.course.focusMainS;
    const dt = t - this.lastTime;
    const lap = this.uLapLength.value as number;
    const running = dt > 1e-4 && dt < 0.25;
    if (running) {
      const moved = wrapDelta(along, this.lastS, lap);
      if (Math.abs(moved) < 30) this.speed += (clamp(moved / dt, -150, 150) - this.speed) * Math.min(1, dt * 4);
    } else if (!(Math.abs(dt) < 0.25)) {
      // a new race or a long jump in time (a paused frame jitters by less than that and keeps the speed)
      this.speed = 0;
    }
    const step = running ? dt : 0;
    this.lastTime = t;
    this.lastS = along;
    // the pools are carried above DREAM_HZ rows a second; the arrows run ahead and are carried the same way
    this.dream = dreamAdvance(this.dream, this.speed, DMT_POOL_SPACING_M, step, DMT_POOL_SPACING_M * 4096);
    this.carried = (this.carried + step * (EDGE_RIM.arrowFlowMps
      + Math.max(0, this.speed - EDGE_RIM.arrowFlowMps - DREAM_HZ * this.arrowM))) % (this.arrowM * 4096);
    this.uDream.value = this.dream;
    this.uArrowShift.value = this.carried;
    this.uMotion.value = Math.min(0.3, (Math.abs(this.speed) / 60) * MOTION_BLUR_SHARE);
    this.updateHull(t);
  }

  /**
   * The hollow follows the boat RainbowWakes reports. Without a new report it holds its last frame (a pause), until
   * the water's clock has moved on or back by more than HULL_STALE_S: then that boat is gone.
   */
  private updateHull(t: number): void {
    const p = this.trip.course.player;
    const fresh = p.seen !== this.hullSeen;
    this.hullSeen = p.seen;
    const hull = this.uHull.value as THREE.Vector4;
    const plane = this.uHullPlane.value as THREE.Vector4;
    if (!p.present || (!fresh && !(Math.abs(t - this.hullAt) <= HULL_STALE_S))) {
      plane.w = 0;
      return;
    }
    if (!fresh) return;
    this.hullAt = t;
    const swell = p.branch === 0
      ? tripSwellHeightCpu(p.mainS, junctionWeight(p.mainS, this.field.joints, this.field.length), t, this.field) : 0;
    const surface = p.baseY + swell;
    const depth = hullHollowDepth(surface - p.y);
    if (!Number.isFinite(p.x + p.z + p.fx + p.fz + p.gradX + p.gradZ + surface)) {
      plane.w = 0;
      return;
    }
    hull.set(p.x, p.z, p.fx, p.fz);
    plane.set(surface, p.gradX, p.gradZ, depth);
  }

  /** The hollow now: its depth, m, and where it is (diagnostics and tests). */
  hollow(): { depth: number; x: number; z: number; surface: number } {
    const hull = this.uHull.value as THREE.Vector4;
    const plane = this.uHullPlane.value as THREE.Vector4;
    return { depth: plane.w, x: hull.x, z: hull.y, surface: plane.x };
  }
}

// ───────────────────────────── vertex ─────────────────────────────

export function tripAttributeNode(): Node {
  return T.attribute(TRIP_ATTRIBUTE, 'vec4');
}

/** The varying the ribbon vertex shader assigns from aTrip (the horizon sheet assigns vec4(0, 0, 0, 1)). */
export function tripVarying(): Node {
  return T.varyingProperty('vec4', 'vwTrip');
}

/** Reduced phase of a wave of wavenumber k along mainS. */
function phaseNode(mainS: Node, k: Node, offset: Node): Node {
  return T.fract(mainS.mul(k).add(offset).div(TAU)).mul(TAU);
}

/** TSL mirror of beatSwell height, m. Add to the macro offset BEFORE the skirt fade. */
export function tripSwellNode(w: TripWaterUniforms, aTrip: Node): Node {
  const th = phaseNode(aTrip.x, w.uSwellK, w.uSwellPhase);
  return w.uSwellAmp.mul(aTrip.y).mul(T.cos(th).add(T.cos(th.mul(2)).mul(0.2))).div(1.2);
}

/** Visual-only ripple travelling along the course, at most BASS_RIPPLE_M, calmed around hulls. */
export function tripBassRippleNode(w: TripWaterUniforms, aTrip: Node, calm: Node): Node {
  const drive = T.clamp(w.trip.uBass, 0, 1); // flash-safe: geometry
  return T.sin(phaseNode(aTrip.x, w.uRippleK, w.uRipplePhase)).mul(drive).mul(BASS_RIPPLE_M).mul(calm);
}

/**
 * TSL mirror of hullHollowShare at world `xz`, closed for water far from the hull's own surface at height `y`.
 * `grow` is the horizon sheet's grown footprint (a node, in metres); the ribbons pass none.
 */
function hullShareNode(w: TripWaterUniforms, xz: Node, y: Node, slack: Node, grow: Node = T.float(0)): Node {
  const { vec2, float, abs, max, dot, smoothstep: smooth } = T;
  const h = HULL_HOLLOW;
  const d = xz.sub(w.uHull.xy);
  const along = dot(d, w.uHull.zw);
  const across = abs(dot(d, vec2(w.uHull.w.negate(), w.uHull.z)));
  const ahead = float(1).sub(smooth(grow.add(h.aheadFull), grow.add(h.aheadZero), along));
  const astern = float(1).sub(smooth(grow.add(h.aftFull), grow.add(h.tailEnd), along.negate()));
  const half = max(grow.sub(along).sub(h.aftFull), 0).mul(h.flare).add(h.halfFull).add(grow);
  const side = float(1).sub(smooth(half, half.add(h.halfZero - h.halfFull), across));
  const own = w.uHullPlane.x.add(dot(d, w.uHullPlane.yz));
  const level = float(1).sub(smooth(slack.add(h.levelFull), slack.add(h.levelZero), abs(y.sub(own))));
  return ahead.mul(astern).mul(side).mul(level);
}

/** How far the hull hollow lowers the drawn surface at this vertex (0 or negative), m. */
export function tripHullHollowNode(w: TripWaterUniforms): Node {
  // the ribbon's positions are world positions, and y is the base water height
  const p = T.positionLocal;
  return hullShareNode(w, p.xz, p.y, T.float(0)).mul(w.uHullPlane.w).negate();
}

/**
 * How far a horizon sheet vertex at world `xz`, resting at height `baseY`, goes down for the hollow (0 or positive),
 * m. `spacing` is the vertex's aSpacing; `waveBound` the most any wave moves the water. See HULL_FLOOR.
 */
export function tripSheetHollowNode(
  w: TripWaterUniforms, xz: Node, baseY: Node, spacing: Node, waveBound: Node,
): Node {
  const grow = T.max(spacing.mul(HULL_FLOOR.sheetEdgePerSpacing), HULL_FLOOR.sheetEdgeMinM)
    .add(HULL_FLOOR.ribbonReachM);
  // the sheet counts as the hull's own water wherever it could reach into the hollow, waves included
  const slack = waveBound.add(w.uHullPlane.w);
  return hullShareNode(w, xz, baseY, slack, grow).mul(w.uHullPlane.w);
}

/** How much further a ribbon's tucked-under rim at world `xz` goes down while the hollow is open (0 or positive), m. */
export function tripRimDropNode(w: TripWaterUniforms, xz: Node): Node {
  const near = T.float(1).sub(
    T.smoothstep(HULL_FLOOR.rimFullM, HULL_FLOOR.rimZeroM, T.length(xz.sub(w.uHull.xy))),
  );
  return near.mul(w.uHullPlane.w);
}

/** Everything the vertex stage adds, m. The caller multiplies by the ribbon's skirt fade. */
export function tripVertexOffsetNode(w: TripWaterUniforms, aTrip: Node, calm: Node): Node {
  return tripSwellNode(w, aTrip).add(tripBassRippleNode(w, aTrip, calm)).add(tripHullHollowNode(w));
}

// ───────────────────────────── fragment: slopes ─────────────────────────────

/** (dh/dx, dh/dz) of the swell and bass ripple, from the interpolated aTrip. Add to the macro slope. */
export function tripSwellSlopeNode(w: TripWaterUniforms, vTrip: Node, calm: Node): Node {
  const { sin, cos, clamp: clampN, max, length, vec2 } = T;
  const th = phaseNode(vTrip.x, w.uSwellK, w.uSwellPhase);
  const swell = w.uSwellAmp.mul(vTrip.y).mul(w.uSwellK)
    .mul(sin(th).negate().sub(sin(th.mul(2)).mul(0.4))).div(1.2);
  const drive = clampN(w.trip.uBass, 0, 1); // flash-safe: geometry
  const ripple = cos(phaseNode(vTrip.x, w.uRippleK, w.uRipplePhase)).mul(w.uRippleK)
    .mul(drive).mul(BASS_RIPPLE_M).mul(calm);
  const tangent = vec2(vTrip.z, vTrip.w);
  // the walls of the hull hollow, shaded (a displaced y can be the whole depth below its base: that much slack)
  const world = T.positionWorld;
  const E = 0.5;
  const depth = w.uHullPlane.w.mul(-HULL_HOLLOW.shadeSlope / E);
  const here = hullShareNode(w, world.xz, world.y, w.uHullPlane.w);
  const hollow = vec2(
    hullShareNode(w, world.xz.add(vec2(E, 0)), world.y, w.uHullPlane.w).sub(here),
    hullShareNode(w, world.xz.add(vec2(0, E)), world.y, w.uHullPlane.w).sub(here),
  ).mul(depth);
  return tangent.div(max(length(tangent), 0.5)).mul(swell.add(ripple)).add(hollow);
}

/**
 * Specular ripple slopes. A beat (rippleKick) and the highs shift phase and move slope energy into the finer
 * layer; the total slope energy stays constant. Faded out before the waves alias. Add to the detail slope.
 */
export function tripDetailSlopeNode(w: TripWaterUniforms, xz: Node, footprint: Node): Node {
  const { vec2, float, cos, sin, dot, clamp: clampN, smoothstep: smooth } = T;
  const kick = clampN(w.trip.uRippleKick, 0, 1);
  const sharp = clampN(w.trip.uHighs, 0, 1);
  const angle = float(0.3).add(kick.mul(0.7)).add(sharp.mul(0.35));
  const shares = [cos(angle), sin(angle)];
  const phases = [w.uSpecPhaseA, w.uSpecPhaseB];
  let slope: Node = vec2(0);
  for (let i = 0; i < SPEC_RIPPLES.length; i++) {
    const wave = SPEC_RIPPLES[i]!;
    const dir = vec2(wave.dirX, wave.dirZ);
    const k = TAU / wave.wavelength;
    const theta = dot(xz, dir).mul(k).sub(phases[i]).add(kick.mul(1.6));
    // both layers carry the same RMS slope per unit share
    const alias = float(1).sub(smooth(wave.wavelength * 0.15, wave.wavelength * 0.45, footprint));
    slope = slope.add(dir.mul(cos(theta).mul(shares[i]).mul(SPEC_RIPPLE_SLOPE * Math.SQRT2).mul(alias)));
  }
  return slope;
}

// ───────────────────────────── fragment: materials ─────────────────────────────

/** Zone weights (melt, mobius, cathedral, ego) at mainS, summing to 1. */
export function tripZoneWeightsNode(w: TripWaterUniforms, mainS: Node): Node {
  const { vec4, abs, floor, max, smoothstep: smooth, dot } = T;
  const raw = vec4(mainS).sub(w.uZoneMid);
  const wrapped = abs(raw.sub(floor(raw.div(w.uLapLength).add(0.5)).mul(w.uLapLength)));
  const weights = vec4(1).sub(smooth(w.uZoneHalf.sub(w.uBlendHalf), w.uZoneHalf.add(w.uBlendHalf), wrapped));
  return weights.div(max(dot(weights, vec4(1)), 1e-4));
}

function hexNode(hex: string): Node {
  const n = parseInt(hex.slice(1), 16);
  const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return T.vec3(linear(((n >> 16) & 255) / 255), linear(((n >> 8) & 255) / 255), linear((n & 255) / 255));
}

/** Neon foam tint with linear luma exactly 1: multiply the existing foam (and chute white) lighting by it. */
export function tripFoamTintNode(weights: Node): Node {
  const [a, b, c, d] = TRIP_WATER_HUES.foam.map(hexNode);
  const hue = a.mul(weights.x).add(b.mul(weights.y)).add(c.mul(weights.z)).add(d.mul(weights.w));
  return equalLumaNode(T.mix(T.vec3(1), hue, FOAM_HUE_SHARE), 1);
}

/** What MasterWaterShader's fragment already has at the point where it mixes body and reflection. */
export interface TripSurfaceInputs {
  vTrip: Node; // interpolated aTrip
  across: Node; // v.track.y: lateral offset across the channel, m
  xz: Node;
  footprint: Node; // pixel footprint, m
  N: Node;
  V: Node;
  L: Node; // toward the sun
  NoV: Node;
  environment: Node; // PMREM reflection along the lifted ray
  fresnel: Node;
  refracted: Node; // absorbed refraction plus subsurface scattering
  sunLight: Node;
  wakeFoam: Node; // wake, event and ripple-simulation foam: excites the water into rainbow rings
  foam: THREE.Texture; // the water.foam texture already bound (the DMT water needs no texture of its own)
  horizon: boolean; // the horizon sheet is the far sea
}

export interface TripSurface {
  /** Replaces the water's body + reflection mix. Foam, glint, whitewater and fog go on top as before. */
  color: Node;
  /** Add to the emissive MRT value... */
  emissive: Node;
  /** ...and multiply that whole emissive value (existing glint included) by this, once. */
  gain: Node;
  foamTint: Node;
  weights: Node;
}

/** The far sea: a dim quasicrystal, with one giant mandala lying under the sky river. */
function farSea(w: TripWaterUniforms, i: TripSurfaceInputs): { color: Node; glow: Node } {
  const { vec2, vec3, vec4, length, max, clamp: clampN, mix, If, float } = T;
  const u = w.trip.dmt;
  const centre = T.uniform(w.trip.seaCentre);
  const signal = T.Fn(() => {
    const xz = vec2(i.xz).toVar();
    const px = max(float(i.footprint), 0.05).mul(WORLD_SOFTEN).toVar();
    const q = xz.sub(centre).div(260).toVar();
    const out = vec4(0.5, 0.48, 0.1, 0.18).toVar();
    If(length(q).lessThan(1.25), () => {
      out.assign(dmtSignalNode('mandala', q, px.div(260), u, 'low'));
    }).Else(() => {
      const woven = dmtSignalNode('quasicrystal', xz.div(47), px.div(47), u, 'low').toVar();
      woven.x.addAssign(0.3);
      out.assign(woven);
    });
    return out;
  })().toVar();
  const look = { palette: u.palette, hue: u.hue.add(0.12), pulse: u.c.x };
  const body = worldCeilingNode(
    dmtColorNode(signal, look).mul(0.16).mul(worldLevelNode(w.trip)), worldCeilingUniformNode(w.trip, 'water'),
  );
  return {
    color: mix(body, vec3(i.environment), clampN(i.fresnel, 0, MAX_REFLECTION)),
    glow: vec3(0),
  };
}

/** Call inside the fragment Fn. It takes no screen derivatives: the footprint is handed in. */
export function tripSurfaceNode(w: TripWaterUniforms, i: TripSurfaceInputs): TripSurface {
  const {
    If, float, vec2, vec3, abs, fract, max, min, mix, clamp: clampN, smoothstep: smooth, length, step, atan, cos, sin,
  } = T;
  const trip = w.trip;
  const u = trip.dmt;
  const detail = trip.detail;
  const pulse = u.c.x;
  const mainS = i.vTrip.x;
  const weights = (i.horizon ? T.vec4(1, 0, 0, 0) : tripZoneWeightsNode(w, mainS)).toVar();
  const neon = tripFoamTintNode(weights);

  if (i.horizon) {
    const sea = farSea(w, i);
    return { color: sea.color.mul(trip.uGlow), emissive: sea.glow, gain: trip.uGlow, foamTint: neon.mul(0.14), weights };
  }

  // ── track coordinates: x across the channel, -y down the course ──
  const reach = max(length(vec2(i.vTrip.z, i.vTrip.w)), 0.5).toVar();
  const along = mainS.sub(w.uDream).mul(w.uAlongScale).toVar();
  const track = vec2(i.across, along.negate()).toVar();
  const footprint = max(float(i.footprint), 0.004).toVar();
  const blurred = max(footprint, w.uMotion).toVar();

  const family = (k: number, weight: Node): Node => vec2(...ZONE_PALETTES[k]!).mul(weight);
  const palette = family(0, weights.x).add(family(1, weights.y)).add(family(2, weights.z)).add(family(3, weights.w))
    .toVar();
  const body = vec3(...WATER_BODY[0]!).mul(weights.x).add(vec3(...WATER_BODY[1]!).mul(weights.y))
    .add(vec3(...WATER_BODY[2]!).mul(weights.z)).add(vec3(...WATER_BODY[3]!).mul(weights.w)).toVar();

  // ── the blooms: petalled rings pouring slowly out of each cell of a honeycomb, seen through the waves ──
  const cell = hexCell(track.add(i.N.xz.mul(0.7)).div(DMT_POOL_SPACING_M)).toVar();
  const local = cell.xy.mul(DMT_POOL_SPACING_M).toVar();
  const centre = cell.zw.mul(DMT_POOL_SPACING_M).toVar();
  const radius = length(local).toVar();
  // |angle| keeps the petals continuous across the cut of atan, whatever the fold order
  const petals = cos(abs(atan(local.y, local.x)).mul(WATER_CALM.petals).add(sin(u.a.z).mul(2)))
    .mul(WATER_CALM.petalM).mul(smooth(1.5, 5, radius));
  const turns = radius.add(petals).div(WATER_CALM.ringM)
    .sub(u.a.x.mul(WATER_CALM.flowRings)).sub(pulse.mul(0.08)).toVar();
  const wave = cos(turns.mul(TAU)).mul(0.5).add(0.5);
  // too small to resolve, the rings settle to their mean instead of shimmering
  const sharp = float(1).sub(smooth(WATER_CALM.ringM * 0.1, WATER_CALM.ringM * 0.34, blurred)).toVar();
  const ring = mix(float(0.31), wave.mul(wave).mul(wave), sharp).toVar();
  const bloom = float(1).sub(smooth(DMT_POOL_SPACING_M * 0.34, DMT_POOL_SPACING_M * 0.5, radius)).toVar();
  const heart = float(1).sub(smooth(0.7, 3, radius));
  // slow currents winding between the blooms, along the course
  const winding = sin(i.across.mul(0.36).add(sin(along.mul(0.062).add(u.a.x.mul(0.5))).mul(2.4)).add(along.mul(0.021)));
  const stream = winding.mul(0.5).add(0.5);
  const current = mix(float(0.27), stream.mul(stream).mul(stream), sharp).mul(float(1).sub(bloom)).toVar();

  // a smooth hue per bloom, turning outward with the radius
  const hueOfPool = fract(centre.x.mul(0.0317).add(centre.y.mul(0.0473)));
  const hue = palette.x.add(hueOfPool.sub(0.5).mul(palette.y).mul(0.45)).add(radius.mul(0.011))
    .add(u.hue.mul(0.35)).toVar();
  const amount = mix(float(WATER_PATTERN[0]), float(WATER_PATTERN[1]), clampN(trip.uIntensity, 0, 1))
    .mul(pulse.mul(WATER_CALM.beat).add(1)).mul(float(1).sub(weights.x.mul(MELT_CALM))).toVar();
  const light = body.add(
    dmtJewelNode(hue).mul(ring.mul(bloom).mul(WATER_CALM.ring))
      .add(dmtJewelNode(hue.add(0.3)).mul(current.mul(WATER_CALM.current)))
      .add(dmtJewelNode(hue.add(0.5)).mul(heart.mul(WATER_CALM.heart)))
      .mul(amount),
  );
  const ceiling = worldCeilingUniformNode(trip, 'water').toVar();
  const color = vec3(worldCeilingNode(light, ceiling)).toVar();

  /** A zone's own figure, laid into the water under the same ceiling (times lift). */
  const layer = (signal: Node, strength: Node, lift: number, turn: number): void => {
    const look = { palette, hue: u.hue.mul(0.35).add(turn), pulse: pulse.mul(0.6) };
    const figure = worldCeilingNode(dmtColorNode(signal, look).mul(0.3).add(body), ceiling.mul(lift));
    color.assign(mix(color, figure, strength.mul(amount.min(1))));
  };
  const soften = blurred.mul(WORLD_SOFTEN).toVar();

  // ── mobius: mercury disks holding a hyperbolic world ──
  If(weights.y.greaterThan(0.001), () => {
    const ds = fract(along.div(w.uDiskM)).sub(0.5).mul(w.uDiskM);
    const r = max(min(reach.sub(EDGE_RIM.inkTo + 0.6), HYPER_DISK.radiusM), 4).toVar();
    const q = vec2(i.across, ds).div(r).toVar();
    const out = length(q).toVar();
    If(out.lessThan(1.1), () => {
      const signal = dmtSignalNode('hyperbolic', q.mul(1.1), soften.div(r).mul(1.1), u, detail).toVar();
      layer(signal, weights.y.mul(smooth(1.0, 0.94, out)).mul(0.42), 1, 0.18);
    });
  });

  // ── cathedral: star tilework laid between the blooms ──
  If(weights.z.greaterThan(0.001), () => {
    const signal = dmtSignalNode('girih', vec2(i.across, along).div(7), soften.div(7), u, detail).toVar();
    layer(signal, weights.z.mul(float(1).sub(bloom)).mul(0.45), 1, 0.07);
  });

  // ── ego: a funnel converging on the lip, then the splashdown chrysanthemum ──
  If(weights.w.greaterThan(0.001), () => {
    const fade = EGO_FUNNEL_FADE;
    const climb = smooth(EGO_LIP_S + fade.inFrom, EGO_LIP_S + fade.inTo, mainS)
      .mul(float(1).sub(smooth(EGO_LIP_S + fade.outFrom, EGO_LIP_S + fade.outTo, mainS))).toVar();
    If(climb.greaterThan(0.001), () => {
      const q = vec2(i.across, float(EGO_LIP_S + 9).sub(mainS)).div(30).toVar();
      const signal = dmtSignalNode('tunnel', q, soften.div(30), u, detail).toVar();
      layer(signal, weights.w.mul(climb).mul(0.8), 1.15, 0.4);
    });
    const q = vec2(i.across, mainS.sub(SPLASH_MANDALA.s)).div(SPLASH_MANDALA.radiusM).toVar();
    const out = length(q).toVar();
    If(out.lessThan(1.5), () => {
      // it blooms outward on touchdown
      const scale = float(1.15).mul(float(1).sub(trip.uSplash.mul(0.35)));
      const signal = dmtSignalNode(
        'mandala', q.mul(scale), soften.div(SPLASH_MANDALA.radiusM).mul(1.15), u, detail,
      ).toVar();
      layer(signal, weights.w.mul(smooth(1.42, 1.05, out)).mul(trip.uSplash.mul(0.2).add(0.7)), 1.25, 0);
    });
  });

  // ── the channel stands out of the sea ──
  const edge = reach.sub(abs(i.across)).toVar();
  const inside = smooth(-1.4, 0.5, edge).toVar();
  const level = mix(float(SEA_LEVEL_OUTSIDE), float(SEA_LEVEL_INSIDE), inside).toVar();
  const surface = mix(color.mul(level), vec3(i.environment), clampN(i.fresnel, 0, MAX_REFLECTION))
    .add(vec3(i.refracted).mul(0.05)).toVar();

  // ── the rim of the course ──
  const soft = footprint.mul(1.1).toVar();
  const road = band(edge, EDGE_RIM.inkFrom, EDGE_RIM.inkTo, soft).toVar();
  surface.mulAssign(float(1).sub(road.mul(0.78)));
  // lines never get thinner than about a pixel and a half, so the rim carries into the distance
  const strip = (at: number, half: Node): Node => clampN(
    max(half, footprint.mul(0.85)).sub(abs(edge.sub(at))).div(soft).add(0.5), 0, 1,
  );
  const coreHalf = pulse.mul(0.07).add(EDGE_RIM.coreHalf);
  const core = strip(EDGE_RIM.core, coreHalf).toVar();
  const thread = strip(EDGE_RIM.thread, float(EDGE_RIM.threadHalf)).toVar();
  const laneMid = (EDGE_RIM.laneFrom + EDGE_RIM.laneTo) / 2;
  const arrowAt = fract(mainS.add(abs(edge.sub(laneMid)).mul(EDGE_RIM.arrowSlant)).sub(w.uArrowShift).div(w.uArrowM));
  const arrowSoft = max(footprint.div(w.uArrowM), 0.012);
  const arrows = clampN(float(0.2).sub(abs(arrowAt.sub(0.5))).div(arrowSoft).add(0.5), 0, 1);
  // too far to tell one arrow from the next, the lane settles to a steady glow
  const lane = mix(arrows, float(0.38), smooth(0.8, 2.6, footprint))
    .mul(band(edge, EDGE_RIM.laneFrom, EDGE_RIM.laneTo, soft)).toVar();
  const side = mix(vec3(...EDGE_LEFT), vec3(...EDGE_RIGHT), step(0, i.across)).toVar();
  // the beat lifts it a little; between beats it still shines: the road's edge is always there
  const beatLift = pulse.mul(0.18).add(1);
  const rim = side.mul(core.mul(1.9).add(lane.mul(0.9)).add(thread.mul(0.7))).mul(beatLift).toVar();
  const painted = clampN(max(core, max(lane, thread)), 0, 1);
  surface.assign(surface.mul(float(1).sub(painted)).add(rim));

  // whitewater: one dim colour per zone, held off the edges' dark road
  const foamTint = neon.mul(FOAM_LEVEL).mul(float(1).sub(road.mul(0.8)));

  return {
    color: max(surface.mul(trip.uGlow), vec3(0)),
    // only the course's edges glow into the bloom
    emissive: max(rim.mul(0.3), vec3(0)),
    gain: trip.uGlow,
    foamTint,
    weights,
  };
}
