import { clamp } from './math';
import { startupQuality } from './quality';
import type { AudioMix, EventMode, Medal, PlayableTrackId, QualityPreset } from './types';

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
}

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
}

const KEY = 'stormwake.save.v1';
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

const defaults = (): SaveData => ({
  settings: {
    quality: 'high', resolutionScale: 1, showTelemetry: false,
    volumes: { master: 0.8, sfx: 0.8, engine: 0.7, music: 0.55, announcer: 0.9 },
    checkpointTimer: true, rumble: true, cameraMode: 0, tripIntensity: DEFAULT_TRIP_INTENSITY, reduceFlashing: false,
  },
  records: {},
  unlocks: { phantom: false, goldLivery: false },
  championship: null,
  multiplayer: { name: '', address: '', lobby: '', mode: '' },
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
  };
}

export class SettingsStore {
  private data: SaveData = defaults();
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
    return this.data.records[`${track}:${mode}`] ?? { bestLap: 0, bestTotal: 0, medal: null };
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
    this.data.records[`${track}:${mode}`] = r;
    this.save();
    return { newLap, newTotal };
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
