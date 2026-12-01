import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import type { AnnouncerCue, MusicState } from '../src/core/types';
import { EventRouter, type RouterSink } from '../src/audio/eventRouter';
import { AnnouncerQueue, CUE_PRIORITY } from '../src/audio/AnnouncerQueue';
import { dopplerRatio, ringSemitones, selectNearest, soundDelay, SPEED_OF_SOUND } from '../src/audio/spatial';
import type { SfxId } from '../src/audio/sfx/types';

describe('doppler', () => {
  it('approaching source is sharp, receding is flat, static is unity', () => {
    // source 100 m ahead (-z), moving toward the listener at 60 m/s
    const appr = dopplerRatio(0, 0, 0, 0, 0, 0, 0, 0, -100, 0, 0, 60);
    const rec = dopplerRatio(0, 0, 0, 0, 0, 0, 0, 0, -100, 0, 0, -60);
    expect(appr).toBeCloseTo(SPEED_OF_SOUND / (SPEED_OF_SOUND - 60), 3);
    expect(rec).toBeCloseTo(SPEED_OF_SOUND / (SPEED_OF_SOUND + 60), 3);
    expect(appr).toBeGreaterThan(1);
    expect(rec).toBeLessThan(1);
    expect(dopplerRatio(0, 0, 0, 0, 0, 0, 5, 0, 5, 0, 0, 0)).toBe(1);
  });
  it('listener moving toward a static source raises pitch; perpendicular motion does nothing', () => {
    expect(dopplerRatio(0, 0, 0, 0, 0, -50, 0, 0, -100, 0, 0, 0)).toBeGreaterThan(1.1);
    expect(dopplerRatio(0, 0, 0, 0, 0, 0, 0, 0, -100, 50, 0, 0)).toBeCloseTo(1, 6);
  });
  it('same-direction equal speed is unity and ratio is clamped', () => {
    expect(dopplerRatio(0, 0, 0, 0, 0, -80, 0, 0, -50, 0, 0, -80)).toBeCloseTo(1, 6);
    const r = dopplerRatio(0, 0, 0, 0, 0, -300, 0, 0, -100, 0, 0, 300);
    expect(r).toBeLessThanOrEqual(1.9);
    expect(r).toBeGreaterThanOrEqual(0.55);
  });
  it('a pass-by sweeps from sharp to flat', () => {
    const rs: number[] = [];
    for (let z = -200; z <= 200; z += 40) rs.push(dopplerRatio(0, 0, 0, 0, 0, 0, 8, 0, z, 0, 0, 90)); // moving toward +z, passing the listener
    expect(rs[0]!).toBeGreaterThan(1);
    expect(rs[rs.length - 1]!).toBeLessThan(1);
  });
});

describe('nearest rival selection', () => {
  it('picks the nearest N and honours hysteresis for incumbents', () => {
    const ids = Int32Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const d2 = Float32Array.from([100, 400, 900, 1600, 2500, 3600, 4900, 6400].map((x) => x));
    const chosen = new Uint8Array(8), scratch = new Float32Array(8);
    const cur = new Int32Array(6).fill(-1);
    expect(selectNearest(ids, d2, 8, cur, 6, 0.85, chosen, scratch)).toBe(6);
    expect(Array.from(chosen)).toEqual([1, 1, 1, 1, 1, 1, 0, 0]);
    // boat 7 becomes just barely closer than incumbent 6 -> incumbent keeps its voice
    cur.set([1, 2, 3, 4, 5, 6]);
    d2[6] = 3500; d2[5] = 3600;
    selectNearest(ids, d2, 8, cur, 6, 0.85, chosen, scratch);
    expect(chosen[5]).toBe(1); expect(chosen[6]).toBe(0);
    // clearly closer wins
    d2[6] = 2000;
    selectNearest(ids, d2, 8, cur, 6, 0.85, chosen, scratch);
    expect(chosen[6]).toBe(1); expect(chosen[5]).toBe(0);
  });
  it('fewer candidates than voices', () => {
    const chosen = new Uint8Array(3), scratch = new Float32Array(3);
    expect(selectNearest(Int32Array.from([5, 6]), Float32Array.from([4, 9]), 2, new Int32Array(6).fill(-1), 6, 0.85, chosen, scratch)).toBe(2);
  });
  it('ring scale climbs and caps; delay caps', () => {
    expect(ringSemitones(1)).toBe(0);
    expect(ringSemitones(2)).toBe(2);
    expect(ringSemitones(6)).toBe(12);
    expect(ringSemitones(500)).toBeLessThanOrEqual(19);
    expect(soundDelay(10_000)).toBe(1.4);
  });
});

