/**
 * The ride's discovery layer (design: change 4 and the record key of change 8; acceptance AC-18 and AC-27).
 *
 *  - the simulation's `secret` event (physics/world/shortcuts.ts)
 *  - the saved ids, the new record key (core/SettingsStore.ts)
 *  - the callout "SECRET FOUND n/10  NAME", saved once per route per profile (ui/hud/partsALogic.ts)
 *  - the chime and the voice (audio/eventRouter.ts)
 *  - the results line (ui/art/resultsLogic.ts)
 *
 * The last describe ties the numbers kept in SettingsStore to the assembled course. It stays red until the layout
 * carries `recordVersion`, `secretCount` and its nine hidden routes (parts 7 and 8).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EventBus, type GameEvent, type GameEventType } from '../src/core/EventBus';
import {
  RECORD_VERSIONS, SECRET_TOTALS, SettingsStore, recordKey, type StorageLike,
} from '../src/core/SettingsStore';
import {
  FIXED_DT, createTrackSample, type AnnouncerCue, type BranchDef, type EventMode, type MusicState, type PlayableTrackId,
  type RaceResults, type TrackLayout,
} from '../src/core/types';
import { EventRouter, SECRET_CALLOUT_PREFIX, type RouterSink } from '../src/audio/eventRouter';
import type { SfxId } from '../src/audio/sfx/types';
import type { BoatDyn, SimContext } from '../src/physics/internal';
import { createRig, FLAT_WAVES } from '../src/physics/testing';
import { createShortcuts } from '../src/physics/world/shortcuts';
import { courseStats } from '../src/ui/art/trackCardInfo';
import { secretsView } from '../src/ui/art/resultsLogic';
import { fakeResults } from '../src/ui/fixtures';
import { createResultsScreen } from '../src/ui/screens/ResultsScreen';
import type { UIContext } from '../src/ui/types';
import {
  MAX_CALLOUT_CHARS, SECRET_CALLOUT_STYLE, SECRET_FOUND, SecretDiscovery, airSecretOf, bindSecretDiscovery, foundCount,
  litPetals, secretFoundText, secretInfos, secretOfBranch, secretTotal,
} from '../src/ui/hud/partsALogic';
import { createTestLayout } from '../src/tracks/testTrack';
import { getTrackLayout } from '../src/tracks/layouts';

// ───────────────────────────── helpers ─────────────────────────────

const KEY = 'stormwake.save.v1';

interface Disk extends StorageLike { written: string | null }
/** An in-memory localStorage holding `save` (or nothing). */
function disk(save: unknown = undefined, raw: string | null = save === undefined ? null : JSON.stringify(save)): Disk {
  const d: Disk = {
    written: raw,
    getItem: (k) => (k === KEY ? d.written : null),
    setItem: (_k, v) => { d.written = v; },
  };
  return d;
}
const saved = (d: Disk): Record<string, unknown> => JSON.parse(d.written ?? 'null') as Record<string, unknown>;

const EMPTY_RECORD = { bestLap: 0, bestTotal: 0, medal: null };

/** The ten finds of the design (section 3), as a layout would name them: nine routes and the air-only one. */
const FINDS = [
  { id: 'rabbit', name: 'The Rabbit Hole', petal: 0 },
  { id: 'grotto', name: 'The Lava Lamp Grotto', petal: 1 },
  { id: 'eye', name: 'The Third Eye', petal: 2 },
  { id: 'underside', name: 'The Mobius Underside', petal: 3 },
  { id: 'heart', name: 'The Heart Chamber', petal: 4 },
  { id: 'pearl', name: 'The Pearl', petal: 5 },
  { id: 'mirror', name: 'The Mirror World', petal: 6 },
  { id: 'organ', name: 'The Organ Pipes', petal: 7 },
  { id: 'bloom', name: 'The Lotus Crown', petal: 8 },
] as const;
const AIR = { id: 'ego', name: "Ego's Third Eye", petal: 9, pickup: 3 } as const;

/** A course with hidden routes on branches 1..9 (and the air-only find on pickup 3), nothing else realistic. */
function secretLayout(over: Partial<TrackLayout> = {}): TrackLayout {
  const base = createTestLayout();
  const route = (i: number): BranchDef => ({
    ...base.branches[1]!, name: FINDS[i]!.name, kind: 'alt',
    secret: { id: FINDS[i]!.id, name: FINDS[i]!.name, petal: FINDS[i]!.petal },
  });
  return {
    ...base, id: 'synesthesia', secretCount: 10, recordVersion: 2,
    branches: [base.branches[0]!, ...FINDS.map((_, i) => route(i))],
    airSecret: AIR,
    ...over,
  } as TrackLayout;
}

/** A bus whose events are recorded as copies (the bus reuses its event objects). */
function record(bus: EventBus, ...types: GameEventType[]): GameEvent[] {
  const out: GameEvent[] = [];
  const fn = (e: GameEvent): void => { out.push({ ...e }); };
  for (const t of types) bus.on(t, fn);
  return out;
}

// ───────────────────────────── the simulation's `secret` event ─────────────────────────────

