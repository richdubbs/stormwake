/**
 * LIT EDGES AND LAMP STANDARDS of every hidden route of Kowloon: what makes each interior bright and the boat readable.
 *
 *  - A lit RAIL along both water edges of the whole route (cyan on the left, hot pink on the right, the same language as the
 *    main loop), RAIL_HEIGHT_M over the water, as continuous 8 m bars (no gaps, so nothing alternates), with a small lit POST every
 *    POST_SPACING_M (every 2x at low quality).
 *  - A LAMP STANDARD every LIGHT_SPACING_M alternating sides: a pole just outside the water edge, a lit head 6 m up and a REAL
 *    LIGHT (ctx.lights) of at least FLOOR.lightCandela reaching LIGHT_REACH_M, so no point of a route is farther than
 *    LIGHT_REACH_M from a light. The lights go to the shared pool, which only keeps the nearest few alive.
 *
 * Nothing is built where a route is still inside the main loop's channel (its mouth and its rejoin): the main loop's own edge
 * markers and lights do that stretch. Nothing is built inside a channel at all except the rails themselves, which sit on the water
 * edge line (their lit strip is 0.2 m wide) and stand 0.85 m high: the boat is never covered and never hidden.
 */
import type { SceneryModule } from '../../kit/types';
import { FLOOR, LIGHT_HEIGHT_M, LIGHT_SPACING_M, PAL, POST_HEIGHT_M, POST_SPACING_M, RAIL_HEIGHT_M, sideColor } from './patterns';
import { allRoutes, bar, edgeFrame, mainIndexOf, post, type SecretRoute, towardMain } from './kit';
import { leanAt } from '../city/draw';

/** Length of one rail bar, m. */
export const RAIL_STEP_M = 8;
/** Colour of the real lights of each route (warm white, so the neon edges keep their own colours). */
export const ROUTE_LIGHT: Readonly<Record<string, string>> = {
  'atrium-skylight': '#cfeaff',
  'rain-culvert': '#bfe9ff',
  'market-alley': '#ffd9a8',
  'garage-shutter': '#ffe8c0',
  'monorail-gap': '#ffd0a0',
};
/** Each light reaches this far, m (the pool applies it as given). */
export const LIGHT_DISTANCE_M = 52;

export const buildSecretRails: SceneryModule = (ctx) => {
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const postStep = ctx.q.density >= 0.75 ? POST_SPACING_M : POST_SPACING_M * 2;

  const free = (r: SecretRoute, s: number, side: -1 | 1, out: number): boolean => {
    const f = edgeFrame(ctx, r.branch, s, side, out);
    return !main.inside(f.x, f.y, f.z, 1.5);
  };

  for (const r of allRoutes(ctx)) {
    // ── rails: continuous bars along both water edges ──
    for (const side of [-1, 1] as const) {
      const color = sideColor(side);
      for (let s0 = 0; s0 < r.length - 0.5; s0 += RAIL_STEP_M) {
        const s1 = Math.min(r.length, s0 + RAIL_STEP_M);
        const a = edgeFrame(ctx, r.branch, s0, side, -0.1, RAIL_HEIGHT_M);
        const b = edgeFrame(ctx, r.branch, s1, side, -0.1, RAIL_HEIGHT_M);
        if (main.inside((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, 1.5)) continue;
        bar(kit.emissive(color, FLOOR.railIntensity, a.x, a.z), a.x, a.y, a.z, b.x, b.y, b.z, 0.22, 0.14);
      }
      // ── posts: a small lit cap on a thin post ──
      for (let s = postStep / 2; s < r.length - 2; s += postStep) {
        if (!free(r, s, side, 0.15)) continue;
        const f = edgeFrame(ctx, r.branch, s, side, 0.15);
        post(kit.surface('paintedSteel', f.x, f.z, false), f.x, f.y - 0.4, f.z, 0.07, POST_HEIGHT_M + 0.4, 5);
        leanAt(kit.emissive(color, FLOOR.lampIntensity, f.x, f.z), f.x, f.y + POST_HEIGHT_M + 0.12, f.z, 0.26, 0.26, 0.26, f.yaw);
      }
    }

    // ── lamp standards with real lights, alternating sides ──
    let k = 0;
    for (let s = LIGHT_SPACING_M / 2; s < r.length - 4; s += LIGHT_SPACING_M, k++) {
      // the first standard of a route stands on the side the main loop is on: the other wall of a mouth stands close in
      const side: -1 | 1 = k === 0 ? towardMain(ctx, r, s) : k % 2 === 0 ? -1 : 1;
      if (!free(r, s, side, 0.6)) continue;
      const f = edgeFrame(ctx, r.branch, s, side, 0.6);
      const head = edgeFrame(ctx, r.branch, s, side, -0.5, LIGHT_HEIGHT_M);
      post(kit.surface('paintedSteel', f.x, f.z, false), f.x, f.y - 0.5, f.z, 0.16, LIGHT_HEIGHT_M + 0.5, 6);
      bar(kit.surface('paintedSteel', f.x, f.z, false), f.x, head.y, f.z, head.x, head.y, head.z, 0.14, 0.14);
      leanAt(kit.emissive(PAL.ice, FLOOR.lampIntensity, head.x, head.z), head.x, head.y - 0.14, head.z, 1.1, 0.22, 1.1, f.yaw);
      // the light hangs a little toward the water so the channel, not the wall, is what it lights
      const lit = edgeFrame(ctx, r.branch, s, side, -Math.min(6, f.halfWidth * 0.6), LIGHT_HEIGHT_M - 0.4);
      ctx.lights.add({
        x: lit.x, y: lit.y, z: lit.z, color: ROUTE_LIGHT[r.id] ?? '#e8f4ff', intensity: FLOOR.lightCandela, distance: LIGHT_DISTANCE_M,
      });
    }
  }
};
