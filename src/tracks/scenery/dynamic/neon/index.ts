/**
 * NEON gameplay-object theme (Synesthesia Rapids). Every builder is a SceneryModule with the same signature and the
 * same layout inputs as its shared counterpart in ../, so wiring the theme is one table lookup: see
 * NEON_GAMEPLAY_BUILDERS. Run them in GAMEPLAY_SLOTS order (the order of the shared buildGameplayVisuals).
 *
 * `gates` is the shared builder: this course has none and the neon theme does not restyle them.
 */
import type { SceneryModule } from '../../kit/types';
import { buildGates } from '../gates';
import { buildNeonBoosters } from './boosters';
import { buildNeonCheckpoints } from './checkpoints';
import { buildNeonCurtains } from './curtains';
import { buildNeonDestructibles } from './destructibles';
import { buildNeonHazards } from './hazards';
import { buildNeonObstacles } from './obstacles';
import { buildNeonPickups } from './pickups';
import { buildNeonRamps } from './ramps';
import { buildNeonRings } from './rings';
import { buildNeonStartGantry } from './startGantry';

export const GAMEPLAY_SLOTS = [
  'startGantry', 'checkpoints', 'pickups', 'rings', 'hazards', 'ramps', 'obstacles', 'destructibles', 'gates',
  'curtains', 'boosters',
] as const;
export type GameplaySlot = (typeof GAMEPLAY_SLOTS)[number];

export const NEON_GAMEPLAY_BUILDERS: Readonly<Record<GameplaySlot, SceneryModule>> = Object.freeze({
  startGantry: buildNeonStartGantry,
  checkpoints: buildNeonCheckpoints,
  pickups: buildNeonPickups,
  rings: buildNeonRings,
  hazards: buildNeonHazards,
  ramps: buildNeonRamps,
  obstacles: buildNeonObstacles,
  destructibles: buildNeonDestructibles,
  gates: buildGates,
  curtains: buildNeonCurtains,
  boosters: buildNeonBoosters,
});

export const buildNeonGameplayVisuals: SceneryModule = (ctx) => {
  for (const slot of GAMEPLAY_SLOTS) NEON_GAMEPLAY_BUILDERS[slot](ctx);
};

export {
  buildNeonBoosters, buildNeonCheckpoints, buildNeonCurtains, buildNeonDestructibles, buildNeonHazards,
  buildNeonObstacles, buildNeonPickups, buildNeonRamps, buildNeonRings, buildNeonStartGantry,
};
