import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createTrackSample } from '../src/core/types';
import type { PlayableTrackId } from '../src/core/types';

const OUT = process.env.DBG_OUT ?? '/tmp';
describe('open', () => {
  it('dump', () => {
    const id = (process.env.DBG_TRACK ?? 'solaris') as PlayableTrackId;
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    const g = rt.terrain.ground;
    const sm = createTrackSample();
    const jobs = JSON.parse(process.env.DBG_JOBS ?? '[]') as Array<{ name: string; mainS: number; half: number; off: number; N?: number }>;
    for (const j of jobs) {
      spline.sampleAt(0, j.mainS, 0, sm);
      const cx = sm.cx + sm.rx * j.off; const cz = sm.cz + sm.rz * j.off; const wy = sm.y;
      const N = j.N ?? 300; const step = (2 * j.half) / N;
      const h = new Float32Array(N * N);
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
        const x = cx - j.half + b * step; const z = cz - j.half + a * step;
        const v = g.heightBelow(x, z, wy + 8);
        h[a * N + b] = v < -900 ? -999 : v - wy;
      }
      const lines: Array<{ br: number; pts: number[][] }> = [];
      for (let br = 0; br < spline.branchCount; br++) {
        const pts: number[][] = [];
        const info = spline.branchInfo(br);
        for (let s = 0; s <= info.length; s += 3) {
          spline.sampleAt(br, s, 0, sm);
          if (Math.abs(sm.cx - cx) < j.half + 80 && Math.abs(sm.cz - cz) < j.half + 80) pts.push([sm.cx, sm.cz, sm.halfWidth, sm.y, sm.s, sm.rx, sm.rz]);
        }
        lines.push({ br, pts });
      }
      writeFileSync(`${OUT}/${j.name}.json`, JSON.stringify({ cx, cz, half: j.half, N, wy, h: Array.from(h), lines }));
    }
  }, 120000);
});
