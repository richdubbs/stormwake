import { it } from 'vitest';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createTrackSample } from '../src/core/types';

it('dump', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  const q = createTrackSample();
  const lines: string[] = [];
  for (const s of [60, 100, 150, 215, 262, 300, 380, 430]) {
    spline.sampleAt(1, s, 0, q);
    const row = (sg: number): string => [0, 1, 2, 4, 6, 8, 12, 16, 24, 36].map((d) => { const u = sg * (q.halfWidth + d); const g = rt.ctx.ground.heightAt(q.cx + q.rx * u, q.cz + q.rz * u); return `${d}:${g < -900 ? '--' : (g - q.cy).toFixed(1)}`; }).join(' ');
    lines.push(`b1 s${s} hw${q.halfWidth.toFixed(1)} cy${q.cy.toFixed(1)} depth${q.depth.toFixed(1)}\n   L ${row(-1)}\n   R ${row(1)}`);
  }
  console.log(lines.join('\n'));
});
