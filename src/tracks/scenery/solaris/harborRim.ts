/**
 * The tops of the harbor cuttings (main s 2150-2690): the working town above the quay walls. Small painted houses with
 * tiled roofs, cypress, olive and shrub, and bougainvillea spilling over the lip, so the channel no longer runs between
 * two bare strata walls under an empty skyline.
 *
 * Art only, and all of it back from the route's edge on ground that is already above the water. High presets and up.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { LFrame } from './harborGeo';
import { bougainvillea, cypress, olive, shrub } from './worldFlora';
import { lite, P, paintAt, type PaintIndex } from './worldPaint';

const S0 = 2150;
const S1 = 2690;
/** Ground already taken: [s, half window, side (0 both)] (colossus, lighthouse, cranes, stoa and yard). */
const TAKEN: ReadonlyArray<readonly [number, number, number]> = [
  [2300, 30, 0], [2414, 18, 0], [2432, 18, 1], [2548, 18, 1], [2602, 24, 0], [2645, 26, 1], [2660, 18, -1],
];
const WALLS: readonly PaintIndex[] = [P.white, P.cream, P.ochre, P.peach, P.white, P.rose, P.sand];
const ROOFS: readonly PaintIndex[] = [P.tileRed, P.tileOrange, P.tileBrown];

export function buildRim(ctx: BuildContext): void {
  if (lite(ctx)) return;
  const rnd = ctx.rng('solaris:harbor-rim');
  const nodes: Array<{ x: number; y: number; z: number; w: number; s: number; main: boolean }> = [];
  for (let b = 0; b < ctx.spline.branchCount; b++) {
    for (const n of ctx.spline.samples(b)) nodes.push({ x: n.x, y: n.y, z: n.z, w: n.w, s: n.s, main: b === 0 });
  }
  const nearRoute = (x: number, z: number, s: number): boolean => nodes.some((n) => {
    if (n.main && Math.abs(n.s - s) < 90) return false; // this stretch itself: handled by the lateral offset
    const r = n.w + 13;
    return (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z) < r * r;
  });
  const gap = 15 / Math.max(0.5, ctx.q.density);
  for (const side of [-1, 1] as const) {
    for (let s = S0 + rnd() * 8; s < S1; s += gap * (0.75 + rnd() * 0.5)) {
      if (TAKEN.some(([at, half, sd]) => (sd === 0 || sd === side) && Math.abs(s - at) < half)) continue;
      const hw = ctx.frame(0, s, 0, 0).halfWidth;
      const off = 4.4 + rnd() * 4.5; // close behind the lip, so the roofs show from the channel
      const f = ctx.frame(0, s, side * (hw + off), 0);
      const x = f.x;
      const z = f.z;
      const cy = f.cy;
      const yaw = f.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2); // +Z toward the channel
      const hs = [[0, 0], [3.2, 0], [-3.2, 0], [0, 3.2], [0, -3.2]].map(([dx, dz]) => ctx.ground.heightAt(x + dx!, z + dz!));
      const g = Math.min(...hs);
      if (!(g > cy + 4 && g < cy + 24 && Math.max(...hs) - g < 3.5) || nearRoute(x, z, s)) continue;
      const at = { ctx, x, z };
      const kind = rnd();
      if (kind < 0.5) {
        const w = 4.6 + rnd() * 3.4;
        const d = 4 + rnd() * 1.8;
        const h = 3.4 + rnd() * 3.2;
        const F = new LFrame(x, g - 0.2, z, yaw + (rnd() - 0.5) * 0.35);
        const wall = paintAt(ctx, WALLS[Math.floor(rnd() * WALLS.length)]!, x, z);
        wall.box(F.m(0, h / 2 - 1, 0, w, h + 2, d));
        const roof = paintAt(ctx, ROOFS[Math.floor(rnd() * ROOFS.length)]!, x, z);
        roof.prism(F.m(0, h, 0), [-w / 2 - 0.4, 0, w / 2 + 0.4, 0, 0, 1.3 + rnd() * 0.7], d + 0.7);
        const dark = paintAt(ctx, rnd() < 0.55 ? P.blue : P.shadow, x, z, false);
        dark.box(F.m((rnd() - 0.5) * (w - 2.2), 1.0, d / 2, 0.95, 2.0, 0.14));
        for (const wx of [-0.28, 0.28]) dark.box(F.m(wx * w, h - 1.15, d / 2, 0.8, 1.05, 0.14));
        paintAt(ctx, P.stonePale, x, z).box(F.m(0, h - 0.02, 0, w + 0.45, 0.22, d + 0.45)); // eaves course
        if (rnd() < 0.55) {
          const q = F.point((rnd() < 0.5 ? -1 : 1) * (w / 2 + 0.7), 0, d / 2, new THREE.Vector3());
          cypress(at, q.x, g - 0.3, q.z, 4 + rnd() * 3.5, rnd);
        }
      } else if (kind < 0.72) {
        const n = 1 + Math.floor(rnd() * 3);
        for (let i = 0; i < n; i++) cypress(at, x + (rnd() - 0.5) * 5, g - 0.4, z + (rnd() - 0.5) * 5, 4.5 + rnd() * 4.5, rnd);
      } else if (kind < 0.88) olive(at, x, g - 0.3, z, 1.6 + rnd() * 1.1, rnd);
      else shrub(at, x, g - 0.35, z, 1.4 + rnd() * 1.4, rnd);
      // bougainvillea along the lip in front, where the lip is level with the plot
      if (rnd() < 0.4) {
        const lip = ctx.frame(0, s, side * (hw + 1.7), 0);
        const lx = lip.x;
        const lz = lip.z;
        const tx = lip.tx;
        const tz = lip.tz;
        const gl = ctx.ground.heightAt(lx, lz);
        if (gl > cy + 4 && Math.abs(gl - g) < 3) bougainvillea(at, lx, gl - 0.2, lz, tx, tz, 3 + rnd() * 3.5, rnd);
      }
    }
  }
}
