/** Budgets, particle kinds and emitter shapes shared by the CPU emitters and the GPU kernels. */
import { withExtremeKnobs } from '../../core/quality';
import type { QualityPreset } from '../../core/types';

export type PoolName = 'spray' | 'mist' | 'glow' | 'debris';

export interface QualityBudget {
  /** Simulated particles per pool. They sum to the spec total: 130k / 80k / 40k / 15k. */
  spray: number;
  mist: number;
  glow: number;
  debris: number;
  /** Procedural (not simulated) instances. */
  rain: number;
  speedDrops: number;
  volumePuffs: number;
  /** Sprite size multiplier: fewer particles are drawn bigger to keep the same coverage. */
  sizeBoost: number;
  /** Multiplier for one-shot burst counts (mist, glow and debris). */
  burstScale: number;
  /** The same for the spray pool, foam included. Equal to burstScale except with the HIGH QUALITY spray knob. */
  sprayBurst: number;
  /** Multiplier on the opacity of each rain streak; more drops are drawn fainter. */
  rainAlpha: number;
  /** Boats nearer to the camera than this (m) emit at full rate. */
  fullDetailDistance: number;
  /** Fade sprites against the scene depth buffer (one extra framebuffer copy per frame). */
  softDepth: boolean;
}

export const BUDGETS: Readonly<Record<QualityPreset, QualityBudget>> = {
  extreme: { // = ultra; budgetFor() applies the HIGH QUALITY knobs on top
    spray: 108000, mist: 11000, glow: 9000, debris: 2000,
    rain: 15000, speedDrops: 520, volumePuffs: 560, sizeBoost: 1, burstScale: 1, softDepth: true,
    sprayBurst: 1, rainAlpha: 1, fullDetailDistance: 24,
  },
  ultra: {
    spray: 108000, mist: 11000, glow: 9000, debris: 2000,
    rain: 15000, speedDrops: 520, volumePuffs: 560, sizeBoost: 1, burstScale: 1, softDepth: true,
    sprayBurst: 1, rainAlpha: 1, fullDetailDistance: 24,
  },
  high: {
    spray: 66000, mist: 7500, glow: 5200, debris: 1300,
    rain: 10500, speedDrops: 400, volumePuffs: 420, sizeBoost: 1.14, burstScale: 0.78, softDepth: true,
    sprayBurst: 0.78, rainAlpha: 1, fullDetailDistance: 24,
  },
  medium: {
    spray: 33000, mist: 3800, glow: 2600, debris: 600,
    rain: 6000, speedDrops: 280, volumePuffs: 260, sizeBoost: 1.34, burstScale: 0.52, softDepth: true,
    sprayBurst: 0.52, rainAlpha: 1, fullDetailDistance: 24,
  },
  low: {
    spray: 12400, mist: 1500, glow: 900, debris: 200,
    rain: 2600, speedDrops: 150, volumePuffs: 120, sizeBoost: 1.65, burstScale: 0.32, softDepth: false,
    sprayBurst: 0.32, rainAlpha: 1, fullDetailDistance: 24,
  },
};

export type VFXBackend = 'webgpu' | 'webgl2';

/** The largest table the WebGL2 compatibility mode may use. */
const WEBGL2_CEILING: QualityPreset = 'medium';

/**
 * HIGH QUALITY (src/core/quality.ts): K1 finer spray, K9 denser rain, more speed drops and a longer full-detail range.
 * Spray: twice the particles, each small enough that count x size^2 (its fill) is a little under HIGH's. Many small
 * pieces cover more evenly than few big ones, so at equal fill a splash would hide more of the course.
 */
const EXTREME_BUDGET_KNOBS = {
  spray: { spray: 216000, sizeBoost: 0.58, sprayBurst: 2 },
  polish: { rain: 24000, rainAlpha: 0.7, speedDrops: 700, fullDetailDistance: 28 },
} as const;

/**
 * The budget actually built for a preset. 'extreme' is the Ultra table plus the knobs that are on at the time of
 * the call; without WebGPU it counts as High. On WebGL2 (spec 4.1: the fallback scales the particle counts down)
 * anything heavier than Medium uses the whole Medium table, so burst counts, sprite size and soft depth stay
 * consistent with the particle counts. A preset at or below Medium is never raised.
 */
export function budgetFor(quality: QualityPreset, isWebGPU: boolean): QualityBudget {
  const preset: QualityPreset = !isWebGPU && quality === 'extreme' ? 'high' : quality;
  const budget = withExtremeKnobs<QualityBudget>(preset, BUDGETS[preset], EXTREME_BUDGET_KNOBS);
  const ceiling = BUDGETS[WEBGL2_CEILING];
  return !isWebGPU && budget.spray > ceiling.spray ? ceiling : budget;
}

