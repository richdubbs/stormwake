/**
 * Synesthesia Rapids audio: the sw-acid built-in song (offline in Node), its clock sync, the analyser-driven
 * reactivity and the player's own sources (fake Web Audio context). Nothing here is "listened to".
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ACID_PARAMS, ACID_PROCESSOR, ANALYSER_FFT_SIZE, AcidClockSync, AudioReactive, DISPLAY_DELAY_S, SYNC_WINDOW,
  bandEdgeHz, createAcidSoundtrack, createMusicAnalyser, songOffset, writeTripFrame, type AcidSyncSink,
  type AnalyserLike,
} from '../src/audio/AudioReactive';
import {
  CourseSoundtrack, ExternalSources, FILE_LOAD_TIMEOUT_MS, MIC_CONSTRAINTS, SOURCE_NOTICES, installAudioDrop,
  isAudioFile, type MediaElementLike, type SourceEnv,
} from '../src/audio/ExternalSources';
import { fftInPlace, signalStats } from '../src/audio/analysis';
import { Biquad } from '../src/audio/dsp';
import { EventRouter, type RouterSink } from '../src/audio/eventRouter';
import { MUSIC_STATE_CODE } from '../src/audio/protocol';
import {
  BEAT_S, BPM, KICK_STEPS, RAMP_STEP_BEATS, SONG_OFFSET_S, hasKickOnBeat, songBeatAt,
} from '../src/core/beatClock';
import { EventBus } from '../src/core/EventBus';
import { TRIP_BAND_COUNT, createTripFrame } from '../src/core/trip';
import { loadWorklet, type ProcessorCtor } from './audio-harness';

const SR = 48000;
const S = MUSIC_STATE_CODE;
const G = globalThis as unknown as Record<string, unknown>;
const STEM = { KICK: 0, SNARE: 1, HAT: 2, BASS: 3, ARP: 4, DRONE: 5, PAD: 6, CRASH: 7 };
const STEP_S = BEAT_S / 4;

interface AcidProc {
  process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean;
  pos: number; rate: number; locked: boolean; errorS: number; seeks: number; activeState: number; running: boolean;
  stemMask: number; nanResets: number; basses: Array<{ c1: number; on: boolean }>;
  port: { onmessage: ((e: { data: unknown }) => void) | null };
}
interface Tables {
  bpm: number; stepSeconds: number; kickSteps: string[]; rampStepBeats: number[]; snareRollBeats: number[];
  subBoomBeat: number; kickVelocities: number[]; snareVelocities: number[]; bassRoot: number; bassNotes: number[][];
  arpChords: number[][]; padChords: number[][];
}

let Ctor: ProcessorCtor;
beforeAll(async () => {
  const w = await loadWorklet('acid-worklet.js', SR);
  const c = w.processors.get(ACID_PROCESSOR);
  if (!c) throw new Error('sw-acid not registered');
  Ctor = c;
});

/** The processor with float32 params (like real AudioParams), driven in 128-frame quanta. */
class Rig {
  readonly proc: AcidProc;
  frame = 0;
  alive = true;
  private seq = 0;
  private readonly params: Record<string, Float32Array> = {};
  private readonly out = [new Float32Array(128), new Float32Array(128)];

  constructor(state: number = S.race, readonly base = 0, seed = 1) {
    G.sampleRate = SR;
    this.proc = new Ctor({ processorOptions: { seed } }) as unknown as AcidProc;
    for (const p of ACID_PARAMS) this.params[p.name] = Float32Array.of(p.def);
    this.set('state', state);
  }

  set(name: string, v: number): void { this.params[name]![0] = v; }

  /** context time of the next quantum */
  get now(): number { return this.base + this.frame / SR; }

  setOffset(offset: number): void {
    this.set('offsetSec', Math.floor(offset));
    this.set('offsetFrac', offset - Math.floor(offset));
    this.set('seq', ++this.seq);
  }

  quantum(): Float32Array[] {
    G.currentTime = this.now;
    this.alive = this.proc.process([[]], [this.out], this.params);
    this.frame += 128;
    return this.out;
  }

  run(seconds: number, onQuantum?: () => void): { L: Float32Array; R: Float32Array } {
    const n = Math.ceil((seconds * SR) / 128);
    const L = new Float32Array(n * 128), R = new Float32Array(n * 128);
    for (let q = 0; q < n; q++) {
      onQuantum?.();
      const out = this.quantum();
      L.set(out[0]!, q * 128);
      R.set(out[1]!, q * 128);
    }
    return { L, R };
  }
}

function solo(stem: number, state: number, seconds: number): Float32Array {
  const rig = new Rig(state);
  rig.proc.stemMask = 1 << stem;
  return rig.run(seconds).L;
}

/** Kick onsets (s from the start of x): the click survives a steep high-pass, the kick body does not. */
function onsets(x: Float32Array): number[] {
  const y = Float32Array.from(x);
  new Biquad().set('highpass', SR, 3000, 0.707).run(y);
  new Biquad().set('highpass', SR, 3000, 0.707).run(y);
  const found: number[] = [];
  let last = -SR;
  for (let i = 0; i < y.length; i++) {
    if (Math.abs(y[i]!) < 0.012) continue;
    if (i - last > 0.05 * SR) found.push(i / SR);
    last = i;
  }
  return found;
}

/** Song times of every authored kick in [0, seconds). */
function authoredKicks(seconds: number): number[] {
  const times: number[] = [];
  for (let step = 0; step * STEP_S < seconds - 0.01; step++) {
    if (KICK_STEPS[Math.floor((step % 64) / 16)]![step % 16] === 'x') times.push(step * STEP_S);
  }
  return times;
}

function expectSameTimes(actual: number[], expected: number[], toleranceS: number): void {
  expect(actual.length).toBe(expected.length);
  let worst = 0;
  for (let i = 0; i < expected.length; i++) worst = Math.max(worst, Math.abs(actual[i]! - expected[i]!));
  expect(worst).toBeLessThan(toleranceS);
}

const rmsDb = (x: Float32Array, from = 0, to = x.length): number => 20 * Math.log10(signalStats(x, from, to).rms + 1e-12);

// ───────────────────────────── the built-in song ─────────────────────────────

