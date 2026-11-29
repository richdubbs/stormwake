import { it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

it('dam region', () => {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  const g = rt.ctx.ground;
  const lines: string[] = [];
  const cls = (h: number): string => h < -900 ? ' ' : h < 60 ? '.' : h < 74 ? '-' : h < 80 ? 'o' : h < 90 ? 'O' : h < 100 ? '0' : h < 110 ? '#' : h < 130 ? '@' : '%';
  for (let z = -400; z <= 40; z += 10) {
    let row = `z${String(z).padStart(5)}|`;
    for (let x = -60; x <= 760; x += 10) row += cls(g.heightAt(x, z));
    lines.push(row);
  }
  console.log(lines.join('\n'));
  const pts: string[] = [];
  for (const [x, z] of [[53, -80], [667, -80], [360, -151], [200, -120], [520, -120], [100, -100], [620, -100]] as const) pts.push(`(${x},${z}) h=${g.heightAt(x, z).toFixed(1)}`);
  console.log(pts.join('  '));
});
