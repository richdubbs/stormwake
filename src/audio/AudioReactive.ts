/**
 * Synesthesia Rapids audio reactivity, main thread.
 *
 * 1. ANALYSIS (visuals only). An AnalyserNode (the music analyser, tapped before the mute and volume gains, or
 *    the microphone's own analyser) becomes uBass, uMids, uHighs, uBeatImpulse and 32 log bands. Whenever the
 *    context is not running, there is no analyser, or the signal has been silent, the same values are made up
 *    from the authored track pulse (core/beatClock). Nothing here reaches the simulation, and raw beatImpulse
 *    must never scale brightness (see core/flashSafety). update() allocates nothing.
 * 2. BUILT-IN SONG. The handle for the "sw-acid" worklet (acid-worklet.js) and the filter that keeps its song
 *    position locked to the rendered sim time.
 */
import type { MusicState } from '../core/types';
import {
  SONG_OFFSET_S, SONG_OFFSET_TICKS, TICKS_PER_BEAT, hasKickOnBeat, kickEnvelope, phraseBeatAt, simTickAt,
} from '../core/beatClock';
import { saturate, smoothstep } from '../core/math';
import { TRIP_BAND_COUNT, type TripFrame } from '../core/trip';
import { ACID_PARAMS, ACID_PROCESSOR, MUSIC_STATE_CODE } from './protocol';

export { ACID_PARAMS, ACID_PROCESSOR };

// ───────────────────────────── analysis constants ─────────────────────────────

export const ANALYSER_FFT_SIZE = 2048;
export const BASS_HZ: readonly [number, number] = [30, 150];
export const MIDS_HZ: readonly [number, number] = [250, 2000];
export const HIGHS_HZ: readonly [number, number] = [4000, 12000];
export const SPECTRUM_MIN_HZ = 40;
export const SPECTRUM_MAX_HZ = 16000;
export const PEAK_DECAY_DB_PER_S = 6;
export const PEAK_FLOOR_DB = -70;
/** A level this far under its running peak reads 0. */
export const LEVEL_RANGE_DB = 24;
export const BAND_RANGE_DB = 36;
export const ATTACK_S = 0.015;
export const BASS_RELEASE_S = 0.18;
export const MIDS_RELEASE_S = 0.16;
export const HIGHS_RELEASE_S = 0.14;
export const BAND_ATTACK_S = 0.025;
export const BAND_RELEASE_S = 0.16;
export const FLUX_HZ: readonly [number, number] = [30, 180];
export const FLUX_WINDOW_S = 1;
export const FLUX_SIGMAS = 1.5;
export const BEAT_REFRACTORY_S = 0.25;
export const BEAT_DECAY_S = 0.12;
/** Total energy below this for SILENCE_HOLD_S switches to the beat-clock fallback. */
export const SILENCE_DB = -80;
export const SILENCE_HOLD_S = 0.6;

const FLUX_MIN = 0.002; // summed linear magnitude (about -54 dB): smaller rises are noise, not beats
const FLUX_SLOTS = 128;
const FLUX_MIN_HISTORY = 6;
const TILT_DB_PER_OCTAVE = 3; // spectrum display only: lifts the naturally weaker highs
const SYNTH_BASS_BAR: readonly number[] = [0.72, 0.84, 1, 1];

/** Lower edge in Hz of spectrum band i (i = TRIP_BAND_COUNT gives the top edge). */
export function bandEdgeHz(i: number): number {
  return SPECTRUM_MIN_HZ * Math.pow(SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ, i / TRIP_BAND_COUNT);
}

export interface AnalyserLike {
  readonly frequencyBinCount: number;
  getFloatFrequencyData(array: Float32Array<ArrayBuffer>): void;
}

/** One object, rewritten in place by every update(). */
export interface ReactiveReading {
  bass: number; // 0..1
  mids: number;
  highs: number;
  beatImpulse: number; // 1 on a detected beat, decaying. Never a brightness input.
  readonly bands: Float32Array; // TRIP_BAND_COUNT values 0..1, low to high
  /** Rising beat count: the TripDirector steps sparkSeed and restarts rippleKick when it changes. */
  beats: number;
  synthetic: boolean; // true while the values come from the beat clock, not from live audio
}

