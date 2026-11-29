import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';

it('dbg', () => {
  const [id, br, s, uu] = (process.env.DBG ?? 'solaris,0,18,-21').split(',');
  const layout = getTrackLayout(id as 'solaris');
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  buildChannelTerrain(parts.ctx);
  const g = new THREE.Group(); parts.kit.flush(g);
  const sm = createTrackSample();
  spline.sampleAt(Number(br), Number(s), 0, sm);
  const x = sm.cx + sm.rx * Number(uu); const z = sm.cz + sm.rz * Number(uu);
  console.log('hw', sm.halfWidth, 'cy', sm.cy, 'bankTan', sm.bankTan, 'depth', sm.depth, 'wall', sm.wall, 'xz', x.toFixed(1), z.toFixed(1));
  for (const m of g.children as THREE.Mesh[]) {
    const p = m.geometry.getAttribute('position'); const idx = m.geometry.getIndex()!;
    for (let i = 0; i < idx.count; i += 3) {
      const v = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
      const [a, b, c] = v.map((k) => [p.getX(k), p.getY(k), p.getZ(k)]);
      const det = (b![0]! - a![0]!) * (c![2]! - a![2]!) - (c![0]! - a![0]!) * (b![2]! - a![2]!);
      if (Math.abs(det) < 1e-9) continue;
      const u1 = ((x - a![0]!) * (c![2]! - a![2]!) - (c![0]! - a![0]!) * (z - a![2]!)) / det;
      const v1 = ((b![0]! - a![0]!) * (z - a![2]!) - (x - a![0]!) * (b![2]! - a![2]!)) / det;
      if (u1 < 0 || v1 < 0 || u1 + v1 > 1) continue;
      const y = a![1]! + (b![1]! - a![1]!) * u1 + (c![1]! - a![1]!) * v1;
      console.log(m.name, 'y', y.toFixed(2), 'verts', JSON.stringify([a, b, c].map((q) => q!.map((n) => +n.toFixed(1)))));
    }
  }
});
