/**
 * THE MARKET VIADUCT, THE SPIRAL KNOT AND THE UNDERPASS (main loop s 1914 to 2542): the raised water runs on a built viaduct.
 * Its faces are piers and arches with lit shop units in the bays and flats above them under a deep edge girder; along the top a
 * parapet with a rail and lamp standards; lantern strings carried on their own poles; girders, pipes and lamps under the upper
 * deck where the lap passes beneath itself; a road bridge carried by the two great piers of the underpass; and inside the knot a
 * seven-tier pagoda with lit galleries, the landmark the spiral turns round.
 */
import type { BuildContext, SceneryModule } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { ball, leanAt, L, staticDraw, type Draw } from './city/draw';
import { car, frame, lamp, lampMast, lantern, lanternString, part, railing, truss, type Glow } from './city/models';
import { PAL, clearOf, dressable, edgeAt, pointAt, type EdgePoint } from './kit';
import { Headroom } from './kit';
import { NEON_PAINTS } from './blocks';

const ep = (): EdgePoint => ({} as EdgePoint);
const FROM = 1910; const TO = 2466;
const BAY = 11.5;
/** The terrain's drop wall: a coping walk out to 2.9 m, then the masonry face (metres outside the water's edge). */
const COPING = 2.55; const WALL = 3.35;

