import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildReservoirParts } from '../src/tracks/scenery/ironvale/reservoir';

it('timing', { timeout: 120000 }, () => {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  let t = performance.now();
  buildChannelTerrain(rt.ctx);
  console.log('TIME terrain', (performance.now() - t).toFixed(0));
  rt.kit.flush(new THREE.Group());
  const all = { piers: true, cranes: true, yards: true, details: true, towers: true, barrier: true, hook: true, boom: true, buoys: true };
  for (const part of Object.keys(all)) {
    const parts: Record<string, boolean> = { piers: false, cranes: false, yards: false, details: false, towers: false, barrier: false, hook: false, boom: false, buoys: false };
    parts[part] = true;
    if (part === 'cranes') parts['piers'] = true;
    t = performance.now();
    buildReservoirParts(rt.ctx, parts);
    console.log(`TIME ${part}`, (performance.now() - t).toFixed(0));
    rt.kit.flush(new THREE.Group());
  }
  t = performance.now();
  const rt3 = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt3.ctx);
  rt3.kit.flush(new THREE.Group());
  t = performance.now();
  buildReservoirParts(rt3.ctx);
  console.log('TIME all', (performance.now() - t).toFixed(0));
});
