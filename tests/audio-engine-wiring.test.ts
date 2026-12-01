/**
 * The real AudioEngine on a stand-in AudioContext: soundtrack routing, silence() for loading screens, the solo-finish
 * call, and the waterfall bearing. No samples are rendered (the bank and the announcer voice are stubbed).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Ambience } from '../src/audio/Ambience';
import { createAudioSystem, type AudioSystem } from '../src/audio/AudioEngine';
import { BUILTIN_STATUS } from '../src/audio/ExternalSources';
import { ACID_LIMITER_CEILING, LIMITER_CEILING } from '../src/audio/graph';
import {
  ACID_PROCESSOR, ENGINE_PROCESSOR, LIMITER_PARAMS, LIMITER_PROCESSOR, MUSIC_PROCESSOR, MUSIC_STATE_CODE,
  SPRAY_PROCESSOR,
} from '../src/audio/protocol';
import { SfxBank } from '../src/audio/SfxBank';
import { EventBus } from '../src/core/EventBus';
import type { AnnouncerCue, AudioFrame, AudioVoiceFrame } from '../src/core/types';

const said = vi.hoisted(() => [] as string[]);
vi.mock('../src/audio/announcer/AnnouncerVoice', () => ({
  createAnnouncerVoice: () => ({
    prepare: () => Promise.resolve(),
    play: (cue: AnnouncerCue) => { said.push(cue); return 0.5; },
    stop: () => undefined, duration: () => 0.5, dispose: () => undefined,
  }),
}));

class FakeParam {
  writes = 0;
  private v = 0;
  get value(): number { return this.v; }
  set value(v: number) { this.v = v; this.writes++; }
  setValueAtTime(v: number): void { this.value = v; }
  setTargetAtTime(v: number): void { this.value = v; } // jumps to the target
  linearRampToValueAtTime(v: number): void { this.value = v; }
  cancelScheduledValues(): void {}
}
class FakeNode {
  readonly outputs: FakeNode[] = [];
  disconnected = false;
  readonly gain = new FakeParam();
  readonly frequency = new FakeParam();
  readonly Q = new FakeParam();
  readonly delayTime = new FakeParam();
  readonly threshold = new FakeParam();
  readonly knee = new FakeParam();
  readonly ratio = new FakeParam();
  readonly attack = new FakeParam();
  readonly release = new FakeParam();
  readonly positionX = new FakeParam();
  readonly positionY = new FakeParam();
  readonly positionZ = new FakeParam();
  rolloffFactor = 1;
  refDistance = 1;
  fftSize = 2048;
  frequencyBinCount = 1024;
  buffer: unknown = null;
  constructor(readonly kind: string) {}
  connect(to: FakeNode): FakeNode { this.outputs.push(to); return to; }
  disconnect(): void { this.disconnected = true; this.outputs.length = 0; }
  start(): void {}
  stop(): void {}
  getFloatFrequencyData(a: Float32Array): void { a.fill(-Infinity); }
}

const worklets: FakeWorklet[] = [];
class FakeWorklet extends FakeNode {
  private readonly map = new Map<string, FakeParam>();
  readonly parameters = { get: (name: string): FakeParam => this.param(name) };
  readonly messages: unknown[] = [];
  readonly port = { postMessage: (m: unknown): void => { this.messages.push(m); } };
  onprocessorerror: unknown = null;
  constructor(_ctx: unknown, name: string) { super(name); worklets.push(this); }
  param(name: string): FakeParam {
    let p = this.map.get(name);
    if (!p) this.map.set(name, (p = new FakeParam()));
    return p;
  }
}

class FakeContext {
  currentTime = 10;
  readonly sampleRate = 48000;
  readonly state = 'running';
  readonly destination = new FakeNode('destination');
  readonly modules: string[] = [];
  readonly nodes: FakeNode[] = [];
  readonly audioWorklet = { addModule: (url: string): Promise<void> => { this.modules.push(url); return Promise.resolve(); } };
  readonly listener = Object.fromEntries(
    ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']
      .map((k) => [k, new FakeParam()]),
  );
  private make(kind: string): FakeNode { const n = new FakeNode(kind); this.nodes.push(n); return n; }
  createGain(): FakeNode { return this.make('gain'); }
  createBiquadFilter(): FakeNode { return this.make('filter'); }
  createConvolver(): FakeNode { return this.make('convolver'); }
  createPanner(): FakeNode { return this.make('panner'); }
  createBufferSource(): FakeNode { return this.make('source'); }
  createAnalyser(): FakeNode { return this.make('analyser'); }
  createDynamicsCompressor(): FakeNode { return this.make('compressor'); }
  createWaveShaper(): FakeNode { return this.make('shaper'); }
  createOscillator(): FakeNode { return this.make('oscillator'); }
}

const LOOPS = ['loop_rain', 'loop_wind', 'loop_waterfall', 'loop_drips'] as const;

beforeAll(() => {
  vi.stubGlobal('AudioWorkletNode', FakeWorklet);
  vi.spyOn(SfxBank.prototype, 'renderAll').mockImplementation(async function (this: SfxBank, onBuffer, essentialDone) {
    for (const id of LOOPS) {
      const buffer = { duration: 1 } as AudioBuffer;
      this.buffers.set(id, buffer);
      onBuffer?.(id, buffer);
    }
    essentialDone?.();
  });
});
afterAll(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterEach(() => { worklets.length = 0; said.length = 0; });

const voice = (id: number): AudioVoiceFrame => ({
  active: false, id, cls: 'pro', x: id * 4, y: 1, z: -10, vx: 0, vy: 0, vz: -40, rpm: 6000, throttle: 1,
  overdrive: false, airborne: false,
});
/** A race frame with the player and `rivals` active rivals; rivals < 0 gives the empty frame the app sends before a load. */
function makeFrame(rivals: number): AudioFrame {
  const all = Array.from({ length: 12 }, (_, i) => voice(i + 1));
  for (let i = 0; i < rivals; i++) all[i]!.active = true;
  const empty = rivals < 0;
  return {
    listener: { x: 0, y: 2, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, vx: 0, vy: 0, vz: 0 },
    player: empty ? null : { ...voice(0), active: true, speed01: 0.8, steer: 0, immersion: 1, fuel: 0.5 },
    rivals: all,
    inTunnel: empty ? 0 : 0.5,
    rain: empty ? 0 : 1,
    waterfall: empty ? 0 : 0.8,
  };
}

