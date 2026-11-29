import { describe, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createTrackSample } from '../src/core/types';
import * as THREE from 'three/webgpu';
import type { DebugPatch } from '../src/tracks/scenery/terrain/emit';

for (const Q of ['ultra', 'medium', 'low'] as const) describe('intr ' + Q, () => {
  it('scan', () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: Q, bus: new EventBus() });
    const dbg: DebugPatch[] = [];
    buildChannelTerrain(rt.ctx, undefined, dbg);
    const g = rt.terrain.ground;
    const grp = new THREE.Group(); rt.kit.flush(grp); const meshes = grp.children as THREE.Mesh[];
    const caster = new THREE.Raycaster(); const down = new THREE.Vector3(0, -1, 0); const from = new THREE.Vector3();
    const sm = createTrackSample();
    const jobs = JSON.parse(process.env.DBG_SCAN ?? '[]') as Array<{ br: number; s0: number; s1: number }>;
    for (const j of jobs) {
      const out: string[] = [];
      let worst = 0;
      for (let s = j.s0; s <= j.s1; s += 1.5) {
        spline.sampleAt(j.br, s, 0, sm);
        for (let f = -1.05; f <= 1.06; f += 0.05) {
          const u = f * sm.halfWidth;
          spline.sampleAt(j.br, s, u, sm);
          const x = sm.cx + sm.rx * u; const z = sm.cz + sm.rz * u;
          from.set(x, sm.y + 14, z); caster.set(from, down);
          let h = -1000; for (const hit of caster.intersectObjects(meshes, false)) { const y = hit.point.y - sm.y; if (y > 0.15 && y < 13) h = Math.max(h, y); }
          void g;
          if (h > 0.15) { worst = Math.max(worst, h); if (out.length < 25) out.push(`s${s} u${u.toFixed(0)} +${h.toFixed(1)}`); }
        }
      }
      console.log('INTR', Q, 'b' + j.br, j.s0, j.s1, 'worst', worst.toFixed(1), out.join(' | '));
    }
  }, 120000);
});