describe('the `secret` event (physics/world/shortcuts.ts)', () => {
  /** The world-system hook on a hand-made course and hand-moved boats: only the cursor and the position are read. */
  function harness(branches: Partial<BranchDef>[]) {
    const bus = new EventBus();
    const events = record(bus, 'secret', 'shortcut');
    const ctx = { layout: { branches }, bus, ev: { x: 0, y: 0, z: 0 } } as unknown as SimContext;
    const hook = createShortcuts(ctx);
    const boats = [0, 1].map((id) => ({
      id, state: { cursor: { branch: 0 }, position: { x: 10 * id, y: 2, z: -5 } },
    })) as unknown as BoatDyn[];
    /** Hold boat `i` on `branch` for `seconds`. */
    const stay = (i: number, branch: number, seconds: number): void => {
      boats[i]!.state.cursor.branch = branch;
      for (let t = 0; t < Math.round(seconds / FIXED_DT); t++) hook(boats[i]!, FIXED_DT);
    };
    return { events, stay };
  }
  const MAIN: Partial<BranchDef> = { name: 'Main', kind: 'main' };
  const route = (name: string, petal: number, kind: BranchDef['kind'] = 'alt'): Partial<BranchDef> =>
    ({ name, kind, secret: { id: name.toLowerCase(), name, petal } });

  it('fires after 0.6 s on a hidden route with its petal, branch and name; not before', () => {
    const h = harness([MAIN, route('Grotto', 4)]);
    h.stay(0, 1, 0.55);
    expect(h.events).toHaveLength(0);
    h.stay(0, 1, 0.1);
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({ type: 'secret', boat: 0, value: 4, other: 1, text: 'Grotto', x: 0, y: 2, z: -5 });
  });

  it('fires for any kind of branch with a secret record, and never also as a `shortcut`', () => {
    for (const kind of ['alt', 'shortcut', 'main'] as const) {
      const h = harness([MAIN, route('Hidden', 2, kind)]);
      h.stay(0, 1, 2);
      expect(h.events.map((e) => e.type), kind).toEqual(['secret']);
    }
  });

  it('a clip of less than 0.6 s announces nothing', () => {
    const h = harness([MAIN, route('Hidden', 0)]);
    h.stay(0, 1, 0.4);
    h.stay(0, 0, 3);
    expect(h.events).toHaveLength(0);
  });

  it('is once per excursion: staying on the route, or coming back soon, does not repeat it', () => {
    const h = harness([MAIN, route('Hidden', 0)]);
    h.stay(0, 1, 6);
    expect(h.events).toHaveLength(1);
    h.stay(0, 0, 1.0); // a merge flicker: not long enough to count as having left
    h.stay(0, 1, 2);
    expect(h.events).toHaveLength(1);
  });

  it('announces again on the next lap, once the boat has been away for 1.5 s', () => {
    const h = harness([MAIN, route('Hidden', 0)]);
    h.stay(0, 1, 1);
    h.stay(0, 0, 1.6);
    h.stay(0, 1, 1);
    expect(h.events).toHaveLength(2);
  });

  it('a route that hands the boat to a child route and back does not announce the parent twice', () => {
    const h = harness([MAIN, route('Heart', 4), route('Pearl', 5)]);
    h.stay(0, 1, 1); // E
    h.stay(0, 2, 1); // F, inside E
    h.stay(0, 1, 1); // back in E
    h.stay(0, 0, 3);
    expect(h.events.map((e) => [e.text, e.value])).toEqual([['Heart', 4], ['Pearl', 5]]);
    h.stay(0, 1, 1); // next lap
    expect(h.events.map((e) => e.text)).toEqual(['Heart', 'Pearl', 'Heart']);
  });

  it('each boat has its own excursion', () => {
    const h = harness([MAIN, route('Hidden', 0)]);
    h.stay(0, 1, 1);
    h.stay(1, 1, 1);
    expect(h.events.map((e) => e.boat)).toEqual([0, 1]);
  });

  it('leaves the older `shortcut` event as it was: after 0.6 s, again on every visit, nothing for a plain branch', () => {
    const h = harness([MAIN, { name: 'Ledge', kind: 'shortcut' }, { name: 'Side', kind: 'alt' }]);
    h.stay(0, 1, 0.5);
    expect(h.events).toHaveLength(0);
    h.stay(0, 1, 0.3);
    h.stay(0, 1, 3);
    expect(h.events.map((e) => [e.type, e.text])).toEqual([['shortcut', 'Ledge']]);
    h.stay(0, 0, 1);
    h.stay(0, 1, 1);
    expect(h.events).toHaveLength(2);
    h.stay(0, 2, 5);
    h.stay(0, -1, 5); // no branch known
    h.stay(0, 9, 5); // index out of range
    expect(h.events).toHaveLength(2);
  });

  it('works in the real simulation: a boat parked on a hidden route is announced, a plain shortcut still is not a secret', () => {
    const layout = createTestLayout();
    layout.branches = [layout.branches[0]!, { ...layout.branches[1]!, secret: { id: 'ledge', name: 'The Ledge', petal: 3 } }];
    const rig = createRig({ layout, boats: ['valkyrie'] });
    const events = record(rig.bus, 'secret', 'shortcut');
    const b = rig.boats[0]!;
    b.cursor.branch = 1;
    b.cursor.s = 40;
    // the hook reads the cursor the physics just projected: hold the boat on the route's centre line
    const q = rig.spline.sampleAt(1, 40, 0, createTrackSample());
    b.position.set(q.cx, q.y + 0.15, q.cz);
    b.prevPosition.copy(b.position);
    b.frozen = false;
    rig.run(Math.round(0.9 / FIXED_DT));
    expect(b.cursor.branch).toBe(1);
    expect(events.map((e) => e.type)).toEqual(['secret']);
    expect(events[0]).toMatchObject({ boat: 0, value: 3, other: 1, text: 'Ledge' });
  });
});


