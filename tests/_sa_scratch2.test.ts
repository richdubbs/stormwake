import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildSeaArches } from '../src/tracks/scenery/solaris/seaArches';
it('counts', () => {
  const out: string[] = [];
  for (const quality of ['ultra', 'high', 'medium', 'low'] as const) {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    rt.kit.flush(new THREE.Group());
    const t0 = Date.now();
    buildSeaArches(rt.ctx);
    const ms = Date.now() - t0;
    const g = new THREE.Group();
    const stats = rt.kit.flush(g);
    let dyn = 0; let nd = 0;
    rt.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { dyn += (m.geometry.getIndex()?.count ?? m.geometry.getAttribute('position').count) / 3; nd++; } });
    out.push(`${quality}: kit tris ${stats.triangles} meshes ${stats.meshes} | dynamic tris ${dyn} draws ${nd} | total ${stats.triangles + dyn} | mist ${rt.mist.length} falls ${rt.waterfalls.length} parts ${rt.dynamics.length} | ${ms} ms`);
  }
  console.log(out.join('\n'));
});
