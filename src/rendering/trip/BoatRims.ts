/**
 * Every boat on the music-reactive course wears its own outline, whatever the world does behind it: a neon line
 * hugging the silhouette inside a black ink line (inverted hulls: the back faces of the hull, pushed out along the
 * normals by a constant number of pixels). The followed player is ice white and heavier; every rival is gold.
 *
 * THE OUTLINES ARE DRAWN AFTER THE SPRAY, so that behind your own plume or a rival's you can still point to every
 * boat: this course's spray is close in tone to its dark water, and the hulls sank into it. Spray writes no depth, so
 * the line shows through it, while solid things and the water surface still hide it as before.
 *
 * The outlines live in the trip course's own scene, so nothing is ever attached to a boat that another course will
 * draw. They share the hull's geometry (never disposed here) and read the same per-object rig matrices the boat
 * materials upload, so wings and flaps move with their outline.
 */
import * as THREE from 'three/webgpu';
import { MAX_PARTS } from '../../boats/kit/rig';
import { T, type Node } from '../vfx/tsl';
import type { TripUniforms } from './TripUniforms';

/** Outline widths in pixels at 1080 lines: the neon line, and the black line's outer edge. */
export const RIM_NEON_PX = 2.5;
export const RIM_INK_PX = 4.7;
/** The player's own outline is this much wider than a rival's. */
export const RIM_PLAYER_SCALE = 1.3;
/**
 * Draw order of the rivals' ink and neon line, and of the player's over them: both after every particle layer (spray
 * is 22, rain and speed drops 30).
 */
export const RIM_RIVAL_ORDER = 36;
export const RIM_PLAYER_ORDER = 40;
/** Never thinner or thicker than this, m. */
const RIM_MIN_M = 0.035;
const RIM_MAX_M = 1.1;
/** Radians per pixel assumed for the width (66 degree view, 1080 lines). */
const PIXEL_ANGLE = 0.00122;

export const RIM_PLAYER: readonly [number, number, number] = [0.9, 1.25, 1.3];
export const RIM_RIVAL: readonly [number, number, number] = [1.3, 0.94, 0.05];

/**
 * The hull mesh whose outline is the boat's silhouette. The painted hull only: the trim is many small parts, and
 * outlining those drew every craft as a see-through wireframe instead of a solid boat.
 */
const OUTLINED = /:paint$/;

interface RimState {
  rig: THREE.Matrix4[];
  color: THREE.Color;
}

export interface RimAnchor {
  readonly root?: THREE.Object3D;
}

function rimMaterial(trip: TripUniforms | null, pixels: number, ink: boolean): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  material.name = ink ? 'trip.boatInk' : 'trip.boatRim';
  material.side = THREE.BackSide;
  // into the transparent queue (opaque all the same), where its draw order can follow the particles'
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  const matrices = Array.from({ length: MAX_PARTS }, () => new THREE.Matrix4());
  const rig: Node = T.uniformArray(matrices, 'mat4');
  // the same per-object upload the boat materials do: each draw swaps in that boat's live matrices
  rig.onObjectUpdate(function (this: Node, { object }: { object: THREE.Object3D }) {
    this.array = (object.userData.rim as RimState).rig;
  });
  const part: Node = rig.element(T.int(T.attribute('aPart', 'float')));
  material.positionNode = T.Fn(() => {
    const rigged = part.mul(T.vec4(T.positionGeometry, 1)).xyz.toVar();
    const normal = T.normalize(part.mul(T.vec4(T.normalGeometry, 0)).xyz);
    const away = T.length(T.modelWorldMatrix.mul(T.vec4(rigged, 1)).xyz.sub(T.cameraPosition));
    const width = T.clamp(away.mul(PIXEL_ANGLE * pixels), RIM_MIN_M, RIM_MAX_M);
    return rigged.add(normal.mul(width));
  })();
  if (ink) {
    material.colorNode = T.vec3(0.004, 0.0, 0.012);
  } else {
    const tint: Node = T.uniform(new THREE.Color(1, 1, 1)).onObjectUpdate(
      ({ object }: { object: THREE.Object3D }) => (object.userData.rim as RimState).color,
    );
    // it breathes gently with the beat, and it never drops below a strong line
    const swell: Node = trip ? trip.dmt.c.x : T.float(0);
    material.colorNode = tint.mul(swell.mul(0.3).add(1.35));
  }
  return material;
}