function faces(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const head = new Headroom(ctx);
  const clear = clearOf(ctx);
  const r = ctx.rng('kowloon:viaduct');
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  for (const side of [-1, 1] as const) {
    for (let s = FROM, k = 0; s < TO - 4; s += BAY, k++) {
      const a = edgeAt(spline, s, side, WALL, ep()); const b = edgeAt(spline, s + BAY, side, WALL, ep()); const m = edgeAt(spline, s + BAY / 2, side, WALL, ep());
      if (![s, s + BAY / 2, s + BAY].every((q) => dressable(ctx, q, side, true))) continue;
      const water = m.water;
      const f = edgeAt(spline, s + BAY / 2, side, WALL + 4, ep());
      const g = ctx.ground.heightAt(f.x, f.z);
      const foot = Math.max(1, g > -900 && g < water - 2 ? g : 3);
      const nx = -side * -Math.cos(m.yaw); const nz = -side * Math.sin(m.yaw);
      // a lower channel passes here: its air must stay clear
      const under = head.water(m.x, m.z, 2.5) < water - 4 || [foot + 3, (foot + water) / 2].some((y) => clear.blocked(m.x, y, m.z, 1.4, s));
      // the parapet, its rail and the edge girder always run on
      const pa = edgeAt(spline, s, side, COPING, ep()); const pb = edgeAt(spline, s + BAY, side, COPING, ep());
      draw.beam(L.plain, 'concreteWarm', pa.x, pa.water + 0.5, pa.z, pb.x, pb.water + 0.5, pb.z, 0.5, 1.15);
      draw.beam(L.plain, 'concrete', a.x + nx * 0.2, a.water - 1.5, a.z + nz * 0.2, b.x + nx * 0.2, b.water - 1.5, b.z + nz * 0.2, 0.9, 1.7);
      leanAt(glow(side < 0 ? PAL.cyan : PAL.pink, 1.9, m.x, m.z), (a.x + b.x) / 2 + nx * 0.68, (a.water + b.water) / 2 - 2.28, (a.z + b.z) / 2 + nz * 0.68, 0.08, 0.12, BAY - 0.6, m.yaw, Math.atan2(b.water - a.water, BAY));
      railing(draw, [0, 0.5, 1].map((t) => [pa.x + (pb.x - pa.x) * t, pa.water + (pb.water - pa.water) * t + 1.08, pa.z + (pb.z - pa.z) * t] as const), 0.6, 'steel', 0.08);
      if (k % 2 === 0) lampMast(glow, draw, pa.x - nx * 0.5, pa.water + 0.6, pa.z - nz * 0.5, 6.6, -nx, -nz, k % 4 ? PAL.cyan : PAL.sodium, 0.8);
      // the coping walk between the water and the parapet
      const wa = edgeAt(spline, s, side, 0.3, ep()); const wb = edgeAt(spline, s + BAY, side, 0.3, ep());
      draw.quad(L.deck, 'asphalt', [wa.x, wa.water + 0.66, wa.z], [wb.x, wb.water + 0.66, wb.z], [pa.x, pa.water + 0.66, pa.z], [pb.x, pb.water + 0.66, pb.z], [0, 1, 0], [s, 0.4, s + BAY, 2.7]);
      if (under) continue;
      const height = water - 2.3 - foot;
      if (height < 2.2) continue;
      // the pier between this bay and the last, with its impost and a foot lamp
      draw.box(L.plain, 'concreteWarm', a.x + nx * 0.35, (foot - 1.5 + a.water - 2.2) / 2, a.z + nz * 0.35, 1.5, a.water - 0.7 - foot, 1.9, a.yaw);
      draw.box(L.plain, 'concrete', a.x + nx * 0.5, a.water - 2.7, a.z + nz * 0.5, 1.9, 0.6, 2.4, a.yaw);
      leanAt(glow(PAL.sodium, 2.4, a.x, a.z), a.x + nx * 1.14, foot + 3.4, a.z + nz * 1.14, 0.18, 0.5, 0.36, a.yaw);
      // the arch: shop units in the bay, flats over them, raking braces up to the girder
      const A = (q: EdgePoint, y: number): [number, number, number] => [q.x - nx * 0.12, y, q.z - nz * 0.12];
      const shopTop = foot + Math.min(4.6, height);
      draw.quad(L.shopfront, r() < 0.5 ? 'brick' : 'teal', A(a, foot - 0.5), A(b, foot - 0.5), A(a, shopTop), A(b, shopTop), [nx, 0, nz], [k * 4, 0, k * 4 + BAY, 4]);
      if (a.water - 2.3 - shopTop > 3) {
        const ta = a.water - 2.3; const tb = b.water - 2.3;
        draw.quad(r() < 0.5 ? L.tenement : L.tenementB, (['slate', 'rose', 'concrete', 'olive'] as const)[Math.floor(r() * 4)]!, A(a, shopTop + 0.4), A(b, shopTop + 0.4), A(a, ta), A(b, tb), [nx, 0, nz], [k * 12, 0, k * 12 + BAY, Math.max(ta, tb) - shopTop - 0.4]);
        draw.beam(L.plain, 'concrete', a.x, shopTop + 0.2, a.z, b.x, shopTop + 0.2, b.z, 0.5, 0.5);
        if (rich) {
          const rise = Math.min(3.4, (a.water - shopTop) * 0.4);
          const q = edgeAt(spline, s + BAY * 0.3, side, 0.62, ep()); const w = edgeAt(spline, s + BAY * 0.7, side, 0.62, ep());
          draw.beam(L.plain, 'concreteWarm', a.x + nx * 0.2, a.water - 3 - rise, a.z + nz * 0.2, q.x + nx * 0.2, q.water - 2.4, q.z + nz * 0.2, 0.6, 0.7);
          draw.beam(L.plain, 'concreteWarm', b.x + nx * 0.2, b.water - 3 - rise, b.z + nz * 0.2, w.x + nx * 0.2, w.water - 2.4, w.z + nz * 0.2, 0.6, 0.7);
          if (r() < 0.32) draw.panel(L.signs, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, m.x + nx * 0.05, shopTop + 1.2, m.z + nz * 0.05, nx, nz, 6, 2, r() * 4, r() * 4, 0.5);
        }
      }
    }
  }
}

/** Lantern strings over the raised water, each on its own pair of poles. */
function strings(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const caps = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const cols: readonly string[] = [PAL.lantern, PAL.amber, PAL.pink, PAL.sodium];
  for (let s = 1944, k = 0; s < 2410; s += 46, k++) {
    if (!dressable(ctx, s, -1, true) || !dressable(ctx, s, 1, true)) continue;
    const l = edgeAt(ctx.spline, s, -1, 1.8, ep()); const r = edgeAt(ctx.spline, s, 1, 1.8, ep());
    const y = Math.max(l.water, r.water) + 10.4;
    for (const p of [l, r]) {
      draw.cyl(L.planks, 'timber', p.x, p.water, p.z, 0.22, 0.14, y - p.water + 0.5, 6, 'top');
      ball(glow(PAL.amber, 2.8, p.x, p.z), draw.lite, p.x, y + 0.65, p.z, 0.22, 0.22, 0.22, 6, 3);
    }
    lanternString(glow, draw, [l.x, y + 0.3, l.z], [r.x, y + 0.3, r.z], 1.0, 7, [cols[k % 4]!, cols[(k + 1) % 4]!], 0.34, caps);
  }
}

