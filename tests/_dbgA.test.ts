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
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  const dbg: DebugPatch[] = [];
  buildChannelTerrain(parts.ctx, undefined, dbg);
  const k = parts.terrain.skylights[0]!;
  const found = new Map<string, number>();
  const samples: string[] = [];
  for (const p of dbg) {
    for (let r = p.r0; r < p.r1; r++) for (let c = p.c0; c < p.c1; c++) {
      if (p.skip?.(r, c)) continue;
      for (const [rr, cc] of [[r, c], [r, c + 1], [r + 1, c], [r + 1, c + 1]] as number[][]) {
        const o = (rr * p.cols + cc) * 3;
        const x = p.pts[o]!, y = p.pts[o + 1]!, z = p.pts[o + 2]!;
        if (Math.hypot(x - k.x, z - k.z) < 12 && y > 14 && y < 30) {
          found.set(p.label, (found.get(p.label) ?? 0) + 1);
          if (samples.length < 6) samples.push(`${p.label} r${rr} c${cc} (${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}) d=${Math.hypot(x - k.x, z - k.z).toFixed(1)}`);
        }
      }
    }
  }
  console.log('skylight', JSON.stringify(k));
  console.log('FOUND', JSON.stringify([...found.entries()]));
  console.log(samples.join('\n'));
});
