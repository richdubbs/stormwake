/**
 * FROSTMAW FJORD's own bodies for the shared gameplay objects (wired by ../../dynamic/index.ts for this course only). The layout
 * decides where every object stands and how big it is; these builders decide what it looks like. Slots not listed here (rings)
 * are drawn by the shared builders.
 */
import type { GameplaySlot } from '../../dynamic/neon';
import type { SceneryModule } from '../../kit/types';
import { buildFrostBoosters } from './boosters';
import { buildFrostCheckpoints } from './checkpoints';
import { buildFrostCurtains } from './curtains';
import { buildFrostDestructibles } from './destructibles';
import { buildFrostHazards, buildFrostPickups } from './extras';
import { buildFrostStartGantry } from './gantry';
import { buildFrostGates } from './gates';
import { buildFrostObstacles } from './obstacles';
import { buildFrostRamps } from './ramps';

export const FROSTMAW_GAMEPLAY: Readonly<Partial<Record<GameplaySlot, SceneryModule>>> = Object.freeze({
  startGantry: buildFrostStartGantry,
  checkpoints: buildFrostCheckpoints,
  pickups: buildFrostPickups,
  hazards: buildFrostHazards,
  ramps: buildFrostRamps,
  obstacles: buildFrostObstacles,
  destructibles: buildFrostDestructibles,
  curtains: buildFrostCurtains,
  boosters: buildFrostBoosters,
  gates: buildFrostGates,
});
