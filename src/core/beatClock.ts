/**
 * The authored 150 BPM "track pulse" of Synesthesia Rapids. Pure and allocation free; imports only core/math.
 *
 * Everything here is a function of SIM time (s), so physics, AI, rendering, the HUD and the built-in song agree.
 * It is the only audio-themed code the simulation may import. Live audio, trip settings and quality never reach it.
 *
 * At 120 Hz a beat is 48 ticks, a bar 192 and the 4-bar phrase 768. Song beat 0 is at sim.time 0.8 s, so GO
 * (sim tick 480, 4.0 s) is phrase beat 8: the drop.
 *   bar 0 break (beats 0-3) | bar 1 build (4-7) | bars 2-3 drop (8-15, sub boom on beat 8)
 */
import { clamp, lerp, saturate, smoothstep, wrap, wrapDelta } from './math';

export const BPM = 150;
export const TICK_HZ = 120;
export const TICKS_PER_BEAT = 48;
export const TICKS_PER_BAR = 192;
export const BEATS_PER_BAR = 4;
export const PHRASE_BEATS = 16;
export const TICKS_PER_PHRASE = TICKS_PER_BEAT * PHRASE_BEATS;
export const BEAT_S = TICKS_PER_BEAT / TICK_HZ; // 0.4
export const BAR_S = TICKS_PER_BAR / TICK_HZ; // 1.6
/** Sim time of song beat 0, s. */
export const SONG_OFFSET_S = 0.8;
export const SONG_OFFSET_TICKS = 96;

/** One string per bar of the phrase, one character per 16th note; 'x' is a kick. The acid worklet mirrors this. */
export const KICK_STEPS: readonly string[] = Object.freeze([
  'x.......x.......',
  'x...x...x...x...',
  'x...x...x...x...',
  'x...x...x...x.x.',
]);

/** Base swell amplitude of each bar of the phrase, m. */
export const BAR_SWELL: readonly number[] = Object.freeze([0.12, 0.2, 0.35, 0.35]);
/** Largest swell amplitude at gain 1, m (for wave bounds). */
export const SWELL_MAX_M = 0.35;
export const SWELL_NOMINAL_WAVELENGTH_M = 38.4;
/** Swell is zero within this distance (along the main line) of a side-branch mouth ... */
export const JUNCTION_INNER_M = 80;
/** ... and back to full strength beyond this distance. */
export const JUNCTION_OUTER_M = 150;

/** Phrase beats on which a bass ramp climbs one step (each has a kick). The last is the sub boom. */
export const RAMP_STEP_BEATS: readonly number[] = Object.freeze([5, 6, 7, 8]);
/** Length of one ramp step, beats (about 0.12 s). */
export const RAMP_STEP_LENGTH_BEATS = 0.3;
/** Phrase beat at which a bass ramp first stands at full height. */
export const RAMP_PEAK_BEAT = 8 + RAMP_STEP_LENGTH_BEATS;
const RAMP_FALL_END_BEAT = 2;
const RAMP_PUMP_END_BEAT = 15;
const RAMP_PUMP_DEPTH = 0.12;

// ───────────────────────────── time ─────────────────────────────

/** Continuous song beat at sim time t (negative before the song starts). */
export function songBeatAt(t: number): number {
  return (t * TICK_HZ - SONG_OFFSET_TICKS) / TICKS_PER_BEAT;
}

/** Position inside the 4-bar phrase, 0 <= beat < 16. */
export function phraseBeatAt(t: number): number {
  return wrap(songBeatAt(t), PHRASE_BEATS);
}

/** Nearest sim tick. All integer decisions go through this so accumulated float time cannot flip them. */
export function simTickAt(t: number): number {
  return Math.round(t * TICK_HZ);
}

/** Whole song bar at t (-1 before SONG_OFFSET_S). A change of value is a bar downbeat. */
export function barIndexAt(t: number): number {
  return Math.floor((simTickAt(t) - SONG_OFFSET_TICKS) / TICKS_PER_BAR);
}

/** Whole beat of the phrase, 0..15. `% 4` is the beat of the bar. */
export function phraseBeatIndexAt(t: number): number {
  return wrap(Math.floor((simTickAt(t) - SONG_OFFSET_TICKS) / TICKS_PER_BEAT), PHRASE_BEATS);
}

/** Sim time of the first bar line at or after t. */
export function nextBarTime(t: number): number {
  const bar = Math.ceil((simTickAt(t) - SONG_OFFSET_TICKS) / TICKS_PER_BAR);
  return (SONG_OFFSET_TICKS + bar * TICKS_PER_BAR) / TICK_HZ;
}

// ───────────────────────────── kicks ─────────────────────────────

