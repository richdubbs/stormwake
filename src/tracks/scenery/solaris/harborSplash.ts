/**
 * Splashdown visuals of the Barge Drop: a 20 m plume of ballistic spray puffs (shader-animated spheres launched from the
 * touchdown and from the wave origin), the rapidly expanding foam ring + spray wall that rides the tsunami crest
 * (24 m/s; the water package owns the actual waves) and rolling mist. Driven by `update(age)` where age = seconds since the
 * impact (negative / huge = idle). No allocation per frame: a few uniforms and transforms.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cos, dot, float, max, min, mix, mx_noise_float, normalView, normalize, positionLocal, positionView,
  positionWorld, pow, saturate, sin, smoothstep, uniform, uv, vec3,
} from 'three/tsl';
import type { BuildContext } from '../kit/types';
import type { Owned } from '../dynamic/propGeo';

const TAU = Math.PI * 2;
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface SplashCenters {
  /** Wave origin (layout.catastrophes[].x/z): the foam ring and spray wall are centred here. */
  waveX: number; waveZ: number;
  /** Where the barge actually touches down: the main plume rises here. */
  hitX: number; hitZ: number;
  y: number;
}

export interface Splash {
  update(age: number, time: number): void;
  readonly group: THREE.Group;
}

type U = THREE.UniformNode<'float', number>;

/** Spray puffs: per-vertex seed (birth delay, launch speed, radial speed, size), centre and radial direction. */
function puffGeometry(
  groups: Array<{ x: number; z: number; n: number; vMax: number; spread: number; size: number; delay: number }>,
  y: number, rnd: () => number, seg: number, rings: number,
): THREE.BufferGeometry {
  const proto = new THREE.SphereGeometry(1, seg, rings);
  const pp = proto.getAttribute('position');
  const pi = proto.getIndex()!;
  const pos: number[] = [];
  const nor: number[] = [];
  const seed: number[] = [];
  const cen: number[] = [];
  const dir: number[] = [];
  const idx: number[] = [];
  const pn = proto.getAttribute('normal');
  for (const g of groups) {
    for (let k = 0; k < g.n; k++) {
      const a = rnd() * TAU;
      const r = Math.sqrt(rnd()) * g.spread;
      const v = g.vMax * (0.42 + 0.58 * Math.pow(rnd(), 0.6));
      const vr = 1.2 + rnd() * 5.5 * (0.4 + 0.6 * (1 - v / g.vMax));
      const sz = g.size * (0.65 + rnd() * 0.75);
      const delay = g.delay + rnd() * 0.18;
      const base = pos.length / 3;
      for (let i = 0; i < pp.count; i++) {
        pos.push(pp.getX(i), pp.getY(i), pp.getZ(i));
        nor.push(pn.getX(i), pn.getY(i), pn.getZ(i));
        seed.push(delay, v, vr, sz);
        cen.push(g.x + Math.cos(a) * r, y, g.z + Math.sin(a) * r);
        dir.push(Math.cos(a + (rnd() - 0.5) * 0.7), Math.sin(a + (rnd() - 0.5) * 0.7));
      }
      for (let i = 0; i < pi.count; i++) idx.push(base + pi.getX(i));
    }
  }
  proto.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 4));
  g.setAttribute('aCenter', new THREE.Float32BufferAttribute(cen, 3));
  g.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 2));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(groups[0]!.x, y + 10, groups[0]!.z), 160);
  return g;
}

function puffMaterial(uAge: U): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.name = 'barge-splash-puffs';
  const seed = attribute('aSeed', 'vec4');
  const center = attribute('aCenter', 'vec3');
  const dir = attribute('aDir', 'vec2');
  const tau = max(uAge.sub(seed.x), 0.0);
  const rise = seed.y.mul(tau).sub(tau.mul(tau).mul(8.0));
  const grow = min(tau, 2.4);
  const size = seed.w
    .mul(smoothstep(0.0, 0.14, tau))
    .mul(float(0.7).add(grow.mul(0.5)))
    .mul(float(1.0).sub(smoothstep(2.9, 4.8, tau)));
  const horiz = seed.z.mul(tau).mul(float(1.0).sub(tau.mul(0.06)));
  m.positionNode = center
    .add(vec3(dir.x.mul(horiz), max(rise, -0.4), dir.y.mul(horiz)))
    .add(positionLocal.mul(size));
  const facing = abs(dot(normalView, normalize(positionView.negate())));
  const n = mx_noise_float(positionWorld.mul(0.55).add(vec3(0.0, uAge.mul(-1.2), 0.0)));
  m.colorNode = mix(vec3(0.72, 0.9, 0.97), vec3(1.0, 1.0, 1.0), saturate(n.mul(0.5).add(0.6)));
  m.opacityNode = pow(facing, 0.55).mul(0.9).mul(smoothstep(0.0, 0.2, tau)).mul(float(1.0).sub(smoothstep(3.0, 5.0, tau)));
  return m;
}

function sheetMaterial(uAge: U, uFade: U, streak: number, tint: [number, number, number]): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const v = uv().y;
  const ang = uv().x.mul(TAU);
  const n1 = mx_noise_float(vec3(cos(ang).mul(2.1), v.mul(3.2).sub(uAge.mul(4.2)), sin(ang).mul(2.1)));
  const n2 = mx_noise_float(vec3(cos(ang).mul(5.3), v.mul(7.5).sub(uAge.mul(9.0)), sin(ang).mul(5.3)));
  const dens = saturate(n1.mul(0.55).add(n2.mul(0.45)).add(streak));
  const body = smoothstep(0.0, 0.07, v);
  m.colorNode = mix(vec3(tint[0], tint[1], tint[2]), vec3(1.0, 1.0, 1.0), v.mul(0.8));
  m.opacityNode = dens.mul(body).mul(uFade).mul(0.82);
  return m;
}

