/**
 * START BAY — MARINA PROMENADE (main s 0 - 420, Elev 0, 95 m runway). Spec: STORMWAKE_PROMPT 6.3.
 *
 * The starting gantry itself is built by dynamic/startGantry.ts; this module dresses the bay around it:
 *   startBayPillars  the monumental twin-pillar marble harbor mouth at s ~ 420 (dresses the pylon obstacles)
 *   startBayYachts   anchored luxury yachts rocking on the swells (instanced, sinusoidal pitch / roll / heave)
 *   startBayMarina   spectator docks, crowd, bunting, finger piers, buoys, lamps, harbor master, quay details
 *   startBayVillas   terracotta-and-whitewash villas climbing the 110 m limestone cliff on the port side
 */
import type { SceneryModule } from '../kit/types';
import { Env, startBayReport } from './startBayCommon';
import { buildHarborMouth } from './startBayPillars';
import { buildCrowd, type CrowdSpot } from './startBayCrowd';
import { buildMarina } from './startBayMarina';
import { buildVillas } from './startBayVillas';
import { buildYachts } from './startBayYachts';

export const buildStartBay: SceneryModule = (ctx) => {
  const env = new Env(ctx);
  startBayReport.villas.length = 0;
  const spots: CrowdSpot[] = [];
  ctx.addDynamic(buildHarborMouth(env, spots));
  buildVillas(env);
  ctx.addDynamic(buildYachts(env));
  ctx.addDynamic(buildMarina(env, spots));
  startBayReport.spots = spots.length;
  const crowd = buildCrowd(ctx, spots);
  if (crowd) ctx.addDynamic(crowd);
};
