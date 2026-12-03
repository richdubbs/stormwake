/**
 * CALDERA ABYSS's own look for the gameplay objects it replaces (the shared set in ../../dynamic is the other courses'). The runtime
 * asks `../../dynamic/index.ts`, which uses these for the course `caldera` and the shared builders for every slot not listed here
 * (pickups, rings; the hazards are the shared ones with the debris chains restyled). Every builder keeps the layout's positions, sizes, timings and group names; only the look differs.
 */
import type { GameplaySlot } from '../../dynamic/neon';
import type { SceneryModule } from '../../kit/types';
import { buildCalderaBoosters } from './boosters';
import { buildCalderaCheckpoints } from './checkpoints';
import { buildCalderaCurtains } from './curtains';
import { buildCalderaDestructibles } from './destructibles';
import { buildCalderaGates } from './gates';
import { buildCalderaHazards } from './hazards';
import { buildCalderaObstacles } from './obstacles';
import { buildCalderaRamps } from './ramps';
import { buildCalderaStartGantry } from './startGantry';

export const CALDERA_GAMEPLAY: Readonly<Partial<Record<GameplaySlot, SceneryModule>>> = {
  startGantry: buildCalderaStartGantry,
  checkpoints: buildCalderaCheckpoints,
  hazards: buildCalderaHazards,
  ramps: buildCalderaRamps,
  obstacles: buildCalderaObstacles,
  destructibles: buildCalderaDestructibles,
  gates: buildCalderaGates,
  curtains: buildCalderaCurtains,
  boosters: buildCalderaBoosters,
};
