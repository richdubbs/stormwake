import { clamp } from './math';
import { startupQuality } from './quality';
import type { AudioMix, EventMode, Medal, PlayableTrackId, QualityPreset } from './types';
import { SECRET_COUNT as CALDERA_SECRETS } from '../tracks/layouts/caldera/meta';
import { SECRET_COUNT as FROSTMAW_SECRETS } from '../tracks/layouts/frostmaw/meta';
import { SECRET_COUNT as KOWLOON_SECRETS } from '../tracks/layouts/kowloon/meta';

/** 'auto' follows the system's reduced-motion setting; a boolean is the player's own choice. */
export type ReduceFlashingPref = 'auto' | boolean;

export interface Settings {
  quality: QualityPreset; // 'extreme' lasts for the session only: see startupQuality
  resolutionScale: number; // 0.6 .. 1.25
  showTelemetry: boolean;
  volumes: AudioMix;
  checkpointTimer: boolean;
  rumble: boolean;
  cameraMode: number; // 0 chase, 1 close, 2 bow
  tripIntensity: number; // 0..1, how intense the music-reactive course's WORLD is. It touches nothing on the screen
  reduceFlashing: ReduceFlashingPref; // off unless chosen; resolve with resolveReduceFlashing
  /** On-screen driving controls (src/ui/touch). Size multiplier TOUCH_SIZE_MIN..TOUCH_SIZE_MAX. */
  touchSize: number;
  /** Touch: the throttle is held for you (except while braking). Off shows a THROTTLE button. */
  touchAutoThrottle: boolean;
  /** Touch: steer by tilting the phone. Off unless chosen; iOS asks permission from the tap that switches it on. */
  touchTilt: boolean;
  /** Touch: hide the on-screen driving controls (tilt and a gamepad still work). */
  touchHidden: boolean;
  /** Touch: left-handed layout, steering on the right and the buttons on the left. */
  touchMirror: boolean;
  /** The phone / tablet performance defaults were applied once on this profile (quality and resolution). */
  phoneDefaults: boolean;
}

export const TOUCH_SIZE_MIN = 0.7;
export const TOUCH_SIZE_MAX = 1.5;
export const TOUCH_SIZE_DEFAULT = 1;

/** What the multiplayer screen remembers. The join code and host key are never stored. */
export interface MultiplayerPrefs {
  name: string;
  address: string; // a friend's host server
  lobby: string; // a lobby server typed in place of the built-in one; '' means the built-in one
  /** The way of playing last connected with on that screen; '' before any. */
  mode: '' | 'quick' | 'join' | 'host';
}

export interface TrackRecord {
  bestLap: number; // 0 = none
  bestTotal: number; // 0 = none
  medal: Medal | null;
}

export interface Unlocks {
  phantom: boolean;
  goldLivery: boolean;
}

interface SaveData {
  settings: Settings;
  records: Record<string, TrackRecord>;
  unlocks: Unlocks;
  championship: string | null; // opaque JSON owned by the Championship class
  multiplayer: MultiplayerPrefs;
  /** Hidden routes the player has found, by course: the stable `SecretDef.id`s, in the order found. */
  secrets: Record<string, string[]>;
}

const KEY = 'stormwake.save.v1';
const NONE: readonly string[] = Object.freeze([]) as readonly string[];
/** Where Trip Intensity starts: vivid, and clearly readable. */
export const DEFAULT_TRIP_INTENSITY = 0.65;
/**
 * What the saved Trip Intensity means. 2: the world only. A value saved before that was the strength of a screen
 * effect that no longer exists (and started at the maximum), so it is not carried over: the slider starts afresh.
 */
const TRIP_SCALE = 2;
const MEDAL_RANK: Record<Medal, number> = { bronze: 1, silver: 2, gold: 3 };
const NAME_LIMIT = 32;
const ADDRESS_LIMIT = 128;

/**
 * Courses whose geometry changed under the same name get a version, so the old best times do not sit on the new course.
 * A versioned course saves under `<track>@<n>:<mode>`; every other course keeps `<track>:<mode>` byte for byte. The
 * record kept under the old key stays in the save, untouched, and is simply never read again. Must equal
 * `TrackLayout.recordVersion` (tests/ride-discovery.test.ts holds them equal).
 */
