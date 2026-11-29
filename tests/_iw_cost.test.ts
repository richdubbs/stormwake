import { it } from 'vitest';
import * as fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createIronvaleLayout } from '../src/tracks/layouts/ironvale';
import { buildIronvaleWorldDetailed } from '../src/tracks/scenery/ironvale/world';

it('dump', () => {
  const lines: string[] = [];
  for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
    const layout = createIronvaleLayout();
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: q, bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    rt.kit.flush(new THREE.Group());
    const t0 = performance.now();
    const st = buildIronvaleWorldDetailed(rt.ctx);
    const t1 = performance.now();
    const g = new THREE.Group();
    const k = rt.kit.flush(g);
    let own = 0;
    rt.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { const gg = m.geometry as any; const base = gg.getIndex() ? gg.getIndex().count / 3 : 0; own += base * ((m as any).isInstancedMesh ? (m as any).count : gg.isInstancedBufferGeometry ? gg.instanceCount : 1); } });
    lines.push(`${q}: build ${(t1 - t0).toFixed(0)} ms, kit ${k.triangles} meshes ${k.meshes} own ${own} total ${k.triangles + own} towers ${st.towers.towers} beacons ${st.beacons.beacons} floods ${st.floods.units} lights ${rt.lights.count} mist ${rt.mist.length} halos ${st.halos} lenses ${st.lenses}`);
  }
  fs.writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/cost3.txt', lines.join('\n'));
});