/** True when KICK_STEPS has a kick on this whole phrase beat (any integer; wrapped to the phrase). */
export function hasKickOnBeat(phraseBeat: number): boolean {
  const b = wrap(Math.floor(phraseBeat), PHRASE_BEATS);
  return KICK_STEPS[Math.floor(b / BEATS_PER_BAR)]!.charAt((b % BEATS_PER_BAR) * 4) === 'x';
}

/**
 * 0..1 envelope of the quarter-note kicks: rises over the first quarter of the beat, falls over the rest, and is
 * 0 on beats without a kick. It is 0 at both ends of every beat, so it is continuous.
 */
export function kickEnvelope(t: number): number {
  const p = phraseBeatAt(t);
  const beat = Math.floor(p);
  if (!hasKickOnBeat(beat)) return 0;
  const f = p - beat;
  return f < 0.25 ? smoothstep(0, 0.25, f) : 1 - smoothstep(0.25, 1, f);
}

// ───────────────────────────── travelling swell ─────────────────────────────

/** Swell amplitude at t, m: the bar's base (blended over its first beat), pumped by each kick. */
export function swellAmplitude(t: number, gain = 1): number {
  const p = phraseBeatAt(t);
  const bar = Math.floor(p / BEATS_PER_BAR) % BAR_SWELL.length;
  const into = p - bar * BEATS_PER_BAR;
  const previous = BAR_SWELL[(bar + BAR_SWELL.length - 1) % BAR_SWELL.length]!;
  const base = lerp(previous, BAR_SWELL[bar]!, smoothstep(0, 1, into));
  return base * (0.72 + 0.28 * kickEnvelope(t)) * gain;
}

/** Actual wavelength: the nearest to `nominal` that fits a whole number of times into one lap. */
export function swellWavelength(lapLength: number, nominal = SWELL_NOMINAL_WAVELENGTH_M): number {
  return lapLength / Math.max(1, Math.round(lapLength / nominal));
}

/** CPU-reduced phase for the GPU mirror, 0..2pi: w = mainS * 2pi / wavelength + swellPhase(t). */
export function swellPhase(t: number): number {
  return wrap(-Math.PI * 2 * songBeatAt(t), Math.PI * 2);
}

let junctionValue = 1;
let junctionSlope = 0;

function evaluateJunction(mainS: number, joints: ArrayLike<number>, lapLength: number): void {
  let value = 1;
  let slope = 0;
  const span = JUNCTION_OUTER_M - JUNCTION_INNER_M;
  for (let i = 0; i < joints.length; i++) {
    const d = wrapDelta(mainS, joints[i]!, lapLength);
    const x = saturate((Math.abs(d) - JUNCTION_INNER_M) / span);
    const f = x * x * (3 - 2 * x);
    const df = ((6 * x * (1 - x)) / span) * (d < 0 ? -1 : 1);
    slope = slope * f + value * df; // product rule, safe when a factor is zero
    value *= f;
  }
  junctionValue = value;
  junctionSlope = slope;
}

/** 0..1 swell weight W: zero near every side-branch entry and exit (`joints` are their main-line distances). */
export function junctionWeight(mainS: number, joints: ArrayLike<number>, lapLength: number): number {
  evaluateJunction(mainS, joints, lapLength);
  return junctionValue;
}

/** How much of a lap carries the swell: the shares of its length (0..1) at full strength and flat, and the mean weight. */
export interface SwellCoverage { full: number; flat: number; mean: number }

/**
 * Walks a lap in `step` m cells (by their middles) and reports where the swell stands: `full` where junctionWeight is 1
 * (no joint within JUNCTION_OUTER_M), `flat` where it is 0 (a joint within JUNCTION_INNER_M). The rest is on its way
 * between. A course that wants most of its lap to move with the music, and a few flat places, is held to these shares
 * (the ride's: at least 0.60 and at most 0.25). Not for the tick loop: it walks the whole lap.
 */
export function swellCoverage(joints: ArrayLike<number>, lapLength: number, step = 1): SwellCoverage {
  const cells = Math.max(1, Math.round(lapLength / step));
  let full = 0;
  let flat = 0;
  let sum = 0;
  for (let i = 0; i < cells; i++) {
    evaluateJunction(((i + 0.5) * lapLength) / cells, joints, lapLength);
    sum += junctionValue;
    if (junctionValue >= 1) full++;
    else if (junctionValue <= 0) flat++;
  }
  return { full: full / cells, flat: flat / cells, mean: sum / cells };
}

/** Per-track constants of the swell. Build once; never per tick. */
export interface BeatSwellField {
  length: number; // main-line lap length, m
  wavelength: number; // from swellWavelength(length, spec.wavelength)
  joints: readonly number[]; // mainS of every side-branch mouth
  gain: number;
}

