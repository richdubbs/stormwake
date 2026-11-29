import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildColonnade } from '../src/tracks/scenery/solaris/colonnade';

it('fish', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  buildColonnade(rt.ctx);
  const seen = new Set<string>();
  rt.root.traverse((o) => {
    const m = o as THREE.InstancedMesh;
    if (m.isInstancedMesh && m.name === 'colonnade:fish') {
      const a = m.geometry.getAttribute('aA') as THREE.InstancedBufferAttribute;
      for (let i = 0; i < m.count; i++) seen.add(`${a.getX(i).toFixed(0)},${a.getY(i).toFixed(1)},${a.getZ(i).toFixed(0)}`);
    }
  });
  console.log('fish', [...seen].slice(0, 40).join(' | '));
});
