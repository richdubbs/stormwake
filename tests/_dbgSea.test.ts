import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createTrackSample } from '../src/core/types';

describe('sea', () => {
  it('dump', () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    const g = rt.terrain.ground;
    const jobs = JSON.parse(process.env.DBG_JOBS ?? '[]') as Array<{ name: string; cx: number; cz: number; half: number; N: number }>;
    const sm = createTrackSample();
    for (const j of jobs) {
      const N = j.N; const step = (2 * j.half) / N;
      const h = new Float32Array(N * N);
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
        const x = j.cx - j.half + b * step; const z = j.cz - j.half + a * step;
        const v = g.heightBelow(x, z, 3);
        h[a * N + b] = v < -900 ? -999 : v;
      }
      const lines: Array<{ br: number; pts: number[][] }> = [];
      for (let br = 0; br < spline.branchCount; br++) {
        const pts: number[][] = []; const info = spline.branchInfo(br);
        for (let s = 0; s <= info.length; s += 4) { spline.sampleAt(br, s, 0, sm); if (Math.abs(sm.cx - j.cx) < j.half + 60 && Math.abs(sm.cz - j.cz) < j.half + 60) pts.push([sm.cx, sm.cz, sm.halfWidth, sm.y, sm.s, sm.rx, sm.rz]); }
        lines.push({ br, pts });
      }
      writeFileSync(`${process.env.DBG_OUT}/${j.name}.json`, JSON.stringify({ cx: j.cx, cz: j.cz, half: j.half, N, h: Array.from(h), lines }));
    }
  }, 120000);
});