/** The music analyser of this feature: 2048-point, unsmoothed (the envelopes here do the smoothing). */
export function createMusicAnalyser(ctx: BaseAudioContext): AnalyserNode {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = ANALYSER_FFT_SIZE;
  analyser.smoothingTimeConstant = 0;
  return analyser;
}

function follow(value: number, target: number, dt: number, attack: number, release: number): number {
  return value + (target - value) * (1 - Math.exp(-dt / (target > value ? attack : release)));
}

export class AudioReactive {
  readonly out: ReactiveReading = {
    bass: 0, mids: 0, highs: 0, beatImpulse: 0, bands: new Float32Array(TRIP_BAND_COUNT), beats: 0, synthetic: true,
  };

  private analyser: AnalyserLike | null = null;
  private binHz = 48000 / ANALYSER_FFT_SIZE;
  private db = new Float32Array(ANALYSER_FFT_SIZE / 2);
  private power = new Float64Array(ANALYSER_FFT_SIZE / 2);
  private previous = new Float64Array(ANALYSER_FFT_SIZE / 2);
  private hasPrevious = false;
  private readonly peaks = new Float64Array(3).fill(PEAK_FLOOR_DB);
  private bandPeak = PEAK_FLOOR_DB;
  private readonly bandDb = new Float64Array(TRIP_BAND_COUNT);
  private readonly target = new Float64Array(3);
  private readonly bandTarget = new Float64Array(TRIP_BAND_COUNT);
  private readonly fluxValue = new Float64Array(FLUX_SLOTS);
  private readonly fluxTime = new Float64Array(FLUX_SLOTS);
  private fluxHead = 0;
  private fluxCount = 0;
  private clock = 0;
  private lastOnset = -1e9;
  private silentFor = SILENCE_HOLD_S;
  private synthBeat = Number.NaN;
  private onset = false;

  /** Switch what is analysed (music analyser, microphone analyser or none). Allocates only if the size changes. */
  setAnalyser(analyser: AnalyserLike | null, sampleRate = 48000): void {
    this.analyser = analyser;
    if (analyser) {
      const bins = Math.max(2, analyser.frequencyBinCount);
      if (bins !== this.db.length) {
        this.db = new Float32Array(bins);
        this.power = new Float64Array(bins);
        this.previous = new Float64Array(bins);
      }
      this.binHz = (sampleRate > 0 ? sampleRate : 48000) / (bins * 2);
    }
    this.peaks.fill(PEAK_FLOOR_DB);
    this.bandPeak = PEAK_FLOOR_DB;
    this.hasPrevious = false;
    this.fluxCount = 0;
    this.silentFor = SILENCE_HOLD_S;
  }

  /** Back to neutral (a new course or race). The beat count keeps rising. */
  reset(): void {
    this.setAnalyser(this.analyser, this.binHz * this.db.length * 2);
    const o = this.out;
    o.bass = 0; o.mids = 0; o.highs = 0; o.beatImpulse = 0; o.synthetic = true;
    o.bands.fill(0);
    this.synthBeat = Number.NaN;
    this.lastOnset = -1e9;
  }

  /**
   * Once per rendered frame. `songTime` is the render sim time (it only matters for the fallback);
   * `audioRunning` is context.state === 'running'.
   */
  update(dt: number, songTime: number, audioRunning: boolean): ReactiveReading {
    const step = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    this.clock += step;
    this.onset = false;
    let live = false;
    if (this.analyser && audioRunning) live = this.analyse(step);
    else {
      this.silentFor = SILENCE_HOLD_S;
      this.hasPrevious = false;
    }
    if (live) this.synthBeat = Number.NaN;
    else this.synthesize(songTime);

    const o = this.out;
    o.synthetic = !live;
    if (step > 0) {
      o.bass = follow(o.bass, this.target[0]!, step, ATTACK_S, BASS_RELEASE_S);
      o.mids = follow(o.mids, this.target[1]!, step, ATTACK_S, MIDS_RELEASE_S);
      o.highs = follow(o.highs, this.target[2]!, step, ATTACK_S, HIGHS_RELEASE_S);
      const bands = o.bands;
      for (let i = 0; i < TRIP_BAND_COUNT; i++) {
        bands[i] = follow(bands[i]!, this.bandTarget[i]!, step, BAND_ATTACK_S, BAND_RELEASE_S);
      }
      o.beatImpulse *= Math.exp(-step / BEAT_DECAY_S);
    }
    if (this.onset) {
      o.beatImpulse = 1;
      o.beats++;
    }
    return o;
  }

