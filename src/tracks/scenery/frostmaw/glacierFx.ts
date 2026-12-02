/**
 * The calving's tidal splash: a foam wall that rises where the shelf lands, two expanding foam rings, ballistic spray and a
 * surge of exactly two mist volumes. Built from the generic splash pieces of ironvale/gorgeFx (the same proven shaders; the foam is
 * white-green water whatever the course), sized for the fjord. Onsets are smooth (0.6 s), one event per race, registered as the
 * 'frostmaw:splash' pattern. update(mode, tImp) is the only per-frame work: mode 0 idle, 1 falling, 2 impacted (tImp seconds ago).
 */
import * as THREE from 'three/webgpu';
import type { MistVolume } from '../../../core/types';
import {
  buildRingGeometry, buildSplashColumnGeometry, buildSpriteGeometry, createFoamRingMaterial, createSplashColumnMaterial,
  createSprayMaterial, newUniform, type SpriteSeed,
} from '../ironvale/gorgeFx';
import type { BuildContext } from '../kit/types';
import { Owned, smooth01, worldMesh } from './kit';

/** Seconds the splash effects last after the impact. */
export const SPLASH_T = 9;

export interface Splash {
  update(mode: 0 | 1 | 2, tImp: number): void;
  /** The two mist volumes the impact animates (registered in ctx.mist). */
  readonly mist: readonly [MistVolume, MistVolume];
  /** 0..1: how lit the water around the splash is (for the pool light's pulse). */
  readonly glow: { value: number };
}

export function buildSplash(
  ctx: BuildContext, owned: Owned, at: { x: number; y: number; z: number }, yaw: number, scale = 1,
): Splash {
  const detail = Math.max(0.6, ctx.q.detail);
  const clock = ctx.fx.time;
  const u = { since: newUniform(0), life: newUniform(0) };
  const spraySince = newUniform(0);
  const sprayGate = newUniform(0);

  const column = new THREE.Mesh(
    buildSplashColumnGeometry(24 * scale, 10 * scale, 62 * scale, Math.round(44 * detail), 14),
    createSplashColumnMaterial(clock, u),
  );
  column.position.set(at.x, at.y, at.z);
  column.rotation.y = yaw;
  column.visible = false;
  column.renderOrder = 8;
  column.frustumCulled = false;
  worldMesh(ctx, owned, column, 'frostmaw:splashColumn');
  owned.own(column.material as THREE.Material);

  const ring = new THREE.Mesh(buildRingGeometry(0.55, Math.round(64 * detail), 3), createFoamRingMaterial(clock, u));
  ring.position.set(at.x, at.y + 0.3, at.z);
  ring.visible = false;
  ring.renderOrder = 3;
  ring.frustumCulled = false;
  worldMesh(ctx, owned, ring, 'frostmaw:splashRing');
  owned.own(ring.material as THREE.Material);

  const rnd = ctx.rng('glacier:spray');
  const seeds: SpriteSeed[] = [];
  const n = Math.max(90, Math.round(300 * ctx.q.density));
  for (let i = 0; i < n; i++) {
    const x = (rnd() + rnd() + rnd() - 1.5) * 34 * scale;
    const big = rnd();
    seeds.push({
      x, y: 0.4, z: (rnd() - 0.5) * 14 * scale,
      vx: (rnd() - 0.5) * 8 + x * 0.12, vy: 9 + big * big * 28, vz: (rnd() - 0.5) * 24,
      size: 0.6 + rnd() * 1.6, life: 3.4 + rnd() * 2.6, phase: rnd() * 0.9, tint: rnd(),
    });
  }
  const spray = new THREE.Mesh(buildSpriteGeometry(seeds), createSprayMaterial(spraySince, sprayGate));
  spray.position.set(at.x, at.y, at.z);
  spray.rotation.y = yaw;
  spray.visible = false;
  spray.renderOrder = 9;
  spray.frustumCulled = false;
  worldMesh(ctx, owned, spray, 'frostmaw:splashSpray');
  owned.own(spray.material as THREE.Material);

  // exactly two mist volumes; every other volume of the course keeps its density
  const mistA: MistVolume = { x: at.x, y: at.y, z: at.z, radius: 62 * scale, height: 36 * scale, density: 0 };
  const mistB: MistVolume = { x: at.x, y: at.y, z: at.z, radius: 34 * scale, height: 20 * scale, density: 0 };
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
      if (splashing) {
        const t = tImp;
        u.since.value = t;
        const rise = t < 1.4 ? 1 - Math.pow(1 - t / 1.4, 3) : 1 - 0.62 * smooth01((t - 1.4) / 5.5);
        column.scale.set(0.5 + 0.5 * rise, Math.max(0.01, rise), 0.5 + 0.5 * rise);
        u.life.value = smooth01(t / 0.6) * (1 - smooth01((t - 3.4) / 4.4));
        const rr = 8 + 20 * t;
        ring.scale.set(rr, 1, rr);
        spraySince.value = t;
        sprayGate.value = 1;
        const rise01 = smooth01(t / 0.7); // 0.7 s: the mist comes up, it never steps
        mistA.density = (0.95 * (1 - smooth01((t - 4) / 4.5)) + 0.2) * rise01;
        mistB.density = mistA.density * 0.8;
        glow.value = smooth01(t / 0.8) * (1 - smooth01((t - 2.5) / 6));
      } else {
        u.life.value = 0;
        sprayGate.value = 0;
        mistA.density = mode === 2 ? 0.2 : 0;
        mistB.density = mode === 2 ? 0.16 : 0;
        glow.value = 0;
      }
    },
  };
}
