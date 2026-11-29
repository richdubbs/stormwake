import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildGrotto } from '../src/tracks/scenery/solaris/grotto';
import type { QualityPreset } from '../src/core/types';

const tri = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3);
for (const q of ['ultra', 'high', 'medium', 'low'] as QualityPreset[]) {
  it('count ' + q, () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: q, bus: new EventBus() });
    const ctx = rt.ctx;
    buildChannelTerrain(ctx);
    rt.kit.flush(new THREE.Group());
    const t0 = performance.now();
    buildGrotto(ctx);
    const ms = performance.now() - t0;
    const kg = new THREE.Group();
    const st = rt.kit.flush(kg);
    let dyn = 0; let dm = 0;
    ctx.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { dyn += tri(m.geometry); dm++; } });
    console.log(`QUALITY ${q}: build ${ms.toFixed(0)} ms; kit ${st.triangles} tris in ${st.meshes} meshes; dynamic ${dyn} tris in ${dm} meshes; TOTAL ${st.triangles + dyn} tris, ${st.meshes + dm} draws; lights ${rt.lights.count}; mist ${rt.mist.length}; waterfalls ${rt.waterfalls.length}`);
  }, 60000);
}