class Host {
  log: string[] = [];
  durations: Partial<Record<AnnouncerCue, number>> = {};
  play(c: AnnouncerCue): number { this.log.push('play:' + c); return this.durations[c] ?? 0.6; }
  stop(): void { this.log.push('stop'); }
}

describe('announcer queue', () => {
  it('plays immediately when idle, then queues, highest priority first', () => {
    const h = new Host();
    const q = new AnnouncerQueue(h);
    q.request('overdrive', 0);
    q.request('checkpoint', 0.1);
    q.request('finalLap', 0.2);
    expect(h.log).toEqual(['play:overdrive']);
    q.update(0.7); // overdrive ended at 0.6; gap passed
    expect(h.log).toEqual(['play:overdrive', 'play:finalLap']);
    q.update(1.4);
    expect(h.log[2]).toBe('play:checkpoint');
  });
  it('critical countdown cues interrupt', () => {
    const h = new Host();
    h.durations.finalLap = 2;
    const q = new AnnouncerQueue(h);
    q.request('finalLap', 0);
    q.request('three', 0.3);
    expect(h.log).toEqual(['play:finalLap', 'stop', 'play:three']);
    q.request('two', 1.3);
    expect(h.log.slice(-1)[0]).toBe('play:two');
  });
  it('cooldown and dedupe suppress spam', () => {
    const h = new Host();
    const q = new AnnouncerQueue(h);
    q.request('overdrive', 0);
    q.request('overdrive', 1);
    q.request('overdrive', 4);
    expect(h.log.filter((x) => x === 'play:overdrive').length).toBe(1);
    q.request('overdrive', 5.5);
    expect(h.log.filter((x) => x === 'play:overdrive').length).toBe(2);
    // queued duplicates are dropped
    const h2 = new Host(); const q2 = new AnnouncerQueue(h2);
    q2.request('megaAir', 0); q2.request('checkpoint', 0.1); q2.request('checkpoint', 0.15);
    expect(q2.queued).toBe(1);
  });
  it('stale low-priority cues expire and overflow drops the least important', () => {
    const h = new Host();
    h.durations.finalLap = 5;
    const q = new AnnouncerQueue(h);
    q.request('finalLap', 0);
    q.request('overdrive', 0.5); // low, waits 1.0 s max
    q.update(2);
    expect(q.queued).toBe(0);
    q.request('checkpoint', 2.1); q.request('megaAir', 2.2); q.request('aegisSmash', 2.3);
    expect(q.queued).toBe(3);
    q.request('secretShortcut', 2.4);
    expect(q.queued).toBe(3);
    q.request('overdrive', 2.5); // lower than everything queued -> dropped
    expect(q.queued).toBe(3);
  });
  it('priorities are what the design says', () => {
    expect(CUE_PRIORITY.go).toBe(4);
    expect(CUE_PRIORITY.superStart).toBeGreaterThan(CUE_PRIORITY.checkpoint);
    expect(CUE_PRIORITY.checkpoint).toBeGreaterThan(CUE_PRIORITY.overdrive);
  });
  it('onActive reports speech start and idle', () => {
    const h = new Host(); const q = new AnnouncerQueue(h); const flags: boolean[] = [];
    q.onActive = (a) => flags.push(a);
    q.request('go', 0);
    q.update(1);
    q.update(1.2);
    expect(flags).toEqual([true, false]);
  });
});

interface Call { id: SfxId; gain: number; rate: number; spatial: boolean; delay: number }
function makeSink(dist = 10) {
  const calls: Call[] = []; const cues: AnnouncerCue[] = []; const slams: [number, number][] = []; const music: MusicState[] = [];
  let t = 100;
  const sink: RouterSink = {
    now: () => t,
    sfx: (id, gain, rate, spatial, _x, _y, _z, delay) => { calls.push({ id, gain, rate, spatial, delay }); },
    cue: (c) => { cues.push(c); },
    slam: (b, e) => { slams.push([b, e]); },
    music: (m) => { music.push(m); },
    distance: () => dist,
  };
  return { sink, calls, cues, slams, music, tick: (dt: number) => { t += dt; } };
}

