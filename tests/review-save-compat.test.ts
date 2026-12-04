/**
 * Review (part 2b): a player who updates keeps what they earned. Saves shaped exactly like the ones v0.1.0, v0.2.0 and
 * v0.3.0 wrote (their SettingsStore.save() output, read from the tags) load in this version without a throw, keep their
 * settings, best times, medals, unlocks and found routes, and a damaged or future save never stops the game starting.
 */
import { describe, expect, it } from 'vitest';
import { SettingsStore, SECRET_TOTALS, recordKey, type StorageLike } from '../src/core/SettingsStore';
import {
  ITINERARIES, LEGACY_ITINERARIES, FULL_ITINERARIES, fullTourOpen, isTourFromOlderList, itineraryKey, loadChampionship,
  startChampionship,
} from '../src/game/Championship';
import { hashSeed } from '../src/game/config';
import { RIVALS } from '../src/game/rivals';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACKS } from '../src/tracks/trackCatalog';
import type { BoatClass, EventMode, PlayableTrackId, RaceResults } from '../src/core/types';

const KEY = 'stormwake.save.v1';

function disk(raw: string | null): StorageLike & { written: string | null } {
  const s = {
    written: raw,
    getItem: (k: string): string | null => (k === KEY ? s.written : null),
    setItem: (_k: string, v: string): void => { s.written = v; },
  };
  return s;
}
const open = (save: unknown): { store: SettingsStore; disk: ReturnType<typeof disk> } => {
  const d = disk(JSON.stringify(save));
  return { store: new SettingsStore(d), disk: d };
};

const roundSeed = (seed: number, round: number): number => hashSeed('stormwake-round', seed, round);

/** A tour as v0.3.0 serialized it: no `it` key, the two-course list. `done` rounds played, points as handed out. */
function v030Tour(cls: BoatClass, done: number, points: number[]): string {
  const seed = 123456789;
  return JSON.stringify({
    v: 1, cls, boat: cls === 'novice' ? 'valkyrie' : cls === 'pro' ? 'barracuda' : 'kraken', livery: 1, gold: false, seed,
    seeds: Array.from({ length: done }, (_, i) => roundSeed(seed, i)), points,
  });
}
const PILOTS = RIVALS.length + 1;
const pointsAfter = (rounds: number): number[] => {
  const p = new Array<number>(PILOTS).fill(0);
  for (let r = 0; r < rounds; r++) for (let i = 0; i < PILOTS; i++) p[i]! += [12, 9, 7, 5, 4, 3, 2, 1, 0, 0, 0, 0][(i + r) % PILOTS]!;
  return p;
};

// ───────────────────────────── the saves of each release ─────────────────────────────

/** v0.1.0 (commit 7ff9b3d): settings, records, unlocks, championship. Quality 'ultra' existed, 'extreme' did not. */
const SAVE_V010 = {
  settings: {
    quality: 'ultra', resolutionScale: 0.85, showTelemetry: true,
    volumes: { master: 0.5, sfx: 0.7, engine: 0.6, music: 0.4, announcer: 1 },
    checkpointTimer: false, rumble: false, cameraMode: 2,
  },
  records: {
    'solaris:arcade': { bestLap: 79.5, bestTotal: 241.2, medal: 'silver' },
    'solaris:slalom': { bestLap: 61.1, bestTotal: 61.1, medal: 'gold' },
    'ironvale:arcade': { bestLap: 83.25, bestTotal: 252.9, medal: 'bronze' },
    'ironvale:gauntlet': { bestLap: 70, bestTotal: 70, medal: null },
  },
  unlocks: { phantom: true, goldLivery: true },
  championship: null,
};

