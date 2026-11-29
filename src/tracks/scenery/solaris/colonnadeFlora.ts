/**
 * Living things of the Sunken Colonnade: olive trees and cypresses (static, kit-merged), swaying kelp and seagrass
 * (InstancedMesh blades displaced in the vertex shader by the shared fx time) and schools of small fish (InstancedMesh,
 * the whole swim path is computed in the vertex shader from per-instance attributes: zero CPU work per frame).
 * Anything inside a channel stays >= 1.6 m under the water surface.
 */
import * as THREE from 'three/webgpu';
import { attribute, cos, mix, positionGeometry, positionLocal, sin, vec3 } from 'three/tsl';
import type { LF, Out, Shared } from './colonnadeKit';
import { SUBMERGE, TAU, blob, groundAt, noise2, rod, rr, segs } from './colonnadeKit';

// ───────────────────────────── trees ─────────────────────────────

/** Gnarled olive tree: twisted trunk, two limbs and silvery-green foliage clumps. Local origin at the foot. */
export function olive(o: Out, F: LF, scale: number, rnd: () => number, detail: number, seed: number): void {
  const bark = o.surf('timber');
  const fol = o.surf('foliage');
  const s = scale;
  const lean = (rnd() - 0.5) * 0.5;
  const th = rr(rnd, 0.0, TAU);
  const seg = segs(7, detail, 5);
  const tx = Math.cos(th) * Math.sin(lean) * 2.2 * s;
  const tz = Math.sin(th) * Math.sin(lean) * 2.2 * s;
  rod(bark, F.base, 0, -0.3, 0, tx * 0.5, 1.6 * s, tz * 0.5, 0.42 * s, 0.3 * s, seg);
  rod(bark, F.base, tx * 0.5, 1.5 * s, tz * 0.5, tx, 2.5 * s, tz, 0.3 * s, 0.2 * s, seg);
  const limbs = 2 + (rnd() < 0.5 ? 1 : 0);
  for (let i = 0; i < limbs; i++) {
    const a = th + (i / limbs) * TAU + rnd();
    const ex = tx + Math.cos(a) * 1.5 * s;
    const ez = tz + Math.sin(a) * 1.5 * s;
    rod(bark, F.base, tx * 0.8, 2.0 * s, tz * 0.8, ex, 3.0 * s + rnd() * 0.5 * s, ez, 0.18 * s, 0.1 * s, 5);
    blob(fol, F.m(ex, 3.2 * s + rnd() * 0.5 * s, ez, rr(rnd, 1.1, 1.7) * s, rr(rnd, 0.7, 1.0) * s, rr(rnd, 1.1, 1.7) * s), seed + i, 6, 3, 0.34);
  }
  blob(fol, F.m(tx, 3.5 * s, tz, 1.9 * s, 1.0 * s, 1.9 * s), seed + 9, 7, 4, 0.34);
}

/** Tall dark cypress: a lathe spindle with a slight lean and a short trunk. */
export function cypress(o: Out, F: LF, h: number, rnd: () => number, detail: number): void {
  const fol = o.surf('foliage');
  const w = h * rr(rnd, 0.075, 0.1);
  const prof = [0.01, 0.0, 0.5 * w, 0.02 * h, 0.9 * w, 0.14 * h, w, 0.32 * h, 0.82 * w, 0.58 * h, 0.5 * w, 0.8 * h, 0.2 * w, 0.94 * h, 0.01, h];
  fol.lathe(F.m(0, 0.5, 0, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.06, (rnd() - 0.5) * 0.06), prof, segs(7, detail, 5));
}

/** A small pine-like shrub / agave cluster for the sandy fringes. */
export function shrub(o: Out, F: LF, scale: number, rnd: () => number, seed: number): void {
  const fol = o.surf('foliage');
  for (let i = 0; i < 3; i++) {
    blob(fol, F.m((rnd() - 0.5) * scale, scale * 0.35, (rnd() - 0.5) * scale, scale * rr(rnd, 0.5, 0.9), scale * rr(rnd, 0.35, 0.6), scale * rr(rnd, 0.5, 0.9)), seed + i, 5, 3, 0.4);
  }
}

// ───────────────────────────── kelp, seagrass and fish ─────────────────────────────

