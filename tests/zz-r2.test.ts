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
import { lastStats } from '../src/tracks/scenery/runtime/BudgetPass';

const proc = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process;
const Q = (proc.env.BQ ?? 'high') as QualityPreset;
const OV = proc.env.BOV ? JSON.parse(proc.env.BOV) : {};
const FAM = proc.env.BFAM === '1';
if (proc.env.BPLAN) (globalThis as { __planDebug?: boolean }).__planDebug = true;
describe('r2', () => {
  for (const id of ['solaris', 'ironvale'] as PlayableTrackId[]) {
    it(`measure ${id}`, () => {
      Object.assign(budgetOverrides, OV);
      const layout = getTrackLayout(id);
      const spline = new TrackSpline(layout.branches);
      const t0 = performance.now();
      const rt = buildTrackRuntime({ layout, spline, materials: createFlatMaterialLibrary(), quality: Q, bus: new EventBus() });
      const ms = performance.now() - t0;
      rt.setMode('arcade');
      const world = { time: 60, mode: 'arcade' as const, leaderLap: 1, leaderMainS: 0, pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length), hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1), catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0 as 0 | 1 | 2, triggeredAt: -1, impactAt: -1 })) };
      const draws: number[] = []; const tris: number[] = []; const cast: number[] = [];
      const fam = new Map<string, { n: number; t: number }>();
      let N = 0;
      let worst = { t: 0, s: 0, fam: new Map<string, { n: number; t: number }>() };
      for (let s = 50; s < spline.mainLength - 20; s += 100) {
        const cam = chaseCamera(spline, s);
        for (let k = 0; k < 4; k++) rt.update(1 / 30, 60, cam, world);
        rt.group.updateMatrixWorld(true);
        const c = countView(rt.group, cam);
        draws.push(c.draws); tris.push(c.triangles); cast.push(c.casterDraws);
        N++;
        const vf = new Map<string, { n: number; t: number }>();
        if (FAM) rt.group.traverseVisible((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const one = countView(m, cam, (x) => x === m);
          if (one.draws === 0) return;
          let key = (o.name || '(unnamed)').replace(/[0-9]+(\.[0-9]+)?/g, '#').split(':').slice(0, 2).join(':');
          if (o.name.startsWith('kit:')) key = o.name.replace(/:[^:]*$/, '');
          if (o.name.startsWith('merged:')) key = o.name.replace(/:[^:]*$/, '').replace(/#.*/, '');
          const f = fam.get(key) ?? { n: 0, t: 0 }; f.n += one.draws; f.t += one.triangles; fam.set(key, f);
          const g2 = vf.get(key) ?? { n: 0, t: 0 }; g2.n += one.draws; g2.t += one.triangles; vf.set(key, g2);
        });
        if (c.triangles > worst.t) worst = { t: c.triangles, s, fam: vf };
      }
      const d = summarize(draws), t = summarize(tris), cs = summarize(cast);
      console.log(`${id} ${Q} build ${ms.toFixed(0)}ms | draws med ${d.median} p95 ${d.p95} max ${d.max} | tris med ${Math.round(t.median / 1000)}k p95 ${Math.round(t.p95 / 1000)}k | casters med ${cs.median} | merge ${JSON.stringify({ ...lastStats?.merge, rejectedNames: undefined })} ${JSON.stringify(OV)}`);
      if (proc.env.BREJ === '1') console.log(JSON.stringify(lastStats?.merge?.rejectedNames, null, 1));
      if (FAM) console.log([...fam.entries()].sort((a, b) => (proc.env.BSORT === 'tris' ? b[1].t - a[1].t : b[1].n - a[1].n)).slice(0, 60).map(([k, e]) => `${(e.n / N).toFixed(1).padStart(6)} draws ${(e.t / N / 1000).toFixed(0).padStart(5)}k tris ${k}`).join('\n'));
      if (FAM && proc.env.BWORST) console.log(`worst tris view s=${worst.s} ${Math.round(worst.t / 1000)}k\n` + [...worst.fam.entries()].sort((a, b) => b[1].t - a[1].t).slice(0, 22).map(([k, e]) => `${String(Math.round(e.t / 1000)).padStart(5)}k ${k}`).join('\n'));
      rt.dispose();
      for (const k of Object.keys(OV)) delete (budgetOverrides as Record<string, unknown>)[k];
    }, 240000);
  }
});
