/**
 * THE LENS GUARD. It draws nothing.
 *
 * A rival can fly straight through the chase camera as it overtakes (the First Drop ramp, about 22 s into the opening
 * lap). For the few frames in which the lens is inside its hull there is no boat to see, only the insides of one.
 *
 * A RIVAL IS NEVER TAKEN OUT OF A PICTURE IT IS PART OF. It is left out only while both are true: the lens is within
 * the bounds of the craft's own hull, and the hull's surface is so near that the near plane is cutting through it. A
 * craft that fills the corner of the view from beside, under or over the lens stays, however near it is. Nobody is
 * left out on the grid or during the countdown.
 *
 * ITS OUTLINE GOES A LITTLE SOONER, the craft staying. The outline is an inverted hull (rendering/trip/BoatRims): once
 * the near plane cuts into the craft, the lens looks at the back of that shell, and the whole picture flooded gold. So
 * while the near plane can reach a rival's hull, that rival is drawn without its outline.
 *
 * Nothing stays hidden between frames: this runs right before the frame is drawn, and a microtask puts everything back
 * as soon as the drawing task ends. The boat visuals are shared with the other courses, so no state may outlive a frame.
 *
 * Presentation only, on this course only; physics, rivals and their sound are not told.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, SceneryModule } from '../kit/types';
import { synShared } from './synKit';

export const LENS_GUARD = {
  /** Only rivals whose origin is within this of the lens are measured, m: well over half the longest craft. */
  reachM: 14,
  /** A followed boat slower than this is on the grid or counting down: no craft is left out, m/s. */
  gridMps: 12,
  /** The outline is left out when the hull comes this far beyond the near plane's corner, m. */
  rimMarginM: 0.15,
  /** Once something is out, it takes this much more room to bring it back, so that it cannot flicker, m. */
  stayM: 0.12,
} as const;

/** The solid meshes of a boat visual (boats/BoatVisual). Exhaust plumes and heat haze are not hull. */
const HULL_MESH = /:(paint|trim|glass|emissive)$/;

const local = new THREE.Vector3();
const nearest = new THREE.Vector3();
const inverse = new THREE.Matrix4();
const triangle = new THREE.Triangle();

export function hullMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh && HULL_MESH.test(mesh.name) && mesh.geometry.getAttribute('position')) out.push(mesh);
  });
  return out;
}

/** Distance from the lens to the corners of its near plane, m: nothing further than this can be cut by it. */
export function nearPlaneReach(camera: THREE.Camera): number {
  const lens = camera as THREE.PerspectiveCamera;
  if (!lens.isPerspectiveCamera) return 0.5;
  const half = Math.tan(THREE.MathUtils.degToRad(lens.fov) / 2) / (lens.zoom || 1);
  return lens.near * Math.hypot(1, half, half * lens.aspect);
}

/** Distance from `eye` to the box round one mesh (its rest pose, as the boat stands now), m; 0 inside it. */
export function meshBoxDistance(mesh: THREE.Mesh, eye: THREE.Vector3): number {
  const geometry = mesh.geometry;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  local.copy(eye).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
  geometry.boundingBox!.clampPoint(local, nearest);
  return nearest.applyMatrix4(mesh.matrixWorld).distanceTo(eye);
}

/** True when any triangle of the mesh comes within `radius` of `eye`. Boats are not scaled. */
export function meshWithin(mesh: THREE.Mesh, eye: THREE.Vector3, radius: number): boolean {
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const index = mesh.geometry.index;
  const count = index ? index.count : position.count;
  local.copy(eye).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
  const limit = radius * radius;
  for (let k = 0; k + 2 < count; k += 3) {
    triangle.a.fromBufferAttribute(position, index ? index.getX(k) : k);
    triangle.b.fromBufferAttribute(position, index ? index.getX(k + 1) : k + 1);
    triangle.c.fromBufferAttribute(position, index ? index.getX(k + 2) : k + 2);
    triangle.closestPointToPoint(local, nearest);
    if (nearest.distanceToSquared(local) < limit) return true;
  }
  return false;
}

/** What the lens makes of one craft this frame. */
export interface LensVerdict {
  /** Leave the outline out: the near plane can cut the hull. */
  outline: boolean;
  /** Leave the craft out as well: the lens is inside it. */
  craft: boolean;
}

/**
 * Judge one craft. `reach` is nearPlaneReach(); `before` is the last frame's verdict for it. The craft's world
 * matrices must be current.
 */
