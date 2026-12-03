/**
 * The calving's tidal splash: a billowing body of spray (soft lumpy clouds of it that burst up where the shelf lands, swell, roll
 * outward and sink back), drops flung out of it on ballistic arcs, blocks and splinters of ice thrown up and falling back, a
 * ring wave that stands up out of the water and runs out, and a surge of exactly two mist volumes. Everything is soft-edged and
 * see-through over the racing surface. Onsets are smooth (0.6 s), one event per race, registered as the 'frostmaw:splash'
 * pattern. update(mode, tImp) is the only per-frame work: mode 0 idle, 1 falling, 2 impacted (tImp seconds ago).
 */
import * as THREE from 'three/webgpu';
import type { MistVolume } from '../../../core/types';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { newUniform } from '../ironvale/gorgeFx';
import type { BuildContext } from '../kit/types';
import type { Under } from './gameplay/curtains';
import { Owned, shared, smooth01, worldMesh } from './kit';
import { frostTextures } from './textures';

/** Seconds the splash effects last after the impact. */
export const SPLASH_T = 9;

export interface Splash {
  update(mode: 0 | 1 | 2, tImp: number): void;
  /** The two mist volumes the impact animates (registered in ctx.mist). */
  readonly mist: readonly [MistVolume, MistVolume];
  /** 0..1: how lit the water around the splash is (for the pool light's pulse). */
  readonly glow: { value: number };
}

/** A lumpy ball of radius about 1 with smooth normals: one billow of spray. */
function billowGeometry(rnd: () => number, detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  const n = new Float32Array(p.count * 3);
  const phase = [rnd() * 9, rnd() * 9, rnd() * 9];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    const k = 1 + 0.2 * Math.sin(x * 4.1 + phase[0]!) * Math.sin(y * 3.7 + phase[1]!) + 0.16 * Math.sin(z * 5.3 + x * 2.1 + phase[2]!);
    p.setXYZ(i, (x / l) * k, (y / l) * k, (z / l) * k);
    n.set([x / l, y / l, z / l], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  return g;
}

/** Spray cloud: dense in the middle of each billow, fading to nothing at its rim, torn by churning noise. aFade per billow. */
function billowMaterial(since: { value: number }): THREE.MeshBasicNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:splashPlume';
  m.transparent = true;
  m.depthWrite = false;
  const fade: Node = T.attribute('aFade', 'float');
  const time: Node = since as unknown as Node;
  const p: Node = T.positionWorld;
  const churn: Node = T.texture(t.foam, T.vec2(p.x.add(p.z.mul(0.6)).div(21), p.y.div(17).sub(time.mul(0.23)))).b;
  const soft: Node = T.texture(t.foam, T.vec2(p.z.sub(p.x.mul(0.35)).div(23), p.y.div(19).sub(time.mul(0.11)))).b;
  const view: Node = T.normalize(T.cameraPosition.sub(p));
  // thin far into the billow from its rim, so no edge of a ball ever shows: only the heaped middles of many together are dense
  const middle: Node = T.pow(T.saturate(T.dot(T.normalWorld, view)), 2.5);
  // (broad patches only: the foam's cells, laid over a billow, drew a net of white rings round it)
  const fine: Node = T.texture(t.foam, T.vec2(p.x.sub(p.z.mul(0.8)).div(8.5), p.y.div(7.2).sub(time.mul(0.41)))).b;
  const torn: Node = T.saturate(churn.mul(1.0).add(soft.mul(0.85)).add(fine.mul(0.55)).sub(0.7));
  const up: Node = T.saturate(T.normalWorld.y.mul(0.5).add(0.5));
  m.colorNode = T.mix(T.vec3(0.34, 0.52, 0.7), T.vec3(0.86, 0.94, 1.0), T.saturate(up.mul(0.7).add(torn.mul(0.5)).add(fine.sub(0.5).mul(0.4)).sub(0.1)));
  m.opacityNode = T.saturate(middle.mul(torn.mul(1.55).add(0.07)).mul(fade));
  return m;
}

