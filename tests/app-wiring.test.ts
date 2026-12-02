/** The App's own rules that need no renderer: the attract pre-roll, course cycling, rebuilds, lens caps, the trip conductor. */
import { describe, expect, it, vi } from 'vitest';
import { createAttractFuel, preRollAttract } from '../src/app/attract';
import { installAudioDropGuard, nextCourse } from '../src/app/courses';
import { bindEffects, catastropheDrench, lensAmount, type LensRules } from '../src/app/EffectsBridge';
import { gpuSettled, type FenceContext } from '../src/app/gpuSettled';
import { MaterialPool } from '../src/app/MaterialPool';
import type { Stage } from '../src/app/Stage';
import {
  TRIP_BOOST_FOV_DEG, TripDirector, tubeRollDeg, type TripAudio, type TripTick,
} from '../src/app/TripDirector';
import { tripSpecOf, tripWaterOptions, WorldCache } from '../src/app/World';
import { AudioReactive } from '../src/audio/AudioReactive';
import { BUILTIN_STATUS, type AudioSourceStatus } from '../src/audio/ExternalSources';
import { EventBus } from '../src/core/EventBus';
import { NEUTRAL_TRIP_EFFECTS } from '../src/core/flashSafety';
import { KT, type PlayableTrackId, type QualityPreset } from '../src/core/types';
import { defaultRaceConfig } from '../src/game/config';
import { createRaceSession } from '../src/game/RaceSession';
import { TripUniforms } from '../src/rendering/trip/TripUniforms';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID, TRACKS } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';
import { NEW_COURSE_IDS, activeCourseIds } from './support/courses';

describe('the race behind the title screen', () => {
  it.each(activeCourseIds())('%s is already racing when it first shows', (id) => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const bus = new EventBus();
    let heard = 0;
    bus.onAny(() => heard++);
    const session = createRaceSession(
      { ...defaultRaceConfig(id, 'arcade', 'valkyrie', 1), attract: true, checkpointTimer: false, opponents: 11, seed: 7 },
      { layout, spline, water: new WaterField(spline, TRACK_BY_ID[id].waves), bus },
    );
    session.begin();
    heard = 0;
    preRollAttract(session, bus, createAttractFuel());
    const boats = session.sim.boats;
    const mean = boats.reduce((sum, b) => sum + b.speed / KT, 0) / boats.length;
    expect(session.phase).toBe('racing');
    expect(mean).toBeGreaterThan(80);
    expect(boats.some((b) => b.overdrive)).toBe(true);
    expect(heard).toBe(0); // silent: no sound, spray or lens water from the run-up
    expect(bus.muted).toBe(false);
    session.dispose();
  }, 30000);
});

describe('the WebGL2 wait behind the loading screen', () => {
  const context = (signalAfter: number, lost = false) => {
    const log = { polls: 0, deleted: 0 };
    const gl = {
      SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3,
      fenceSync: () => ({}), flush: () => {}, isContextLost: () => lost,
      getSyncParameter: () => (++log.polls > signalAfter ? 3 : 0), deleteSync: () => { log.deleted++; },
    } as unknown as FenceContext;
    return { gl, log };
  };

  it('lasts until the fence is signalled, then frees it', async () => {
    const { gl, log } = context(2);
    await gpuSettled(gl);
    expect(log).toEqual({ polls: 3, deleted: 1 });
  });

  it('never holds a load for good: no context, a lost one, or a fence that stays shut', async () => {
    await gpuSettled(undefined); // WebGPU has no GL context
    const gone = context(Infinity, true);
    await gpuSettled(gone.gl);
    expect(gone.log).toEqual({ polls: 0, deleted: 1 });
    const stuck = context(Infinity);
    await gpuSettled(stuck.gl, 0);
    expect(stuck.log.deleted).toBe(1);
  });
});

