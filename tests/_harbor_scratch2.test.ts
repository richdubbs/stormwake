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
    for (const side of [1, -1]) {
      lines.push(side > 0 ? 'RIGHT bank: rows s, cols d=0,4,..,60 beyond hw' : 'LEFT bank');
      for (let s = 2300; s <= 3140; s += 40) {
        const f = ctx.frame(0, s, 0, 0);
        let row = `s${s} hw${f.halfWidth.toFixed(0)} y${f.y.toFixed(0)}: `;
        for (let d = 0; d <= 60; d += 4) {
          const p = ctx.frame(0, s, side * (f.halfWidth + d), 0);
          row += String(Math.round(ctx.ground.heightAt(p.x, p.z))).padStart(4);
        }
        lines.push(row);
      }
    }
    lines.push('face-d (first d with ground >= y+h):');
    for (const s of [2330, 2450, 2560, 2700, 2800, 2900, 3000, 3100]) {
      const f = ctx.frame(0, s, 0, 0);
      for (const side of [-1, 1]) {
        let row = `s${s} ${side > 0 ? 'R' : 'L'} `;
        for (const th of [1, 2, 4, 6, 8, 12]) {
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