// ───────────────────────────── the saved record key (AC-27) ─────────────────────────────

describe('records: the new key for this course only (AC-27)', () => {
  const MODES: EventMode[] = ['arcade', 'slalom', 'gauntlet'];

  it('Solaris and Ironvale keep the key they always had, byte for byte', () => {
    for (const track of ['solaris', 'ironvale'] as const) {
      expect(RECORD_VERSIONS[track]).toBeUndefined();
      for (const mode of MODES) expect(recordKey(track, mode)).toBe(`${track}:${mode}`);
    }
  });

  it('Synesthesia saves under `synesthesia@2:<mode>`', () => {
    expect(RECORD_VERSIONS.synesthesia).toBe(2);
    for (const mode of MODES) expect(recordKey('synesthesia', mode)).toBe(`synesthesia@2:${mode}`);
  });

  it('the old Synesthesia record does not appear on the new course, and the other courses keep theirs', () => {
    const old = { bestLap: 61.5, bestTotal: 190.25, medal: 'gold' };
    const d = disk({ records: { 'synesthesia:arcade': old, 'solaris:arcade': old, 'ironvale:slalom': { ...old, medal: 'silver' } } });
    const store = new SettingsStore(d);
    expect(store.record('synesthesia', 'arcade')).toEqual(EMPTY_RECORD);
    expect(store.record('solaris', 'arcade')).toEqual(old);
    expect(store.record('ironvale', 'slalom')).toEqual({ ...old, medal: 'silver' });
    // what the player sees on the track card and the results screen comes through the same lookup
    expect(courseStats(store, 'synesthesia', true, 'arcade')).toEqual({ best: 0, medal: null });
    expect(courseStats(store, 'solaris', true, 'arcade')).toEqual({ best: 190.25, medal: 'gold' });
  });

  it('a new Synesthesia time is saved under the new key and leaves every other key as it was', () => {
    const old = { bestLap: 61.5, bestTotal: 190.25, medal: 'gold' };
    const d = disk({ records: { 'synesthesia:arcade': old, 'solaris:arcade': old } });
    const store = new SettingsStore(d);
    // slower than the old record, yet a first time on the new course: it is a record
    expect(store.submitRecord('synesthesia', 'arcade', 80, 260, 'bronze')).toEqual({ newLap: true, newTotal: true });
    expect(store.record('synesthesia', 'arcade')).toEqual({ bestLap: 80, bestTotal: 260, medal: 'bronze' });
    store.submitRecord('solaris', 'arcade', 70, 200, 'silver'); // slower than 190.25: no record, the medal stays gold
    const records = saved(d).records as Record<string, unknown>;
    expect(Object.keys(records).sort()).toEqual(['solaris:arcade', 'synesthesia:arcade', 'synesthesia@2:arcade']);
    expect(records['synesthesia:arcade']).toEqual(old); // the old record is kept in the save, untouched, never read
    expect(records['solaris:arcade']).toEqual(old);
    expect(new SettingsStore(disk(undefined, d.written)).record('synesthesia', 'arcade').bestTotal).toBe(260);
  });
});

// ───────────────────────────── the saved finds (AC-18) ─────────────────────────────

