/**
 * CALDERA ABYSS (track 5): "the hardest ride, ends on the biggest jump". 5450 m, three laps, Expert Endgame Finale.
 *
 * A theme-park ride round a volcanic caldera, built from four files so that scenery, secrets and tests anchor on the same
 * numbers:
 *   caldera/main.ts       the plan (a turtle program, closed to a hundredth of a metre) and the attribute envelopes
 *   caldera/landmarks.ts  named sectors, set pieces, the catastrophe, hidden-route sites, a world-position helper
 *   caldera/items.ts      every pickup, ring, ramp, obstacle, hazard, booster, curtain, tunnel and checkpoint of the main loop
 *   caldera/routes.ts     the hidden routes and their items (the secrets agent's)
 *
 * This file only assembles. The waves of the course live in the catalog entry (trackCatalog.ts), not here. Documentation:
 * docs/tracks/caldera-layout.md.
 */
import type { BranchDef, TrackLayout } from '../../core/types';
import { TrackSpline } from '../TrackSpline';
import { fitRampsToGrade } from '../ramps';
import {
  CALDERA_COUNTDOWN, buildCalderaBoosters, calderaPars, buildCalderaCatastrophes, buildCalderaCheckpoints, buildCalderaCurtains,
  buildCalderaDestructibles, buildCalderaGates, buildCalderaHazards, buildCalderaObstacles, buildCalderaPickups, buildCalderaRamps,
  buildCalderaRings, buildCalderaTunnels,
} from './caldera/items';
import { CALDERA_START_S, CATASTROPHE_ID, buildCalderaLandingZones, SET_PIECES } from './caldera/landmarks';
import { buildCalderaMain } from './caldera/main';
import { SECRET_COUNT } from './caldera/meta';
import { buildRoutes } from './caldera/routes';

export { SET_PIECES };

type Assembled = Pick<
  TrackLayout,
  'branches' | 'pickups' | 'ramps' | 'obstacles' | 'destructibles' | 'rings' | 'hazards' | 'boosters' | 'gates' | 'curtains' | 'tunnels' | 'catastrophes'
>;

let assembled: Assembled | null = null;

function assemble(): Assembled {
  const main: BranchDef = buildCalderaMain();
  const mainRamps = buildCalderaRamps();
  const routes = buildRoutes({ main, rampBase: mainRamps.length, catastropheIds: [CATASTROPHE_ID] });
  const branches: BranchDef[] = [main, ...routes.branches];
  const spline = new TrackSpline(branches);
  const r = routes.items;

  // rings of the main loop and the routes in course order (the layout rule); a stable sort keeps equal distances as listed
  const rings = [...buildCalderaRings(), ...r.rings]
    .map((ring, i) => ({ ring, i, at: spline.mainSAt(ring.branch, ring.s) }))
    .sort((x, y) => x.at - y.at || x.i - y.i)
    .map((x) => x.ring);

  return {
    branches,
    pickups: [...buildCalderaPickups(), ...r.pickups],
    // a route ramp's layout index is rampBase + its index in r.ramps: the main loop's ramps come first
    ramps: fitRampsToGrade([...mainRamps, ...r.ramps], spline),
    obstacles: [...buildCalderaObstacles(), ...r.obstacles],
    destructibles: [...buildCalderaDestructibles(), ...r.destructibles],
    rings,
    hazards: [...buildCalderaHazards(), ...r.hazards],
    boosters: [...buildCalderaBoosters(), ...r.boosters],
    gates: [...buildCalderaGates(), ...r.gates],
    curtains: [...buildCalderaCurtains(), ...r.curtains],
    tunnels: [...buildCalderaTunnels(), ...r.tunnels],
    catastrophes: [...buildCalderaCatastrophes(), ...r.catastrophes],
  };
}

export function createCalderaLayout(): TrackLayout {
  if (!assembled) assembled = assemble();
  const a = structuredClone(assembled);
  return {
    id: 'caldera', laps: 3, branches: a.branches, startS: CALDERA_START_S, initialCountdown: CALDERA_COUNTDOWN,
    checkpoints: buildCalderaCheckpoints(), pickups: a.pickups, ramps: a.ramps, obstacles: a.obstacles,
    destructibles: a.destructibles, rings: a.rings, hazards: a.hazards, boosters: a.boosters, gates: a.gates,
    curtains: a.curtains, tunnels: a.tunnels, catastrophes: a.catastrophes, landingZones: buildCalderaLandingZones(),
    par: calderaPars(),
    // ramps launch by speed and slope alone, for the player and for rivals (TrackLayout.rampLaunch)
    rampLaunch: 'planar',
    secretCount: SECRET_COUNT,
  };
}