/** Tapered blade strip standing on y = 0 with `rows` segments; width at the base `w`, height 1. */
function bladeGeometry(rows: number, w: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const hw = w * 0.5 * (1 - t * 0.85);
    pos.push(-hw, t, 0, hw, t, 0);
    nor.push(0, 0, 1, 0, 0, 1);
  }
  for (let i = 0; i < rows; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

export interface SeaPlant { x: number; y: number; z: number; h: number; w: number; yaw: number; kind: 0 | 1 }

/**
 * Kelp (tall, darker) and seagrass (short, lighter) blades as one InstancedMesh per kind. The vertex shader bends each
 * blade with a travelling wave weighted by (height)^1.6; the colour fades from deep green at the root to yellow-green
 * at the tip. Sway is driven by the fx library's shared time uniform.
 */
export function buildSeaPlants(sh: Shared, plants: readonly SeaPlant[]): void {
  const { ctx } = sh;
  if (plants.length === 0) return;
  const geo = bladeGeometry(3, 1);
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, side: THREE.DoubleSide });
  mat.name = 'colonnade:kelp';
  const h = positionGeometry.y;
  const ph = positionLocal.x.mul(0.9).add(positionLocal.z.mul(1.3));
  const timeNode = ctx.fx.time as unknown as THREE.Node<'float'>;
  const w1 = sin(timeNode.mul(1.3).add(ph));
  const w2 = cos(timeNode.mul(0.9).add(ph.mul(0.7)));
  const bend = h.pow(1.6);
  mat.positionNode = positionLocal.add(vec3(w1.mul(0.28).mul(bend), 0, w2.mul(0.2).mul(bend)));
  mat.colorNode = mix(vec3(0.05, 0.22, 0.12), vec3(0.4, 0.62, 0.2), h);
  const kinds: Array<SeaPlant[]> = [[], []];
  for (const p of plants) kinds[p.kind]!.push(p);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const meshes: THREE.InstancedMesh[] = [];
  for (const list of kinds) {
    if (list.length === 0) continue;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    mesh.name = 'colonnade:kelp';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    list.forEach((p, i) => {
      e.set(0, p.yaw, 0, 'YXZ');
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.w, p.h, 1));
      mesh.setMatrixAt(i, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    ctx.root.add(mesh);
    meshes.push(mesh);
  }
  sh.disposers.push(() => {
    for (const m of meshes) { m.removeFromParent(); m.dispose(); }
    geo.dispose();
    mat.dispose();
  });
}

export interface School { x: number; y: number; z: number; radius: number; count: number; size: number }

/**
 * Fish schools: each fish swims a circle of its own radius around the school centre; its heading follows the tangent
 * and its tail wiggles. Everything is evaluated in the vertex shader from three per-instance vec4 attributes.
 */
export function buildFish(sh: Shared, schools: readonly School[], rnd: () => number): { mesh: THREE.InstancedMesh; centre: THREE.Vector3 } | null {
  const { ctx } = sh;
  const total = schools.reduce((a, s) => a + s.count, 0);
  if (total === 0) return null;
  // fish body: a flattened diamond with a tail fin, 12 triangles, length 1 along +X
  const pos = [
    0.5, 0, 0, 0.15, 0.09, 0, 0.15, -0.09, 0, 0.15, 0, 0.07, 0.15, 0, -0.07, -0.25, 0, 0,
    -0.25, 0, 0, -0.5, 0.13, 0, -0.5, -0.13, 0,
  ];
  const idx = [0, 1, 3, 0, 3, 2, 0, 2, 4, 0, 4, 1, 1, 5, 3, 3, 5, 2, 2, 5, 4, 4, 5, 1, 5, 7, 6, 5, 6, 7];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const aA = new Float32Array(total * 4); // centre xyz + radius
  const aB = new Float32Array(total * 4); // phase, speed, size, bob
  let k = 0;
  for (const s of schools) {
    for (let i = 0; i < s.count; i++) {
      aA[k * 4] = s.x; aA[k * 4 + 1] = s.y + (rnd() - 0.5) * 1.4; aA[k * 4 + 2] = s.z; aA[k * 4 + 3] = s.radius * rr(rnd, 0.35, 1);
      aB[k * 4] = rnd() * TAU; aB[k * 4 + 1] = rr(rnd, 0.35, 0.6) * (rnd() < 0.5 ? 1 : -1); aB[k * 4 + 2] = s.size * rr(rnd, 0.8, 1.25); aB[k * 4 + 3] = rnd() * TAU;
      k++;
    }
  }
  geo.setAttribute('aA', new THREE.InstancedBufferAttribute(aA, 4));
  geo.setAttribute('aB', new THREE.InstancedBufferAttribute(aB, 4));
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0.2, side: THREE.DoubleSide });
  mat.name = 'colonnade:fish';
  const A = attribute('aA', 'vec4');
  const B = attribute('aB', 'vec4');
  const timeNode = ctx.fx.time as unknown as THREE.Node<'float'>;
  const ang = B.x.add(timeNode.mul(B.y));
  const dx = sin(ang).mul(B.y.sign().negate());
  const dz = cos(ang).mul(B.y.sign());
  const lx = positionGeometry.x.mul(B.z);
  const wig = sin(timeNode.mul(9).add(B.w).add(positionGeometry.x.mul(7))).mul(0.12).mul(positionGeometry.x.negate().add(0.5)).mul(B.z);
  const lz = positionGeometry.z.mul(B.z).add(wig);
  const wx = lx.mul(dx).sub(lz.mul(dz));
  const wz = lx.mul(dz).add(lz.mul(dx));
  const bob = sin(timeNode.mul(0.7).add(B.w)).mul(0.25);
  mat.positionNode = vec3(A.x.add(cos(ang).mul(A.w)).add(wx), A.y.add(bob).add(positionGeometry.y.mul(B.z)), A.z.add(sin(ang).mul(A.w)).add(wz));
  mat.colorNode = mix(vec3(0.9, 0.62, 0.2), vec3(0.78, 0.92, 0.95), positionGeometry.y.abs().mul(4).clamp(0, 1));
  const mesh = new THREE.InstancedMesh(geo, mat, total);
  mesh.name = 'colonnade:fish';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  const id = new THREE.Matrix4();
  for (let i = 0; i < total; i++) mesh.setMatrixAt(i, id);
  ctx.root.add(mesh);
  const centre = new THREE.Vector3();
  for (const s of schools) centre.add(new THREE.Vector3(s.x, s.y, s.z));
  centre.multiplyScalar(1 / schools.length);
  sh.disposers.push(() => { mesh.removeFromParent(); mesh.dispose(); geo.dispose(); mat.dispose(); });
  return { mesh, centre };
}

