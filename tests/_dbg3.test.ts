import { it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { DebugPatch } from '../src/tracks/scenery/terrain/emit';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';

it('dbg3', () => {
  const [id, br, s, uu] = (process.env.DBG ?? 'solaris,0,433,27').split(',');
  const layout = getTrackLayout(id as 'solaris');
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  const dbg: DebugPatch[] = [];
  buildChannelTerrain(parts.ctx, undefined, dbg);
  const sm = createTrackSample();
  spline.sampleAt(Number(br), Number(s), 0, sm);
  const x = sm.cx + sm.rx * Number(uu); const z = sm.cz + sm.rz * Number(uu);
  console.log('probe', x.toFixed(1), z.toFixed(1), 'water', (sm.cy + Number(uu) * sm.bankTan).toFixed(2), 'hw', sm.halfWidth.toFixed(1));
  for (const p of dbg) {
    for (let r = p.r0; r < p.r1; r++) for (let c = p.c0; c < p.c1; c++) {
      if (p.skip?.(r, c)) continue;
      const g = (rr: number, cc: number): number[] => { const o = (rr * p.cols + cc) * 3; return [p.pts[o]!, p.pts[o + 1]!, p.pts[o + 2]!]; };
      const A = g(r, c); const B = g(r, c + 1); const C = g(r + 1, c); const D = g(r + 1, c + 1);
      for (const [a, b, d] of [[A, B, C], [B, D, C]] as number[][][]) {
        const det = (b![0]! - a![0]!) * (d![2]! - a![2]!) - (d![0]! - a![0]!) * (b![2]! - a![2]!);
        if (Math.abs(det) < 1e-9) continue;
        const u1 = ((x - a![0]!) * (d![2]! - a![2]!) - (d![0]! - a![0]!) * (z - a![2]!)) / det;
        const v1 = ((b![0]! - a![0]!) * (z - a![2]!) - (x - a![0]!) * (b![2]! - a![2]!)) / det;
        if (u1 < 0 || v1 < 0 || u1 + v1 > 1) continue;
        const y = a![1]! + (b![1]! - a![1]!) * u1 + (d![1]! - a![1]!) * v1;
        console.log(p.label, 'row', r, 'col', c, 'y', y.toFixed(2), JSON.stringify([a, b, d].map((q) => q!.map((n) => +n.toFixed(1)))));
      }
    }
  }
});
