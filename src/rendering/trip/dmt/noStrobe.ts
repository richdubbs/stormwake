/**
 * THE ONE RULE of the DMT library, as pure numbers (no three.js, so tests can check it):
 *
 *     pulsing is fine, strobing is not.
 *
 *  1. A pulse is a SMOOTH SWELL: continuous in value and in slope, with no square edge and no instant step.
 *  2. At most ONE pulse per beat, and never more than DMT_MAX_PULSE_HZ onsets in any second (above about
 *     171 BPM every second beat pulses).
 *  3. Nothing discrete happens on a beat. Every music-driven value eases to where it is going.
 *  4. Pattern motion is rate limited, so that large shapes never pass a pixel fast enough to read as flicker.
 *
 * A boat at speed turns calm patterns into fast ones, so the course's surfaces also ride dream offsets and are
 * blurred by speed (courseDmt). Brightness, colour and contrast are held by the course's ceilings there.
 */
import { clamp, saturate, wrap } from '../../../core/math';

/** Most pulse onsets in any one second. */
export const DMT_MAX_PULSE_HZ = 3;
export const DMT_MIN_ONSET_S = 1 / DMT_MAX_PULSE_HZ;
/** Rise time of a swell, s. Never shorter: a faster edge reads as a flash. */
export const DMT_ATTACK_S = 0.11;
/** Fall time of a swell, s, shortened toward the minimum when beats come close together. */
export const DMT_RELEASE_S = 0.34;
export const DMT_RELEASE_MIN_S = 0.2;
/** Steepest slope any swell can have, per second (smootherstep peaks at 1.875 / duration). */
export const DMT_MAX_PULSE_SLOPE = 1.875 / DMT_ATTACK_S;

/**
 * Fastest pattern motion. Units per second. A "cell" is one large repeat (a ring, a tunnel segment); the finer
 * lines inside it always move by much less than half their own spacing per frame, so nothing wagon-wheels.
 */
export const DMT_MAX_FLOW_RATE = 0.95;
export const DMT_MAX_ZOOM_RATE = 1.05;
export const DMT_MAX_SPIN_RATE = 0.34; // radians
export const DMT_MAX_HUE_RATE = 0.28; // turns of the jewel wheel
export const DMT_MAX_MORPH_RATE = 0.42;
export const DMT_MAX_SYMMETRY_RATE = 1.2; // fold orders

/** Smootherstep: zero slope and zero curvature at both ends. */
export function smoother(x: number): number {
  const t = saturate(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** How many beats pass per pulse at this tempo: 1 whenever that stays within the pulse limit. */
export function dmtBeatStride(bpm: number): number {
  const beatS = 60 / clamp(Number.isFinite(bpm) ? bpm : 150, 20, 999);
  // 5% of headroom, so that frame jitter can never squeeze two onsets inside the minimum spacing
  return Math.max(1, Math.ceil((DMT_MIN_ONSET_S * 1.05) / beatS));
}

export interface DmtBeatInput {
  /** Continuous beat position from a musical clock (core/beatClock.songBeatAt), or null to use `beat`. */
  songBeat: number | null;
  bpm: number;
  /** Raw beat-detector level 0..1. Only its rising edge is used, and only without a clock. */
  beat: number;
}

/**
 * The swell generator: the only source of beat brightness, scale and geometry pulses.
 * Whatever its inputs do (jumping clocks, a detector firing every frame), the output rises and falls smoothly
 * and starts at most DMT_MAX_PULSE_HZ swells per second.
 */
export class DmtPulse {
  /** 0..1 */
  value = 0;
  /** Counts accepted onsets (wraps at 4096). Use it to choose slow targets, never to switch anything. */
  onsets = 0;

  private sinceOnset = 10;
  private stage: 0 | 1 | 2 = 0;
  private age = 0;
  private from = 0;
  private release = DMT_RELEASE_S;
  private lastStep: number | null = null;
  private armed = true;

  update(dt: number, input: Readonly<DmtBeatInput>): number {
    if (!(dt > 0)) return this.value;
    const step = Math.min(dt, 0.05);
    this.sinceOnset = Math.min(10, this.sinceOnset + step);

    let wanted = false;
    let period = 0.4;
    const clock = input.songBeat;
    if (clock !== null && Number.isFinite(clock)) {
      const stride = dmtBeatStride(input.bpm);
      period = (stride * 60) / clamp(Number.isFinite(input.bpm) ? input.bpm : 150, 20, 999);
      const index = Math.floor(clock / stride);
      wanted = this.lastStep !== null && index !== this.lastStep;
      this.lastStep = index;
    } else {
      this.lastStep = null;
      const level = Number.isFinite(input.beat) ? saturate(input.beat) : 0;
      if (this.armed && level > 0.55) {
        this.armed = false;
        wanted = true;
      } else if (level < 0.3) {
        this.armed = true;
      }
    }

    if (wanted && this.sinceOnset >= DMT_MIN_ONSET_S - 1e-9) {
      this.sinceOnset = 0;
      this.onsets = wrap(this.onsets + 1, 4096);
      this.stage = 1;
      this.age = 0;
      this.from = this.value; // a retrigger rises from where it is: it never dips first
      this.release = clamp(period - DMT_ATTACK_S, DMT_RELEASE_MIN_S, DMT_RELEASE_S);
    }

    if (this.stage === 1) {
      this.age += step;
      this.value = this.from + (1 - this.from) * smoother(this.age / DMT_ATTACK_S);
      if (this.age >= DMT_ATTACK_S) {
        this.stage = 2;
        this.age = 0;
      }
    } else if (this.stage === 2) {
      this.age += step;
      this.value = 1 - smoother(this.age / this.release);
      if (this.age >= this.release) {
        this.stage = 0;
        this.value = 0;
      }
    }
    return this.value;
  }

  reset(): void {
    this.value = 0;
    this.onsets = 0;
    this.sinceOnset = 10;
    this.stage = 0;
    this.age = 0;
    this.from = 0;
    this.lastStep = null;
    this.armed = true;
  }
}
