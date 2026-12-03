/**
 * Common ground for the particle materials.
 *
 * Blending is premultiplied "over" (One, OneMinusSrcAlpha): a fragment with alpha 0 is purely
 * additive, so fire and smoke can live in one draw call.
 *
 * MRT: the same material works rendered directly and inside the game's scene pass
 * (output, emissive, normal, metalrough). The pass decides how the extra attachments blend, so the
 * values below are chosen to be right in each case:
 *  - blended with the material (what rendering/PostEffectsTSL.ts does) or with NormalBlending:
 *      emissive composites "over", the normal behind is kept, and roughness moves toward 1 in
 *      proportion to coverage, so screen-space reflections fade out under thick spray;
 *  - not blended (the r187 default): the normal normalises to world-up (right for the water that is
 *      usually behind), metalness is 0 and the emissive is the particle's own.
 * GTAO and SSR both normalise the normal they sample, so its tiny length is irrelevant.
 */
import * as THREE from 'three/webgpu';
import { COLOR_SLOTS } from './constants';
import { T, type Node } from './tsl';
import type { SharedUniforms } from './uniforms';

export class VFXMaterial extends THREE.NodeMaterial {
  /**
   * Written by each colorNode: premultiplied emissive rgb, and how much the sprite occludes what is
   * behind it (0 for pure light such as sparks and rain).
   */
  readonly emissiveOut: Node = T.property('vec4', 'VfxEmissive');
  private readonly _targets: THREE.MRTNode;

  constructor(name: string) {
    super();
    const { vec4, mrt, cameraViewMatrix } = T;
    this.name = name;
    this.lights = false;
    this.fog = false;
    this.transparent = true;
    this.depthWrite = false;
    this.depthTest = true;
    this.side = THREE.DoubleSide;
    this.forceSinglePass = true;
    this.blending = THREE.CustomBlending;
    this.blendEquation = THREE.AddEquation;
    this.blendSrc = THREE.OneFactor;
    this.blendDst = THREE.OneMinusSrcAlphaFactor;
    this.blendSrcAlpha = THREE.OneFactor;
    this.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;

    const viewUp = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
    this.normalNode = viewUp;
    this._targets = mrt({
      emissive: this.emissiveOut,
      normal: vec4(viewUp.mul(0.002), 0),
      metalrough: vec4(0, this.emissiveOut.a, 0, this.emissiveOut.a),
    }) as THREE.MRTNode;
  }

  override setup(builder: THREE.NodeBuilder): void {
    // A material MRT node replaces the whole output when no pass MRT is active, so only attach it
    // when the renderer really is writing multiple targets.
    this.mrtNode = builder.renderer.getMRT() !== null ? this._targets : null;
    super.setup(builder);
  }
}

export interface CameraBasis {
  right: Node;
  up: Node;
  forward: Node;
}

export function cameraBasis(): CameraBasis {
  const { vec4, cameraWorldMatrix } = T;
  return {
    right: cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz,
    up: cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz,
    forward: cameraWorldMatrix.mul(vec4(0, 0, -1, 0)).xyz,
  };
}

/** How much spray is thinned over the course ahead in the chase view (0 = not at all). */
const COURSE_CLEARING = 0.62;

/**
 * Opacity multiplier that keeps the player's boat readable from a chase camera: spray hanging
 * between the lens and the boat is thinned, but only where it would cover the boat on screen. The
 * chine walls to the sides and the plume overhead stay dense. Inactive once the camera is far
 * away (replays, flyovers, side views).
 */
export function chaseSeeThrough(
  u: SharedUniforms, center: Node, distance: Node, strength: Node, spread: Node,
): Node {
  const { float, vec2, vec3, vec4, max, length, smoothstep, cameraPosition, cameraViewMatrix, cameraProjectionMatrix } = T;
  const boat = u.playerPos.add(vec3(0, 0.95, 0));
  const boatDistance = length(boat.sub(cameraPosition));
  const between = smoothstep(boatDistance.add(spread.mul(14).add(4)), boatDistance.sub(2), distance);
  const chase = float(1).sub(smoothstep(17, 27, boatDistance)).mul(u.clearing);
  const viewProjection = cameraProjectionMatrix.mul(cameraViewMatrix);
  const boatClip = viewProjection.mul(vec4(boat, 1));
  const clip = viewProjection.mul(vec4(center, 1));
  // Screen offset from the boat in units of half the screen height, wider than tall like the hull.
  const aspect = cameraProjectionMatrix.element(1).y.div(cameraProjectionMatrix.element(0).x);
  const offset = clip.xy.div(max(clip.w, 0.1)).sub(boatClip.xy.div(max(boatClip.w, 0.1)))
    .mul(vec2(aspect.mul(0.78), 1.35));
  // The hull spans roughly +-0.15 of these units, so only the spray right over it is removed.
  const covering = float(1).sub(smoothstep(0.14, 0.42, length(offset)));
  const active = between.mul(chase).mul(strength);
  // Over the hull the falloff is squared: hundreds of sprites overlap there, and merely scaling
  // their opacity would still add up to a solid wall. Squared, they drop under the discard limit.
  const overHull = float(1).sub(active.mul(covering));
  // The course ahead: a wide band above the hull, out to where rivals race, stays readable through a pack's
  // spray (spec 10.2: nothing may hide the incoming waves and ramps). It does not depend on `between`, which
  // only reaches water nearer than the player's own boat.
  const rise = clip.xy.div(max(clip.w, 0.1)).sub(boatClip.xy.div(max(boatClip.w, 0.1)));
  const lane = float(1).sub(smoothstep(0.3, 1.05, rise.x.mul(aspect).abs()))
    .mul(smoothstep(-0.04, 0.14, rise.y))
    .mul(float(1).sub(smoothstep(0.5, 0.95, rise.y)));
  const reach = float(1).sub(smoothstep(55, 110, distance));
  const overCourse = float(1).sub(lane.mul(reach).mul(chase).mul(COURSE_CLEARING));
  // `spread` is the share of the thinning that also applies away from the hull.
  return overHull.mul(overHull).mul(float(1).sub(active.mul(spread))).mul(overCourse);
}