describe('NEXT TRACK', () => {
  /** The catalog with exactly the courses of `open` playable. */
  const catalogWith = (open: readonly string[]) => TRACKS.map((t) => ({ id: t.id, playable: open.includes(t.id) }));

  it('cycles the playable courses in catalog order', () => {
    // as shipped before the three new courses opened: past the three locked cards
    const shipped = catalogWith(['solaris', 'ironvale', 'synesthesia']);
    expect(nextCourse(shipped, 'solaris')).toBe('ironvale');
    expect(nextCourse(shipped, 'ironvale')).toBe('synesthesia');
    expect(nextCourse(shipped, 'synesthesia')).toBe('solaris');
    expect(nextCourse(catalogWith(['solaris', 'ironvale']), 'ironvale')).toBe('solaris'); // a locked course is never offered
    // every course open: the walk follows the catalog order and wraps
    const all = catalogWith(TRACKS.map((t) => t.id));
    const walk = ['solaris'];
    for (let i = 0; i < TRACKS.length; i++) walk.push(nextCourse(all, walk[walk.length - 1] as PlayableTrackId));
    expect(walk).toEqual(['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera', 'synesthesia', 'solaris']);
    // one of the new courses open: it sits between Ironvale and Synesthesia
    expect(nextCourse(catalogWith(['solaris', 'ironvale', 'kowloon', 'synesthesia']), 'ironvale')).toBe('kowloon');
    // whatever the catalog says today, the walk lands only on playable courses, in catalog order, and comes back round
    let at: PlayableTrackId = 'solaris';
    const seen: string[] = [];
    do { at = nextCourse(TRACKS, at); seen.push(at); } while (at !== 'solaris' && seen.length < 8);
    expect(seen).toEqual([...TRACKS.filter((t) => t.playable && t.id !== 'solaris').map((t) => t.id), 'solaris']);
  });
});

describe('dropped files', () => {
  it('never make the browser leave the game, and other drags are left alone', () => {
    const listeners = new Map<string, (e: Event) => void>();
    installAudioDropGuard({ addEventListener: (type, fn) => { listeners.set(type, fn); } });
    for (const type of ['dragover', 'drop']) {
      const file = { dataTransfer: { types: ['Files'] }, preventDefault: vi.fn() };
      const text = { dataTransfer: { types: ['text/plain'] }, preventDefault: vi.fn() };
      listeners.get(type)!(file as unknown as Event);
      listeners.get(type)!(text as unknown as Event);
      expect(file.preventDefault).toHaveBeenCalledOnce();
      expect(text.preventDefault).not.toHaveBeenCalled();
    }
  });
});

describe('WorldCache and MaterialPool', () => {
  it('keeps a stale course for the menus and rebuilds only the one about to be raced', async () => {
    let quality: QualityPreset = 'high';
    const disposed: string[] = [];
    let builds = 0;
    const cache = new WorldCache({ quality: () => quality }, async (id: PlayableTrackId) => {
      const tag = `${id}@${quality}#${++builds}`;
      return { tag, dispose: () => { disposed.push(tag); } };
    });
    const first = await cache.get('solaris');
    const pending = cache.get('ironvale');
    expect(cache.stale()).toBe(false);
    quality = 'extreme';
    expect(cache.stale()).toBe(true);
    expect(await cache.get('solaris')).toBe(first); // still good as a backdrop
    quality = 'high';
    expect(cache.stale()).toBe(false); // switched back before anything was rebuilt
    quality = 'extreme';
    await cache.evict('ironvale'); // waits for the build in flight
    await pending;
    expect(disposed).toEqual(['ironvale@high#2']);
    expect((await cache.get('ironvale')).tag).toBe('ironvale@extreme#3');
    expect(cache.stale('ironvale')).toBe(false);
    expect(cache.stale('solaris')).toBe(true);
  });

  it('shares one library per texture tier and frees only the unused ones', async () => {
    const disposed: string[] = [];
    const pool = new MaterialPool((q) => ({ q, ready: Promise.resolve(), dispose: () => { disposed.push(q); } }));
    const high = await pool.get('high');
    const ultra = await pool.get('extreme');
    expect(await pool.get('ultra')).toBe(ultra);
    expect(pool.size).toBe(2);
    pool.prune('extreme', new Set([high]));
    expect(disposed).toEqual([]);
    pool.prune('extreme', new Set([ultra]));
    expect(disposed).toEqual(['high']);
    pool.prune('high', new Set()); // nothing in use: all but the current tier go
    expect(pool.size).toBe(0);
  });
});

