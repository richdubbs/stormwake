import { describe, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { writeFileSync } from 'node:fs';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { PlayableTrackId, QualityPreset } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad';
describe('dump', () => {
  for (const id of ['solaris', 'ironvale'] as PlayableTrackId[]) {
    it(`dump ${id}`, () => {
      const layout = getTrackLayout(id);
      const spline = new TrackSpline(layout.branches);
      const mats = createFlatMaterialLibrary();
      const rt = buildTrackRuntime({ layout, spline, materials: mats, quality: 'high' as QualityPreset, bus: new EventBus() });
      rt.group.updateMatrixWorld(true);
      const rows: unknown[] = [];
      rt.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const g = m.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        const bs = g.boundingSphere!;
        const idx = g.getIndex();
        const count = idx ? idx.count : g.getAttribute('position').count;
        const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
        const mat = Array.isArray(m.material) ? m.material[0]! : m.material;
        const wp = new THREE.Vector3().copy(bs.center).applyMatrix4(m.matrixWorld);
        const chain: string[] = [];
        let p: THREE.Object3D | null = m.parent;
        while (p && p !== rt.group) { chain.push(p.name || p.type); p = p.parent; }
        rows.push({
          n: m.name, par: chain.join('<'), mat: mat.name || mat.type, mid: mat.uuid.slice(0, 6), mt: mat.type, tr: !!mat.transparent,
          tris: Math.round((count / 3) * inst), inst: (m as THREE.InstancedMesh).isInstancedMesh ? inst : 0, r: Math.round(bs.radius),
          c: [Math.round(wp.x), Math.round(wp.y), Math.round(wp.z)], cs: m.castShadow, vis: m.visible, fc: m.frustumCulled, attrs: Object.keys(g.attributes).join(','),
          idx: !!idx, mu: m.matrixAutoUpdate, ms: Array.isArray(m.material) ? m.material.length : 1,
        });
      });
      writeFileSync(`${OUT}/dump-${id}.json`, JSON.stringify(rows));
      console.log(id, rows.length);
      rt.dispose();
    }, 120000);
  }
});