interface Outline {
  source: THREE.Mesh;
  neon: THREE.Mesh;
  ink: THREE.Mesh;
}

export class BoatRims {
  readonly group = new THREE.Group();
  private readonly neon: THREE.MeshBasicNodeMaterial;
  private readonly ink: THREE.MeshBasicNodeMaterial;
  private readonly playerNeon: THREE.MeshBasicNodeMaterial;
  private readonly playerInk: THREE.MeshBasicNodeMaterial;
  private readonly rigs = new Map<THREE.Object3D, Outline[]>();
  private readonly seen = new Set<THREE.Object3D>();

  constructor(trip: TripUniforms | null) {
    this.group.name = 'trip.boatRims';
    this.group.matrixAutoUpdate = false;
    this.neon = rimMaterial(trip, RIM_NEON_PX, false);
    this.ink = rimMaterial(trip, RIM_INK_PX, true);
    this.playerNeon = rimMaterial(trip, RIM_NEON_PX * RIM_PLAYER_SCALE, false);
    this.playerInk = rimMaterial(trip, RIM_INK_PX * RIM_PLAYER_SCALE, true);
  }

  private build(root: THREE.Object3D): Outline[] {
    const out: Outline[] = [];
    root.traverse((child) => {
      const source = child as THREE.Mesh;
      const state = source.userData?.bv as { rig?: THREE.Matrix4[] } | undefined;
      if (!source.isMesh || !state?.rig || !OUTLINED.test(source.name)) return;
      const make = (material: THREE.Material, name: string): THREE.Mesh => {
        const mesh = new THREE.Mesh(source.geometry, material);
        mesh.name = `${name}:${source.name}`;
        mesh.userData.rim = { rig: state.rig!, color: new THREE.Color() } satisfies RimState;
        mesh.userData.noMerge = true;
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        this.group.add(mesh);
        return mesh;
      };
      out.push({ source, neon: make(this.neon, 'rim'), ink: make(this.ink, 'ink') });
    });
    // for whoever leaves a boat out of a frame (scenery/synesthesia/lensGuard): its outline goes with it
    root.userData.rimMeshes = out.flatMap((o) => [o.neon, o.ink]);
    return out;
  }

  /** Once per frame while the boats move. visuals[i] belongs to boats[i]. */
  sync(boats: readonly { isPlayer: boolean }[], visuals: readonly (RimAnchor | undefined)[] | null): void {
    this.seen.clear();
    for (let i = 0; i < boats.length; i++) {
      const root = visuals?.[i]?.root;
      if (!root) continue;
      this.seen.add(root);
      let outlines = this.rigs.get(root);
      if (!outlines) this.rigs.set(root, (outlines = this.build(root)));
      root.updateWorldMatrix(true, true);
      const color = boats[i]!.isPlayer ? RIM_PLAYER : RIM_RIVAL;
      const own = boats[i]!.isPlayer;
      for (const o of outlines) {
        o.neon.material = own ? this.playerNeon : this.neon;
        o.ink.material = own ? this.playerInk : this.ink;
        // ink first, so that the neon line lies on it
        o.ink.renderOrder = own ? RIM_PLAYER_ORDER : RIM_RIVAL_ORDER;
        o.neon.renderOrder = o.ink.renderOrder + 1;
        const visible = root.parent !== null && root.visible && o.source.visible;
        o.neon.visible = visible;
        o.ink.visible = visible;
        o.neon.matrix.copy(o.source.matrixWorld);
        o.ink.matrix.copy(o.source.matrixWorld);
        o.neon.matrixWorldNeedsUpdate = true;
        o.ink.matrixWorldNeedsUpdate = true;
        (o.neon.userData.rim as RimState).color.setRGB(color[0], color[1], color[2]);
      }
    }
    for (const [root, outlines] of this.rigs) {
      if (this.seen.has(root)) continue;
      for (const o of outlines) {
        o.neon.removeFromParent();
        o.ink.removeFromParent();
      }
      this.rigs.delete(root);
    }
  }

  clear(): void {
    this.group.clear();
    this.rigs.clear();
  }

  dispose(): void {
    this.clear();
    this.neon.dispose();
    this.ink.dispose();
    this.playerNeon.dispose();
    this.playerInk.dispose();
  }
}
