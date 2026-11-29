// SCRATCH (grotto agent): terrain + gameplay visuals + grotto only, so other agents' modules cannot break the view.
import type { ITrackRuntime, TrackRuntimeOptions } from '../src/core/contracts';
import { buildGameplayVisuals } from '../src/tracks/scenery/dynamic';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { buildGrotto } from '../src/tracks/scenery/solaris/grotto';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

export function buildTrackRuntime(opts: TrackRuntimeOptions): ITrackRuntime {
  const parts = createBuildContext(opts);
  const { ctx } = parts;
  buildChannelTerrain(ctx);
  buildGameplayVisuals(ctx);
  buildGrotto(ctx);
  parts.kit.flush(parts.root);
  return new TrackRuntime(
    opts.layout, opts.spline, parts.root, parts.kit, parts.fx, parts.lights, parts.dynamics,
    parts.mist, parts.waterfalls, parts.terrain.ground,
  );
}