/** The box girder of the upper deck: its stretch of the main loop, and how far under that water its flat soffit lies. */
export const SOFFIT = { s0: 1898, s1: 1978, drop: 6.45, out: 3.8, row: 5 } as const;

/**
 * THE BOX GIRDER UNDER THE UPPER DECK where the lap passes beneath itself. The terrain gives a raised channel no underside over
 * another channel, and the water ribbon is seen from both sides: from the lower route it hung in the sky like water on a ceiling.
 * Here it is closed in: a flat concrete soffit over the full width and out past the ribbon's skirt, deep side webs with stiffeners
 * up to the edge girder, cross ribs, two deep keel beams, drain mains with down pipes, and caged lamps between the ribs.
 */
function boxGirder(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const rows = Math.round((SOFFIT.s1 - SOFFIT.s0) / SOFFIT.row);
  const step = (SOFFIT.s1 - SOFFIT.s0) / rows;
  const half = (s: number): number => spline.sampleAt(0, s, 0, createTrackSample()).halfWidth;
  /** World point at (s, share of the girder's half width, metres under the water). */
  const P = (s: number, k: number, under: number): [number, number, number] => { const p = pointAt(spline, s, k * (half(s) + SOFFIT.out), 0); return [p.x, p.y - under, p.z]; };
  const across = [-1, -0.45, 0.45, 1] as const;
  for (let i = 0; i < rows; i++) {
    const a = SOFFIT.s0 + i * step; const b = a + step;
    // the soffit, in three bays: the middle one a shade darker, so that the panel joints read from below
    for (let j = 0; j < 3; j++) draw.quad(L.plain, j === 1 ? 'concrete' : 'concreteWarm', P(a, across[j]!, SOFFIT.drop), P(a, across[j + 1]!, SOFFIT.drop), P(b, across[j]!, SOFFIT.drop), P(b, across[j + 1]!, SOFFIT.drop), [0, -1, 0], [a, j * 9, b, j * 9 + 12]);
    // a cross rib at the head of every row
    const l = P(a, -0.97, SOFFIT.drop + 0.32); const r = P(a, 0.97, SOFFIT.drop + 0.32);
    draw.beam(L.plain, 'concreteWarm', l[0], l[1], l[2], r[0], r[1], r[2], 0.62, 0.66);
    // the keel beams and the drain mains slung beside them
    for (const k of [-0.45, 0.45]) { const p = P(a, k, SOFFIT.drop + 0.55); const t = P(b, k, SOFFIT.drop + 0.55); draw.beam(L.plain, 'concrete', p[0], p[1], p[2], t[0], t[1], t[2], 1.15, 1.1); }
    for (const k of [-0.2, 0.24]) { const p = P(a, k, SOFFIT.drop + 0.34); const t = P(b, k, SOFFIT.drop + 0.34); draw.beam(L.plain, 'rust', p[0], p[1], p[2], t[0], t[1], t[2], 0.42); }
    // lamps in their cages between the ribs, alternating from side to side
    const m = a + step / 2;
    for (const k of i % 2 ? [-0.7, 0.04] : [0.04, 0.7]) {
      const p = P(m, k, SOFFIT.drop + 0.16); const t = P(m + 1, k, SOFFIT.drop + 0.16);
      const yaw = Math.atan2(-(t[0] - p[0]), -(t[2] - p[2]));
      draw.box(L.plain, 'black', p[0], p[1] + 0.07, p[2], 0.84, 0.18, 1.5, yaw);
      leanAt(glow(PAL.sodium, 2.5, p[0], p[2]), p[0], p[1] - 0.06, p[2], 0.56, 0.1, 1.16, yaw);
    }
    // the side webs: panel, stiffeners and a headroom line along the bottom edge
    for (const side of [-1, 1] as const) {
      const lo0 = P(a, side, SOFFIT.drop + 0.1); const lo1 = P(b, side, SOFFIT.drop + 0.1);
      const hi0 = P(a, side, 1.5); const hi1 = P(b, side, 1.5);
      const q = createTrackSample(); spline.sampleAt(0, m, 0, q);
      const nx = q.rx * side; const nz = q.rz * side;
      draw.quad(L.plain, 'concreteWarm', lo0, lo1, hi0, hi1, [nx, 0, nz], [a, 0, b, SOFFIT.drop - 1.4]);
      for (const f of [0, 0.5]) {
        const s = a + step * f; const p = P(s, side * 1.012, SOFFIT.drop); const t = P(s, side * 1.012, 2.2);
        draw.beam(L.plain, 'concrete', p[0], p[1], p[2], t[0], t[1], t[2], 0.3, 0.3);
      }
      const e0 = P(a, side * 1.016, SOFFIT.drop - 0.12); const e1 = P(b, side * 1.016, SOFFIT.drop - 0.12);
      draw.beam(L.plain, 'steel', e0[0], e0[1], e0[2], e1[0], e1[1], e1[2], 0.34, 0.5);
      if (i % 2 === 0) { const t0 = P(a + 0.4, side * 1.034, SOFFIT.drop - 0.52); const t1 = P(b - 0.4, side * 1.034, SOFFIT.drop - 0.52); draw.beam(L.plain, 'steel', t0[0], t0[1], t0[2], t1[0], t1[1], t1[2], 0.1); leanAt(glow(side < 0 ? PAL.cyan : PAL.pink, 1.7, t0[0], t0[2]), (t0[0] + t1[0]) / 2, (t0[1] + t1[1]) / 2 - 0.08, (t0[2] + t1[2]) / 2, 0.1, 0.1, Math.hypot(t1[0] - t0[0], t1[2] - t0[2]), Math.atan2(-(t1[0] - t0[0]), -(t1[2] - t0[2]))); }
      // a down pipe off the drain main every third row, with its spout
      if (i % 3 === 1) {
        const p = P(a + step * 0.75, side * 1.03, 2.4); const t = P(a + step * 0.75, side * 1.03, SOFFIT.drop + 0.9);
        draw.beam(L.plain, 'rust', p[0], p[1], p[2], t[0], t[1], t[2], 0.34);
        draw.beam(L.plain, 'rust', t[0], t[1], t[2], t[0] + nx * 0.5, t[1] - 0.25, t[2] + nz * 0.5, 0.34);
      }
    }
  }
  // the two ends are closed, each with a hazard-painted headstock
  for (const [s, dir] of [[SOFFIT.s0, -1], [SOFFIT.s1, 1]] as const) {
    const q = createTrackSample(); spline.sampleAt(0, s, 0, q);
    const face: [number, number, number] = [q.tx * dir, 0, q.tz * dir];
    draw.quad(L.plain, 'concrete', P(s, -1, SOFFIT.drop), P(s, 1, SOFFIT.drop), P(s, -1, 1.5), P(s, 1, 1.5), face, [0, 0, 2 * q.halfWidth, SOFFIT.drop - 1.5]);
    const l = P(s, -1, SOFFIT.drop + 0.45); const r = P(s, 1, SOFFIT.drop + 0.45);
    draw.beam(L.hazard, 'concrete', l[0], l[1], l[2], r[0], r[1], r[2], 0.7, 0.9);
  }
}

