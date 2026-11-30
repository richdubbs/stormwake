import type { PhysicalSfxId, SfxRecipe } from './types';
import { IMPACT_SFX } from './physicalImpacts';
import { HIT_SFX } from './physicalHits';
import { AMBIENCE_SFX } from './physicalAmbience';
import { SETPIECE_SFX } from './physicalSetpieces';

/**
 * Physical / noise-based sample recipes (see `PhysicalSfxId` in types.ts for the intended character of
 * each). Every recipe is a pure, deterministic, offline renderer: noise from a seeded `Rng`, layered as
 * sub-bass body + swept-noise mid body + bright transient + tail. Split across files by family:
 *   physicalImpacts.ts   launches, vaults, landings, slams, splashes, wakejump, super-start
 *   physicalHits.ts      wall/boat collisions, scrape, breakage, explosions
 *   physicalAmbience.ts  thunder, loops (rain / wind / waterfall / drips), tunnel impulse response
 *   physicalSetpieces.ts bridge shriek + collapse, barge impact, floodgates
 *   physicalHelpers.ts   shared DSP vocabulary (swept filters, modal rings, grains, echoes, ...)
 */
export const PHYSICAL_SFX: Record<PhysicalSfxId, SfxRecipe> = {
  ...IMPACT_SFX,
  ...HIT_SFX,
  ...AMBIENCE_SFX,
  ...SETPIECE_SFX,
};
