/**
 * The dark rock of the cathedral: basalt buttresses standing out of the glacier walls from under the water, each a main mass with
 * a smaller one or two against its flanks. They are the cliff's only rock (the ice material paints none), so where stone meets ice
 * there is a hard broken edge, snow lies on their steps, and they stand proud of the face. Never over the racing water.
 */
import type { BuildContext } from '../kit/types';
import { CRAG_REACH, crag } from './forms';
import { mainFrame, shared } from './kit';
import { wallPoint } from './props';
import { sharedOf } from './secrets/kit';

/** Main distance, side, summit over the water (m), half length along the wall, half depth into it. */
export const OUTCROPS: ReadonlyArray<readonly [s: number, side: 1 | -1, high: number, along: number, deep: number]> = [
  [566, 1, 14, 7, 3.4], [652, -1, 18, 8.5, 3.8], [746, 1, 10, 6, 3], [872, -1, 15, 8, 3.6], [906, 1, 22, 9, 4],
  [1044, 1, 12, 7, 3.2], [1136, -1, 21, 10, 4.2], [1196, 1, 9, 5.5, 2.8], [1238, -1, 16, 7.5, 3.6], [1348, -1, 12, 7, 3.2],
  [1452, -1, 19, 8, 3.8], [1668, 1, 14, 8, 3.6], [1744, -1, 10, 6.5, 3], [1862, 1, 17, 8.5, 3.8],
];

/** How far the foot of an outcrop stays outside the channel's edge at the least (m). */
export const OUTCROP_CLEAR_M = 0.6;

export function buildOutcrops(ctx: BuildContext, skipped: (s: number, side: 1 | -1, margin: number) => boolean): number {
  const clear = sharedOf(ctx).clear;
  const mats = shared(ctx);
  const rnd = ctx.rng('fjord:outcrops');
  const coarse = ctx.q.quality === 'low';
  let built = 0;
  for (const [s, side, high, along, deep] of OUTCROPS) {
    // (the draws are made whether the outcrop stands or not, so one skipped does not move the others)
    const seed = Math.floor(rnd() * 1e9);
    const flank = [0, 1].map(() => ({ at: 0.75 + rnd() * 0.35, high: 0.32 + rnd() * 0.3, size: 0.48 + rnd() * 0.2, seed: Math.floor(rnd() * 1e9) }));
    if (skipped(s, side, along + 4) || skipped(s - along, side, 3) || skipped(s + along, side, 3)) continue;
    const parts = [{ ds: 0, high, along, deep, seed }];
    if (!coarse) flank.forEach((f, k) => parts.push({ ds: (k === 0 ? -1 : 1) * along * f.at, high: high * f.high, along: along * f.size, deep: deep * f.size, seed: f.seed }));
    for (const p of parts) {
      const at = s + p.ds;
      const foot = wallPoint(ctx, at, side, 1.5);
      if (!foot) continue;
      const f = mainFrame(ctx, at, 0, 0);
      // set by the nearest the face comes across its width half way up it, its front standing well out of that; whatever of it
      // would reach over the channel is pressed back, and where that would leave only a tip showing it is not built
      const half = Math.min(9, p.high * 0.55);
      const faces = [-0.8, 0, 0.8].map((k) => wallPoint(ctx, at + k * p.along, side, half)?.d).filter((d): d is number => d !== undefined);
      if (faces.length === 0) continue;
      const face = Math.min(...faces);
      const out = Math.max(face - p.deep * 0.2, p.deep * 0.75 + OUTCROP_CLEAR_M);
      if (out > face + p.deep * 0.5) continue;
      const c = mainFrame(ctx, at, side * (f.halfWidth + out), 0);
      const edge = mainFrame(ctx, at, side * f.halfWidth, 0);
      const fit = (v: [number, number, number]): void => {
        const beyond = -((v[0] - edge.x) * foot.nx + (v[2] - edge.z) * foot.nz);
        if (beyond >= OUTCROP_CLEAR_M) return;
        v[0] -= foot.nx * (OUTCROP_CLEAR_M - beyond); v[2] -= foot.nz * (OUTCROP_CLEAR_M - beyond);
      };
      const next = mainFrame(ctx, at + 4, side * (f.halfWidth + out), 0);
      const along = [-1, 0, 1].map((t) => mainFrame(ctx, at + t * p.along * 0.9, side * (f.halfWidth + out), 0));
      if (along.some((q) => clear.blockedColumn(q.x, q.z, f.cy - 4, f.cy + p.high, p.deep * CRAG_REACH + 0.5, 0, at))) continue;
      // the summit leans back with the cliff, so it stays bedded in it as the face recedes
      const top = wallPoint(ctx, at, side, p.high * 0.7);
      const back = top ? Math.max(0, Math.min(p.deep * 1.6, top.d - face)) : 0;
      const g = ctx.kit.custom(mats.outcrop, c.x, c.z, true);
      g.waterY = f.cy;
      crag(g, {
        x: c.x, z: c.z, y0: f.cy - 4, y1: f.cy + p.high, rx: p.along, rz: p.deep, yaw: Math.atan2(-(next.z - c.z), next.x - c.x),
        seed: p.seed, layers: p.high > 12 ? 5 : 3, sides: 9, leanX: -foot.nx * back, leanZ: -foot.nz * back, fit,
      });
      built++;
    }
  }
  return built;
}