const MIX = { master: 0.8, sfx: 0.8, engine: 0.7, music: 0.55, announcer: 0.9 };

async function boot(before?: (audio: AudioSystem) => void) {
  const ctx = new FakeContext();
  const bus = new EventBus();
  const audio = createAudioSystem(bus, MIX, { context: ctx as unknown as BaseAudioContext });
  before?.(audio);
  await audio.unlock();
  expect(audio.ready).toBe(true);
  const run = (frame: AudioFrame, frames = 1): void => {
    for (let i = 0; i < frames; i++) { ctx.currentTime += 1 / 60; audio.update(1 / 60, frame); }
  };
  return { ctx, bus, audio, run };
}
const named = (name: string): FakeWorklet[] => worklets.filter((w) => w.kind === name);
const only = (name: string): FakeWorklet => { expect(named(name)).toHaveLength(1); return named(name)[0]!; };

describe('soundtrack routing', () => {
  it('on the other courses nothing changes: no course nodes, and sw-music gets the state at its own level', async () => {
    const { ctx, bus, audio, run } = await boot();
    expect(ctx.modules.some((m) => m.endsWith('acid-worklet.js'))).toBe(true);
    audio.setMusic('race');
    run(makeFrame(11), 3);
    const music = only(MUSIC_PROCESSOR);
    expect(music.param('state').value).toBe(MUSIC_STATE_CODE.race);
    expect(music.param('state').writes).toBe(1); // 'off' -> 'race', once: repeats are not written
    expect(music.param('level').writes).toBe(0);
    bus.emit('finallap', 0);
    expect(music.param('state').value).toBe(MUSIC_STATE_CODE.final);
    expect(named(ACID_PROCESSOR)).toHaveLength(0);
    expect(ctx.nodes.filter((n) => n.kind === 'analyser')).toHaveLength(0);
    expect(audio.sourceStatus()).toBe(BUILTIN_STATUS);
    expect(await audio.loadFile(new Blob(['x']))).toBe(false);
    expect(audio.readReactive(1 / 60, 3).synthetic).toBe(true);
    audio.dispose();
  });

  it("'acid' hands every music request to sw-acid, holds sw-music off, and 'arcade' puts it all back", async () => {
    const { ctx, bus, audio, run } = await boot();
    audio.setMusic('title');
    audio.setSoundtrack('acid');
    const music = only(MUSIC_PROCESSOR), acid = only(ACID_PROCESSOR);
    expect(music.param('level').value).toBe(0);
    expect(music.param('state').value).toBe(MUSIC_STATE_CODE.off);
    expect(acid.param('state').value).toBe(MUSIC_STATE_CODE.title);
    expect(audio.sourceStatus().version).not.toBe(BUILTIN_STATUS.version);

    audio.setMusic('race');
    const frame = makeFrame(11);
    frame.player!.overdrive = true;
    run(frame, 2);
    expect(acid.param('state').value).toBe(MUSIC_STATE_CODE.intense);
    bus.emit('finallap', 0);
    expect(acid.param('state').value).toBe(MUSIC_STATE_CODE.final);
    expect(music.param('state').value).toBe(MUSIC_STATE_CODE.off);

    audio.syncSoundtrack({ renderSimTime: 5, running: true, lock: true });
    expect(acid.param('seq').value).toBe(1);
    audio.setPaused(true);
    expect(acid.param('run').value).toBe(0);
    audio.setPaused(false);
    expect(audio.readReactive(1 / 60, 5).bands).toHaveLength(32);

    audio.setSoundtrack('arcade');
    audio.setMusic('results');
    expect(acid.disconnected).toBe(true);
    expect(acid.messages).toEqual(['dispose']);
    expect(music.param('level').value).toBe(1);
    expect(music.param('state').value).toBe(MUSIC_STATE_CODE.results);
    expect(audio.sourceStatus()).toBe(BUILTIN_STATUS);
    expect(ctx.nodes.filter((n) => n.kind === 'analyser').every((n) => n.disconnected)).toBe(true);
    audio.dispose();
  });

  it("only the 'acid' course lowers the master limiter ceiling, and 'arcade' puts the limiter's own back", async () => {
    const { audio, run } = await boot();
    const ceiling = only(LIMITER_PROCESSOR).param('ceiling');
    // the other courses: the param is never written, whatever the game does, so the worklet keeps its default
    audio.setSoundtrack('arcade');
    audio.setMusic('race');
    run(makeFrame(11), 3);
    audio.setPaused(true);
    audio.setPaused(false);
    expect(ceiling.writes).toBe(0);
    expect(LIMITER_CEILING).toBe(0.97);

    audio.setSoundtrack('acid');
    expect(ceiling.value).toBe(ACID_LIMITER_CEILING);
    audio.setMusic('results');
    run(makeFrame(11), 3);
    audio.setPaused(true);
    audio.setPaused(false);
    expect(ceiling.writes).toBe(1);

    audio.setSoundtrack('arcade');
    expect(ceiling.value).toBe(LIMITER_CEILING);
    expect(ceiling.writes).toBe(2);
    audio.dispose();
  });

  it('the course ceiling stays below full scale with room above it, and is what the worklet will accept', () => {
    const spec = LIMITER_PARAMS.find((p) => p.name === 'ceiling')!;
    expect(ACID_LIMITER_CEILING).toBeLessThan(LIMITER_CEILING);
    expect(ACID_LIMITER_CEILING).toBeGreaterThanOrEqual(0.9); // headroom, not a level cut: under 1 dB below full scale
    expect(ACID_LIMITER_CEILING).toBeGreaterThanOrEqual(spec.min);
  });

  it('a choice made and undone before unlock never touches the limiter', async () => {
    const { audio } = await boot((a) => { a.setSoundtrack('acid'); a.setSoundtrack('arcade'); });
    expect(only(LIMITER_PROCESSOR).param('ceiling').writes).toBe(0);
    audio.dispose();
  });

  it("'acid' chosen before unlock: the arcade music never starts, and dispose() releases the course", async () => {
    const { audio } = await boot((a) => { a.setSoundtrack('acid'); a.setMusic('title'); });
    expect(only(MUSIC_PROCESSOR).param('state').writes).toBe(0);
    expect(only(MUSIC_PROCESSOR).param('level').value).toBe(0);
    const acid = only(ACID_PROCESSOR);
    expect(acid.param('state').value).toBe(MUSIC_STATE_CODE.title);
    expect(only(LIMITER_PROCESSOR).param('ceiling').value).toBe(ACID_LIMITER_CEILING);
    audio.dispose();
    expect(acid.disconnected).toBe(true);
  });
});