describe('sw-acid contract', () => {
  it('registers exactly the ACID_PARAMS descriptors, all k-rate', () => {
    const d = (Ctor as unknown as {
      parameterDescriptors: Array<{ name: string; defaultValue: number; minValue: number; maxValue: number; automationRate: string }>;
    }).parameterDescriptors;
    expect(d.map((p) => [p.name, p.defaultValue, p.minValue, p.maxValue, p.automationRate]))
      .toEqual(ACID_PARAMS.map((p) => [p.name, p.def, p.min, p.max, 'k-rate']));
  });

  it('carries the same pattern as core/beatClock', () => {
    const t = (Ctor as unknown as { tables: Tables }).tables;
    expect(t.bpm).toBe(BPM);
    expect(t.stepSeconds).toBeCloseTo(STEP_S, 12);
    expect(t.kickSteps).toEqual([...KICK_STEPS]);
    expect(t.rampStepBeats).toEqual([...RAMP_STEP_BEATS]);
    expect(t.subBoomBeat).toBe(RAMP_STEP_BEATS[3]);
    for (let beat = 0; beat < 16; beat++) expect(t.kickVelocities[beat * 4]! > 0, `beat ${beat}`).toBe(hasKickOnBeat(beat));
    const steps = RAMP_STEP_BEATS.map((b) => t.kickVelocities[b * 4]!);
    for (let i = 1; i < steps.length; i++) expect(steps[i]!).toBeGreaterThan(steps[i - 1]!);
    const others = t.kickVelocities.filter((_, i) => !(i % 4 === 0 && RAMP_STEP_BEATS.includes(i / 4)));
    expect(Math.min(...steps)).toBeGreaterThan(Math.max(...others) + 0.1);
    // the snare roll fills every 16th of beats 6-7
    for (let s = t.snareRollBeats[0]! * 4; s < (t.snareRollBeats[1]! + 1) * 4; s++) expect(t.snareVelocities[s]!).toBeGreaterThan(0);
    const phrygian = [0, 1, 3, 5, 7, 8, 10]; // semitones above E
    expect(t.bassNotes).toHaveLength(2);
    for (const note of t.bassNotes.flat()) if (note >= 0) expect(phrygian).toContain((t.bassRoot + note - 40) % 12);
    for (const midi of [...t.arpChords, ...t.padChords].flat()) expect(phrygian).toContain((midi - 40 + 120) % 12);
  });
});

describe('sw-acid pattern', () => {
  it('puts every authored kick within 2 ms of the beat clock', () => {
    const found = onsets(solo(STEM.KICK, S.race, 12.8));
    expectSameTimes(found, authoredKicks(12.8), 0.002);
    for (const t of found) {
      const beat = songBeatAt(t + SONG_OFFSET_S);
      if (Math.abs(beat - Math.round(beat)) > 0.05) continue; // the one off-beat 16th kick
      expect(Math.abs(beat - Math.round(beat)) * BEAT_S).toBeLessThan(0.002);
      expect(hasKickOnBeat(Math.round(beat) % 16)).toBe(true);
    }
  });

  it('accents the four ramp-step kicks, rising in weight to the sub boom', () => {
    const x = solo(STEM.KICK, S.race, 6.4);
    new Biquad().set('lowpass', SR, 200, 0.707).run(x);
    const weight = (beat: number): number => {
      const a = Math.round(beat * BEAT_S * SR), n = Math.round(0.2 * SR);
      let e = 0;
      for (let i = a; i < a + n; i++) e += x[i]! * x[i]!;
      return Math.sqrt(e / n);
    };
    const steps = RAMP_STEP_BEATS.map(weight);
    for (let i = 1; i < 4; i++) expect(steps[i]!, `ramp step ${i}`).toBeGreaterThan(steps[i - 1]! * 1.03);
    for (const beat of [4, 12, 13]) expect(steps[0]!).toBeGreaterThan(weight(beat) * 1.08);
    expect(steps[3]!).toBeGreaterThan(weight(12) * 1.4);
  });

  it('keeps the same tempo in the final layer and adds open hats', () => {
    expectSameTimes(onsets(solo(STEM.KICK, S.final, 12.8)), authoredKicks(12.8), 0.002);
    expect(rmsDb(solo(STEM.HAT, S.final, 6.4))).toBeGreaterThan(rmsDb(solo(STEM.HAT, S.intense, 6.4)) + 2);
  });

  it('layers: no arp while racing; results is pad and arp without drums', () => {
    expect(signalStats(solo(STEM.ARP, S.race, 3.2)).peak).toBe(0);
    expect(signalStats(solo(STEM.ARP, S.intense, 3.2)).peak).toBeGreaterThan(0.02);
    for (const stem of [STEM.KICK, STEM.SNARE, STEM.HAT, STEM.BASS]) expect(signalStats(solo(stem, S.results, 3.2)).peak).toBe(0);
    expect(signalStats(solo(STEM.PAD, S.results, 3.2)).peak).toBeGreaterThan(0.02);
    expect(signalStats(solo(STEM.ARP, S.results, 3.2)).peak).toBeGreaterThan(0.02);
  });
});

describe('sw-acid output', () => {
  it('is finite, at most 0.95, about -14 dBFS RMS, and silent when off', () => {
    for (const state of [S.race, S.intense, S.final, S.results]) {
      const { L, R } = new Rig(state).run(12.8);
      for (const x of [L, R]) {
        const stats = signalStats(x);
        expect(stats.nonFinite).toBe(0);
        expect(stats.peak).toBeLessThanOrEqual(0.95);
        expect(Math.abs(stats.dc)).toBeLessThan(0.01);
      }
      expect(Math.abs(rmsDb(L) - (state === S.results ? -15.5 : -14)), `state ${state}: ${rmsDb(L).toFixed(1)} dB`).toBeLessThan(2.5);
    }
    expect(signalStats(new Rig(S.off).run(1).L).peak).toBe(0);
  });

  it('is deterministic and recovers from a non-finite filter state', () => {
    expect(new Rig(S.final, 0, 7).run(3.2).L).toEqual(new Rig(S.final, 0, 7).run(3.2).L);
    const rig = new Rig(S.race);
    rig.run(2);
    const bass = rig.proc.basses.find((b) => b.on) ?? rig.proc.basses[0]!;
    bass.on = true;
    bass.c1 = Number.NaN;
    const after = rig.run(2).L;
    expect(rig.proc.nanResets).toBeGreaterThanOrEqual(1);
    expect(signalStats(after).nonFinite).toBe(0);
    expect(rmsDb(after, SR)).toBeGreaterThan(-24);
  });

  it('allocates nothing in process() (no heap growth over 40 s of audio)', () => {
    const p = (globalThis as unknown as {
      process?: { memoryUsage(): { heapUsed: number }; getBuiltinModule?: (n: string) => unknown };
    }).process;
    const v8 = p?.getBuiltinModule?.('node:v8') as { setFlagsFromString(f: string): void } | undefined;
    const vm = p?.getBuiltinModule?.('node:vm') as { runInNewContext(c: string): unknown } | undefined;
    if (!p || !v8 || !vm) return; // no way to force a collection: nothing reliable to assert
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    const rig = new Rig(S.final);
    const states = [S.final, S.results, S.race, S.intense];
    const spin = (seconds: number): void => {
      const n = Math.ceil((seconds * SR) / 128);
      for (let q = 0; q < n; q++) {
        rig.set('state', states[Math.floor(q / 1500) % states.length]!);
        rig.quantum();
      }
    };
    spin(24); // warm-up
    gc(); gc();
    const before = p.memoryUsage().heapUsed;
    spin(40);
    gc(); gc();
    expect(p.memoryUsage().heapUsed - before).toBeLessThan(500_000);
  }, 60_000);
});

