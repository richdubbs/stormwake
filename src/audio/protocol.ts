/**
 * Contract between the main-thread audio system (TypeScript) and the AudioWorklet processors
 * (plain JavaScript, which cannot import this file). The names, defaults and ranges here are
 * mirrored by `parameterDescriptors` in each worklet file; `tests/audio-protocol.test.ts` loads the
 * worklet files in Node and fails if they drift apart.
 *
 * Rules for every processor
 *  - All AudioParams are k-rate (one value per 128-frame render quantum) and smoothed inside the
 *    processor; the main thread only writes them when the value has changed.
 *  - Discrete triggers use a *sequence counter* param (rising integer) plus a payload param, never
 *    port messages, so OfflineAudioContext rendering stays deterministic and no trigger is lost.
 *    (The one port message is teardown only: sw-acid takes 'dispose' so process() can return false.)
 *  - Output must never be NaN/Infinity and never exceed |x| <= 1.
 *  - No allocation inside `process()`.
 */
import type { BoatClass, MusicState } from '../core/types';

export interface ParamSpec { name: string; def: number; min: number; max: number }

// ───────────────────────────── boat-engine-worklet.js ─────────────────────────────

/** Mono output. One instance per audible engine (player + 6 rivals). */
export const ENGINE_PROCESSOR = 'sw-engine';
export const ENGINE_PARAMS: readonly ParamSpec[] = [
  { name: 'rpm', def: 900, min: 0, max: 16000 }, // BoatState.rpm (~900..9500). Firing Hz = rpm/60 * 4 (V8) / 6 (V12)
  { name: 'throttle', def: 0, min: 0, max: 1 },
  { name: 'speed', def: 0, min: 0, max: 1 }, // speed01
  { name: 'load', def: 1, min: 0, max: 1 }, // hull immersion: 1 = fully in the water (engine under water load)
  { name: 'unload', def: 0, min: 0, max: 1 }, // 1 = prop out of the water (airborne): cavitation flare + scream + wind
  { name: 'boost', def: 0, min: 0, max: 1 }, // Overdrive active (>0.5). Edges fire the sub-drop/clank (rise) and spool-down whistle (fall)
  { name: 'cls', def: 0, min: 0, max: 2 }, // 0 novice V8, 1 pro V12/ramjet, 2 expert turbine
  { name: 'doppler', def: 1, min: 0.25, max: 4 }, // frequency ratio computed on the main thread from relative velocity
  { name: 'gain', def: 1, min: 0, max: 2 }, // voice level (fades / distance trim)
  { name: 'slamSeq', def: 0, min: 0, max: 1e6 }, // rising integer: splashdown. Triggers 45..90 Hz hull slam + RPM load-dip
  { name: 'slamEnergy', def: 0, min: 0, max: 1 }, // payload for slamSeq (read when the counter changes)
];

/** Stereo output: hull carve / spray bed (350 Hz churn + 2.4 kHz chine hiss, panned by steer). */
export const SPRAY_PROCESSOR = 'sw-spray';
export const SPRAY_PARAMS: readonly ParamSpec[] = [
  { name: 'speed', def: 0, min: 0, max: 1 },
  { name: 'steer', def: 0, min: -1, max: 1 }, // + = turning right: spray image moves right
  { name: 'immersion', def: 1, min: 0, max: 1 },
  { name: 'air', def: 0, min: 0, max: 1 }, // 1 = airborne (spray stops, a gust of air takes over)
  { name: 'gain', def: 1, min: 0, max: 2 },
];

// ───────────────────────────── music-worklet.js ─────────────────────────────

/** Stereo output. Sample-accurate sequencer + synths inside the processor. */
export const MUSIC_PROCESSOR = 'sw-music';
export const MUSIC_PARAMS: readonly ParamSpec[] = [
  { name: 'state', def: 0, min: 0, max: 5 }, // MUSIC_STATE_CODE
  { name: 'level', def: 1, min: 0, max: 1 }, // post-fader, smoothed
];
export const MUSIC_STATE_CODE: Record<MusicState, number> = {
  off: 0, title: 1, race: 2, intense: 3, final: 4, results: 5,
};
export const MUSIC_BPM = 142;
export const MUSIC_FINAL_LIFT = 1.06;

// ───────────────────────────── acid-worklet.js ─────────────────────────────

/** Stereo output. The beat-locked song of the music-reactive course; the node exists only while it is selected. */
export const ACID_PROCESSOR = 'sw-acid';
export const ACID_PARAMS: readonly ParamSpec[] = [
  { name: 'state', def: 0, min: 0, max: 5 }, // MUSIC_STATE_CODE
  { name: 'level', def: 1, min: 0, max: 1 }, // post-fader, smoothed
  { name: 'run', def: 1, min: 0, max: 1 }, // 0 = fade out and hold the song position
  // song position minus context time, s. AudioParams are float32, so whole seconds and fraction go separately.
  { name: 'offsetSec', def: 0, min: -1e7, max: 1e7 },
  { name: 'offsetFrac', def: 0, min: 0, max: 1 },
  { name: 'seq', def: 0, min: 0, max: 1e6 }, // rising integer, written last: latches the offset
];

// ───────────────────────────── master-limiter-worklet.js ─────────────────────────────

/** Stereo in / stereo out look-ahead brick-wall limiter. Output never exceeds `ceiling`. */
export const LIMITER_PROCESSOR = 'sw-limiter';
export const LIMITER_PARAMS: readonly ParamSpec[] = [
  { name: 'ceiling', def: 0.97, min: 0.1, max: 1 },
  { name: 'release', def: 0.12, min: 0.01, max: 2 }, // seconds
];

export const ENGINE_CLASS_CODE: Record<BoatClass, number> = { novice: 0, pro: 1, expert: 2 };