describe('silence for loading screens', () => {
  async function racing() {
    const h = await boot();
    h.run(makeFrame(3), 40);
    const engines = named(ENGINE_PROCESSOR), spray = only(SPRAY_PROCESSOR);
    // the four ambience loops are the only buffer sources: source -> [filter] -> [panner] -> gain
    const beds = h.ctx.nodes.filter((n) => n.kind === 'source').map((n) => {
      let at = n;
      while (at.outputs[0] && at.kind !== 'gain') at = at.outputs[0];
      return at.gain;
    });
    expect(beds).toHaveLength(4);
    const voices = (): number[] => [...engines.map((e) => e.param('gain').value), spray.param('gain').value];
    const ambience = (): number[] => beds.map((b) => b.value);
    expect(voices().filter((v) => v > 0)).toHaveLength(5); // player, three rivals, spray
    expect(Math.min(...ambience())).toBeGreaterThan(0.1);
    return { ...h, voices, ambience };
  }
  const allZero = (values: number[]): void => { expect(values.every((v) => v === 0), String(values)).toBe(true); };

  it('restart from the pause menu: the empty frame sent while paused cuts voices and beds for good', async () => {
    const h = await racing();
    h.audio.setPaused(true);
    h.run(makeFrame(3), 5); // paused race frames still carry the player: nothing is cut
    expect(h.voices().some((v) => v > 0)).toBe(true);
    h.run(makeFrame(-1)); // what App.silenceVoices() sends
    h.audio.setPaused(false);
    allZero(h.voices());
    allZero(h.ambience());
    h.run(makeFrame(3), 40); // the new race brings everything back
    expect(h.voices().filter((v) => v > 0)).toHaveLength(5);
    expect(Math.min(...h.ambience())).toBeGreaterThan(0.1);
    h.audio.dispose();
  });

  it('silence() cuts at once without a pause, and an ordinary empty frame still only fades the beds', async () => {
    const h = await racing();
    h.run(makeFrame(-1));
    expect(Math.min(...h.ambience().slice(0, 2))).toBeGreaterThan(0.01); // menu backdrops keep their smooth fade
    h.audio.silence();
    allZero(h.voices());
    allZero(h.ambience());
    expect(Array.from(h.audio.stats.voicedRivalIds).every((id) => id === -1)).toBe(true);
    h.audio.dispose();
  });
});

