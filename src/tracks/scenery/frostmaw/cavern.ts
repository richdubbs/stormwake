/**
 * Aurora Cavern (s 2481-3107): the ice tunnel's shell is the terrain pass's; this module dresses its inside. Lit ice ribs along
 * the shell (an emissive arch every 28 m with an aurora-tinted pool light at the crown), cyan icicles hanging from the roof, two
 * slow aurora curtains under the roof edges, the aurora falling through the skylights as soft beams and spot lights aimed at the
 * water, and drifting ice motes (cosmetic family `frostmaw:motes`, dropped on medium and low). Everything is slow: the beams are
 * steady, lights breathe at 0.1 Hz at most, motes drift and swell slower than 0.45 Hz.
 */
import * as THREE from 'three/webgpu';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { PAL, Owned, TAU, auroraMaterial, mainFrame, shared, slowPulse, worldMesh } from './kit';
import { segment } from './fjord';
import { icicle, lamp } from './props';

function caveS(ctx: BuildContext, tun: NonNullable<BuildContext['terrain']['tunnels'][number]>, x: number, z: number, yRoof: number): number {
  let best = Infinity; let bs = tun.def.s0;
  for (let s = tun.def.s0; s <= tun.def.s1; s += 3) {
    const f = mainFrame(ctx, s, 0, 0);
    const d = Math.hypot(f.cx - x, f.cz - z) + 0.25 * Math.abs(f.cy + tun.roofHeightAt(s) - yRoof);
    if (d < best) { best = d; bs = s; }
  }
  return bs;
}