  // ───────────── live analysis ─────────────

  private analyse(dt: number): boolean {
    const db = this.db, power = this.power, n = db.length;
    this.analyser!.getFloatFrequencyData(db);
    for (let k = 0; k < n; k++) {
      const v = db[k]!;
      // -Infinity (digital silence) and NaN both mean no energy
      power[k] = v > -160 && v < 100 ? Math.exp(v * (Math.LN10 / 10)) : 0;
    }
    if (this.levelDb(BASS_HZ[0], SPECTRUM_MAX_HZ) < SILENCE_DB) this.silentFor += dt;
    else this.silentFor = 0;
    if (this.silentFor >= SILENCE_HOLD_S) {
      this.hasPrevious = false;
      return false;
    }
    this.target[0] = this.normalise(0, this.levelDb(BASS_HZ[0], BASS_HZ[1]), dt);
    this.target[1] = this.normalise(1, this.levelDb(MIDS_HZ[0], MIDS_HZ[1]), dt);
    this.target[2] = this.normalise(2, this.levelDb(HIGHS_HZ[0], HIGHS_HZ[1]), dt);
    this.spectrum(dt);
    if (dt > 0) this.detectBeat();
    return true;
  }

  /** Total energy between two frequencies, dB. */
  private levelDb(lo: number, hi: number): number {
    const power = this.power;
    const a = Math.max(1, Math.ceil(lo / this.binHz));
    const b = Math.min(power.length - 1, Math.floor(hi / this.binHz));
    let sum = 0;
    for (let k = a; k <= b; k++) sum += power[k]!;
    return sum > 0 ? 10 * Math.log10(sum) : -200;
  }

  private normalise(i: number, level: number, dt: number): number {
    const peak = Math.max(level, this.peaks[i]! - PEAK_DECAY_DB_PER_S * dt, PEAK_FLOOR_DB);
    this.peaks[i] = peak;
    return level <= SILENCE_DB ? 0 : saturate((level - (peak - LEVEL_RANGE_DB)) / LEVEL_RANGE_DB);
  }

  /** 32 log bands, mean power by fractional-bin interpolation; one shared peak keeps the spectrum's shape. */
  private spectrum(dt: number): void {
    const power = this.power, last = power.length - 1;
    let loudest = -200;
    let lo = SPECTRUM_MIN_HZ;
    for (let i = 0; i < TRIP_BAND_COUNT; i++) {
      const hi = bandEdgeHz(i + 1);
      const from = lo / this.binHz, width = hi / this.binHz - from;
      const taps = Math.max(2, Math.ceil(width) + 1);
      let sum = 0;
      for (let j = 0; j < taps; j++) {
        const x = Math.min(last, from + (width * (j + 0.5)) / taps);
        const k = Math.floor(x), f = x - k;
        sum += power[k]! * (1 - f) + power[Math.min(last, k + 1)]! * f;
      }
      const mean = sum / taps;
      const tilt = TILT_DB_PER_OCTAVE * Math.log2(Math.sqrt(lo * hi) / 1000);
      const level = mean > 1e-16 ? 10 * Math.log10(mean) + tilt : -200;
      this.bandDb[i] = level;
      if (level > loudest) loudest = level;
      lo = hi;
    }
    this.bandPeak = Math.max(loudest, this.bandPeak - PEAK_DECAY_DB_PER_S * dt, PEAK_FLOOR_DB);
    const floor = this.bandPeak - BAND_RANGE_DB;
    for (let i = 0; i < TRIP_BAND_COUNT; i++) this.bandTarget[i] = saturate((this.bandDb[i]! - floor) / BAND_RANGE_DB);
  }