describe('sw-acid sync', () => {
  /** locked exactly: song position = context time - base */
  const locked = (base = 0, state: number = S.race): Rig => {
    const rig = new Rig(state, base);
    rig.setOffset(-base);
    rig.run(1);
    return rig;
  };
  const error = (rig: Rig, offset: number): number => rig.now + offset - rig.proc.pos;

  it.each([0, 20000.001])('slews at most 1%% and converges from 40 ms to under 10 ms without a seek (context %s s)', (base) => {
    const rig = locked(base);
    expect(Math.abs(error(rig, -base))).toBeLessThan(1e-4);
    rig.setOffset(0.04 - base);
    let fastest = 0;
    rig.run(4, () => { fastest = Math.max(fastest, Math.abs(rig.proc.rate - 1)); });
    expect(fastest).toBeLessThanOrEqual(0.01 + 1e-12);
    expect(fastest).toBeGreaterThan(0.009);
    expect(Math.abs(error(rig, 0.04 - base))).toBeLessThan(0.01);
    expect(rig.proc.seeks).toBe(0);
  });

  it.each([0, 20000.001])('re-seeks on the next 16th above 60 ms, and the new grid is exact (context %s s)', (base) => {
    const rig = locked(base);
    rig.proc.stemMask = 1 << STEM.KICK;
    rig.run(0.5);
    rig.setOffset(0.25 - base);
    rig.run(0.15);
    expect(rig.proc.seeks).toBe(1);
    expect(Math.abs(error(rig, 0.25 - base))).toBeLessThan(1e-3);
    const start = rig.now - base;
    const found = onsets(rig.run(6.4).L).map((t) => t + start + 0.25); // as song positions
    expect(found.length).toBeGreaterThan(10);
    for (const song of found) {
      const k = Math.round(song / STEP_S);
      expect(Math.abs(song - k * STEP_S)).toBeLessThan(0.002);
      expect(KICK_STEPS[Math.floor((k % 64) / 16)]![k % 16]).toBe('x');
    }
  });

  it('stays exact at a context time of 20000 s with float32 params', () => {
    const base = 20000.001;
    const offset = -base;
    expect(Math.abs(Math.fround(Math.floor(offset)) + Math.fround(offset - Math.floor(offset)) - offset)).toBeLessThan(1e-6);
    expect(Math.abs(Math.fround(offset) - offset)).toBeGreaterThan(5e-4); // one float32 param would not do
    const rig = new Rig(S.race, base);
    rig.proc.stemMask = 1 << STEM.KICK;
    rig.setOffset(offset);
    expectSameTimes(onsets(rig.run(6.4).L), authoredKicks(6.4), 0.002);
    expect(rig.proc.seeks).toBe(0);
  });

  it('first lock snaps, and the pre-roll before song beat 0 is silent', () => {
    const rig = new Rig(S.race, 500);
    rig.proc.stemMask = 1 << STEM.KICK;
    rig.setOffset(-500 - 0.75); // 0.75 s before song beat 0
    const x = rig.run(2.4).L;
    expect(rig.proc.seeks).toBe(0);
    expect(signalStats(x, 0, Math.floor(0.74 * SR)).peak).toBe(0);
    expectSameTimes(onsets(x), authoredKicks(1.65).map((t) => t + 0.75), 0.002);
  });

  it('run = 0 fades out and holds the position; only a new offset locks again', () => {
    const rig = locked();
    rig.set('run', 0);
    const fade = rig.run(1).L;
    expect(signalStats(fade, Math.floor(0.05 * SR)).peak).toBe(0);
    const held = rig.proc.pos;
    rig.run(3);
    expect(rig.proc.pos).toBe(held);
    rig.set('run', 1);
    const resumed = rig.run(0.5).L;
    expect(rig.proc.locked).toBe(false); // the offset from before the hold is stale
    expect(rig.proc.seeks).toBe(0);
    expect(signalStats(resumed).peak).toBeGreaterThan(0.1);
    rig.setOffset(rig.proc.pos - rig.now + 0.002);
    rig.run(1.5);
    expect(rig.proc.locked).toBe(true);
    expect(rig.proc.seeks).toBe(0);
    expect(Math.abs(rig.proc.errorS)).toBeLessThan(0.001);
  });

  it('results runs free of offsets; off fades out and stops; dispose ends the processor', () => {
    const rig = locked();
    rig.set('state', S.results);
    rig.run(0.5);
    expect(rig.proc.activeState).toBe(S.results);
    const pos = rig.proc.pos;
    rig.setOffset(900);
    rig.run(1);
    expect(rig.proc.locked).toBe(false);
    expect(rig.proc.seeks).toBe(0);
    expect(rig.proc.pos - pos).toBeCloseTo(1, 2);
    rig.set('state', S.off);
    const tail = rig.run(1).L;
    expect(signalStats(tail, Math.floor(0.3 * SR)).peak).toBe(0);
    expect(rig.proc.running).toBe(false);
    expect(rig.alive).toBe(true);
    rig.proc.port.onmessage!({ data: 'dispose' });
    rig.quantum();
    expect(rig.alive).toBe(false);
  });
});

// ───────────────────────────── main-thread clock ─────────────────────────────

