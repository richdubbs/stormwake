import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { makeSeaState } from '../src/tracks/scenery/solaris/seaArchesState';
import { createFoamMaterial } from '../src/tracks/scenery/solaris/seaArchesWater';
import { buildSeaRock, buildArches, buildCoastFalls, buildSpillwayShelf, buildStackField } from '../src/tracks/scenery/solaris/seaArchesSet';
import { buildShore } from '../src/tracks/scenery/solaris/seaArchesShore';
import { buildFlora } from '../src/tracks/scenery/solaris/seaArchesFlora';
import { buildBuoys, buildShafts } from '../src/tracks/scenery/solaris/seaArchesBuoys';
it('breakdown', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const ctx = rt.ctx;
  const st = makeSeaState(ctx);
  createFoamMaterial(st);
  const g = new THREE.Group();
  const out: string[] = [];
  const mark = (n: string): void => { const s = rt.kit.flush(g); out.push(`${n}: ${s.triangles}`); };
  const t0 = Date.now();
  const set = { lighthouse: null, openings: [], crowns: [] } as any;
  const rng = ctx.rng('x');
  buildArches(st, rng, set); mark('arches');
  buildSpillwayShelf(st, rng, set); mark('shelf+stack');
  buildCoastFalls(st, rng); mark('coast falls');
  buildStackField(st, rng, set); mark('stack field');
  const rep = buildShore(st, set); mark('shore ' + JSON.stringify(rep));
  buildFlora(st, set); mark('flora');
  buildBuoys(st); buildShafts(st, set);
  let dyn = 0;
  ctx.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) dyn += (m.geometry.getIndex()?.count ?? 0) / 3; });
  out.push('dynamic (fx + buoy): ' + dyn);
  out.push('ms ' + (Date.now() - t0));
  out.push('lighthouse ' + JSON.stringify(set.lighthouse) + ' openings ' + set.openings.map((o) => o.id).join(',') + ' crowns ' + set.crowns.length);
  out.push('falls ' + st.falls.length + ' spots ledges/unders/tops/feet ' + st.spots.ledges.length + '/' + st.spots.unders.length + '/' + st.spots.tops.length + '/' + st.spots.feet.length);
  console.log(out.join('\n'));
});
it('channel diag', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const ctx = rt.ctx;
  const st = makeSeaState(ctx);
  createFoamMaterial(st);
  const set = buildSeaRock(st);
  buildShore(st, set); buildFlora(st, set);
  const g = new THREE.Group();
  rt.kit.flush(g);
  const s = createTrackSampleX();
  const v = new THREE.Vector3();
  const lines: string[] = [];
  for (const m of g.children as THREE.Mesh[]) {
    const pos = m.geometry.getAttribute('position');
    const colr = (m.material as any).color?.getHexString?.();
    let n = 0;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      if (v.y < -1.2 || v.y > 17.4) continue;
      spline.project(v.x, v.y, v.z, null, s);
      if (s.branch !== 0 || s.mainS < 1260 || s.mainS > 2290) continue;
      if (Math.abs(s.u) < s.halfWidth - 0.5) { if (n++ < 3) lines.push(`${colr} y=${v.y.toFixed(1)} at ${v.x.toFixed(0)},${v.z.toFixed(0)} s=${s.mainS.toFixed(0)} u=${s.u.toFixed(1)} hw=${s.halfWidth.toFixed(0)}`); }
    }
    if (n) lines.push(`  mesh ${m.name} ${colr}: ${n} verts inside`);
  }
  console.log(lines.join('\n'));
});
import { createTrackSample as createTrackSampleX } from '../src/core/types';
it('cove diag', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const ctx = rt.ctx;
  const st = makeSeaState(ctx);
  createFoamMaterial(st);
  const set = buildSeaRock(st);
  const out: string[] = [];
  for (const [s, u] of [[1636, 96], [1650, 104], [1628, 110], [1668, 96], [1522, 108], [1530, 118], [1514, 124], [1540, 100], [1948, 96], [1960, 106], [1936, 112], [1975, 98], [1700, 100], [1600, 100], [1990, 100], [2020,100]]) {
    const f = ctx.frame(0, s, u);
    const r = 17 + 8;
    let worst = -99; let wa = 0;
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; const h = ctx.ground.heightAt(f.x + Math.cos(a) * r, f.z + Math.sin(a) * r); if (h > worst) { worst = h; wa = k; } }
    let occ = '';
    for (const o of st.occupied) if (Math.hypot(f.x - o.x, f.z - o.z) < o.r + r + 3) occ += `(${o.x.toFixed(0)},${o.z.toFixed(0)},r${o.r.toFixed(0)}) `;
    out.push(`s${s} u${u} (${f.x.toFixed(0)},${f.z.toFixed(0)}) lane ${st.lane.clearance(f.x, f.z).toFixed(0)} centreG ${ctx.ground.heightAt(f.x, f.z).toFixed(0)} worstRingG ${worst.toFixed(0)}@${wa} occ ${occ}`);
  }
  console.log(out.join('\n'));
});
it('skylight diag', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const ctx = rt.ctx;
  const st = makeSeaState(ctx);
  createFoamMaterial(st);
  const set = buildSeaRock(st);
  buildShore(st, set); buildFlora(st, set);
  const g = new THREE.Group();
  rt.kit.flush(g);
  const v = new THREE.Vector3();
  const lines: string[] = [];
  for (const sl of ctx.terrain.skylights) {
    let n = 0; let minD = 1e9;
    for (const m of g.children as THREE.Mesh[]) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        if (v.y < sl.yRoof - 2) continue;
        const d = Math.hypot(v.x - sl.x, v.z - sl.z);
        if (d < sl.radius + 10) n++;
        minD = Math.min(minD, d);
      }
    }
    lines.push(`skylight (${sl.x.toFixed(0)},${sl.z.toFixed(0)}) r${sl.radius} yRoof ${sl.yRoof.toFixed(0)} yTop ${sl.yTop.toFixed(0)}: verts within r+10: ${n}, nearest ${minD.toFixed(1)}`);
  }
  console.log(lines.join('\n'));
});
