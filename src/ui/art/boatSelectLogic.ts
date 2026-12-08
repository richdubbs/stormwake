/**
 * Pure logic for the boat select screen (no DOM): index wrap, livery slots, stat normalisation,
 * formatting, name fitting, colour maths for the hull glyphs. Covered by tests/uiBoatSelect.test.ts.
 */
import type { BoatClass, BoatSpec, GameMode, HullKind } from '../../core/types';
import { championshipRounds } from './trackCardInfo';

// ───────────────────────────── index / livery cycling ─────────────────────────────

/** Euclidean modulo: wrapIndex(-1, 9) === 8. */
export function wrapIndex(i: number, n: number): number {
  if (n <= 0) return 0;
  return ((Math.trunc(i) % n) + n) % n;
}

/** Move `dir` (+1 / -1) along a ring of `n` items. */
export function stepWrap(i: number, dir: number, n: number): number {
  return wrapIndex(i + (dir < 0 ? -1 : 1), n);
}

/** Number of livery slots: three stock paints, plus the Champion gold once unlocked. */
export function liverySlotCount(goldUnlocked: boolean): number {
  return goldUnlocked ? 4 : 3;
}

/** Cycle a livery slot (Q/E, left/right on the livery strip). */
export function cycleSlot(slot: number, dir: number, count: number): number {
  return stepWrap(slot, dir, count);
}

/** Clamp an externally supplied livery index to the available slots (3 means gold when unlocked). */
export function clampSlot(livery: number, count: number): number {
  if (!Number.isFinite(livery)) return 0;
  return Math.min(Math.max(0, Math.trunc(livery)), count - 1);
}

/** What the game is told: slot 3 is the gold variant, reported on top of stock livery 2. */
export function slotReport(slot: number): { livery: number; gold: boolean } {
  return slot >= 3 ? { livery: 2, gold: true } : { livery: Math.max(0, slot), gold: false };
}

// ───────────────────────────── stat normalisation ─────────────────────────────

export interface SpeedScale { floor: number; ceil: number }

/** Roster-wide speed scale: the bar runs from a floor under the slowest craft to the fastest Overdrive. */
export function speedScale(boats: readonly BoatSpec[]): SpeedScale {
  let minBase = Infinity;
  let maxOd = 0;
  for (const b of boats) {
    if (b.baseKt < minBase) minBase = b.baseKt;
    if (b.overdriveKt > maxOd) maxOd = b.overdriveKt;
  }
  if (!Number.isFinite(minBase)) return { floor: 0, ceil: 1 };
  return { floor: Math.floor((minBase * 0.75) / 5) * 5, ceil: maxOd };
}

export function speedNorm(kt: number, s: SpeedScale): number {
  const span = s.ceil - s.floor;
  if (span <= 0) return 0;
  return Math.min(1, Math.max(0, (kt - s.floor) / span));
}

export interface StatTargets {
  speed: number; // base top speed 0..1 on the roster scale
  overdrive: number; // Overdrive top speed 0..1 on the same scale (>= speed)
  accel: number;
  handling: number;
  armor: number;
  boost: number;
}

const score01 = (v: number): number => Math.min(1, Math.max(0, v / 10));

export function statTargets(spec: BoatSpec, scale: SpeedScale): StatTargets {
  return {
    speed: speedNorm(spec.baseKt, scale),
    overdrive: speedNorm(spec.overdriveKt, scale),
    accel: score01(spec.accel),
    handling: score01(spec.handling),
    armor: score01(spec.armor),
    boost: score01(spec.boostEff),
  };
}

export type StatKey = 'baseKt' | 'accel' | 'handling' | 'armor' | 'boostEff';

/** True when this craft holds the roster maximum for a stat (shows the BEST flair). */
export function isRosterBest(spec: BoatSpec, key: StatKey, boats: readonly BoatSpec[]): boolean {
  let max = -Infinity;
  for (const b of boats) if (b[key] > max) max = b[key];
  return spec[key] >= max;
}

// ───────────────────────────── formatting ─────────────────────────────

export const fmtKt = (kt: number): string => String(Math.round(kt));
export const fmtScore = (v: number): string => v.toFixed(1);
/** 3300 -> "3,300" (fixed grouping: never locale dependent). */
export function fmtMass(kg: number): string {
  const s = String(Math.round(kg));
  return s.length > 3 ? `${s.slice(0, s.length - 3)},${s.slice(-3)}` : s;
}
export const fmtMetres = (m: number): string => m.toFixed(1);
export const fmtPercent = (v01: number): string => `${Math.round(v01 * 100)}`;
export const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

