/**
 * The HIGH QUALITY ('extreme') preset, the HIGH QUALITY / HIGH PERFORMANCE switch and the startup rule.
 * Pure: no DOM, no three.js, safe to import anywhere.
 *
 * 'extreme' is ULTRA plus a short list of named knobs. Every 'extreme' table row equals ULTRA's; each knob is
 * applied by a resolver at CALL time (never at module load), so it can be measured alone and cut in one line.
 * Graphics settings reach only the renderer, water visuals, particles, scenery and boat visuals. Physics,
 * WaterField, AI and game code must never import this file.
 */
import type { QualityPreset } from './types';

/** The same set as QualityPreset (which already holds 'extreme'). */
export type QualityName = QualityPreset | 'extreme';

/** A preset with its own table rows. */
export type BasePreset = Exclude<QualityName, 'extreme'>;

/** Heaviest first. */
export const ALL_PRESETS: readonly QualityName[] = ['extreme', 'ultra', 'high', 'medium', 'low'];

export function isKnownPreset(value: unknown): value is QualityName {
  return typeof value === 'string' && (ALL_PRESETS as readonly string[]).includes(value);
}

/** The preset whose table rows, scenery ternaries and light pool `quality` uses. */
export function baseQuality(quality: QualityName): BasePreset {
  return quality === 'extreme' ? 'ultra' : (quality as BasePreset);
}

// ───────────────────────────── knobs ─────────────────────────────

export const EXTREME_KNOBS = [
  'spray', 'waterShadow', 'farView', 'farTexture', 'ssr', 'waterLod', 'shadowRes', 'heroRivals', 'polish',
  'supersample',
] as const;
export type ExtremeKnob = (typeof EXTREME_KNOBS)[number];

/** Player-facing words, used to describe only the knobs that are really on. */
export const EXTREME_KNOB_LABELS: Record<ExtremeKnob, string> = {
  spray: 'finer spray',
  waterShadow: 'water shadows',
  farView: 'longer view',
  farTexture: 'textured far scenery',
  ssr: 'sharper reflections',
  waterLod: 'far water detail',
  shadowRes: 'sharper shadows',
  heroRivals: 'full-detail rivals',
  polish: 'denser rain and smoother blur',
  supersample: 'supersampled image',
};

/** Knobs that ship OFF. Every knob is on: to drop one that costs too much, add it to this list. */
export const EXTREME_DEFAULT_OFF: readonly ExtremeKnob[] = [];

let knobOverride: ReadonlySet<ExtremeKnob> | null = null;
const defaultOff: ReadonlySet<ExtremeKnob> = new Set(EXTREME_DEFAULT_OFF);

/**
 * Debug measurement only. `offList` REPLACES the default off list: [] turns every knob on, EXTREME_KNOBS turns
 * every knob off (EXTREME then matches ULTRA). null restores the defaults. Call before anything is built.
 */
export function setExtremeKnobOverride(offList: readonly ExtremeKnob[] | null): void {
  knobOverride = offList ? new Set(offList) : null;
}

/** True only for 'extreme' with the knob on. The other presets can never be affected. */
export function extremeKnob(quality: QualityName, knob: ExtremeKnob): boolean {
  return quality === 'extreme' && !(knobOverride ?? defaultOff).has(knob);
}

export function activeExtremeKnobs(quality: QualityName): ExtremeKnob[] {
  return EXTREME_KNOBS.filter((knob) => extremeKnob(quality, knob));
}

/**
 * Parse the ?xoff= debug value: knob names separated by commas, or 'all'. '' means "nothing off" (all knobs
 * on). null (parameter absent) stays null. Unknown names are dropped.
 */
export function parseKnobOffList(value: string | null): ExtremeKnob[] | null {
  if (value === null) return null;
  if (value.trim() === 'all') return [...EXTREME_KNOBS];
  const names = value.split(',').map((name) => name.trim());
  return EXTREME_KNOBS.filter((knob) => names.includes(knob));
}

/**
 * Resolver helper: `base` with the patch of every active knob applied (in EXTREME_KNOBS order).
 * Returns `base` itself, not a copy, when no listed knob is active.
 */
export function withExtremeKnobs<T extends object>(
  quality: QualityName, base: T, patches: Partial<Record<ExtremeKnob, Partial<T>>>,
): T {
  let out = base;
  for (const knob of EXTREME_KNOBS) {
    const patch = patches[knob];
    if (patch && extremeKnob(quality, knob)) out = { ...out, ...patch };
  }
  return out;
}

