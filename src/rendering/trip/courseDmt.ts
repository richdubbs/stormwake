/**
 * How the course's own surfaces wear the DMT library, so that every one of them agrees:
 *
 *  - THE GAME COMES FIRST. The picture has one brightness order: boats, hazards, rings and pickups are the brightest
 *    things; then the cyan and pink edges of the course; then walls and sky; the drivable water is the darkest and
 *    calmest. Every broad surface goes through worldCeilingNode, which keeps the hue and rolls the brightness off
 *    below its class's ceiling (WORLD_CEIL), so nothing large can wash out, turn white or flood the bloom.
 *  - TRIP INTENSITY IS ONLY HOW INTENSE THE WORLD IS: how bright and rich the surfaces may be (the ceilings and
 *    worldLevelNode), how much pattern the water carries, how fast and deep things move. It touches no screen
 *    effect, because there is none.
 *  - FINE DETAIL IS BLURRED AWAY (WORLD_SOFTEN): patterns are asked for with a wider pixel footprint, so their big
 *    shapes stay and their hair-thin lines melt into colour instead of fizzing round the route.
 *  - ONE beat swell, trip.dmt.c.x (the DMT drive's smooth pulse, timed by the race clock to peak on the beat).
 *    The library's colouriser already swells with it, so surfaces add NO further beat brightness of their own: the
 *    only other brightness factor is the slow governed glow (uGlow). Stacking pulses is what turns a swell into
 *    something that reads as a flash.
 *  - Geometry, scale and zoom may ride the same swell, so shapes and light move together on the beat.
 *  - DREAM OFFSETS: a full-contrast pattern standing still in the world would pass a fast boat many times a second
 *    and read as flicker. Past the speed at which a feature of period P would pass DREAM_HZ times a second, the
 *    pattern is carried along with the camera, so it never does.
 */
import { LUMA_B, LUMA_G, LUMA_R } from '../../core/flashSafety';
import { clamp, lerp, saturate } from '../../core/math';
import { T, type Node } from '../vfx/tsl';
import type { DmtDetail } from './dmt/core';
import { dmtColorNode, dmtGlowNode, type DmtLook } from './dmt/palette';
import type { TripUniforms } from './TripUniforms';

/** Most large repeats a second any full-contrast pattern may show a boat at any speed. */
export const DREAM_HZ = 2.5;

/** Brightness ceilings of the broad surface classes, linear light, as [Trip Intensity 0, Trip Intensity 1]. */
export const WORLD_CEIL = {
  /** Canyon walls, tunnel shell, arches, towers, glass: behind and beside the route. */
  wall: [0.12, 0.25],
  /** The sky dome, held darkest at the horizon where the route runs into it. */
  sky: [0.095, 0.19],
  /** The drivable water: the calmest, darkest thing on screen, so that everything on it stands out. */
  water: [0.055, 0.11],
  /** Small bright things in the world: rings of light, rose glass, eyes, crowns. */
  accent: [0.34, 0.62],
} as const;
export type WorldClass = keyof typeof WORLD_CEIL;

/** A channel may stand this many times above the ceiling's luminance (deep blues and reds have little luma). */
export const CEIL_PEAK = 2.6;
/** Share of a surface's light and colour left at Trip Intensity 0. */
export const WORLD_LEVEL: readonly [number, number] = [0.62, 1];
export const WORLD_SATURATION: readonly [number, number] = [0.72, 1];
/** How much wider than a real pixel the patterns of the world are filtered. */
export const WORLD_SOFTEN = 3.5;
/**
 * The walls are the BACKDROP of the route. Once under their ceiling they keep only BACKDROP_LIGHT of their light, and
 * their patterns are drawn BACKDROP_CONTRAST of the way from their own grey toward full colour. Boats, hazards, rings,
 * pickups and edges take neither.
 */
export const BACKDROP_LIGHT = 0.65;
export const BACKDROP_CONTRAST = 0.86;
/** Share of the governed beat pulse that lifts the brightness of static neon: a gentle swell, never a flash. */
export const WORLD_PULSE_SHARE = 0.3;

export function worldCeiling(kind: WorldClass, intensity: number): number {
  return lerp(WORLD_CEIL[kind][0], WORLD_CEIL[kind][1], saturate(intensity));
}

export function worldCeilingUniformNode(trip: TripUniforms, kind: WorldClass): Node {
  return T.mix(T.float(WORLD_CEIL[kind][0]), T.float(WORLD_CEIL[kind][1]), T.clamp(trip.uIntensity, 0, 1));
}

/** How much light and colour the world has at this Trip Intensity. */
export function worldLevelNode(trip: TripUniforms): Node {
  return T.mix(T.float(WORLD_LEVEL[0]), T.float(WORLD_LEVEL[1]), T.clamp(trip.uIntensity, 0, 1));
}

