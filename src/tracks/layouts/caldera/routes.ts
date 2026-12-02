/**
 * STUB: the secrets agent replaces this file wholesale. The contract below is fixed (docs/tracks/caldera-layout.md).
 *
 * The hidden routes of Caldera Abyss and everything that lives on them. `caldera.ts` appends `branches` to the main loop,
 * numbers a route ramp `rampBase + its index in items.ramps` (the main loop's ramps come first), merges the rings of all
 * branches into course order, and sets `secretCount` from meta.ts. The sites a route may use are SECRET_SPOTS in landmarks.ts.
 */
import type {
  BoosterDef, BranchDef, CatastropheDef, CurtainDef, DestructibleDef, GateDef, HazardDef, ObstacleDef, PickupDef, RampDef,
  RingDef, TunnelDef,
} from '../../../core/types';

export interface RouteItems {
  pickups: PickupDef[];
  rings: RingDef[];
  ramps: RampDef[];
  obstacles: ObstacleDef[];
  destructibles: DestructibleDef[];
  hazards: HazardDef[];
  boosters: BoosterDef[];
  gates: GateDef[];
  curtains: CurtainDef[];
  tunnels: TunnelDef[];
  catastrophes: CatastropheDef[];
}

export function buildRoutes(_ctx: { main: BranchDef; rampBase: number; catastropheIds: readonly string[] }): {
  branches: BranchDef[];
  items: RouteItems;
} {
  return {
    branches: [],
    items: {
      pickups: [], rings: [], ramps: [], obstacles: [], destructibles: [], hazards: [], boosters: [], gates: [], curtains: [],
      tunnels: [], catastrophes: [],
    },
  };
}
