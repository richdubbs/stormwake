import type { AudioMix, EventMode, Medal, PlayableTrackId, QualityPreset } from './types';

export interface Settings {
  quality: QualityPreset;
  resolutionScale: number; // 0.6 .. 1.25
  showTelemetry: boolean;
  volumes: AudioMix;
  checkpointTimer: boolean;
  rumble: boolean;
  cameraMode: number; // 0 chase, 1 close, 2 bow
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
}

const KEY = 'stormwake.save.v1';
const MEDAL_RANK: Record<Medal, number> = { bronze: 1, silver: 2, gold: 3 };

const defaults = (): SaveData => ({
  settings: {
    quality: 'high', resolutionScale: 1, showTelemetry: false,
    volumes: { master: 0.8, sfx: 0.8, engine: 0.7, music: 0.55, announcer: 0.9 },
    checkpointTimer: true, rumble: true, cameraMode: 0,
  },
  records: {},
  unlocks: { phantom: false, goldLivery: false },
  championship: null,
});

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class SettingsStore {
  private data: SaveData = defaults();
  private readonly listeners: (() => void)[] = [];
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike) {
    this.storage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SaveData>;
        const d = defaults();
        this.data = {
          settings: {
            ...d.settings, ...parsed.settings,
            volumes: { ...d.settings.volumes, ...parsed.settings?.volumes },
          },
          records: parsed.records ?? {},
          unlocks: { ...d.unlocks, ...parsed.unlocks },
          championship: parsed.championship ?? null,
        };
      }
    } catch {
      this.data = defaults(); // corrupt or blocked storage: start clean
    }
  }

  get settings(): Settings { return this.data.settings; }
  get unlocks(): Readonly<Unlocks> { return this.data.unlocks; }
  get championship(): string | null { return this.data.championship; }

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
      this.storage?.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // storage full or blocked: keep running with in-memory state
    }
  }
}