/** Under the upper deck where the lap passes beneath itself, and the road bridge on the great piers of the underpass. */
function underpass(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const o = spline.sampleAt(0, 2481, 0, createTrackSample());
  boxGirder(ctx, draw, glow);
  // the road bridge: carried on the two piers at s 2481 (their tops stand 28 m over that water), running on beyond them
  const h = o.cy + 28.3;
  const at = (u: number, y: number, along = 0): [number, number, number] => [o.cx + o.rx * u + o.tx * along, y, o.cz + o.rz * u + o.tz * along];
  const yaw = Math.atan2(-o.tx, -o.tz);
  const span = 40;
  for (let u = -span; u < span - 0.1; u += 8) {
    const a = at(u, h + 1.35); const b = at(u + 8, h + 1.35);
    draw.beam(L.deck, 'asphalt', a[0], a[1], a[2], b[0], b[1], b[2], 7.4, 0.36);
    for (const w of [-2.6, 2.6]) { const p = at(u, h + 0.55, w); const t = at(u + 8, h + 0.55, w); draw.beam(L.plain, 'concreteWarm', p[0], p[1], p[2], t[0], t[1], t[2], 0.8, 1.3); }
    const rib = at(u + 4, h + 0.9); draw.box(L.plain, 'steel', rib[0], rib[1], rib[2], 0.4, 0.5, 7, yaw);
    for (const w of [-3.75, 3.75]) {
      const p = at(u, h + 1.9, w); const t = at(u + 8, h + 1.9, w);
      draw.beam(L.plain, 'concrete', p[0], p[1], p[2], t[0], t[1], t[2], 0.34, 0.8);
      leanAt(glow(w < 0 ? PAL.amber : PAL.cyan, 2.2, p[0], p[2]), (p[0] + t[0]) / 2 + o.tx * Math.sign(w) * 0.2, h + 1.7, (p[2] + t[2]) / 2 + o.tz * Math.sign(w) * 0.2, 7.4, 0.1, 0.07, Math.atan2(-o.rz, o.rx));
    }
    const lamp = at(u + 4, h - 0.18); leanAt(glow(PAL.sodium, 2.8, lamp[0], lamp[2]), lamp[0], lamp[1], lamp[2], 0.8, 0.16, 1.4, yaw);
  }
  truss(draw, at(-12.5, h - 2.2, -3.4), at(12.5, h - 2.2, -3.4), 1.9, 0.5, 8, 'grey', 0.18);
  truss(draw, at(-12.5, h - 2.2, 3.4), at(12.5, h - 2.2, 3.4), 1.9, 0.5, 8, 'grey', 0.18);
  // a hoarding on the face the rider comes at, and traffic standing on the bridge
  const sign = at(0, h - 4.6, -3.9);
  draw.panel(L.plain, 'black', sign[0] + o.tx * 0.1, sign[1] - 0.2, sign[2] + o.tz * 0.1, -o.tx, -o.tz, 13.4, 2.6);
  draw.panel(L.signs, 'neonCyan', sign[0], sign[1], sign[2], -o.tx, -o.tz, 12.6, 2.1, 2, 1, 1 / 2.1);
  for (const [u, c] of [[-22, 'yellow'], [-6, 'white'], [15, 'red'], [30, 'blue']] as const) { const p = at(u, h + 1.56, u % 4 ? 1.7 : -1.7); car(draw, glow, frame(p[0], p[1], p[2], yaw + Math.PI / 2), c, u < 0); }
  for (let u = -34; u <= 34; u += 17) { const p = at(u, h + 2.3, 3.7); lampMast(glow, draw, p[0], p[1], p[2], 4.2, -o.tx, -o.tz, PAL.amber, 1.0); }
  for (const s of [-1, 1]) { const p = at(s * 37, h); const g = ctx.ground.heightAt(p[0], p[2]); if (g > -900) draw.box(L.plain, 'concrete', p[0], (g + h) / 2, p[2], 2.4, h - g, 3.2, yaw); }
  ctx.lights.add({ x: o.cx, y: h - 3, z: o.cz, color: '#ffd9a0', intensity: 900, distance: 55 });
}

