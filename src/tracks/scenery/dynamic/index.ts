/** Gameplay-object visuals shared by both tracks (each file is owned by one agent). */
import type { SceneryModule } from '../kit/types';
import { buildBoosters } from './boosters';
import { buildCheckpoints } from './checkpoints';
import { buildCurtains } from './curtains';
import { buildDestructibles } from './destructibles';
import { buildGates } from './gates';
import { buildHazards } from './hazards';
import { buildObstacles } from './obstacles';
import { buildPickups } from './pickups';
import { buildRamps } from './ramps';
import { buildRings } from './rings';
import { buildStartGantry } from './startGantry';

export const buildGameplayVisuals: SceneryModule = (ctx) => {
  buildStartGantry(ctx);
  buildCheckpoints(ctx);
  buildPickups(ctx);
  buildRings(ctx);
  buildHazards(ctx);
  buildRamps(ctx);
  buildObstacles(ctx);
  buildDestructibles(ctx);
  buildGates(ctx);
  buildCurtains(ctx);
  buildBoosters(ctx);
};
