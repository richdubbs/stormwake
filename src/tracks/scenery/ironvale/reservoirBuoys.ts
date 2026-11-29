/**
 * Ironvale reservoir: yellow/black HAZARD-BUOY chains. 100+ buoys ride the soft wall line on both sides of the
 * reservoir and short transverse chains mark the hazard zones (intake pylons, the barge ramps and the debris boom).
 *
 *  - Buoys: ONE InstancedMesh (vertex-coloured body with a black band, white reflective ring, mast, radar reflector
 *    and chain eyes). update() bobs and rolls every instance on the swell (CPU, scratch objects only).
 *  - Lamps: a second small InstancedMesh with a TSL emissive material that blinks per instance from the shared fx time.
 *  - Chains: thin catenary tubes merged into the kit (rust steel), sagging below the surface between neighbours.
 */
import * as THREE from 'three/webgpu';
import { float, instanceIndex, max, mix, pow, sin, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import type { Owner } from '../dynamic/gameplayKit';
import { Rig, TAU, tube } from './reservoirKit';

export interface BuoyLine {
  /** (x, y, z) of each buoy at the water surface, ordered along the chain. */
  pts: Array<[number, number, number]>;
}

function colored(g: GeoBuilder, r: number, gr: number, b: number): THREE.BufferGeometry {
  const geo = g.build(false);
  const n = geo.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gr; c[i * 3 + 2] = b; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

function buoyGeometry(seg: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const yellow = new GeoBuilder();
  const black = new GeoBuilder();
  const white = new GeoBuilder();
  const steel = new GeoBuilder();
  const I = xf(0, 0, 0);
  // tapered lower hull (yellow), black band, shouldered yellow top; thin white reflective ring; mast with a radar reflector
  yellow.lathe(I, [0.001, -0.72, 0.55, -0.45, 0.64, -0.02], seg);
  black.lathe(I, [0.645, 0.0, 0.645, 0.27], seg);
  yellow.lathe(I, [0.64, 0.29, 0.42, 0.6, 0.2, 0.86, 0.001, 0.92], seg);
  white.cyl(xf(0, 0.5, 0), 0.5, 0.46, 0.1, seg, 'none');
  steel.cyl(xf(0, 0.9, 0), 0.06, 0.05, 1.2, 4, 'none');
  steel.box(xf(0, 1.55, 0, 0.55, 0.55, 0.03, 0.78));
  parts.push(colored(yellow, 0.93, 0.7, 0.07), colored(black, 0.06, 0.06, 0.06), colored(white, 0.95, 0.95, 0.9), colored(steel, 0.3, 0.28, 0.26));
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

function lampGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.sphereAt(0, 0, 0, 0.17, 0.2, 0.17, 4, 2);
  return g.build(false);
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1.35, 1.35, 1.35);
const _lamp = new THREE.Vector3(0, 2.12 * 1.35, 0);

export function buildBuoys(ctx: BuildContext, rig: Rig, lines: readonly BuoyLine[], owner: Owner): { count: number; part: DynamicPart } {
  const total = lines.reduce((a, l) => a + l.pts.length, 0);
  const geo = owner.geo(buoyGeometry(ctx.quality === 'low' ? 4 : ctx.quality === 'medium' ? 5 : 6));
  const mat = owner.mat(new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05 }));
  mat.name = 'reservoir:buoy';
  const mesh = owner.obj(new THREE.InstancedMesh(geo, mat, Math.max(1, total)), ctx.root);
  mesh.name = 'reservoir:buoys';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = total;

  const lgeo = owner.geo(lampGeometry());
  const lmat = owner.mat(new THREE.MeshBasicNodeMaterial());
  lmat.name = 'reservoir:buoyLamp';
  {
    const t = ctx.fx.time as unknown as THREE.Node<'float'>;
    const id = float(instanceIndex);
    const blink = pow(max(float(0), sin(t.add(id.mul(0.371)).mul(3.1))), 5);
    lmat.colorNode = mix(vec3(0.5, 0.32, 0.08), vec3(2.6, 1.7, 0.45), blink);
  }
  const lamps = owner.obj(new THREE.InstancedMesh(lgeo, lmat, Math.max(1, total)), ctx.root);
  lamps.name = 'reservoir:buoyLamps';
  lamps.frustumCulled = false;
  lamps.castShadow = false;
  lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lamps.count = total;

  // per-buoy tables
  const bx = new Float32Array(total);
  const by = new Float32Array(total);
  const bz = new Float32Array(total);
  const byaw = new Float32Array(total);
  const bph = new Float32Array(total);
  const brnd = ctx.rng('reservoir:buoys');
  let n = 0;
  for (const line of lines) {
    const pts = line.pts;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const a = pts[Math.max(0, i - 1)]!;
      const b = pts[Math.min(pts.length - 1, i + 1)]!;
      bx[n] = p[0]; by[n] = p[1]; bz[n] = p[2];
      byaw[n] = Math.atan2(-(b[0] - a[0]), -(b[2] - a[2]));
      bph[n] = brnd() * TAU;
      n++;
    }
    // catenary chain between neighbours: 5 three-sided tube segments sagging below the surface
    const steel = rig;
    for (let i = 0; i + 1 < pts.length; i++) {
      const A = pts[i]!;
      const B = pts[i + 1]!;
      const dx = B[0] - A[0];
      const dz = B[2] - A[2];
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len;
      const uz = dz / len;
      const ax = A[0] + ux * 0.95;
      const az = A[2] + uz * 0.95;
      const ex = B[0] - ux * 0.95;
      const ez = B[2] - uz * 0.95;
      const sag = Math.min(0.9, 0.3 + len * 0.025);
      const segs = ctx.quality === 'low' ? 3 : 4;
      steel.at((A[0] + B[0]) / 2, (A[2] + B[2]) / 2);
      const g = steel.g('rustSteel', false);
      let px = ax;
      let py = A[1] + 0.05;
      let pz = az;
      for (let k = 1; k <= segs; k++) {
        const t = k / segs;
        const x = ax + (ex - ax) * t;
        const z = az + (ez - az) * t;
        const y = A[1] + (B[1] - A[1]) * t + 0.05 - sag * 4 * t * (1 - t);
        tube(g, IDENTITY, px, py, pz, x, y, z, 0.05, 0.05, 3, 'none');
        px = x; py = y; pz = z;
      }
    }
  }

  const pose = (time: number): void => {
    for (let i = 0; i < total; i++) {
      const ph = bph[i]!;
      const bob = 0.2 * Math.sin(1.7 * time + ph) + 0.09 * Math.sin(2.9 * time + 1.7 * ph);
      _e.set(0.1 * Math.sin(1.31 * time + ph * 1.3), byaw[i]!, 0.12 * Math.sin(1.13 * time + ph * 0.7), 'YXZ');
      _q.setFromEuler(_e);
      const x = bx[i]!;
      const y = by[i]! + bob + 0.05;
      const z = bz[i]!;
      _m.compose(_p.set(x, y, z), _q, _s);
      mesh.setMatrixAt(i, _m);
      _lampOff.copy(_lamp).applyQuaternion(_q);
      _m.compose(_p.set(x + _lampOff.x, y + _lampOff.y, z + _lampOff.z), _q, _s);
      lamps.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    lamps.instanceMatrix.needsUpdate = true;
  };
  pose(0);
  const part: DynamicPart = {
    update(_dt, time) { pose(time); },
    dispose() { /* the owner disposes geometries, materials and meshes */ },
  };
  return { count: total, part };
}

const _lampOff = new THREE.Vector3();
const IDENTITY = new THREE.Matrix4();