/** The wave thrown out by the plunge: a rounded rim standing out of the water (y 0..1, scaled by the caller); uv.x around, uv.y across. */
function ringGeometry(segments: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const section = [[0.84, 0, 0], [0.9, 0.34, 0.25], [0.94, 0.86, 0.5], [0.962, 1.0, 0.66], [0.98, 0.7, 0.82], [1.0, 0, 1]] as const;
  for (let j = 0; j <= segments; j++) {
    const a = (j / segments) * Math.PI * 2;
    // a wave thrown out unevenly: it runs ahead here and lags there, heaps up in places and all but dies between them
    const rag = 1 + 0.07 * Math.sin(a * 3 + 0.7) * Math.sin(a * 2 + 4.1) + 0.035 * Math.sin(a * 11) + 0.022 * Math.sin(a * 23 + 1.3);
    const tall = Math.max(0.08, 0.5 + 0.55 * Math.sin(a * 7 + 0.4) * Math.sin(a * 3 + 2.2) + 0.22 * Math.sin(a * 17 + 0.9));
    for (const [r, h, v] of section) {
      pos.push(Math.cos(a) * r * rag, h * tall, Math.sin(a) * r * rag);
      uv.push(j / segments, v);
    }
  }
  const n = section.length;
  for (let j = 0; j < segments; j++) {
    for (let k = 0; k + 1 < n; k++) {
      const a = j * n + k; const b = a + 1; const c = a + n; const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function ringMaterial(since: { value: number }, life: { value: number }): THREE.MeshBasicNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:splashFoam';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -3;
  const uv: Node = T.uv();
  const time: Node = since as unknown as Node;
  const p: Node = T.positionWorld;
  const lace: Node = T.texture(t.foam, T.vec2(p.x.div(7), p.z.div(7).sub(time.mul(0.08)))).r;
  const breaks: Node = T.texture(t.foam, T.vec2(uv.x.mul(6), time.mul(0.03).add(0.3))).b;
  const crest: Node = T.smoothstep(0.3, 0.66, uv.y).mul(T.float(1).sub(T.smoothstep(0.72, 1.0, uv.y)));
  const across: Node = T.smoothstep(0.0, 0.2, uv.y).mul(T.float(1).sub(T.smoothstep(0.86, 1.0, uv.y)));
  // the foam rides the wave in torn patches with clear water between them, never an unbroken hoop
  const patches: Node = T.smoothstep(0.38, 0.62, T.texture(t.foam, T.vec2(uv.x.mul(13), uv.y.mul(0.35).add(time.mul(0.02)))).g.mul(0.7).add(breaks.mul(0.3)));
  const foam: Node = T.saturate(crest.mul(lace.mul(1.5).add(breaks.mul(0.6)).sub(0.45))).mul(patches);
  m.colorNode = T.mix(T.vec3(0.16, 0.42, 0.58), T.vec3(0.88, 0.96, 1.0), foam);
  m.opacityNode = T.saturate(across.mul(foam.mul(0.9).add(patches.mul(0.07))).mul(life as unknown as Node));
  return m;
}

interface Billow { x: number; z: number; vx: number; vz: number; rise: number; r0: number; r1: number; delay: number; life: number; yaw: number; spin: number }

interface Drop { x: number; z: number; vx: number; vy: number; vz: number; len: number; delay: number }

interface Chunk { x: number; z: number; vx: number; vy: number; vz: number; size: number; spin: number; delay: number }

export interface Plume {
  /** `tau` 0..1: how far the fall has gone; `strength` 0..1: how thick the cloud hangs. */
  update(tau: number, strength: number): void;
}

/**
 * Snow and ice dust thrown off the breaks of a falling mass: soft billows (the splash's own) bursting from `spots` in `parent`'s
 * frame, swelling, drifting out and trailing up behind the fall. Nothing while `strength` is zero.
 */
export function buildPlume(ctx: BuildContext, owned: Owned, parent: THREE.Object3D, spots: ReadonlyArray<{ x: number; y: number; z: number }>): Plume {
  const rnd = ctx.rng('glacier:dust');
  const since = newUniform(0);
  const geo = billowGeometry(rnd, 1);
  const fades = new Float32Array(spots.length);
  const attr = new THREE.InstancedBufferAttribute(fades, 1);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aFade', attr);
  const mesh = new THREE.InstancedMesh(owned.own(geo), owned.own(billowMaterial(since)), spots.length);
  mesh.name = 'frostmaw:splashDust';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 8;
  mesh.userData.noMerge = true;
  parent.add(mesh);
  // a rolling cloud: some billows thrown up and left behind by the fall, others dragged down with it and rolling out below
  const puffs = spots.map((_, i) => {
    const down = i % 3 === 2;
    return {
      r0: 1.2 + rnd() * 1.4, r1: 4.2 + rnd() * 5.6, delay: rnd() * 0.42, vx: (rnd() - 0.5) * 12,
      vy: down ? -6 - rnd() * 26 : 2 + rnd() * 13, vz: 2 + rnd() * (down ? 13 : 8), yaw: rnd() * 6.28,
    };
  });
  const m4 = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3(); const Y = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < spots.length; i++) mesh.setMatrixAt(i, m4.compose(p.set(spots[i]!.x, spots[i]!.y, spots[i]!.z), q, sc.setScalar(0.001)));
  let shown = 0;
  return {
    update(tau, strength) {
      const on = strength > 0.002 && tau > 0.01;
      mesh.visible = on;
      const key = on ? tau + strength * 7 : 0;
      if (!on || Math.abs(key - shown) < 1e-4) return;
      shown = key;
      since.value = tau * 3;
      for (let i = 0; i < spots.length; i++) {
        const k = puffs[i]!; const at = spots[i]!;
        const grown = smooth01((tau - k.delay) / 0.45);
        const t = Math.max(0, tau - k.delay);
        const r = grown <= 0 ? 0.001 : k.r0 + (k.r1 - k.r0) * Math.sqrt(t);
        fades[i] = grown * strength * 0.66;
        // thrown out and then left behind: as the shelf drops away under it the cloud stays higher
        p.set(at.x + k.vx * t, at.y + k.vy * t * t, at.z + k.vz * t);
        mesh.setMatrixAt(i, m4.compose(p, q.setFromAxisAngle(Y, k.yaw + t), sc.set(r, r * 0.8, r)));
      }
      mesh.instanceMatrix.needsUpdate = true;
      attr.needsUpdate = true;
    },
  };
}

export function buildSplash(
  ctx: BuildContext, owned: Owned, at: { x: number; y: number; z: number }, yaw: number, water: Under, scale = 1,
): Splash {
  // the corner banks hard where the shelf lands (metres from one side of the splash to the other): everything the splash lays on
  // the water, throws off it or drops back into it goes by the water's own slope
  const here = water(at.x, at.z);
  const gx = (water(at.x + 8, at.z) - water(at.x - 8, at.z)) / 16;
  const gz = (water(at.x, at.z + 8) - water(at.x, at.z - 8)) / 16;
  const detail = Math.max(0.6, ctx.q.detail);
  const since = newUniform(0);
  const life = newUniform(0);
  const rnd = ctx.rng('glacier:spray');

  // the body of spray: billows bursting up along the line where the shelf lands, tallest in the middle
  const nb = Math.round(110 * detail);
  const billows: Billow[] = [];
  for (let i = 0; i < nb; i++) {
    const across = ((i + rnd()) / nb - 0.5) * 50 * scale;
    const middle = 1 - Math.min(1, Math.abs(across) / (28 * scale));
    const high = rnd();
    billows.push({
      x: across, z: (rnd() - 0.45) * 13 * scale, vx: across * 0.28 + (rnd() - 0.5) * 7, vz: (rnd() - 0.3) * 11,
      rise: (2.5 + high * high * 30 * (0.35 + middle * 0.85)) * scale, r0: (1.2 + rnd() * 1.2) * scale,
      r1: (3.2 + rnd() * 3.6 * (1.15 - high * 0.7)) * scale, delay: rnd() * 0.55, life: 3.2 + rnd() * 3.4, yaw: rnd() * 6.28, spin: (rnd() - 0.5) * 0.7,
    });
  }
  const billowGeo = billowGeometry(rnd, 1);
  const fades = new Float32Array(nb);
  const fadeAttr = new THREE.InstancedBufferAttribute(fades, 1);
  fadeAttr.setUsage(THREE.DynamicDrawUsage);
  billowGeo.setAttribute('aFade', fadeAttr);
  const column = new THREE.InstancedMesh(owned.own(billowGeo), owned.own(billowMaterial(since)), nb);
  column.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  column.position.set(at.x, at.y, at.z);
  column.rotation.y = yaw;
  column.visible = false;
  column.renderOrder = 8;
  column.frustumCulled = false;
  // (hidden but for the nine seconds of the splash; judged from its instances at build it would be culled from any distance)
  worldMesh(ctx, owned, column, 'frostmaw:splashColumn', { ignoreBudget: true });

  // drops flung out of it: short bright slivers lying along their own flight
  const nd = Math.round(150 * Math.max(0.5, ctx.q.density));
  const drops: Drop[] = [];
  for (let i = 0; i < nd; i++) {
    const across = (rnd() - 0.5) * 36 * scale;
    drops.push({ x: across, z: (rnd() - 0.5) * 9, vx: across * 0.35 + (rnd() - 0.5) * 11, vy: 9 + rnd() * rnd() * 27, vz: (rnd() - 0.34) * 19, len: 0.35 + rnd() * 0.75, delay: rnd() * 0.75 });
  }
  const dropMat = owned.own(new THREE.MeshBasicNodeMaterial({ color: new THREE.Color('#dcf1ff') }));
  dropMat.name = 'frostmaw:splashDrop';
  dropMat.transparent = true;
  dropMat.depthWrite = false;
  dropMat.opacityNode = (life as unknown as Node).mul(0.78);
  const dropMesh = new THREE.InstancedMesh(owned.own(new THREE.OctahedronGeometry(1, 0)), dropMat, nd);
  dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  dropMesh.frustumCulled = false;
  dropMesh.visible = false;
  dropMesh.renderOrder = 9;
  worldMesh(ctx, owned, dropMesh, 'frostmaw:splashDrops', { ignoreBudget: true });

  const ringGeo = owned.own(ringGeometry(Math.round(72 * detail)));
  const ring = new THREE.Mesh(ringGeo, owned.own(ringMaterial(since, life)));
  ring.position.set(at.x, here + 0.05, at.z);
  const ringPos = ringGeo.getAttribute('position') as THREE.BufferAttribute;
  const ringRest = Float32Array.from(ringPos.array);
  // the wave runs over water that banks one way here and another way further on: every point of it rides the water beneath it
  const drape = (rr: number, tall: number): void => {
    for (let i = 0; i < ringPos.count; i++) {
      const x = ringRest[i * 3]!; const z = ringRest[i * 3 + 2]!;
      ringPos.setY(i, ringRest[i * 3 + 1]! + (water(at.x + x * rr, at.z + z * rr) - here) / tall);
    }
    ringPos.needsUpdate = true;
  };
  ring.visible = false;
  ring.renderOrder = 3;
  ring.frustumCulled = false;
  worldMesh(ctx, owned, ring, 'frostmaw:splashRing');

  // thrown ice: splinters and blocks on ballistic arcs
  const n = Math.max(36, Math.round(110 * ctx.q.density));
  const chunks: Chunk[] = [];
  const c = Math.cos(yaw); const sn = Math.sin(yaw);
  for (let i = 0; i < n; i++) {
    const across = (rnd() + rnd() + rnd() - 1.5) * 28 * scale;
    const big = rnd();
    const fwd = (rnd() - 0.35) * 20;
    const side = (rnd() - 0.5) * 7 + across * 0.2;
    chunks.push({
      x: across * 0.6, z: (rnd() - 0.5) * 8,
      // (none bigger: a thrown block passing close by the camera filled a corner of the view with one flat face)
      vx: side, vy: 8 + big * big * 22, vz: fwd, size: 0.16 + rnd() * rnd() * 0.62, spin: (rnd() - 0.5) * 7, delay: rnd() * 0.6,
    });
  }
  const geo = owned.own(new THREE.IcosahedronGeometry(1, 0));
  const spray = new THREE.InstancedMesh(geo, shared(ctx).pale, n);
  spray.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  spray.frustumCulled = false;
  spray.visible = false;
  worldMesh(ctx, owned, spray, 'frostmaw:splashSpray', { ignoreBudget: true });
  const m4 = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3(); const e = new THREE.Euler();
  const throwIce = (t: number): void => {
    for (let i = 0; i < n; i++) {
      const k = chunks[i]!;
      const tt = Math.max(0, t - k.delay);
      const y = k.vy * tt - 4.9 * tt * tt;
      const gone = tt <= 0 || y < -1.5;
      const lx = k.x + k.vx * tt; const lz = k.z + k.vz * tt;
      const wx = c * lx + sn * lz; const wz = -sn * lx + c * lz;
      p.set(at.x + wx, here + gx * wx + gz * wz + y, at.z + wz);
      e.set(k.spin * tt, k.spin * tt * 0.7, 0);
      q.setFromEuler(e);
      const s = gone ? 0.001 : k.size;
      sc.set(s, s * 0.7, s * 1.25);
      spray.setMatrixAt(i, m4.compose(p, q, sc));
    }
    spray.instanceMatrix.needsUpdate = true;
  };
  throwIce(0);

  const axis = new THREE.Vector3(0, 0, 1); const way = new THREE.Vector3(); const Y = new THREE.Vector3(0, 1, 0);
  const burst = (t: number, fadeAll: number): void => {
    for (let i = 0; i < nb; i++) {
      const k = billows[i]!;
      const tt = Math.max(0, t - k.delay);
      const out = 1 - Math.exp(-tt / 1.1);
      const sink = Math.max(0, tt - 1.15);
      const y = k.rise * (1 - Math.exp(-tt / 0.42)) - 1.9 * sink * sink;
      const r = k.r0 + (k.r1 - k.r0) * (1 - Math.exp(-tt / 0.8));
      const f = smooth01(tt / 0.35) * (1 - smooth01((tt - k.life * 0.42) / (k.life * 0.58))) * fadeAll;
      fades[i] = f * 0.7;
      const bx = k.x + k.vx * out; const bz = k.z + k.vz * out;
      const bank = gx * (c * bx + sn * bz) + gz * (-sn * bx + c * bz);
      p.set(bx, bank + Math.max(-r * 0.45, y), bz);
      q.setFromAxisAngle(Y, k.yaw + k.spin * tt);
      const size = f <= 0.002 ? 0.001 : r;
      sc.set(size, size * (y > r ? 0.9 : 0.7), size);
      column.setMatrixAt(i, m4.compose(p, q, sc));
    }
    column.instanceMatrix.needsUpdate = true;
    fadeAttr.needsUpdate = true;
    for (let i = 0; i < nd; i++) {
      const k = drops[i]!;
      const tt = Math.max(0, t - k.delay);
      const y = k.vy * tt - 4.9 * tt * tt;
      const gone = tt <= 0 || y < -0.5;
      const lx = k.x + k.vx * tt; const lz = k.z + k.vz * tt;
      const wx = c * lx + sn * lz; const wz = -sn * lx + c * lz;
      p.set(at.x + wx, here + gx * wx + gz * wz + y, at.z + wz);
      way.set(c * k.vx + sn * k.vz, k.vy - 9.8 * tt, -sn * k.vx + c * k.vz).normalize();
      q.setFromUnitVectors(axis, way);
      if (gone) sc.set(0.001, 0.001, 0.001); else sc.set(0.11, 0.11, k.len);
      dropMesh.setMatrixAt(i, m4.compose(p, q, sc));
    }
    dropMesh.instanceMatrix.needsUpdate = true;
  };
  burst(0, 0);

  // exactly two mist volumes; every other volume of the course keeps its density
  const mistA: MistVolume = { x: at.x, y: at.y, z: at.z, radius: 58 * scale, height: 26 * scale, density: 0 };
  const mistB: MistVolume = { x: at.x, y: at.y, z: at.z, radius: 32 * scale, height: 16 * scale, density: 0 };
  ctx.mist.push(mistA);
  ctx.mist.push(mistB);
  const glow = { value: 0 };

  return {
    mist: [mistA, mistB],
    glow,
    update(mode, tImp) {
      const splashing = mode === 2 && tImp < SPLASH_T;
      column.visible = splashing;
      ring.visible = splashing;
      spray.visible = splashing;
      dropMesh.visible = splashing;
      if (splashing) {
        const t = tImp;
        since.value = t;
        life.value = smooth01(t / 0.6) * (1 - smooth01((t - 1.8) / 2.8));
        const rr = 10 + 17 * t;
        // the wave stands up out of the plunge and lies down as it runs out
        const tall = 0.12 + 2.3 * smooth01(t / 0.5) * (1 - smooth01((t - 1.0) / 3.4));
        ring.scale.set(rr, tall, rr);
        drape(rr, tall);
        burst(t, 1 - smooth01((t - 4.6) / 3.4));
        throwIce(t);
        const rise01 = smooth01(t / 0.7); // 0.7 s: the mist comes up, it never steps
        mistA.density = (0.62 * (1 - smooth01((t - 3) / 4)) + 0.18) * rise01;
        mistB.density = mistA.density * 0.8;
        glow.value = smooth01(t / 0.8) * (1 - smooth01((t - 2.5) / 6));
      } else {
        life.value = 0;
        mistA.density = mode === 2 ? 0.18 : 0;
        mistB.density = mode === 2 ? 0.144 : 0;
        glow.value = 0;
      }
    },
  };
}
