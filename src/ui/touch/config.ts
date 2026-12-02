/**
 * Constants and the pure settings maths of the touch layer. No DOM, no three.js.
 */
import { clamp } from '../../core/math';
import { TOUCH_SIZE_DEFAULT, TOUCH_SIZE_MAX, TOUCH_SIZE_MIN } from '../../core/SettingsStore';

/** Touch widget size multiplier (settings.touchSize). 1 = the default size. */
export { TOUCH_SIZE_DEFAULT, TOUCH_SIZE_MAX, TOUCH_SIZE_MIN };
export const TOUCH_SIZE_STEP = 0.05;

/** Smallest tap target the layout may produce, in CSS px (a circle's diameter, a rectangle's short side). */
export const MIN_TARGET_PX = 44;

/** A drag across the steering slider reaches full lock at this fraction of half its width. */
export const STEER_REACH = 0.92;
/** Vertical drag (airborne pitch) is ignored until this fraction of the pitch range is used. */
export const PITCH_DEADZONE = 0.28;
/** Hold time of the RESET button before it fires, seconds. */
export const RESET_HOLD_S = 0.35;
/** A CAMERA press held at least this long becomes "look back" instead of a camera change, seconds. */
export const LOOK_BACK_HOLD_S = 0.3;
/** A held button follows the finger onto a neighbour; it is only dropped this many radii from its own centre. */
export const HOLD_RELEASE_RADII = 2.4;
/** The finger may be this much outside a button's circle (in radii) and still press it. */
export const HIT_SLOP_RADII = 1.18;

export function clampTouchSize(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, TOUCH_SIZE_MIN, TOUCH_SIZE_MAX) : TOUCH_SIZE_DEFAULT;
}

/** Snap a size to the slider's steps (so a saved 1.0499999 reads as 1.05). */
export function snapTouchSize(v: number): number {
  const n = Math.round(clampTouchSize(v) / TOUCH_SIZE_STEP) * TOUCH_SIZE_STEP;
  return Math.round(n * 100) / 100;
}

export function formatTouchSize(v: number): string {
  return `${Math.round(snapTouchSize(v) * 100)}%`;
}

/** What the touch layer reads from the saved settings (a subset of core Settings). */
export interface TouchPrefs {
  size: number;
  autoThrottle: boolean;
  tilt: boolean;
  hidden: boolean;
  /** Swap the two thumbs: steering on the right, buttons on the left. */
  mirror: boolean;
  /** Existing Rumble setting: vibration through navigator.vibrate. */
  vibrate: boolean;
}

export interface PrefSource {
  touchSize: number;
  touchAutoThrottle: boolean;
  touchTilt: boolean;
  touchHidden: boolean;
  touchMirror: boolean;
  rumble: boolean;
}

export function prefsFromSettings(s: PrefSource): TouchPrefs {
  return {
    size: clampTouchSize(s.touchSize), autoThrottle: s.touchAutoThrottle, tilt: s.touchTilt, hidden: s.touchHidden,
    mirror: s.touchMirror, vibrate: s.rumble,
  };
}
