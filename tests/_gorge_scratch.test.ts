import { describe, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { BlinkerBatch, Canyon } from '../src/tracks/scenery/ironvale/gorgeCommon';
import { buildBridge } from '../src/tracks/scenery/ironvale/gorgeBridge';
import { buildWalls } from '../src/tracks/scenery/ironvale/gorgeWalls';
import { buildTowers } from '../src/tracks/scenery/ironvale/gorgeTowers';
import { buildBarges } from '../src/tracks/scenery/ironvale/gorgeBarges';
import type { QualityPreset } from '../src/core/types';

function dynTris(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const idx = m.geometry.getIndex();
    const per = idx ? idx.count / 3 : m.geometry.getAttribute('position').count / 3;
    const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1;
    n += per * inst;
  });
  return n;
}

describe('gorge scratch', () => {
  for (const q of ['ultra', 'high', 'medium'] as QualityPreset[]) {
    it(`tris ${q}`, () => {
      const layout = getTrackLayout('ironvale');
      const spline = new TrackSpline(layout.branches);
      const materials = createFlatMaterialLibrary();
      const rt = createBuildContext({ layout, spline, materials, quality: q, bus: new EventBus() });
      buildChannelTerrain(rt.ctx);
      rt.kit.flush(new THREE.Group());
      const canyon = new Canyon(rt.ctx);
      const blink = new BlinkerBatch();
      const res: string[] = [];
      const step = (name: string, fn: () => void): void => {
        const before = dynTris(rt.root);
        const g = new THREE.Group();
        fn();
        const st = rt.kit.flush(g);
        res.push(`${q} ${name}: kit ${st.triangles} tris in ${st.meshes} meshes, dynamic ${Math.round(dynTris(rt.root) - before)}`);
      };
      const t0 = Date.now();
      step('bridge', () => buildBridge(rt.ctx, canyon, blink));
      rt.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.name.startsWith('gorge')) { const idx = m.geometry.getIndex(); res.push(`   ${q} ${m.name}: ${Math.round(((idx ? idx.count : 0) / 3) * ((o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1))}`); } });
      step('walls', () => buildWalls(rt.ctx, canyon));
      step('towers', () => buildTowers(rt.ctx, canyon, blink));
      step('barges', () => buildBarges(rt.ctx, canyon));
      res.push(`build ms ${Date.now() - t0}`);
      require('node:fs').appendFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/tris.txt', res.join('\n') + '\n');
    }, 120000);
  }
});