// ───────────────────────────── placement ─────────────────────────────

/** Kelp and seagrass on the channel floors plus fish schools, all kept >= 1.6 m under the water. */
export function buildSeaLife(sh: Shared): void {
  const { ctx, field } = sh;
  const rnd = ctx.rng('colonnade:sealife');
  const hitL = { clearance: 0, branch: 0, s: 0, u: 0, halfWidth: 0, water: 0 };
  const plants: SeaPlant[] = [];
  const nTry = Math.round(1800 * sh.density);
  let kelp = 0;
  for (let i = 0; i < nTry; i++) {
    const branch = rnd() < 0.82 ? 0 : 1;
    const s = branch === 0 ? rr(rnd, 462, 800) : rr(rnd, 20, 460);
    const hw = branch === 0 ? 31 : 10;
    const f = ctx.frame(branch, s, rr(rnd, -hw, hw), 0);
    field.hit(f.x, f.z, hitL);
    if (hitL.clearance > -1) continue;
    const dens = noise2(f.x, f.z, 9, 0.07, 3);
    if (dens < 0.5) continue;
    const gy = groundAt(ctx, f.x, f.z, hitL.water - 4);
    const free = hitL.water - gy - SUBMERGE - 0.15;
    if (free < 0.5) continue;
    const isKelp = rnd() < 0.34 && free > 1.2;
    if (isKelp) kelp++;
    const h = isKelp ? Math.min(rr(rnd, 1.4, 2.4), free) : Math.min(rr(rnd, 0.4, 0.95), free);
    plants.push({ x: f.x, y: gy - 0.05, z: f.z, h, w: isKelp ? rr(rnd, 0.35, 0.6) : rr(rnd, 0.18, 0.3), yaw: rnd() * TAU, kind: isKelp ? 0 : 1 });
    // a small tuft: blades come in clumps
    for (let k = 0; k < 2; k++) {
      plants.push({ x: f.x + rr(rnd, -0.5, 0.5), y: gy - 0.05, z: f.z + rr(rnd, -0.5, 0.5), h: h * rr(rnd, 0.7, 1), w: isKelp ? rr(rnd, 0.3, 0.5) : rr(rnd, 0.15, 0.25), yaw: rnd() * TAU, kind: isKelp ? 0 : 1 });
    }
    if (plants.length > 400 * sh.density) break;
  }
  buildSeaPlants(sh, plants);
  // schools: positions along both channels, 2.9 m under the surface
  const schools: School[] = [];
  const nS = Math.max(4, Math.round(9 * sh.density));
  for (let i = 0; i < nS; i++) {
    const branch = i % 3 === 2 ? 1 : 0;
    const s = branch === 0 ? rr(rnd, 480, 790) : rr(rnd, 60, 430);
    const f = ctx.frame(branch, s, branch === 0 ? rr(rnd, -16, 16) : rr(rnd, -4, 4), 0);
    field.hit(f.x, f.z, hitL);
    if (hitL.clearance > -4) continue;
    const gy = groundAt(ctx, f.x, f.z, hitL.water - 4);
    const y = Math.max(gy + 0.9, hitL.water - 3.1);
    if (hitL.water - y < 2.75) continue;
    schools.push({ x: f.x, y, z: f.z, radius: branch === 0 ? rr(rnd, 3.5, 6) : 2.6, count: Math.round(rr(rnd, 12, 18) * Math.max(0.6, sh.density)), size: rr(rnd, 0.55, 0.85) });
  }
  const fish = buildFish(sh, schools, rnd);
  if (fish) {
    const c = fish.centre;
    const m = fish.mesh;
    sh.updaters.push((_dt, _t, camera) => { m.visible = camera.position.distanceToSquared(c) < 360 * 360; });
  }
}