/** The pagoda inside the knot: seven lit galleries under upturned tiled eaves, a spire, a ring of lit streets round its foot. */
function pagoda(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const x = 1026; const z = -1141;
  const g = ctx.ground.heightAt(x, z);
  const base = g > -900 ? Math.max(g, 1) : 3;
  draw.box(L.plain, 'concreteWarm', x, base + 1.4, z, 30, 2.8, 30, 0.4);
  draw.box(L.hazard, 'concrete', x, base + 2.9, z, 28, 0.2, 28, 0.4);
  let y = base + 3; let w = 21;
  const eight = ctx.q.quality === 'low' ? 5 : 7;
  for (let i = 0; i < eight; i++) {
    const h = 6.2 - i * 0.3;
    for (let f = 0; f < 4; f++) {
      const a = 0.4 + (f / 4) * Math.PI * 2;
      const nx = Math.sin(a); const nz = Math.cos(a);
      draw.panel(L.shophouse, i % 2 ? 'brick' : 'rose', x + nx * w / 2, y, z + nz * w / 2, nx, nz, w, h, i * 3 + f, 3.2);
      leanAt(glow(i % 2 ? PAL.amber : PAL.lantern, 2.3, x, z), x + nx * (w / 2 + 0.2), y + 0.55, z + nz * (w / 2 + 0.2), w * 0.96, 0.16, 0.14, a);
      // the eave: a sloping tiled apron with a lit lip, lifting at the corners
      const out = w / 2 + 2.7; const rx = nz; const rz = -nx;
      const P = (side: number, d: number, up: number): [number, number, number] => [x + nx * d + rx * side * d, y + h + up, z + nz * d + rz * side * d];
      draw.quad(L.corrugated, 'green', P(-1, out, -0.35), P(1, out, -0.35), P(-1, w / 2 - 0.4, 1.35), P(1, w / 2 - 0.4, 1.35), [nx, 1, nz], [0, 0, out * 2, 3.4]);
      draw.quad(L.corrugated, 'green', P(-1, out, -0.35), P(1, out, -0.35), P(-1, w / 2 - 0.4, 0.2), P(1, w / 2 - 0.4, 0.2), [0, -1, 0], [0, 0, out * 2, 3.2]);
      const c0 = P(-1, out, -0.3); const c1 = P(1, out, -0.3);
      leanAt(glow(PAL.amber, 2.0, x, z), (c0[0] + c1[0]) / 2, c0[1], (c0[2] + c1[2]) / 2, out * 1.94, 0.12, 0.12, a);
      const tip = P(1, out, -0.3); const up = P(1, out + 0.9, 0.9);
      draw.beam(L.plain, 'yellow', tip[0], tip[1], tip[2], up[0], up[1], up[2], 0.28);
      lantern(glow, draw, tip[0], tip[1] - 0.8, tip[2], PAL.lantern, 0.42, false);
    }
    y += h + 1.35; w *= 0.87;
  }
  draw.top(L.roof, 'wet', x, y, z, w + 1, w + 1, 0.4);
  draw.cyl(L.plain, 'yellow', x, y, z, 1.4, 0.2, 9, 8, 'top');
  for (let i = 0; i < 4; i++) glow(PAL.amber, 3.0, x, z).cylAt(x, y + 1.4 + i * 1.9, z, 1.5 - i * 0.28, 1.5 - i * 0.28, 0.22, 10, 'both');
  glow(PAL.red, 3.4, x, z).sphereAt(x, y + 9.4, z, 0.6, 0.6, 0.6, 8, 5);
  ctx.lights.add({ x, y: base + 24, z: z + 16, color: '#ffb877', intensity: 2400, distance: 70 });
  ctx.lights.add({ x: x - 18, y: base + 40, z: z - 8, color: '#ff7aa8', intensity: 1800, distance: 60 });
  // lit streets radiating from its foot, lined with lanterns
  for (let k = 0; k < 6; k++) {
    const a = 0.4 + (k / 6) * Math.PI * 2;
    for (let d = 18; d < 44; d += 5) {
      const px = x + Math.sin(a) * d; const pz = z + Math.cos(a) * d;
      const gy = ctx.ground.heightAt(px, pz);
      if (gy < -900 || gy > 12) continue;
      leanAt(glow(k % 2 ? PAL.sodium : PAL.pink, 1.2, px, pz), px, gy + 0.25, pz, 0.5, 0.1, 3.6, a);
      lantern(glow, draw, px + Math.cos(a) * 2.4, gy + 3.2, pz - Math.sin(a) * 2.4, PAL.lantern, 0.4, false);
    }
  }
}

