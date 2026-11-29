/**
 * Pure (DOM-free, unit-tested) logic shared by the title, loading, pause and photo screens:
 * activation de-duplication, arm-to-confirm buttons, loading progress easing, tip rotation,
 * the emblem sweep timeline and the photo-mode pointer conversions.
 */
import type { PhotoParams } from '../../core/types';

// ───────────────────────────── title ─────────────────────────────

/**
 * One physical activation (a click, or Enter which the input layer reports as BOTH 'confirm' and
 * 'start') must reach the game exactly once. Events inside the window after a fire are swallowed.
 */
export class ActivationGate {
  private last = -Infinity;
  constructor(private readonly windowMs = 450) {}
  tryFire(nowMs: number): boolean {
    if (nowMs - this.last < this.windowMs) return false;
    this.last = nowMs;
    return true;
  }
  reset(): void { this.last = -Infinity; }
}

export const SWEEP_FIRST_S = 1.25;
export const SWEEP_PERIOD_S = 6.5;
export const SWEEP_DURATION_S = 2.2;
/** The ambient caustic shimmer is a slow drift: 15 fps is plenty and keeps the idle title cheap. */
export const AMBIENT_FPS = 15;

/**
 * Emblem sweep timeline. `elapsed` = seconds since the title was shown. Returns 0..1 while a
 * sweep is crossing the emblem and -1 while idle.
 */
export function sweepPhase(elapsed: number): number {
  const u = elapsed - SWEEP_FIRST_S;
  if (u < 0) return -1;
  const w = u % SWEEP_PERIOD_S;
  return w < SWEEP_DURATION_S ? w / SWEEP_DURATION_S : -1;
}

/**
 * Band position along its path for a sweep phase 0..1: mostly linear with soft ends, so the light
 * glides across the whole logo at a steady pace (a cubic ease made it linger on the first letter and
 * flash through the rest). Monotonic, 0 -> 0, 0.5 -> 0.5, 1 -> 1.
 */
export function sweepEase(p: number): number {
  const c = p < 0 ? 0 : p > 1 ? 1 : p;
  return 0.55 * c + 0.45 * ((1 - Math.cos(Math.PI * c)) / 2);
}

/** Band intensity over a sweep: quick fade in, long plateau, quick fade out (0..1). */
export function sweepEnvelope(p: number): number {
  const s = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  return s(p / 0.1) * s((1 - p) / 0.1);
}

// ───────────────────────────── pause ─────────────────────────────

/**
 * "First press arms, a later press inside the window confirms" for destructive buttons. A press that
 * follows the arming one too quickly (a double tap, Enter + Enter 70 ms apart) is IGNORED: it neither
 * confirms nor re-arms, so a reflex double-press can never skip the confirmation.
 */
export class ArmGate {
  private armedAt = -Infinity;
  constructor(private readonly windowMs = 3000, private readonly minGapMs = 350) {}
  press(nowMs: number): 'arm' | 'confirm' | 'ignore' {
    const age = nowMs - this.armedAt;
    if (age >= 0 && age <= this.windowMs) {
      if (age < this.minGapMs) return 'ignore';
      this.armedAt = -Infinity;
      return 'confirm';
    }
    this.armedAt = nowMs;
    return 'arm';
  }
  isArmed(nowMs: number): boolean { const age = nowMs - this.armedAt; return age >= 0 && age <= this.windowMs; }
  disarm(): void { this.armedAt = -Infinity; }
}

// ───────────────────────────── loading ─────────────────────────────

/** Progress that eases toward its target, never moves backwards, and snaps shut at the end. */
export class ProgressEaser {
  private target = 0;
  private value = 0;
  constructor(private readonly rate = 6) {}
  /** A new loading session: jump straight to `v` (also allowed to go backwards). */
  reset(v: number): void { this.target = this.value = clamp01(v); }
  /** Ignored when it would lower the target. */
  setTarget(v: number): void { const c = clamp01(v); if (c > this.target) this.target = c; }
  step(dt: number): number {
    if (this.value < this.target) {
      const gap = this.target - this.value;
      // Exponential approach with a floor on the speed so the last percent never crawls.
      const move = Math.max(gap * (1 - Math.exp(-this.rate * dt)), Math.min(gap, 0.03 * dt));
      this.value = gap < 0.0008 ? this.target : this.value + move;
    }
    return this.value;
  }
  get current(): number { return this.value; }
  get goal(): number { return this.target; }
  get done(): boolean { return this.value >= 1; }
}

export type TipEvent = 'out' | 'swap' | null;

