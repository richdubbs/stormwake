import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
it('dbg8', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  buildChannelTerrain(parts.ctx);
  const g = new THREE.Group(); parts.kit.flush(g);
  const sm = createTrackSample();
  const ground = parts.terrain.ground;
  for (const s of [1450, 1536, 1700]) {
    spline.sampleAt(0, s, 0, sm);
    const row: string[] = [];
    for (const u of [-50, -56, -62, -70, -80, -95, -110, -130, -160, -200]) {
      const x = sm.cx + sm.rx * u; const z = sm.cz + sm.rz * u;
      row.push(`${u}:${ground.heightAt(x, z).toFixed(0)}`);
    }
    console.log('main s', s, 'hw', sm.halfWidth.toFixed(0), 'wall', sm.wall, row.join(' '));
  }
});