describe('finish call through the engine', () => {
  for (const [rivals, cue] of [[0, 'raceOver'], [11, 'firstPlace']] as const) {
    it(`${rivals} rivals: finishing 1st says ${cue}`, async () => {
      const h = await boot();
      h.run(makeFrame(rivals), 2);
      h.run(makeFrame(-1)); // a frame without the player must not change the count
      h.bus.emit('finish', 0, 1, null, 90);
      expect(said).toEqual([cue]);
      h.audio.dispose();
    });
  }
});

describe('waterfall bearing', () => {
  function rig() {
    const ctx = new FakeContext();
    const amb = new Ambience(ctx as unknown as BaseAudioContext, ctx.destination as unknown as AudioNode,
      ctx.createGain() as unknown as GainNode);
    amb.onBuffer('loop_waterfall', {} as AudioBuffer);
    const panner = ctx.nodes.find((n) => n.kind === 'panner')!;
    const gain = ctx.nodes.filter((n) => n.kind === 'gain').pop()!;
    const frame = makeFrame(0);
    frame.rain = 0; frame.inTunnel = 0;
    const run = (frames: number): void => { for (let i = 0; i < frames; i++) amb.update(1 / 60, frame); };
    const at = (): number[] => [panner.positionX.value, panner.positionY.value, panner.positionZ.value];
    /** unit vector from the listener to the panner */
    const bearing = (): number[] => {
      const L = frame.listener, p = at();
      const d = [p[0]! - L.x, p[1]! - L.y, p[2]! - L.z];
      const len = Math.hypot(...d);
      expect(len).toBeCloseTo(25, 6);
      return d.map((v) => v / len);
    };
    return { amb, panner, gain, frame, run, at, bearing };
  }

  it('without emitters it floats 25 m ahead as before, and the panner never attenuates by distance', () => {
    const r = rig();
    r.run(120);
    expect(r.at()).toEqual([0, 2, -25]);
    expect(r.panner.rolloffFactor).toBe(0);
    expect(r.gain.gain.value).toBeCloseTo(Math.pow(0.8, 1.3) * 0.95, 4);
  });

  it('emitters change the direction only, never the loudness', () => {
    const r = rig();
    r.frame.waterfall = 0;
    r.amb.setWaterfallEmitters([{ x: 10, y: 2, z: 0, radius: 60 }]);
    r.run(120);
    expect(r.gain.gain.value).toBe(0); // right beside a fall, but the course says there is none to hear
    r.frame.waterfall = 0.8;
    r.run(120);
    expect(r.gain.gain.value).toBeCloseTo(Math.pow(0.8, 1.3) * 0.95, 4);
    expect(r.bearing()[0]).toBeCloseTo(1, 3);
  });

  it('follows the fall that reaches furthest into the listener, swings smoothly, and keeps it on the way out', () => {
    const r = rig();
    // a small fall is nearer, but only the big one 90 m to the left reaches this far
    r.amb.setWaterfallEmitters([{ x: 30, y: 2, z: 0, radius: 20 }, { x: -90, y: 2, z: 0, radius: 200 }]);
    r.run(120);
    expect(r.bearing()[0]).toBeCloseTo(-1, 3);
    r.frame.listener.x = 28; // now inside the small one too; both near full strength
    r.run(1);
    const first = r.bearing();
    expect(first[0]).toBeLessThan(-0.7); // one frame later it has barely moved: no jump
    let previous = first;
    for (let i = 0; i < 180; i++) {
      r.run(1);
      const now = r.bearing();
      expect(Math.hypot(now[0]! - previous[0]!, now[1]! - previous[1]!, now[2]! - previous[2]!)).toBeLessThan(0.7);
      previous = now;
    }
    expect(previous[0]).toBeGreaterThan(0.99);
    r.frame.listener.x = 30; r.frame.listener.z = -400; // out of every reach: the fading roar stays behind
    r.frame.waterfall = 0.2;
    r.run(180);
    expect(r.bearing()[2]).toBeCloseTo(1, 2);
  });

  it('does not flap between two equal falls, and bad numbers never reach the panner', () => {
    const r = rig();
    r.amb.setWaterfallEmitters([{ x: -12, y: 2, z: 0, radius: 100 }, { x: 12, y: 2, z: 0, radius: 100 }]);
    r.run(60);
    for (let i = 0; i < 200; i++) {
      r.frame.listener.x = i % 2 ? 1.5 : -1.5;
      r.run(1);
      expect(r.bearing()[0]).toBeLessThan(-0.99);
    }
    r.amb.setWaterfallEmitters([{ x: Number.NaN, y: 0, z: 0 }]);
    r.run(2);
    expect(r.at().every(Number.isFinite)).toBe(true);
  });
});