  /** Onset: low-band spectral flux above mean + 1.5 sigma of the last second, with a refractory time. */
  private detectBeat(): void {
    const power = this.power, previous = this.previous;
    const a = Math.max(1, Math.ceil(FLUX_HZ[0] / this.binHz));
    const b = Math.min(power.length - 1, Math.floor(FLUX_HZ[1] / this.binHz));
    let flux = 0;
    for (let k = a; k <= b; k++) {
      const magnitude = Math.sqrt(power[k]!);
      if (magnitude > previous[k]!) flux += magnitude - previous[k]!;
      previous[k] = magnitude;
    }
    if (!this.hasPrevious) {
      this.hasPrevious = true;
      return;
    }
    let count = 0, sum = 0, squares = 0;
    for (let i = 0; i < this.fluxCount; i++) {
      if (this.clock - this.fluxTime[i]! > FLUX_WINDOW_S) continue;
      const v = this.fluxValue[i]!;
      count++; sum += v; squares += v * v;
    }
    if (count >= FLUX_MIN_HISTORY && flux > FLUX_MIN && this.clock - this.lastOnset >= BEAT_REFRACTORY_S) {
      const mean = sum / count;
      const sigma = Math.sqrt(Math.max(0, squares / count - mean * mean));
      if (flux > mean + FLUX_SIGMAS * sigma) {
        this.onset = true;
        this.lastOnset = this.clock;
      }
    }
    this.fluxValue[this.fluxHead] = flux;
    this.fluxTime[this.fluxHead] = this.clock;
    this.fluxHead = (this.fluxHead + 1) % FLUX_SLOTS;
    if (this.fluxCount < FLUX_SLOTS) this.fluxCount++;
  }

  // ───────────── beat-clock fallback ─────────────

  private synthesize(songTime: number): void {
    const t = Number.isFinite(songTime) ? songTime : 0;
    const p = phraseBeatAt(t);
    const bar = Math.floor(p / 4) & 3;
    const bass = 0.16 + 0.84 * SYNTH_BASS_BAR[bar]! * kickEnvelope(t);
    const mids = 0.28 + 0.05 * bar + 0.2 * (0.5 - 0.5 * Math.cos(Math.PI * p));
    const hat = 1 - ((p * 4) % 1);
    const highs = 0.14 + (bar === 0 ? 0.3 : 0.55) * hat * hat;
    this.target[0] = bass;
    this.target[1] = mids;
    this.target[2] = highs;
    for (let i = 0; i < TRIP_BAND_COUNT; i++) {
      const x = i / (TRIP_BAND_COUNT - 1);
      // every multiplier repeats over the 16-beat phrase, so the bands are continuous where it wraps
      const wobble = 0.78 + 0.22 * Math.sin(Math.PI * p * (0.5 + (i % 5) * 0.25) + i * 1.7);
      const shape = bass * Math.max(0, 1 - x * 3.2) + mids * Math.max(0, 1 - Math.abs(x - 0.48) * 3.4)
        + highs * smoothstep(0.52, 0.82, x);
      this.bandTarget[i] = saturate(shape * wobble);
    }
    const beat = Math.floor((simTickAt(t) - SONG_OFFSET_TICKS) / TICKS_PER_BEAT);
    if (beat !== this.synthBeat) {
      if (!Number.isNaN(this.synthBeat) && beat >= 0 && hasKickOnBeat(beat)) this.onset = true;
      this.synthBeat = beat;
    }
  }
}

/** Copy a reading into the shared trip frame (sparkSeed, rippleKick and songBeat stay the TripDirector's). */
export function writeTripFrame(reading: Readonly<ReactiveReading>, frame: TripFrame): void {
  frame.bass = reading.bass;
  frame.mids = reading.mids;
  frame.highs = reading.highs;
  frame.beatImpulse = reading.beatImpulse;
  frame.bands.set(reading.bands);
}