export const buildFrostmawCavern: SceneryModule = (ctx) => {
  const tun = ctx.terrain.tunnels.find((t) => t.def.kind === 'cave' && t.def.branch === 0);
  if (!tun) return;
  const owned = new Owned();
  const rnd = ctx.rng('cavern');
  const mats = shared(ctx);
  const { s0, s1 } = tun.def;
  const colors = [PAL.auroraTeal, PAL.auroraGreen, PAL.auroraViolet, PAL.auroraTeal];

  // lit ice ribs: an emissive arch along the shell's outline, a pool light at the crown
  const n = 14;
  const out = new Float32Array((n + 1) * 3);
  let ribIndex = 0;
  for (let s = s0 + 14; s < s1 - 6; s += 28) {
    tun.outline(s, n, out);
    const c = mainFrame(ctx, s, 0, tun.roofHeightAt(s) * 0.5);
    const glow = ctx.kit.emissive(PAL.iceGlow, 1.5, c.x, c.z);
    const P: Array<[number, number, number]> = [];
    for (let i = 0; i <= n; i++) {
      let px = out[i * 3]!; let py = out[i * 3 + 1]!; let pz = out[i * 3 + 2]!;
      const dx = c.x - px; const dy = c.y - py; const dz = c.z - pz;
      const l = Math.hypot(dx, dy, dz) || 1;
      px += (dx / l) * 0.4; py += (dy / l) * 0.4; pz += (dz / l) * 0.4;
      P.push([px, py, pz]);
    }
    for (let i = 0; i < n; i++) segment(glow, P[i]![0], P[i]![1], P[i]![2], P[i + 1]![0], P[i + 1]![1], P[i + 1]![2], 0.34);
    const crown = P[Math.floor(n / 2)]!;
    lamp(ctx, crown[0], crown[1] - 1.5, crown[2], colors[ribIndex % colors.length]!, 520, 62, rnd, {
      pulse: slowPulse(0.16, ribIndex * 1.7, 0.1), volumetric: 0.25,
    });
    ribIndex++;
  }

  // cyan icicles hanging from the roof (never lower than 9 m over the water)
  const step = 6.5 / ctx.q.density;
  for (let s = s0 + 6; s < s1 - 4; s += step) {
    const cluster = 2 + Math.floor(rnd() * 3);
    for (let k = 0; k < cluster; k++) {
      const hw = tun.halfWidthAt(s);
      const u = (rnd() * 2 - 1) * hw * 0.82;
      const roof = tun.roofHeightAt(s, u);
      const f = mainFrame(ctx, s + (rnd() - 0.5) * 5, u, 0);
      const len = Math.max(1.2, Math.min(3 + rnd() * 9, roof - 9));
      const r = 0.2 + rnd() * 0.5;
      icicle(ctx.kit.custom(mats.ice, f.x, f.z, false), f.x, f.y + roof + 0.4, f.z, r, len, 5);
      if (rnd() < 0.34) ctx.kit.emissive(PAL.iceGlow, 2.6, f.x, f.z).sphereAt(f.x, f.y + roof + 0.4 - len, f.z, 0.22, 0.3, 0.22, 5, 3);
    }
  }

  // two aurora curtains under the roof edges: slow, additive, unfogged (the same material and registered pattern as the sky's)
  const curtainMat = owned.own(auroraMaterial(ctx, 0.55));
  for (const side of [-1, 1] as const) {
    const cols = Math.ceil((s1 - s0) / 7);
    const rows = 5;
    const pos = new Float32Array(cols * rows * 3);
    const rib = new Float32Array(cols * rows * 3);
    for (let i = 0; i < cols; i++) {
      const s = s0 + (i / (cols - 1)) * (s1 - s0);
      const hw = tun.halfWidthAt(s);
      const u = side * hw * (0.62 + 0.1 * Math.sin(s * 0.043 + side));
      const roof = tun.roofHeightAt(s, u);
      const bottom = Math.max(9, roof - 16);
      const top = Math.max(bottom + 3, roof - 2.5);
      const f = mainFrame(ctx, s, u, 0);
      for (let j = 0; j < rows; j++) {
        const v = j / (rows - 1);
        const o = (i * rows + j) * 3;
        pos[o] = f.x; pos[o + 1] = f.y + bottom + v * (top - bottom); pos[o + 2] = f.z;
        rib[o] = s - s0 + side * 40; rib[o + 1] = v; rib[o + 2] = 6 + side;
      }
    }
    const idx: number[] = [];
    for (let i = 0; i + 1 < cols; i++) for (let j = 0; j + 1 < rows; j++) {
      const a = i * rows + j; const b = a + 1; const d = a + rows; const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aRib', new THREE.BufferAttribute(rib, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, curtainMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    worldMesh(ctx, owned, mesh, `frostmaw:caveAurora${side === 1 ? 'R' : 'L'}`, { ignoreBudget: true });
  }

  // the aurora through the roof: a soft beam and a spot light aimed at the water under each skylight
  ctx.terrain.skylights.forEach((sl, i) => {
    const s = caveS(ctx, tun, sl.x, sl.z, sl.yRoof);
    const floor = mainFrame(ctx, s, 0, 0).cy;
    const h = Math.max(6, sl.yRoof - floor);
    const color = colors[i % colors.length]!;
    const beam = ctx.fx.beam({ radiusBottom: sl.radius * 2.2, radiusTop: sl.radius * 1.05, height: h, color, intensity: 0.55, flicker: 0, nearFade: 10 });
    beam.position.set(sl.x, floor, sl.z);
    worldMesh(ctx, owned, beam, `frostmaw:auroraShaft${i}`, { cull: 380 });
    lamp(ctx, sl.x, sl.yRoof - 1, sl.z, color, 1100, 90, rnd, {
      spot: aimSpot(sl.x, sl.yRoof - 1, sl.z, sl.x, floor, sl.z, 0.5, 0.55), pulse: slowPulse(0.15, i * 2.1, 0.08), volumetric: 0.9,
    });
    lamp(ctx, sl.x, floor + 6, sl.z, color, 380, 46, rnd, { pulse: slowPulse(0.15, i * 2.1 + 1, 0.08), volumetric: 0.2 });
  });

  // drifting ice motes in the cave air
  const count = Math.max(40, Math.round(190 * ctx.q.density));
  const geo = owned.own(new THREE.OctahedronGeometry(0.16, 0));
  const mat = owned.own(new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(PAL.lanternCore).multiplyScalar(1.6), transparent: true, opacity: 0.85, depthWrite: false }));
  mat.name = 'frostmaw:mote';
  const motes = new THREE.InstancedMesh(geo, mat, count);
  motes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  motes.frustumCulled = false;
  worldMesh(ctx, owned, motes, 'frostmaw:motes', { cull: 260 });
  const mx = new Float32Array(count); const my = new Float32Array(count); const mz = new Float32Array(count);
  const mph = new Float32Array(count); const msz = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const s = s0 + rnd() * (s1 - s0);
    const hw = tun.halfWidthAt(s);
    const u = (rnd() * 2 - 1) * hw * 0.8;
    const roof = tun.roofHeightAt(s, u);
    const f = mainFrame(ctx, s, u, 0);
    mx[i] = f.x; my[i] = f.y + 3 + rnd() * Math.max(2, roof - 6); mz[i] = f.z; mph[i] = rnd() * TAU; msz[i] = 0.6 + rnd() * 1.2;
  }
  const m = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3();
  const pose = (t: number): void => {
    for (let i = 0; i < count; i++) {
      const ph = mph[i]!;
      p.set(mx[i]! + 0.9 * Math.sin(t * 0.21 + ph), my[i]! + 0.7 * Math.sin(t * 0.17 + ph * 1.3), mz[i]! + 0.9 * Math.cos(t * 0.19 + ph));
      // swell, never a blink: size 0.65..1.0 of its value over a period of 5 to 9 s
      const k = msz[i]! * (0.82 + 0.18 * Math.sin(t * 0.9 + ph));
      sc.set(k, k, k);
      motes.setMatrixAt(i, m.compose(p, q, sc));
    }
    motes.instanceMatrix.needsUpdate = true;
  };
  pose(0);
  let acc = 1;
  const part: DynamicPart = {
    update(dt, time) { acc += dt; if (acc < 1 / 15) return; acc = 0; pose(time); },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
