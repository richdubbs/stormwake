/**
 * Azure Sea-Arches: draw-call diet for the shared fx meshes. ctx.fx hands out one Mesh per sheet / mist cone / rainbow /
 * shaft; they share a handful of materials, so after the sector is built they are baked into world space and merged
 * into one Mesh per (material, family). Per-fall data for tooling lives in `root.userData.seaArches`.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SeaState } from './seaArchesCommon';

const FAMILIES = ['seaArches:fall:', 'seaArches:mist:', 'seaArches:rainbow:', 'seaArches:shaft:'] as const;

export function mergeFx(st: SeaState): void {
  const ctx = st.ctx;
  const owned = st.owned;
  for (const family of FAMILIES) {
    const groups = new Map<string, { material: THREE.Material; meshes: THREE.Mesh[] }>();
    for (const o of owned.objs) {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.name.startsWith(family)) continue;
      const mat = m.material as THREE.Material;
      let g = groups.get(mat.uuid);
      if (!g) groups.set(mat.uuid, (g = { material: mat, meshes: [] }));
      g.meshes.push(m);
    }
    for (const g of groups.values()) {
      if (g.meshes.length < 2) continue;
      const parts: THREE.BufferGeometry[] = [];
      for (const m of g.meshes) {
        m.updateMatrix();
        const geo = m.geometry.clone();
        geo.applyMatrix4(m.matrix);
        parts.push(geo);
      }
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const first = g.meshes[0]!;
      const mesh = new THREE.Mesh(merged, g.material);
      mesh.name = `${family}merged`;
      mesh.renderOrder = first.renderOrder;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData = { ...first.userData };
      for (const m of g.meshes) {
        m.removeFromParent();
        const i = owned.objs.indexOf(m);
        if (i >= 0) owned.objs.splice(i, 1);
      }
      owned.geo(merged);
      owned.obj(mesh, ctx.root);
    }
  }
  ctx.root.userData['seaArches'] = {
    falls: st.falls.map((f) => ({ x: f.x, y: f.y, z: f.z, dx: f.dx, dz: f.dz, width: f.width, height: f.height })),
  };
}