// ───────────────────────────── built-in song: clock sync ─────────────────────────────

export interface SoundtrackSync {
  /** The interpolated sim time of the frame being rendered, s. */
  renderSimTime: number;
  /** False while paused, in photo mode or loading: the song fades out and holds. */
  running: boolean;
  /** False once the player has finished: no more offsets, the results layer runs free. */
  lock: boolean;
}

/** About one frame between computing renderSimTime and seeing it. Raise it if the song sounds late. */
export const DISPLAY_DELAY_S = 1 / 60;
export const MAX_LATENCY_S = 0.5;
/** Resend when the filtered offset has drifted this far from the one the worklet has. */
export const SYNC_RESEND_S = 0.008;
/** One correction this fine once the filter first fills after a hard resend (which used a single frame). */
export const SYNC_SETTLE_S = 0.002;
/** A jump this large on two frames running (a hitch, a time skip) resends at once. */
export const SYNC_JUMP_S = 0.04;
/** Frames in the median filter: context.currentTime advances in steps. */
export const SYNC_WINDOW = 12;

/**
 * Song position (s from song beat 0) minus context time. A sample generated now is heard `latency` later, when
 * the screen shows sim time renderSimTime + latency - DISPLAY_DELAY_S.
 */
export function songOffset(renderSimTime: number, latency: number, contextTime: number): number {
  const heard = latency > 0 ? Math.min(latency, MAX_LATENCY_S) : 0;
  return renderSimTime - SONG_OFFSET_S + heard - DISPLAY_DELAY_S - contextTime;
}

export interface AcidSyncSink {
  setRun(run: boolean): void;
  /** offset = wholeSeconds + fraction. `seq` must be written last. */
  setOffset(wholeSeconds: number, fraction: number, seq: number): void;
}

export class AcidClockSync {
  private readonly ring = new Float64Array(SYNC_WINDOW);
  private readonly sorted = new Float64Array(SYNC_WINDOW);
  private count = 0;
  private head = 0;
  private filtered = 0;
  private sent = 0;
  private lastSim = -Infinity;
  private wantRun = true;
  private held = false;
  private run: boolean | null = null;
  private force = true;
  private settled = false;
  private jumps = 0;
  private seq = 0;
  /** Offsets sent so far. */
  sends = 0;

  constructor(private readonly sink: AcidSyncSink) {}

  /** Resend on the next update (tab return, context resume). */
  invalidate(): void {
    this.force = true;
  }

  /** Pause independent of the per-frame input, so the song holds even if nothing calls update() meanwhile. */
  setHeld(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    this.applyRun();
  }

  /** Once per rendered frame. `contextTime` is context.currentTime, `latency` outputLatency or baseLatency. */
  update(input: Readonly<SoundtrackSync>, contextTime: number, latency: number): void {
    this.wantRun = input.running;
    this.applyRun();
    const sim = input.renderSimTime;
    if (!this.run || !input.lock || !Number.isFinite(sim) || !Number.isFinite(contextTime)) {
      this.force = true;
      this.lastSim = -Infinity;
      return;
    }
    const raw = songOffset(sim, latency, contextTime);
    if (sim < this.lastSim - 0.001) this.force = true; // restart
    this.lastSim = sim;
    if (!this.force) {
      if (Math.abs(raw - this.filtered) > SYNC_JUMP_S) {
        if (++this.jumps < 2) return; // one odd frame is ignored
        this.force = true;
      } else this.jumps = 0;
    }
    if (this.force) {
      this.force = false;
      this.settled = false;
      this.jumps = 0;
      this.count = 0;
      this.head = 0;
      this.push(raw);
      this.filtered = raw;
      this.send(raw);
      return;
    }
    this.push(raw);
    this.filtered = this.median();
    if (this.count < SYNC_WINDOW) return;
    const threshold = this.settled ? SYNC_RESEND_S : SYNC_SETTLE_S;
    this.settled = true;
    if (Math.abs(this.filtered - this.sent) > threshold) this.send(this.filtered);
  }

