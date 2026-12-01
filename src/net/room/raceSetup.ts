/** Who drives what, and from which grid position. The same seed and entrants always give the same grid. */
import { createRng } from '../../core/math';
import type { BoatId, PlayableTrackId } from '../../core/types';
import { RIVALS } from '../../game/rivals';
import { SLOTS } from '../protocol/constants';
import type { GridEntry, LiveryIndex, RaceSetup } from '../protocol/messages';

export interface HumanEntrant { pid: number; name: string; boat: BoatId; livery: LiveryIndex; gold: boolean }

/** The single player's grid position: humans start from here, further forward only if they would not fit. */
const FIRST_HUMAN_POSITION = 8;

/**
 * Humans take slots 0..H-1 in pid order and consecutive grid positions, shuffled, so friends start side by side. The
 * rivals fill the other slots and positions, quicker pilots toward the front, as in single player.
 */
export function buildRaceSetup(
  raceId: number, track: PlayableTrackId, laps: number, seed: number, entrants: readonly HumanEntrant[],
): RaceSetup {
  const rng = createRng(seed);
  const humans = [...entrants].sort((a, b) => a.pid - b.pid);
  const base = Math.min(FIRST_HUMAN_POSITION, SLOTS - humans.length);
  const positions = humans.map((_, i) => base + i);
  for (let i = positions.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [positions[i], positions[j]] = [positions[j]!, positions[i]!];
  }

  const grid: GridEntry[] = humans.map((h, slot) => ({
    slot, pid: h.pid, rival: -1, pilot: h.name, boat: h.boat, livery: h.livery, gold: h.gold,
    gridSlot: positions[slot]!,
  }));

  const rivals = RIVALS.slice(0, SLOTS - humans.length);
  const key = rivals.map((r) => 1 - r.skill + (rng() - 0.5) * 0.6);
  const quickestFirst = rivals.map((_, i) => i).sort((a, b) => key[a]! - key[b]! || a - b);
  const taken = new Set(positions);
  const free: number[] = [];
  for (let p = 0; p < SLOTS; p++) if (!taken.has(p)) free.push(p);
  const rivalPosition: number[] = [];
  quickestFirst.forEach((rival, k) => { rivalPosition[rival] = free[k]!; });

  rivals.forEach((r, i) => {
    grid.push({
      slot: humans.length + i, pid: 0, rival: r.index, pilot: r.name, boat: r.boat, livery: r.livery as LiveryIndex,
      gold: false, gridSlot: rivalPosition[i]!,
    });
  });
  return { raceId, track, laps, seed: seed >>> 0, grid };
}