describe('saved finds (AC-18)', () => {
  it('a find is saved once, under the course, by its stable id, and a reload remembers it', () => {
    const d = disk();
    const store = new SettingsStore(d);
    expect(store.secretsFound('synesthesia')).toEqual([]);
    expect(store.discoverSecret('synesthesia', 'eye')).toEqual({ isNew: true, count: 1 });
    expect(store.discoverSecret('synesthesia', 'eye')).toEqual({ isNew: false, count: 1 });
    expect(store.discoverSecret('synesthesia', 'rabbit')).toEqual({ isNew: true, count: 2 });
    expect((saved(d).secrets as Record<string, string[]>).synesthesia).toEqual(['eye', 'rabbit']);
    expect(new SettingsStore(disk(undefined, d.written)).secretsFound('synesthesia')).toEqual(['eye', 'rabbit']);
  });

  it('clearing the profile clears it', () => {
    const d = disk();
    new SettingsStore(d).discoverSecret('synesthesia', 'eye');
    expect(new SettingsStore(disk()).secretsFound('synesthesia')).toEqual([]); // storage emptied
    expect(new SettingsStore(disk(undefined, 'not json')).secretsFound('synesthesia')).toEqual([]); // a damaged save
    expect(new SettingsStore(disk(undefined, 'null')).secretsFound('synesthesia')).toEqual([]);
  });

  it('what is new this race is remembered until the next race starts, in memory only', () => {
    const d = disk();
    const store = new SettingsStore(d);
    store.discoverSecret('synesthesia', 'eye');
    store.discoverSecret('synesthesia', 'eye');
    expect(store.freshSecrets('synesthesia')).toEqual(['eye']);
    expect(new SettingsStore(disk(undefined, d.written)).freshSecrets('synesthesia')).toEqual([]);
    store.beginRace('synesthesia');
    expect(store.freshSecrets('synesthesia')).toEqual([]);
    expect(store.secretsFound('synesthesia')).toEqual(['eye']);
    store.discoverSecret('synesthesia', 'pearl');
    expect(store.freshSecrets('synesthesia')).toEqual(['pearl']);
  });

  it('refuses an id that is empty, too long or not plain text, and saves nothing for it', () => {
    const d = disk();
    const store = new SettingsStore(d);
    for (const bad of ['', 'x'.repeat(49), 'a\nb', 'a\u0000b', '\u007f']) {
      expect(store.discoverSecret('synesthesia', bad), JSON.stringify(bad)).toEqual({ isNew: false, count: 0 });
    }
    expect(d.written).toBeNull();
  });

  it('a damaged or hand-edited save still loads: bad lists, ids and keys are dropped, good ones survive', () => {
    const load = (secrets: unknown): SettingsStore => new SettingsStore(disk({ secrets }));
    expect(load('x').secretsFound('synesthesia')).toEqual([]);
    expect(load([1, 2]).secretsFound('synesthesia')).toEqual([]);
    expect(load({ synesthesia: 'eye' }).secretsFound('synesthesia')).toEqual([]);
    expect(load({ synesthesia: [1, null, {}, 'eye', 'eye', '', 'a\nb', 'x'.repeat(100)] }).secretsFound('synesthesia'))
      .toEqual(['eye', 'a b'.replace(' ', ''), 'x'.repeat(48)]);
    expect(load({ synesthesia: Array.from({ length: 500 }, (_, i) => `id${i}`) }).secretsFound('synesthesia')).toHaveLength(64);
    // a key that is not a course name is not kept; "__proto__" is only a key
    const s = load(JSON.parse('{"__proto__": ["x"], "Bad Key!": ["y"], "solaris": ["z"]}') as unknown);
    expect(s.secretsFound('solaris')).toEqual(['z']);
    expect(({} as { x?: unknown }).x).toBeUndefined();
    expect(load(undefined).secretsFound('ironvale')).toEqual([]);
  });

  it('a save from before this change loads with no finds, and keeps everything else it had', () => {
    const s = new SettingsStore(disk({ records: { 'solaris:arcade': { bestLap: 50, bestTotal: 160, medal: 'silver' } } }));
    expect(s.secretsFound('synesthesia')).toEqual([]);
    expect(s.record('solaris', 'arcade').bestTotal).toBe(160);
  });

  it('nothing appears on Solaris or Ironvale: no total, no finds, no line', () => {
    const store = new SettingsStore(disk());
    for (const track of ['solaris', 'ironvale'] as const) {
      expect(SECRET_TOTALS[track]).toBeUndefined();
      expect(store.secretTotal(track)).toBe(0);
      expect(store.secretsFound(track)).toEqual([]);
      expect(secretsView(store.secretTotal(track), 0, 0)).toBeNull();
      const layout = getTrackLayout(track);
      expect(layout.recordVersion).toBeUndefined();
      expect(layout.secretCount).toBeUndefined();
      expect(layout.branches.some((b) => b.secret !== undefined || b.doorway !== undefined)).toBe(false);
      expect(secretTotal(layout)).toBe(0);
      expect(secretInfos(layout)).toEqual([]);
    }
    expect(store.secretTotal('synesthesia')).toBe(10);
  });
});

// ───────────────────────────── the callout (AC-18) ─────────────────────────────

describe('the callout "SECRET FOUND n/10  NAME"', () => {
  it('reads as the design says', () => {
    expect(secretFoundText(3, 10, 'The Third Eye')).toBe('SECRET FOUND 3/10  THE THIRD EYE');
    expect(secretFoundText(1, 10, 'The Rabbit Hole')).toBe('SECRET FOUND 1/10  THE RABBIT HOLE');
  });

  it('every one of the ten fits the banner at every count (a long name loses its "THE")', () => {
    const names = [...FINDS.map((f) => f.name), AIR.name];
    for (const name of names) {
      for (let n = 1; n <= 10; n++) {
        const text = secretFoundText(n, 10, name);
        expect(text.length, text).toBeLessThanOrEqual(MAX_CALLOUT_CHARS);
        expect(text.startsWith(`${SECRET_FOUND} ${n}/10`), text).toBe(true);
        expect(text.includes('…'), text).toBe(false); // nothing is cut for any of these names
      }
    }
    expect(secretFoundText(10, 10, 'The Lava Lamp Grotto')).toBe('SECRET FOUND 10/10  LAVA LAMP GROTTO');
    expect(secretFoundText(9, 10, 'The Mobius Underside')).toBe('SECRET FOUND 9/10  MOBIUS UNDERSIDE');
  });

  it('copes with a nameless or silly route: never longer than the banner, never a total below the count', () => {
    expect(secretFoundText(2, 10, '')).toBe('SECRET FOUND 2/10');
    expect(secretFoundText(2, 10, '   ')).toBe('SECRET FOUND 2/10');
    expect(secretFoundText(5, 3, 'X')).toBe('SECRET FOUND 5/5  X');
    expect(secretFoundText(Number.NaN, Number.NaN, 'X')).toBe('SECRET FOUND 0/0  X');
    expect(secretFoundText(10, 10, 'A name that goes on and on and on for a very long time').length).toBeLessThanOrEqual(MAX_CALLOUT_CHARS);
  });

  it('the router and the text builder agree on how a find begins', () => {
    expect(SECRET_CALLOUT_PREFIX).toBe(SECRET_FOUND);
    expect(secretFoundText(1, 10, 'x').startsWith(SECRET_CALLOUT_PREFIX)).toBe(true);
  });
});

