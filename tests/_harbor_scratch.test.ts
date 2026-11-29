import { describe, it } from 'vitest';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

describe('scratch', () => {
  it('probe', () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    const { ctx } = rt;
    const lines: string[] = [];
    for (const s of [2300, 2330, 2450, 2520, 2600, 2700, 2760, 2800, 2870, 2950, 3030, 3100, 3140]) {
      const f = ctx.frame(0, s, 0, 0);
      for (const side of [-1, 1]) {
        let row = `s${s} y${f.y.toFixed(1)} hw${f.halfWidth.toFixed(0)} ${side > 0 ? 'R' : 'L'} face-d at rel h: `;
        for (const th of [1, 2, 4, 6, 8, 12, 16]) {
          let found = -1;
          for (let d = 0; d <= 30; d += 0.25) {
            const p = ctx.frame(0, s, side * (f.halfWidth + d), 0);
            if (ctx.ground.heightAt(p.x, p.z) >= f.y + th) { found = d; break; }
          }
          row += `h${th}:${found < 0 ? '-' : found.toFixed(2)} `;
        }
        lines.push(row);
      }
    }
    console.log(lines.join('\n'));
  });
});
