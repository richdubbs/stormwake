/**
 * ROUTE 1, THE ATRIUM SKYLIGHT (secret id 'atrium-skylight', hiding 'jump', entry 'jump'): the course's signature hidden route.
 * A tilted off-ramp on the highway's right bank (main s 764) throws a boat onto a roof deck 9 m up, the deck ends in a pane of
 * glass that shatters (the masonry item on the route), under it is a flooded shopping mall with a neon dragon coiled over its
 * pool, and the front foyer doors (two barricade leaves) let the boat out onto the Metro Torrent.
 *
 * THE CLUE (named `kowloon-clue-skylight:*`, readable from the highway 150 m before the ramp): a big glass SKYLIGHT, 22 m long,
 * lit cyan from inside with amber mullions, standing on the roof deck on the side that faces the highway, a cyan beacon mast at
 * its far end 16 m tall, and a row of lamp posts along the highway's right wall running up to the ramp. Nobody builds a lit
 * skylight on a roof for no reason: it says "there is a room under this deck".
 *
 * THE MALL (route s from 72 m before the pool to 100 m past it): shop fronts with lit signs along both walls, a lit pilaster
 * between them, the DRAGON (a chain of 18 lit ellipsoids that coils over the pool, gold head with horns and whiskers, pink spines:
 * it hangs at least DRAGON_MIN_H_M over the pool's water, so a boat's flight never meets it), and a lit foyer frame at the door
 * leaves. Everything is world geometry; the lights are the route's lamp standards (rails.ts) plus a cyan light under the skylight,
 * a pink one at the dragon's head and a warm one over the foyer. Nothing flashes: the dragon is still, the signs are steady.
 */
import type { SceneryModule } from '../../kit/types';
import { xf } from '../../kit/GeoBuilder';
import { ATRIUM_RAMP_S } from '../../../layouts/kowloon/routes';
import { FLOOR, PAL } from './patterns';
import {
  PropBuilder, TAU, bar, clamp, dirOf, edgeFrame, findRoute, frameAt, leavesMainAt, mainIndexOf, offset, post, rightOf, slab, towardMain,
} from './kit';

export const SKYLIGHT_LENGTH_M = 22;
export const SKYLIGHT_SPAN_M = 13;
export const SKYLIGHT_RIDGE_M = 6;
export const SKYLIGHT_MAST_M = 16;
/** The dragon: segments, how high over the pool it hangs at the lowest, and its length. */
export const DRAGON_SEGMENTS = 18;
export const DRAGON_MIN_H_M = 18;
export const DRAGON_LENGTH_M = 96;
/** The mall's shop blocks: one per wall per FRONTAGE_SPACING_M (the registered `frontage` pattern), each this long. */
export const FRONTAGE_SPACING_M = 56;
export const FRONTAGE_LENGTH_M = 24;

