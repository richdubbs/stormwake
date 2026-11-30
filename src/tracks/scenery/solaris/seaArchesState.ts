/** Azure Sea-Arches: build state (lane polyline, keep-outs around other agents' work, rock builders) and ground probes. */
import type { BuildContext } from '../kit/types';
import { WaterBatch } from './plungeWater';
import { CaveCorridor, Lane, Owned, newSpots, sunVector, type Keepout, type KitRoute, type SeaState } from './seaArchesCommon';

/** Sector range on the main line (SOLARIS_SECTORS.azureSeaArches) with a margin on both ends. */
export const SEA_S0 = 1200;
export const SEA_S1 = 2330;

export function makeSeaState(ctx: BuildContext): SeaState {
  const keepouts: Keepout[] = [];
  // Grotto Vault (grotto.ts owns the mouth facade, cave, skylight shafts and the exit chute)
  if (ctx.layout.branches.length > 2) {
    for (const s of [0, 25, 50, 75]) {
      const f = ctx.frame(2, s, 0);
      keepouts.push({ x: f.x, z: f.z, r: 46, tag: 'grotto-mouth' });
    }
    for (const s of [470, 505, 540, 575]) {
      const f = ctx.frame(2, s, 0);
      keepouts.push({ x: f.x, z: f.z, r: 38, tag: 'grotto-chute' });
    }
  }
  for (const sl of ctx.terrain.skylights) keepouts.push({ x: sl.x, z: sl.z, r: sl.radius + 16, tag: 'skylight' });
  // reef ramp approach (dynamic/ramps) hugs the left wall at main s 1388
  const reef = ctx.frame(0, 1388, -38);
  keepouts.push({ x: reef.x, z: reef.z, r: 26, tag: 'reef-ramp' });

  const owned = new Owned();
  // one coarse chunk for the whole sector (the sector is ~800 m of continuous scenery): one draw call per material
  const ax = -400;
  const az = (_z: number): number => -480;
  const kit: KitRoute = {
    surface: (kind, _x, z, cast = true) => ctx.kit.surface(kind, ax, az(z), cast),
    terrain: (kind, _x, z) => ctx.kit.terrain(kind, ax, az(z)),
    emissive: (color, intensity, _x, z) => ctx.kit.emissive(color, intensity, ax, az(z)),
    customTerrain: (material, _x, z) => ctx.kit.customTerrain(material, ax, az(z)),
  };
  const st: SeaState = {
    ctx,
    kit,
    lane: new Lane(ctx, SEA_S0, SEA_S1, 5),
    cave: new CaveCorridor(ctx),
    sun: sunVector(),
    keepouts,
    spots: newSpots(),
    falls: [],
    water: new WaterBatch(),
    occupied: [],
    owned,
    foamMat: null,
    rock(x, z) {
      const b = kit.terrain('limestone', x, z);
      b.waterY = 0;
      return b;
    },
    moss(x, z) {
      const b = kit.terrain('mossRock', x, z);
      b.waterY = 0;
      return b;
    },
  };
  return st;
}

/** Min / max / mean terrain height over a rectangular footprint (centre, right axis e, forward axis a, half extents). */
export function groundRange(
  ctx: BuildContext, cx: number, cz: number, ex: number, ez: number, ax: number, az: number, halfE: number, halfA: number,
  n = 5,
): { min: number; max: number; mean: number } {
  let mn = Infinity;
  let mx = -Infinity;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const u = ((i / (n - 1)) * 2 - 1) * halfE;
      const v = ((j / (n - 1)) * 2 - 1) * halfA;
      const h = ctx.ground.heightAt(cx + ex * u + ax * v, cz + ez * u + az * v);
      if (h < -900) continue;
      mn = Math.min(mn, h); mx = Math.max(mx, h); sum += h; cnt++;
    }
  }
  if (cnt === 0) return { min: -30, max: -30, mean: -30 };
  return { min: mn, max: mx, mean: sum / cnt };
}