export function judgeLens(
  meshes: readonly THREE.Mesh[], eye: THREE.Vector3, reach: number, before: LensVerdict, out: LensVerdict,
): LensVerdict {
  const cutAt = reach + LENS_GUARD.rimMarginM + (before.outline ? LENS_GUARD.stayM : 0);
  const inside = before.craft ? LENS_GUARD.stayM : 1e-6;
  const sliceAt = reach + (before.craft ? LENS_GUARD.stayM : 0);
  let box = Infinity;
  for (let i = 0; i < meshes.length; i++) {
    if (meshes[i]!.visible) box = Math.min(box, meshBoxDistance(meshes[i]!, eye));
  }
  const wasCraft = before.craft;
  out.outline = false;
  out.craft = false;
  if (!(box < cutAt)) return out;
  // the boxes say it may be near enough: now ask the surface itself
  for (let i = 0; i < meshes.length && !out.craft; i++) {
    const mesh = meshes[i]!;
    if (!mesh.visible || !(meshBoxDistance(mesh, eye) < cutAt)) continue;
    if (!out.outline && meshWithin(mesh, eye, cutAt)) out.outline = true;
    if (box <= inside && (wasCraft || out.outline) && meshWithin(mesh, eye, sliceAt)) out.craft = true;
  }
  if (out.craft) out.outline = true;
  return out;
}

interface Watched {
  meshes: THREE.Mesh[];
  verdict: LensVerdict;
}

export const buildSynLensGuard: SceneryModule = (ctx: BuildContext) => {
  const course = synShared(ctx).trip.course;
  const eye = new THREE.Vector3();
  const watched = new WeakMap<THREE.Object3D, Watched>();
  const last: LensVerdict = { outline: false, craft: false };
  const out: THREE.Object3D[] = [];
  let queued = false;

  const restore = (): void => {
    for (let i = 0; i < out.length; i++) out[i]!.visible = true;
    out.length = 0;
    queued = false;
  };
  const leaveOut = (object: THREE.Object3D): void => {
    if (!object.visible) return;
    object.visible = false;
    out.push(object);
  };

  ctx.addDynamic({
    update(_dt: number, _time: number, camera: THREE.Camera): void {
      const boats = ctx.boats?.list;
      if (!boats) return;
      eye.setFromMatrixPosition(camera.matrixWorld);
      // the followed boat is the one nearest to where the course says it is
      const player = course.player;
      let own = -1;
      let best = Infinity;
      if (player.present) {
        for (let i = 0; i < boats.length; i++) {
          const p = boats[i]?.root.position;
          if (!p) continue;
          const d = (p.x - player.x) ** 2 + (p.y - player.y) ** 2 + (p.z - player.z) ** 2;
          if (d < best) {
            best = d;
            own = i;
          }
        }
      }
      // with no followed boat to tell apart (a menu backdrop), nothing is left out
      if (own < 0) return;
      const onGrid = !(Math.hypot(player.vx, player.vy, player.vz) >= LENS_GUARD.gridMps);
      const reach = nearPlaneReach(camera);
      for (let i = 0; i < boats.length; i++) {
        const root = boats[i]?.root as THREE.Object3D | undefined;
        if (!root || i === own) continue;
        let craft = watched.get(root);
        if (!(root.position.distanceToSquared(eye) < LENS_GUARD.reachM * LENS_GUARD.reachM)) {
          if (craft) craft.verdict.outline = craft.verdict.craft = false;
          continue;
        }
        if (!craft) watched.set(root, (craft = { meshes: hullMeshes(root), verdict: { outline: false, craft: false } }));
        root.updateWorldMatrix(false, true);
        last.outline = craft.verdict.outline;
        last.craft = craft.verdict.craft;
        const verdict = judgeLens(craft.meshes, eye, reach, last, craft.verdict);
        if (onGrid) verdict.craft = false;
        if (verdict.craft) leaveOut(root);
        if (!verdict.outline) continue;
        // its outline is a separate mesh (rendering/trip/BoatRims)
        const rims = root.userData?.rimMeshes as THREE.Object3D[] | undefined;
        if (rims) for (let k = 0; k < rims.length; k++) leaveOut(rims[k]!);
      }
      if (out.length > 0 && !queued) {
        queued = true;
        queueMicrotask(restore);
      }
    },
    dispose: restore,
  });
};
