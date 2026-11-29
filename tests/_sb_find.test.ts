import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildStartBay } from '../src/tracks/scenery/solaris/startBay';
it('find', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  buildStartBay(rt.ctx);
  const g = new THREE.Group();
  rt.kit.flush(g);
  const v = new THREE.Vector3();
  const out: string[] = [];
  for (const m of g.children as THREE.Mesh[]) {
    const pos = m.geometry.getAttribute('position');
    const col = (m.material as THREE.MeshStandardNodeMaterial).color.getHexString();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      if (v.z < -405 && v.z > -420 && v.x < -40 && v.x > -60 && v.y > -2 && v.y < 6) out.push(`${col} ${v.x.toFixed(1)} ${v.y.toFixed(1)} ${v.z.toFixed(1)}`);
    }
  }
  console.log('FIND', out.length, out.slice(0, 30).join(' | '));
});