describe('event router', () => {
  it('countdown maps to beeps and cues', () => {
    const k = makeSink(); const bus = new EventBus(); const r = new EventRouter(k.sink);
    bus.onAny((e) => r.handle(e));
    bus.emit('countdown', -1, 3); bus.emit('countdown', -1, 2); bus.emit('countdown', -1, 1); bus.emit('countdown', -1, 0);
    expect(k.cues).toEqual(['three', 'two', 'one', 'go']);
    expect(k.calls.map((c) => c.id)).toEqual(['beep_count', 'beep_count', 'beep_count', 'beep_go']);
    expect(k.calls[0]!.rate).toBeLessThan(k.calls[2]!.rate);
  });
  it('player events are centred, rival events spatial and culled', () => {
    const near = makeSink(50); const far = makeSink(900);
    for (const k of [near, far]) {
      const bus = new EventBus(); const r = new EventRouter(k.sink); bus.onAny((e) => r.handle(e));
      bus.emit('collide:boat', 3, 0.8, { x: 1, y: 0, z: 1 }, 0, 4);
      bus.emit('collide:wall', 0, 0.8, { x: 1, y: 0, z: 1 });
    }
    expect(near.calls[0]).toMatchObject({ id: 'boat_crunch', spatial: true });
    expect(near.calls[1]).toMatchObject({ id: 'wall_hit_hard', spatial: false });
    expect(far.calls.length).toBe(1); // rival crunch culled; player's wall hit still plays
    expect(far.calls[0]!.spatial).toBe(false);
  });
  it('land triggers engine slam and suppresses a simultaneous slam sample', () => {
    const k = makeSink(); const bus = new EventBus(); const r = new EventRouter(k.sink); bus.onAny((e) => r.handle(e));
    bus.emit('land', 0, 1, null, 1.5);
    bus.emit('slam', 0, 0.9);
    expect(k.calls.map((c) => c.id)).toEqual(['land_heavy']);
    expect(k.slams.length).toBe(1);
    expect(k.slams[0]![1]).toBeGreaterThan(0.5);
    k.tick(1);
    bus.emit('slam', 0, 0.9);
    expect(k.calls.map((c) => c.id)).toEqual(['land_heavy', 'slam_big']);
  });
  it('player cues: overdrive, checkpoint, megaair, shortcut, aegis, superstart, finish', () => {
    const k = makeSink(); const bus = new EventBus(); const r = new EventRouter(k.sink); bus.onAny((e) => r.handle(e));
    bus.emit('overdrive:on', 0); bus.emit('checkpoint', 0, 14); bus.emit('megaair', 0, 80); bus.emit('shortcut', 0, 0, null, 0, -1, 'x');
    bus.emit('aegis', 0, 0.9, null, 0, 5); bus.emit('superstart', 0, 2); bus.emit('finish', 0, 1); bus.emit('finish', 0, 4);
    bus.emit('overdrive:on', 3); bus.emit('checkpoint', 3, 14); // rivals never speak
    expect(k.cues).toEqual(['overdrive', 'checkpoint', 'megaAir', 'secretShortcut', 'aegisSmash', 'superStart', 'firstPlace', 'raceOver']);
  });
  it('finallap switches music to final; ring combo climbs; catastrophe picks sample by name', () => {
    const k = makeSink(300); const bus = new EventBus(); const r = new EventRouter(k.sink); bus.onAny((e) => r.handle(e));
    bus.emit('finallap', 0);
    expect(k.music).toEqual(['final']);
    bus.emit('ring:pass', 0, 1); bus.emit('ring:pass', 0, 6);
    const rings = k.calls.filter((c) => c.id === 'ring_chime');
    expect(rings[0]!.rate).toBe(1);
    expect(rings[1]!.rate).toBeCloseTo(2, 5);
    bus.emit('catastrophe', -1, 1, null, 0, 0, 'Rail Bridge');
    bus.emit('catastrophe', -1, 1, null, 0, 1, 'Fuel Barge');
    const ids = k.calls.map((c) => c.id);
    expect(ids).toContain('bridge_collapse');
    expect(ids).toContain('barge_impact');
    expect(k.calls.find((c) => c.id === 'bridge_collapse')!.delay).toBeGreaterThan(0.5); // 300 m of sound lag
  });
  it('lightning delays thunder by intensity; gate plays klaxon + clank; every event type is handled safely', () => {
    const k = makeSink(); const bus = new EventBus(); const r = new EventRouter(k.sink); bus.onAny((e) => r.handle(e));
    bus.emit('lightning', -1, 0.95); bus.emit('lightning', -1, 0.2);
    expect(k.calls[0]).toMatchObject({ id: 'thunder_close' });
    expect(k.calls[1]).toMatchObject({ id: 'thunder_far' });
    expect(k.calls[1]!.delay).toBeGreaterThan(k.calls[0]!.delay);
    bus.emit('gate', -1, 1);
    expect(k.calls.some((c) => c.id === 'klaxon_wail' && c.spatial)).toBe(true);
    const all = ['slam', 'launch', 'land', 'overdrive:on', 'overdrive:off', 'vault', 'pickup', 'aegis', 'collide:wall', 'collide:boat', 'break',
      'explode', 'splash', 'wakejump', 'megaair', 'superstart', 'countdown', 'checkpoint', 'lap', 'finallap', 'finish', 'shortcut',
      'ring:pass', 'ring:miss', 'catastrophe', 'gate', 'lightning', 'timeout', 'reset', 'race:start', 'race:over', 'callout'] as const;
    for (const t of all) for (const boat of [0, 4, -1]) bus.emit(t, boat, 1, { x: 3, y: 1, z: 2 }, 1, 2, 'x');
    for (const c of k.calls) { expect(Number.isFinite(c.gain)).toBe(true); expect(Number.isFinite(c.rate)).toBe(true); }
  });
});