/** [main s, metres out from the left water edge, width along, depth, height, turn] of the low houses on the underpass quay. */
const QUAY_HOUSES: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [2408, 9, 9, 7, 7.4, 0.12], [2424, 18, 11, 8, 9.6, -0.2], [2437, 7.5, 8, 6.5, 5.2, 0.05], [2452, 15, 10, 7.5, 11.2, 0.24], [2466, 7, 9, 6, 6.2, -0.08],
];

/** The quay inside the bend at the way into the underpass: low houses with lit fronts, roof tanks, awnings and lantern lines. */
function quayYard(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const clear = clearOf(ctx);
  const r = ctx.rng('kowloon:quayyard');
  const tops: Array<[number, number, number]> = [];
  for (const [s, out, wide, deep, high, turn] of QUAY_HOUSES) {
    const e = edgeAt(ctx.spline, s, -1, out + deep / 2, ep());
    const g = ctx.ground.heightAt(e.x, e.z);
    const base = g > -900 ? g : e.water + 3.6;
    if (clear.blocked(e.x, base + 3, e.z, Math.max(wide, deep) / 2, s)) continue;
    // its front looks at the channel
    const yaw = e.yaw + turn;
    const m = frame(e.x, base - 0.6, e.z, yaw);
    const nx = Math.cos(yaw); const nz = -Math.sin(yaw); const tx = -Math.sin(yaw); const tz = -Math.cos(yaw);
    const wall = (['rose', 'teal', 'cream', 'slate', 'brick'] as const)[Math.floor(r() * 5)]!;
    const sides: ReadonlyArray<readonly [number, number, number, number, number]> = [
      [nx, nz, deep / 2, wide, 0], [-nx, -nz, deep / 2, wide, 1], [tx, tz, wide / 2, deep, 2], [-tx, -tz, wide / 2, deep, 3],
    ];
    for (const [ax, az, off, w, k] of sides) {
      draw.panel(L.shopfront, wall, e.x + ax * off, base - 0.6, e.z + az * off, ax, az, w, 3.8, k * 3 + s, 1);
      draw.panel(k % 2 ? L.tenementB : L.tenement, wall, e.x + ax * off, base + 3.2, e.z + az * off, ax, az, w, high - 3.2, k * 5 + s, 0.4);
    }
    const top = base + high;
    draw.top(L.roof, 'wet', e.x, top, e.z, deep, wide, yaw);
    if (!draw.lite) {
      for (const [px, pz, sx, sz] of [[deep / 2, 0, 0.3, wide], [-deep / 2, 0, 0.3, wide], [0, wide / 2, deep, 0.3], [0, -wide / 2, deep, 0.3]] as const) part(draw, m, L.plain, 'concrete', px, high + 0.9, pz, sx, 0.6, sz);
      const tank = [e.x - nx * deep * 0.16 + tx * wide * 0.22, e.z - nz * deep * 0.16 + tz * wide * 0.22] as const;
      draw.cyl(L.corrugated, 'rust', tank[0], top + 0.4, tank[1], 1.1, 1.1, 1.7, 8, 'top');
      part(draw, m, L.plain, 'steel', 0, high + 0.85, -wide * 0.24, deep * 0.4, 0.5, 1.4);
    }
    // an awning over the shop fronts, its lit edge, and a name board
    part(draw, m, L.corrugated, r() < 0.5 ? 'red' : 'blue', deep / 2 + 0.7, 3.75, 0, 1.5, 0.14, wide * 0.86, 0, 0, -0.2);
    lamp(glow, m, r() < 0.5 ? PAL.amber : PAL.pink, 2.2, deep / 2 + 1.45, 3.5, 0, 0.1, 0.12, wide * 0.82);
    draw.panel(L.signs, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, e.x + nx * (deep / 2 + 0.12), base + 4.3, e.z + nz * (deep / 2 + 0.12), nx, nz, Math.min(6, wide * 0.7), 1.5, r() * 4, r() * 4, 1 / 1.5);
    tops.push([e.x + nx * (deep / 2 + 0.3), base + Math.min(5.8, high - 0.4), e.z + nz * (deep / 2 + 0.3)]);
  }
  for (let i = 1; i < tops.length; i++) {
    const a = tops[i - 1]!; const b = tops[i]!;
    if (Math.hypot(a[0] - b[0], a[2] - b[2]) < 30) lanternString(glow, draw, a, b, 0.9, 5, [PAL.lantern, PAL.amber], 0.3, false);
  }
}

export const buildKowloonViaduct: SceneryModule = (ctx) => {
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z);
  faces(ctx, draw, glow);
  strings(ctx, draw, glow);
  underpass(ctx, draw, glow);
  pagoda(ctx, draw, glow);
  quayYard(ctx, draw, glow);
};