export const RECORD_VERSIONS: Readonly<Partial<Record<PlayableTrackId, number>>> = { synesthesia: 2 };

/**
 * Courses with hidden routes: how many there are to find (the petals on the course's counter). Must equal
 * `TrackLayout.secretCount` (tests/ride-discovery.test.ts holds them equal). It is here so that the results screen and
 * the track card can show "n / total" without building a whole layout.
 */
export const SECRET_TOTALS: Readonly<Partial<Record<PlayableTrackId, number>>> = {
  synesthesia: 10,
  // the more-tracks courses keep their count in layouts/<id>/meta.ts
  frostmaw: FROSTMAW_SECRETS, kowloon: KOWLOON_SECRETS, caldera: CALDERA_SECRETS,
};

/** The key a course's best times are saved under. */
export function recordKey(track: PlayableTrackId, mode: EventMode): string {
  const version = RECORD_VERSIONS[track];
  return version === undefined ? `${track}:${mode}` : `${track}@${version}:${mode}`;
}

const SECRET_ID_LIMIT = 48;
/** More found secrets than any course has: bounds what a damaged save can make the game hold. */
const SECRETS_PER_TRACK_LIMIT = 64;

const defaults = (): SaveData => ({
  settings: {
    quality: 'high', resolutionScale: 1, showTelemetry: false,
    volumes: { master: 0.8, sfx: 0.8, engine: 0.7, music: 0.55, announcer: 0.9 },
    checkpointTimer: true, rumble: true, cameraMode: 0, tripIntensity: DEFAULT_TRIP_INTENSITY, reduceFlashing: false,
    touchSize: TOUCH_SIZE_DEFAULT, touchAutoThrottle: true, touchTilt: false, touchHidden: false, touchMirror: false,
    phoneDefaults: false,
  },
  records: {},
  unlocks: { phantom: false, goldLivery: false },
  championship: null,
  multiplayer: { name: '', address: '', lobby: '', mode: '' },
  secrets: {},
});

const prefersReducedMotion = (query: string): boolean => {
  try {
    return typeof matchMedia === 'function' && matchMedia(query).matches;
  } catch {
    return false;
  }
};

/** Whether flashing is reduced right now. `matches` is for tests; the default asks matchMedia when there is one. */
export function resolveReduceFlashing(
  pref: ReduceFlashingPref, matches: (query: string) => boolean = prefersReducedMotion,
): boolean {
  return pref === 'auto' ? matches('(prefers-reduced-motion: reduce)') : pref;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

// ───────────────────────── loading ─────────────────────────
// A save can be valid JSON and still hold anything (damaged, hand-edited, written by another version), and these
// values go straight into the renderer, the effects budgets and the audio mix. Each field is checked on its own; one
// that fails takes its default. Settings this version does not know are carried along untouched.

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Fields : null);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

function readSettings(raw: unknown): Settings {
  const d = defaults().settings;
  const s = fields(raw);
  if (!s) return d;
  const mix = fields(s.volumes) ?? {};
  const volume = (channel: keyof AudioMix): number => {
    const v = mix[channel];
    return isNumber(v) && v >= 0 && v <= 1 ? v : d.volumes[channel];
  };
  const { tripScale, ...kept } = s; // a mark on the stored form only
  const { resolutionScale, cameraMode, tripIntensity, reduceFlashing } = kept;
  return {
    ...(kept as Partial<Settings>),
    // Every launch starts on HIGH PERFORMANCE: only a saved 'low' or 'medium' is kept.
    quality: startupQuality(s.quality),
    resolutionScale: isNumber(resolutionScale) ? clamp(resolutionScale, 0.6, 1.25) : d.resolutionScale,
    showTelemetry: flag(s.showTelemetry, d.showTelemetry),
    volumes: {
      ...(mix as Partial<AudioMix>),
      master: volume('master'), sfx: volume('sfx'), engine: volume('engine'), music: volume('music'),
      announcer: volume('announcer'),
    },
    checkpointTimer: flag(s.checkpointTimer, d.checkpointTimer),
    rumble: flag(s.rumble, d.rumble),
    cameraMode: cameraMode === 0 || cameraMode === 1 || cameraMode === 2 ? cameraMode : d.cameraMode,
    tripIntensity: tripScale === TRIP_SCALE && isNumber(tripIntensity) ? clamp(tripIntensity, 0, 1) : d.tripIntensity,
    reduceFlashing: typeof reduceFlashing === 'boolean' || reduceFlashing === 'auto' ? reduceFlashing : d.reduceFlashing,
    // Added with the touch controls: an older save has none of them and reads as the defaults.
    touchSize: isNumber(kept.touchSize) ? clamp(kept.touchSize, TOUCH_SIZE_MIN, TOUCH_SIZE_MAX) : d.touchSize,
    touchAutoThrottle: flag(kept.touchAutoThrottle, d.touchAutoThrottle),
    touchTilt: flag(kept.touchTilt, d.touchTilt),
    touchHidden: flag(kept.touchHidden, d.touchHidden),
    touchMirror: flag(kept.touchMirror, d.touchMirror),
    phoneDefaults: flag(kept.phoneDefaults, d.phoneDefaults),
  };
}

