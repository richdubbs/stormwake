import { describe, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { PlayableTrackId, QualityPreset } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { chaseCamera, countView, summarize } from '../src/tracks/scenery/runtime/budget';
import { budgetOverrides } from '../src/tracks/scenery/runtime/budgetConfig';

const Q = (process.env.BQ ?? 'high') as QualityPreset;
const OV = process.env.BOV ? JSON.parse(process.env.BOV) : {};
const FAM = process.env.BFAM === '1';
describe('chase budget', () => {
  for (const id of ['solaris', 'ironvale'] as PlayableTrackId[]) {
    it(`measure ${id}`, () => {
      Object.assign(budgetOverrides, OV);
      const layout = getTrackLayout(id);
      const spline = new TrackSpline(layout.branches);
      const mats = createFlatMaterialLibrary();
      const t0 = performance.now();
      const rt = buildTrackRuntime({ layout, spline, materials: mats, quality: Q, bus: new EventBus() });
      const ms = performance.now() - t0;
      rt.setMode('arcade');
      const draws: number[] = []; const tris: number[] = []; const cast: number[] = []; const kitD: number[] = []; const kitT: number[] = [];
      const fam = new Map<string, { n: number; t: number }>();
      let N = 0;
      const only = process.env.BONLY ? process.env.BONLY.split(',').map(Number) : null;
      for (let s = 50; s < spline.mainLength - 20; s += 100) {
        if (only && !only.includes(s)) continue;
        const cam = chaseCamera(spline, s);
        for (let k = 0; k < 3; k++) rt.update(1 / 30, 60, cam, null);
        rt.group.updateMatrixWorld(true);
        const c = countView(rt.group, cam);
        draws.push(c.draws); tris.push(c.triangles); cast.push(c.casterDraws); const kc = countView(rt.group, cam, (o) => o.name.startsWith('kit:')); kitD.push(kc.draws); kitT.push(kc.triangles);
        N++;
        if (process.env.BVIEWS === '1') { const kc2 = kitD[kitD.length - 1]; console.log(`  s=${s} draws ${c.draws} kit ${kc2} other ${c.draws - kc2!} tris ${Math.round(c.triangles / 1000)}k`); }
        if (FAM) {
          rt.group.traverseVisible((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh) return;
            const one = countView(m, cam); // only m itself (and children none)
            if (one.draws === 0) return;
            let key = (o.name || '(unnamed)').replace(/[0-9]+(\.[0-9]+)?/g, '#').split(':').slice(0, 2).join(':');
            if (o.name.startsWith('kit:')) key = o.name.replace(/:[^:]*$/, '').replace(/:w#$/, '') ;
            const f = fam.get(key) ?? { n: 0, t: 0 }; f.n += one.draws; f.t += one.triangles; fam.set(key, f);
          });
        }
      }
      const d = summarize(draws), t = summarize(tris), cs = summarize(cast);
      console.log(`${id} ${Q} build ${ms.toFixed(0)}ms meshes ${countView(rt.group, new THREE.PerspectiveCamera()).meshes} | draws med ${d.median} p95 ${d.p95} max ${d.max} | tris med ${Math.round(t.median/1000)}k p95 ${Math.round(t.p95/1000)}k max ${Math.round(t.max/1000)}k | casters med ${cs.median} max ${cs.max} | kit draws med ${summarize(kitD).median} tris ${Math.round(summarize(kitT).median/1000)}k | ${JSON.stringify(OV)}`);
      if (FAM) console.log([...fam.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 400).map(([k, e]) => `${(e.n / N).toFixed(1).padStart(6)} draws ${(e.t / N / 1000).toFixed(0).padStart(5)}k tris ${k}`).join('\n'));
      rt.dispose();
      for (const k of Object.keys(OV)) delete (budgetOverrides as Record<string, unknown>)[k];
    }, 240000);
  }
});