/** v0.2.0: adds the multiplayer prefs and the trip / flashing settings; Synesthesia Rapids exists (records unversioned). */
const SAVE_V020 = {
  settings: {
    ...SAVE_V010.settings, quality: 'medium', tripIntensity: 1, reduceFlashing: 'auto', tripScale: 2,
  },
  records: {
    ...SAVE_V010.records,
    'synesthesia:arcade': { bestLap: 92, bestTotal: 280, medal: 'bronze' },
  },
  unlocks: { phantom: false, goldLivery: false },
  championship: v030Tour('pro', 2, pointsAfter(2)),
  multiplayer: { name: 'Rich', address: '192.168.1.20:24565' },
};

/** v0.3.0: adds the lobby preference, the record version of Synesthesia (@2) and found hidden routes. */
const SAVE_V030 = {
  settings: { ...SAVE_V020.settings, quality: 'low', tripIntensity: 0.4, reduceFlashing: true, tripScale: 2 },
  records: {
    ...SAVE_V010.records,
    'synesthesia:arcade': { bestLap: 92, bestTotal: 280, medal: 'bronze' },
    'synesthesia@2:arcade': { bestLap: 101.5, bestTotal: 301, medal: 'gold' },
  },
  unlocks: { phantom: true, goldLivery: true },
  championship: null,
  multiplayer: { name: 'Rich', address: '192.168.1.20:24565', lobby: 'wss://lobby.example.com', mode: 'quick' },
  secrets: { synesthesia: ['rabbit-hole', 'mirror-world', 'lotus-crown'] },
};

