/**
 * Tilt steering: the phone held like a steering wheel. Pure maths plus a thin DeviceOrientation wrapper.
 *
 * The wheel angle comes from where "up" is in the plane of the screen, which is the same for every orientation of the
 * phone and has no Euler-angle singularity when the phone is held upright (where beta is near 90 and gamma flips):
 *
 *   up in the device frame   u = ( -sin(g) cos(b),  sin(b),  cos(g) cos(b) )   (W3C beta b, gamma g)
 *   screen axes              from screen.orientation.angle (0, 90, 180, 270)
 *   wheel angle (clockwise)  -atan2(u . screenRight, u . screenUp)
 *
 * Turning the phone clockwise steers right. Pitch is the screen's lean: the top edge tipped toward the player is
 * bow up. Both are measured against the pose the player held when tilt was switched on (and again at every race start),
 * so there is no "right" way to hold it. NOT VERIFIED on a real device: the signs follow the W3C text.
 */
import { clamp } from '../../core/math';

const DEG = Math.PI / 180;
/** Wheel angle (degrees) that is full lock. */
export const TILT_FULL_LOCK_DEG = 32;
/** Lean (degrees) that is full pitch. */
export const TILT_FULL_PITCH_DEG = 18;
/** Below this length of "up" in the screen plane the phone is lying flat and the wheel angle means nothing. */
export const TILT_MIN_PLANE = 0.3;
/** +1: tipping the top edge toward the player is bow up. Flip here if a real device disagrees. */
export const TILT_PITCH_SIGN = 1;
export const TILT_SMOOTH_TAU = 0.06;

export interface ScreenUp { right: number; up: number; normal: number }

/** World "up" expressed in the screen's own axes (x right, y up, z out of the glass). */
export function worldUpInScreen(betaDeg: number, gammaDeg: number, screenAngle: number): ScreenUp {
  const b = betaDeg * DEG;
  const g = gammaDeg * DEG;
  const dx = -Math.sin(g) * Math.cos(b);
  const dy = Math.sin(b);
  const dz = Math.cos(g) * Math.cos(b);
  const a = ((Math.round(screenAngle / 90) % 4) + 4) % 4;
  switch (a) {
    case 1: return { right: -dy, up: dx, normal: dz };
    case 2: return { right: -dx, up: -dy, normal: dz };
    case 3: return { right: dy, up: -dx, normal: dz };
    default: return { right: dx, up: dy, normal: dz };
  }
}

/** Clockwise wheel angle in degrees (-180..180), or null when the phone is lying flat. */
export function wheelAngleDeg(betaDeg: number, gammaDeg: number, screenAngle: number): number | null {
  const u = worldUpInScreen(betaDeg, gammaDeg, screenAngle);
  if (Math.hypot(u.right, u.up) < TILT_MIN_PLANE) return null;
  return -Math.atan2(u.right, u.up) / DEG;
}

/** Lean of the screen out of the vertical in degrees: positive = the glass faces up (the top edge tipped away). */
export function leanDeg(betaDeg: number, gammaDeg: number, screenAngle: number): number {
  return Math.asin(clamp(worldUpInScreen(betaDeg, gammaDeg, screenAngle).normal, -1, 1)) / DEG;
}

/** Difference of two angles in degrees, wrapped to -180..180. */
export function angleDelta(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

export interface TiltOutput { steer: number; pitch: number }

/**
 * Orientation samples in, steer/pitch out (-1..1). `calibrate` makes the current pose neutral; the first sample after
 * it does so by itself. Smoothed lightly (the InputManager smooths again).
 */
export class TiltSteer {
  private zeroWheel: number | null = null;
  private zeroLean = 0;
  private needZero = true;
  private lastT = -1;
  private readonly out: TiltOutput = { steer: 0, pitch: 0 };

  calibrate(): void { this.needZero = true; }

  reset(): void {
    this.needZero = true;
    this.zeroWheel = null;
    this.lastT = -1;
    this.out.steer = 0;
    this.out.pitch = 0;
  }

  /** `tMs` is the event time in ms. Returns the shared output object (mutated in place). */
  update(betaDeg: number | null, gammaDeg: number | null, screenAngle: number, tMs: number): TiltOutput {
    if (betaDeg === null || gammaDeg === null || !Number.isFinite(betaDeg) || !Number.isFinite(gammaDeg)) return this.out;
    const wheel = wheelAngleDeg(betaDeg, gammaDeg, screenAngle);
    const lean = leanDeg(betaDeg, gammaDeg, screenAngle);
    if (wheel === null) return this.out; // flat: keep the last value
    if (this.needZero || this.zeroWheel === null) {
      this.zeroWheel = wheel;
      this.zeroLean = lean;
      this.needZero = false;
    }
    const steerT = clamp(angleDelta(wheel, this.zeroWheel) / TILT_FULL_LOCK_DEG, -1, 1);
    const pitchT = clamp(TILT_PITCH_SIGN * -(lean - this.zeroLean) / TILT_FULL_PITCH_DEG, -1, 1);
    const dt = this.lastT < 0 ? 1 : Math.max(0, (tMs - this.lastT) / 1000);
    this.lastT = tMs;
    const k = 1 - Math.exp(-dt / TILT_SMOOTH_TAU);
    this.out.steer += (steerT - this.out.steer) * k;
    this.out.pitch += (pitchT - this.out.pitch) * k;
    return this.out;
  }
}

// ───────────────────────────── the browser side ─────────────────────────────

export type TiltPermission = 'granted' | 'denied' | 'unsupported';

interface OrientationCtor { requestPermission?: () => Promise<'granted' | 'denied'> }

/** Whether this browser has the event at all (it may still need permission, and a secure context). */
export function tiltSupported(win: Window): boolean {
  return typeof (win as unknown as { DeviceOrientationEvent?: unknown }).DeviceOrientationEvent !== 'undefined';
}

/**
 * Ask for the sensor. iOS requires this to be called from inside a tap; other browsers need nothing. Never call it
 * from a timer or on load.
 */
export async function requestTiltPermission(win: Window): Promise<TiltPermission> {
  if (!tiltSupported(win)) return 'unsupported';
  const ctor = (win as unknown as { DeviceOrientationEvent: OrientationCtor }).DeviceOrientationEvent;
  if (typeof ctor.requestPermission !== 'function') return 'granted';
  try {
    return (await ctor.requestPermission()) === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/** The current screen angle in degrees (screen.orientation.angle, or the old window.orientation). */
export function screenAngleOf(win: Window): number {
  const so = win.screen?.orientation;
  if (so && typeof so.angle === 'number') return so.angle;
  const legacy = (win as unknown as { orientation?: number }).orientation;
  return typeof legacy === 'number' ? ((legacy % 360) + 360) % 360 : 0;
}
