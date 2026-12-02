/**
 * Loading a damaged or hand-edited save (valid JSON, bad values) must still give a game that starts (spec 11.4:
 * zero uncaught exceptions). Every field that fails its check falls back to its default; good fields survive.
 */
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three/webgpu';
import {
  DEFAULT_TRIP_INTENSITY, SettingsStore, resolveReduceFlashing, type Settings, type StorageLike,
} from '../src/core/SettingsStore';
import { createVFXSystem } from '../src/rendering/GPUVFXSystem';

const KEY = 'stormwake.save.v1';

function storage(save: unknown, raw = JSON.stringify(save)): StorageLike & { written: string } {
  const s = {
    written: raw,
    getItem: (k: string): string | null => (k === KEY ? s.written : null),
    setItem: (_k: string, v: string): void => { s.written = v; },
  };
  return s;
}
const load = (save: unknown): SettingsStore => new SettingsStore(storage(save));
const DEFAULTS: Settings = new SettingsStore(storage(null)).settings;
const loadSettings = (patch: Record<string, unknown>): Settings => load({ settings: patch }).settings;
/** The first thing at boot that is built from the saved preset and throws on an unknown one. */
const bootVfx = (settings: Settings): void => {
  const renderer = { backend: { isWebGPUBackend: true } } as unknown as THREE.WebGPURenderer;
  createVFXSystem(renderer, settings.quality).dispose();
};

