/**
 * STUB, NOT OWNED BY THE MAIN AGENT: the secrets agent replaces this file wholesale.
 *
 * The contract layouts/frostmaw.ts relies on (keep it exactly):
 *   buildRoutes({ main, rampBase, catastropheIds }) returns the hidden routes (branches 1..n, every one `kind: 'alt'` with a
 *   `secret`, a `doorway` and `ai: 'never'`) and every item that lies ON them.
 *   - `main` is the finished main loop (branch 0) the routes leave and rejoin; its `s` is main-line arc length.
 *   - `rampBase` is the number of main-loop ramps (landmarks FROST_RAMPS.length): a route ramp's index in layout.ramps is
 *     `rampBase + its index in items.ramps` (that is what SecretDef.feederRamps must hold).
 *   - `catastropheIds` are the ids of the main loop's catastrophes (FROST_CATASTROPHE.id, 'calving'): a route that opens only
 *     after one carries `BranchDef.catastrophe = id`.
 * frostmaw.ts appends the branches, merges the items (ramps main first, rings of every branch sorted into course order by main
 * distance, everything else after the main loop's), sets `secretCount` from meta.ts SECRET_COUNT and checks nothing else.
 * Candidate places for the mouths and rejoins are landmarks.ts FROST_SECRET_SPOTS.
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

export function buildRoutes(ctx: { main: BranchDef; rampBase: number; catastropheIds: readonly string[] }): { branches: BranchDef[]; items: RouteItems } {
  void ctx;
  return {
    branches: [],
    items: {
      pickups: [], rings: [], ramps: [], obstacles: [], destructibles: [], hazards: [], boosters: [], gates: [], curtains: [],
      tunnels: [], catastrophes: [],
    },
  };
}
