import type { BoatId } from '../../core/types';
import type { CraftDef } from './CraftDef';
import { valkyrieCraft } from './valkyrie';
import { ironcladCraft } from './ironclad';
import { sunrunnerCraft } from './sunrunner';
import { barracudaCraft } from './barracuda';
import { tridentCraft } from './trident';
import { corsairCraft } from './corsair';
import { spectreCraft } from './spectre';
import { krakenCraft } from './kraken';
import { phantomCraft } from './phantom';
import { mantaCraft } from './manta';

const CRAFTS: Readonly<Record<BoatId, CraftDef>> = {
  valkyrie: valkyrieCraft,
  ironclad: ironcladCraft,
  sunrunner: sunrunnerCraft,
  barracuda: barracudaCraft,
  trident: tridentCraft,
  corsair: corsairCraft,
  spectre: spectreCraft,
  kraken: krakenCraft,
  phantom: phantomCraft,
  manta: mantaCraft,
};

/** Stand-in shapes for the boat studio (dev/boats.html?model=...). Empty in the game. */
export const CRAFT_OVERRIDES: Partial<Record<BoatId, CraftDef>> = {};

export function getCraft(id: BoatId): CraftDef {
  return CRAFT_OVERRIDES[id] ?? CRAFTS[id];
}