describe('saves written by v0.1.0, v0.2.0 and v0.3.0', () => {
  it('v0.1.0: settings, times, medals and unlocks all come through', () => {
    const { store } = open(SAVE_V010);
    expect(store.settings).toMatchObject({
      resolutionScale: 0.85, showTelemetry: true, checkpointTimer: false, rumble: false, cameraMode: 2,
      volumes: { master: 0.5, sfx: 0.7, engine: 0.6, music: 0.4, announcer: 1 },
    });
    expect(store.settings.quality).toBe('high'); // the startup rule: ULTRA starts as HIGH PERFORMANCE
    expect(store.record('solaris', 'arcade')).toEqual({ bestLap: 79.5, bestTotal: 241.2, medal: 'silver' });
    expect(store.record('solaris', 'slalom')).toEqual({ bestLap: 61.1, bestTotal: 61.1, medal: 'gold' });
    expect(store.record('ironvale', 'arcade')).toEqual({ bestLap: 83.25, bestTotal: 252.9, medal: 'bronze' });
    expect(store.record('ironvale', 'gauntlet').bestTotal).toBe(70);
    expect(store.unlocks).toEqual({ phantom: true, goldLivery: true });
    expect(store.championship).toBeNull();
    // everything this version added reads as its default
    expect(store.settings.touchSize).toBe(1);
    expect(store.settings.touchAutoThrottle).toBe(true);
    expect(store.settings.tripIntensity).toBeGreaterThan(0);
    expect(store.settings.reduceFlashing).toBe(false);
    expect(store.multiplayer).toEqual({ name: '', address: '', lobby: '', mode: '' });
    for (const id of TRACKS.map((t) => t.id)) expect(store.secretsFound(id as PlayableTrackId)).toEqual([]);
  });

  it('v0.2.0: also keeps the multiplayer name and address, a saved medium quality and the flashing choice', () => {
    const { store } = open(SAVE_V020);
    expect(store.settings.quality).toBe('medium');
    expect(store.settings.reduceFlashing).toBe('auto');
    expect(store.settings.tripIntensity).toBe(1); // marked as the world-only scale
    expect(store.multiplayer).toEqual({ name: 'Rich', address: '192.168.1.20:24565', lobby: '', mode: '' });
    expect(store.record('solaris', 'arcade').medal).toBe('silver');
    expect(store.unlocks).toEqual({ phantom: false, goldLivery: false });
    // Synesthesia was reshaped in v0.3.0: its v0.2.0 time is not carried over, and is left in the save untouched
    expect(store.record('synesthesia', 'arcade')).toEqual({ bestLap: 0, bestTotal: 0, medal: null });
    store.submitRecord('synesthesia', 'arcade', 100, 300, 'silver');
    expect(JSON.parse(open(SAVE_V020).disk.written!).records['synesthesia:arcade'].bestTotal).toBe(280);
  });

  it('v0.3.0: found hidden routes, Synesthesia\'s current times and the lobby choice come through', () => {
    const { store, disk: d } = open(SAVE_V030);
    expect(store.settings.quality).toBe('low');
    expect(store.settings.reduceFlashing).toBe(true);
    expect(store.settings.tripIntensity).toBe(0.4);
    expect(store.multiplayer).toEqual({ name: 'Rich', address: '192.168.1.20:24565', lobby: 'wss://lobby.example.com', mode: 'quick' });
    expect(store.secretsFound('synesthesia')).toEqual(['rabbit-hole', 'mirror-world', 'lotus-crown']);
    expect(store.secretTotal('synesthesia')).toBe(10);
    expect(store.record('synesthesia', 'arcade')).toEqual({ bestLap: 101.5, bestTotal: 301, medal: 'gold' });
    expect(recordKey('synesthesia', 'arcade')).toBe('synesthesia@2:arcade');
    // a new save of anything keeps all of it, the old unread record included
    store.update({ rumble: true });
    const out = JSON.parse(d.written!);
    expect(out.secrets).toEqual({ synesthesia: ['rabbit-hole', 'mirror-world', 'lotus-crown'] });
    expect(out.records['synesthesia:arcade'].bestTotal).toBe(280);
    expect(out.records['synesthesia@2:arcade'].bestTotal).toBe(301);
    expect(out.unlocks).toEqual({ phantom: true, goldLivery: true });
  });

  it('the courses added in v0.4.0 start empty on an old profile and take new times and routes', () => {
    const { store } = open(SAVE_V030);
    for (const id of ['frostmaw', 'kowloon', 'caldera'] as const) {
      for (const mode of ['arcade', 'slalom', 'gauntlet'] as EventMode[]) {
        expect(store.record(id, mode), `${id} ${mode}`).toEqual({ bestLap: 0, bestTotal: 0, medal: null });
        expect(recordKey(id, mode)).toBe(`${id}:${mode}`);
      }
      expect(store.secretsFound(id)).toEqual([]);
      expect(store.secretTotal(id)).toBe(SECRET_TOTALS[id]);
      expect(store.secretTotal(id)).toBeGreaterThan(0);
      expect(store.submitRecord(id, 'arcade', 90, 270, 'gold')).toEqual({ newLap: true, newTotal: true });
    }
    // and the courses that were there keep their times
    expect(store.record('solaris', 'arcade').bestTotal).toBe(241.2);
  });

  it('the hidden routes a v0.3.0 save names are routes Synesthesia still has', () => {
    const layout = getTrackLayout('synesthesia');
    expect(layout.secretCount).toBe(SECRET_TOTALS.synesthesia);
    // the nine route ids v0.3.0 shipped (ride/routes.ts): every one is still a route of the course
    const ids = new Set(layout.branches.flatMap((b) => (b.secret ? [b.secret.id] : [])));
    for (const id of [
      'rabbit-hole', 'lava-lamp-grotto', 'third-eye', 'mobius-underside', 'heart-chamber', 'pearl', 'mirror-world',
      'organ-pipes', 'lotus-crown',
    ]) expect(ids.has(id), id).toBe(true);
  });

  it('a save from any version round-trips: reading what it wrote gives the same game', () => {
    for (const save of [SAVE_V010, SAVE_V020, SAVE_V030]) {
      const a = open(save);
      a.store.update({ cameraMode: 1 }); // forces a write in this version's shape
      const b = new SettingsStore(disk(a.disk.written));
      expect(b.settings).toEqual(a.store.settings);
      expect(b.unlocks).toEqual(a.store.unlocks);
      expect(b.multiplayer).toEqual(a.store.multiplayer);
      expect(b.championship).toBe(a.store.championship);
      for (const id of ['solaris', 'ironvale', 'synesthesia'] as const) {
        for (const mode of ['arcade', 'slalom', 'gauntlet'] as EventMode[]) expect(b.record(id, mode)).toEqual(a.store.record(id, mode));
      }
    }
  });
});

