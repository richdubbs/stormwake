/**
 * NEON gameplay-object theme (Synesthesia Rapids). Every builder is a SceneryModule with the same signature and the
 * same layout inputs as its shared counterpart in ../, so wiring the theme is one table lookup: see
 * NEON_GAMEPLAY_BUILDERS. Run them in GAMEPLAY_SLOTS order (the order of the shared buildGameplayVisuals).
 *
 * The ride's art set (docs/tracks/synesthesia-ride-design.md, change 9) lives in four of the slots:
 *   curtains      CurtainDef.style: jaws (the default) | waterfall | veil | mirror
 *   gates         the iris (every gate of a neon layout is drawn as one; the neon course has no floodgates)
 *   destructibles skins chosen from the layout (destructibleSkin): lattice | panel | petal | mirror | membrane
 *   ramps         a ramp that stands up after a catastrophe is a petal ('the-bloom') or a fallen organ pipe ('the-drop')
 */
import type { SceneryModule } from '../../kit/types';
import { buildNeonBoosters } from './boosters';
import { buildNeonCheckpoints } from './checkpoints';
import { buildNeonCurtains } from './curtains';
import { buildNeonDestructibles } from './destructibles';
import { buildNeonGates } from './gates';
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
  gates: buildNeonGates,
  curtains: buildNeonCurtains,
  boosters: buildNeonBoosters,
});

export const buildNeonGameplayVisuals: SceneryModule = (ctx) => {
  for (const slot of GAMEPLAY_SLOTS) NEON_GAMEPLAY_BUILDERS[slot](ctx);
};

export {
  buildNeonBoosters, buildNeonCheckpoints, buildNeonCurtains, buildNeonDestructibles, buildNeonGates, buildNeonHazards,
  buildNeonObstacles, buildNeonPickups, buildNeonRamps, buildNeonRings, buildNeonStartGantry,
};
