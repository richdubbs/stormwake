/**
 * Synesthesia Rapids scenery modules in build order, and the course's terrain style.
 *
 * Wiring (integration): buildTrackRuntime runs `synesthesiaModules` for id 'synesthesia' (with the NEON gameplay
 * theme), terrain/index.ts styleFor returns `synesthesiaTerrainStyle`, and ctx.trip carries the App's
 * TripUniforms. Gameplay props (gantry, checkpoints, ramps with step lamps, whale jaws, boosters, pickups) are
 * dynamic/neon's; the water, sky, post effects and VFX have their own packages.
 *
 * The rebuilt ride adds two registries, each culled by distance (interiors/kit.withRoomCulling): the nine rooms of the hidden
 * routes (interiors/index.ts) and the six main-line set pieces (ride/index.ts). The effect modules above them are the ones
 * the owner liked, re-anchored on the new lap's named landmarks (layouts/ride/landmarks.ts).
 */
import type { SceneryModule } from '../kit/types';
import { buildSynCanyon } from './canyon';
import { buildSynCathedral } from './cathedral';
import { buildSynDropSet } from './dropSet';
import { buildSynEdges } from './edges';
import { buildSynEgo } from './ego';
import { buildSynGuide } from './guide';
import { buildSynInteriors } from './interiors';
import { buildSynLensGuard } from './lensGuard';
import { buildSynLotus } from './lotus';
import { buildSynMonoliths } from './monoliths';
import { buildSynRide } from './ride';
import { buildSynSkyRibbon } from './skyRibbon';
import { buildSynVortex } from './vortex';
import { buildSynWhales } from './whales';

export const synesthesiaModules: readonly SceneryModule[] = [
  // first: it sets the pattern detail the materials after it are built with
  buildSynGuide,
  // zone 1
  buildSynCanyon, buildSynLotus,
  // zone 2
  buildSynSkyRibbon, buildSynWhales,
  // zone 3
  buildSynCathedral, buildSynMonoliths, buildSynDropSet, buildSynVortex,
  // zone 4
  buildSynEgo,
  // the nine hidden rooms, then the main-line set pieces
  buildSynInteriors, buildSynRide,
  // the whole lap
  buildSynEdges,
  // last: it looks at the camera and the drawn boats just before the frame is drawn (it adds no mesh)
  buildSynLensGuard,
];

export { synesthesiaTerrainStyle } from './terrainStyle';
export { buildSynInteriors, interiorBuilders } from './interiors';
export { buildSynRide, ridePieces } from './ride';
export type { SynBuildContext } from './synKit';
