import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildOutflow } from '../src/tracks/scenery/ironvale/outflow';

for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
  it('budget ' + q, { timeout: 60000 }, () => {
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: q, bus: new EventBus() });
    buildChannelTerrain(parts.ctx);
    parts.kit.flush(new THREE.Group());
    const t0 = performance.now();
    buildOutflow(parts.ctx);
    const t1 = performance.now();
    const st = parts.kit.flush(new THREE.Group());
    let dyn = 0; let dynMeshes = 0;
    parts.ctx.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { dynMeshes++; const gg = m.geometry; dyn += (gg.index ? gg.index.count : gg.getAttribute('position').count) / 3 * ((m as any).isInstancedMesh ? (m as any).count : 1); } });
    console.log(q, 'kit', st.triangles, 'meshes', st.meshes, 'dynamic tris', dyn | 0, 'dynMeshes', dynMeshes, 'total', st.triangles + dyn | 0, 'ms', (t1 - t0).toFixed(0), 'lights', (parts.ctx.lights as any).count, 'mist', parts.mist.length, 'wf', parts.waterfalls.length, 'draws', st.meshes + dynMeshes);
  });
}