describe('finding routes on a course: SecretDiscovery', () => {
  const layout = secretLayout();
  const store = (d = disk()) => new SettingsStore(d);
  const ev = (over: Partial<GameEvent>): GameEvent =>
    ({ type: 'secret', boat: 0, other: 1, value: 0, value2: 0, x: 0, y: 0, z: 0, text: '', ...over });

  it('reads the layout: routes, petals, the air-only find, the total, the lit petals', () => {
    expect(secretOfBranch(layout, 0)).toBeNull();
    expect(secretOfBranch(layout, 3)).toEqual({ id: 'eye', name: 'The Third Eye', petal: 2 });
    expect(secretOfBranch(layout, 99)).toBeNull();
    expect(secretOfBranch(layout, -1)).toBeNull();
    expect(secretOfBranch(layout, 1.5)).toBeNull();
    expect(airSecretOf(layout)).toEqual(AIR);
    expect(airSecretOf(createTestLayout())).toBeNull();
    expect(airSecretOf({ ...layout, airSecret: { id: '', pickup: 1 } } as unknown as TrackLayout)).toBeNull();
    expect(airSecretOf({ ...layout, airSecret: { id: 'x', pickup: -1 } } as unknown as TrackLayout)).toBeNull();
    expect(secretInfos(layout).map((i) => i.petal)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(secretTotal(layout)).toBe(10);
    expect(secretTotal({ ...layout, secretCount: undefined })).toBe(10); // from the save table
    expect(litPetals(layout, ['pearl', 'rabbit', 'ego', 'gone'])).toEqual([0, 5, 9]);
    expect(foundCount(layout, ['pearl', 'rabbit', 'gone'])).toBe(2);
    expect(litPetals(layout, [])).toEqual([]);
  });

  it('a new find is saved and announced, with the running count; the same find again is not, ever', () => {
    const s = store();
    const d = new SecretDiscovery(s, () => layout);
    expect(d.from(ev({ other: 3 }))).toBe('SECRET FOUND 1/10  THE THIRD EYE');
    expect(d.from(ev({ other: 1 }))).toBe('SECRET FOUND 2/10  THE RABBIT HOLE');
    expect(d.from(ev({ other: 3 }))).toBeNull();
    expect(s.secretsFound('synesthesia')).toEqual(['eye', 'rabbit']);
    // a new session on the same profile: still no second callout for the same routes
    const later = new SecretDiscovery(new SettingsStore(disk(undefined, JSON.stringify({ secrets: { synesthesia: ['eye', 'rabbit'] } }))), () => layout);
    expect(later.from(ev({ other: 1 }))).toBeNull();
    expect(later.from(ev({ other: 2 }))).toBe('SECRET FOUND 3/10  LAVA LAMP GROTTO');
  });

  it('counts only the player (boat 0), only `secret` and the air-only pickup, only known branches', () => {
    const s = store();
    const d = new SecretDiscovery(s, () => layout);
    expect(d.from(ev({ boat: 1 }))).toBeNull();
    expect(d.from(ev({ boat: -1 }))).toBeNull();
    expect(d.from(ev({ other: 0 }))).toBeNull(); // the main loop
    expect(d.from(ev({ other: 40 }))).toBeNull();
    expect(d.from(ev({ type: 'shortcut', other: 1 }))).toBeNull();
    expect(d.from(ev({ type: 'pickup', other: 1 }))).toBeNull(); // pickup 1 is an ordinary one
    expect(s.secretsFound('synesthesia')).toEqual([]);
    expect(new SecretDiscovery(s, () => null).from(ev({}))).toBeNull(); // no race
  });

  it('the air-only find is the pickup the layout names', () => {
    const s = store();
    const d = new SecretDiscovery(s, () => layout);
    expect(d.from(ev({ type: 'pickup', other: AIR.pickup, value: 2 }))).toBe('SECRET FOUND 1/10  EGO\'S THIRD EYE');
    expect(d.from(ev({ type: 'pickup', other: AIR.pickup }))).toBeNull();
    expect(s.secretsFound('synesthesia')).toEqual(['ego']);
    expect(new SecretDiscovery(s, () => ({ ...layout, airSecret: undefined } as TrackLayout)).from(ev({ type: 'pickup', other: AIR.pickup }))).toBeNull();
  });

  it('the tenth find reads 10/10', () => {
    const s = store();
    const d = new SecretDiscovery(s, () => layout);
    for (let i = 1; i <= 9; i++) d.from(ev({ other: i }));
    expect(d.from(ev({ type: 'pickup', other: AIR.pickup }))).toBe('SECRET FOUND 10/10  EGO\'S THIRD EYE');
  });

  it('GO clears what was new this race', () => {
    const s = store();
    const d = new SecretDiscovery(s, () => layout);
    d.from(ev({ other: 1 }));
    expect(s.freshSecrets('synesthesia')).toEqual(['rabbit']);
    d.raceStart();
    expect(s.freshSecrets('synesthesia')).toEqual([]);
    expect(s.secretsFound('synesthesia')).toEqual(['rabbit']);
  });

  it('nothing happens on a course without hidden routes (Solaris, Ironvale)', () => {
    for (const track of ['solaris', 'ironvale'] as const) {
      const plain = getTrackLayout(track);
      const s = store();
      const d = new SecretDiscovery(s, () => plain);
      for (let i = 0; i < plain.branches.length; i++) expect(d.from(ev({ other: i })), `${track} ${i}`).toBeNull();
      expect(s.secretsFound(track)).toEqual([]);
    }
  });
});

describe('bindSecretDiscovery: on the game bus', () => {
  it('posts one gold callout for a new find, saves it, and stays quiet on a repeat and on a rival', () => {
    const layout = secretLayout();
    const d = disk();
    const s = new SettingsStore(d);
    const bus = new EventBus();
    const callouts = record(bus, 'callout');
    const off = bindSecretDiscovery(bus, s, () => layout);

    bus.emit('secret', 0, 2, { x: 1, y: 2, z: 3 }, 0, 3, 'The Third Eye');
    expect(callouts).toHaveLength(1);
    expect(callouts[0]).toMatchObject({ boat: 0, value: SECRET_CALLOUT_STYLE, text: 'SECRET FOUND 1/10  THE THIRD EYE' });
    expect(SECRET_CALLOUT_STYLE).toBe(1);

    bus.emit('secret', 0, 2, null, 0, 3, 'The Third Eye'); // again, this race or the next
    bus.emit('secret', 4, 0, null, 0, 1, 'The Rabbit Hole'); // somebody else's boat
    bus.emit('pickup', 0, 2, null, 0, 17); // an ordinary pickup
    bus.emit('shortcut', 0, 0, null, 0, -1, 'x');
    expect(callouts).toHaveLength(1);
    expect(new SettingsStore(disk(undefined, d.written)).secretsFound('synesthesia')).toEqual(['eye']);

    bus.emit('pickup', 0, 2, null, 0, AIR.pickup);
    expect(callouts.map((c) => c.text)).toEqual(['SECRET FOUND 1/10  THE THIRD EYE', 'SECRET FOUND 2/10  EGO\'S THIRD EYE']);

    bus.emit('race:start');
    expect(s.freshSecrets('synesthesia')).toEqual([]);

    off();
    bus.emit('secret', 0, 0, null, 0, 1, 'The Rabbit Hole');
    expect(callouts).toHaveLength(2); // unbound
  });

  it('follows the course being raced: no race, no callout; another course, its own saves', () => {
    const bus = new EventBus();
    const callouts = record(bus, 'callout');
    const s = new SettingsStore(disk());
    let layout: TrackLayout | null = null;
    bindSecretDiscovery(bus, s, () => layout);
    bus.emit('secret', 0, 0, null, 0, 1, 'x');
    expect(callouts).toHaveLength(0);
    layout = getTrackLayout('solaris');
    bus.emit('secret', 0, 0, null, 0, 1, 'x');
    expect(callouts).toHaveLength(0);
    layout = secretLayout();
    bus.emit('secret', 0, 0, null, 0, 1, 'The Rabbit Hole');
    expect(callouts).toHaveLength(1);
    expect(s.secretsFound('solaris')).toEqual([]);
  });

  it('the simulation drives it end to end: a boat held on a hidden route lights the callout once per profile', () => {
    const layout = createTestLayout();
    layout.branches = [layout.branches[0]!, { ...layout.branches[1]!, secret: { id: 'ledge', name: 'The Ledge', petal: 3 } }];
    layout.id = 'synesthesia';
    const rig = createRig({ layout, boats: ['valkyrie'], waves: FLAT_WAVES });
    const s = new SettingsStore(disk());
    const callouts = record(rig.bus, 'callout');
    bindSecretDiscovery(rig.bus, s, () => layout);
    const b = rig.boats[0]!;
    const q = rig.spline.sampleAt(1, 40, 0, createTrackSample());
    b.position.set(q.cx, q.y + 0.15, q.cz);
    b.prevPosition.copy(b.position);
    b.cursor.branch = 1;
    b.cursor.s = 40;
    b.frozen = false;
    rig.run(Math.round(0.9 / FIXED_DT));
    expect(callouts.map((c) => c.text)).toEqual(['SECRET FOUND 1/10  THE LEDGE']);
    expect(s.secretsFound('synesthesia')).toEqual(['ledge']);
  });
});

// ───────────────────────────── the chime and the voice ─────────────────────────────

describe('audio: the chime and the voice (audio/eventRouter.ts)', () => {
  function sinkOf() {
    const calls: { id: SfxId; gain: number; rate: number; spatial: boolean }[] = [];
    const cues: AnnouncerCue[] = [];
    let t = 0;
    const sink: RouterSink = {
      now: () => (t += 1),
      sfx: (id, gain, rate, spatial) => { calls.push({ id, gain, rate, spatial }); },
      cue: (c) => { cues.push(c); },
      slam: () => undefined,
      music: (_m: MusicState) => undefined,
      distance: () => 0,
    };
    const bus = new EventBus();
    const router = new EventRouter(sink);
    bus.onAny((e) => router.handle(e));
    return { calls, cues, bus };
  }

  it('the player gets one chime when on a hidden route, new or not, and no voice from the event itself', () => {
    const a = sinkOf();
    a.bus.emit('secret', 0, 4, { x: 1, y: 1, z: 1 }, 0, 2, 'The Grotto');
    expect(a.calls).toEqual([{ id: 'shortcut_chime', gain: 1, rate: 1, spatial: false }]);
    expect(a.cues).toEqual([]);
  });

  it('a rival on a hidden route is silent', () => {
    const a = sinkOf();
    a.bus.emit('secret', 3, 4, { x: 1, y: 1, z: 1 }, 0, 2, 'x');
    expect(a.calls).toEqual([]);
    expect(a.cues).toEqual([]);
  });

  it('the callout of a new find is the voice, not a whoosh; every other callout sounds as it did', () => {
    const a = sinkOf();
    a.bus.emit('callout', 0, 1, null, 0, -1, secretFoundText(3, 10, 'The Third Eye'));
    expect(a.calls).toEqual([]);
    expect(a.cues).toEqual(['secretShortcut']);
    a.bus.emit('callout', 0, 1, null, 0, -1, 'FINAL LAP');
    expect(a.calls.map((c) => c.id)).toEqual(['callout_1']);
    expect(a.cues).toEqual(['secretShortcut']);
  });

  it('the older shortcut is unchanged: chime and voice together', () => {
    const a = sinkOf();
    a.bus.emit('shortcut', 0, 0, null, 0, -1, 'Ledge');
    expect(a.calls.map((c) => c.id)).toEqual(['shortcut_chime']);
    expect(a.cues).toEqual(['secretShortcut']);
  });

  it('copes with any boat and odd numbers', () => {
    const a = sinkOf();
    for (const boat of [0, 4, -1]) for (const v of [0, 9, -3, Number.NaN]) a.bus.emit('secret', boat, v, { x: 3, y: 1, z: 2 }, v, 2, '');
    for (const c of a.calls) { expect(Number.isFinite(c.gain)).toBe(true); expect(Number.isFinite(c.rate)).toBe(true); }
  });
});

// ───────────────────────────── the results line (AC-18) ─────────────────────────────

describe('the results line (ui/art/resultsLogic.ts)', () => {
  it('"4 / 10", with what was new this race', () => {
    expect(secretsView(10, 4, 1)).toEqual({ found: 4, total: 10, fresh: 1, complete: false, count: '4 / 10', freshText: '+1 NEW' });
    expect(secretsView(10, 0, 0)).toMatchObject({ found: 0, count: '0 / 10', freshText: '', complete: false });
    expect(secretsView(10, 10, 0)).toMatchObject({ count: '10 / 10', complete: true });
  });

  it('is absent for a course with no hidden routes, and never shows nonsense', () => {
    for (const total of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(secretsView(total, 3, 1), String(total)).toBeNull();
    expect(secretsView(10, 14, 20)).toMatchObject({ found: 10, fresh: 10, count: '10 / 10' }); // a stale save: clamped
    expect(secretsView(10, Number.NaN, Number.NaN)).toMatchObject({ found: 0, fresh: 0, count: '0 / 10' });
    expect(secretsView(10, -2, 3)).toMatchObject({ found: 0, fresh: 0 });
    expect(secretsView(10, 2, 5)).toMatchObject({ found: 2, fresh: 2 });
    expect(secretsView(10.9, 3.7, 1.2)).toMatchObject({ total: 10, found: 3, fresh: 1 });
  });

  it('is what the profile says: the store feeds the view', () => {
    const s = new SettingsStore(disk());
    s.discoverSecret('synesthesia', 'eye');
    s.discoverSecret('synesthesia', 'pearl');
    const v = secretsView(s.secretTotal('synesthesia'), s.secretsFound('synesthesia').length, s.freshSecrets('synesthesia').length);
    expect(v?.count).toBe('2 / 10');
    expect(v?.freshText).toBe('+2 NEW');
  });
});

// ───────────────────────────── the assembled course ─────────────────────────────
// Red until parts 7 and 8 land: the layout must carry what SettingsStore keeps in its two small tables.

describe('the assembled Synesthesia layout agrees with the save tables (needs parts 7 and 8)', () => {
  const layout = getTrackLayout('synesthesia' as PlayableTrackId);

  it('record version and petal count are the ones the store uses', () => {
    expect(layout.recordVersion, 'part 8: createSynesthesiaLayout() sets recordVersion: 2').toBe(RECORD_VERSIONS.synesthesia);
    expect(layout.secretCount, 'part 8: createSynesthesiaLayout() sets secretCount: 10').toBe(SECRET_TOTALS.synesthesia);
  });

  it('every find has a stable id, a name that fits the callout, and its own petal 0..9; the count is the layout total', () => {
    const infos = secretInfos(layout);
    expect(infos.length, 'part 7/8: nine routes with a `secret` record plus the air-only find (layout.airSecret)').toBe(layout.secretCount);
    expect(new Set(infos.map((i) => i.id)).size).toBe(infos.length);
    expect(infos.map((i) => i.petal)).toEqual(Array.from({ length: infos.length }, (_, i) => i));
    for (const i of infos) {
      expect(i.id.length, i.id).toBeGreaterThan(0);
      expect(i.id.length, i.id).toBeLessThanOrEqual(48);
      expect(secretFoundText(infos.length, infos.length, i.name).length, i.name).toBeLessThanOrEqual(MAX_CALLOUT_CHARS);
      expect(secretFoundText(infos.length, infos.length, i.name).includes('…'), i.name).toBe(false);
    }
  });

  it('the air-only find, when there is one, names a gold pickup that exists', () => {
    const air = airSecretOf(layout);
    if (air) expect(layout.pickups[air.pickup]?.kind).toBe('gold');
  });
});

// ───────────────────────────── the results screen (a stand-in DOM) ─────────────────────────────
// There is no DOM library in this project: a small stand-in implements the calls the screen makes.

class FakeText { parentElement: FakeElement | null = null; constructor(public data: string) {} }
class FakeElement {
  parentElement: FakeElement | null = null;
  readonly children: Array<FakeElement | FakeText> = [];
  readonly attrs = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly style = { animation: '', setProperty: (_k: string, _v: string): void => undefined };
  private readonly classes = new Set<string>();
  tabIndex = 0;
  id = '';
  offsetWidth = 0;
  constructor(readonly tagName: string) {}
  readonly classList = {
    add: (c: string): void => { this.classes.add(c); },
    remove: (c: string): void => { this.classes.delete(c); },
    contains: (c: string): boolean => this.classes.has(c),
    toggle: (c: string, on?: boolean): boolean => {
      const want = on ?? !this.classes.has(c);
      if (want) this.classes.add(c); else this.classes.delete(c);
      return want;
    },
  };
  get firstChild(): FakeElement | FakeText | null { return this.children[0] ?? null; }
  set textContent(v: string) { this.children.length = 0; this.children.push(new FakeText(v)); }
  get textContent(): string { return this.children.map((c) => (c instanceof FakeText ? c.data : c.textContent)).join(''); }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
    if (k === 'class') { this.classes.clear(); for (const c of v.split(/\s+/)) if (c) this.classes.add(c); }
  }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  appendChild(c: FakeElement | FakeText): void { c.parentElement = this; this.children.push(c); }
  append(...cs: Array<FakeElement | FakeText>): void { for (const c of cs) this.appendChild(c); }
  removeChild(c: FakeElement | FakeText): void { this.children.splice(this.children.indexOf(c), 1); c.parentElement = null; }
  remove(): void { this.parentElement?.removeChild(this); }
  addEventListener(): void {}
  blur(): void {}
  /** Only the one-class selector (".rs-c-chip") that the screen uses. */
  querySelector(sel: string): FakeElement | null { return this.all(sel.slice(1))[0] ?? null; }
  /** Every element below (and including) this one that carries the class. */
  all(cls: string, out: FakeElement[] = []): FakeElement[] {
    if (this.classes.has(cls)) out.push(this);
    for (const c of this.children) if (c instanceof FakeElement) c.all(cls, out);
    return out;
  }
  text(cls: string): string[] { return this.all(cls).map((e) => e.textContent); }
}
const fakeDoc = {
  createElement: (tag: string) => new FakeElement(tag),
  createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  createTextNode: (data: string) => new FakeText(data),
};

describe('the results screen draws the secrets line (AC-18, a stand-in DOM)', () => {
  beforeAll(() => {
    vi.stubGlobal('document', fakeDoc);
    vi.stubGlobal('window', globalThis);
  });
  afterAll(() => { vi.unstubAllGlobals(); });

  function screenFor(store: SettingsStore) {
    const ctx = {
      settings: store, sound: () => undefined, addStyle: () => undefined, focus: () => undefined,
      actions: new Proxy({}, { get: () => () => undefined }),
    } as unknown as UIContext;
    return createResultsScreen(ctx);
  }
  const resultsOn = (track: PlayableTrackId, mode: EventMode = 'arcade'): RaceResults => {
    const r = fakeResults({ mode });
    return { ...r, config: { ...r.config, trackId: track } };
  };
  const NONE = { newLap: false, newTotal: false };

  it('a race on Synesthesia shows "SECRETS 4 / 10" with what was new; an earlier race leaves no "new"', () => {
    const store = new SettingsStore(disk());
    for (const id of ['rabbit', 'grotto', 'eye']) store.discoverSecret('synesthesia', id);
    store.beginRace('synesthesia'); // the next race starts
    store.discoverSecret('synesthesia', 'pearl');
    const screen = screenFor(store);
    screen.show(resultsOn('synesthesia'), null, NONE);
    const root = screen.el as unknown as FakeElement;
    const chip = root.all('rs-chip--secret');
    expect(chip).toHaveLength(1);
    expect(chip[0]!.textContent).toBe('SECRETS 4 / 10+1 NEW');
    expect(chip[0]!.classList.contains('is-new')).toBe(true);
    store.beginRace('synesthesia');
    screen.show(resultsOn('synesthesia'), null, NONE);
    expect(root.text('rs-chip--secret')).toEqual(['SECRETS 4 / 10']);
    expect(root.all('rs-chip--secret')[0]!.classList.contains('is-new')).toBe(false);
  });

  it('a course with none found still says how many there are to find', () => {
    const screen = screenFor(new SettingsStore(disk()));
    screen.show(resultsOn('synesthesia'), null, NONE);
    expect((screen.el as unknown as FakeElement).text('rs-chip--secret')).toEqual(['SECRETS 0 / 10']);
  });

  it('a solo run (slalom, gauntlet) puts the count in its summary', () => {
    const store = new SettingsStore(disk());
    store.discoverSecret('synesthesia', 'eye');
    for (const mode of ['slalom', 'gauntlet'] as const) {
      const screen = screenFor(store);
      screen.show(resultsOn('synesthesia', mode), null, NONE);
      const rows = (screen.el as unknown as FakeElement).all('rs-sum__row').map((r) => r.textContent);
      expect(rows.filter((t) => t.startsWith('SECRETS')), mode).toEqual(['SECRETS1 / 10+1 NEW']);
    }
  });

  it('Solaris and Ironvale show nothing of it', () => {
    const store = new SettingsStore(disk());
    for (const track of ['solaris', 'ironvale'] as const) {
      for (const mode of ['arcade', 'slalom'] as const) {
        const screen = screenFor(store);
        screen.show(resultsOn(track, mode), null, NONE);
        const root = screen.el as unknown as FakeElement;
        expect(root.all('rs-chip--secret'), `${track} ${mode}`).toHaveLength(0);
        expect(root.textContent.includes('SECRETS'), `${track} ${mode}`).toBe(false);
      }
    }
  });
});
