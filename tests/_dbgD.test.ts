import { it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { DebugPatch } from '../src/tracks/scenery/terrain/emit';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
it('dbgD', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  const dbg: DebugPatch[] = [];
  buildChannelTerrain(parts.ctx, undefined, dbg);
  for (const p of dbg) {
    if (p.kind !== 'mossRock') continue;
    let n = 0; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let r = p.r0; r < p.r1; r++) for (let c = p.c0; c < p.c1; c++) {
      if (p.skip?.(r, c)) continue;
      n++;
      for (const [rr, cc] of [[r, c], [r + 1, c + 1]] as number[][]) { const o = (rr! * p.cols + cc!) * 3; x0 = Math.min(x0, p.pts[o]!); x1 = Math.max(x1, p.pts[o]!); z0 = Math.min(z0, p.pts[o + 2]!); z1 = Math.max(z1, p.pts[o + 2]!); y0 = Math.min(y0, p.pts[o + 1]!); y1 = Math.max(y1, p.pts[o + 1]!); }
    }
    console.log('MOSS', p.label, 'rows', p.r0, p.r1, 'cols', p.c0, p.c1, 'quads', n, 'x', x0.toFixed(0), x1.toFixed(0), 'z', z0.toFixed(0), z1.toFixed(0), 'y', y0.toFixed(0), y1.toFixed(0));
  }
});