describe('AcidClockSync', () => {
  const recorder = () => {
    const log: string[] = [];
    const offsets: number[] = [];
    const sink: AcidSyncSink = {
      setRun: (run) => { log.push(`run ${run}`); },
      setOffset: (whole, fraction, seq) => {
        expect(Number.isInteger(whole)).toBe(true);
        expect(fraction).toBeGreaterThanOrEqual(0);
        expect(fraction).toBeLessThan(1);
        log.push(`offset ${seq}`);
        offsets.push(whole + fraction);
      },
    };
    return { log, offsets, sync: new AcidClockSync(sink) };
  };
  const racing = (renderSimTime: number) => ({ renderSimTime, running: true, lock: true });

  it('sends run before the offset and rides out a stepping context clock', () => {
    const r = recorder();
    for (let i = 0; i < 600; i++) {
      const wall = i / 60;
      const stepped = 20000 + Math.floor(wall / 0.01) * 0.01; // currentTime advancing in 10 ms steps
      r.sync.update(racing(1 + wall), stepped, 0.02);
    }
    expect(r.log.slice(0, 2)).toEqual(['run true', 'offset 1']);
    expect(r.sync.sends).toBeLessThanOrEqual(3);
    const truth = songOffset(1, 0.02, 20000);
    expect(Math.abs(r.offsets.at(-1)! - truth)).toBeLessThan(0.012);
    expect(songOffset(5, 0.04, 100)).toBeCloseTo(5 - SONG_OFFSET_S + 0.04 - DISPLAY_DELAY_S - 100, 12);
  });

  it('resends after drift, pause, restart, a hitch, invalidate; never after the finish', () => {
    const r = recorder();
    let wall = 0, sim = 0, latency = 0.02;
    const frames = (n: number, running = true, lock = true): void => {
      for (let i = 0; i < n; i++) {
        wall += 1 / 60;
        if (running) sim += 1 / 60;
        r.sync.update({ renderSimTime: sim, running, lock }, 50 + wall, latency);
      }
    };
    const sentBy = (action: () => void): number => {
      const before = r.sync.sends;
      action();
      return r.sync.sends - before;
    };
    const inSync = (): number => Math.abs(r.offsets.at(-1)! - songOffset(sim, latency, 50 + wall));
    frames(60);
    expect(sentBy(() => frames(120))).toBe(0);
    latency = 0.026; // 6 ms: under the threshold
    expect(sentBy(() => frames(40))).toBe(0);
    latency = 0.032;
    expect(sentBy(() => frames(40))).toBe(1);
    expect(inSync()).toBeLessThan(0.008); // what is left is under the resend threshold

    expect(sentBy(() => frames(90, false))).toBe(0);
    expect(r.log.at(-1)).toBe('run false');
    expect(sentBy(() => frames(1))).toBe(1);
    expect(inSync()).toBeLessThan(1e-9);

    frames(30);
    expect(sentBy(() => { sim = 0; frames(1); })).toBe(1); // restart
    expect(inSync()).toBeLessThan(1e-9);

    frames(30);
    expect(sentBy(() => { wall += 0.1; frames(1); })).toBe(0); // the sim lost 100 ms: one odd frame is ignored
    expect(sentBy(() => frames(1))).toBe(1); // the hitch is real
    expect(inSync()).toBeLessThan(1e-9);

    frames(SYNC_WINDOW * 2);
    expect(sentBy(() => { r.sync.invalidate(); frames(1); })).toBe(1);
    expect(sentBy(() => frames(300, true, false))).toBe(0);

    r.sync.setHeld(true);
    expect(r.log.at(-1)).toBe('run false');
    expect(sentBy(() => frames(20))).toBe(0);
    r.sync.setHeld(false);
    expect(r.log.at(-1)).toBe('run true');
    expect(sentBy(() => frames(1))).toBe(1);
  });

  it('closes the loop with the worklet: heard kicks match the beats seen on screen', () => {
    const base = 20000, latency = 0.05, sim0 = 2.0;
    const rig = new Rig(S.race, base);
    rig.proc.stemMask = 1 << STEM.KICK;
    const sync = new AcidClockSync({
      setRun: (run) => rig.set('run', run ? 1 : 0),
      setOffset: (whole, fraction, seq) => { rig.set('offsetSec', whole); rig.set('offsetFrac', fraction); rig.set('seq', seq); },
    });
    let nextFrame = 0;
    const x = rig.run(8, () => {
      const wall = rig.now - base;
      if (wall + 1e-9 < nextFrame) return;
      nextFrame += 1 / 60;
      sync.update(racing(sim0 + wall), rig.now, latency);
    }).L;
    // a kick generated at context time t is heard at t + latency, when the screen shows the sim of DISPLAY_DELAY ago
    const seen = onsets(x).map((t) => sim0 + t + latency - DISPLAY_DELAY_S);
    expect(seen.length).toBeGreaterThan(12);
    for (const sim of seen) {
      const step = (sim - SONG_OFFSET_S) / STEP_S;
      expect(Math.abs(step - Math.round(step)) * STEP_S).toBeLessThan(0.002);
    }
    expect(rig.proc.seeks).toBe(0);
  });

  it('the node handle writes float-safe params and releases the processor on dispose', () => {
    const fake = new FakeContext();
    G.AudioWorkletNode = fake.workletClass();
    const acid = createAcidSoundtrack(fake.asContext(), fake.createGain() as unknown as AudioNode);
    const node = fake.worklet!;
    expect(node.name).toBe(ACID_PROCESSOR);
    acid.setState('final');
    fake.currentTime = 20000;
    acid.sync(racing(10));
    expect(node.value('state')).toBe(S.final);
    expect(node.value('run')).toBe(1);
    expect(node.value('seq')).toBe(1);
    expect(node.value('offsetSec') + node.value('offsetFrac')).toBeCloseTo(songOffset(10, 0.03, 20000), 6);
    expect(node.writes.indexOf('run')).toBeLessThan(node.writes.indexOf('seq'));
    expect(node.writes.at(-1)).toBe('seq');
    acid.dispose();
    expect(node.messages).toEqual(['dispose']);
    expect(node.outputs.size).toBe(0);
    delete G.AudioWorkletNode;
  });
});

// ───────────────────────────── reactivity ─────────────────────────────

/** An AnalyserNode stand-in: the test fills `db` directly. */
class SpectrumAnalyser implements AnalyserLike {
  readonly frequencyBinCount = ANALYSER_FFT_SIZE / 2;
  readonly db = new Float32Array(ANALYSER_FFT_SIZE / 2).fill(-Infinity);
  getFloatFrequencyData(a: Float32Array): void { a.set(this.db); }
  fill(lo: number, hi: number, level: number): this {
    const bin = SR / ANALYSER_FFT_SIZE;
    for (let k = Math.ceil(lo / bin); k <= Math.floor(hi / bin); k++) this.db[k] = level;
    return this;
  }
  clear(): this { this.db.fill(-Infinity); return this; }
}