import { activeRms, loudnessTrim } from '../src/audio/SfxBank';
import { TONAL_SFX } from '../src/audio/sfx/tonal';
import { signalStats as stats } from '../src/audio/analysis';

describe('tonal loudness equalisation', () => {
  it('levels the peak-normalised tonal sounds against each other (spread after trim <= 6 dB, trims bounded)', () => {
    const levels: number[] = [];
    for (const id of Object.keys(TONAL_SFX) as (keyof typeof TONAL_SFX)[]) {
      if (id === 'klaxon_wail' || id === 'ui_tick') continue;
      const r = TONAL_SFX[id].render(48000);
      const rms = activeRms(r.channels, r.sampleRate);
      const t = loudnessTrim(rms);
      expect(t).toBeGreaterThanOrEqual(0.3);
      expect(t).toBeLessThanOrEqual(1.6);
      expect(stats(r.channels[0]!).nonFinite).toBe(0);
      levels.push(20 * Math.log10(rms * t));
    }
    const spread = Math.max(...levels) - Math.min(...levels);
    expect(spread).toBeLessThan(6.5);
  });
});

describe('announcer queue: clear, countdown chains, speech-length cues', () => {
  it('clear() stops the current cue and empties the queue; a later request plays at once', () => {
    const h = new Host(); const q = new AnnouncerQueue(h);
    h.durations.finalLap = 3;
    q.request('finalLap', 0); q.request('checkpoint', 0.1); q.request('megaAir', 0.2);
    expect(q.queued).toBe(2);
    q.clear();
    expect(h.log).toEqual(['play:finalLap', 'stop']);
    expect(q.queued).toBe(0);
    q.request('aegisSmash', 0.5);
    expect(h.log.slice(-1)[0]).toBe('play:aegisSmash');
  });
  it('a full 3-2-1-GO at 1 s spacing never queues or drops a beat, even over a long cue', () => {
    const h = new Host(); const q = new AnnouncerQueue(h);
    h.durations.stormwake = 5;
    q.request('stormwake', 0);
    for (const [c, t] of [['three', 1], ['two', 2], ['one', 3], ['go', 4]] as const) q.request(c, t);
    expect(h.log.filter((x) => x.startsWith('play:'))).toEqual(['play:stormwake', 'play:three', 'play:two', 'play:one', 'play:go']);
    expect(q.queued).toBe(0);
  });
  it('cueEnded() frees the queue early (speech mode reports the real end)', () => {
    const h = new Host(); const q = new AnnouncerQueue(h);
    h.durations.finalLap = 5;
    q.request('finalLap', 0); q.request('checkpoint', 0.3);
    q.cueEnded(0.9);
    q.update(1.1);
    expect(h.log).toEqual(['play:finalLap', 'play:checkpoint']);
  });
});

