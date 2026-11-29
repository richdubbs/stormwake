import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { solarisModules } from '../src/tracks/scenery/solaris';
import { buildGameplayVisuals } from '../src/tracks/scenery/dynamic';

it('who blocks the exit', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const out: string[] = [];
  solarisModules.forEach((mod, mi) => {
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    const base = new THREE.Group();
    rt.kit.flush(base);
    try { mod(rt.ctx); } catch (e) { out.push(`module ${mi} threw ${(e as Error).message}`); return; }
    const g = new THREE.Group();
    rt.kit.flush(g);
    rt.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !(o as THREE.Mesh).userData['nonSolid']) g.add(o.clone()); });
    g.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    for (const mm of meshes) (mm.material as THREE.Material).side = THREE.DoubleSide;
    const rc = new THREE.Raycaster();
    const f = rt.ctx.frame(2, 440, 0, 4);
    rc.set(new THREE.Vector3(f.x, f.y, f.z), new THREE.Vector3(f.tx, f.ty, f.tz).normalize());
    rc.far = 200;
    const hits = rc.intersectObjects(meshes, false);
    out.push(`module ${mi}: tris ${meshes.reduce((a, m) => a + (m.geometry.getIndex()?.count ?? 0) / 3, 0)}; first hit ${hits[0] ? hits[0].distance.toFixed(1) + ' at (' + hits[0].point.x.toFixed(0) + ',' + hits[0].point.y.toFixed(0) + ',' + hits[0].point.z.toFixed(0) + ')' : 'none'}`);
  });
  console.log('BLOCK\n' + out.join('\n'));
}, 120000);
