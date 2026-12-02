/**
 * The other boats' hulls, as the chase camera needs them (music-reactive course only: the App hands the rig the boats'
 * visual roots, and no other course does).
 *
 * WHY: a rival that rides a little higher than the followed boat (a swell, the banked helix, a ramp lip) overtakes
 * THROUGH the chase camera. The lens guard (tracks/scenery/synesthesia/lensGuard) leaves a craft out only when the
 * lens is inside the bounding box of one of its meshes, because a rival is never taken out of a picture it is part of.
 * A wing a few centimetres under the lens is outside every box: the guard keeps the craft, the near plane cuts through
 * it, and a white wing fills the lower third of the frame for about 0.3 s (measured: 20 frames at 60 fps with the lens
 * 0.08 to 0.6 m from the surface, only one of them inside a box). So the camera steps out of the way instead: it keeps
 * a clear margin from every rival's surface, and nothing pops in or out.
 *
 * The measure is the exact distance to the hull's triangles (the guard's own meshes: paint, trim, glass, emissive),
 * and only meshes whose boxes come within the search limit pay for the triangle loop.
 */
import * as THREE from 'three/webgpu';

/** The solid meshes of a boat visual (boats/BoatVisual). Exhaust plumes and heat haze are not hull. */
const HULL_MESH = /:(paint|trim|glass|emissive)$/;

const meshCache = new WeakMap<THREE.Object3D, THREE.Mesh[]>();

export function rivalHullMeshes(root: THREE.Object3D): readonly THREE.Mesh[] {
  let list = meshCache.get(root);
  if (!list) {
    const found: THREE.Mesh[] = [];
    root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && HULL_MESH.test(mesh.name) && mesh.geometry.getAttribute('position')) found.push(mesh);
    });
    meshCache.set(root, (list = found));
  }
  return list;
}

const local = new THREE.Vector3();
const nearest = new THREE.Vector3();
const bestLocal = new THREE.Vector3();
const bestPoint = new THREE.Vector3();
const inverse = new THREE.Matrix4();
const toRoot = new THREE.Vector3();
const triangle = new THREE.Triangle();
/** Within this of a face the lens may be inside the hull (see rivalHullDistance), m. Further away it is taken to be outside. */
const INSIDE_WITHIN = 0.5;

/**
 * The signed distance from `eye` to the nearest surface of `root`'s hull meshes, m: positive outside, negative when the
 * lens looks to be inside the hull, Infinity when no surface is within `limit`. `dir` receives the unit direction to move
 * the eye along to get OUT from that surface: away from the surface point when outside, through the face when inside.
 * Boats are not scaled. The root's world matrices are refreshed here.
 */
export function rivalHullDistance(
  root: THREE.Object3D, eye: THREE.Vector3, limit: number, dir: THREE.Vector3,
): number {
  const meshes = rivalHullMeshes(root);
  if (meshes.length === 0) return Infinity;
  root.updateWorldMatrix(false, true);
  let bestSq = limit * limit;
  let bestMesh: THREE.Mesh | null = null;
  for (let i = 0; i < meshes.length; i++) {
    const mesh = meshes[i]!;
    if (!mesh.visible) continue;
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    local.copy(eye).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
    // inside its own box the distance is 0, so the triangles decide; further than the best so far, nothing to find
    if (geometry.boundingBox!.distanceToPoint(local) > Math.sqrt(bestSq)) continue;
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const index = geometry.index;
    const count = index ? index.count : position.count;
    for (let k = 0; k + 2 < count; k += 3) {
      triangle.a.fromBufferAttribute(position, index ? index.getX(k) : k);
      triangle.b.fromBufferAttribute(position, index ? index.getX(k + 1) : k + 1);
      triangle.c.fromBufferAttribute(position, index ? index.getX(k + 2) : k + 2);
      triangle.closestPointToPoint(local, nearest);
      const d = nearest.distanceToSquared(local);
      if (d < bestSq) {
        bestSq = d;
        bestMesh = mesh;
        bestLocal.copy(nearest);
      }
    }
  }
  if (bestMesh === null) return Infinity;

  bestPoint.copy(bestLocal).applyMatrix4(bestMesh.matrixWorld);
  dir.subVectors(eye, bestPoint);
  const distance = dir.length();
  if (!(distance > 1e-5)) {
    dir.set(0, 1, 0); // on the surface itself: up
    return 0;
  }
  dir.multiplyScalar(1 / distance);
  // A lens this close to a face with the boat's origin on the far side of that face, in the direction away from it, is
  // INSIDE the hull (an outside lens is moved away from the boat, an inside one toward it): out through the face instead.
  if (distance < INSIDE_WITHIN) {
    toRoot.subVectors(root.position, eye);
    if (dir.dot(toRoot) > 0) {
      dir.negate();
      return -distance;
    }
  }
  return distance;
}
