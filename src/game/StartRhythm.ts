/**
 * The 3-2-1-GO countdown timeline and the Super Start rhythm reader (spec 2.2). Pure and allocation free:
 * the race session feeds it the player's BoatInput once per tick with the time (s) since begin().
 *
 *   t = 0 .. 1  pre-roll (hold BRAKE)
 *   t = 1       numeral 3 appears        fade of 3 at 1.55  -> snap THROTTLE
 *   t = 2       numeral 2                fade of 2 at 2.55  -> snap BRAKE
 *   t = 3       numeral 1                fade of 1 at 3.55  -> snap THROTTLE, hold through GO
 *   t = 4       GO
 */
import type { BoatInput } from '../core/types';

export const PRE_ROLL = 1.0;
export const BEAT = 1.0;
export const GO_TIME = PRE_ROLL + 3 * BEAT; // 4.0
/** A numeral begins to fade at this fraction of its beat. */
export const FADE_FRACTION = 0.55;
/** Max |error| of a snap against its fade moment. */
export const SNAP_WINDOW = 0.18;
/** Accessibility alternative: a Boost press edge inside [GO - BOOST_BEFORE, GO + BOOST_AFTER]. */
export const BOOST_BEFORE = 0.18;
export const BOOST_AFTER = 0.06;
/** How long the GO numeral stays on screen. */
export const GO_DISPLAY = 1.0;
/** Mean snap error at which the Super Start fuel bonus is gone. */
export const PERFECT_ERROR = 0.09;
export const SUPER_FUEL_MIN = 6.0;
export const SUPER_FUEL_BONUS = 3.0;
export const GOOD_FUEL = 3.0;
/** Float slack for comparing accumulated tick times against the fixed moments above. */
export const EPS = 1e-6;

/** Moments (s since begin) at which the numerals 3, 2, 1 start to fade. */
export const FADE_AT: readonly [number, number, number] = [
  PRE_ROLL + FADE_FRACTION * BEAT,
  PRE_ROLL + BEAT + FADE_FRACTION * BEAT,
  PRE_ROLL + 2 * BEAT + FADE_FRACTION * BEAT,
];

const MODE_NONE = 0;
const MODE_BRAKE = 1;
const MODE_THROTTLE = 2;
/** What each snap must switch to: throttle, brake, throttle. */
const SNAP_TARGET: readonly [number, number, number] = [MODE_THROTTLE, MODE_BRAKE, MODE_THROTTLE];
/** What must be held in each span of the cadence: pre-roll brake, throttle, brake, throttle. */
const HOLD_MODE: readonly [number, number, number, number] = [MODE_BRAKE, MODE_THROTTLE, MODE_BRAKE, MODE_THROTTLE];

export type StartExpect = 'brake' | 'throttle' | 'none';

/** Numeral showing at time t: 3, 2, 1, 0 (GO, for GO_DISPLAY s) or -1 (pre-roll / after). */
export function numeralAt(t: number): number {
  if (t < PRE_ROLL - EPS) return -1;
  if (t < PRE_ROLL + BEAT - EPS) return 3;
  if (t < PRE_ROLL + 2 * BEAT - EPS) return 2;
  if (t < GO_TIME - EPS) return 1;
  if (t < GO_TIME + GO_DISPLAY - EPS) return 0;
  return -1;
}

/** 0..1 through the current numeral's beat (0 when no numeral shows). */
export function numeralProgress(t: number): number {
  if (t < PRE_ROLL - EPS) return 0;
  if (t < GO_TIME - EPS) {
    const x = (t - PRE_ROLL) / BEAT;
    return Math.max(0, x - Math.floor(x + EPS));
  }
  if (t < GO_TIME + GO_DISPLAY - EPS) return Math.min(1, Math.max(0, (t - GO_TIME) / GO_DISPLAY));
  return 0;
}

