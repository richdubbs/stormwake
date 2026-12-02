/**
 * Small animated crowds: instanced meshes whose matrices are rewritten each frame while the camera is near. Used by the drifting
 * paper lanterns (named `kowloon:motes`), the cheering crowds on the balconies (`kowloon:crowd`) and the marker lamps of the basin
 * (`kowloon:buoys`); the names are cosmetic families that the medium and low presets do not draw (runtime/budgetConfig.ts).
 *
 * One mesh per family, whatever its colours: the colours are INSTANCE colours (a swarm that glows uses its own unlit material, so
 * the instance colour is the lamp colour, scaled to HDR by `tintScale`). The mesh has no hand bounds: the budget pass judges an
 * instanced mesh by its nearest instance and by the frustum, which suits a swarm spread along a street.
 *
 * update() allocates nothing: scratch matrices and colours are module level.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, DynamicPart } from '../kit/types';
import { cosmeticDrops } from '../runtime/budgetConfig';

export interface SwarmItem {
  /** Home position (world) and per-item phase 0..1. */
  x: number; y: number; z: number; phase: number;
  /** Colour index into the swarm's palette. */
  tint: number;
}

export interface SwarmOptions {
  name: 'kowloon:motes' | 'kowloon:crowd' | 'kowloon:buoys';
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** The swarm made `material` itself: it is disposed with the swarm. */
  ownsMaterial?: boolean;
  items: readonly SwarmItem[];
  /** Colours (instance colour) by tint index, or null when the material carries its own. */
  tints: ReadonlyArray<string> | null;
  /** Multiplier on the instance colours (HDR glow for an unlit lamp material); default 1. */
  tintScale?: number;
  /** The swarm sleeps (keeps its last pose) while the camera is farther than this from its nearest item, m. */
  wake: number;
  /** Writes the matrix of item i at time t into `m`. Must not allocate. */
  pose(item: SwarmItem, t: number, m: THREE.Matrix4): void;
  castShadow?: boolean;
}

const _m = new THREE.Matrix4();
const _c = new THREE.Color();

/** An unlit material whose colour is the instance colour (white base): the glow of lanterns and marker lamps. */
export function createLampMaterial(name: string): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  m.name = name;
  return m;
}

/**
 * Adds the swarm mesh to the scene and registers its updater. Returns the mesh (tests read its instance count), or null when the
 * preset never draws this family (runtime/budgetConfig.ts cosmeticDrops: crowd and buoys on medium, motes too on low) and the
 * family is not the one that stays built: nothing of it is made there, so it costs no mesh, no geometry and no update. The buoys
 * stay built (hidden by the budget pass like any dropped family): tests/tracks-budget.test.ts requires a course to have at least
 * one such mesh on medium and on low.
 */
export function addSwarm(ctx: BuildContext, o: SwarmOptions): THREE.InstancedMesh | null {
  if (o.name !== 'kowloon:buoys' && cosmeticDrops(ctx.q.quality).some((re) => re.test(o.name))) {
    o.geometry.dispose();
    if (o.ownsMaterial) o.material.dispose();
    return null;
  }
  const mesh = new THREE.InstancedMesh(o.geometry, o.material, o.items.length);
  mesh.name = o.name;
  mesh.castShadow = o.castShadow ?? false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const scale = o.tintScale ?? 1;
  for (let i = 0; i < o.items.length; i++) {
    o.pose(o.items[i]!, 0, _m);
    mesh.setMatrixAt(i, _m);
    if (o.tints) { _c.set(o.tints[o.items[i]!.tint % o.tints.length]!).multiplyScalar(scale); mesh.setColorAt(i, _c); }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  ctx.root.add(mesh);
  let lastFrame = -1;
  const wake2 = o.wake * o.wake;
  const part: DynamicPart = {
    update(_dt, time, camera): void {
      // asleep when no item is within `wake` of the camera
      const cx = camera.position.x; const cy = camera.position.y; const cz = camera.position.z;
      let near = false;
      for (let i = 0; i < o.items.length; i++) {
        const it = o.items[i]!;
        const dx = it.x - cx; const dy = it.y - cy; const dz = it.z - cz;
        if (dx * dx + dy * dy + dz * dz < wake2) { near = true; break; }
      }
      if (!near) return;
      // 30 Hz is plenty for a drifting lantern
      const frame = Math.floor(time * 30);
      if (frame === lastFrame) return;
      lastFrame = frame;
      for (let i = 0; i < o.items.length; i++) {
        o.pose(o.items[i]!, time, _m);
        mesh.setMatrixAt(i, _m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose(): void {
      mesh.removeFromParent();
      mesh.dispose();
      o.geometry.dispose();
      if (o.ownsMaterial) o.material.dispose();
    },
  };
  ctx.addDynamic(part);
  return mesh;
}