describe('finish event position', () => {
  it('first place only for position 1 (rounded), everything else is RACE OVER', () => {
    const k = makeSink(); const bus = new EventBus(); const r = new EventRouter(k.sink); bus.onAny((e) => r.handle(e));
    bus.emit('finish', 0, 1); bus.emit('finish', 0, 0.9999999); bus.emit('finish', 0, 2);
    expect(k.cues).toEqual(['firstPlace', 'firstPlace', 'raceOver']);
  });
  it('a solo event never calls FIRST PLACE, whether the event or the sink says it was solo', () => {
    const run = (other: number, field?: number): AnnouncerCue[] => {
      const k = makeSink(); const bus = new EventBus();
      const r = new EventRouter(field === undefined ? k.sink : { ...k.sink, fieldSize: () => field });
      bus.onAny((e) => r.handle(e));
      bus.emit('finish', 0, 1, null, 80, other);
      expect(k.calls.map((c) => c.id)).toEqual(['finish_fanfare']); // the fanfare stays either way
      return k.cues;
    };
    expect(run(1)).toEqual(['raceOver']);
    expect(run(-1, 1)).toEqual(['raceOver']);
    expect(run(-1, 12)).toEqual(['firstPlace']);
    expect(run(-1, 0)).toEqual(['firstPlace']); // not known
    expect(run(12, 1)).toEqual(['firstPlace']); // the event's own count wins
  });
});

describe('The Drop (music-reactive course)', () => {
  it('is a centred alert at the trigger and a lowered spatial boom at the impact', () => {
    const k = makeSink(300); const bus = new EventBus(); const r = new EventRouter(k.sink);
    bus.onAny((e) => r.handle(e));
    bus.emit('catastrophe', -1, 0, { x: 1, y: 2, z: 3 }, 0, 0, 'The Drop');
    bus.emit('catastrophe', -1, 1, { x: 1, y: 2, z: 3 }, 0, 0, 'The Drop');
    expect(k.calls).toEqual([
      { id: 'finallap_alert', gain: 1, rate: 0.7, spatial: false, delay: 0 },
      { id: 'barge_impact', gain: 1, rate: 0.75, spatial: true, delay: soundDelay(300) },
    ]);
    expect(k.cues).toEqual([]); // no announcer line
  });
});

import { createSpeechAnnouncer } from '../src/audio/announcer/speech';

describe('speech announcer (opt-in browser TTS)', () => {
  it('a cancelled utterance that reports its end late must not end the cue that replaced it', async () => {
    const g = globalThis as unknown as Record<string, unknown>;
    const saved = { window: g.window, speechSynthesis: g.speechSynthesis, U: g.SpeechSynthesisUtterance };
    interface U { text: string; onstart?: () => void; onend?: () => void; onerror?: () => void }
    let current: U | null = null;
    g.window = g;
    g.SpeechSynthesisUtterance = class { text: string; onend?: () => void; onerror?: () => void; constructor(t: string) { this.text = t; } };
    g.speechSynthesis = {
      getVoices: () => [],
      speak: (u: U) => { current = u; },
      // browsers report the cancelled utterance asynchronously, after the next one has been queued
      cancel: () => { const old = current; current = null; if (old) queueMicrotask(() => old.onerror?.()); },
    };
    try {
      const s = createSpeechAnnouncer()!;
      expect(s).toBeTruthy();
      const ends: string[] = [];
      s.speak('finalLap', 1, undefined, () => ends.push('finalLap'));
      s.speak('three', 1, undefined, () => ends.push('three'));
      await Promise.resolve(); await Promise.resolve();
      expect(ends).toEqual([]); // the cancelled FINAL LAP must not end THREE
      current!.onend?.();
      expect(ends).toEqual(['three']);
    } finally {
      g.window = saved.window; g.speechSynthesis = saved.speechSynthesis; g.SpeechSynthesisUtterance = saved.U;
    }
  });
});
