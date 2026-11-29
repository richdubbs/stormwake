import { describe, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

describe('gorge scratch', () => {
  it('probes', () => {
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const materials = createFlatMaterialLibrary();
    const rt = createBuildContext({ layout, spline, materials, quality: 'ultra', bus: new EventBus() });
    const t0 = Date.now();
    buildChannelTerrain(rt.ctx);
    rt.kit.flush(new THREE.Group());
    console.log('terrain ms', Date.now() - t0);
    const ctx = rt.ctx;
    const lines: string[] = [];
    for (const s of [2700, 2780, 2800]) {
      const f = ctx.frame(0, s, 0, 0);
      lines.push(`s ${s} centre ${f.cx.toFixed(1)} ${f.cy.toFixed(2)} ${f.cz.toFixed(1)} hw ${f.halfWidth.toFixed(1)} right ${f.rx.toFixed(2)} ${f.rz.toFixed(2)} tan ${f.tx.toFixed(2)} ${f.tz.toFixed(2)} yaw ${f.yaw.toFixed(3)}`);
      const row: string[] = [];
      for (let u = -90; u <= 90; u += 3) {
        const x = f.cx + f.rx * u; const z = f.cz + f.rz * u;
        row.push(`${u}:${ctx.ground.heightAt(x, z).toFixed(0)}`);
      }
      lines.push(row.join(' '));
    }
    console.log(lines.join('\n'));
    require('node:fs').writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/probe.txt', lines.join('\n'));
  }, 120000);
});