describe('a damaged, partial or newer save never stops the game starting', () => {
  it('a save from a newer release with fields and tracks this one does not know keeps what it can read', () => {
    const { store, disk: d } = open({
      settings: { ...SAVE_V030.settings, someFutureSetting: { a: 1 }, touchSize: 1.3, quality: 'warp', phoneDefaults: true },
      records: { ...SAVE_V030.records, 'harbor:arcade': { bestLap: 50, bestTotal: 150, medal: 'gold' }, 'harbor@3:slalom': 'junk' },
      unlocks: { phantom: true, goldLivery: true, golden: true },
      championship: '{"v":2,"future":true}',
      multiplayer: { name: 'Rich', mode: 'spectate', region: 'eu' },
      secrets: { synesthesia: ['rabbit-hole', 7, null, 'rabbit-hole', 'x'.repeat(200)], harbor: ['dock'], '__proto__': ['pwn'], 'Bad Key': ['a'] },
      brandNewTopLevel: [1, 2, 3],
    });
    expect(store.settings.quality).toBe('high'); // an unknown preset reads as the default
    expect(store.settings.touchSize).toBe(1.3);
    expect((store.settings as unknown as Record<string, unknown>).someFutureSetting).toEqual({ a: 1 });
    expect(store.record('solaris', 'arcade').medal).toBe('silver');
    expect(store.unlocks).toEqual({ phantom: true, goldLivery: true });
    expect(store.multiplayer.mode).toBe('');
    expect(store.secretsFound('synesthesia')).toEqual(['rabbit-hole', 'x'.repeat(48)]);
    expect(({} as Record<string, unknown>).pwn).toBeUndefined();
    expect(loadChampionship(store.championship!)).toBeNull(); // a foreign tour version is dropped, not a crash
    expect(() => store.submitRecord('solaris', 'arcade', 70, 200, 'gold')).not.toThrow();
    expect(JSON.parse(d.written!).records['harbor:arcade'].bestTotal).toBe(150); // a record it cannot show is kept
  });

  it('partial saves: any one block missing leaves the rest', () => {
    for (const drop of ['settings', 'records', 'unlocks', 'championship', 'multiplayer', 'secrets'] as const) {
      const save: Record<string, unknown> = { ...SAVE_V030 };
      delete save[drop];
      const { store } = open(save);
      expect(store.settings.volumes.master).toBeGreaterThan(0);
      if (drop !== 'records') expect(store.record('solaris', 'arcade').medal).toBe('silver');
      if (drop !== 'unlocks') expect(store.unlocks.phantom).toBe(true);
      if (drop !== 'secrets') expect(store.secretsFound('synesthesia')).toHaveLength(3);
      if (drop !== 'settings') expect(store.settings.quality).toBe('low');
    }
  });

  it('truncated, empty and non-JSON saves start a clean profile without throwing', () => {
    const good = JSON.stringify(SAVE_V030);
    for (const raw of [good.slice(0, good.length >> 1), '', '{', 'undefined', '\u0000\u0000', '{"settings":', '[]', 'true']) {
      let store: SettingsStore | null = null;
      expect(() => { store = new SettingsStore(disk(raw)); }, raw.slice(0, 20)).not.toThrow();
      expect(store!.unlocks).toEqual({ phantom: false, goldLivery: false });
      expect(store!.record('solaris', 'arcade')).toEqual({ bestLap: 0, bestTotal: 0, medal: null });
      expect(() => store!.submitRecord('solaris', 'arcade', 80, 250, 'bronze')).not.toThrow();
    }
  });

  it('a storage that throws on read or on write does not stop the game (private browsing, quota)', () => {
    const reading: StorageLike = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => undefined };
    const writing: StorageLike = { getItem: () => JSON.stringify(SAVE_V030), setItem: () => { throw new Error('QuotaExceededError'); } };
    const a = new SettingsStore(reading);
    expect(() => { a.update({ rumble: false }); a.submitRecord('solaris', 'arcade', 80, 250, 'gold'); }).not.toThrow();
    expect(a.record('solaris', 'arcade').medal).toBe('gold'); // this session still has it
    const b = new SettingsStore(writing);
    expect(b.secretsFound('synesthesia')).toHaveLength(3);
    expect(() => b.discoverSecret('synesthesia', 'pearl')).not.toThrow();
    expect(b.secretsFound('synesthesia')).toHaveLength(4);
  });
});