/**
 * The soft ceiling on the CPU (tests): the factor a colour of luminance `y` and brightest channel `peak` is scaled by.
 * Untouched up to half the ceiling, then rolled off so that it never reaches the ceiling.
 */
export function ceilingScale(y: number, peak: number, ceiling: number): number {
  const m = Math.max(y, peak / CEIL_PEAK, 1e-4);
  const knee = ceiling * 0.5;
  if (m <= knee) return 1;
  const over = m - knee;
  return (knee + over / (1 + over / (ceiling - knee))) / m;
}

/** Hue-preserving soft ceiling on linear light (mirrors ceilingScale). */
export function worldCeilingNode(color: Node, ceiling: Node | number): Node {
  const safe = T.max(color, T.vec3(0));
  const y = T.dot(safe, T.vec3(LUMA_R, LUMA_G, LUMA_B));
  const peak = T.max(safe.x, T.max(safe.y, safe.z));
  const m = T.max(T.max(y, peak.div(CEIL_PEAK)), 1e-4);
  const top = T.float(ceiling);
  const knee = top.mul(0.5);
  const over = T.max(m.sub(knee), 0);
  const rolled = T.min(m, knee).add(over.div(over.div(top.sub(knee)).add(1)));
  return safe.mul(rolled.div(m));
}

/** A finished world colour: this Trip Intensity's light and saturation, under the ceiling of its class. */
export function worldGradeNode(trip: TripUniforms, color: Node, kind: WorldClass): Node {
  const intensity = T.clamp(trip.uIntensity, 0, 1);
  const grey = T.vec3(T.dot(color, T.vec3(LUMA_R, LUMA_G, LUMA_B)));
  const saturation = T.mix(T.float(WORLD_SATURATION[0]), T.float(WORLD_SATURATION[1]), intensity);
  const backdrop = kind === 'wall';
  const rich = T.mix(grey, color, backdrop ? saturation.mul(BACKDROP_CONTRAST) : saturation);
  const held = worldCeilingNode(rich.mul(worldLevelNode(trip)), worldCeilingUniformNode(trip, kind));
  // after the ceiling: paint far above it is rolled off to nearly the ceiling, so a dimmer going in would not show
  return backdrop ? held.mul(BACKDROP_LIGHT) : held;
}

/** The beat swell 0..1 that course surfaces and geometry ride. */
export function courseBeat(trip: TripUniforms): Node {
  return trip.dmt.c.x;
}

export interface CourseLookOptions {
  /** Turns added to the hue. */
  hue?: Node | number;
  /** vec2(centre, span) hue family; default the shared full wheel. */
  palette?: Node;
  /** Override of the swell (0..1), such as a phase-shifted one. */
  pulse?: Node;
}

export function courseLook(trip: TripUniforms, options: CourseLookOptions = {}): DmtLook {
  return {
    palette: options.palette ?? trip.dmt.palette,
    hue: trip.dmt.hue.add(options.hue ?? 0),
    pulse: options.pulse ?? trip.dmt.c.x,
  };
}

/**
 * A pattern signal as course light: jewel colour plus a share of its glow, at `level`, under the ceiling of its
 * surface class ('wall' unless told otherwise), on the governed glow.
 */
export function courseColor(
  trip: TripUniforms, signal: Node,
  options: CourseLookOptions & { level?: Node | number; glow?: number; surface?: WorldClass } = {},
): Node {
  const look = courseLook(trip, options);
  const light = dmtColorNode(signal, look).add(dmtGlowNode(signal, look).mul(options.glow ?? 0.2))
    .mul(options.level ?? 1);
  return worldGradeNode(trip, light, options.surface ?? 'wall').mul(trip.uGlow);
}

/** The detail course materials are built with. */
export function courseDetail(trip: TripUniforms): DmtDetail {
  return trip.detail;
}

/**
 * The CPU side of a dream offset: metres the pattern has been carried so far. `speed` is the camera's speed along
 * the pattern (m/s) and `period` its widest full-contrast repeat (m).
 */
export function dreamAdvance(offset: number, speed: number, period: number, dt: number, wrapAt: number): number {
  const carried = Math.max(0, Math.abs(speed) - DREAM_HZ * period) * Math.sign(speed);
  const next = offset + carried * clamp(dt, 0, 0.1);
  return Number.isFinite(next) ? next % wrapAt : 0;
}

/** Smoothstep-edged box: 1 between `from` and `to`, softened over `soft` (for lines that widen with distance). */
export function band(x: Node, from: number, to: number, soft: Node): Node {
  return T.clamp(T.min(x.sub(from), T.float(to).sub(x)).div(T.max(soft, 1e-4)).add(0.5), 0, 1);
}
