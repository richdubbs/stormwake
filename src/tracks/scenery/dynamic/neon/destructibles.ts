/**
 * Neon destructibles: breakable crystal lattices filling the physics box (width x height x depth, base at the
 * surface). All of them are ONE InstancedMesh (a unit lattice scaled per instance); the shards left by destroyed ones
 * are a second InstancedMesh, packed and bobbing. Hidden when world.destroyed[i] === 1. Rafts and floating shards ride
 * the waves (../floating). update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { FloatSet } from '../floating';
import { Owner, createInstanced } from '../gameplayKit';
import { NEON, NeonGeo, acquireNeonMaterial, type Vec3 } from './neonKit';

export const SHARDS_PER_PROP = 8;

/** Unit lattice: x, z in [-0.5, 0.5], y from just under the water to exactly 1. */
function buildLattice(): THREE.BufferGeometry {
  const g = new NeonGeo();
  // glass slats of uneven height: reads as something you can break, unlike the solid crystal obstacles
  const tops = [0.86, 0.97, 0.78, 0.92, 0.82];
  const w = 1 / tops.length;
  tops.forEach((top, i) => {
    const x0 = -0.5 + i * w + 0.018;
    const x1 = -0.5 + (i + 1) * w - 0.018;
    g.box(x0, x1, 0.04, top, -0.24, 0.24, i % 2 ? NEON.deep : NEON.violet, i % 2 ? 0.55 : 0.16);
  });
  for (const z of [-0.46, 0.46]) {
    g.box(-0.5, 0.5, 0.93, 1, z - 0.04, z + 0.04, NEON.cyan, 1.35);
    g.box(-0.5, 0.5, -0.02, 0.09, z - 0.04, z + 0.04, NEON.teal, 0.9);
    for (const x of [-0.485, 0, 0.485]) g.box(x - 0.015, x + 0.015, 0, 0.93, z - 0.04, z + 0.04, NEON.magenta, 1.05);
    // crossed braces
    for (const dir of [-1, 1]) {
      const bar = (x: number, y: number): Vec3[] => [
        [x, y - 0.025, z - 0.025], [x, y + 0.025, z - 0.025], [x, y + 0.025, z + 0.025], [x, y - 0.025, z + 0.025],
      ];
      g.hexa(bar(-0.47, dir > 0 ? 0.1 : 0.9), bar(0.47, dir > 0 ? 0.9 : 0.1), NEON.magenta, 0.8);
    }
  }
  // floats
  for (const x of [-0.36, 0.36]) g.box(x - 0.11, x + 0.11, -0.15, 0.02, -0.5, 0.5, NEON.ink, 0.1);
  return g.build();
}

/** Flat floating shard, about 2 m long at scale 1. */
function buildShard(): THREE.BufferGeometry {
  const g = new NeonGeo();
  const tips: Vec3[] = [[-1, 0, 0], [0.1, 0, -0.34], [1, 0, 0.06], [-0.1, 0, 0.3]];
  const up: Vec3 = [0.05, 0.13, 0];
  const down: Vec3 = [0, -0.09, 0];
  const mid: Vec3 = [0, 0.01, 0];
  for (let i = 0; i < 4; i++) {
    g.triOut(tips[i]!, tips[(i + 1) % 4]!, up, mid, i % 2 ? NEON.cyan : NEON.magenta, 0.9);
    g.triOut(tips[i]!, tips[(i + 1) % 4]!, down, mid, NEON.violet, 0.3);
  }
  return g.build();
}

interface Shard { x: number; y: number; z: number; yaw: number; size: number; phase: number }

export const buildNeonDestructibles: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.destructibles;
  const n = defs.length;
  if (n === 0) return;
  const owner = new Owner();
  const solid = acquireNeonMaterial(ctx, 'solid');
  const bodies = createInstanced(owner, ctx.root, owner.geo(buildLattice()), solid.material, n, 'destructible:neon:body');
  const debris = createInstanced(
    owner, ctx.root, owner.geo(buildShard()), solid.material, n * SHARDS_PER_PROP, 'destructible:neon:debris',
  );
  bodies.castShadow = ctx.q.castShadow;
  bodies.receiveShadow = true;

  const full: THREE.Matrix4[] = [];
  const shards: Shard[] = [];
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const sca = new THREE.Vector3();
  const float = new FloatSet(ctx, n);
  const rafts: number[] = [];
  defs.forEach((def, i) => {
    ctx.frame(def.branch, def.s, def.u, def.h ?? 0, f);
    float.set(i, def, f.x, f.y, f.z);
    if (def.kind === 'raft') rafts.push(i);
    q.setFromAxisAngle(yAxis, f.yaw);
    const m = new THREE.Matrix4().compose(pos.set(f.x, f.y, f.z), q, sca.set(def.width, def.height, def.depth));
    full.push(m);
    bodies.setMatrixAt(i, m);
    const rnd = ctx.rng(`destructible:${i}`);
    const spread = Math.max(def.depth, 2.4);
    for (let k = 0; k < SHARDS_PER_PROP; k++) {
      const lx = (rnd() - 0.5) * def.width * 0.9;
      const lz = (rnd() - 0.5) * spread;
      shards.push({
        x: f.x + Math.cos(f.yaw) * lx + Math.sin(f.yaw) * lz,
        y: f.y + 0.06,
        z: f.z - Math.sin(f.yaw) * lx + Math.cos(f.yaw) * lz,
        yaw: rnd() * Math.PI * 2,
        size: 0.55 + rnd() * 0.8,
        phase: rnd() * Math.PI * 2,
      });
    }
  });
  bodies.instanceMatrix.needsUpdate = true;
  debris.count = 0;
  debris.visible = false;

  const gone = new Uint8Array(n);
  bodies.userData.gone = gone;
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const m4 = new THREE.Matrix4();
  let broken = 0;

  const part: DynamicPart = {
    update(_dt, time, _camera, world) {
      let changed = false;
      for (let i = 0; i < n; i++) {
        const now = world !== null && world.destroyed[i] === 1 ? 1 : 0;
        if (now === gone[i]) continue;
        gone[i] = now;
        broken += now ? 1 : -1;
        bodies.setMatrixAt(i, now ? zero : full[i]!);
        changed = true;
      }
      if (changed) {
        bodies.instanceMatrix.needsUpdate = true;
        bodies.visible = broken < n;
      }
      for (let k = 0; k < rafts.length; k++) {
        const i = rafts[k]!;
        if (gone[i] !== 0) continue;
        m4.copy(full[i]!);
        m4.elements[13] = full[i]!.elements[13]! + float.clamped(i, time);
        bodies.setMatrixAt(i, m4);
        bodies.instanceMatrix.needsUpdate = true;
      }
      let w = 0;
      if (broken > 0) {
        for (let i = 0; i < n; i++) {
          if (gone[i] === 0) continue;
          const rise = defs[i]!.kind === 'masonry' ? 0 : float.clamped(i, time);
          for (let k = 0; k < SHARDS_PER_PROP; k++) {
            const s = shards[i * SHARDS_PER_PROP + k]!;
            pos.set(s.x, s.y + rise + 0.05 * Math.sin(time * 1.8 + s.phase), s.z);
            q.setFromAxisAngle(yAxis, s.yaw);
            debris.setMatrixAt(w++, m4.compose(pos, q, sca.setScalar(s.size)));
          }
        }
        debris.instanceMatrix.needsUpdate = true;
      }
      debris.count = w;
      debris.visible = w > 0;
    },
    dispose() {
      owner.dispose();
      solid.release();
    },
  };
  ctx.addDynamic(part);
};