/** A stored text field: printable, bounded; anything else reads as empty. */
const storedText = (v: unknown, limit: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, limit) : '';

function readMultiplayer(raw: unknown): MultiplayerPrefs {
  const m = fields(raw);
  const mode = m?.mode;
  return {
    name: storedText(m?.name, NAME_LIMIT), address: storedText(m?.address, ADDRESS_LIMIT),
    lobby: storedText(m?.lobby, ADDRESS_LIMIT),
    mode: mode === 'quick' || mode === 'join' || mode === 'host' ? mode : '',
  };
}

function readRecords(raw: unknown): Record<string, TrackRecord> {
  const out: Record<string, TrackRecord> = {};
  const time = (v: unknown): number => (isNumber(v) && v > 0 ? v : 0); // 0 = none
  for (const [key, value] of Object.entries(fields(raw) ?? {})) {
    const r = fields(value);
    if (!r) continue;
    const medal = r.medal;
    out[key] = {
      bestLap: time(r.bestLap), bestTotal: time(r.bestTotal),
      medal: medal === 'bronze' || medal === 'silver' || medal === 'gold' ? medal : null,
    };
  }
  return out;
}

/** A saved secret id: short printable text. Anything else is dropped; duplicates are folded; the list is bounded. */
function secretId(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, SECRET_ID_LIMIT) : '';
}

function readSecrets(raw: unknown): Record<string, string[]> {
  const out = Object.create(null) as Record<string, string[]>; // a saved key "__proto__" is only a key
  for (const [track, value] of Object.entries(fields(raw) ?? {})) {
    if (!/^[a-z0-9_-]{1,32}$/.test(track) || !Array.isArray(value)) continue;
    const ids: string[] = [];
    for (const v of value) {
      const id = secretId(v);
      if (id !== '' && !ids.includes(id) && ids.length < SECRETS_PER_TRACK_LIMIT) ids.push(id);
    }
    if (ids.length > 0) out[track] = ids;
  }
  return out;
}

function readSave(parsed: unknown): SaveData {
  const save = fields(parsed);
  if (!save) return defaults();
  const unlocks = fields(save.unlocks);
  return {
    settings: readSettings(save.settings),
    records: readRecords(save.records),
    unlocks: { phantom: unlocks?.phantom === true, goldLivery: unlocks?.goldLivery === true },
    championship: typeof save.championship === 'string' ? save.championship : null, // Championship checks its contents
    multiplayer: readMultiplayer(save.multiplayer),
    secrets: readSecrets(save.secrets),
  };
}

