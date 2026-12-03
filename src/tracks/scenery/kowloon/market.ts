/**
 * THE NIGHT MARKET CANALS (main loop s 2470 to 3266): narrow lanes of shophouses with shuttered windows, iron balconies and
 * rooftop clutter over half-drowned shopfronts; scalloped striped awnings on struts with hanging goods and lanterns; dense neon
 * signs overhanging the water; lantern strings and washing lines strung wall to wall. And the market ARCADE (s 2548 to 2672): a
 * vaulted street with timber and steel arch ribs, shop bays and signs along both walls, lanterns on cables and a built portal with
 * a hoarding at each mouth.
 *
 * Relief on the wall plane is at most 1.25 m; anything farther out over the water is 8 m or more above it.
 */
import type { ClothPlacement } from '../kit/fx';
import type { BuildContext, SceneryModule } from '../kit/types';
import { Headroom, PAL, dressable, edgeAt, pointAt, type EdgePoint } from './kit';
import { ball, leanAt, L, staticDraw, type Draw, type PaintName } from './city/draw';
import { lantern, lanternString, type Glow } from './city/models';
import { GROUND_M, NEON_PAINTS, bladeSign, buildBlocks, wallBlocked, wallSign } from './blocks';

/** Wall dressing of the canals: the underpass (past the viaduct's piers) and the market either side of the arcade. */
export const CANAL_RANGES: ReadonlyArray<readonly [number, number]> = [[2470, 2546], [2674, 3264]];

const ep = (): EdgePoint => ({} as EdgePoint);
const LANTERNS: readonly string[] = [PAL.lantern, PAL.amber, PAL.pink, PAL.sodium];
const AWNINGS: readonly PaintName[] = ['red', 'blue', 'green', 'orange', 'teal', 'red'];

/** One stall frontage: a striped awning on struts with a scalloped valance, hanging goods and a lantern or two. */
function awning(ctx: BuildContext, draw: Draw, glow: Glow, r: () => number, s: number, side: -1 | 1, len: number): void {
  const P = (q: number, out: number, dy: number): [number, number, number] => { const e = edgeAt(ctx.spline, q, side, out, ep()); return [e.x, e.water + dy, e.z]; };
  const e = edgeAt(ctx.spline, s, side, 0, ep());
  const nx = -side * Math.cos(e.yaw); const nz = side * Math.sin(e.yaw);
  const paint = AWNINGS[Math.floor(r() * AWNINGS.length)]!;
  const a = s - len / 2; const b = s + len / 2;
  const hi = GROUND_M + 0.25; const lo = GROUND_M - 0.55;
  draw.quad(L.awning, paint, P(a, -1.22, lo), P(b, -1.22, lo), P(a, -0.12, hi), P(b, -0.12, hi), [0, 1, 0], [a, 0, b, 1.4]);
  draw.quad(L.awning, paint, P(a, -1.22, lo), P(b, -1.22, lo), P(a, -0.12, hi), P(b, -0.12, hi), [0, -1, 0], [a, 0, b, 1.4]);
  draw.quad(L.awning, paint, P(a, -1.23, lo - 0.34), P(b, -1.23, lo - 0.34), P(a, -1.23, lo), P(b, -1.23, lo), [nx, 0, nz], [a, 0, b, 0.34]);
  for (const q of [a + 0.15, b - 0.15]) { const p = P(q, -1.18, lo); const w = P(q, -0.14, lo - 0.9); draw.beam(L.plain, 'black', p[0], p[1], p[2], w[0], w[1], w[2], 0.07); }
  for (let q = a + 0.6; q < b - 0.4; q += draw.lite === 2 ? 3.4 : draw.lite ? 2.3 : 1.15) {
    const p = P(q, -0.95, lo - 0.62);
    const roll = r();
    if (roll < 0.34) lantern(glow, draw, p[0], p[1], p[2], LANTERNS[Math.floor(r() * 4)]!, 0.24, false, true);
    else if (roll < 0.7) draw.box(roll < 0.52 ? L.awning : L.planks, roll < 0.52 ? 'orange' : 'bamboo', p[0], p[1] + 0.05, p[2], 0.26, 0.5 + r() * 0.3, 0.26);
  }
  const g = P(s, -1.2, lo - 0.02);
  leanAt(glow(PAL.sodium, 1.5, g[0], g[2]), g[0], g[1], g[2], 0.06, 0.07, len - 0.3, e.yaw);
}

