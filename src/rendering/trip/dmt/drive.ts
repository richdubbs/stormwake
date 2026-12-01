/**
 * Music in, hallucination out. DmtDrive turns audio levels, boost and the beat into every value the DMT patterns
 * IN THE WORLD read: flow, endless zoom, spin, hue, tiling morph, fold order, the beat swell, breathing, cymatic
 * modes and star contact angle. There is nothing here for the screen: the course draws nothing over the picture.
 *
 * Trip Intensity defaults to the maximum. The only rule it enforces is no strobing (see noStrobe.ts): the beat
 * is a smooth swell, at most once per beat; everything else eases; motion rates are bounded.
 *
 * Pure and allocation free per frame. Visuals only: physics, game and AI code must never import it.
 */
import { clamp, lerp, saturate, wrap } from '../../../core/math';
import {
  DMT_MAX_FLOW_RATE, DMT_MAX_HUE_RATE, DMT_MAX_MORPH_RATE, DMT_MAX_SPIN_RATE, DMT_MAX_SYMMETRY_RATE,
  DMT_MAX_ZOOM_RATE, DmtPulse,
} from './noStrobe';

export interface DmtAudio {
  bass: number; // 0..1
  mids: number;
  highs: number;
  /** Raw beat detector level 0..1. Used only when songBeat is null. */
  beat: number;
  /** Continuous beat position of the track clock (core/beatClock.songBeatAt), or null. Preferred over `beat`. */
  songBeat: number | null;
  bpm: number;
  boost: number; // 0..1
  /** Trip Intensity 0..1 ('Groovy' to 'Full Ego Death'). */
  intensity: number;
}

export const createDmtAudio = (): DmtAudio => ({
  bass: 0, mids: 0, highs: 0, beat: 0, songBeat: null, bpm: 150, boost: 0, intensity: 1,
});

export interface DmtState {
  time: number; // seconds of visual time
  flow: number; // cycles of pattern travel
  zoom: number; // log-polar cells
  spin: number; // radians
  hue: number; // turns 0..1
  morph: number; // pattern and tiling journey
  symmetry: number; // 5..12, continuous
  breath: number; // -1..1
  /** The beat swell 0..1: brightness, glow, scale and geometry all ride it. */
  pulse: number;
  bass: number; // smoothed 0..1
  mids: number;
  highs: number;
  boost: number;
  intensity: number;
  cymM: number; // Chladni mode numbers
  cymN: number;
  contact: number; // star polygon contact angle, radians
}

export const createDmtState = (): DmtState => ({
  time: 0, flow: 0, zoom: 0, spin: 0, hue: 0, morph: 0, symmetry: 6, breath: 0, pulse: 0,
  bass: 0, mids: 0, highs: 0, boost: 0, intensity: 1, cymM: 3, cymN: 5, contact: 0.9,
});

/** [calm, driven] rates. Music moves between the two. The driven end is the no-strobing limit. */
export const DMT_FLOW_RATE: readonly [number, number] = [0.28, DMT_MAX_FLOW_RATE];
export const DMT_ZOOM_RATE: readonly [number, number] = [0.3, DMT_MAX_ZOOM_RATE];
export const DMT_SPIN_RATE: readonly [number, number] = [0.08, DMT_MAX_SPIN_RATE];
export const DMT_HUE_RATE: readonly [number, number] = [0.06, DMT_MAX_HUE_RATE];
export const DMT_MORPH_RATE: readonly [number, number] = [0.14, DMT_MAX_MORPH_RATE];
export const DMT_SYMMETRY_STEPS: readonly number[] = [6, 7, 8, 10, 12, 9, 7, 5];
/** Pulsed beats before the figures move on to their next shape. */
export const DMT_PHRASE_ONSETS = 16;
export const DMT_BREATH_HZ = 0.23;
/** Phases wrap here (divisible by 1..10, 12 and 40, which the patterns' cycles rely on). */
export const DMT_PHASE_WRAP = 2520;
export const DMT_SPIN_WRAP = Math.PI * 80;

/** Chladni mode pairs, walked once a phrase. Never m == n (that figure is empty). */
const MODES: readonly (readonly [number, number])[] = [
  [3, 5], [2, 7], [4, 6], [5, 8], [7, 3], [2, 5], [6, 9], [4, 7],
];

const slew = (value: number, target: number, step: number): number => value + clamp(target - value, -step, step);
const unit = (v: number): number => (Number.isFinite(v) ? saturate(v) : 0);

export class DmtDrive {
  readonly out: DmtState = createDmtState();
  readonly pulse = new DmtPulse();

