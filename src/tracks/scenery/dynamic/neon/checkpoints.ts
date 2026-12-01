/**
 * Neon checkpoint arches: one per layout.checkpoints entry with s > 0 on the main branch. Two crystal posts outside
 * the channel(s), a light bar NEON_CLEARANCE_M above the water and a crown of petal lamps.
 *
 * The petals fan through the rainbow. On bus 'checkpoint' the NEAREST gate's petals (and light) erupt: a smooth
 * swell of CHECKPOINT_ATTACK_S, short hold, long release. A repeat within one beat is ignored, so it cannot strobe.
 * Dynamic draw calls: one InstancedMesh for every petal of every gate.
 */
import * as THREE from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { FLASH_ATTACK_S, FLASH_MIN_ONSET_SPACING_S, FLASH_RELEASE_S } from '../../../../core/flashSafety';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { Owner, createInstanced } from '../gameplayKit';
import { ChannelIndex, NEON, NEON_RAINBOW, acquireNeonMaterial, planArch } from './neonKit';

export const CHECKPOINT_ATTACK_S = Math.max(0.125, FLASH_ATTACK_S);
const HOLD_S = 0.1;
const RELEASE_S = Math.max(0.55, FLASH_RELEASE_S);
export const PETALS_PER_GATE = 11;
const CROWN_RISE = 6;

interface Gate {
  x: number; z: number;
  level: number;
  from: number;
  age: number; // seconds since the last pass; < 0 = idle
  shown: number;
}

