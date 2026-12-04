/**
 * Gameplay-object visuals (each file is owned by one agent). Solaris, Ironvale and the three more-tracks courses share one set
 * (its builders restyle themselves for every course that is not Solaris); Synesthesia Rapids uses the neon set in ./neon.
 */
import type { PlayableTrackId } from '../../../core/types';
import type { SceneryModule } from '../kit/types';
import { CALDERA_GAMEPLAY } from '../caldera/gameplay';
import { buildBoosters } from './boosters';
import { buildCheckpoints } from './checkpoints';
import { buildCurtains } from './curtains';
import { buildDestructibles } from './destructibles';
import { buildGates } from './gates';
import { buildHazards } from './hazards';
import { GAMEPLAY_SLOTS, NEON_GAMEPLAY_BUILDERS, type GameplaySlot } from './neon';
import { buildObstacles } from './obstacles';
import { buildPickups } from './pickups';
import { buildRamps } from './ramps';
import { buildRings } from './rings';
import { buildStartGantry } from './startGantry';
import { FROSTMAW_GAMEPLAY } from '../frostmaw/gameplay';

export const GAMEPLAY_THEME: Readonly<Record<PlayableTrackId, 'solaris' | 'industrial' | 'neon'>> = {
  solaris: 'solaris', ironvale: 'industrial', synesthesia: 'neon',
  // the three more-tracks courses dress the shared (industrial) set from their own scenery folders
  frostmaw: 'industrial', kowloon: 'industrial', caldera: 'industrial',
};

/**
 * Opt-in: a course's own builders for single slots (same layout inputs, same behaviour, its own look). Every slot not listed, and every
 * course not listed, keeps its theme's set. (Read at call time, like the sets below.)
 */
const courseSlots = (id: PlayableTrackId): Readonly<Partial<Record<GameplaySlot, SceneryModule>>> =>
  (id === 'caldera' ? CALDERA_GAMEPLAY : id === 'frostmaw' ? FROSTMAW_GAMEPLAY : {});

export const buildGameplayVisuals: SceneryModule = (ctx) => {
  // (built at call time: the neon and shared modules import helpers from each other's folders)
  const shared: Readonly<Record<GameplaySlot, SceneryModule>> = {
    startGantry: buildStartGantry, checkpoints: buildCheckpoints, pickups: buildPickups, rings: buildRings,
    hazards: buildHazards, ramps: buildRamps, obstacles: buildObstacles, destructibles: buildDestructibles,
    gates: buildGates, curtains: buildCurtains, boosters: buildBoosters,
  };
  const set = GAMEPLAY_THEME[ctx.id] === 'neon' ? NEON_GAMEPLAY_BUILDERS : shared;
  const own = courseSlots(ctx.id);
  for (const slot of GAMEPLAY_SLOTS) (own[slot] ?? set[slot])(ctx);
};