export function effectiveBudget(quality: QualityPreset, backend: VFXBackend): QualityBudget {
  return budgetFor(quality, backend === 'webgpu');
}

/** Rate tables below are authored for this many spray particles and scaled to the active budget. */
export const REFERENCE_SPRAY = BUDGETS.ultra.spray;

/** Emit commands per pool per frame. Each is 8 vec4, so 96 stays under the 16 KB WebGL2 block limit. */
export const MAX_COMMANDS: Readonly<Record<PoolName, number>> = { spray: 112, mist: 72, glow: 72, debris: 24 };
export const COMMAND_VEC4S = 8;

export const MAX_MIST_VOLUMES = 32;
export const COLOR_SLOTS = 20;
/** Colour slots 0..11 are boat ids (livery glow colour). */
export const COLOR_SPARK = 12;
export const COLOR_FIRE = 13;
export const COLOR_WOOD_DUST = 14;
export const COLOR_NEUTRAL = 15;
export const COLOR_PICKUP_BLUE = 16;
export const COLOR_PICKUP_CRIMSON = 17;
export const COLOR_PICKUP_GOLD = 18;
export const COLOR_AMBER = 19;
/** On the soft course the fire slot is recoloured to the course neon. (The flame shader never reads a slot colour.) */
export const COLOR_NEON = COLOR_FIRE;

export const SprayKind = {
  Clump: 0, // dense body of water: rooster core, crowns
  Drop: 1, // cluster of droplets
  Fine: 2, // single streaking drops
  Sheet: 3, // filament of a chine sheet
  Foam: 4, // flat splat on the surface
  // Spawn-only: the kernel resolves these to a visible kind per particle.
  JetMix: 5,
  SheetMix: 6,
  CrownMix: 7,
} as const;

export const MistKind = { Mist: 0, Vapour: 1, Fire: 2, Smoke: 3, Dust: 4 } as const;
export const GlowKind = { Spark: 0, Ember: 1, Flash: 2, Plasma: 3 } as const;
export const DebrisKind = { Wood: 0, Metal: 1, WoodAfloat: 2, MetalSinking: 3 } as const;

export const Shape = {
  /** Rooster-tail jet: spawn across the transom (ax), launch up (ay) with a parabolic fan. */
  Jet: 0,
  /** Chine sheet: launch along ax (side) and ay (up); correlated so it reads as a sheet. */
  Sheet: 1,
  /** Crown: spawn on a ring, launch outward (speedA) and up (speedB) with jagged fingers. */
  Ring: 2,
  /** Water column: disc of radius, launch mostly up (speedB). */
  Column: 3,
  /** Burst in all directions of the upper hemisphere, speed in [speedA, speedB]. */
  Sphere: 4,
  /** Directional cone around ay (unit), spread = jitter, speed in [speedA, speedB]. */
  Cone: 5,
  /** Soft puff filling a flattened ball of the given radius. */
  Puff: 6,
} as const;

/**
 * Per-kind physics: [gravity scale, linear drag 1/s, turbulence m/s^2, wind coupling 0..1].
 * Negative gravity rises (hot smoke, embers).
 */
export const KIND_PHYSICS: Readonly<Record<PoolName, ReadonlyArray<readonly [number, number, number, number]>>> = {
  spray: [
    [1.0, 0.2, 1.2, 0.35], // clump
    [1.0, 0.34, 2.0, 0.45], // drop
    [1.0, 0.72, 2.5, 0.55], // fine
    [1.0, 0.62, 1.0, 0.3], // sheet
    [0.0, 2.4, 0.0, 0.0], // foam
  ],
  mist: [
    [0.09, 1.55, 1.6, 0.85], // mist
    [0.02, 2.3, 2.4, 0.9], // vapour
    [-0.35, 3.4, 5.0, 0.25], // fire
    [-0.3, 1.2, 2.8, 0.7], // smoke
    [0.22, 2.0, 1.4, 0.7], // dust
  ],
  glow: [
    [1.05, 0.55, 0.0, 0.1], // spark
    [-0.12, 2.2, 7.0, 0.5], // ember
    [0.0, 5.0, 0.0, 0.0], // flash
    [0.0, 3.0, 2.0, 0.0], // plasma
  ],
  debris: [
    [1.0, 0.22, 0.0, 0.05], // wood
    [1.0, 0.1, 0.0, 0.0], // metal
    [0.0, 2.8, 0.0, 0.0], // wood afloat
    [0.12, 3.5, 0.0, 0.0], // metal sinking
  ],
};
