import { it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

it('dump islands', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  const t0 = Date.now();
  buildChannelTerrain(rt.ctx);
  console.log('terrain ms', Date.now() - t0);
  const g = rt.ctx.ground;
  // coarse scan
  const x0 = -4500, x1 = 4500, z0 = -4500, z1 = 4500, step = 40;
  const nx = Math.round((x1 - x0) / step), nz = Math.round((z1 - z0) / step);
  const lines: string[] = [];
  const t1 = Date.now();
  for (let j = 0; j < nz; j += 2) {
    let row = '';
    for (let i = 0; i < nx; i += 2) {
      const h = g.heightAt(x0 + i * step, z0 + j * step);
      row += h < -900 ? ' ' : h < 0 ? '.' : h < 15 ? 'o' : h < 60 ? 'O' : '#';
    }
    lines.push(row);
  }
  console.log('scan ms', Date.now() - t1);
  console.log(lines.join('\n'));
});
