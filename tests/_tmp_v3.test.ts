import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { getTrackLayout } from '../src/tracks/layouts';
import { makeHarness } from './tracks-props.test';
import { buildPlunge } from '../src/tracks/scenery/solaris/plunge';
it('tri', () => {
  const h = makeHarness(getTrackLayout('solaris'), (process.env.Q as 'ultra') ?? 'ultra');
  h.runTerrain();
  const r = h.run(buildPlunge);
  let dyn = 0;
  const rows: string[] = [];
  h.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.name.startsWith('kit:')) return;
    const g = m.geometry;
    const per = (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
    const n = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    dyn += per * n;
    rows.push(`DYN ${m.name} x${n} = ${per * n}`);
  });
  console.log(rows.join('\n'));
  console.log(`TRI kit ${r.kitTriangles} dyn ${dyn} total ${r.kitTriangles + dyn}`);
}, 120000);
