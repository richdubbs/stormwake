/** SCRATCH (gorge agent): the real runtime pipeline with only the gorge module, so other agents' in-flight edits cannot break previews. */
import type { ITrackRuntime, TrackRuntimeOptions } from '../src/core/contracts';
import { buildGameplayVisuals } from '../src/tracks/scenery/dynamic';
import { buildGorge } from '../src/tracks/scenery/ironvale/gorge';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

export function buildTrackRuntime(opts: TrackRuntimeOptions): ITrackRuntime {
  const parts = createBuildContext(opts);
  const { ctx } = parts;
  buildChannelTerrain(ctx);
  buildGameplayVisuals(ctx);
  if (!new URLSearchParams(location.search).has('nogorge')) buildGorge(ctx);
  parts.kit.flush(parts.root);
  return new TrackRuntime(
    opts.layout, opts.spline, parts.root, parts.kit, parts.fx, parts.lights, parts.dynamics,
    parts.mist, parts.waterfalls, parts.terrain.ground,
  );
}