describe('AudioReactive', () => {
  const DT = 1 / 60;
  const hold = (r: AudioReactive, seconds: number, running = true, song = 0) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) r.update(DT, song, running);
    return r.out;
  };

  it('separates bass, mids and highs and normalises each to its running peak', () => {
    const a = new SpectrumAnalyser().fill(50, 120, -30);
    const r = new AudioReactive();
    r.setAnalyser(a, SR);
    let o = hold(r, 0.5);
    expect(o.synthetic).toBe(false);
    expect(o.bass).toBeGreaterThan(0.95);
    expect(o.mids).toBe(0);
    expect(o.highs).toBe(0);
    a.fill(50, 120, -42); // 12 dB quieter: half of the 24 dB range, then the peak sinks 6 dB/s toward it
    o = hold(r, 0.25);
    expect(o.bass).toBeGreaterThan(0.45);
    expect(o.bass).toBeLessThan(0.75);
    expect(hold(r, 3).bass).toBeGreaterThan(0.95);
    a.clear().fill(5000, 9000, -50);
    o = hold(r, 0.5);
    expect(o.highs).toBeGreaterThan(0.95);
    expect(o.bass).toBeLessThan(0.1);
  });

  it('maps a tone into the right one of 32 log bands', () => {
    expect(bandEdgeHz(0)).toBeCloseTo(40, 9);
    expect(bandEdgeHz(TRIP_BAND_COUNT)).toBeCloseTo(16000, 6);
    for (const hz of [1000, 5000]) {
      const r = new AudioReactive();
      r.setAnalyser(new SpectrumAnalyser().fill(hz - 15, hz + 15, -25), SR);
      const bands = hold(r, 0.5).bands;
      const best = bands.indexOf(Math.max(...bands));
      expect(hz).toBeGreaterThan(bandEdgeHz(best) * 0.93);
      expect(hz).toBeLessThan(bandEdgeHz(best + 1) * 1.07);
    }
  });

  it('detects onsets once per bass hit and respects the refractory time', () => {
    const count = (period: number): number => {
      const a = new SpectrumAnalyser();
      const r = new AudioReactive();
      r.setAnalyser(a, SR);
      for (let i = 0; i < 480; i++) {
        const hit = (i * DT) % period < 0.05;
        a.clear().fill(2000, 3000, -60).fill(40, 170, hit ? -25 : -65);
        r.update(DT, 0, true);
      }
      return r.out.beats;
    };
    const slow = count(0.4);
    expect(slow).toBeGreaterThanOrEqual(17);
    expect(slow).toBeLessThanOrEqual(20);
    expect(count(0.1)).toBeLessThanOrEqual(8 / 0.25 + 1);
  });

  it('falls back to the beat clock when silent, suspended or without an analyser', () => {
    const silent = new AudioReactive();
    const a = new SpectrumAnalyser().fill(40, 12000, -35);
    silent.setAnalyser(a, SR);
    expect(hold(silent, 0.3).synthetic).toBe(false);
    a.clear();
    expect(hold(silent, 0.4).synthetic).toBe(false); // a short gap in a song is not silence
    expect(hold(silent, 0.4).synthetic).toBe(true);
    a.fill(40, 12000, -35);
    expect(hold(silent, 0.05).synthetic).toBe(false);
    expect(hold(silent, 0.05, false).synthetic).toBe(true);

    const r = new AudioReactive();
    let low = 1, high = 0;
    for (let t = 0.7; t < SONG_OFFSET_S + 16 * BEAT_S - 0.01; t += DT) {
      const o = r.update(DT, t, true);
      low = Math.min(low, o.bass);
      high = Math.max(high, o.bass);
      expect(o.synthetic).toBe(true);
    }
    let kicks = 0;
    for (let beat = 0; beat < 16; beat++) if (hasKickOnBeat(beat)) kicks++;
    expect(r.out.beats).toBe(kicks);
    expect(high - low).toBeGreaterThan(0.5);
  });

  it('stays finite in 0..1 on junk input, neutralises on reset and fills a TripFrame', () => {
    const a = new SpectrumAnalyser();
    const r = new AudioReactive();
    r.setAnalyser(a, 44100);
    for (let i = 0; i < 200; i++) {
      for (let k = 0; k < a.db.length; k++) a.db[k] = [NaN, -Infinity, Infinity, -20, -200, 500][(i + k * 7) % 6]!;
      const o = r.update(i % 5 === 0 ? NaN : DT, i % 11 === 0 ? NaN : i * DT, i % 13 !== 0);
      for (const v of [o.bass, o.mids, o.highs, o.beatImpulse, ...o.bands]) {
        expect(v >= 0 && v <= 1).toBe(true);
      }
    }
    const frame = createTripFrame();
    writeTripFrame(r.out, frame);
    expect(frame.bass).toBe(r.out.bass);
    expect(frame.bands).toEqual(r.out.bands);
    r.reset();
    expect(Math.max(r.out.bass, r.out.mids, r.out.highs, ...r.out.bands)).toBe(0);
  });

  it('end to end: finds the beat of the rendered song through an emulated AnalyserNode', () => {
    const x = new Rig(S.race).run(12.8).L;
    const N = ANALYSER_FFT_SIZE;
    let end = 0;
    const analyser: AnalyserLike = {
      frequencyBinCount: N / 2,
      getFloatFrequencyData(out: Float32Array) {
        const re = new Float64Array(N), im = new Float64Array(N);
        for (let i = 0; i < N; i++) {
          const at = end - N + i, w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / N) + 0.08 * Math.cos((4 * Math.PI * i) / N);
          re[i] = at >= 0 ? x[at]! * w : 0;
        }
        fftInPlace(re, im);
        for (let k = 0; k < N / 2; k++) out[k] = 20 * Math.log10(Math.hypot(re[k]!, im[k]!) / N);
      },
    };
    const r = new AudioReactive();
    r.setAnalyser(analyser, SR);
    const detected: number[] = [];
    let seen = 0, live = 0, frames = 0;
    for (let t = 1 / 60; t < 12.79; t += 1 / 60) {
      end = Math.floor(t * SR);
      const o = r.update(1 / 60, t + SONG_OFFSET_S, true);
      if (o.beats !== seen) { detected.push(t); seen = o.beats; }
      frames++;
      if (!o.synthetic) live++;
    }
    expect(live / frames).toBeGreaterThan(0.98);
    const kicks = authoredKicks(12.8);
    const near = detected.filter((t) => kicks.some((k) => t - k > -0.01 && t - k < 0.08));
    expect(near.length).toBeGreaterThanOrEqual(18); // of 30 kicks, with the 303 and the roll in the same band
    expect(near.length / detected.length).toBeGreaterThan(0.7);
  });
});

// ───────────────────────────── the player's own audio ─────────────────────────────