describe('course water options', () => {
  it('only the trip course gets the trip water, on the one shared set of uniforms', () => {
    const uniforms = new TripUniforms();
    for (const id of ['solaris', 'ironvale', ...NEW_COURSE_IDS] as const) {
      const trip = tripSpecOf(TRACK_BY_ID[id], getTrackLayout(id));
      expect(trip).toBeNull();
      expect(tripWaterOptions(trip, uniforms)).toEqual({});
    }
    const trip = tripSpecOf(TRACK_BY_ID.synesthesia, getTrackLayout('synesthesia'))!;
    const options = tripWaterOptions(trip, uniforms);
    expect(options.surfaceStyle).toBe('trip');
    expect(options.tripWater!.uniforms).toBe(uniforms);
    expect(options.tripWater!.zones).toBe(trip.zones);
  });
});

describe('lens water', () => {
  const run = (rules: LensRules): number[] => {
    const bus = new EventBus();
    const taken: number[] = [];
    const stage = {
      camera: { position: { x: 0, y: 0, z: 0 } }, active: null,
      pipeline: { addLensWater: (a: number) => { taken.push(a); } },
    } as unknown as Stage;
    bindEffects(bus, stage, () => true, () => rules);
    const at = { x: 1, y: 0, z: 0 };
    // what physics emits at a catastrophe impact: the event, then its tagged splash for audio
    bus.emit('catastrophe', -1, 1, at, 0, 0, 'The Drop');
    bus.emit('splash', -1, 20, at, -1, 1);
    return taken;
  };

  it('takes a catastrophe impact once', () => {
    const taken = run({ trip: false, reduce: false });
    expect(taken).toHaveLength(1);
    expect(taken[0]).toBeCloseTo(0.9, 1);
  });

  it('is capped on the trip course only', () => {
    expect(run({ trip: true, reduce: false })[0]).toBeLessThanOrEqual(0.25);
    expect(run({ trip: true, reduce: true })).toEqual([]);
    expect(lensAmount(0.7, { trip: true, reduce: true })).toBe(0.35);
    expect(lensAmount(0.7, { trip: true, reduce: false })).toBe(0.7);
    expect(lensAmount(0.7, { trip: false, reduce: true })).toBe(0.7);
    expect(catastropheDrench({ trip: false, reduce: true })).toBe(0.9);
  });
});

