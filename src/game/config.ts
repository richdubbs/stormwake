/**
 * Default event configurations and the deterministic seed hash used across the game layer.
 */
import { TRACKS } from '../tracks/trackCatalog';
import type { BoatId, EventMode, PlayableTrackId, RaceConfig } from '../core/types';

/** FNV-1a over the string form of the parts (stable across platforms). */
export function hashSeed(...parts: (string | number | boolean)[]): number {
  let h = 0x811c9dc5;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // final avalanche so close inputs give unrelated seeds
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Arcade: the catalog lap count (3), 11 rivals and the checkpoint clock. Slalom/Gauntlet: solo, 1 lap, no clock. */
export function defaultRaceConfig(
  trackId: PlayableTrackId, mode: EventMode, boat: BoatId, livery: number,
): RaceConfig {
  const entry = TRACKS.find((t) => t.id === trackId);
  const arcade = mode === 'arcade';
  return {
    trackId,
    mode,
    playerBoat: boat,
    playerLivery: livery,
    goldLivery: false,
    laps: arcade ? (entry?.laps ?? 3) : 1,
    checkpointTimer: arcade,
    opponents: arcade ? 11 : 0,
    attract: false,
    seed: hashSeed(trackId, mode, boat, livery),
  };
}