export class SettingsStore {
  private data: SaveData = defaults();
  /** Hidden routes new to this profile since the last `beginRace`. Memory only. */
  private readonly fresh: Record<string, string[]> = {};
  private readonly listeners: (() => void)[] = [];
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike) {
    this.storage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) this.data = readSave(JSON.parse(raw));
    } catch {
      this.data = defaults(); // corrupt or blocked storage: start clean
    }
  }

  get settings(): Settings { return this.data.settings; }
  get unlocks(): Readonly<Unlocks> { return this.data.unlocks; }
  get championship(): string | null { return this.data.championship; }
  get multiplayer(): Readonly<MultiplayerPrefs> { return this.data.multiplayer; }

  /** Remembers only the fields of MultiplayerPrefs, whatever else the caller's object holds. */
  saveMultiplayer(patch: Partial<MultiplayerPrefs>): void {
    const m = this.data.multiplayer;
    this.data.multiplayer = readMultiplayer({
      name: patch.name ?? m.name, address: patch.address ?? m.address, lobby: patch.lobby ?? m.lobby,
      mode: patch.mode ?? m.mode,
    });
    this.save();
  }

  update(patch: Partial<Settings>): void {
    Object.assign(this.data.settings, patch);
    this.save();
    for (const fn of this.listeners) fn();
  }

  onChange(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      const i = this.listeners.indexOf(fn);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  record(track: PlayableTrackId, mode: EventMode): TrackRecord {
    return this.data.records[recordKey(track, mode)] ?? { bestLap: 0, bestTotal: 0, medal: null };
  }

  submitRecord(
    track: PlayableTrackId, mode: EventMode, lap: number, total: number, medal: Medal | null,
  ): { newLap: boolean; newTotal: boolean } {
    const r = { ...this.record(track, mode) };
    const newLap = lap > 0 && (r.bestLap === 0 || lap < r.bestLap);
    const newTotal = total > 0 && (r.bestTotal === 0 || total < r.bestTotal);
    if (newLap) r.bestLap = lap;
    if (newTotal) r.bestTotal = total;
    if (medal && (!r.medal || MEDAL_RANK[medal] > MEDAL_RANK[r.medal])) r.medal = medal;
    this.data.records[recordKey(track, mode)] = r;
    this.save();
    return { newLap, newTotal };
  }

  // ───────────────────────── hidden routes ─────────────────────────

  /** The hidden routes found on a course, by stable id, in the order found. */
  secretsFound(track: PlayableTrackId): readonly string[] {
    return this.data.secrets[track] ?? NONE;
  }

  /** How many hidden routes the course has to find; 0 for a course with none. */
  secretTotal(track: PlayableTrackId): number {
    return SECRET_TOTALS[track] ?? 0;
  }

  /**
   * The ones found since the last `beginRace` that were new to this profile (the results screen says "+n NEW").
   * Held in memory only: a reload forgets it, the saved list does not.
   */
  freshSecrets(track: PlayableTrackId): readonly string[] {
    return this.fresh[track] ?? NONE;
  }

  /** A race has started on this course: nothing is "new this race" yet. */
  beginRace(track: PlayableTrackId): void {
    delete this.fresh[track];
  }

  /**
   * The player found a hidden route. `isNew` is true the first time on this profile (the id is saved then); `count` is
   * how many the profile has found on the course. An id that is empty, too long or not plain text is refused: it is
   * not new and nothing is saved.
   */
  discoverSecret(track: PlayableTrackId, id: string): { isNew: boolean; count: number } {
    const have = this.data.secrets[track] ?? NONE;
    if (id === '' || secretId(id) !== id || have.includes(id) || have.length >= SECRETS_PER_TRACK_LIMIT) {
      return { isNew: false, count: have.length };
    }
    this.data.secrets[track] = [...have, id];
    (this.fresh[track] ??= []).push(id);
    this.save();
    return { isNew: true, count: have.length + 1 };
  }

  unlockChampion(): void {
    this.data.unlocks = { phantom: true, goldLivery: true };
    this.save();
  }

  saveChampionship(json: string | null): void {
    this.data.championship = json;
    this.save();
  }

  private save(): void {
    try {
      // The startup rule applies to what is written too: the next launch starts the same way, and an older or
      // rolled-back build never meets a preset name it has no table row for. The session keeps what was picked.
      const settings = {
        ...this.data.settings, quality: startupQuality(this.data.settings.quality), tripScale: TRIP_SCALE,
      };
      this.storage?.setItem(KEY, JSON.stringify({ ...this.data, settings }));
    } catch {
      // storage full or blocked: keep running with in-memory state
    }
  }
}
