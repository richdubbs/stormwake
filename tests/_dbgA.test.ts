import { it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { DebugPatch } from '../src/tracks/scenery/terrain/emit';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
it('dbgA', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  const dbg: DebugPatch[] = [];
  buildChannelTerrain(parts.ctx, undefined, dbg);
  for (const k of parts.terrain.skylights) console.log('sky', JSON.stringify(k));
  for (const p of dbg) {
    if (!p.label.startsWith('skylight')) continue;
    for (const r of [0, 1, p.rows - 1]) {
      const ys: string[] = []; const rad: string[] = [];
      for (let c = 0; c < p.cols; c += Math.max(1, Math.floor(p.cols / 8))) { const o = (r * p.cols + c) * 3; ys.push(p.pts[o + 1]!.toFixed(1)); }
      console.log(p.label, 'row', r, 'cols', p.cols, 'y', ys.join(' '));
    }
  }
});
