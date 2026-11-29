/**
 * Start Bay: the cheering crowd. Several hundred tiny procedural spectators drawn as ONE InstancedMesh (one draw call):
 * a 4-sided body, a head and two raised arms (~30 triangles). All animation is in the vertex shader (shared fx time
 * uniform): per-figure hop, arm waving and sway with a per-instance phase and rate, so there is no per-frame CPU work
 * and no allocation. Shirt and skin colours come from per-instance attributes. Scaled by `ctx.q.density`.
 */
import * as THREE from 'three/webgpu';
import {
  attribute, clamp, float, mix, positionGeometry, positionLocal, sin, vec3,
} from 'three/tsl';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, PartBounds } from '../kit/types';
import { Keep, TAU, quad } from './startBayCommon';

export interface CrowdSpot { x: number; y: number; z: number; yaw: number; scale: number }

/** Part ids stored per vertex: 0 trousers, 1 shirt, 2 skin (head / hands), 3 arm (skin, waves). */
function figureGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const ranges: Array<[number, number]> = [];
  let mark = 0;
  const part = (id: number, fn: () => void): void => {
    fn();
    ranges.push([id, g.vertexCount - mark]);
    mark = g.vertexCount;
  };
  const m = new THREE.Matrix4();
  // legs (tapered 4-gon prism), torso, head, then two raised arms (V shape)
  part(0, () => g.cyl(xf(0, 0, 0, 1, 1, 1, Math.PI / 4, 0, 0, m), 0.2, 0.17, 0.82, 4, 'none'));
  part(1, () => g.cyl(xf(0, 0.82, 0, 1, 1, 1, Math.PI / 4, 0, 0, m), 0.24, 0.2, 0.62, 4, 'top'));
  part(2, () => g.cyl(xf(0, 1.46, 0, 1, 1, 1, Math.PI / 4, 0, 0, m), 0.14, 0.12, 0.26, 3, 'none'));
  // arms: two flat quads (front-facing, -Z) raised in a V
  for (const sx of [-1, 1]) {
    part(3, () => {
      const bx = sx * 0.2;
      const tx = sx * 0.5;
      quad(g, null, bx + 0.06, 1.3, -0.02, bx - 0.06, 1.3, -0.02, tx - 0.05, 1.9, -0.02, tx + 0.05, 1.9, -0.02);
    });
  }
  const geo = g.build(false);
  const n = geo.getAttribute('position').count;
  const aPart = new Float32Array(n);
  let o = 0;
  for (const [id, count] of ranges) { for (let i = 0; i < count; i++) aPart[o++] = id; }
  geo.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
  return geo;
}

const SHIRTS = ['#f2f2ee', '#17c4e0', '#e6b422', '#e8553d', '#1f4f9c', '#f6c9a8', '#7bb661', '#c93a6b', '#ffffff', '#2d9cdb'];

class Crowd implements DynamicPart {
  private readonly keep = new Keep();
  /** Explicit bounds: the crowd is a set piece, never dropped by the draw governor, drawn out to 420 m. */
  readonly bounds?: PartBounds;
  constructor(ctx: BuildContext, spots: readonly CrowdSpot[]) {
    const n = spots.length;
    const rnd = ctx.rng('startBay:crowd-look');
    const geo = this.keep.geo(figureGeometry());
    const aShirt = new Float32Array(n * 3);
    const aMisc = new Float32Array(n * 3); // phase, hop flag, rate
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      c.set(SHIRTS[Math.floor(rnd() * SHIRTS.length)]!).convertSRGBToLinear();
      aShirt[i * 3] = c.r; aShirt[i * 3 + 1] = c.g; aShirt[i * 3 + 2] = c.b;
      aMisc[i * 3] = rnd() * TAU;
      aMisc[i * 3 + 1] = rnd() < 0.55 ? 1 : 0;
      aMisc[i * 3 + 2] = 3.2 + rnd() * 3.2;
    }
    geo.setAttribute('aShirt', new THREE.InstancedBufferAttribute(aShirt, 3));
    geo.setAttribute('aMisc', new THREE.InstancedBufferAttribute(aMisc, 3));

    const mat = this.keep.mat(new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 }));
    mat.name = 'startBay:crowd';
    const t = ctx.fx.time as unknown as THREE.Node<'float'>;
    const part = attribute('aPart', 'float');
    const shirt = attribute('aShirt', 'vec3');
    const misc = attribute('aMisc', 'vec3');
    const skinMix = clamp(misc.x.mul(0.37).fract(), 0, 1);
    const skin = mix(vec3(0.95, 0.72, 0.56), vec3(0.42, 0.26, 0.18), skinMix);
    const trousers = mix(vec3(0.09, 0.11, 0.17), vec3(0.3, 0.22, 0.14), misc.x.mul(0.61).fract());
    const isShirt = part.greaterThan(0.5).and(part.lessThan(1.5)).select(float(1), float(0));
    const isSkin = part.greaterThan(1.5).select(float(1), float(0));
    mat.colorNode = mix(mix(trousers, shirt, isShirt), skin, isSkin);
    // vertical motion only: instance yaw/scale are already applied to positionLocal when positionNode runs
    const ang = t.mul(misc.z).add(misc.x);
    const hop = sin(ang).max(0).mul(misc.y).mul(0.16);
    const armW = part.greaterThan(2.5).select(float(1), float(0));
    const tip = positionGeometry.y.sub(1.0).max(0); // arm tips are the highest vertices of the figure
    const wave = sin(t.mul(misc.z.mul(1.9)).add(misc.x.mul(1.7))).mul(armW).mul(tip).mul(0.35);
    mat.positionNode = positionLocal.add(vec3(0, hop.add(wave), 0));

    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.name = 'startBay:crowd';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const s = spots[i]!;
      mesh.setMatrixAt(i, xf(s.x, s.y, s.z, s.scale, s.scale, s.scale, s.yaw, 0, 0, m));
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    if (mesh.boundingSphere) mesh.boundingSphere.radius += 2;
    this.keep.obj(mesh, ctx.root);
    let cx = 0;
    let cz = 0;
    for (const s of spots) { cx += s.x; cz += s.z; }
    cx /= Math.max(1, n);
    cz /= Math.max(1, n);
    let rad = 0;
    for (const s of spots) rad = Math.max(rad, Math.hypot(s.x - cx, s.z - cz));
    // medium / low drop crowds entirely (budgetConfig cosmetic families): explicit bounds would bypass that, so only high / ultra get them
    if (ctx.q.quality === 'ultra' || ctx.q.quality === 'high') this.bounds = { x: cx, y: 3, z: cz, radius: rad + 6, cullDist: 420, objects: [mesh] };
  }

  update(): void { /* animated entirely in the vertex shader */ }
  dispose(): void { this.keep.dispose(); }
}

/** Build the crowd from the spots gathered by the marina (thinned by quality density). */
export function buildCrowd(ctx: BuildContext, spots: CrowdSpot[]): DynamicPart | null {
  if (spots.length === 0) return null;
  const rnd = ctx.rng('startBay:crowd-thin');
  const keepP = Math.min(0.86, ctx.q.density);
  const use = spots.filter(() => rnd() < keepP);
  return new Crowd(ctx, use);
}