// ───────────────────────────── capability clamp ─────────────────────────────

export interface GpuCaps {
  isWebGPU: boolean;
  /** WebGPU compatibility mode (a reduced feature set). */
  compatibilityMode: boolean;
}

export type ClampReason = 'webgl2' | 'compatibility';

export interface EffectiveQuality {
  quality: QualityName;
  /** Why the requested preset was lowered; null when it runs as asked. */
  reason: ClampReason | null;
}

/**
 * The preset to actually build. HIGH QUALITY needs core WebGPU and otherwise runs as 'high'. Keep the
 * requested value as the player's choice; give only the effective one to the graphics systems.
 */
export function effectiveQuality(requested: QualityName, caps: GpuCaps): EffectiveQuality {
  if (requested === 'extreme') {
    if (!caps.isWebGPU) return { quality: 'high', reason: 'webgl2' };
    if (caps.compatibilityMode) return { quality: 'high', reason: 'compatibility' };
  }
  return { quality: requested, reason: null };
}

export function qualityClampNotice(reason: ClampReason | null): string | null {
  if (reason === null) return null;
  const why = reason === 'webgl2' ? 'WebGPU is not available' : 'WebGPU is in compatibility mode';
  return `HIGH QUALITY is off: ${why}. Running HIGH PERFORMANCE.`;
}

// ───────────────────────────── the in-game switch ─────────────────────────────

export type PerformanceMode = 'quality' | 'performance';

/** Switch positions in display order. */
export const PERFORMANCE_MODES: readonly PerformanceMode[] = ['quality', 'performance'];

export const PERFORMANCE_MODE_LABELS: Record<PerformanceMode, string> = {
  quality: 'HIGH QUALITY',
  performance: 'HIGH PERFORMANCE',
};

const MODE_PRESET: Record<PerformanceMode, QualityName> = { quality: 'extreme', performance: 'high' };

export function presetForMode(mode: PerformanceMode): QualityName {
  return MODE_PRESET[mode];
}

/** The lit switch position, or null when another preset was picked in the settings drawer. */
export function modeForPreset(quality: QualityName): PerformanceMode | null {
  return PERFORMANCE_MODES.find((mode) => MODE_PRESET[mode] === quality) ?? null;
}

/** One-button toggle: HIGH QUALITY goes to HIGH PERFORMANCE; anything else goes to HIGH QUALITY. */
export function togglePerformanceMode(quality: QualityName): QualityName {
  return MODE_PRESET[quality === 'extreme' ? 'performance' : 'quality'];
}

/** The order the description names knobs in: what a player notices first. */
export const EXTREME_KNOB_HEADLINES: readonly ExtremeKnob[] = [
  'supersample', 'waterShadow', 'spray', 'farView', 'ssr', 'shadowRes', 'heroRivals', 'waterLod', 'farTexture',
  'polish',
];
/** The switch shows the description on one line, so only this many are named. */
const NAMED_KNOBS = 5;

/** One line for under the switch. It names only knobs that are on, and promises no frame rate. */
export function highQualityDescription(): string {
  const on = EXTREME_KNOB_HEADLINES.filter((knob) => extremeKnob('extreme', knob));
  if (on.length === 0) return 'Ultra visuals.';
  const named = on.slice(0, NAMED_KNOBS).map((knob) => EXTREME_KNOB_LABELS[knob]);
  return `Ultra plus ${named.join(', ')}${on.length > NAMED_KNOBS ? ' and more' : ''}.`;
}

// ───────────────────────────── startup rule ─────────────────────────────

/** What ?safe=1 and GPU-failure handling should save. */
export const SAFE_SETTINGS: Readonly<{ quality: BasePreset; resolutionScale: number }> = {
  quality: 'high', resolutionScale: 1,
};

/**
 * The game starts on HIGH PERFORMANCE on every launch: a saved 'extreme' or 'ultra' (or anything unknown)
 * becomes 'high'. A saved 'low' or 'medium' is kept.
 * Apply it when loading the save, and also to the value WRITTEN to the save: the next launch behaves the same,
 * and an older or rolled-back build never meets a preset name it has no table row for.
 */
export function startupQuality(saved: unknown): BasePreset {
  return saved === 'low' || saved === 'medium' ? saved : 'high';
}