/** Cycles through `count` tips: reports 'out' (start the fade) shortly before each 'swap'. */
export class TipRotator {
  index: number;
  private age = 0;
  private fading = false;
  constructor(readonly count: number, readonly intervalS = 4.2, readonly fadeS = 0.32, start = 0) {
    this.index = count > 0 ? ((start % count) + count) % count : 0;
  }
  update(dt: number): TipEvent {
    if (this.count <= 1) return null;
    this.age += dt;
    if (this.age >= this.intervalS) {
      this.age = 0;
      this.fading = false;
      this.index = (this.index + 1) % this.count;
      return 'swap';
    }
    if (!this.fading && this.age >= this.intervalS - this.fadeS) {
      this.fading = true;
      return 'out';
    }
    return null;
  }
  restart(): void { this.age = 0; this.fading = false; }
}

/** Gameplay tips, all drawn from the spec (2.2 Super Start, 2.3 boost, 2.4 vault, 2.5 wake, 2.7 modes). */
export const LOADING_TIPS: readonly string[] = [
  'SUPER START: hold Brake before the 3, snap to Throttle as the 3 fades, Brake as the 2 fades, then slam Throttle through GO.',
  'Brake, then Boost within 180 ms: the dive-and-vault gives +18% apex height and +10% horizontal carry.',
  'Release Overdrive while in Overspeed to coast down gently at 200+ kt. Feather it and save fuel for the final stretch.',
  'Hold the slipstream 12 to 48 m behind a rival: 18% less drag, +10 kt, and your Surge tank trickle-charges.',
  'Cut across a rival’s wake at 20 to 50 degrees and it becomes a launch ramp. WAKE JUMP!',
  'Blue Surge Cells give 4 s, Crimson Cores 9 s, Apex Gold fills the tank. Total capacity is 12 s.',
  'Ring Slalom: each ring is +2.5 s of Surge. Miss one and you lose the whole tank plus a 2.5 s penalty.',
  'Land within 14 degrees of the water slope for a CLEAN SKIM: 97% speed kept, +0.5 s, and a chain-bounce window.',
  'Overdrive arms the Aegis hull: ram rivals and shatter piers, and every AEGIS SMASH refunds 0.6 s of boost.',
  'Drifted off the line? Press R (Y on pad) to snap back to the spline at 25 kt.',
];

function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }

// ───────────────────────────── photo mode ─────────────────────────────

export const PHOTO_DEFAULTS: Readonly<PhotoParams> = {
  fov: 60, roll: 0, depthOfField: false, focusDistance: 20, aperture: 0.4, exposure: 1,
};
export const PHOTO_RANGES = {
  fov: { min: 30, max: 100, step: 1 },
  roll: { min: -45, max: 45, step: 1 },
  focusDistance: { min: 2, max: 80, step: 1 },
  aperture: { min: 0, max: 1, step: 0.05 },
  exposure: { min: 0.5, max: 2, step: 0.05 },
} as const;

/** Radians of orbit per dragged pixel. */
export const ORBIT_RAD_PER_PX = 0.006;
/** Zoom units per wheel notch (positive = dolly out, like the keyboard/pad zoom axis). */
export const ZOOM_PER_NOTCH = 0.1;

/**
 * Pointer drag (screen px, y down) -> orbit deltas. Drag right = positive yaw; drag up = positive
 * pitch ("up input", the same sign convention as the keyboard look axes).
 */
export function dragToOrbit(dxPx: number, dyPx: number): { yaw: number; pitch: number } {
  return { yaw: dxPx * ORBIT_RAD_PER_PX, pitch: -dyPx * ORBIT_RAD_PER_PX };
}

/** Wheel event -> zoom delta. One notch (100 px, or 3 lines on Firefox) is +-0.1; fast spins are capped. */
export function wheelToZoom(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const notches = Math.max(-3, Math.min(3, px / 100));
  return notches * ZOOM_PER_NOTCH;
}

/** Two-finger pinch: fingers moving apart (distance grows) dolly IN, so the zoom delta is negative. */
export function pinchToZoom(prevDist: number, nextDist: number): number {
  if (prevDist <= 0) return 0;
  return -((nextDist - prevDist) / prevDist) * 1.2;
}

export function sameParams(a: PhotoParams, b: PhotoParams): boolean {
  return a.fov === b.fov && a.roll === b.roll && a.depthOfField === b.depthOfField
    && a.focusDistance === b.focusDistance && a.aperture === b.aperture && a.exposure === b.exposure;
}
