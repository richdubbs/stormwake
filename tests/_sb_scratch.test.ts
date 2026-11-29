import { it } from 'vitest';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

it('scratch', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  const ctx = rt.ctx;
  const lines: string[] = [];
  const us = [-200, -160, -140, -120, -100, -90, -80, -70, -60, -52, -48, -40, 0, 40, 48, 52, 58, 64, 70, 80, 100, 120, 140];
  lines.push('u:      ' + us.map((u) => String(u).padStart(5)).join(' '));
  for (const s of [-40, 0, 40, 100, 170, 230, 300, 360, 400, 420, 440]) {
    const row: string[] = [];
    for (const u of us) {
      const f = ctx.frame(0, s, u, 0);
      const h = ctx.ground.heightAt(f.x, f.z);
      row.push(h < -900 ? '  n/a' : h.toFixed(1).padStart(5));
    }
    const f0 = ctx.frame(0, s, 0, 0);
    lines.push(`s=${String(s).padStart(4)} hw=${f0.halfWidth.toFixed(1)} (${f0.x.toFixed(0)},${f0.z.toFixed(0)}) ` + row.join(' '));
  }
  console.log(lines.join('\n'));
});
