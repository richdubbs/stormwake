/**
 * Post-build budget pass: registers everything that can be hidden by distance with the VisibilityManager and applies
 * the look-neutral material tweaks. Runs once after every module has been built and the kit flushed (see buildTrackRuntime.ts).
 * With `budget.enabled === false` it does nothing (the pre-budget behaviour, for before/after comparisons).
 *
 *  1. Static kit chunks: hidden when their tight AABB is farther than the distance at which their (area-weighted) triangle
 *     size projects below `pixelFloor` px, never beyond the fog distance; casters stop casting beyond `shadowDist`.
 *  2. Every other mesh of the runtime group (animated parts, gameplay objects, props) gets an OBJECT region: its own bounding
 *     sphere (moving objects: followed through matrixWorld), a cull distance from its APPARENT size and an importance class
 *     (water, beams, decorative fx, gameplay, solid). Instanced meshes (flocks, boats, crowds, pickups) are judged by their
 *     nearest instance each frame. PartBounds given by a module override the automatic region of their objects. Meshes that
 *     three does not frustum-cull (frustumCulled === false) are also hidden when outside the camera frustum.
 *  3. Transparent double-sided materials are drawn in ONE pass (`forceSinglePass`): three r187 otherwise draws such a
 *     material twice (back faces, then front faces). Additive ones are order independent (identical pixels); normally blended
 *     ones are single-layer sheets or soft one-tint shells where the face order within one mesh is immaterial.
 *  4. Cosmetic families of the lower presets (gulls, fish, crowds, buoys...: budgetConfig.cosmeticDrops) are never drawn.
 *  5. Observer cameras far above the course (plan / overview tools) see everything.
 */
import * as THREE from 'three/webgpu';
import type { PartBounds } from '../kit/types';
import { cosmeticDrops, type BudgetConfig } from './budgetConfig';
import type { RuntimeParts } from './context';
import { VisibilityManager } from './Visibility';

const MIN_CULL = 250;
/** Metres above the highest point of the course from which a camera counts as an observer (not the game's). */
const OBSERVER_MARGIN = 150;

type ObjectClass = 'solid' | 'gameplay' | 'water' | 'beam' | 'fx';
const GAMEPLAY = /^(checkpoint|gate|gantry|rings|pickups|hazards|ramp|obstacle|destructible|curtain|jet-|booster|barge-drop|mole:)/;
const WATER = /sheet|waterfall|cascade|wallWater|:fall|grotto-water|outflow:sheets/i;
const BEAM = /beam|shaft|searchlight|floodBeams|grotto-cores|grotto-streaks/i;

/** Importance class of a non-kit mesh: decides how far it is drawn. */
export function classifyObject(name: string, mat: THREE.Material): ObjectClass {
  if (GAMEPLAY.test(name)) return 'gameplay';
  if (mat.name === 'fx:waterfall' || WATER.test(name)) return 'water';
  if (mat.name === 'fx:beam' || BEAM.test(name)) return 'beam';
  if (mat.transparent) return 'fx';
  return 'solid';
}

/**
 * Cull distance of an object of class `cls` and apparent size `size` (metres: see `apparentSize`): the distance at which it
 * projects to `objectPixelFloor` pixels, capped per class.
 */
export function objectCull(cls: ObjectClass, size: number, cfg: BudgetConfig): number {
  const bySize = (size * cfg.pixelsPerRadian) / cfg.objectPixelFloor;
  const cap = cls === 'fx' ? cfg.fxCull : cls === 'beam' ? cfg.beamCull : cls === 'gameplay' ? cfg.gameplayCull : cfg.staticCull;
  // gameplay objects are announced early (obstacles, gates, pickups): never hidden before gameplayMinCull
  const floor = cls === 'gameplay' ? cfg.gameplayMinCull : MIN_CULL;
  return Math.min(cfg.staticCull, cap, Math.max(floor, bySize));
}

export interface BudgetPassStats {
  staticEntries: number;
  objectEntries: number;
  instancedEntries: number;
  singlePassMaterials: number;
  /** Cosmetic meshes dropped by the preset. */
  dropped: number;
}

export function applyBudgetPass(parts: RuntimeParts): VisibilityManager {
  const vis = new VisibilityManager();
  const cfg = parts.budget;
  if (!cfg.enabled) return vis;
  const stats: BudgetPassStats = { staticEntries: 0, objectEntries: 0, instancedEntries: 0, singlePassMaterials: 0, dropped: 0 };

  // observer cameras (plan / overview tools) far above the course see everything: no distance culling above this height
  let yMax = -Infinity;
  for (let b = 0; b < parts.ctx.spline.branchCount; b++) for (const n of parts.ctx.spline.samples(b)) if (n.y > yMax) yMax = n.y;
  vis.observerAltitude = yMax + OBSERVER_MARGIN;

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
  const dropRes = cosmeticDrops(parts.ctx.quality);
  parts.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) {
      if (seenMaterials.has(m)) continue;
      seenMaterials.add(m);
      // additive: order independent, exact. Normal blending: single-layer sheets / soft shells of one tint, order is immaterial.
      if (m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) {
        m.forceSinglePass = true;
        stats.singlePassMaterials++;
      }
    }
    if (kitMeshes.has(o) || explicit.has(o) || o.userData.budgetIgnore) return;
    if (dropRes.length > 0 && dropRes.some((re) => re.test(o.name))) {
      o.layers.mask = 0;
      o.visible = false;
      stats.dropped++;
      return;
    }
    const geo = mesh.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const gs = geo.boundingSphere!;
    const im = mesh as THREE.InstancedMesh;
    if (im.isInstancedMesh) {
      // instance size (not the spread of the instances) decides how far the flock / field stays worth drawing
      const sc = instanceMaxScale(im);
      const size = apparentSize(geo) * sc;
      const imat = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
      vis.addObject(o, {
        cx: 0, cy: 0, cz: 0, radius: 0, instanced: im,
        cullDist: objectCull(classifyObject(o.name, imat), size, cfg),
        frustum: true,
      });
      stats.instancedEntries++;
    } else {
      const mat = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
      vis.addObject(o, {
        cx: gs.center.x, cy: gs.center.y, cz: gs.center.z, radius: gs.radius,
        cullDist: objectCull(classifyObject(namePath(o), mat), apparentSize(geo), cfg),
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

/** The mesh's own name, or its nearest named ancestor below the runtime root (fx meshes inside a gameplay group inherit its name). */
function namePath(o: THREE.Object3D): string {
  let n = o.name;
  let p = o.parent;
  while ((n === '' || n.startsWith('fx:')) && p && !p.name.startsWith('track:')) { n = n === '' ? p.name : `${p.name}/${n}`; p = p.parent; }
  return n;
}

/**
 * Apparent size of a geometry: the geometric mean of its two largest bounding-box extents, so a 0.7 m wide, 40 m tall
 * water thread counts as ~5 m (what reads at a distance), not as its 40 m diagonal.
 */
export function apparentSize(geo: THREE.BufferGeometry): number {
  if (!geo.boundingBox) geo.computeBoundingBox();
  const b = geo.boundingBox!;
  const d = [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].sort((x, y) => y - x);
  return Math.sqrt(Math.max(d[0]!, 0.1) * Math.max(d[1]!, 0.1));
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
