/**
 * Shared helpers for the gameplay-object visuals (pickups, rings, hazards, checkpoints, start gantry).
 *
 *  - Owner: collects everything a module creates so dispose() is one call (never disposes library materials).
 *  - instanced(): InstancedMesh with dynamic matrices/colours, culling off (instances move every frame).
 *  - orient helpers that never allocate.
 *  - small TSL materials driven by instance colour (HDR emissive, holographic additive tubes).
 */
import * as THREE from 'three/webgpu';
import {
  abs, atan, attribute, clamp, dot, float, mix, normalView, normalize, pow, positionGeometry, positionView, sin, vec3,
} from 'three/tsl';
import type { BuildContext, TrackFrame } from '../kit/types';

export const UP = /*@__PURE__*/ new THREE.Vector3(0, 1, 0);

export class Owner {
  readonly geometries: THREE.BufferGeometry[] = [];
  readonly materials: THREE.Material[] = [];
  readonly objects: THREE.Object3D[] = [];
  readonly unsubs: Array<() => void> = [];
  private disposed = false;

  geo<T extends THREE.BufferGeometry>(g: T): T { this.geometries.push(g); return g; }
  mat<T extends THREE.Material>(m: T): T { this.materials.push(m); return m; }
  obj<T extends THREE.Object3D>(o: T, parent?: THREE.Object3D): T {
    this.objects.push(o);
    if (parent) parent.add(o);
    return o;
  }
  on(unsub: () => void): void { this.unsubs.push(unsub); }

  get isDisposed(): boolean { return this.disposed; }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const u of this.unsubs) u();
    for (const o of this.objects) {
      o.removeFromParent();
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    }
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.unsubs.length = 0;
    this.objects.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
  }
}

/** InstancedMesh whose instances all start hidden (zero scale), colour buffer allocated, culling off. */
export function createInstanced(
  owner: Owner, parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, count: number, name: string,
  withColor = false,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
  mesh.name = name;
  mesh.count = count;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setMatrixAt(i, zero);
  if (withColor) {
    const c = new THREE.Color(1, 1, 1);
    for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setColorAt(i, c);
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  }
  owner.obj(mesh, parent);
  return mesh;
}

/** Orientation whose local -Z follows the frame's tangent (boat convention: yaw about +Y, pitch about +X). */
const _e = /*@__PURE__*/ new THREE.Euler();
export function frameQuat(f: TrackFrame, out: THREE.Quaternion): THREE.Quaternion {
  _e.set(Math.asin(Math.max(-1, Math.min(1, f.ty))), f.yaw, 0, 'YXZ');
  return out.setFromEuler(_e);
}

/** Back-out overshoot pop: 0..1 -> 0..~1.1..1 (used for scale-pop in/out). */
export function popCurve(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const k = x - 1;
  return 1 + 2.2 * k * k * k + 1.2 * k * k;
}

/** Eased shrink 1..0 (monotone, no overshoot) for scale-pop OUT. */
export function shrinkCurve(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x * x * (3 - 2 * x);
}

/** Direction-aware pop: overshoot when appearing, plain ease when disappearing. */
export function popScale(v: number, appearing: boolean): number {
  return appearing ? popCurve(v) : shrinkCurve(v);
}

/** Deterministic phase in [0, 2PI) for index i. */
export function phaseOf(i: number, salt = 0): number {
  let h = Math.imul(i + 1 + salt * 977, 2654435761);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return ((h >>> 0) / 4294967296) * Math.PI * 2;
}

/** Fresh frame object reused as `out` for ctx.frame() calls at build time. */
export function newFrame(ctx: BuildContext): TrackFrame {
  return ctx.frame(0, 0, 0, 0);
}

/** distance² between camera and point, no allocation. */
export function dist2(camera: THREE.Camera, x: number, y: number, z: number): number {
  const p = camera.position;
  const dx = p.x - x;
  const dy = p.y - y;
  const dz = p.z - z;
  return dx * dx + dy * dy + dz * dz;
}

// ───────────────────────────── instance-colour driven materials ─────────────────────────────

/**
 * Adds a per-instance float attribute `aPhase` (radians) to a geometry. Drawn instances are packed at the front of the
 * instance buffers every frame, so a stable per-object phase must travel with the instance (NOT instanceIndex).
 */
export function addPhaseAttribute(geo: THREE.BufferGeometry, capacity: number): { array: Float32Array; attr: THREE.InstancedBufferAttribute } {
  const array = new Float32Array(Math.max(1, capacity));
  const attr = new THREE.InstancedBufferAttribute(array, 1);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPhase', attr);
  return { array, attr };
}

/** The fx library's shared time uniform as a TSL node. */
export function timeNode(time: { value: number }): THREE.Node<'float'> {
  return time as unknown as THREE.Node<'float'>;
}

/**
 * Opaque HDR emissive: colour = gain x per-instance colour (NodeMaterial multiplies instanceColor into the
 * diffuse colour itself) with a gentle per-instance shimmer. Fog applies.
 */
export function instanceEmissiveMaterial(time: { value: number }, gain: number, shimmer = 0.12): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'gameplay:emissive';
  const ph = attribute('aPhase', 'float');
  const pulse = sin(timeNode(time).mul(4.2).add(ph)).mul(shimmer).add(1 - shimmer);
  m.colorNode = vec3(gain).mul(pulse);
  return m;
}

/**
 * Holographic tube ring (geometry axis +Z): bright core, soft edges, dashes circling the ring.
 * Colour comes from the instance colour (HDR allowed). `additive` for glassy halos, opaque for plasma rings.
 */
export function holoTubeMaterial(
  time: { value: number }, opts: { gain: number; additive: boolean; dashes?: number; speed?: number },
): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'gameplay:holoTube';
  m.side = THREE.DoubleSide;
  m.depthWrite = !opts.additive;
  if (opts.additive) {
    m.transparent = true;
    m.blending = THREE.AdditiveBlending;
    m.fog = false;
  }
  const t = timeNode(time);
  const ang = atan(positionGeometry.y, positionGeometry.x);
  const ph = attribute('aPhase', 'float');
  const dashes = opts.dashes ?? 10;
  const run = sin(ang.mul(dashes).add(t.mul(opts.speed ?? 2.4)).add(ph)).mul(0.5).add(0.5);
  const viewDir = normalize(positionView.negate());
  const facing = abs(dot(normalView, viewDir));
  const core = pow(facing, 1.6);
  const bright = mix(float(0.55), float(1.0), pow(run, 2)).mul(core.mul(0.7).add(0.3));
  m.colorNode = vec3(opts.gain).mul(bright);
  if (opts.additive) m.opacityNode = clamp(core.mul(0.8).add(0.15).mul(mix(float(0.6), float(1), run)), 0, 1);
  return m;
}

export const TAU = Math.PI * 2;
