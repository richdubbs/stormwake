/**
 * ROUTE 3, THE MARKET-STALL ALLEY (secret id 'market-alley', hiding 'panel', entry 'level'): the night market's main alley (main
 * s 2542-3266, 36 m wide, heading west) has one stall front on its left bank that is not a stall front: a cracked board (the
 * barricade item at main s 2676, u -12.5) that a boat smashes through to reach the narrow back lane behind the stalls, which
 * runs 268 m south of the alley and comes back out 534 m on, a long way ahead.
 *
 * THE CLUE (named `kowloon-clue-stallseam:*`, readable from the alley 100 m before the panel): a jagged AMBER CRACK lit from behind
 * running up the wall over the panel, a cluster of five GREEN LANTERNS on a bracket beside it (every other lantern in the market is
 * orange, pink or violet), and a warm light spilling out of the crack. It is paint-and-lamp language only: no text, no arrow.
 *
 * THE BACK LANE: lantern strings across the lane every 14 m (three lanterns each, the registered `lanterns` pattern), stall awnings
 * in lit stripes along both sides, and the route's rails and lamp standards (rails.ts).
 */
import type { SceneryModule } from '../../kit/types';
import { ALLEY_PANEL } from '../../../layouts/kowloon/routes';
import { FLOOR, PAL } from './patterns';
import { PropBuilder, bar, edgeFrame, findRoute, frameAt, mainIndexOf, slab } from './kit';

export const LANTERN_SPACING_M = 14;
export const SEAM_HEIGHT_M = 8.6;

export const buildAlley: SceneryModule = (ctx) => {
  const { kit } = ctx;
  const main = mainIndexOf(ctx);

  // ───────────── THE CLUE: the lit crack and the green lanterns on the main alley's left wall ─────────────
  {
    const clue = new PropBuilder(ctx, 'kowloon-clue-stallseam');
    const hw = frameAt(ctx, 0, ALLEY_PANEL.s).halfWidth;
    const crack = clue.lit('crack', PAL.amber, FLOOR.lampIntensity + 0.4);
    const glow = clue.lit('glow', PAL.sodium, FLOOR.railIntensity);
    // a zig-zag seam up the wall: seven points, 0.7 m either side of the panel's centre line
    let prev = frameAt(ctx, 0, ALLEY_PANEL.s, -(hw - 0.15), 0.4);
    for (let i = 1; i <= 7; i++) {
      const p = frameAt(ctx, 0, ALLEY_PANEL.s + (i % 2 === 0 ? -0.7 : 0.7), -(hw - 0.15), 0.4 + (SEAM_HEIGHT_M - 0.4) * (i / 7));
      bar(crack, prev.x, prev.y, prev.z, p.x, p.y, p.z, 0.3, 0.2);
      bar(glow, prev.x, prev.y, prev.z, p.x, p.y, p.z, 1.1, 0.1);
      prev = p;
    }
    // the bracket and five green lanterns hung from it, 4 to 6 m out from the wall and 7 m over the water
    const wall = frameAt(ctx, 0, ALLEY_PANEL.s - 3, -(hw - 0.2), 8.6);
    const tip = frameAt(ctx, 0, ALLEY_PANEL.s - 3, -(hw - 6.2), 8.6);
    bar(clue.solid('bracket', 'paintedSteel'), wall.x, wall.y, wall.z, tip.x, tip.y, tip.z, 0.18, 0.18);
    const lamps = clue.lit('lanterns', PAL.green, FLOOR.lampIntensity);
    const strings = clue.solid('strings', 'paintedSteel');
    for (let i = 0; i < 5; i++) {
      const u = -(hw - 1.4 - i * 1.0);
      const f = frameAt(ctx, 0, ALLEY_PANEL.s - 3, u, 7.0 - (i % 2) * 0.5);
      const top = frameAt(ctx, 0, ALLEY_PANEL.s - 3, u, 8.6);
      lamps.sphereAt(f.x, f.y, f.z, 0.55, 0.7, 0.55, 8, 5);
      bar(strings, top.x, top.y, top.z, f.x, f.y + 0.7, f.z, 0.04, 0.04);
    }
    clue.commit({ cullDist: 380, pad: 2 });
    const spill = frameAt(ctx, 0, ALLEY_PANEL.s, -(hw - 4), 3.2);
    ctx.lights.add({ x: spill.x, y: spill.y, z: spill.z, color: '#ffc874', intensity: 520, distance: 44 });
    const green = frameAt(ctx, 0, ALLEY_PANEL.s - 3, -(hw - 3), 6.5);
    ctx.lights.add({ x: green.x, y: green.y, z: green.z, color: '#6dffb0', intensity: 360, distance: 30 });
  }

  const r = findRoute(ctx, 'market-alley');
  if (!r) return;

  // ───────────── THE BACK LANE: lantern strings across it, lit awnings along both sides ─────────────
  const tints = [PAL.lantern, PAL.pink, PAL.violet, PAL.amber] as const;
  let n = 0;
  for (let s = 18; s < r.length - 22; s += LANTERN_SPACING_M, n++) {
    const a = edgeFrame(ctx, r.branch, s, -1, 0.3, 8.6);
    const b = edgeFrame(ctx, r.branch, s, 1, 0.3, 8.6);
    const mid = frameAt(ctx, r.branch, s, 0, 8.6);
    if (main.inside(mid.x, mid.y, mid.z, 1.5)) continue;
    bar(kit.surface('paintedSteel', mid.x, mid.z, false), a.x, a.y, a.z, b.x, b.y, b.z, 0.07, 0.07);
    const lamp = kit.emissive(tints[n % tints.length]!, FLOOR.lampIntensity, mid.x, mid.z);
    for (let i = -1; i <= 1; i++) {
      const f = frameAt(ctx, r.branch, s + i * 0.6, i * (a.halfWidth * 0.5), 7.5 - Math.abs(i) * 0.4);
      lamp.sphereAt(f.x, f.y, f.z, 0.45, 0.6, 0.45, 8, 5);
    }
  }
  for (const side of [-1, 1] as const) {
    for (let s = 24, k = 0; s < r.length - 26; s += 20, k++) {
      const f = edgeFrame(ctx, r.branch, s, side, 0.6, 3.4);
      if (main.inside(f.x, f.y, f.z, 1.5)) continue;
      slab(kit.emissive(tints[(k + (side < 0 ? 0 : 2)) % tints.length]!, 1.5, f.x, f.z), f.x, f.y, f.z, 2.4, 0.18, 4.6, f.yaw);
      slab(kit.surface('timber', f.x, f.z, false), f.x, f.y - 3.4, f.z, 0.2, 3.4, 0.2, f.yaw);
    }
  }
};