function foamMaterial(uAge: U, uFade: U): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const p = positionWorld;
  const n1 = mx_noise_float(vec3(p.x.mul(0.33), p.z.mul(0.33), uAge.mul(1.3)));
  const n2 = mx_noise_float(vec3(p.x.mul(1.1), p.z.mul(1.1), uAge.mul(2.6).add(4.0)));
  const f = n1.mul(0.6).add(n2.mul(0.4)).mul(0.5).add(0.5);
  const v = uv().y; // 0 inner .. 1 outer edge
  const edge = smoothstep(0.0, 0.25, v).mul(float(1.0).sub(smoothstep(0.82, 1.0, v)));
  m.colorNode = vec3(0.95, 0.99, 1.0);
  m.opacityNode = smoothstep(0.32, 0.62, f).mul(edge).mul(uFade).mul(0.95);
  return m;
}

function annulus(r0: number, r1: number, seg: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * TAU;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pos.push(c * r0, 0, s * r0, c * r1, 0, s * r1);
    uvs.push(i / seg, 0, i / seg, 1);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

export function createSplash(ctx: BuildContext, owned: Owned, c: SplashCenters): Splash {
  const group = new THREE.Group();
  group.name = 'barge-splash';
  group.visible = false;
  ctx.root.add(group);
  owned.object(group);
  const det = ctx.q.detail;
  const rnd = ctx.rng('harbor:splash');

  const age = uniform(0) as U;
  const fadeFoam = uniform(1) as U;
  const fadeWall = uniform(1) as U;

  // ballistic spray plume: touchdown column, satellite jets around it, and a lower fountain at the wave origin
  const nCol = Math.max(14, Math.round(34 * ctx.q.density));
  const puffs = new THREE.Mesh(
    owned.geometry(puffGeometry([
      { x: c.hitX, z: c.hitZ, n: nCol, vMax: 25.5, spread: 3.2, size: 3.4, delay: 0.0 },
      { x: c.hitX, z: c.hitZ, n: Math.round(nCol * 0.45), vMax: 15, spread: 9, size: 2.6, delay: 0.1 },
      { x: c.waveX, z: c.waveZ, n: Math.round(nCol * 0.6), vMax: 16, spread: 6, size: 3.0, delay: 0.02 },
    ], c.y - 0.4, rnd, 6, 4)),
    owned.material(puffMaterial(age)),
  );
  puffs.frustumCulled = false;
  puffs.renderOrder = 5;
  puffs.userData['nonSolid'] = true;
  group.add(puffs);

  // foam ring (flat) + spray wall (vertical) riding the wave crest
  const ringGeo = owned.geometry(annulus(0.58, 1.0, Math.max(48, Math.round(96 * det))));
  const ring = new THREE.Mesh(ringGeo, owned.material(foamMaterial(age, fadeFoam)));
  ring.position.set(c.waveX, c.y + 0.35, c.waveZ);
  ring.frustumCulled = false;
  ring.renderOrder = 4;
  ring.userData['nonSolid'] = true;
  group.add(ring);
  const wallGeo = owned.geometry(new THREE.CylinderGeometry(1, 1, 1, Math.max(48, Math.round(96 * det)), 1, true).translate(0, 0.5, 0));
  const wall = new THREE.Mesh(wallGeo, owned.material(sheetMaterial(age, fadeWall, 0.18, [0.8, 0.95, 1.0])));
  wall.position.set(c.waveX, c.y - 1.2, c.waveZ);
  wall.frustumCulled = false;
  wall.renderOrder = 5;
  wall.userData['nonSolid'] = true;
  group.add(wall);

  // rolling mist (shared fx material), scaled in time
  const mists: THREE.Mesh[] = [];
  for (const [x, z, r, h] of [[c.hitX, c.hitZ, 13, 20], [c.waveX, c.waveZ, 20, 14]] as const) {
    const mm = ctx.fx.mist({ radius: r, height: h, density: 0.9 });
    mm.position.set(x, c.y - 0.5, z);
    mm.frustumCulled = false;
    mm.userData['nonSolid'] = true;
    group.add(mm);
    mists.push(mm);
  }

  const update = (t: number, time: number): void => {
    void time;
    if (!(t >= 0) || t > 8) {
      if (group.visible) group.visible = false;
      return;
    }
    if (!group.visible) group.visible = true;
    age.value = t;
    const wr = Math.min(110, 24 * t + 3);
    ring.scale.set(wr, 1, wr);
    wall.scale.set(wr, 6.5 * (1 - smooth(1.0, 6.5, t)) + 0.5, wr);
    fadeFoam.value = (1 - smooth(3.4, 7.2, t)) * smooth(0, 0.1, t);
    fadeWall.value = (1 - smooth(2.2, 5.5, t)) * smooth(0, 0.2, t) * 0.55;
    for (let k = 0; k < mists.length; k++) {
      const s = 0.3 + 0.8 * smooth(0, 1.8, t) + 0.5 * smooth(1.8, 6, t);
      mists[k]!.scale.set(s, 0.4 + 0.8 * smooth(0, 1.2, t), s);
      mists[k]!.visible = t < 7.2;
    }
  };

  return { update, group };
}