  private flowRate = DMT_FLOW_RATE[0];
  private zoomRate = DMT_ZOOM_RATE[0];
  private spinRate = DMT_SPIN_RATE[0];
  private hueRate = DMT_HUE_RATE[0];
  private morphRate = DMT_MORPH_RATE[0];
  private breathPhase = 0;

  /** Once per rendered frame with RENDER time. Does nothing for dt <= 0 or NaN. */
  update(dt: number, audio: Readonly<DmtAudio>): DmtState {
    const out = this.out;
    if (!(dt > 0)) return out;
    const step = Math.min(dt, 0.1);
    const intensity = Number.isFinite(audio.intensity) ? saturate(audio.intensity) : 1;
    out.intensity = slew(out.intensity, intensity, step * 1.5);
    const strength = out.intensity;

    // envelope followers (about 0.12 s): nothing downstream can see a one-frame spike
    const follow = 1 - Math.exp(-step / 0.12);
    out.bass += (unit(audio.bass) - out.bass) * follow;
    out.mids += (unit(audio.mids) - out.mids) * follow;
    out.highs += (unit(audio.highs) - out.highs) * follow;
    out.boost = slew(out.boost, unit(audio.boost), step * 2);

    // one shared pulse; 'Groovy' still breathes with the beat, only less deeply
    const swell = this.pulse.update(step, audio);
    out.pulse = slew(out.pulse, swell * lerp(0.45, 1, strength), step * 20);

    const energy = saturate(out.bass * 0.55 + out.boost * 0.55 + 0.25 * strength);
    const melody = saturate(out.mids * 0.65 + out.boost * 0.35 + 0.3 * strength);
    const rate = (current: number, range: readonly [number, number], drive: number): number => {
      const top = lerp(lerp(range[0], range[1], 0.35), range[1], strength);
      return slew(current, lerp(range[0], top, saturate(drive)), (range[1] - range[0]) * 1.2 * step);
    };
    this.flowRate = rate(this.flowRate, DMT_FLOW_RATE, energy);
    this.zoomRate = rate(this.zoomRate, DMT_ZOOM_RATE, energy);
    this.spinRate = rate(this.spinRate, DMT_SPIN_RATE, melody);
    this.hueRate = rate(this.hueRate, DMT_HUE_RATE, melody);
    this.morphRate = rate(this.morphRate, DMT_MORPH_RATE, energy * 0.5 + melody * 0.5);

    // each swell also shoves the travel forward; the shove stays inside the rate limit
    const shove = 1 + 0.6 * out.pulse;
    out.time = wrap(out.time + step, DMT_PHASE_WRAP);
    out.flow = wrap(out.flow + Math.min(DMT_MAX_FLOW_RATE, this.flowRate * shove) * step, DMT_PHASE_WRAP);
    out.zoom = wrap(out.zoom + Math.min(DMT_MAX_ZOOM_RATE, this.zoomRate * shove) * step, DMT_PHASE_WRAP);
    out.spin = wrap(out.spin + this.spinRate * step, DMT_SPIN_WRAP);
    out.hue = wrap(out.hue + this.hueRate * step, 1);
    out.morph = wrap(out.morph + this.morphRate * step, DMT_PHASE_WRAP);

    const phrase = Math.floor(this.pulse.onsets / DMT_PHRASE_ONSETS);
    const order = DMT_SYMMETRY_STEPS[phrase % DMT_SYMMETRY_STEPS.length]!;
    out.symmetry = slew(out.symmetry, order, DMT_MAX_SYMMETRY_RATE * step);
    const mode = MODES[phrase % MODES.length]!;
    out.cymM = slew(out.cymM, clamp(mode[0] + out.bass * 1.2, 1.5, 9), 1.1 * step);
    out.cymN = slew(out.cymN, clamp(mode[1] + out.mids * 1.2, 1.5, 10), 1.1 * step);

    this.breathPhase = wrap(this.breathPhase + step * Math.PI * 2 * DMT_BREATH_HZ, Math.PI * 2);
    out.breath = Math.sin(this.breathPhase) * (0.7 + 0.3 * out.bass) * lerp(0.4, 1, strength);

    const contact = 0.82 + 0.33 * Math.sin(out.morph * 0.7) + 0.2 * (out.highs - 0.4);
    out.contact = slew(out.contact, clamp(contact, 0.46, 1.17), 0.4 * step);
    return out;
  }

  /** Back to neutral. Only behind a loading screen. */
  reset(): void {
    Object.assign(this.out, createDmtState());
    this.pulse.reset();
    this.flowRate = DMT_FLOW_RATE[0];
    this.zoomRate = DMT_ZOOM_RATE[0];
    this.spinRate = DMT_SPIN_RATE[0];
    this.hueRate = DMT_HUE_RATE[0];
    this.morphRate = DMT_MORPH_RATE[0];
    this.breathPhase = 0;
  }
}
