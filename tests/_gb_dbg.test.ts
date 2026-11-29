import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { Canyon } from '../src/tracks/scenery/ironvale/gorgeCommon';
import { buildBarges } from '../src/tracks/scenery/ironvale/gorgeBarges';

it('dbg', () => {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const canyon = new Canyon(rt.ctx);
  const out: string[] = [];
  for (const [s0, side] of [[2656, 1], [2990, -1], [3300, 1]] as const) {
    for (const h of [8.5, 10, 12]) {
      const row: string[] = [];
      for (let s = s0 - 40; s <= s0 + 40; s += 10) {
        const c = canyon.centre(s);
        const we = rt.ctx.frame(0, s, side * c.halfWidth, 0).y;
        row.push(`${s}:${(canyon.wallU(s, side, we + h) - c.halfWidth).toFixed(1)}`);
      }
      out.push(`${s0} h${h}: ${row.join(' ')}`);
    }
  }
  const b = buildBarges(rt.ctx, canyon);
  for (const x of b.barges) out.push(`${x.s} ${x.side} x ${x.x.toFixed(1)} z ${x.z.toFixed(1)} shelf ${x.shelfAbove}`);
  require('node:fs').writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/gb.txt', out.join('\n'));
});