/** What the rhythm gauge asks for at time t (before the fade of 3: brake; then throttle/brake/throttle). */
export function expectAt(t: number): StartExpect {
  if (t >= GO_TIME + GO_DISPLAY - EPS) return 'none';
  if (t < FADE_AT[0] - EPS) return 'brake';
  if (t < FADE_AT[1] - EPS) return 'throttle';
  if (t < FADE_AT[2] - EPS) return 'brake';
  return 'throttle';
}

export class StartRhythm {
  /** Snap errors (|s|), Infinity = not hit. */
  readonly snapError = new Float64Array(3).fill(Infinity);
  /** Brake held (>0.5) when the numeral 3 appeared. */
  braking = false;
  /** Throttle (>0.5, brake released) at the most recent sample. */
  throttleHeld = false;
  /** True when the most recent sample was a Boost press edge. */
  boostEdge = false;
  /** Time of the latest Boost press edge, -Infinity when none. */
  lastBoostEdge = -Infinity;

  private prevMode = MODE_NONE;
  private prevBoost = false;
  private broken = false; // the cadence was mashed instead of held
  private preChecked = false;

  reset(): void {
    this.snapError.fill(Infinity);
    this.braking = false;
    this.throttleHeld = false;
    this.boostEdge = false;
    this.lastBoostEdge = -Infinity;
    this.prevMode = MODE_NONE;
    this.broken = false;
    this.prevBoost = false;
    this.preChecked = false;
  }

  /** Feed one tick: t = seconds since begin() at the start of the tick, input = what the player holds now. */
  feed(t: number, input: BoatInput): void {
    const mode = input.brake > 0.5 ? MODE_BRAKE : input.throttle > 0.5 ? MODE_THROTTLE : MODE_NONE;
    if (!this.preChecked && t >= PRE_ROLL - EPS) {
      this.preChecked = true;
      this.braking = mode === MODE_BRAKE;
    }
    for (let k = 0; k < 3; k++) {
      if (this.snapError[k] !== Infinity) continue;
      const want = SNAP_TARGET[k]!;
      if (mode === want && this.prevMode !== want) {
        const e = Math.abs(t - FADE_AT[k]!);
        if (e <= SNAP_WINDOW + EPS) this.snapError[k] = e;
      }
    }
    // The cadence must be HELD between the snaps (not mashed): brake until the fade of 3, throttle from the fade of
    // 3 to the fade of 2, brake until the fade of 1, then throttle through GO. The snap windows themselves are free.
    if (!this.broken) {
      for (let k = 0; k < 4; k++) {
        const t0 = k === 0 ? PRE_ROLL : FADE_AT[k - 1]! + SNAP_WINDOW;
        const t1 = k === 3 ? GO_TIME : FADE_AT[k]! - SNAP_WINDOW;
        if (t >= t0 - EPS && t <= t1 + EPS && mode !== HOLD_MODE[k]) this.broken = true;
      }
    }
    this.boostEdge = input.boost && !this.prevBoost;
    if (this.boostEdge) this.lastBoostEdge = t;
    this.prevBoost = input.boost;
    this.prevMode = mode;
    this.throttleHeld = mode === MODE_THROTTLE;
  }

  /** All three snaps landed, the brake was held at the 3 and the throttle is held now (call at GO). */
  isSuper(): boolean {
    return !this.broken && this.braking && this.throttleHeld && this.snapError[0] !== Infinity
      && this.snapError[1] !== Infinity && this.snapError[2] !== Infinity;
  }

  meanError(): number {
    return (this.snapError[0]! + this.snapError[1]! + this.snapError[2]!) / 3;
  }

  /** Overdrive seconds of a Super Start: 9 s for a perfect +-0 ms, 6 s for a mean error of 90 ms or worse. */
  superFuel(): number {
    const e = Math.min(1, Math.max(0, this.meanError() / PERFECT_ERROR));
    return SUPER_FUEL_MIN + SUPER_FUEL_BONUS * (1 - e);
  }

  /** Throttle held at GO and a Boost press edge in [GO - 0.18, GO] (the part of the window before GO). */
  goodBeforeGo(): boolean {
    return this.throttleHeld && this.lastBoostEdge >= GO_TIME - BOOST_BEFORE - EPS;
  }
}
