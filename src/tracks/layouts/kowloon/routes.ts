/**
 * PLACEHOLDER: replaced WHOLESALE by the secrets agent. The main agent never edits this file again.
 *
 * The contract kowloon.ts assembles against (keep these names and shapes when replacing):
 *
 *   buildRoutes({ main, rampBase, catastropheIds }) -> { branches, items }
 *
 *   main            the main loop (branch 0) as built by main.ts, to read geometry from
 *   rampBase        how many ramps the MAIN LOOP has (landmarks.ts RAMP_SPOTS.length): a route ramp's layout index is
 *                   rampBase + its index in items.ramps, so a route's `secret.feederRamps` is built from this
 *   catastropheIds  the ids of the catastrophes the main loop defines (['monorailCollapse']): a route that opens after one
 *                   names it in BranchDef.catastrophe
 *   branches        the hidden routes, branch 1.., each a `kind: 'alt'` BranchDef with a `secret` and a one-sided `doorway`
 *   items           everything that lies ON the routes (and the route-side catastrophe pieces), merged by kowloon.ts into
 *                   the layout: ramps after the main loop's, rings sorted into course order by main distance with the main
 *                   loop's, everything else appended. The main loop has 29 rings; the layout allows 36 in all, so the routes
 *                   share at most 7 (one on a route that skips main rings is what the slalom needs).
 *
 * The main loop reserves five stretches for the routes (landmarks.ts SECRET_SPOTS): the Atrium Skylight off-ramp, the market-stall
 * alley, the rain-curtain culvert, the garage shutter and the monorail-collapse gap. Nothing of the main loop stands in them.
 */
import type {
  BranchDef, CatastropheDef, CurtainDef, DestructibleDef, GateDef, HazardDef, ObstacleDef, PickupDef, RampDef, RingDef, TunnelDef,
} from '../../../core/types';
import type { TrackLayout } from '../../../core/types';

export interface RouteItems {
  pickups: PickupDef[];
  rings: RingDef[];
  ramps: RampDef[];
  obstacles: ObstacleDef[];
  destructibles: DestructibleDef[];
  hazards: HazardDef[];
  boosters: TrackLayout['boosters'];
  gates: GateDef[];
  curtains: CurtainDef[];
  tunnels: TunnelDef[];
  catastrophes: CatastropheDef[];
}

export interface RouteContext {
  main: BranchDef;
  rampBase: number;
  catastropheIds: readonly string[];
}

/** The stub: no hidden routes yet. */
export function buildRoutes(_ctx: RouteContext): { branches: BranchDef[]; items: RouteItems } {
  return {
    branches: [],
    items: {
      pickups: [], rings: [], ramps: [], obstacles: [], destructibles: [], hazards: [], boosters: [], gates: [], curtains: [],
      tunnels: [], catastrophes: [],
    },
  };
}
