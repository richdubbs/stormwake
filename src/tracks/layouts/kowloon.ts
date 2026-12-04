/**
 * KOWLOON DELUGE (track 2), built as a theme-park ride: a 5149 m lap of 16 named stretches, 3 laps. Everything about the ride is
 * in docs/tracks/kowloon-layout.md; this file only ASSEMBLES it:
 *
 *   kowloon/main.ts       the closed main loop (branch 0): the turtle plan and its attribute envelopes
 *   kowloon/landmarks.ts  the named places, the set pieces, the secret spots, every main-loop device
 *   kowloon/items.ts      pickups, rings, hazards, obstacles, smashables, ramps, boosters, curtains, tunnels, checkpoints, zones,
 *                         the lap-3 monorail collapse, pars
 *   kowloon/routes.ts     the hidden routes (branches 1..) and what lies on them: the SECRETS agent's file
 *   kowloon/meta.ts       the numbers other registries read without building the layout
 *
 * The waves of the course live in the catalog entry (trackCatalog.ts), not here. The sim reads only plain data from here.
 */
import type {
  BranchDef, CatastropheDef, CurtainDef, DestructibleDef, GateDef, HazardDef, ObstacleDef, PickupDef, RampDef, RingDef, TrackLayout,
} from '../../core/types';
import { TrackSpline } from '../TrackSpline';
import { fitRampsToGrade } from '../ramps';
import {
  buildBoosters, buildCatastrophes, buildCheckpoints, buildCurtains, buildDestructibles, buildHazards, buildLandingZones, buildObstacles,
  buildPickups, buildRamps, buildRings, buildTunnels, kowloonPars,
} from './kowloon/items';
import { CATASTROPHE, KOWLOON_START_S, RAMP_SPOTS } from './kowloon/landmarks';
import { buildKowloonMain } from './kowloon/main';
import { SECRET_COUNT } from './kowloon/meta';
import { buildRoutes } from './kowloon/routes';

export { SET_PIECES, KOWLOON_RIDES, KOWLOON_SECTORS, SECRET_SPOTS, CATASTROPHE as KOWLOON_CATASTROPHE } from './kowloon/landmarks';

/** The data of the whole layout, built once and cloned for every caller. */
interface Assembled {
  branches: BranchDef[];
  pickups: PickupDef[]; rings: RingDef[]; ramps: RampDef[]; obstacles: ObstacleDef[]; destructibles: DestructibleDef[];
  hazards: HazardDef[]; boosters: TrackLayout['boosters']; gates: GateDef[]; curtains: CurtainDef[];
  tunnels: TrackLayout['tunnels']; catastrophes: CatastropheDef[];
}

let assembled: Assembled | null = null;

function assemble(): Assembled {
  const main = buildKowloonMain();
  const catastrophes = buildCatastrophes();
  const ramps = buildRamps();
  const routes = buildRoutes({ main, rampBase: RAMP_SPOTS.length, catastropheIds: [CATASTROPHE.id] });
  const branches: BranchDef[] = [main, ...routes.branches];
  const spline = new TrackSpline(branches);
  const it = routes.items;
  // rings of the main loop and the routes in course order (the layout rule); a stable sort keeps equal distances as listed
  const rings = [...buildRings(), ...it.rings]
    .map((r, i) => ({ r, i, at: spline.mainSAt(r.branch, r.s) }))
    .sort((x, y) => x.at - y.at || x.i - y.i)
    .map((x) => x.r);
  return {
    branches,
    pickups: [...buildPickups(), ...it.pickups],
    rings,
    ramps: fitRampsToGrade([...ramps, ...it.ramps], spline),
    obstacles: [...buildObstacles(), ...it.obstacles],
    destructibles: [...buildDestructibles(), ...it.destructibles],
    hazards: [...buildHazards(), ...it.hazards],
    boosters: [...buildBoosters(), ...it.boosters],
    gates: it.gates,
    curtains: [...buildCurtains(), ...it.curtains],
    tunnels: [...buildTunnels(), ...it.tunnels],
    catastrophes: [...catastrophes, ...it.catastrophes],
  };
}

export function createKowloonLayout(): TrackLayout {
  if (!assembled) assembled = assemble();
  const a = structuredClone(assembled);
  return {
    id: 'kowloon', laps: 3, branches: a.branches, startS: KOWLOON_START_S, initialCountdown: 28,
    checkpoints: buildCheckpoints(), pickups: a.pickups, ramps: a.ramps, obstacles: a.obstacles, destructibles: a.destructibles,
    rings: a.rings, hazards: a.hazards, boosters: a.boosters, gates: a.gates, curtains: a.curtains, tunnels: a.tunnels,
    catastrophes: a.catastrophes, landingZones: buildLandingZones(), par: kowloonPars(),
    // ramps launch by speed and slope alone, for the player and for rivals (TrackLayout.rampLaunch)
    rampLaunch: 'planar',
    // no recordVersion: a new course keeps the plain `kowloon:<mode>` record key (core/SettingsStore.ts RECORD_VERSIONS has none)
    // five hidden finds (meta.ts SECRET_COUNT is what the settings store and the results screen read without building this)
    secretCount: SECRET_COUNT,
  };
}