class FakeParam {
  value = 1;
  setValueAtTime(v: number): void { this.value = v; }
  setTargetAtTime(v: number): void { this.value = v; }
}
class FakeNode {
  readonly outputs = new Set<FakeNode>();
  readonly gain = new FakeParam();
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  frequencyBinCount = 1024;
  constructor(readonly kind: string) {}
  connect(n: unknown): unknown { this.outputs.add(n as FakeNode); return n; }
  disconnect(): void { this.outputs.clear(); }
  getFloatFrequencyData(a: Float32Array): void { a.fill(-Infinity); }
}
class FakeWorklet extends FakeNode {
  readonly writes: string[] = [];
  readonly messages: unknown[] = [];
  private readonly values = new Map<string, number>();
  readonly parameters = {
    get: (name: string) => ({ setValueAtTime: (v: number) => { this.writes.push(name); this.values.set(name, Math.fround(v)); } }),
  };
  readonly port = { postMessage: (m: unknown) => { this.messages.push(m); } };
  onprocessorerror: unknown = null;
  constructor(readonly name: string) { super('worklet'); }
  value(name: string): number { return this.values.get(name) ?? Number.NaN; }
}
class FakeContext {
  currentTime = 0;
  sampleRate = SR;
  state = 'running';
  outputLatency = 0.03;
  readonly destination = new FakeNode('destination');
  readonly nodes: FakeNode[] = [];
  worklet: FakeWorklet | null = null;
  private make(kind: string): FakeNode { const n = new FakeNode(kind); this.nodes.push(n); return n; }
  createGain(): FakeNode { return this.make('gain'); }
  createAnalyser(): FakeNode { return this.make('analyser'); }
  createMediaElementSource(_element: unknown): FakeNode { return this.make('elementSource'); }
  createMediaStreamSource(_stream: unknown): FakeNode { return this.make('streamSource'); }
  byKind(kind: string): FakeNode[] { return this.nodes.filter((n) => n.kind === kind); }
  asContext(): BaseAudioContext { return this as unknown as BaseAudioContext; }
  workletClass(): unknown {
    const keep = (w: FakeWorklet): void => { this.worklet = w; this.nodes.push(w); };
    return class extends FakeWorklet { constructor(_ctx: unknown, name: string) { super(name); keep(this); } };
  }
}

/** every node reachable downstream of `from` */
function reach(from: FakeNode, seen = new Set<FakeNode>()): Set<FakeNode> {
  for (const n of from.outputs) if (!seen.has(n)) { seen.add(n); reach(n, seen); }
  return seen;
}