function canals(ctx: BuildContext, draw: Draw, glow: Glow): void {
  buildBlocks(ctx, {
    salt: 'kowloon:market', ranges: CANAL_RANGES, kinds: [['shophouse', 0.62], ['tenement', 0.2], ['tiled', 0.18]],
    roof: (s) => (s > 2470 && s < 2546 ? 15 : 14.5), vary: 9, slots: 0.14, shops: true, relief: 1.15, signs: 0.75,
  });
  const r = ctx.rng('kowloon:canals');
  for (const side of [-1, 1] as const) {
    for (const [from, to] of CANAL_RANGES) {
      for (let s = from + 4; s < to - 4;) {
        const len = 3.4 + r() * 3.4;
        const ok = [s - len / 2, s, s + len / 2].every((q) => dressable(ctx, q, side, true) && !wallBlocked(ctx, q, side)) && edgeAt(ctx.spline, s, side, 0, ep()).wall !== 'soft';
        if (ok && r() < 0.74) awning(ctx, draw, glow, r, s, side, len);
        if (ok && ctx.q.quality !== 'low') {
          const w = edgeAt(ctx.spline, s, side, 0, ep()).water;
          if (r() < 0.3) bladeSign(ctx, draw, s + len * 0.6, side, w + 8.4 + r() * 3.4, 1.1 + r() * 0.5, 2 + Math.floor(r() * 3), NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, Math.floor(r() * 30), -0.55);
          if (r() < 0.16) wallSign(ctx, draw, s, side, w + GROUND_M + 0.7, 1.15 + r() * 0.4, 3 + Math.floor(r() * 2), 1, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, Math.floor(r() * 30), -0.92);
        }
        s += len + 0.8 + r() * 2.2;
      }
    }
  }
}

/** Whether (x, z), `y` up, lies in the mouth of a hidden lane (another channel than the main loop). */
const inMouth = (ctx: BuildContext, x: number, z: number, y: number): boolean => y < Headroom.of(ctx).ceiling(x, z, y - 9, 0.9, 0) + 7;

/** Lantern strings and washing lines, wall to wall over the canals, on iron brackets. */
function strings(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const laundry: ClothPlacement[] = [];
  const lr = ctx.rng('kowloon:strings');
  const caps = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  let ki = 0;
  for (const [from, to] of CANAL_RANGES) {
    for (let s = from + 10; s < to - 6; s += 14, ki++) {
      if (!dressable(ctx, s, -1, true) || !dressable(ctx, s, 1, true) || wallBlocked(ctx, s, -1) || wallBlocked(ctx, s, 1)) continue;
      const l = edgeAt(spline, s, -1, -0.45, ep()); const r = edgeAt(spline, s, 1, -0.45, ep());
      const y = Math.max(l.water, r.water) + 10.2 + (ki % 3) * 0.7;
      for (const p of [l, r]) draw.box(L.plain, 'black', p.x, y + 0.05, p.z, 0.5, 0.12, 0.12, p.yaw);
      lanternString(glow, draw, [l.x, y, l.z], [r.x, y, r.z], 0.85, (ctx.q.quality === 'high' ? 4 : 5) + Math.floor(lr() * 3), [LANTERNS[ki % 4]!, ki % 2 ? PAL.amber : PAL.lantern], 0.33, caps);
      if (ki % 3 === 1) {
        // washing on its own line a little further on
        const a = edgeAt(spline, s + 6, -1, -0.45, ep()); const b = edgeAt(spline, s + 6, 1, -0.45, ep());
        const ly = Math.max(a.water, b.water) + 11.6;
        draw.beam(L.plain, 'black', a.x, ly, a.z, b.x, ly, b.z, 0.05);
        const dx = b.x - a.x; const dz = b.z - a.z;
        const yaw = Math.atan2(-dz, dx);
        const m = 3 + Math.floor(lr() * 3);
        for (let k = 0; k < m; k += draw.lite === 2 ? 3 : draw.lite ? 2 : 1) {
          const t = (k + 0.7) / (m + 0.4);
          laundry.push({
            x: a.x + dx * t, y: ly - 0.04, z: a.z + dz * t, yaw, width: 0.8 + lr() * 0.7, height: 0.9 + lr() * 0.9,
            colorA: ['#d8d4c8', '#c2486a', '#3a78b4', '#d8a23a', '#4f8f6a'][Math.floor(lr() * 5)]!, colorB: ['#8a8478', '#7a2a48', '#244a74', '#8a6420', '#2f5a42'][Math.floor(lr() * 5)]!, stripes: 1 + Math.floor(lr() * 3), flutter: 0.5 + lr() * 0.5,
          });
        }
      }
    }
  }
  if (laundry.length) {
    const mesh = ctx.fx.clothBatch(laundry);
    mesh.name = 'kowloon:laundry';
    ctx.root.add(mesh);
    ctx.addDynamic({ update() { /* the shared cloth shader moves it */ }, dispose() { mesh.removeFromParent(); mesh.geometry.dispose(); } });
  }
}

