/**
 * Scenery runtime entry point (spec sections 6, 4.5, 11.2).
 *
 * Order: BuildContext -> generic channel terrain -> gameplay-object visuals (shared) -> the per-track
 * sector modules -> SceneKit flush into the runtime group. Everything is built synchronously; the caller
 * awaits `materials.ready` first when it uses the PBR forge.
 */
import type { PlayableTrackId } from '../core/types';
import { buildGameplayVisuals } from './scenery/dynamic';
import { calderaModules } from './scenery/caldera';
import { frostmawModules } from './scenery/frostmaw';
import { ironvaleModules } from './scenery/ironvale';
import { kowloonModules } from './scenery/kowloon';
import { applyBudgetPass } from './scenery/runtime/BudgetPass';
import { createBuildContext, installBudgetPartition, type SceneryOptions } from './scenery/runtime/context';
import { TrackRuntime } from './scenery/runtime/TrackRuntime';
import { solarisModules } from './scenery/solaris';
import { synesthesiaModules } from './scenery/synesthesia';
import type { SceneryModule } from './scenery/kit/types';
import { buildChannelTerrain } from './scenery/terrain';

const SECTOR_MODULES: Readonly<Record<PlayableTrackId, readonly SceneryModule[]>> = {
  solaris: solarisModules,
  ironvale: ironvaleModules,
  frostmaw: frostmawModules,
  kowloon: kowloonModules,
  caldera: calderaModules,
  synesthesia: synesthesiaModules,
};

export type { SceneryOptions } from './scenery/runtime/context';
export type { SceneryRuntimeHooks, WaterfallEmitter } from './scenery/runtime/TrackRuntime';
export type { SceneryBoats } from './scenery/kit/types';

export function buildTrackRuntime(opts: SceneryOptions): TrackRuntime {
  const parts = createBuildContext(opts);
  const { ctx } = parts;
  buildChannelTerrain(ctx);
  buildGameplayVisuals(ctx);
  for (const build of SECTOR_MODULES[opts.layout.id]) build(ctx);
  installBudgetPartition(parts);
  parts.kit.flush(parts.root);
  const visibility = applyBudgetPass(parts);
  return new TrackRuntime(
    opts.layout, opts.spline, parts.root, parts.kit, parts.fx, parts.lights, parts.dynamics,
    parts.mist, parts.waterfalls, parts.terrain.ground, visibility, parts.leftovers, parts.boats,
  );
}
