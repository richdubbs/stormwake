/**
 * Scenery runtime entry point (spec sections 6, 4.5, 11.2).
 *
 * Order: BuildContext -> generic channel terrain -> gameplay-object visuals (shared) -> the per-track
 * sector modules -> SceneKit flush into the runtime group. Everything is built synchronously; the caller
 * awaits `materials.ready` first when it uses the PBR forge.
 */
import type { ITrackRuntime, TrackRuntimeOptions } from '../core/contracts';
import { buildGameplayVisuals } from './scenery/dynamic';
import { ironvaleModules } from './scenery/ironvale';
import { applyBudgetPass } from './scenery/runtime/BudgetPass';
import { createBuildContext, installBudgetPartition } from './scenery/runtime/context';
import { TrackRuntime } from './scenery/runtime/TrackRuntime';
import { solarisModules } from './scenery/solaris';
import { buildChannelTerrain } from './scenery/terrain';

export function buildTrackRuntime(opts: TrackRuntimeOptions): ITrackRuntime {
  const parts = createBuildContext(opts);
  const { ctx } = parts;
  buildChannelTerrain(ctx);
  buildGameplayVisuals(ctx);
  const modules = opts.layout.id === 'solaris' ? solarisModules : ironvaleModules;
  for (const build of modules) build(ctx);
  installBudgetPartition(parts);
  parts.kit.flush(parts.root);
  const visibility = applyBudgetPass(parts);
  return new TrackRuntime(
    opts.layout, opts.spline, parts.root, parts.kit, parts.fx, parts.lights, parts.dynamics,
    parts.mist, parts.waterfalls, parts.terrain.ground, visibility, parts.leftovers,
  );
}