class FakeTarget {
  private readonly listeners = new Map<string, Set<(e?: unknown) => void>>();
  addEventListener(type: string, l: (e?: unknown) => void): void {
    (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(l);
  }
  removeEventListener(type: string, l: (e?: unknown) => void): void { this.listeners.get(type)?.delete(l); }
  emit(type: string, e?: unknown): void { for (const l of [...(this.listeners.get(type) ?? [])]) l(e); }
  count(type: string): number { return this.listeners.get(type)?.size ?? 0; }
}
class FakeElement extends FakeTarget implements MediaElementLike {
  src = '';
  loop = false;
  preload = '';
  playing = false;
  playError: Error | null = null;
  constructor(private readonly behaviour: 'ok' | 'bad' | 'hang') { super(); }
  load(): void {
    if (this.src && this.behaviour !== 'hang') queueMicrotask(() => this.emit(this.behaviour === 'ok' ? 'canplay' : 'error'));
  }
  play(): Promise<void> {
    if (this.playError) return Promise.reject(this.playError);
    this.playing = true;
    return Promise.resolve();
  }
  pause(): void { this.playing = false; }
  removeAttribute(): void { this.src = ''; }
}
class FakeTrack extends FakeTarget {
  stopped = false;
  stop(): void { this.stopped = true; }
}
class FakeStream {
  readonly track = new FakeTrack();
  getTracks(): FakeTrack[] { return [this.track]; }
}

const named = (name: string, type = ''): Blob => Object.assign(new Blob(['x'], { type }), { name });

function fakeEnv(over: Partial<SourceEnv> = {}) {
  const created: string[] = [], revoked: string[] = [], elements: FakeElement[] = [], streams: FakeStream[] = [];
  const requests: MediaStreamConstraints[] = [];
  const page = new FakeTarget();
  const control = {
    element: 'ok' as 'ok' | 'bad' | 'hang',
    mic: 'grant' as 'grant' | 'deny' | 'broken' | 'wait',
    grant: null as (() => void) | null,
  };
  const env: SourceEnv = {
    createAudioElement: () => { const e = new FakeElement(control.element); elements.push(e); return e; },
    createObjectURL: () => { const url = `blob:fake/${created.length}`; created.push(url); return url; },
    revokeObjectURL: (url) => { revoked.push(url); },
    getUserMedia: (constraints) => {
      requests.push(constraints);
      if (control.mic === 'deny') return Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
      if (control.mic === 'broken') return Promise.reject(Object.assign(new Error('no'), { name: 'NotReadableError' }));
      const stream = new FakeStream();
      streams.push(stream);
      const value = stream as unknown as MediaStream;
      if (control.mic === 'wait') return new Promise((resolve) => { control.grant = () => resolve(value); });
      return Promise.resolve(value);
    },
    secureContext: true,
    page,
    ...over,
  };
  return { env, created, revoked, elements, streams, requests, page, control };
}

function sources(over: Partial<SourceEnv> = {}) {
  const ctx = new FakeContext();
  const audible = new FakeNode('audible'), analysis = new FakeNode('analysis');
  const routed = { builtin: true, analyser: null as AnalyserNode | null };
  const f = fakeEnv(over);
  const ext = new ExternalSources(ctx.asContext(), {
    audible: audible as unknown as AudioNode,
    analysis: analysis as unknown as AudioNode,
    setBuiltinAudible: (on) => { routed.builtin = on; },
    setAnalyser: (a) => { routed.analyser = a; },
  }, f.env);
  return { ctx, audible, analysis, routed, ext, ...f };
}

describe('ExternalSources: local file', () => {
  it('loops the file into the music and analysis paths and silences the built-in song', async () => {
    const s = sources();
    expect(await s.ext.loadFile(named('Mine.MP3'))).toBe(true);
    const el = s.elements[0]!;
    expect([el.loop, el.playing, el.src]).toEqual([true, true, s.created[0]]);
    const gain = [...s.ctx.byKind('elementSource')[0]!.outputs][0]!;
    expect(gain.outputs).toEqual(new Set([s.audible, s.analysis]));
    expect(s.routed).toEqual({ builtin: false, analyser: null });
    expect(s.ext.status).toMatchObject({ kind: 'file', label: 'YOUR FILE', onAir: false, notice: SOURCE_NOTICES.fileActive });
    s.ext.setPaused(true);
    expect(el.playing).toBe(false);
    s.ext.setHidden(true);
    s.ext.setPaused(false);
    expect(el.playing).toBe(false);
    s.ext.setHidden(false);
    expect(el.playing).toBe(true);
    s.ext.useBuiltin();
    expect(s.routed.builtin).toBe(true);
    expect(el.playing).toBe(false);
    expect(s.revoked).toEqual(s.created);
  });

  it('revokes every object URL exactly once on every path', async () => {
    const s = sources();
    const allRevokedBut = (live: number): void => {
      expect(new Set(s.revoked).size).toBe(s.revoked.length);
      expect(s.created.length - s.revoked.length).toBe(live);
    };
    await s.ext.loadFile(named('a.wav'));
    await s.ext.loadFile(named('b.wav')); // replace
    allRevokedBut(1);
    s.control.element = 'bad'; // decode error: the current file stays
    expect(await s.ext.loadFile(named('c.mp3'))).toBe(false);
    expect(s.ext.status).toMatchObject({ kind: 'file', notice: SOURCE_NOTICES.decode, pending: false });
    expect(s.elements[1]!.playing).toBe(true);
    allRevokedBut(1);
    await s.ext.useMicrophone();
    allRevokedBut(0);
    s.control.element = 'hang';
    const slow = s.ext.loadFile(named('slow.mp3'));
    expect(s.ext.status.pending).toBe(true);
    s.ext.useBuiltin(); // superseded while loading
    allRevokedBut(0);
    expect(await slow).toBe(false);
    s.control.element = 'ok';
    await s.ext.loadFile(named('d.mp3'));
    s.elements.at(-1)!.emit('error'); // breaks later, while playing
    expect(s.ext.status).toMatchObject({ kind: 'builtin', notice: SOURCE_NOTICES.playback });
    allRevokedBut(0);
    await s.ext.loadFile(named('e.mp3'));
    s.page.emit('pagehide');
    allRevokedBut(0);
    await s.ext.loadFile(named('f.mp3'));
    s.ext.dispose();
    allRevokedBut(0);
    expect(s.page.count('pagehide')).toBe(0);
    expect(await s.ext.loadFile(named('g.mp3'))).toBe(false);
    allRevokedBut(0);
  });

  it('gives up on a file that never loads, and on one that may not play', async () => {
    vi.useFakeTimers();
    try {
      const s = sources();
      s.control.element = 'hang';
      const pending = s.ext.loadFile(named('a.mp3'));
      await vi.advanceTimersByTimeAsync(FILE_LOAD_TIMEOUT_MS + 1);
      expect(await pending).toBe(false);
      expect(s.revoked).toEqual(s.created);
    } finally {
      vi.useRealTimers();
    }
    const s = sources({});
    const make = s.env.createAudioElement;
    s.env.createAudioElement = () => {
      const e = make() as FakeElement;
      e.playError = Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
      return e;
    };
    await s.ext.loadFile(named('a.mp3'));
    await Promise.resolve();
    await Promise.resolve();
    expect(s.ext.status).toMatchObject({ kind: 'builtin', notice: SOURCE_NOTICES.playback });
    expect(s.revoked).toEqual(s.created);
  });

  it('accepts only mp3 and wav, and says so', async () => {
    expect(isAudioFile(named('a.wav'))).toBe(true);
    expect(isAudioFile(named('', 'audio/mpeg'))).toBe(true);
    const s = sources();
    expect(await s.ext.loadFile(named('a.ogg', 'audio/ogg'))).toBe(false);
    expect(s.ext.status).toMatchObject({ kind: 'builtin', notice: SOURCE_NOTICES.badType });
    expect(s.created).toEqual([]);
  });

  it('prevents the browser default on dragover and drop', () => {
    const target = new FakeTarget();
    const got: string[] = [];
    const remove = installAudioDrop(target as unknown as Parameters<typeof installAudioDrop>[0], (f) => got.push(f.name));
    let prevented = 0;
    const preventDefault = (): void => { prevented++; };
    target.emit('dragover', { preventDefault });
    target.emit('drop', { preventDefault, dataTransfer: { files: [named('x.txt'), named('y.mp3')] } });
    expect(prevented).toBe(2);
    expect(got).toEqual(['y.mp3']);
    remove();
    expect(target.count('drop') + target.count('dragover')).toBe(0);
  });
});

describe('ExternalSources: microphone', () => {
  it('asks only on request, unprocessed and without video, and reaches only its own analyser', async () => {
    const s = sources();
    expect(s.requests).toEqual([]);
    expect(await s.ext.useMicrophone()).toBe(true);
    expect(s.requests).toEqual([MIC_CONSTRAINTS]);
    expect(MIC_CONSTRAINTS).toEqual({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false,
    });
    const source = s.ctx.byKind('streamSource')[0]!;
    const analyser = s.ctx.byKind('analyser')[0]!;
    expect([...reach(source)]).toEqual([analyser]);
    expect(s.routed).toEqual({ builtin: true, analyser: analyser as unknown as AnalyserNode });
    expect(s.ext.status).toMatchObject({ kind: 'mic', label: 'MIC', onAir: true });
    await s.ext.useMicrophone(); // already live: no second prompt
    expect(s.requests).toHaveLength(1);
  });

  it('stops every track on every way out', async () => {
    const exits: Array<(s: ReturnType<typeof sources>) => unknown> = [
      (s) => s.ext.useBuiltin(),
      (s) => s.ext.loadFile(named('a.mp3')),
      (s) => s.ext.dispose(),
      (s) => s.page.emit('pagehide'),
      (s) => s.streams[0]!.track.emit('ended'),
    ];
    for (const exit of exits) {
      const s = sources();
      await s.ext.useMicrophone();
      await exit(s);
      expect(s.streams[0]!.track.stopped).toBe(true);
      expect(s.ext.status.onAir).toBe(false);
      expect(s.ctx.byKind('streamSource')[0]!.outputs.size).toBe(0);
    }
  });

  it('stops a stream granted after the player moved on', async () => {
    for (const moveOn of ['useBuiltin', 'dispose'] as const) {
      const s = sources();
      s.control.mic = 'wait';
      const pending = s.ext.useMicrophone();
      s.ext[moveOn]();
      s.control.grant!();
      expect(await pending).toBe(false);
      expect(s.streams[0]!.track.stopped).toBe(true);
      expect(s.ctx.byKind('streamSource')).toHaveLength(0);
    }
  });

  it('keeps the current source on denial or failure, and is disabled with a reason when it cannot work', async () => {
    const s = sources();
    await s.ext.loadFile(named('a.mp3'));
    for (const [mode, notice] of [['deny', SOURCE_NOTICES.micDenied], ['broken', SOURCE_NOTICES.micFailed]] as const) {
      s.control.mic = mode;
      expect(await s.ext.useMicrophone()).toBe(false);
      expect(s.ext.status).toMatchObject({ kind: 'file', notice, onAir: false, pending: false });
      expect(s.elements[0]!.playing).toBe(true);
    }
    expect(s.requests).toHaveLength(2); // one per press: never re-requested on its own
    const insecure = sources({ secureContext: false });
    expect(insecure.ext.status.micBlocked).toBe(SOURCE_NOTICES.insecure);
    expect(await insecure.ext.useMicrophone()).toBe(false);
    expect(insecure.requests).toEqual([]);
    expect(sources({ getUserMedia: null }).ext.status.micBlocked).toBe(SOURCE_NOTICES.micUnsupported);
  });
});

describe('privacy', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('makes no network, storage, recording or log call on any path', async () => {
    const used: string[] = [];
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB', 'MediaRecorder']) {
      vi.stubGlobal(name, new Proxy(function () {}, {
        get: () => { used.push(name); return () => undefined; },
        apply: () => { used.push(name); return undefined; },
        construct: () => { used.push(name); return {}; },
      }));
    }
    const logs = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m));
    const s = sources();
    await s.ext.loadFile(named('private.mp3'));
    await s.ext.useMicrophone();
    s.ext.useBuiltin();
    s.control.mic = 'deny';
    await s.ext.useMicrophone();
    s.ext.dispose();
    expect(used).toEqual([]);
    for (const log of logs) { expect(log).not.toHaveBeenCalled(); log.mockRestore(); }
  });

  it('has no such call in its source', () => {
    const files = import.meta.glob(['../src/audio/ExternalSources.ts', '../src/audio/AudioReactive.ts'],
      { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(files)).toHaveLength(2);
    for (const source of Object.values(files)) {
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|WebSocket|MediaRecorder|RTCPeerConnection|console\./);
    }
  });
});