/** The market arcade: ribs, shop bays, lantern cables and a built face at each mouth. */
function arcadeStreet(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const arcade = ctx.terrain.tunnels.find((t) => t.def.branch === 0 && t.def.s0 >= 2540 && t.def.s0 <= 2560);
  if (!arcade) return;
  const { s0, s1 } = arcade.def;
  const out = new Float32Array(3 * 17);
  const r = ctx.rng('kowloon:arcade');
  const caps = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  // arch ribs following the vault, alternately timber and painted steel
  for (let s = s0 + 5, k = 0; s < s1 - 3; s += 11.4, k++) {
    arcade.outline(s, 16, out);
    let cx = 0; let cy = 0; let cz = 0;
    for (let i = 0; i <= 16; i++) { cx += out[i * 3]! / 17; cy += out[i * 3 + 1]! / 17; cz += out[i * 3 + 2]! / 17; }
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i <= 16; i++) {
      const x = out[i * 3]!; const y = out[i * 3 + 1]!; const z = out[i * 3 + 2]!;
      const dx = cx - x; const dy = cy - y; const dz = cz - z; const d = Math.hypot(dx, dy, dz) || 1;
      pts.push([x + (dx / d) * 0.32, y + (dy / d) * 0.32, z + (dz / d) * 0.32]);
    }
    for (let i = 0; i < 16; i++) {
      const p = pts[i]!; const q = pts[i + 1]!;
      if (inMouth(ctx, (p[0] + q[0]) / 2, (p[2] + q[2]) / 2, Math.min(p[1], q[1]))) continue;
      draw.beam(k % 2 ? L.planks : L.plain, k % 2 ? 'timber' : 'steel', p[0], p[1], p[2], q[0], q[1], q[2], 0.42, 0.55);
      if (i > 2 && i < 13 && i % 3 === 0) ball(glow(PAL.sodium, 2.2, p[0], p[2]), draw.lite, p[0], p[1] - 0.45, p[2], 0.2, 0.2, 0.2, 6, 3);
    }
    // a cable of lanterns tied rib foot to rib foot
    const a = pts[3]!; const b = pts[13]!;
    lanternString(glow, draw, a, b, 1.1, 5, [LANTERNS[k % 4]!, LANTERNS[(k + 2) % 4]!], 0.34, caps);
  }
  // shop bays and signs along both walls
  for (const side of [-1, 1] as const) {
    for (let s = s0 + 1; s < s1 - 6; s += 6.2) {
      if (!dressable(ctx, s + 3, side, true)) continue;
      const a = edgeAt(spline, s, side, -0.12, ep()); const b = edgeAt(spline, s + 6.2, side, -0.12, ep());
      const nx = -side * Math.cos(a.yaw); const nz = side * Math.sin(a.yaw);
      const paint = (['cream', 'rose', 'teal', 'brick'] as const)[Math.floor(r() * 4)]!;
      const u = Math.floor(r() * 4) * 4;
      draw.quad(L.shopfront, paint, [a.x, a.water - 0.4, a.z], [b.x, b.water - 0.4, b.z], [a.x, a.water + GROUND_M, a.z], [b.x, b.water + GROUND_M, b.z], [nx, 0, nz], [u, 0, u + 6.2, 4]);
      draw.quad(L.shophouse, paint, [a.x, a.water + GROUND_M, a.z], [b.x, b.water + GROUND_M, b.z], [a.x, a.water + GROUND_M + 3.2, a.z], [b.x, b.water + GROUND_M + 3.2, b.z], [nx, 0, nz], [u, 3.2, u + 6.2, 6.4]);
      draw.beam(L.planks, 'timber', a.x + nx * 0.12, a.water + GROUND_M + 3.35, a.z + nz * 0.12, b.x + nx * 0.12, b.water + GROUND_M + 3.35, b.z + nz * 0.12, 0.3, 0.34);
      if (r() < 0.55) awning(ctx, draw, glow, r, s + 3.1, side, 4.2);
      if (r() < 0.4) wallSign(ctx, draw, s + 3.1, side, a.water + GROUND_M + 0.5, 1.2, 3, 1, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, Math.floor(r() * 20), -0.3);
    }
  }
  // the built face of each mouth: two piers, a deep lintel with windows above it and the arcade's hoarding
  for (const [s, back] of [[s0 - 0.6, 1], [s1 + 0.6, -1]] as const) {
    const roof = arcade.roofHeightAt(s + back * 2, 0);
    const l = edgeAt(spline, s, -1, 0.2, ep()); const rr = edgeAt(spline, s, 1, 0.2, ep());
    const water = pointAt(spline, s, 0).y;
    const yTop = water + Math.max(roof, 14) + 0.2;
    const dx = rr.x - l.x; const dz = rr.z - l.z; const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    // the face looks out of the arcade
    const nx = back * Math.sin(l.yaw); const nz = back * Math.cos(l.yaw);
    const mx = (l.x + rr.x) / 2; const mz = (l.z + rr.z) / 2;
    for (const p of [l, rr]) {
      const px = p.x + (p === l ? -1 : 1) * (dx / len) * 1.6; const pz = p.z + (p === l ? -1 : 1) * (dz / len) * 1.6;
      // where a hidden lane leaves beside the arcade's face, the pier on that side is the lane's open mouth
      if (inMouth(ctx, px, pz, water) || inMouth(ctx, px + (dx / len) * (p === l ? 1.4 : -1.4), pz + (dz / len) * (p === l ? 1.4 : -1.4), water)) continue;
      draw.box(L.shophouse, 'brick', p.x + (p === l ? -1 : 1) * (dx / len) * 1.6, (water - 3 + yTop) / 2, p.z + (p === l ? -1 : 1) * (dz / len) * 1.6, 3.4, yTop - water + 3, 2.2, yaw);
      leanAt(glow(PAL.amber, 2.8, p.x, p.z), p.x + nx * 1.2, water + 6.6, p.z + nz * 1.2, 0.3, 3.2, 0.3, yaw);
    }
    draw.box(L.plain, 'concreteWarm', mx, yTop + 0.9, mz, len + 6.6, 1.8, 2.6, yaw);
    draw.panel(L.shophouse, 'rose', mx + nx * 1.05, yTop + 1.8, mz + nz * 1.05, nx, nz, len + 6.4, 6.4, 3, 0);
    draw.box(L.roof, 'wet', mx, yTop + 8.4, mz, len + 7.4, 0.5, 3, yaw);
    const size = 2.6;
    draw.panel(L.plain, 'black', mx + nx * 1.45, yTop + 2.2, mz + nz * 1.45, nx, nz, size * 6 + 0.6, size + 0.5);
    draw.panel(L.signs, back > 0 ? 'neonAmber' : 'neonPink', mx + nx * 1.52, yTop + 2.45, mz + nz * 1.52, nx, nz, size * 6, size, back > 0 ? 1 : 5, back > 0 ? 2 : 3, 1 / size);
    leanAt(glow(back > 0 ? PAL.amber : PAL.pink, 2.6, mx, mz), mx + nx * 1.4, yTop + 0.1, mz + nz * 1.4, len - 1, 0.22, 0.22, yaw);
    for (let k = -3; k <= 3; k++) { const px = mx + (dx / len) * k * len * 0.14 + nx * 1.8; const pz = mz + (dz / len) * k * len * 0.14 + nz * 1.8; lantern(glow, draw, px, yTop - 1.1, pz, LANTERNS[(k + 8) % 4]!, 0.45, caps); }
  }
}

export const buildKowloonMarket: SceneryModule = (ctx) => {
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z);
  canals(ctx, draw, glow);
  strings(ctx, draw, glow);
  arcadeStreet(ctx, draw, glow);
};