// ───────────────────────────── the championship ─────────────────────────────

describe('a tour saved by an older version', () => {
  const dropped = (cls: BoatClass, done: number): string => v030Tour(cls, done, pointsAfter(done));

  it('the tour in force is the five-course one, and a tour begun on the two-course list does not carry on over it', () => {
    expect(fullTourOpen()).toBe(true);
    expect(ITINERARIES).toBe(FULL_ITINERARIES);
    for (const cls of ['novice', 'pro', 'expert'] as const) {
      expect(loadChampionship(dropped(cls, 1)), cls).toBeNull();
      expect(loadChampionship(dropped(cls, 0)), cls).toBeNull();
    }
  });

  it('but the player is told: an intact unfinished older tour is named, nothing else is', () => {
    for (const cls of ['novice', 'pro', 'expert'] as const) {
      expect(isTourFromOlderList(dropped(cls, 2)), cls).toBe(true);
      expect(isTourFromOlderList(dropped(cls, 0)), `${cls} with no round played`).toBe(false);
    }
    // a tour of today's list, garbage, a foreign version and a tour naming some other list are not "older"
    const now = startChampionship('pro', 'barracuda', 1, false, 5);
    const results = { config: { ...now.nextConfig()!, mode: now.nextConfig()!.mode }, standings: [], position: 1, medal: null, failed: true, totalTime: 0 } as unknown as RaceResults;
    now.record(results);
    expect(loadChampionship(now.serialize())).not.toBeNull();
    expect(isTourFromOlderList(now.serialize())).toBe(false);
    for (const raw of ['', '{', 'null', '[]', '{"v":2}', '{"v":1,"cls":"champ"}', JSON.stringify({ ...JSON.parse(dropped('pro', 2)), it: 'solaris:arcade' })]) {
      expect(isTourFromOlderList(raw), raw).toBe(false);
    }
    // the legacy list was named in the saves of tours begun on it once the key existed
    const named = JSON.parse(dropped('novice', 1));
    named.it = itineraryKey(LEGACY_ITINERARIES.novice);
    expect(isTourFromOlderList(JSON.stringify(named))).toBe(true);
  });

  it('the dropped tour does not take the rest of the save with it, and a new tour replaces it', () => {
    const { store, disk: d } = open({ ...SAVE_V030, championship: dropped('pro', 3) });
    expect(store.championship).toBe(dropped('pro', 3)); // kept as is until the player starts another
    expect(store.record('solaris', 'arcade').medal).toBe('silver');
    expect(store.unlocks.phantom).toBe(true);
    const fresh = startChampionship('pro', 'barracuda', 1, false, 77);
    store.saveChampionship(fresh.serialize());
    const again = new SettingsStore(disk(d.written));
    expect(loadChampionship(again.championship!)).not.toBeNull();
    expect(again.record('solaris', 'arcade').medal).toBe('silver');
  });

  it('every tour a class can start today loads back after a save, at every round', () => {
    for (const cls of ['novice', 'pro', 'expert'] as const) {
      const c = startChampionship(cls, 'valkyrie', 0, false, 4242);
      expect(loadChampionship(c.serialize())).not.toBeNull();
      expect(c.view().rounds).toBe(FULL_ITINERARIES[cls].length);
    }
  });
});
