/**
 * CALDERA ABYSS boosters (the course's own look for layout.boosters; same stretches, same push).
 *
 *   jet      steam fumaroles: crooked basalt nozzles at both edges leaning down the course, each with a glowing throat and a soft jet
 *            of steam blown forward over the water, and chevrons of broken amber foam riding on the water down the middle
 *   vortex   nothing here: the whirlpool's booster is the water itself, drawn by ../whirlpool.ts (foam arcs, stacks); no arches,
 *            rings or beams over the basin
 */
import * as THREE from 'three/webgpu';
import type { BoosterDef } from '../../../../core/types';
import type { BuildContext, SceneryModule } from '../../kit/types';
import { columnBetween, talus } from '../art/geo';
import { laneFoam, type FoamStroke } from '../art/laneFoam';
import { rock } from '../art/materials';
import { blocksRoute } from '../clear';
import { PAL, scaled } from '../common';
import { buildSprites, calderaFx, createSteamMaterial, ownedPart, shared, spriteMesh, type SpriteSeed } from '../fxKit';

function jets(ctx: BuildContext, def: BoosterDef, i: number, steam: SpriteSeed[]): number {
  const rnd = ctx.rng(`caldera:jet:${i}`);
  const span = def.s1 - def.s0;
  const n = Math.max(2, Math.round(span / 13));
  let nozzles = 0;
  for (let k = 0; k < n; k++) {
    const s = def.s0 + ((k + 0.5) * span) / n;
    for (const side of [-1, 1] as const) {
      const f = { ...ctx.frame(def.branch, s, 0, 0) };
      const hw = f.halfWidth;
      const e = { ...ctx.frame(def.branch, s, side * (hw - 0.15), 0) };
      const tl = Math.hypot(f.tx, f.tz) || 1;
      const tx = f.tx / tl;
      const tz = f.tz / tl;
      // a route's own booster may lie where another route's water begins: nothing is stood in a water that is not its own
      if (def.branch === 0 && blocksRoute(ctx, e.x, e.y, e.z, 0.5)) continue;
      const bx = e.x + f.rx * side * 1.3 - tx * 1.7;
      const bz = e.z + f.rz * side * 1.3 - tz * 1.7;
      const mx = e.x - f.rx * side * 0.35 + tx * 0.9;
      const mz = e.z - f.rz * side * 0.35 + tz * 0.9;
      const g = rock(ctx, 'sulfur', e.x, e.z, e.y, false);
      columnBetween(g, bx, e.y - 1.6, bz, mx, e.y + 1.25, mz, 0.86, 2, rnd() * 3);
      columnBetween(g, bx + tx * 0.9, e.y - 1.4, bz + tz * 0.9, mx + f.rx * side * 0.9, e.y + 0.7, mz + f.rz * side * 0.9, 0.55, 1, rnd() * 3);
      talus(g, bx, e.y - 0.4, bz, 1.2, 3, 0.62, rnd);
      ctx.kit.emissive(PAL.magmaHot, 3.0, mx, mz).sphereAt(mx + tx * 0.2, e.y + 1.34, mz + tz * 0.2, 0.42, 0.34, 0.42, 7, 4);
      for (let j = 0; j < scaled(9, ctx.q.density, 4); j++) {
        const v = 7 + rnd() * 6;
        steam.push({
          x: mx, y: e.y + 1.35, z: mz, vx: tx * v - f.rx * side * (1.2 + rnd() * 2), vy: 0.7 + rnd() * 1.5, vz: tz * v - f.rz * side * (1.2 + rnd() * 2),
          size: 0.9 + rnd() * 1.4, life: 0.9 + rnd() * 0.7, phase: (j + rnd()) / 9, seed: rnd(),
        });
      }
      nozzles++;
    }
  }
  // chevrons of broken amber foam riding the water down the middle, pointing the way
  const strokes: FoamStroke[] = [];
  for (let s = def.s0 + 5; s < def.s1 - 3; s += 11) {
    const hw = ctx.frame(def.branch, s, 0, 0).halfWidth;
    const half = Math.min(6, hw * 0.4);
    for (const arm of [-1, 1] as const) {
      strokes.push({ branch: def.branch, s0: s - 0.5, u0: arm * (half + 0.3), s1: s + 3.5, u1: -arm * 0.35, wide: 1.45, heat: 0.92 });
    }
  }
  laneFoam(ctx, `jetFoam:${i}`, strokes);
  return nozzles;
}

export const buildCalderaBoosters: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const steam: SpriteSeed[] = [];
  ctx.layout.boosters.forEach((def, i) => {
    if (def.s1 - def.s0 < 8 || def.kind !== 'jet') return;
    jets(ctx, def, i, steam);
  });
  if (steam.length === 0) return;
  const geo = buildSprites(steam, 16);
  const mesh: THREE.Mesh = spriteMesh(ctx, 'jet-fumaroles', geo, shared(fx, 'steam:jet', () => createSteamMaterial(fx, { base: [1.5, 1.05, 0.78], top: [0.86, 0.88, 0.94], alpha: 0.38 }, 'caldera:jetSteam')), { renderOrder: 7 });
  ownedPart(ctx, [mesh], [geo]);
};