describe('a save with bad setting values', () => {
  it('still boots: an unknown quality preset falls back to the default instead of crashing the VFX build', () => {
    for (const quality of ['max', 'HIGH', 'toString', '', 3, null, {}]) {
      const s = loadSettings({ quality });
      expect(s.quality, JSON.stringify(quality)).toBe(DEFAULTS.quality);
      expect(() => bootVfx(s), JSON.stringify(quality)).not.toThrow();
    }
    for (const quality of ['medium', 'low']) expect(loadSettings({ quality }).quality).toBe(quality);
    // the game starts on HIGH PERFORMANCE on every launch
    for (const quality of ['extreme', 'ultra', 'high']) expect(loadSettings({ quality }).quality, quality).toBe('high');
  });

  it('HIGH QUALITY lasts for the session; what is written follows the startup rule', () => {
    const disk = storage(null, 'null');
    const store = new SettingsStore(disk);
    store.update({ quality: 'extreme' });
    expect(store.settings.quality).toBe('extreme');
    store.saveChampionship(null); // any later save must not leak it either
    expect(JSON.parse(disk.written).settings.quality).toBe('high');
    store.update({ quality: 'medium' });
    expect(JSON.parse(disk.written).settings.quality).toBe('medium');
    expect(new SettingsStore(storage(null, disk.written)).settings.quality).toBe('medium');
  });

  it('Trip Intensity is clamped to 0..1; Reduce Flashing is "auto" or a real boolean', () => {
    expect([DEFAULTS.tripIntensity, DEFAULTS.reduceFlashing]).toEqual([DEFAULT_TRIP_INTENSITY, false]);
    const world = (v: unknown): number => loadSettings({ tripScale: 2, tripIntensity: v }).tripIntensity;
    for (const bad of ['1', null, true, {}]) expect(world(bad)).toBe(DEFAULT_TRIP_INTENSITY);
    expect(world(7)).toBe(1);
    expect(world(-1)).toBe(0);
    expect(world(0.2)).toBe(0.2);
    for (const bad of ['on', 1, null]) expect(loadSettings({ reduceFlashing: bad }).reduceFlashing).toBe(false);
    for (const good of [true, false, 'auto']) expect(loadSettings({ reduceFlashing: good }).reduceFlashing).toBe(good);
  });

  it('does not carry over a Trip Intensity saved when it meant a screen effect; a new choice is kept', () => {
    // saves written before the slider meant "the world only" have no scale mark: they held the old maximum default
    expect(loadSettings({ tripIntensity: 1 }).tripIntensity).toBe(DEFAULT_TRIP_INTENSITY);
    const disk = storage({ settings: { tripIntensity: 1 } });
    const store = new SettingsStore(disk);
    store.update({ tripIntensity: 1 });
    expect(new SettingsStore(storage(null, disk.written)).settings.tripIntensity).toBe(1);
    expect('tripScale' in new SettingsStore(storage(null, disk.written)).settings).toBe(false);
  });

  it('"auto" follows the reduced-motion query; a choice overrides it', () => {
    const asked: string[] = [];
    const yes = (q: string): boolean => (asked.push(q), true);
    expect(resolveReduceFlashing('auto', yes)).toBe(true);
    expect(asked).toEqual(['(prefers-reduced-motion: reduce)']);
    expect(resolveReduceFlashing(false, yes)).toBe(false);
    expect(resolveReduceFlashing(true, () => false)).toBe(true);
    expect(resolveReduceFlashing('auto')).toBe(false); // no matchMedia in Node
  });

  it('remembers the multiplayer name, addresses and tab, and nothing else', () => {
    const none = { name: '', address: '', lobby: '', mode: '' };
    const disk = storage(null, 'null');
    const store = new SettingsStore(disk);
    expect(store.multiplayer).toEqual(none);
    store.saveMultiplayer({ name: 'Rich' });
    store.saveMultiplayer({ address: '192.168.1.20:24565', code: 'SECRET12', hostKey: 'k' } as never);
    expect(store.multiplayer).toEqual({ ...none, name: 'Rich', address: '192.168.1.20:24565' });
    store.saveMultiplayer({ lobby: 'wss://lobby.example.com', mode: 'quick' });
    store.saveMultiplayer({ name: 'Rich' }); // the rest stays
    expect(store.multiplayer)
      .toEqual({ name: 'Rich', address: '192.168.1.20:24565', lobby: 'wss://lobby.example.com', mode: 'quick' });
    store.saveMultiplayer({ lobby: '' }); // cleared: the built-in server again
    expect(store.multiplayer.lobby).toBe('');
    expect(disk.written).not.toContain('SECRET12');
    expect(new SettingsStore(storage(null, disk.written)).multiplayer).toEqual(store.multiplayer);
    expect(load({ multiplayer: { name: 7, address: 'a'.repeat(500), lobby: 'b'.repeat(500), mode: 'spectate' } })
      .multiplayer).toEqual({ ...none, address: 'a'.repeat(128), lobby: 'b'.repeat(128) });
    // a save written by v0.2.0
    expect(load({ multiplayer: { name: 'Rich', address: 'a' } }).multiplayer)
      .toEqual({ ...none, name: 'Rich', address: 'a' });
    expect(load({ multiplayer: 'x' }).multiplayer).toEqual(none);
  });

  it('resolution scale: a finite number is clamped to 0.6..1.25, anything else is the default', () => {
    for (const bad of ['x', '1.1', null, true, [], {}]) {
      expect(loadSettings({ resolutionScale: bad }).resolutionScale, JSON.stringify(bad)).toBe(1);
    }
    expect(load(null).settings.resolutionScale).toBe(1);
    // JSON has no Infinity literal, but an oversized number parses to it
    expect(new SettingsStore(storage(null, '{"settings":{"resolutionScale":1e999}}')).settings.resolutionScale).toBe(1);
    expect(loadSettings({ resolutionScale: 0.1 }).resolutionScale).toBe(0.6);
    expect(loadSettings({ resolutionScale: 9 }).resolutionScale).toBe(1.25);
    expect(loadSettings({ resolutionScale: 0.85 }).resolutionScale).toBe(0.85);
  });

  it('volumes: each must be a finite number within 0..1, checked one by one', () => {
    const v = loadSettings({ volumes: { master: 0, sfx: 1, engine: 80, music: 'loud', announcer: -0.5 } }).volumes;
    expect(v).toEqual({ ...DEFAULTS.volumes, master: 0, sfx: 1 });
    for (const bad of [null, 'quiet', 7, [0.1]]) {
      expect(loadSettings({ volumes: bad }).volumes, JSON.stringify(bad)).toEqual(DEFAULTS.volumes);
    }
  });

  it('camera mode is an integer 0..2 and the switches are real booleans', () => {
    for (const bad of [3, -1, 1.5, '1', null, true]) {
      expect(loadSettings({ cameraMode: bad }).cameraMode, JSON.stringify(bad)).toBe(0);
    }
    expect(loadSettings({ cameraMode: 2 }).cameraMode).toBe(2);
    const bad = loadSettings({ showTelemetry: 'false', checkpointTimer: 0, rumble: null });
    expect([bad.showTelemetry, bad.checkpointTimer, bad.rumble])
      .toEqual([DEFAULTS.showTelemetry, DEFAULTS.checkpointTimer, DEFAULTS.rumble]);
    const good = loadSettings({ showTelemetry: true, checkpointTimer: false, rumble: false });
    expect([good.showTelemetry, good.checkpointTimer, good.rumble]).toEqual([true, false, false]);
  });

  it('one bad field costs only itself', () => {
    const s = loadSettings({ quality: 'max', resolutionScale: 0.75, cameraMode: 1, rumble: false });
    expect(s).toEqual({ ...DEFAULTS, resolutionScale: 0.75, cameraMode: 1, rumble: false });
  });

  it('a settings block that is not an object at all is ignored', () => {
    for (const settings of ['high', 5, true, ['low'], null]) {
      expect(load({ settings }).settings, JSON.stringify(settings)).toEqual(DEFAULTS);
    }
  });
});

