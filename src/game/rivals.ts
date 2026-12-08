/**
 * The 11 persistent rival pilots (spec 7 / 2.7). A STATIC table: the same name is always the same craft,
 * livery and behaviour in every event of a championship, and the same colour on the HUD and the standings.
 */
import type { AIArchetype } from '../ai/types';
import { BOAT_BY_ID, BOATS, CHAMPION_GOLD, RIVAL_NAMES } from '../boats/boatCatalog';
import type { BoatId, BoatSpec } from '../core/types';

export interface RivalDef {
  /** 0..10 */
  index: number;
  name: string;
  boat: BoatId;
  spec: BoatSpec;
  livery: number;
  archetype: AIArchetype;
  /** 0..1 pace in championship simulations and grid order bias (the AI package decides its own pace). */
  skill: number;
  /** Livery primary: HudRival.color and the standings colour. */
  color: string;
}

export const PLAYER_PILOT = 'YOU';

/**
 * The eight craft a rival may drive: the original roster without the unlockable Apex Phantom. The Manta is left to
 * players, so every race, championship and recording made before it plays out exactly as it did.
 */
const RIVAL_CRAFT: readonly BoatSpec[] = BOATS.filter((b) => !b.unlockable && b.id !== 'manta');

// index:           0  1  2  3  4  5  6  7  8  9  10
const LIVERIES: readonly number[] = [1, 0, 2, 0, 1, 2, 0, 1, 2, 1, 0];
const ARCHETYPES: readonly AIArchetype[] = [
  'apexCarver', 'bruiser', 'shortcutHunter', 'draftTactician', 'bruiser', 'shortcutHunter',
  'apexCarver', 'bruiser', 'draftTactician', 'apexCarver', 'shortcutHunter',
];
const SKILLS: readonly number[] = [0.93, 0.88, 0.9, 0.85, 0.8, 0.84, 0.76, 0.72, 0.7, 0.62, 0.55];

export const RIVALS: readonly RivalDef[] = RIVAL_NAMES.map((name, index) => {
  const spec = RIVAL_CRAFT[index % RIVAL_CRAFT.length]!;
  const livery = LIVERIES[index] ?? 0;
  return {
    index,
    name,
    boat: spec.id,
    spec,
    livery,
    archetype: ARCHETYPES[index] ?? 'apexCarver',
    skill: SKILLS[index] ?? 0.7,
    color: spec.liveries[livery]!.primary,
  };
});

/** HUD / standings colour of a boat livery (the champion gold livery overrides the primary). */
export function liveryColor(boat: BoatId, livery: number, gold: boolean): string {
  if (gold) return CHAMPION_GOLD.primary;
  const l = BOAT_BY_ID[boat].liveries[Math.max(0, Math.min(2, livery | 0))]!;
  return l.primary;
}
