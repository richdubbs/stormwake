/**
 * CALDERA ABYSS: every pulsing thing of the course, in ONE registry (core/flashSafety.ts: pulsing is fine, strobing is not).
 *
 * Nothing in the Caldera scenery flashes on its own. What does move in brightness is listed here with the numbers the shaders
 * and the light-pool `pulse` functions are built from, so tests/caldera-flash.test.ts measures the SAME constants the picture uses:
 *
 *   - lava glow (lava falls, lava rivers, fissures): a slow swell, two sine terms, never faster than LAVA_MAX_HZ
 *   - magma underlight lamps of the light pool (smooth, at most LAMP_MAX_HZ, a modest depth)
 *   - geyser eruption: a smooth envelope (attack at least 0.45 s, release at least 1.1 s), at most one eruption per vent every
 *     GEYSER_PERIOD_S, vents far apart; the vent glow follows the envelope, it never switches
 *   - rig warning lamps: one smooth swell per second (the tell on lap 1)
 *   - ember motes: a per-ember twinkle of tiny additive points (small emitters, each far under the strobe rate)
 *   - lightning: the catalog flag, the shared director (rendering/WeatherLightning.ts); the test measures its envelope
 *
 * A "swell" is `1 + depth * (a * sin(w1 t + p) + (1 - a) * sin(w2 t + p2))` with w1, w2 at most `hz` cycles per second, so its fastest
 * component, its depth and its area are all numbers a test can bound. Pure (imports only core/flashSafety and core/math).
 */
import { LAMP_MAX_HZ, registerPattern, type PatternSpec } from '../../../core/flashSafety';
import { clamp } from '../../../core/math';

export interface SwellSpec {
  readonly name: string;
  /** The fastest sine component, cycles per second. */
  readonly hz: number;
  /** Peak deviation from 1 (0..1): the value stays within [1 - depth, 1 + depth]. */
  readonly depth: number;
  /** Largest share of the screen the lit thing covers at once (0..1). */
  readonly area: number;
  /** Share of the first (fast) component; the second runs at 0.62 of it. */
  readonly mixA: number;
}

/** The two cycle lengths of a swell are in this ratio, so the sum never lines up into a sharp peak. */
export const SWELL_RATIO = 0.62;
/** Lava never swells faster than this (cycles per second): a slow breathing, well under a lamp's limit. */
export const LAVA_MAX_HZ = 0.9;
/** Seconds between two eruptions of one geyser, and the smooth envelope of one. */
export const GEYSER_PERIOD_S = 11;
export const GEYSER_ATTACK_S = 0.7;
export const GEYSER_HOLD_S = 2.6;
export const GEYSER_RELEASE_S = 2.2;
/** Rig lamps (the tell): cycles per second. */
export const RIG_LAMP_HZ = 0.9;

const spec = (s: SwellSpec): SwellSpec => Object.freeze(s);

export const SWELLS = {
  lavaFall: spec({ name: 'caldera:lavaFall', hz: LAVA_MAX_HZ, depth: 0.16, area: 0.18, mixA: 0.6 }),
  lavaRiver: spec({ name: 'caldera:lavaRiver', hz: 0.7, depth: 0.14, area: 0.1, mixA: 0.55 }),
  fissure: spec({ name: 'caldera:fissure', hz: 0.55, depth: 0.2, area: 0.06, mixA: 0.5 }),
  underlight: spec({ name: 'caldera:underlight', hz: 1.1, depth: 0.18, area: 0.05, mixA: 0.6 }),
  vent: spec({ name: 'caldera:vent', hz: 0.8, depth: 0.12, area: 0.02, mixA: 0.55 }),
  volcano: spec({ name: 'caldera:volcano', hz: 0.25, depth: 0.12, area: 0.04, mixA: 0.6 }),
  rigLamp: spec({ name: 'caldera:rigLamp', hz: RIG_LAMP_HZ, depth: 0.45, area: 0.004, mixA: 1 }),
  ember: spec({ name: 'caldera:ember', hz: 1.6, depth: 0.35, area: 0.0008, mixA: 0.7 }),
  maelstrom: spec({ name: 'caldera:maelstrom', hz: 0.4, depth: 0.1, area: 0.25, mixA: 0.6 }),
} as const satisfies Record<string, SwellSpec>;

export type SwellId = keyof typeof SWELLS;