describe('a save with bad records, unlocks or tour data', () => {
  it('records that are not a plain object are dropped, so a new result can still be saved', () => {
    for (const records of ['gone', 4, true, [], null]) {
      const store = load({ records });
      expect(store.record('solaris', 'arcade'), JSON.stringify(records)).toEqual({ bestLap: 0, bestTotal: 0, medal: null });
      expect(() => store.submitRecord('solaris', 'arcade', 80, 250, 'gold'), JSON.stringify(records)).not.toThrow();
      expect(store.record('solaris', 'arcade')).toEqual({ bestLap: 80, bestTotal: 250, medal: 'gold' });
    }
  });

  it('each record keeps its good fields; bad times read as "none" and an unknown medal as no medal', () => {
    const store = load({
      records: {
        'solaris:arcade': { bestLap: 'fast', bestTotal: 251.5, medal: 'platinum' },
        'solaris:slalom': { bestLap: -4, bestTotal: null, medal: 'silver' },
        'ironvale:arcade': { bestLap: 79.25, bestTotal: 244, medal: 'bronze' },
        'ironvale:slalom': 'junk',
        'ironvale:gauntlet': null,
      },
    });
    expect(store.record('solaris', 'arcade')).toEqual({ bestLap: 0, bestTotal: 251.5, medal: null });
    expect(store.record('solaris', 'slalom')).toEqual({ bestLap: 0, bestTotal: 0, medal: 'silver' });
    expect(store.record('ironvale', 'arcade')).toEqual({ bestLap: 79.25, bestTotal: 244, medal: 'bronze' });
    expect(store.record('ironvale', 'slalom')).toEqual({ bestLap: 0, bestTotal: 0, medal: null });
    expect(store.record('ironvale', 'gauntlet')).toEqual({ bestLap: 0, bestTotal: 0, medal: null });
    // a corrupt best time must not block a real one from counting as a record
    expect(store.submitRecord('solaris', 'arcade', 81, 260, null)).toEqual({ newLap: true, newTotal: false });
  });

  it('an unlock needs a real true; saved tour data must be a string (the Championship checks its contents)', () => {
    expect(load({ unlocks: { phantom: 'false', goldLivery: 1 } }).unlocks).toEqual({ phantom: false, goldLivery: false });
    expect(load({ unlocks: 'all' }).unlocks).toEqual({ phantom: false, goldLivery: false });
    expect(load({ unlocks: { phantom: true, goldLivery: true } }).unlocks).toEqual({ phantom: true, goldLivery: true });
    expect(load({ championship: { v: 1 } }).championship).toBeNull();
    expect(load({ championship: '{"v":1}' }).championship).toBe('{"v":1}');
  });

  it('whole saves that are not objects start clean', () => {
    for (const raw of ['null', '7', '"save"', '[]', 'not json']) {
      const store = new SettingsStore(storage(null, raw));
      expect(store.settings, raw).toEqual(DEFAULTS);
      expect(store.unlocks, raw).toEqual({ phantom: false, goldLivery: false });
      expect(store.championship, raw).toBeNull();
    }
  });

  it('a good save round-trips exactly, including a setting this version does not know about', () => {
    const first = storage(null, 'null');
    const a = new SettingsStore(first);
    a.update({ quality: 'ultra', resolutionScale: 1.25, cameraMode: 2, rumble: false });
    a.update({ volumes: { master: 0.33, sfx: 0, engine: 1, music: 0.5, announcer: 0.05 } });
    a.submitRecord('ironvale', 'gauntlet', 66.4, 66.4, 'gold');
    a.unlockChampion();
    a.saveChampionship('{"v":1}');
    const b = new SettingsStore(storage(null, first.written));
    expect(b.settings).toEqual({ ...a.settings, quality: 'high' }); // the startup rule
    expect(b.record('ironvale', 'gauntlet')).toEqual({ bestLap: 66.4, bestTotal: 66.4, medal: 'gold' });
    expect(b.unlocks).toEqual(a.unlocks);
    expect(b.championship).toBe('{"v":1}');
    expect((loadSettings({ somethingNewer: 4 }) as unknown as Record<string, unknown>).somethingNewer).toBe(4);
  });
});
