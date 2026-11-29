import { it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { DebugPatch } from '../src/tracks/scenery/terrain/emit';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
it('dbgD2', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  const dbg: DebugPatch[] = [];
  buildChannelTerrain(parts.ctx, undefined, dbg);
  // find thin triangles (aspect > 25) of modest size on the left wall rows
  let shown = 0;
  for (const p of dbg) {
    if (!p.label.startsWith('wall b0 side-1')) continue;
    for (let r = p.r0; r < p.r1; r++) for (let c = p.c0; c < p.c1; c++) {
      if (p.skip?.(r, c)) continue;
      const g = (rr: number, cc: number): number[] => { const o = (rr * p.cols + cc) * 3; return [p.pts[o]!, p.pts[o + 1]!, p.pts[o + 2]!]; };
      const A = g(r, c), B = g(r, c + 1), C = g(r + 1, c);
      const e = [Math.hypot(B[0]! - A[0]!, B[1]! - A[1]!, B[2]! - A[2]!), Math.hypot(C[0]! - A[0]!, C[1]! - A[1]!, C[2]! - A[2]!), Math.hypot(C[0]! - B[0]!, C[1]! - B[1]!, C[2]! - B[2]!)];
      const long = Math.max(...e);
      // area via cross
      const ux = B[0]! - A[0]!, uy = B[1]! - A[1]!, uz = B[2]! - A[2]!; const vx = C[0]! - A[0]!, vy = C[1]! - A[1]!, vz = C[2]! - A[2]!;
      const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      const height = 2 * area / long;
      if (long > 25 && height < 1.0 && p.kind !== 'sand' && A[0]! > -400 && A[0]! < 20 && A[2]! > -400 && A[2]! < 0) {
        if (shown++ < 12) console.log('THIN', p.label, p.kind, 'r', r, 'c', c, 'long', long.toFixed(0), 'h', height.toFixed(2), JSON.stringify([A, B, C].map((v) => v.map((n) => +n.toFixed(0)))));
      }
    }
  }
});
