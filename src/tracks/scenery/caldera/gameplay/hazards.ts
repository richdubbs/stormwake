/**
 * CALDERA ABYSS hazards: the shared mines, drums and floating chains, with one difference of look. A chain of debris on this sea
 * is no cargo of timber and crates (it read as exactly that, in a lava tube): it is a raft of pumice, pale porous stone that
 * floats, its bellies still glowing where the sea has not yet quenched them. Same places, same footprint, same behaviour.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { float, mix, mx_noise_float, positionGeometry, smoothstep, vec3 } from 'three/tsl';
import { buildHazards } from '../../dynamic/hazards';
import type { SceneryModule } from '../../kit/types';
import { calderaFx, shared } from '../fxKit';

/** [x, y, z, rx, ry, rz]: the lumps of one raft along its local X, on the footprint of the shared chain (about 6 m by 1.6 m). */
const LUMPS: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [-2.35, 0.14, 0.02, 0.82, 0.46, 0.58], [-1.5, 0.03, -0.5, 0.42, 0.27, 0.4], [-0.55, 0.24, 0.14, 0.74, 0.6, 0.66],
  [0.42, 0.05, -0.28, 0.46, 0.3, 0.44], [1.14, 0.12, 0.06, 0.68, 0.4, 0.5], [1.75, 0.02, 0.52, 0.34, 0.23, 0.32],
  [2.45, 0.2, 0.22, 0.7, 0.52, 0.6],
];

/** A knobbly stone: an icosphere pushed in and out by a smooth hash of its own directions, left faceted. */
function lump(x: number, y: number, z: number, rx: number, ry: number, rz: number, seed: number, detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // (the same push for every copy of a shared corner: no cracks between facets)
    const k = 1 + 0.24 * Math.sin(v.x * 4.1 + seed) * Math.sin(v.y * 3.3 + seed * 1.7) + 0.2 * Math.sin(v.z * 5.2 + v.x * 2.3 + seed * 2.9);
    p.setXYZ(i, x + v.x * rx * k, y + v.y * ry * k, z + v.z * rz * k);
  }
  g.computeVertexNormals();
  return g;
}

/** The big lumps are rounder than the small ones; the lowest preset keeps them all at the bare solid. */
function pumiceChain(rounded: boolean): THREE.BufferGeometry {
  const parts = LUMPS.map(([x, y, z, rx, ry, rz], i) => lump(x, y, z, rx, ry, rz, i * 2.31, rounded && rx > 0.6 ? 1 : 0));
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
}

function pumiceMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = 'caldera:pumice';
  m.roughness = 0.96;
  m.metalness = 0;
  m.flatShading = true;
  const p = positionGeometry;
  const broad = mx_noise_float(p.mul(1.7));
  const pits = smoothstep(0.12, 0.5, mx_noise_float(p.mul(7.3).add(vec3(3.1, 0, 1.7))));
  m.colorNode = mix(vec3(0.07, 0.056, 0.052), vec3(0.2, 0.17, 0.152), smoothstep(-0.45, 0.5, broad)).mul(float(1).sub(pits.mul(0.66)));
  // the glow sits low, in the pits of the bellies at the waterline, and a faint warm lift keeps the raft readable at dusk
  const belly = smoothstep(0.34, 0.02, p.y);
  const seam = smoothstep(0.04, 0.34, mx_noise_float(p.mul(3.4).add(vec3(0, 5.2, 0))));
  m.emissiveNode = vec3(1.7, 0.42, 0.04).mul(belly.mul(seam)).add(vec3(0.016, 0.011, 0.01));
  return m;
}

export const buildCalderaHazards: SceneryModule = (ctx) => {
  buildHazards(ctx);
  const chain = ctx.root.getObjectByName('hazards:debris') as THREE.InstancedMesh | undefined;
  if (!chain) return;
  const geo = pumiceChain(ctx.quality !== 'low');
  chain.geometry = geo;
  chain.material = shared(calderaFx(ctx), 'hazard:pumice', pumiceMaterial);
  ctx.addDynamic({ update(): void {}, dispose(): void { geo.dispose(); } });
};
