/**
 * World features: pickups, boosters, gates, hazards, destructibles, obstacles, walls, boat-boat contacts,
 * catastrophes. PLACEHOLDER: replaced by the full implementation.
 */
import type { SimContext, SimFeatures } from './internal';

export function createWorldSystem(_ctx: SimContext): SimFeatures {
  return {
    beginTick() {},
    preBoat() {},
    postBoat() {},
    pairs() {},
    endTick() {},
    setLeaderProgress() {},
  };
}