export const buildNeonCheckpoints: SceneryModule = (ctx: BuildContext) => {
  const cps = ctx.layout.checkpoints.filter((c) => c.s > 0);
  if (cps.length === 0) return;
  const owner = new Owner();
  const crystal = acquireNeonMaterial(ctx, 'crystal');
  const index = new ChannelIndex(ctx.spline);

  const petalShape = new GeoBuilder();
  petalShape.prism(xf(0, 0, 0), [0, -1.5, 0.75, 0, 0, 1.5, -0.75, 0], 0.35);
  const petalGeo = owner.geo(petalShape.build(false));
  const petalMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  petalMat.name = 'neon:checkpointPetals';
  petalMat.colorNode = vec3(1);
  const petals = createInstanced(
    owner, ctx.root, petalGeo, petalMat, cps.length * PETALS_PER_GATE, 'checkpoint:neon:petals', true,
  );

  const idle: THREE.Color[] = [];
  /** At the top of the swell each petal blazes in the colour half a wheel away. */
  const passed: THREE.Color[] = [];
  for (let k = 0; k < PETALS_PER_GATE; k++) {
    idle.push(new THREE.Color(NEON_RAINBOW[k % NEON_RAINBOW.length]!).multiplyScalar(2.2));
    passed.push(new THREE.Color(NEON_RAINBOW[(k + 4) % NEON_RAINBOW.length]!).multiplyScalar(6));
  }

  const gates: Gate[] = [];
  const m4 = new THREE.Matrix4();
  const wp = new THREE.Vector3();
  const scratch = new THREE.Matrix4();

  cps.forEach((cp, gi) => {
    const plan = planArch(ctx, index, 0, cp.s, { margin: 2.6, postRadius: 1.5, depth: 2 });
    const { lf, frame, xl, xr, deck } = plan;
    const mid = (xl + xr) / 2;
    const halfSpan = (xr - xl) / 2;
    const posts: Array<[number, number, boolean]> = [[xl, plan.baseL, plan.postL], [xr, plan.baseR, plan.postR]];
    for (const [x, base, present] of posts) {
      if (!present) continue;
      const body = ctx.kit.custom(crystal.material, frame.x, frame.z, true);
      body.cyl(lf.xf(x, base - 1.6, 0), 2.2, 2.2, 2.1, 6, 'both');
      body.cyl(lf.xf(x, base + 0.5, 0), 1.15, 0.7, deck + 1.4 - base, 6, 'none');
      body.cyl(lf.xf(x, deck + 1.9, 0), 0.95, 0.05, 2.4, 6, 'bottom');
      ctx.kit.emissive(NEON.teal, 2.1, frame.x, frame.z).torus(lf.xf(x, base + 0.65, 0), 2.25, 0.12, 18, 5);
      const line = ctx.kit.emissive(NEON.cyan, 2.3, frame.x, frame.z);
      for (const dz of [1, -1]) lf.strut(line, [x, base + 1.2, dz * 1.12], [x, deck + 1.2, dz * 0.74], 0.18);
    }
    ctx.kit.surface('carbon', frame.x, frame.z).box(lf.xf(mid, deck + 0.7, 0, xr - xl, 1.0, 1.1));
    ctx.kit.emissive(NEON.cyan, 2.3, frame.x, frame.z).box(lf.xf(mid, deck + 0.12, 0, xr - xl, 0.2, 0.5));

    for (let k = 0; k < PETALS_PER_GATE; k++) {
      const a = Math.PI * (0.06 + 0.88 * (k / (PETALS_PER_GATE - 1)));
      const x = mid - Math.cos(a) * halfSpan * 0.86;
      lf.world(x, deck + 2.9 + Math.sin(a) * CROWN_RISE, 0, wp);
      const size = 0.85 + 0.6 * Math.sin(a);
      xf(0, 0, 0, size, size, size, 0, 0, Math.PI / 2 - a, scratch);
      m4.makeRotationY(frame.yaw).multiply(scratch);
      m4.setPosition(wp);
      petals.setMatrixAt(gi * PETALS_PER_GATE + k, m4);
      petals.setColorAt(gi * PETALS_PER_GATE + k, idle[k]!);
    }

    const gate: Gate = { x: frame.x, z: frame.z, level: 0, from: 0, age: -1, shown: 0 };
    gates.push(gate);
    const lp = lf.world(mid, deck - 2, 0, new THREE.Vector3());
    ctx.lights.add({
      x: lp.x, y: lp.y, z: lp.z, color: NEON.cyan, intensity: 150, distance: 45, pulse: () => 1 + 3 * gate.level,
    });
  });
  petals.instanceMatrix.needsUpdate = true;
  petals.instanceColor!.needsUpdate = true;

  const levels = new Float32Array(gates.length);
  petals.userData.levels = levels;

  owner.on(ctx.bus.on('checkpoint', (e) => {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i]!;
      const d = (g.x - e.x) * (g.x - e.x) + (g.z - e.z) * (g.z - e.z);
      if (d < bd) { bd = d; best = i; }
    }
    const g = gates[best];
    if (!g || (g.age >= 0 && g.age < FLASH_MIN_ONSET_SPACING_S)) return;
    g.from = g.level; // a repeat pass continues from where the gate is: no jump
    g.age = 0;
  }));

  const colour = new THREE.Color();
  const part: DynamicPart = {
    update(dt) {
      let dirty = false;
      for (let i = 0; i < gates.length; i++) {
        const g = gates[i]!;
        if (g.age >= 0) {
          g.age += dt;
          if (g.age < CHECKPOINT_ATTACK_S) {
            g.level = g.from + (1 - g.from) * (g.age / CHECKPOINT_ATTACK_S);
          } else {
            g.level = Math.max(0, 1 - Math.max(0, g.age - CHECKPOINT_ATTACK_S - HOLD_S) / RELEASE_S);
            if (g.level === 0) g.age = -1;
          }
        }
        levels[i] = g.level;
        if (g.level === g.shown) continue;
        g.shown = g.level;
        for (let k = 0; k < PETALS_PER_GATE; k++) {
          petals.setColorAt(i * PETALS_PER_GATE + k, colour.copy(idle[k]!).lerp(passed[k]!, g.level));
        }
        dirty = true;
      }
      if (dirty) petals.instanceColor!.needsUpdate = true;
    },
    dispose() {
      owner.dispose();
      crystal.release();
    },
  };
  ctx.addDynamic(part);
};
