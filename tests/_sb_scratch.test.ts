import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildStartBay } from '../src/tracks/scenery/solaris/startBay';
import { startBayReport } from '../src/tracks/scenery/solaris/startBayCommon';

const tri = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3);

it('scratch', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: (process.env.Q as 'ultra') ?? 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  const g0 = new THREE.Group();
  rt.kit.flush(g0);
  const lines: string[] = [];
  buildStartBay(rt.ctx);
  const g = new THREE.Group();
  const st = rt.kit.flush(g);
  const per: Record<string, number> = {};
  for (const m of g.children as THREE.Mesh[]) { const mm = m.material as THREE.MeshStandardNodeMaterial; const k = mm.color.getHexString() + (mm.emissiveIntensity > 0 && mm.emissive.getHex() ? 'E' : ''); per[k] = (per[k] ?? 0) + tri(m.geometry); }
  lines.push(`villas ${startBayReport.villas.length} spots ${startBayReport.spots}`);
  lines.push(`static: meshes ${st.meshes}, tris ${st.triangles} ${JSON.stringify(per)}`);
  let dyn = 0; let dmesh = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
      const t = tri(m.geometry) * inst;
      dyn += t; dmesh++;
      lines.push(`  dyn ${m.name} x${inst}: ${t.toFixed(0)}`);
    }
  });
  lines.push(`dynamic meshes ${dmesh}, tris ${dyn.toFixed(0)}; lights ${(rt as unknown as { lights: { maxLights: number } }).lights.maxLights}`);
  console.log(lines.join('\n'));
});
