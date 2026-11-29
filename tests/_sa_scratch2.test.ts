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
it('falls', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  buildSeaArches(rt.ctx);
  console.log(JSON.stringify((rt.root.userData as any).seaArches.falls.map((f: any) => ({ x: Math.round(f.x), z: Math.round(f.z), w: f.width, h: Math.round(f.height) }))));
});
it('north fall diag', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  const ctx = rt.ctx;
  const out: string[] = [];
  for (const ds of [0, 26, -26, 52, -52]) {
    const f = ctx.frame(0, 1334 + ds, 0);
    const bx = f.cx - f.rx * (f.halfWidth + 6); const bz = f.cz - f.rz * (f.halfWidth + 6);
    let toe = NaN;
    let prof = '';
    for (let d = -66; d <= 40; d += 6) prof += ctx.ground.heightAt(bx + f.rx * d, bz + f.rz * d).toFixed(0) + ' ';
    for (let d = -66; d <= 40; d += 1) {
      const g = ctx.ground.heightAt(bx + f.rx * d, bz + f.rz * d);
      if (g < 0.4 && ctx.ground.heightAt(bx + f.rx * (d - 3), bz + f.rz * (d - 3)) >= 4) { toe = d; break; }
    }
    out.push(`s${1334 + ds} hw ${f.halfWidth.toFixed(0)} toe ${toe} prof(-66..40 step 6): ${prof}`);
  }
  console.log(out.join('\n'));
});
import { Lane } from '../src/tracks/scenery/solaris/seaArchesCommon';
import { createTrackSample } from '../src/core/types';
it('lane diag', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  const lane = new Lane(rt.ctx, 1200, 2330, 5);
  const s = createTrackSample();
  const out: string[] = [];
  for (const [x, z] of [[-303, -769], [-303, -770], [-300, -765], [-310, -775]]) {
    spline.project(x, 0, z, null, s);
    const i = lane.nearest(x, z);
    out.push(`(${x},${z}) project: branch ${s.branch} mainS ${s.mainS.toFixed(1)} u ${s.u.toFixed(2)} hw ${s.halfWidth.toFixed(2)} | lane clearance ${lane.clearance(x, z).toFixed(2)} sampleS ${lane.sAt(x, z)} lateral ${lane.lateral(x, z).toFixed(2)}`);
  }
  console.log(out.join('\n'));
});
