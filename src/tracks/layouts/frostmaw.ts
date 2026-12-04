/**
 * FROSTMAW FJORD (track 3): a 4858 m counter-clockwise lap of ten named sectors, 3 laps, "Arctic Technical". Everything about
 * the shape is in docs/tracks/frostmaw-layout.md; this file only ASSEMBLES it:
 *
 *   frostmaw/main.ts       the closed main loop (branch 0): the turtle plan and the envelopes
 *   frostmaw/landmarks.ts  sectors, set pieces, the catastrophe, every main-loop ramp / booster / curtain / tunnel /
 *                          destructible position, the places reserved for the hidden routes, a world-position helper
 *   frostmaw/items.ts      pickups, rings, hazards, obstacles, destructibles, ramps, boosters, curtains, tunnel, checkpoints,
 *                          landing zones, the lap-2 calving, the pars
 *   frostmaw/routes.ts     the hidden routes and every item on them (the secrets agent's; a stub until it lands)
 *   frostmaw/meta.ts       the few numbers other registries read without building the layout
 *   frostmaw/secrets.ts    the facts of every hidden route (the secrets agent's)
 *
 * RAMPS, in this order: the main-loop ramps of landmarks FROST_RAMPS (the calving slab, the bow wave, the stern wake, the
 * skerry hop, the floe jump), then the route ramps. A route ramp's index is FROST_RAMPS.length + its index in the route items;
 * routes.ts is told that base.
 *
 * Sim code reads only plain data from here. The waves of the course live in the catalog entry (trackCatalog.ts), not here.
 */
import type {
  BranchDef, CatastropheDef, CurtainDef, DestructibleDef, GateDef, HazardDef, ObstacleDef, PickupDef, RampDef, RingDef,
  TrackLayout,
} from '../../core/types';
import { TrackSpline } from '../TrackSpline';
import { fitRampsToGrade } from '../ramps';
import {
  buildFrostBoosters, buildFrostCachePods, buildFrostCatastrophes, buildFrostCheckpoints, buildFrostCurtains,
  buildFrostDestructibles, buildFrostHazards, buildFrostLandingZones, buildFrostObstacles, buildFrostPickups, buildFrostRamps,
  buildFrostRings, buildFrostTunnels, frostPars,
} from './frostmaw/items';
import { FROST_CATASTROPHE, FROST_LAP_M, FROST_RAMPS, FROST_SECTORS, FROST_SET_PIECES, FROST_START_S } from './frostmaw/landmarks';
import { buildFrostmawMain } from './frostmaw/main';
import { SECRET_COUNT } from './frostmaw/meta';
import { buildRoutes } from './frostmaw/routes';

// ───────────────────────────── 1. assembly ─────────────────────────────

/** The data of the whole layout, built once and cloned for every caller. */
interface Assembled {
  branches: BranchDef[];
  pickups: PickupDef[]; rings: RingDef[]; ramps: RampDef[]; obstacles: ObstacleDef[]; destructibles: DestructibleDef[];
  hazards: HazardDef[]; boosters: TrackLayout['boosters']; gates: GateDef[]; curtains: CurtainDef[];
  tunnels: TrackLayout['tunnels']; catastrophes: CatastropheDef[];
}

let assembled: Assembled | null = null;

function assemble(): Assembled {
  const main = buildFrostmawMain();
  const mainRamps = buildFrostRamps();
  const route = buildRoutes({ main, rampBase: mainRamps.length, catastropheIds: [FROST_CATASTROPHE.id] });
  const branches: BranchDef[] = [main, ...route.branches];
  const spline = new TrackSpline(branches);
  const it = route.items;

  // rings of the main loop and the routes in course order (the layout rule); a stable sort keeps equal distances as listed
  const rings = [...buildFrostRings(), ...it.rings]
    .map((r, i) => ({ r, i, at: spline.mainSAt(r.branch, r.s) }))
    .sort((x, y) => x.at - y.at || x.i - y.i)
    .map((x) => x.r);

  return {
    branches,
    pickups: [...buildFrostPickups(), ...buildFrostCachePods(), ...it.pickups],
    rings,
    ramps: fitRampsToGrade([...mainRamps, ...it.ramps], spline),
    obstacles: [...buildFrostObstacles(), ...it.obstacles],
    destructibles: [...buildFrostDestructibles(), ...it.destructibles],
    hazards: [...buildFrostHazards(), ...it.hazards],
    boosters: [...buildFrostBoosters(), ...it.boosters],
    gates: it.gates,
    curtains: [...buildFrostCurtains(), ...it.curtains],
    tunnels: [...buildFrostTunnels(), ...it.tunnels],
    catastrophes: [...buildFrostCatastrophes(), ...it.catastrophes],
  };
}

// ───────────────────────────── 2. layout ─────────────────────────────

export function createFrostmawLayout(): TrackLayout {
  if (!assembled) assembled = assemble();
  const a = structuredClone(assembled);
  return {
    id: 'frostmaw', laps: 3, branches: a.branches, startS: FROST_START_S, initialCountdown: 27,
    checkpoints: buildFrostCheckpoints(), pickups: a.pickups, ramps: a.ramps, obstacles: a.obstacles,
    destructibles: a.destructibles, rings: a.rings, hazards: a.hazards, boosters: a.boosters, gates: a.gates,
    curtains: a.curtains, tunnels: a.tunnels, catastrophes: a.catastrophes, landingZones: buildFrostLandingZones(),
    par: frostPars(),
    // ramps launch by speed and slope alone, for the player and for rivals (TrackLayout.rampLaunch)
    rampLaunch: 'planar',
    // (no recordVersion: a new course keeps the plain `frostmaw:<mode>` record key until its geometry changes after release)
    // the hidden finds of the course (meta.ts SECRET_COUNT; the registries read it without building the layout)
    secretCount: SECRET_COUNT,
  };
}

// ───────────────────────────── 3. exports for the catalog, scenery, audio, UI and docs teams ─────────────────────────

/** Real lap length of the main loop in metres (spline arc length 4858.0; the catalog shows 4900, within 2 percent). */
export const FROSTMAW_LAP_M = FROST_LAP_M;

/** The ten sectors of the lap (landmarks.ts FROST_SECTORS), for the scenery and the HUD. */
export const FROSTMAW_SECTORS = FROST_SECTORS;

/** The set pieces, the two signature ones first (Nuclear Icebreaker, Calving Glacier). */
export const SET_PIECES = FROST_SET_PIECES;

/** How many main-loop ramps stand before the first route ramp (the route builder is told the same number). */
export const FROSTMAW_RAMP_BASE = FROST_RAMPS.length;
