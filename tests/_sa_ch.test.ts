import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildSeaArches } from '../src/tracks/scenery/solaris/seaArches';
import { createTrackSample } from '../src/core/types';
for (const Q of ['ultra', 'medium', 'low'] as const) it('diag ' + Q, () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: Q, bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  buildSeaArches(rt.ctx);
  const g = new THREE.Group();
  const st0 = rt.kit.flush(g);
  let dyn = 0; rt.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) dyn += (m.geometry.getIndex()?.count ?? 0) / 3; });
  console.log(Q + ' tris ' + (st0.triangles + dyn));
  const s = createTrackSample(); const v = new THREE.Vector3(); const out: string[] = [];
  for (const m of g.children as THREE.Mesh[]) {
    const pos = m.geometry.getAttribute('position'); let n = 0;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      if (v.y < -1.2 || v.y > 25) continue;
      spline.project(v.x, v.y, v.z, null, s);
      if (s.branch !== 0 || s.mainS < 1260 || s.mainS > 2290) continue;
      if (Math.abs(s.u) < s.halfWidth - 0.5 && !(s.mainS > 1895 && s.mainS < 1942)) { if (n++ < 3) out.push(`${(m.material as any).color.getHexString()} y=${v.y.toFixed(1)} (${v.x.toFixed(1)},${v.z.toFixed(1)}) s=${s.mainS.toFixed(0)} u=${s.u.toFixed(2)} hw=${s.halfWidth.toFixed(2)}`); }
    }
    if (n) out.push(`  mesh ${(m.material as any).color.getHexString()}: ${n}`);
  }
  console.log(Q + ': ' + (out.join('\n') || 'clean'));
});
import { makeSeaState } from '../src/tracks/scenery/solaris/seaArchesState';
import { buildArches, buildCoastFalls, buildSpillwayShelf, buildStackField } from '../src/tracks/scenery/solaris/seaArchesSet';
import { createFoamMaterial } from '../src/tracks/scenery/solaris/seaArchesWater';
import { scatterBoulders } from '../src/tracks/scenery/solaris/seaArchesRock';
import { buildShore } from '../src/tracks/scenery/solaris/seaArchesShore';
import { buildFlora } from '../src/tracks/scenery/solaris/seaArchesFlora';
it('stages', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const ctx = rt.ctx; const st = makeSeaState(ctx); createFoamMaterial(st);
  const set: any = { lighthouse: null, openings: [], crowns: [] }; const rng = ctx.rng('t');
  const s = createTrackSample(); const v = new THREE.Vector3();
  const check = (name: string): void => {
    const g = new THREE.Group(); rt.kit.flush(g); let n = 0; let ex = '';
    for (const m of g.children as THREE.Mesh[]) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        if (v.y < -1.2 || v.y > 25) continue;
        spline.project(v.x, v.y, v.z, null, s);
        if (s.branch !== 0 || s.mainS < 1260 || s.mainS > 2290 || (s.mainS > 1895 && s.mainS < 1942)) continue;
        if (Math.abs(s.u) < s.halfWidth - 0.5) { n++; if (!ex) ex = `(${v.x.toFixed(1)},${v.y.toFixed(1)},${v.z.toFixed(1)}) u ${s.u.toFixed(2)} hw ${s.halfWidth.toFixed(2)}`; }
      }
    }
    console.log(`stage ${name}: ${n} ${ex}`);
  };
  buildArches(st, rng, set); check('arches'); buildSpillwayShelf(st, rng, set); check('shelf'); buildCoastFalls(st, rng); check('falls'); buildStackField(st, rng, set); check('stacks');
  scatterBoulders(st, st.spots.feet, 40, 1.4, 4, ctx.rng('b'), 500); check('boulders'); buildShore(st, set); check('shore'); buildFlora(st, set); check('flora');
});