/** The swell at `time` (seconds); `phase` offsets it so neighbours do not breathe together. Within [1 - depth, 1 + depth]. */
export function swell(s: SwellSpec, time: number, phase = 0): number {
  const w1 = Math.PI * 2 * s.hz;
  const w2 = w1 * SWELL_RATIO;
  const v = s.mixA * Math.sin(w1 * time + phase) + (1 - s.mixA) * Math.sin(w2 * time + phase * 1.7 + 1.3);
  return 1 + s.depth * clamp(v, -1, 1);
}

/** A light-pool pulse function for a swell: `LightSource.pulse` wants a function of time returning a multiplier. */
export function swellPulse(s: SwellSpec, phase = 0): (time: number) => number {
  return (time: number) => swell(s, time, phase);
}

// ───────────────────────────── geyser eruptions ─────────────────────────────

/**
 * Eruption envelope of a geyser, 0..1, a pure function of SIM time (`world.time`; the scenery of a menu backdrop passes its own
 * clock): the same everywhere, so every client sees the same plume at the same moment. `index` staggers the vents so the field
 * never erupts at once. Attack and release are smooth (smoothstep), the hold is flat.
 */
export function geyserEnvelope(time: number, index: number): number {
  const period = GEYSER_PERIOD_S;
  const t = (((time + index * 3.7) % period) + period) % period;
  if (t < GEYSER_ATTACK_S) { const k = t / GEYSER_ATTACK_S; return k * k * (3 - 2 * k); }
  if (t < GEYSER_ATTACK_S + GEYSER_HOLD_S) return 1;
  const r = (t - GEYSER_ATTACK_S - GEYSER_HOLD_S) / GEYSER_RELEASE_S;
  if (r >= 1) return 0;
  return 1 - r * r * (3 - 2 * r);
}

/** The steady venting of a geyser between eruptions (the booster is always on): a low plume, 0..1 of the eruption's height. */
export const GEYSER_IDLE = 0.22;

// ───────────────────────────── travelling patterns (the lit marker rows) ─────────────────────────────

/**
 * Spacing of the lit edge markers along the main loop (metres between two neighbouring posts of one edge; both edges carry the
 * same rows). The plan (markers.ts) never leaves a larger gap than `straight`; corners and the hot spots (squeezes, drops,
 * geyser mounds, the cave) are denser so the line reads in the haze exactly where it matters.
 */
export const MARKER_SPACING = { straight: 36, corner: 24, tight: 18, hot: 18, stud: 6, arrow: 35, fissure: 22 } as const;

/**
 * Rows of lit things the boat drives past. They are small thin emitters (the area is the largest share of the screen they cover),
 * so the pattern rule exempts them from any contrast; the spacings and areas are registered so the test can check it.
 */
export const PATTERNS = {
  edgePosts: registerPattern({ name: 'caldera:edgePosts', periodM: MARKER_SPACING.tight, scrollMps: 0, contrast: 0.9, area: 0.008 }),
  edgeStuds: registerPattern({ name: 'caldera:edgeStuds', periodM: MARKER_SPACING.stud, scrollMps: 0, contrast: 0.7, area: 0.01 }),
  cornerArrows: registerPattern({ name: 'caldera:cornerArrows', periodM: MARKER_SPACING.arrow, scrollMps: 0, contrast: 0.9, area: 0.012 }),
  caveFissures: registerPattern({ name: 'caldera:caveFissures', periodM: MARKER_SPACING.fissure, scrollMps: 0, contrast: 0.9, area: 0.015 }),
  archRibs: registerPattern({ name: 'caldera:archRibs', periodM: 60, scrollMps: 0, contrast: 0.12, area: 0.2 }),
  basaltColumns: registerPattern({ name: 'caldera:basaltColumns', periodM: 9, scrollMps: 0, contrast: 0.09, area: 0.4 }),
  lavaCurtainBands: registerPattern({ name: 'caldera:lavaCurtainBands', periodM: 14, scrollMps: 0, contrast: 0.2, area: 0.015 }),
  /** The booster's wake in the whirlpool: a slow wave of brightness running along the foam arcs, forward with the current. */
  whirlWake: registerPattern({ name: 'caldera:whirlWake', periodM: 60, scrollMps: 22, contrast: 0.2, area: 0.03 }),
} as const satisfies Record<string, PatternSpec>;

/** Everything a test iterates over: the swells, the geyser numbers and the lamp limit they are held to. */
export const FLASH_LIMITS = { lampMaxHz: LAMP_MAX_HZ, lavaMaxHz: LAVA_MAX_HZ } as const;