describe('TripDirector', () => {
  const fakeAudio = () => {
    const reactive = new AudioReactive();
    let status: AudioSourceStatus = { ...BUILTIN_STATUS };
    const muted: boolean[] = [];
    const audio: TripAudio = {
      ready: false, context: null,
      readReactive: (dt, t) => reactive.update(dt, t, false),
      sourceStatus: () => status,
      setMusicMuted: (m) => { muted.push(m); },
    };
    return { audio, muted, say: (notice: string) => { status = { ...status, notice, version: status.version + 1 }; } };
  };
  const layout = getTrackLayout('synesthesia');
  const tick: TripTick = { time: 0, running: true, boosting: false, focus: null, dropAt: -1 };

  it('stays neutral off the trip course', () => {
    const director = new TripDirector(fakeAudio().audio);
    director.ignite();
    director.drop();
    for (let i = 0; i < 120; i++) director.update(1 / 60, { ...tick, time: i / 60, boosting: true });
    expect(director.active).toBe(false);
    expect(director.governor.out).toEqual(NEUTRAL_TRIP_EFFECTS);
    expect(director.takeNotice()).toBeNull();
  });

  it('swells at most once a beat, follows the zones, and releases to neutral on pause without a snap', () => {
    const director = new TripDirector(fakeAudio().audio);
    director.setCourse(layout.trip!, 5164);
    director.setIntensity(1);
    const focus = { branch: 0, s: 300, u: 0, mainS: 300 };
    let onsets = 0;
    let pulse = 0;
    let t = 0;
    for (let i = 0; i < 60 * 8; i++, t += 1 / 60) {
      director.update(1 / 60, { ...tick, time: t, focus });
      const now = director.governor.out.pulse;
      if (now > 0 && pulse === 0) onsets++;
      pulse = now;
    }
    // 8 s of the 150 BPM song is 20 beats
    expect(onsets).toBeGreaterThanOrEqual(3);
    expect(onsets).toBeLessThanOrEqual(20);
    expect(director.frame.zone[0]).toBe(1);
    const cathedral = layout.trip!.zones.find((z) => z.key === 'cathedral')!.s0 + 200;
    director.update(1 / 60, { ...tick, time: t, focus: { ...focus, s: cathedral, mainS: cathedral } });
    expect(director.frame.zone[2]).toBe(1);
    expect(director.uniforms.uZone.value.z).toBe(1);

    for (let i = 0; i < 60; i++) director.update(1 / 60, { ...tick, time: t, boosting: true });
    expect(director.frame.boost).toBeCloseTo(1, 5);
    director.release();
    director.update(1 / 60, { ...tick, time: t, running: false });
    expect(director.frame.boost).toBeGreaterThan(0.9); // eases, does not snap
    for (let i = 0; i < 600; i++) director.update(1 / 60, { ...tick, time: t, running: false });
    const out = director.governor.out;
    expect(out.pulse).toBe(0);
    expect(out.bloomGain).toBe(0);
    expect(out.foldMix).toBe(0);
  });

  it('gives the HUD one stable status object and each audio notice once', () => {
    const fake = fakeAudio();
    const director = new TripDirector(fake.audio);
    director.setCourse(layout.trip!, 5164);
    const status = director.hudSource.status();
    expect(status).toMatchObject({ source: 'builtin', muted: false, locked: true });
    director.toggleMute();
    expect(director.hudSource.status()).toBe(status);
    expect(status.muted).toBe(true);
    expect(fake.muted).toEqual([true]);
    expect(director.hudSource.bands).toBe(director.frame.bands);
    director.takeNotice();
    fake.say('That file could not be played.');
    expect(director.takeNotice()).toBe('That file could not be played.');
    expect(director.takeNotice()).toBeNull();
  });

  it('adds nothing to the camera: no extra boost FOV and no roll anywhere, tube included', () => {
    expect(TRIP_BOOST_FOV_DEG).toBe(0);
    for (let s = 0; s < 5164; s += 1) expect(tubeRollDeg(0, s)).toBe(0);
    expect(tubeRollDeg(2, 4100)).toBe(0);
  });

  it('keeps no screen record at any Trip Intensity: what it drives is the world', () => {
    for (const intensity of [0, 0.65, 1]) {
      const director = new TripDirector(fakeAudio().audio);
      director.setCourse(layout.trip!, 5164);
      director.setIntensity(intensity);
      const focus = { branch: 0, s: 4620, u: 0, mainS: 4620 };
      for (let i = 0; i < 240; i++) director.update(1 / 60, { ...tick, time: i / 60, focus, boosting: true });
      expect(director.governor.out).not.toHaveProperty('screen');
      expect(director.uniforms).not.toHaveProperty('screen');
      expect(director.uniforms.uIntensity.value).toBe(intensity);
      expect(director.uniforms.course.focusMainS).toBe(4620);
    }
  });
});