/**
 * A course's own clearing of airborne water (EnvironmentSpec.sprayVeil nearM and corridor): it fades out close to the lens, and
 * while the camera chases the boat it is thinned over the middle of the screen, where the way ahead is read. Exactly 1 on a
 * course that asks for neither.
 */
export function courseVeil(u: SharedUniforms, center: Node, distance: Node): Node {
  const { float, vec3, vec4, max, length, smoothstep, select, cameraPosition, cameraViewMatrix, cameraProjectionMatrix } = T;
  const reachNear = max(u.sprayNear, 0.1);
  const lens = select(u.sprayNear.greaterThan(0), smoothstep(reachNear.mul(0.55), reachNear.mul(1.2), distance), float(1));
  const boat = u.playerPos.add(vec3(0, 0.95, 0));
  const chase = float(1).sub(smoothstep(17, 27, length(boat.sub(cameraPosition)))).mul(u.clearing);
  const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(center, 1));
  const aspect = cameraProjectionMatrix.element(1).y.div(cameraProjectionMatrix.element(0).x);
  const screen = clip.xy.div(max(clip.w, 0.1));
  // the corridor: the middle of the screen in half heights, from the bottom edge to a little over the horizon
  const lane = float(1).sub(smoothstep(0.62, 1.35, screen.x.mul(aspect).abs()))
    .mul(float(1).sub(smoothstep(0.3, 0.75, screen.y)));
  const reach = float(1).sub(smoothstep(70, 150, distance));
  return lens.mul(float(1).sub(lane.mul(reach).mul(chase).mul(u.sprayCorridor)));
}

/** 0..1 haze amount at a distance. */
export function fogAmount(u: SharedUniforms, distance: Node): Node {
  return T.smoothstep(u.fogRange.x, u.fogRange.y, distance).mul(0.92);
}

/** Colour of a boat (or effect) slot. */
export function slotColor(u: SharedUniforms, slot: Node): Node {
  return u.boatColors.element(T.int(slot.clamp(0, COLOR_SLOTS - 1)));
}

/**
 * One shared copy of the scene depth (opaques + water) used by every soft-particle material,
 * so the framebuffer is copied once per render and not once per material.
 */
export function createSceneDepth(): { node: Node; dispose(): void } {
  const depthTexture = new THREE.DepthTexture(1, 1);
  depthTexture.name = 'vfx.sceneDepth';
  const node = T.viewportDepthTexture(T.screenUV, null, depthTexture);
  // The node clones the texture once per render target and keeps the clones to itself, so they have
  // to be recorded here or every disposed VFX system would leak a full-screen depth buffer.
  const copies = new Set<THREE.Texture>([depthTexture]);
  const lookup = node.getTextureForReference.bind(node) as (reference: unknown) => THREE.Texture;
  node.getTextureForReference = (reference: unknown = null): THREE.Texture => {
    const texture = lookup(reference);
    copies.add(texture);
    return texture;
  };
  return {
    node,
    dispose: () => {
      for (const texture of copies) texture.dispose();
      copies.clear();
    },
  };
}

/** 0 where a fragment touches or passes behind geometry, 1 once it is `range` metres in front. */
export function softFade(sceneDepth: Node, fragmentViewZ: Node, range: Node): Node {
  const { perspectiveDepthToViewZ, cameraNear, cameraFar } = T;
  const sceneViewZ = perspectiveDepthToViewZ(sceneDepth.x, cameraNear, cameraFar);
  return fragmentViewZ.sub(sceneViewZ).div(range).clamp(0, 1);
}

/**
 * A camera-facing octagon around the circle of radius `reach` (in atlas tile units, where 1 is the
 * tile edge). The sprite corners are always empty, so cutting them off saves up to a third of the
 * fragments of a layer that covers the screen many times over. positionGeometry.xy spans -0.5..0.5
 * of the full sprite, uv() is the matching 0..1 tile coordinate.
 */
export function createSpriteGeometry(reach: number): THREE.BufferGeometry {
  const radius = reach / Math.cos(Math.PI / 8);
  const position: number[] = [];
  const uv: number[] = [];
  const normal: number[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI / 8 + (i * Math.PI) / 4;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    position.push(x * 0.5, y * 0.5, 0);
    uv.push(x * 0.5 + 0.5, y * 0.5 + 0.5);
    normal.push(0, 0, 1);
  }
  const index: number[] = [];
  for (let i = 1; i < 7; i++) index.push(0, i, i + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

export function createParticleMesh(
  name: string, geometry: THREE.BufferGeometry, material: THREE.Material, count: number, renderOrder: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  // Instanced draw without per-instance matrices: positions come from storage buffers.
  (mesh as THREE.Mesh & { count: number }).count = count;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = renderOrder;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  // Particles must not be picked by raycasts.
  mesh.raycast = () => {};
  return mesh;
}

export interface VFXLayer {
  mesh: THREE.Mesh;
  dispose(): void;
}
