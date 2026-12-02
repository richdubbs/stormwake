/**
 * ROUTE 2, THE RAIN-CURTAIN CULVERT (secret id 'rain-culvert', hiding 'curtain', entry 'level'): a storm drain in the left wall of
 * the flooded station hall (main s 1356-1715). A veil of falling water (the curtain item at the mouth) hangs over the opening, and
 * behind it a tiled service culvert runs 366 m under the hall with two big penstock pipes along its walls, a gold core and a jet of
 * water that pushes a boat on.
 *
 * THE CLUE (named `kowloon-clue-raincurtain:*`, readable from the hall's right bank 60 m and more away): a bright ARCH in the
 * tiled wall around the opening, two steel posts with a lit cyan strip, a lintel with a lit drain grate (seven white slots), and a
 * few lit drips falling from it. Every other wall of the hall is tiled and blank; this one has a lit drain mouth with water coming
 * out of it, which is odd enough to look at and says what it is.
 *
 * THE CULVERT ITSELF: two penstock pipes (steel ducts 1.5 m across at 3.2 m over the water) along both walls from the mouth to the
 * exit, with a lit amber valve every 18 m (the registered `valves` pattern), and the route's rails and lamp standards (rails.ts).
 */
import type { SceneryModule } from '../../kit/types';
import { FLOOR, PAL } from './patterns';
import { PropBuilder, bar, edgeFrame, findRoute, frameAt, mainIndexOf, slab } from './kit';

export const ARCH_HEIGHT_M = 10.4;
export const GRATE_SLOTS = 7;
export const PIPE_HEIGHT_M = 3.2;
export const VALVE_SPACING_M = 18;

export const buildCulvert: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'rain-culvert');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const veil = ctx.layout.curtains.find((c) => c.branch === r.branch);
  const veilS = veil ? veil.s : 14;

  // ───────────── THE CLUE: the arch behind the veil ─────────────
  {
    const clue = new PropBuilder(ctx, 'kowloon-clue-raincurtain');
    // the arch stands a little behind the veil, where the route's channel is fully beyond the hall's wall
    let s = veilS + 6;
    for (let k = 0; k < 6; k++, s += 4) {
      const a = edgeFrame(ctx, r.branch, s, -1, 0.5);
      const b = edgeFrame(ctx, r.branch, s, 1, 0.5);
      if (!main.inside(a.x, a.y, a.z, 1.5) && !main.inside(b.x, b.y, b.z, 1.5)) break;
    }
    const l = edgeFrame(ctx, r.branch, s, -1, 0.5);
    const rr = edgeFrame(ctx, r.branch, s, 1, 0.5);
    const mid = frameAt(ctx, r.branch, s, 0, 0);
    const w = Math.hypot(rr.x - l.x, rr.z - l.z);
    const steel = clue.solid('frame', 'paintedSteel');
    const strip = clue.lit('strip', PAL.cyan, FLOOR.lampIntensity);
    const grate = clue.lit('grate', PAL.ice, FLOOR.lampIntensity);
    for (const p of [l, rr]) {
      slab(steel, p.x, p.y - 0.4, p.z, 1.5, ARCH_HEIGHT_M + 0.4, 1.5, p.yaw);
      slab(strip, p.x, p.y, p.z, 0.3, ARCH_HEIGHT_M - 0.4, 1.56, p.yaw);
    }
    slab(steel, mid.x, mid.y + ARCH_HEIGHT_M, mid.z, w + 1.6, 2.4, 1.7, mid.yaw);
    slab(strip, mid.x, mid.y + ARCH_HEIGHT_M - 0.25, mid.z, w - 1.4, 0.3, 1.78, mid.yaw);
    // the drain grate: seven white slots across the lintel
    for (let i = 0; i < GRATE_SLOTS; i++) {
      const f = frameAt(ctx, r.branch, s, (i / (GRATE_SLOTS - 1) - 0.5) * (w - 4), 0);
      slab(grate, f.x, f.y + ARCH_HEIGHT_M + 0.55, f.z, 0.7, 1.3, 1.76, f.yaw);
    }
    // lit drips: thin bars hanging from the lintel, spread across it by the seeded generator
    const rnd = ctx.rng('kowloon:secret:drips');
    const drips = clue.lit('drips', '#bfeaff', FLOOR.railIntensity);
    for (let i = 0; i < 9; i++) {
      const f = frameAt(ctx, r.branch, s, (rnd() - 0.5) * (w - 3), 0);
      const len = 3.4 + rnd() * 1.6;
      slab(drips, f.x, f.y + ARCH_HEIGHT_M - len, f.z, 0.1, len, 0.1, f.yaw);
    }
    clue.commit({ cullDist: 420, pad: 2 });
    ctx.lights.add({ x: mid.x, y: mid.y + 6, z: mid.z, color: '#9fe3ff', intensity: 600, distance: 50 });
  }

  // ───────────── THE PENSTOCKS: ducts along both walls with a lit valve every 18 m ─────────────
  const STEP = 8;
  for (const side of [-1, 1] as const) {
    for (let s0 = veilS + 12; s0 < r.length - 24; s0 += STEP) {
      const s1 = Math.min(r.length - 24, s0 + STEP);
      const a = edgeFrame(ctx, r.branch, s0, side, 0.25, PIPE_HEIGHT_M);
      const b = edgeFrame(ctx, r.branch, s1, side, 0.25, PIPE_HEIGHT_M);
      if (main.inside((a.x + b.x) / 2, a.y, (a.z + b.z) / 2, 1.5)) continue;
      bar(kit.surface('rustSteel', a.x, a.z, false), a.x, a.y, a.z, b.x, b.y, b.z, 1.5, 1.5);
    }
    for (let s = veilS + 12 + VALVE_SPACING_M / 2; s < r.length - 24; s += VALVE_SPACING_M) {
      const f = edgeFrame(ctx, r.branch, s, side, -0.6, PIPE_HEIGHT_M);
      if (main.inside(f.x, f.y, f.z, 1.5)) continue;
      kit.emissive(PAL.amber, FLOOR.lampIntensity, f.x, f.z).boxAt(f.x, f.y, f.z, 0.5, 0.5, 0.7, f.yaw);
    }
  }
};