export const buildAtrium: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'atrium-skylight');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const items = ctx.layout;
  const glass = items.destructibles.find((d) => d.branch === r.branch && d.kind === 'masonry');
  const ring = items.rings.find((g) => g.branch === r.branch);
  const leaves = items.destructibles.filter((d) => d.branch === r.branch && d.kind === 'barricade');
  const lipS = glass ? glass.s + 5 : r.length * 0.3;
  const poolS = ring ? ring.s - 20 : r.length * 0.55;
  const foyerS = leaves.length > 0 ? Math.min(...leaves.map((l) => l.s)) : r.length * 0.88;

  // ───────────── THE CLUE: skylight on the deck, beacon mast, lamp posts along the highway ─────────────
  {
    const clue = new PropBuilder(ctx, 'kowloon-clue-skylight');
    const half = SKYLIGHT_SPAN_M / 2;
    const L2 = SKYLIGHT_LENGTH_M / 2;
    // on the deck's side that faces the highway, at the first place where the whole skylight stands clear of the main
    // loop's footprint (in plan: nothing of it may hang over the highway's water)
    const at = (s: number): { side: -1 | 1; c: ReturnType<typeof frameAt> } => {
      const side = towardMain(ctx, r, s);
      return { side, c: frameAt(ctx, r.branch, s, side * (frameAt(ctx, r.branch, s).halfWidth + half + 3.5), 0.2) };
    };
    const clearAt = (s: number): boolean => {
      const { c } = at(s);
      for (const du of [-half, 0, half]) for (const ds of [-L2, 0, L2]) {
        const p = offset(c, du, ds);
        if (main.inside(p.x, c.y, p.z, 4, 80)) return false;
      }
      return true;
    };
    let s0 = clamp(leavesMainAt(ctx, r, 4) + L2 + 2, 20, Math.max(20, lipS - SKYLIGHT_LENGTH_M));
    for (let k = 0; k < 24 && !clearAt(s0) && s0 < lipS - SKYLIGHT_LENGTH_M; k++) s0 += 4;
    const c = at(s0).c;
    const d = dirOf(c);
    const rt = rightOf(d);
    const tilt = Math.atan2(SKYLIGHT_RIDGE_M, half);
    const paneW = Math.hypot(half, SKYLIGHT_RIDGE_M);
    const glassGeo = clue.lit('glass', '#9fe8ff', FLOOR.lampIntensity);
    for (const sgn of [-1, 1] as const) {
      // the two slopes of the roof: centred half/2 to each side of the ridge, rolled down toward the eaves
      glassGeo.box(xf(c.x + rt.x * sgn * (half / 2), c.y + SKYLIGHT_RIDGE_M / 2 + 0.6, c.z + rt.z * sgn * (half / 2), paneW, 0.22, SKYLIGHT_LENGTH_M, c.yaw, 0, -sgn * tilt));
    }
    const mullions = clue.lit('mullions', PAL.amber, FLOOR.lampIntensity);
    const sill = clue.lit('sill', PAL.pink, FLOOR.lampIntensity);
    const rafters = 6;
    for (let i = 0; i <= rafters; i++) {
      const ds = (i / rafters - 0.5) * SKYLIGHT_LENGTH_M;
      const rx = c.x + d.x * ds; const rz = c.z + d.z * ds;
      for (const sgn of [-1, 1] as const) {
        bar(mullions, rx, c.y + SKYLIGHT_RIDGE_M + 0.8, rz, rx + rt.x * sgn * half, c.y + 0.6, rz + rt.z * sgn * half, 0.26, 0.2);
      }
    }
    for (const sgn of [-1, 1] as const) {
      const a = offset(c, sgn * half, -L2); const b = offset(c, sgn * half, L2);
      bar(sill, a.x, c.y + 0.7, a.z, b.x, c.y + 0.7, b.z, 0.4, 0.3);
    }
    const ra = offset(c, 0, -L2); const rb = offset(c, 0, L2);
    bar(mullions, ra.x, c.y + SKYLIGHT_RIDGE_M + 0.9, ra.z, rb.x, c.y + SKYLIGHT_RIDGE_M + 0.9, rb.z, 0.4, 0.3);
    // legs under the eaves so it never hovers, whatever stands under it
    const legs = clue.solid('legs', 'paintedSteel');
    for (const sgn of [-1, 1] as const) for (const e of [-1, 1] as const) {
      const p = offset(c, sgn * half, e * (L2 - 1));
      post(legs, p.x, c.y - 12, p.z, 0.35, 12.8, 6);
    }
    // the beacon mast at the far end, away from the ramp
    const far = offset(c, 0, L2 + 2);
    post(legs, far.x, c.y - 10, far.z, 0.25, SKYLIGHT_MAST_M + 10, 6);
    const beacon = clue.lit('beacon', PAL.cyan, FLOOR.lampIntensity + 0.4);
    beacon.sphereAt(far.x, c.y + SKYLIGHT_MAST_M + 0.8, far.z, 1.1, 1.1, 1.1, 10, 6);
    beacon.boxAt(far.x, c.y + SKYLIGHT_MAST_M - 1.4, far.z, 3.2, 0.3, 0.3, c.yaw);
    ctx.lights.add({ x: c.x, y: c.y + SKYLIGHT_RIDGE_M + 4, z: c.z, color: '#9fe8ff', intensity: 620, distance: 58 });

    // lamp posts along the highway's right wall running up to the ramp and the deck: 3 m posts with cyan heads
    const heads = clue.lit('posts', PAL.cyan, FLOOR.lampIntensity);
    const stems = clue.solid('stems', 'paintedSteel');
    for (let s = ATRIUM_RAMP_S - 60; s <= ATRIUM_RAMP_S + 24; s += 12) {
      const f = frameAt(ctx, 0, s, frameAt(ctx, 0, s).halfWidth + 0.4, 0);
      post(stems, f.x, f.y - 0.4, f.z, 0.08, 3.4, 5);
      heads.boxAt(f.x, f.y + 3.2, f.z, 0.45, 0.45, 0.45, f.yaw);
    }
    clue.commit({ cullDist: 520, pad: 4 });
  }

  // ───────────── THE MALL: shop fronts, pilasters ─────────────
  // one shop block per wall every FRONTAGE_SPACING_M (the left wall's blocks half a period after the right wall's): a lit window
  // wall 24 m long with a sign band above and a dark sill under it, a pilaster with a lit strip at each end. The registered
  // `frontage` pattern: blocks 56 m apart on a wall pass at 2.2 Hz at the very top speed, under the 2.5 Hz limit at any contrast.
  const tints = [PAL.cyan, PAL.pink, PAL.amber, PAL.green, PAL.violet] as const;
  let n = 0;
  for (let s = poolS - 70; s <= poolS + 110; s += FRONTAGE_SPACING_M / 2, n++) {
    const side: -1 | 1 = n % 2 === 0 ? 1 : -1;
    const f = edgeFrame(ctx, r.branch, s, side, -0.45, 0);
    if (main.inside(f.x, f.y, f.z, 1.5)) continue;
    const tint = tints[n % tints.length]!;
    slab(kit.emissive(tint, 1.6, f.x, f.z), f.x, f.y + 1.5, f.z, 0.3, 3.6, FRONTAGE_LENGTH_M, f.yaw);
    slab(kit.emissive(PAL.sodium, 2.6, f.x, f.z), f.x, f.y + 5.6, f.z, 0.34, 0.55, FRONTAGE_LENGTH_M, f.yaw);
    slab(kit.surface('darkConcrete', f.x, f.z, false), f.x, f.y + 0.2, f.z, 0.5, 1.3, FRONTAGE_LENGTH_M + 0.4, f.yaw);
    for (const e of [-1, 1] as const) {
      const g = edgeFrame(ctx, r.branch, s + e * (FRONTAGE_LENGTH_M / 2 + 0.4), side, -0.5, 0);
      if (main.inside(g.x, g.y, g.z, 1.5)) continue;
      slab(kit.surface('concrete', g.x, g.z, false), g.x, g.y, g.z, 0.8, 8, 0.9, g.yaw);
      slab(kit.emissive(PAL.ice, FLOOR.railIntensity, g.x, g.z), g.x, g.y + 0.5, g.z, 0.86, 6.5, 0.22, g.yaw);
    }
  }

  // the foyer frame: a portal over the door leaves, lit pink and gold (only where it clears the main loop's channel)
  {
    const s = foyerS - 5;
    const l = edgeFrame(ctx, r.branch, s, -1, 0.5, 0);
    const rr = edgeFrame(ctx, r.branch, s, 1, 0.5, 0);
    if (!main.inside(l.x, l.y, l.z, 1.5) && !main.inside(rr.x, rr.y, rr.z, 1.5)) {
      for (const p of [l, rr]) {
        slab(kit.surface('paintedSteel', p.x, p.z, false), p.x, p.y, p.z, 1.2, 9.2, 1.2, p.yaw);
        slab(kit.emissive(PAL.gold, FLOOR.lampIntensity, p.x, p.z), p.x, p.y + 0.6, p.z, 0.3, 8, 1.26, p.yaw);
      }
      const top = frameAt(ctx, r.branch, s, 0, 9.2);
      const w = Math.hypot(rr.x - l.x, rr.z - l.z);
      slab(kit.emissive(PAL.pink, FLOOR.lampIntensity, top.x, top.z), top.x, top.y, top.z, w, 0.9, 1.1, top.yaw);
      slab(kit.emissive(PAL.gold, FLOOR.lampIntensity, top.x, top.z), top.x, top.y + 0.9, top.z, w - 2, 0.3, 1.2, top.yaw);
    }
  }

  // ───────────── THE DRAGON ─────────────
  {
    const s0 = poolS - 30;
    const base = frameAt(ctx, r.branch, poolS).y;
    const pts: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 0; i < DRAGON_SEGMENTS; i++) {
      const t = i / (DRAGON_SEGMENTS - 1);
      const s = s0 + DRAGON_LENGTH_M * t;
      const hw = frameAt(ctx, r.branch, s).halfWidth;
      const f = frameAt(ctx, r.branch, s, Math.sin(t * TAU * 1.5 + 0.6) * hw * 0.45, 0);
      pts.push({ x: f.x, y: Math.max(f.y, base) + DRAGON_MIN_H_M + 3 + 2.2 * Math.sin(t * TAU + 1.2), z: f.z });
    }
    const body = kit.emissive(PAL.cyan, 2.4, pts[0]!.x, pts[0]!.z);
    const spine = kit.emissive(PAL.pink, 2.6, pts[0]!.x, pts[0]!.z);
    const gold = kit.emissive(PAL.gold, 2.9, pts[0]!.x, pts[0]!.z);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const next = pts[Math.min(pts.length - 1, i + 1)]!;
      const prev = pts[Math.max(0, i - 1)]!;
      const dx = next.x - prev.x; const dy = next.y - prev.y; const dz = next.z - prev.z;
      const t = i / (pts.length - 1);
      const rad = i === 0 ? 2.6 : 2.0 - 1.35 * t;
      (i === 0 ? gold : body).sphere(xf(p.x, p.y, p.z, rad, rad * 0.92, rad * 1.5, Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz))), 10, 6);
      if (i > 0 && i % 2 === 0) spine.cylAt(p.x, p.y + rad * 0.8, p.z, 0.4, 0.04, 1.5 + (1 - t) * 0.8, 5, 'none');
    }
    // the head faces back down the pool (toward the oncoming boat): eyes, horns and whiskers
    const h = pts[0]!;
    const n1 = pts[1]!;
    const fl = Math.hypot(h.x - n1.x, h.z - n1.z) || 1;
    const fwd = { x: (h.x - n1.x) / fl, z: (h.z - n1.z) / fl };
    const rt = rightOf(fwd);
    for (const sgn of [-1, 1] as const) {
      spine.sphereAt(h.x + rt.x * sgn * 1.5 + fwd.x * 2.6, h.y + 0.8, h.z + rt.z * sgn * 1.5 + fwd.z * 2.6, 0.45, 0.45, 0.45, 8, 5);
      gold.cylAt(h.x + rt.x * sgn, h.y + 1.9, h.z + rt.z * sgn, 0.35, 0.03, 2.4, 5, 'none');
      bar(spine, h.x + fwd.x * 3.4, h.y - 0.4, h.z + fwd.z * 3.4,
        h.x + fwd.x * 7.5 + rt.x * sgn * 3.2, h.y - 2.4, h.z + fwd.z * 7.5 + rt.z * sgn * 3.2, 0.12, 0.12);
    }
    ctx.lights.add({ x: h.x, y: h.y - 2, z: h.z, color: '#ff6fc1', intensity: 520, distance: 50 });
  }

  // a light over the foyer so the way out is the brightest thing of the last stretch
  const fo = frameAt(ctx, r.branch, foyerS - 12, 0, 7);
  ctx.lights.add({ x: fo.x, y: fo.y, z: fo.z, color: '#ffe0a8', intensity: 520, distance: 52 });
};