export function modeTitle(mode: GameMode): string {
  switch (mode) {
    case 'arcade': return 'ARCADE RACE';
    case 'slalom': return 'RING SLALOM';
    case 'gauntlet': return 'HAZARD GAUNTLET';
    case 'championship': return 'CHAMPIONSHIP';
  }
}

/** Stands for the course in the dry dock's header when none has been drawn yet (a quick race). */
export const RANDOM_COURSE = 'RANDOM COURSE';

/**
 * The dry-dock header. A championship runs its class's own fixed itinerary whatever course card was picked, so it
 * names the length of the highlighted craft's tour instead of a course.
 */
export function headerTitle(mode: GameMode, trackName: string, cls: BoatClass): string {
  const detail = mode === 'championship' ? `${championshipRounds(cls)} ROUNDS` : trackName;
  return `${modeTitle(mode)} · ${detail}`;
}

const HULL_LABEL: Record<HullKind, string> = {
  deepV: 'Deep-V Stepped Hull',
  cutter: 'Armored Cutter',
  sportV: 'Twin-Step Sport V',
  canard: 'Canard Interceptor',
  tunnelCat: 'Tunnel Catamaran',
  jetCutter: 'Stealth Jet Cutter',
  outrigger: '3-Point Outrigger',
  cyberCat: 'Heavy Cyber-Cat',
  hydrofoil: 'Hydrofoil Prototype',
};
export const hullLabel = (h: HullKind): string => HULL_LABEL[h];
/** The hull name a craft is sold under: its kind's, except the Manta, which only borrows a kind for its physics. */
export const craftHullLabel = (spec: Pick<BoatSpec, 'id' | 'hull'>): string =>
  (spec.id === 'manta' ? 'Manta Lifting Body' : hullLabel(spec.hull));

const CLASS_TAGLINE: Record<BoatClass, string> = {
  novice: 'Forgiving · stable in chop',
  pro: 'Balanced · snappy drift',
  expert: 'Raw · twitch steering',
};
export const classTagline = (c: BoatClass): string => CLASS_TAGLINE[c];

/** "APEX PHANTOM" -> "PHANTOM": the carousel shows the craft family name. */
export const cardName = (spec: Pick<BoatSpec, 'id'>): string => spec.id.toUpperCase();

export function isLocked(spec: Pick<BoatSpec, 'unlockable'>, unlocks: { phantom: boolean }): boolean {
  return spec.unlockable && !unlocks.phantom;
}

export const LOCK_TEXT = 'WIN THE PRO OR EXPERT CHAMPIONSHIP TO UNLOCK';

// ───────────────────────────── text fitting ─────────────────────────────

/**
 * Horizontal squeeze that makes a measured string fit its box (1 = fits). Display fonts differ a lot
 * between machines, so long names are condensed instead of overflowing; never below `min`.
 */
export function fitScaleX(textW: number, boxW: number, min = 0.62): number {
  if (!(textW > 0) || !(boxW > 0) || textW <= boxW) return 1;
  return Math.max(min, boxW / textW);
}

// ───────────────────────────── tweening ─────────────────────────────

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const easeOutCubic = (t: number): number => 1 - (1 - clamp01(t)) ** 3;
export const lerpNum = (a: number, b: number, t: number): number => a + (b - a) * t;

// ───────────────────────────── colour maths (hex only) ─────────────────────────────

export interface Rgb { r: number; g: number; b: number }

export function parseHex(hex: string): Rgb {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n) || h.length < 6) return { r: 128, g: 128, b: 128 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const to2 = (v: number): string => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
export const toHex = (c: Rgb): string => `#${to2(c.r)}${to2(c.g)}${to2(c.b)}`;

/** Linear mix of two hex colours: t=0 -> a, t=1 -> b. */
export function mixHex(a: string, b: string, t: number): string {
  const x = parseHex(a);
  const y = parseHex(b);
  const k = clamp01(t);
  return toHex({ r: x.r + (y.r - x.r) * k, g: x.g + (y.g - x.g) * k, b: x.b + (y.b - x.b) * k });
}
export const lighten = (hex: string, t: number): string => mixHex(hex, '#ffffff', t);
export const darken = (hex: string, t: number): string => mixHex(hex, '#000000', t);

/** Perceived luminance 0..1 (for choosing ink on a swatch). */
export function luminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
