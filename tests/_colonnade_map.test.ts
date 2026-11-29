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
  for (const [br, s] of [[1, 100], [1, 215], [1, 380], [0, 520], [0, 600], [0, 700]] as const) {
    spline.sampleAt(br, s, 0, q);
    let row = `br${br} s${s} hw${q.halfWidth.toFixed(1)} cy${q.cy.toFixed(1)}: `;
    for (let u = -hwStep(q.halfWidth, -1); u <= 0; u++) void u;
    for (const du of [-14, -10, -6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 6, 10, 14, 20]) {
      const u = (du < 0 ? -1 : 1) * q.halfWidth + du;
      const g = rt.ctx.ground.heightAt(q.cx + q.rx * u, q.cz + q.rz * u);
      row += `${du >= 0 ? '+' : ''}${du}:${(g - q.cy).toFixed(0)} `;
    }
    lines.push(row + ' | left side: ' + [-2, 0, 2, 4, 6, 10, 20].map((d) => { const u = -(q.halfWidth + d); return `${d}:${(rt.ctx.ground.heightAt(q.cx + q.rx * u, q.cz + q.rz * u) - q.cy).toFixed(0)}`; }).join(' '));
  }
  console.log(lines.join('\n'));
});
function hwStep(a: number, b: number): number { return a * b * 0; }
