/**
 * Dressing of the stone canal: carved lion-head spouts with their jets, shrines (aedicules with statuettes and lamps),
 * balconies cantilevered over the water on the cliff treads, stair flights, cypresses and umbrella pines on the
 * ledges, and sun-bleached villas on the cliff-top. Everything stands on `ctx.ground` so it follows the real terrain.
 */
import { xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import {
  edgeX, edgeY, edgeZ, groundMax, HALF_PI, LF, stationAt, TAU,
  type Sector, type Stn,
} from './plungeKit';
import { CANAL_S0, CANAL_S1, type CanalInfo } from './plungeCanal';
import { spillRows } from './plungeWater';

type Rnd = () => number;

export function buildCanalDress(sec: Sector, info: CanalInfo, rnd: Rnd): void {
  lionSpouts(sec, rnd);
  shrines(sec);
  balconies(sec, rnd);
  planting(sec, info, rnd);
  villas(sec, rnd);
}

// ───────────────────────────── lion-head spouts ─────────────────────────────

function lionSpouts(sec: Sector, rnd: Rnd): void {
  const { ctx } = sec;
  const lf = new LF();
  const count = 5;
  for (let i = 0; i < count; i++) {
    const s = CANAL_S0 + 18 + ((CANAL_S1 - CANAL_S0 - 36) * (i + 0.5 + (rnd() - 0.5) * 0.3)) / count;
    const st = stationAt(ctx, s);
    const ey = edgeY(st, -1);
    const x = edgeX(st, -1, 0);
    const z = edgeZ(st, -1, 0);
    lf.set(x, ey, z, st.yaw); // local +X = toward the channel, -Z = forward
    const mb = ctx.kit.surface('marble', x, z);
    const br = ctx.kit.surface('bronze', x, z);
    const dark = ctx.kit.surface('darkConcrete', x, z);
    const y = 2.05;
    // mane (flattened), face, muzzle, brow, ears, mouth
    mb.sphere(lf.m(0.0, y, 0, 0.17, 0.62, 0.62), 7, 4);
    mb.sphere(lf.m(0.06, y, 0, 0.15, 0.36, 0.33), 7, 4);
    mb.box(lf.m(0.14, y - 0.1, 0, 0.22, 0.22, 0.3));
    mb.box(lf.m(0.12, y + 0.2, 0, 0.12, 0.1, 0.5));
    for (const sz of [-1, 1]) mb.box(lf.m(0.06, y + 0.42, sz * 0.27, 0.1, 0.18, 0.1, 0, 0, -0.5 * sz));
    dark.box(lf.m(0.24, y - 0.12, 0, 0.06, 0.1, 0.16));
    br.box(lf.m(0.15, y - 0.26, 0, 0.24, 0.12, 0.12));
    // the carved water basin under the spout (a shallow marble shell on the wall)
    mb.box(lf.m(0.0, y - 0.62, 0, 0.5, 0.12, 0.9, 0, 0, 0));
    // the jet: a thin ribbon thrown from the mouth that arcs into the canal, with a splash at the water
    const fall = Math.max(1.2, y - 0.4);
    const jet = spillRows(x + st.rx * 0.44, ey + y - 0.3, z + st.rz * 0.44, st.rx, st.rz, fall, 0.9, 0.2, 6);
    sec.water.fall(jet, st.tx, st.tz, [st.rx, 0.2, st.rz], 0.9, ctx.q.density, 0);
    const jb = jet[jet.length - 1]!;
    sec.foam.patch(jb.x, ey + 0.2, jb.z, st.rx, st.rz, 1.6, i * 2.3 + 11);
  }
}

// ───────────────────────────── shrines ─────────────────────────────

function shrines(sec: Sector): void {
  const { ctx } = sec;
  const lf = new LF();
  const spots = [3197, 3283, 3376, 3469];
  spots.forEach((s, idx) => {
    const st = stationAt(ctx, s);
    const ey = edgeY(st, -1);
    const x = edgeX(st, -1, 0);
    const z = edgeZ(st, -1, 0);
    lf.set(x, ey, z, st.yaw);
    const mb = ctx.kit.surface('marble', x, z);
    const dark = ctx.kit.surface('darkConcrete', x, z);
    const br = ctx.kit.surface('bronze', x, z);
    const glow = ctx.kit.emissive('#ffd98a', 3.0, x, z);
    // recessed arched panel (dark) flush with the wall, framed by two pilasters, entablature and pediment
    const w = 1.5;
    const arch: number[] = [-w / 2, 0.5, w / 2, 0.5];
    for (let k = 0; k <= 6; k++) {
      const a = (k / 6) * Math.PI;
      arch.push(Math.cos(a) * (w / 2), 1.9 + Math.sin(a) * (w / 2));
    }
    // prism local frame: X across (toward +u = right), extrusion along Z; stand it up against the wall facing the channel
    dark.prism(lf.m(-0.05, 0, 0, 1, 1, 1, HALF_PI), arch, 0.5);
    for (const sx of [-1, 1]) {
      mb.box(lf.m(-0.12, 1.75, sx * (w / 2 + 0.22), 0.34, 2.5, 0.38));
      mb.box(lf.m(-0.14, 0.58, sx * (w / 2 + 0.22), 0.46, 0.18, 0.5));
      mb.box(lf.m(-0.14, 3.05, sx * (w / 2 + 0.22), 0.42, 0.16, 0.46));
    }
    mb.box(lf.m(-0.14, 3.2, 0, 0.4, 0.2, w + 1.4));
    mb.prism(lf.m(-0.12, 3.3, 0, 1, 1, 1, HALF_PI), [-w / 2 - 0.75, 0, w / 2 + 0.75, 0, 0, 0.55], 0.3);
    // plinth + statuette + lamp
    mb.box(lf.m(-0.12, 0.62, 0, 0.5, 0.26, 0.62));
    const prof = [0, 0, 0.17, 0.05, 0.12, 0.55, 0.1, 0.9, 0, 1.06];
    mb.lathe(lf.m(-0.12, 0.76, 0, 1, 1, 1), prof, 6);
    br.box(lf.m(-0.14, 2.7, 0, 0.1, 0.34, 0.64)); // bronze dedication plate
    glow.box(lf.m(-0.2, 1.3, w / 2 - 0.2, 0.12, 0.2, 0.12));
    glow.box(lf.m(-0.2, 1.3, -w / 2 + 0.2, 0.12, 0.2, 0.12));
    if (idx % 2 === 0) ctx.lights.add({ x: x + st.rx * 0.6, y: ey + 1.6, z: z + st.rz * 0.6, color: '#ffc46a', intensity: 28, distance: 14 });
  });
}

// ───────────────────────────── balconies and stairs on the cliff treads ─────────────────────────────

interface Tread { du0: number; du1: number; dy: number }

/** A genuinely level patch of ground at du (metres beyond the left edge): flat across and along the canal. */
function levelAt(ctx: BuildContext, st: Stn, du: number, h: number): boolean {
  const ey = edgeY(st, -1);
  const g = (d: number, along: number): number =>
    ctx.ground.heightAt(edgeX(st, -1, d) + st.tx * along, edgeZ(st, -1, d) + st.tz * along) - ey;
  return Math.abs(g(du + 1.2, 0) - h) < 0.3 && Math.abs(g(du, 2.6) - h) < 0.4 && Math.abs(g(du, -2.6) - h) < 0.4
    && Math.abs(g(du + 0.8, 2.6) - h) < 0.4 && Math.abs(g(du + 0.8, -2.6) - h) < 0.4;
}

/** First level cliff tread >= minH above the edge water on the left, found by scanning the terrain outward. */
function findTread(ctx: BuildContext, st: Stn, minH: number): Tread | null {
  const ey = edgeY(st, -1);
  const gAt = (du: number): number => ctx.ground.heightAt(edgeX(st, -1, du), edgeZ(st, -1, du)) - ey;
  for (let du = 0.5; du < 14; du += 0.5) {
    const h = gAt(du);
    if (h >= minH && levelAt(ctx, st, du, h)) {
      let end = du + 1.5;
      while (end < 22 && Math.abs(gAt(end + 0.5) - h) < 0.2) end += 0.5;
      return { du0: du, du1: end, dy: h };
    }
  }
  return null;
}

function balconies(sec: Sector, rnd: Rnd): void {
  const { ctx } = sec;
  const lf = new LF();
  let built = 0;
  let stairsBuilt = 0;
  for (let s = CANAL_S0 + 22; s < CANAL_S1 - 22 && built < 6; s += 36 + rnd() * 20) {
    const st = stationAt(ctx, s);
    const tr = findTread(ctx, st, 5.5);
    if (!tr || tr.du1 - tr.du0 < 1.4) continue;
    const ey = edgeY(st, -1);
    const x = edgeX(st, -1, tr.du0);
    const z = edgeZ(st, -1, tr.du0);
    lf.set(x, ey + tr.dy, z, st.yaw); // local +X toward the channel, the tread is at local y = 0
    const L = 5.2;
    const mb = ctx.kit.surface('marble', x, z);
    const lime = ctx.kit.surface('limestone', x, z);
    // slab covering the tread and hanging 0.3 m over the water, corbels under the overhang
    const xa = -(tr.du1 - tr.du0);
    const xb = tr.du0 + 0.25;
    lime.box(lf.m((xa + xb) / 2, 0.02, 0, xb - xa, 0.3, L));
    for (const cz of [-L / 2 + 0.5, 0, L / 2 - 0.5]) lime.box(lf.m(xb - 0.25, -0.4, cz, 0.36, 0.55, 0.42));
    // balustrade along the water-side edge: turned balusters, handrail, plinth rail, end piers with ball finials
    const bx = xb - 0.14;
    const n = 7;
    for (let i = 0; i <= n; i++) mb.box(lf.m(bx, 0.6, -L / 2 + (L * i) / n, 0.12, 0.82, 0.12));
    mb.box(lf.m(bx, 1.06, 0, 0.22, 0.12, L + 0.2));
    mb.box(lf.m(bx, 0.24, 0, 0.2, 0.1, L + 0.2));
    for (const sz of [-1, 1]) {
      mb.box(lf.m(bx, 0.7, sz * (L / 2 + 0.04), 0.28, 1.4, 0.28));
    }
    built++;
    const up = stairsBuilt < 2 ? findTreadAbove(ctx, st, tr) : null;
    if (up) { stairFlight(sec, st, tr, up, rnd); stairsBuilt++; }
  }
}

function findTreadAbove(ctx: BuildContext, st: Stn, from: Tread): Tread | null {
  const ey = edgeY(st, -1);
  const gAt = (du: number): number => ctx.ground.heightAt(edgeX(st, -1, du), edgeZ(st, -1, du)) - ey;
  for (let du = from.du1 + 0.5; du < 26; du += 0.5) {
    const h = gAt(du);
    if (h >= from.dy + 3.5 && levelAt(ctx, st, du, h)) {
      let end = du + 1.5;
      while (end < 34 && Math.abs(gAt(end + 0.5) - h) < 0.2) end += 0.5;
      return { du0: du, du1: end, dy: h };
    }
  }
  return null;
}

/** Massive stone stair flight (sawtooth prism) rising against the cliff riser from the lower to the upper tread. */
function stairFlight(sec: Sector, st: Stn, lo: Tread, hi: Tread, rnd: Rnd): void {
  const { ctx } = sec;
  const rise = Math.min(9, hi.dy - lo.dy);
  const steps = Math.max(6, Math.round(rise / 0.7));
  const treadLen = 1.0;
  const run = steps * treadLen;
  const ey = edgeY(st, -1);
  const dir = rnd() < 0.5 ? 1 : -1;
  const du = Math.max(lo.du0 + 0.6, lo.du1 - 0.9);
  const sx = edgeX(st, -1, du);
  const sz = edgeZ(st, -1, du);
  // prism local X runs along the flight (forward or backward), extrusion along Z = across the tread
  const lf = new LF(sx - st.tx * dir * run * 0.5, ey + lo.dy, sz - st.tz * dir * run * 0.5, st.yaw + dir * HALF_PI);
  const prof: number[] = [0, -0.4];
  for (let i = 0; i < steps; i++) prof.push(i * treadLen, (i + 1) * (rise / steps), (i + 1) * treadLen, (i + 1) * (rise / steps));
  prof.push(run, -0.4);
  ctx.kit.surface('limestone', sx, sz).prism(lf.m(0, 0, 0), prof, 1.5);
  const mb = ctx.kit.surface('marble', sx, sz);
  for (const side of [-1, 1]) {
    // balustrade wall rising with the flight on both sides
    mb.prism(lf.m(0, 0.05, side * 0.72), [0, 0, run, rise, run, rise + 0.95, 0, 0.95], 0.14);
  }
}

// ───────────────────────────── planting ─────────────────────────────

function cypressProfile(): number[] {
  return [0, 0, 0.55, 0.1, 0.68, 1.6, 0.52, 3.4, 0.22, 5.0, 0, 6.0];
}

function planting(sec: Sector, info: CanalInfo, rnd: Rnd): void {
  const { ctx } = sec;
  const dens = ctx.q.density;
  const foliage = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('foliage', x, z);
  const prof = cypressProfile();
  const seg = ctx.q.detail > 0.8 ? 6 : 5;
  const wanted = Math.round(28 * dens);
  let placed = 0;
  for (let attempt = 0; attempt < wanted * 8 && placed < wanted; attempt++) {
    const s = CANAL_S0 + rnd() * (CANAL_S1 - CANAL_S0);
    const side: 1 | -1 = rnd() < 0.75 ? -1 : 1;
    const st = stationAt(ctx, s);
    const idx = Math.max(0, Math.min(info.stns.length - 1, Math.round(((s - CANAL_S0) / (CANAL_S1 - CANAL_S0)) * (info.stns.length - 1))));
    if (side === 1 && info.drop[idx]!) continue; // right drop: nothing grows on the arcade
    const du = 1.7 + Math.pow(rnd(), 1.6) * 38;
    const x = edgeX(st, side, du);
    const z = edgeZ(st, side, du);
    const g = ctx.ground.heightAt(x, z);
    const ey = edgeY(st, side);
    if (g < ey + 2.5 || g > 900) continue;
    // keep to flat-ish spots (ledges, cliff-top)
    if (groundMax(ctx, x, z, 1.4) - g > 1.1) continue;
    const k = fbm3(x * 0.07, 3.1, z * 0.07, 2);
    if (k < 0.42) continue; // clusters
    const h = 0.8 + rnd() * 0.9;
    const m = xf(x, g - 0.15, z, h * (0.85 + rnd() * 0.3), h * (1 + rnd() * 0.7), h * (0.85 + rnd() * 0.3), rnd() * TAU, (rnd() - 0.5) * 0.06, (rnd() - 0.5) * 0.06);
    foliage(x, z).lathe(m, prof, seg);
    placed++;
  }
  // umbrella pines: slim trunk + flat canopy
  const timber = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('mossRock', x, z);
  const pines = Math.round(4 * dens);
  let pp = 0;
  for (let attempt = 0; attempt < pines * 10 && pp < pines; attempt++) {
    const s = CANAL_S0 + rnd() * (CANAL_S1 - CANAL_S0);
    const st = stationAt(ctx, s);
    const du = 6 + rnd() * 30;
    const x = edgeX(st, -1, du);
    const z = edgeZ(st, -1, du);
    const g = ctx.ground.heightAt(x, z);
    const ey = edgeY(st, -1);
    if (g < ey + 6 || g > 900 || groundMax(ctx, x, z, 2) - g > 1.4) continue;
    const h = 5 + rnd() * 3;
    timber(x, z).cyl(xf(x, g - 0.2, z, 1, 1, 1, 0, (rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.1), 0.3, 0.17, h, 5, 'both');
    foliage(x, z).sphere(xf(x, g + h, z, 2.6 + rnd(), 0.9, 2.6 + rnd(), rnd() * TAU), 7, 3);
    pp++;
  }
}

// ───────────────────────────── cliff-top villas ─────────────────────────────

export function villa(
  ctx: BuildContext, x: number, y: number, z: number, yaw: number, w: number, d: number, h: number, rnd: Rnd,
): void {
  const lf = new LF(x, y, z, yaw);
  const plaster = ctx.kit.surface('marble', x, z);
  const roofM = ctx.kit.surface('terracotta', x, z);
  const glass = ctx.kit.surface('darkConcrete', x, z);
  const lime = ctx.kit.surface('limestone', x, z);
  // terrace podium reaching down to the lowest ground under the footprint, then body + roof + chimney + windows + door
  let lo = y;
  for (const [cx, cz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const p = lf.p(cx * (w / 2 + 1.5), 0, cz * (d / 2 + 1.5));
    const g = ctx.ground.heightAt(p.x, p.z);
    if (g > -900 && g < lo) lo = g;
  }
  const P = Math.min(14, Math.max(1.4, y - lo + 1.3));
  lime.box(lf.m(0, 0.1 - P / 2, 0, w + 3, P, d + 3));
  plaster.box(lf.m(0, h / 2, 0, w, h, d));
  const ridge = 1.2 + rnd() * 0.9;
  roofM.prism(lf.m(0, h, 0, 1, 1, 1, 0), [-w / 2 - 0.35, 0, w / 2 + 0.35, 0, 0, ridge], d + 0.7);
  plaster.box(lf.m(w * 0.25, h + ridge * 0.9, d * 0.2, 0.5, 1.2, 0.5));
  const cols = Math.max(2, Math.round(w / 2.6));
  for (let i = 0; i < cols; i++) {
    const wx = -w / 2 + (w * (i + 0.5)) / cols;
    glass.box(lf.m(wx, h * 0.62, -d / 2 - 0.02, 0.8, 1.15, 0.06));
    plaster.box(lf.m(wx, h * 0.62 - 0.64, -d / 2 - 0.1, 1.05, 0.12, 0.25));
  }
  glass.box(lf.m(0, 1.1, -d / 2 - 0.02, 1.0, 2.1, 0.06));
  if (rnd() < 0.55) {
    plaster.box(lf.m(w / 2 + 1.5, h * 0.45, 0, 3.0, h * 0.9, d * 0.7)); // side wing
    roofM.box(lf.m(w / 2 + 1.5, h * 0.9 + 0.2, 0, 3.4, 0.4, d * 0.7 + 0.5));
  }
}

function villas(sec: Sector, rnd: Rnd): void {
  const { ctx } = sec;
  const target = Math.round(8 * ctx.q.density);
  let n = 0;
  for (let attempt = 0; attempt < target * 40 && n < target; attempt++) {
    const s = CANAL_S0 + 10 + rnd() * (CANAL_S1 - CANAL_S0 - 20);
    const st = stationAt(ctx, s);
    const du = 12 + rnd() * 70;
    const x = edgeX(st, -1, du);
    const z = edgeZ(st, -1, du);
    const g = ctx.ground.heightAt(x, z);
    const ey = edgeY(st, -1);
    if (g < ey + 18 || g > 900) continue;
    const lo = groundMax(ctx, x, z, 6);
    const hi = ctx.ground.heightAt(x + 6, z - 6);
    if (Math.abs(lo - g) > 3 || Math.abs(hi - g) > 3) continue;
    // spacing against already placed villas is handled by the coarse rejection hash
    if (fbm3(x * 0.03, 8.2, z * 0.03, 2) < 0.4) continue;
    // face the canal (local -Z toward the channel centre)
    const tx = st.x - x;
    const tz = st.z - z;
    const yaw = Math.atan2(-tx, -tz) + (rnd() - 0.5) * 0.3;
    villa(ctx, x, g, z, yaw, 6 + rnd() * 5, 6 + rnd() * 3, 3.3 + rnd() * 1.8, rnd);
    n++;
  }
}