export function createBeatSwellField(
  lapLength: number,
  joints: readonly number[],
  spec: { gain: number; wavelength: number } = { gain: 1, wavelength: SWELL_NOMINAL_WAVELENGTH_M },
): BeatSwellField {
  return {
    length: lapLength,
    wavelength: swellWavelength(lapLength, spec.wavelength),
    joints: joints.slice(),
    gain: spec.gain,
  };
}

export interface BeatSwellSample {
  h: number; // height offset, m
  dhds: number; // analytic dh / dmainS
}

/**
 * The physical travelling swell on the MAIN branch (callers use 0 on side branches).
 * h = A * W * (cos w + 0.2 cos 2w) / 1.2, w = 2pi (mainS / wavelength - songBeat). Crests move one wavelength
 * per beat toward +mainS. Writes into `out` and returns it.
 */
export function beatSwell(mainS: number, t: number, field: BeatSwellField, out: BeatSwellSample): BeatSwellSample {
  evaluateJunction(mainS, field.joints, field.length);
  const amplitude = swellAmplitude(t, field.gain);
  const k = (Math.PI * 2) / field.wavelength;
  // Both terms are reduced before use so precision holds late in a long race and across the lap seam.
  const w = Math.PI * 2 * (wrap(mainS, field.length) / field.wavelength - wrap(songBeatAt(t), 1));
  const shape = (Math.cos(w) + 0.2 * Math.cos(2 * w)) / 1.2;
  const shapeSlope = ((-Math.sin(w) - 0.4 * Math.sin(2 * w)) / 1.2) * k;
  out.h = amplitude * junctionValue * shape;
  out.dhds = amplitude * (junctionValue * shapeSlope + junctionSlope * shape);
  return out;
}

// ───────────────────────────── bass ramps ─────────────────────────────

/** The part of a RampDef the beat clock reads. */
export interface BeatRampDef {
  height: number; // peak height, m (what the AI plans on)
  /** WIRING: RampDef.beat in core/types.ts has this shape. */
  beat?: { rest: number; offsetBeats: number };
}

function rampBeatAt(t: number, offsetBeats: number): number {
  return wrap(phraseBeatAt(t) + offsetBeats, PHRASE_BEATS);
}

/**
 * 0 (rest) .. 1 (peak). With b = phrase beat + offset: falls over beats 0-2, rests to 5, climbs in four steps on
 * the kicks of beats 5, 6, 7 and 8, then stays up, sagging between the drop kicks until beat 15.
 */
export function rampLevel(t: number, offsetBeats = 0): number {
  const b = rampBeatAt(t, offsetBeats);
  if (b < RAMP_FALL_END_BEAT) return 1 - smoothstep(0, RAMP_FALL_END_BEAT, b);
  if (b < RAMP_STEP_BEATS[0]!) return 0;
  if (b < RAMP_PEAK_BEAT) {
    let level = 0;
    for (let i = 0; i < RAMP_STEP_BEATS.length; i++) {
      const k = RAMP_STEP_BEATS[i]!;
      level += smoothstep(k, k + RAMP_STEP_LENGTH_BEATS, b) / RAMP_STEP_BEATS.length;
    }
    return clamp(level, 0, 1);
  }
  if (b < RAMP_PUMP_END_BEAT) {
    const f = b - Math.floor(b);
    const dip = smoothstep(0.35, 0.8, f) * (1 - smoothstep(0.9, 1, f));
    return 1 - RAMP_PUMP_DEPTH * dip;
  }
  return 1;
}

/** Live lip height, m. A ramp without a beat schedule keeps def.height. Never mutates def. */
export function beatRampHeight(def: BeatRampDef, t: number): number {
  const beat = def.beat;
  if (!beat) return def.height;
  return beat.rest + (def.height - beat.rest) * rampLevel(t, beat.offsetBeats);
}

/** Beats until the ramp next stands at full height; 0 while it is up (including the pump). */
export function beatsToRampPeak(t: number, offsetBeats = 0): number {
  const b = rampBeatAt(t, offsetBeats);
  return b >= RAMP_PEAK_BEAT ? 0 : RAMP_PEAK_BEAT - b;
}

/** Steps struck in the current climb, 0..4 (step lamps and HUD pips). 0 while falling or at rest. */
export function rampStepCount(t: number, offsetBeats = 0): number {
  const ticks = wrap(simTickAt(t) - SONG_OFFSET_TICKS + Math.round(offsetBeats * TICKS_PER_BEAT), TICKS_PER_PHRASE);
  const beat = Math.floor(ticks / TICKS_PER_BEAT);
  const first = RAMP_STEP_BEATS[0]!;
  return beat < first ? 0 : Math.min(RAMP_STEP_BEATS.length, beat - first + 1);
}
