/**
 * Small animated crowds: instanced meshes whose matrices are rewritten each frame while the camera is near. Used by the drifting
 * paper lanterns (named `kowloon:motes`) and the cheering crowds on the balconies (named `kowloon:crowd`); both names are cosmetic
 * families that the medium and low presets never draw (runtime/budgetConfig.ts).
 *
 * update() allocates nothing: scratch matrices and vectors are module level.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, DynamicPart } from '../kit/types';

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
  items: readonly SwarmItem[];
  /** Colours (instance colour) by tint index, or null when the material carries its own. */
  tints: ReadonlyArray<string> | null;
  /** Centre and radius of everything the swarm can reach, m; the swarm sleeps when the camera is farther than `radius + wake`. */
  centre: THREE.Vector3;
  radius: number;
  wake: number;
  /** Writes the matrix of item i at time t into `m`. Must not allocate. */
  pose(item: SwarmItem, t: number, m: THREE.Matrix4): void;
  castShadow?: boolean;
}

const _m = new THREE.Matrix4();
const _c = new THREE.Color();

/** Adds the swarm mesh to the scene and registers its updater. Returns the mesh (tests read its instance count). */
export function addSwarm(ctx: BuildContext, o: SwarmOptions): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(o.geometry, o.material, o.items.length);
  mesh.name = o.name;
  mesh.castShadow = o.castShadow ?? false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < o.items.length; i++) {
    o.pose(o.items[i]!, 0, _m);
    mesh.setMatrixAt(i, _m);
    if (o.tints) { _c.set(o.tints[o.items[i]!.tint % o.tints.length]!); mesh.setColorAt(i, _c); }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.boundingSphere = new THREE.Sphere(o.centre.clone(), o.radius + 30);
  ctx.root.add(mesh);
  let lastFrame = -1;
  const part: DynamicPart = {
    update(_dt, time, camera): void {
      const d = camera.position.distanceTo(o.centre);
      if (d > o.radius + o.wake) return;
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
    },
    bounds: { x: o.centre.x, y: o.centre.y, z: o.centre.z, radius: o.radius + 30, cullDist: o.wake, objects: [mesh] },
  };
  ctx.addDynamic(part);
  return mesh;
}