describe('CourseSoundtrack routing', () => {
  afterEach(() => { delete G.AudioWorkletNode; });

  const build = (acidAvailable = true) => {
    const ctx = new FakeContext();
    G.AudioWorkletNode = ctx.workletClass();
    const musicBus = new FakeNode('musicBus');
    const f = fakeEnv();
    const deck = new CourseSoundtrack(ctx.asContext(), musicBus as unknown as AudioNode, { acidAvailable, env: f.env });
    return { ctx, musicBus, deck, ...f };
  };

  it('taps the analysis before mute and volume, and feeds only the music bus', async () => {
    const { ctx, musicBus, deck } = build();
    const [acidGain] = [...ctx.worklet!.outputs] as [FakeNode];
    const analyser = ctx.byKind('analyser')[0]!;
    const [mute, sum] = [...acidGain.outputs] as [FakeNode, FakeNode];
    expect([...mute.outputs]).toEqual([musicBus]);
    expect([...sum.outputs]).toEqual([analyser]);
    expect(analyser.outputs.size).toBe(0);
    expect(analyser.smoothingTimeConstant).toBe(0);
    expect(reach(ctx.worklet!).has(ctx.destination)).toBe(false);
    deck.setMuted(true);
    expect([mute.gain.value, acidGain.gain.value, sum.gain.value]).toEqual([0, 1, 1]);
    await deck.loadFile(named('a.mp3'));
    expect(acidGain.gain.value).toBe(0);
    const fileGain = [...ctx.byKind('elementSource')[0]!.outputs][0]!;
    expect(fileGain.outputs).toEqual(new Set([mute, sum]));
    deck.useBuiltin();
    expect(acidGain.gain.value).toBe(1);
    await deck.useMicrophone();
    const micSource = ctx.byKind('streamSource')[0]!;
    expect(reach(micSource).size).toBe(1);
    expect(reach(micSource).has(mute) || reach(micSource).has(musicBus)).toBe(false);
  });

  it('does not sync against a suspended context, and holds the song while paused', () => {
    const { ctx, deck } = build();
    ctx.state = 'suspended';
    deck.sync({ renderSimTime: 5, running: true, lock: true });
    expect(ctx.worklet!.writes).toEqual([]);
    ctx.state = 'running';
    deck.sync({ renderSimTime: 5, running: true, lock: true });
    expect(ctx.worklet!.writes).toEqual(['run', 'offsetSec', 'offsetFrac', 'seq']);
    deck.setPaused(true);
    expect(ctx.worklet!.value('run')).toBe(0);
    deck.setPaused(false);
    expect(ctx.worklet!.value('run')).toBe(1);
    deck.dispose();
  });

  it('releases everything on dispose', async () => {
    const { ctx, deck, streams, page } = build();
    await deck.useMicrophone();
    deck.setState('race');
    deck.dispose();
    deck.dispose();
    expect(streams[0]!.track.stopped).toBe(true);
    expect(ctx.worklet!.messages).toEqual(['dispose']);
    expect(ctx.nodes.every((n) => n.outputs.size === 0)).toBe(true);
    expect(page.count('pagehide')).toBe(0);
  });

  it('still works without the worklet: silent song, beat-clock visuals', () => {
    const { ctx, deck } = build(false);
    expect(deck.hasBuiltinSong).toBe(false);
    expect(ctx.worklet).toBeNull();
    deck.setState('race');
    deck.sync({ renderSimTime: 5, running: true, lock: true });
    deck.setPaused(true);
    expect(deck.readReactive(1 / 60, 5).synthetic).toBe(true);
    deck.dispose();
    expect(createMusicAnalyser(ctx.asContext()).fftSize).toBe(ANALYSER_FFT_SIZE);
  });
});

// ───────────────────────────── regression guard for the eventRouter change ─────────────────────────────

describe('catastrophe sounds of the shipped courses', () => {
  it("'Barge Drop' and 'Rail Bridge Collapse' keep their samples, gains and rates", () => {
    const calls: Array<[string, number, number, boolean]> = [];
    const sink: RouterSink = {
      now: () => 10, sfx: (id, gain, rate, spatial) => { calls.push([id, gain, rate, spatial]); },
      cue: () => undefined, slam: () => undefined, music: () => undefined, distance: () => 100,
    };
    const router = new EventRouter(sink);
    const bus = new EventBus();
    bus.onAny((e) => router.handle(e));
    for (const name of ['Barge Drop', 'Rail Bridge Collapse']) {
      for (const phase of [0, 1]) bus.emit('catastrophe', -1, phase, null, 0, 0, name);
    }
    expect(calls).toEqual([
      ['bridge_shriek', 0.55, 0.72, true], ['barge_impact', 1, 1, true],
      ['bridge_shriek', 1, 1, true], ['bridge_collapse', 1, 1, true],
    ]);
  });
});
