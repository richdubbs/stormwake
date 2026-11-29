/**
 * Post-build budget pass: registers everything that can be hidden by distance with the VisibilityManager and applies
 * the exact, look-neutral material tweaks. Runs once after every module has been built and the kit flushed
 * (see buildTrackRuntime.ts). Nothing here changes what is drawn inside the fade distance.
 *
 *  1. Static kit chunks: hidden beyond the fog distance; casters stop casting beyond `shadowDist`.
 *  2. Every other mesh of the runtime group (animated parts, gameplay objects, props) gets an OBJECT region from its own
 *     bounding sphere (instanced meshes: from their instance matrices, refreshed while they move) and a cull distance
 *     from its apparent size, so a 2 m flame is gone beyond ~600 m while a 120 m waterfall sheet lasts the whole fog range.
 *     PartBounds given by a module override the automatic region of their objects.
 *  3. Additive double-sided transparent materials are drawn in ONE pass (forceSinglePass): three r187 otherwise draws such a
 *     material twice (back faces, then front faces) and additive blending is order independent, so the pixels are identical.
 */
import * as THREE from 'three/webgpu';
import type { PartBounds } from '../kit/types';
import type { BudgetConfig } from './budgetConfig';
import type { RuntimeParts } from './context';
import { VisibilityManager } from './Visibility';

/** Cull distance per metre of object radius: an object smaller than ~6 px (fov 62, 1080p) is not worth a draw call. */
const CULL_PER_RADIUS = 285;
const MIN_CULL = 250;

export interface BudgetPassStats {
  staticEntries: number;
  objectEntries: number;
  instancedEntries: number;
  singlePassMaterials: number;
}

export function applyBudgetPass(parts: RuntimeParts): VisibilityManager {
  const vis = new VisibilityManager();
  const cfg = parts.budget;
  const stats: BudgetPassStats = { staticEntries: 0, objectEntries: 0, instancedEntries: 0, singlePassMaterials: 0 };

  // 1. static kit chunks
  const kitMeshes = new Set<THREE.Object3D>();
  for (const c of parts.kit.chunks) {
    const g = c.mesh.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const bs = g.boundingSphere!;
    kitMeshes.add(c.mesh);
    vis.addStatic(c.mesh, {
      x: bs.center.x, y: bs.center.y, z: bs.center.z, radius: bs.radius,
      box: [c.min.x, c.min.y, c.min.z, c.max.x, c.max.y, c.max.z],
      cullDist: chunkCull(c.edge, c.label, cfg),
      shadowDist: c.castShadow ? cfg.shadowDist : 0,
    });
    stats.staticEntries++;
  }

  // 2. explicit part bounds first (they win over the automatic region of their objects)
  parts.root.updateMatrixWorld(true);
  const explicit = new Set<THREE.Object3D>();
  const worldToLocal = new THREE.Vector3();
  for (const part of parts.dynamics) {
    const b: PartBounds | undefined = part.bounds;
    if (!b) continue;
    for (const o of b.objects) {
      if (explicit.has(o)) continue;
      explicit.add(o);
      o.updateWorldMatrix(true, false);
      worldToLocal.set(b.x, b.y, b.z).applyMatrix4(new THREE.Matrix4().copy(o.matrixWorld).invert());
      vis.addObject(o, {
        cx: worldToLocal.x, cy: worldToLocal.y, cz: worldToLocal.z, radius: b.radius,
        cullDist: b.cullDist ?? cfg.staticCull,
      });
      stats.objectEntries++;
    }
  }

  // 3. automatic regions for everything else
  const seenMaterials = new Set<THREE.Material>();
  parts.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) {
      if (seenMaterials.has(m)) continue;
      seenMaterials.add(m);
      if (m.transparent && m.side === THREE.DoubleSide && m.blending === THREE.AdditiveBlending && !m.forceSinglePass) {
        m.forceSinglePass = true;
        stats.singlePassMaterials++;
      }
    }
    if (kitMeshes.has(o) || explicit.has(o) || o.userData.budgetIgnore) return;
    const geo = mesh.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const gs = geo.boundingSphere!;
    const im = mesh as THREE.InstancedMesh;
    if (im.isInstancedMesh) {
      // instance size (not the spread of the instances) decides how far the flock / field stays worth drawing
      const sc = instanceMaxScale(im);
      const size = gs.radius * sc;
      vis.addObject(o, {
        cx: 0, cy: 0, cz: 0, radius: 0, instanced: im,
        cullDist: Math.min(cfg.staticCull, Math.max(MIN_CULL, CULL_PER_RADIUS * size)),
        frustum: true,
      });
      stats.instancedEntries++;
    } else {
      vis.addObject(o, {
        cx: gs.center.x, cy: gs.center.y, cz: gs.center.z, radius: gs.radius,
        cullDist: Math.min(cfg.staticCull, Math.max(MIN_CULL, CULL_PER_RADIUS * gs.radius)),
        frustum: !mesh.frustumCulled,
      });
    }
    stats.objectEntries++;
  });
  return vis;
}

/**
 * Cull distance of a static chunk: the farthest it can be before its (area-weighted) triangle size projects below
 * `pixelFloor` pixels, within [minChunkCull, staticCull]. Big-triangle chunks (terrain, walls) last the whole fog range.
 */
export function chunkCull(edge: number, label: string, cfg: BudgetConfig): number {
  const d = (edge * cfg.pixelsPerRadian) / cfg.pixelFloor;
  const min = label.startsWith('emissive') ? Math.max(cfg.minChunkCull, cfg.emissiveCull) : cfg.minChunkCull;
  return Math.min(cfg.staticCull, Math.max(min, d));
}

function instanceMaxScale(im: THREE.InstancedMesh): number {
  const a = im.instanceMatrix.array;
  let s = 1;
  const n = Math.min(im.count, 64);
  for (let k = 0; k < n; k++) {
    const o = k * 16;
    s = Math.max(s, Math.hypot(a[o]!, a[o + 1]!, a[o + 2]!), Math.hypot(a[o + 4]!, a[o + 5]!, a[o + 6]!), Math.hypot(a[o + 8]!, a[o + 9]!, a[o + 10]!));
  }
  return s;
}
