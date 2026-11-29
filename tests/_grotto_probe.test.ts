import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildGrotto } from '../src/tracks/scenery/solaris/grotto';

it('lights', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  const ctx = rt.ctx;
  const lights: string[] = [];
  const c2 = { ...ctx, lights: { maxLights: 6, add: (l: any) => { lights.push(`${l.color} I${l.intensity} d${l.distance} at (${l.x.toFixed(0)},${l.y.toFixed(1)},${l.z.toFixed(0)})`); return rt.lights.add(l); } } };
  buildChannelTerrain(c2 as any);
  rt.kit.flush(new THREE.Group());
  buildGrotto(c2 as any);
  console.log('LIGHTS\n' + lights.join('\n'));
});
