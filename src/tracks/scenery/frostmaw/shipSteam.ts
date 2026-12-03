/**
 * The icebreaker's funnel steam: soft billows that rise from the exhaust pipes, swell and lean away downwind, in a single mesh
 * moved in the vertex shader. A billow takes CYCLE seconds to climb the plume, so it is slow weather, never a flicker.
 */
import * as THREE from 'three/webgpu';
import { T, type Node } from '../../../rendering/vfx/tsl';
import type { BuildContext } from '../kit/types';
import { Owned, worldMesh } from './kit';

const PUFFS = 15;
const CYCLE = 21;
const RISE = 28;
const DRIFT = 21;

export function funnelSteam(ctx: BuildContext, owned: Owned, from: { x: number; y: number; z: number }, downwind: { x: number; z: number }): void {
  const len = Math.hypot(downwind.x, downwind.z) || 1;
  const dx = downwind.x / len; const dz = downwind.z / len;
  const rnd = ctx.rng('funnelSteam');
  const ball = ctx.q.detail >= 0.8 ? new THREE.SphereGeometry(1, 14, 9) : new THREE.SphereGeometry(1, 10, 7);
  const unit = ball.getAttribute('position');
  const tri = ball.getIndex()!;
  const n = unit.count;
  const pos = new Float32Array(PUFFS * n * 3);
  const puffs = new Float32Array(PUFFS * n * 4);
  const idx = new Uint16Array(PUFFS * tri.count);
  for (let i = 0; i < PUFFS; i++) {
    const phase = i / PUFFS;
    const a = rnd() * 2 - 1; const b = rnd() * 2 - 1; const size = 0.78 + rnd() * 0.44;
    for (let v = 0; v < n; v++) {
      pos.set([unit.getX(v), unit.getY(v), unit.getZ(v)], (i * n + v) * 3);
      puffs.set([phase, a, b, size], (i * n + v) * 4);
    }
    for (let k = 0; k < tri.count; k++) idx[i * tri.count + k] = i * n + tri.getX(k);
  }
  ball.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(pos.slice(), 3)); // unit balls: a vertex is its own normal
  g.setAttribute('aPuff', new THREE.BufferAttribute(puffs, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  // the shader places the billows: the bounds are the plume's, not the balls'
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(from.x + dx * DRIFT * 0.45, from.y + RISE * 0.52, from.z + dz * DRIFT * 0.45), 27);

  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:funnelSteam';
  m.transparent = true;
  m.depthWrite = false;
  const t: Node = ctx.fx.time as unknown as Node;
  const puff: Node = T.attribute('aPuff', 'vec4');
  const age: Node = T.fract(puff.x.add(t.div(CYCLE)));
  const lean: Node = T.pow(age, 1.55).mul(DRIFT);
  const climb: Node = T.pow(age, 0.96).mul(RISE);
  const stray: Node = age.mul(2.6);
  const centre: Node = T.vec3(
    T.float(from.x).add(lean.mul(dx)).add(puff.y.mul(stray)), T.float(from.y - 0.9).add(climb), T.float(from.z).add(lean.mul(dz)).add(puff.z.mul(stray)),
  );
  const unitAt: Node = T.positionGeometry;
  const lumps: Node = T.mx_noise_float(unitAt.mul(1.7).add(T.vec3(puff.y.mul(9), t.mul(0.11), puff.z.mul(7))));
  const radius: Node = T.pow(age, 0.72).mul(3.9).add(1.0).mul(puff.w).mul(lumps.mul(0.42).add(1));
  m.positionNode = centre.add(unitAt.mul(radius));
  const p: Node = T.positionWorld;
  const view: Node = T.normalize(T.cameraPosition.sub(p));
  const soft: Node = T.pow(T.saturate(T.abs(T.dot(T.normalWorld, view))), 2.3);
  const grain: Node = T.mx_noise_float(T.vec3(p.x.mul(0.5), p.y.mul(0.5).sub(t.mul(0.35)), p.z.mul(0.5))).mul(0.55).add(0.75);
  const life: Node = T.smoothstep(0, 0.025, age).mul(T.float(1).sub(T.smoothstep(0.3, 1, age)));
  // warm from the funnel lamps low down, the colour of the twilight higher up; the tops catch the sky
  const body: Node = T.mix(T.vec3(0.46, 0.43, 0.44), T.vec3(0.2, 0.31, 0.47), T.smoothstep(0.02, 0.55, age));
  m.colorNode = body.add(T.saturate(T.normalWorld.y).mul(0.12));
  m.opacityNode = T.clamp(soft.mul(life).mul(grain).mul(0.6), 0, 0.55);
  owned.own(m);
  worldMesh(ctx, owned, new THREE.Mesh(g, m), 'frostmaw:steam', { cull: 600 });
}