  private applyRun(): void {
    const run = this.wantRun && !this.held;
    if (run === this.run) return;
    this.run = run;
    this.force = true; // whatever the worklet had is stale after a hold
    this.sink.setRun(run);
  }

  private push(value: number): void {
    this.ring[this.head] = value;
    this.head = (this.head + 1) % SYNC_WINDOW;
    if (this.count < SYNC_WINDOW) this.count++;
  }

  private median(): number {
    const sorted = this.sorted, n = this.count;
    for (let i = 0; i < n; i++) {
      const v = this.ring[i]!;
      let j = i - 1;
      while (j >= 0 && sorted[j]! > v) {
        sorted[j + 1] = sorted[j]!;
        j--;
      }
      sorted[j + 1] = v;
    }
    return n & 1 ? sorted[n >> 1]! : (sorted[(n >> 1) - 1]! + sorted[n >> 1]!) / 2;
  }

  private send(offset: number): void {
    this.sent = offset;
    this.seq = this.seq >= 1e6 ? 1 : this.seq + 1;
    this.sends++;
    const whole = Math.floor(offset);
    this.sink.setOffset(whole, offset - whole, this.seq);
  }
}

// ───────────────────────────── built-in song: node handle ─────────────────────────────

export interface AcidSoundtrack {
  readonly node: AudioNode;
  /** Layer request (sw-acid applies it on a beat). */
  setState(state: MusicState): void;
  setLevel(level: number): void;
  /** Once per rendered frame on this course. */
  sync(input: Readonly<SoundtrackSync>): void;
  invalidateSync(): void;
  setHeld(held: boolean): void;
  dispose(): void;
}

const ACID_SEED = 1;

/** The acid-worklet.js module must already be loaded (workletLoader.ts). */
export function createAcidSoundtrack(ctx: BaseAudioContext, destination: AudioNode): AcidSoundtrack {
  const node = new AudioWorkletNode(ctx, ACID_PROCESSOR, {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { seed: ACID_SEED },
  });
  const param = (name: string): AudioParam => {
    const p = node.parameters.get(name);
    if (!p) {
      node.disconnect();
      throw new Error(`sw-acid worklet is missing its '${name}' param (protocol drift)`);
    }
    return p;
  };
  const stateParam = param('state'), levelParam = param('level'), runParam = param('run');
  const secondsParam = param('offsetSec'), fractionParam = param('offsetFrac'), seqParam = param('seq');
  node.connect(destination);

  let state: MusicState = 'off';
  let level = 1;
  let disposed = false;
  const clock = new AcidClockSync({
    setRun(run) {
      runParam.setValueAtTime(run ? 1 : 0, ctx.currentTime);
    },
    setOffset(wholeSeconds, fraction, seq) {
      const now = ctx.currentTime;
      secondsParam.setValueAtTime(wholeSeconds, now);
      fractionParam.setValueAtTime(fraction, now);
      seqParam.setValueAtTime(seq, now);
    },
  });

  return {
    node,
    setState(next) {
      if (disposed || next === state) return;
      state = next;
      stateParam.setValueAtTime(MUSIC_STATE_CODE[next], ctx.currentTime);
    },
    setLevel(next) {
      const v = next >= 1 ? 1 : next > 0 ? next : 0; // also maps NaN to 0
      if (disposed || v === level) return;
      level = v;
      levelParam.setValueAtTime(v, ctx.currentTime);
    },
    sync(input) {
      if (disposed) return;
      const live = ctx as Partial<AudioContext>;
      clock.update(input, ctx.currentTime, live.outputLatency || live.baseLatency || 0);
    },
    invalidateSync() {
      clock.invalidate();
    },
    setHeld(held) {
      if (!disposed) clock.setHeld(held);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      node.onprocessorerror = null;
      // lets process() return false: a disconnected processor that keeps returning true is never collected
      node.port?.postMessage('dispose');
      node.disconnect();
    },
  };
}
