/**
 * Stone aqueduct canal run (main s 3150 - 3563, water +18 -> +45 m): hewn limestone wall skins with carved cornices,
 * the broken marble parapet on the cliff-drop (right) side with sunlit spill ribbons, the tiered blind arcade and
 * stepped buttresses that carry the canal on the cliff, an arched footbridge over the water, and the shared
 * helpers the dressing pass (plungeCanalDress.ts) uses. Everything is built relative to the spline.
 *
 * The generic terrain owns the water-edge wall (rock 'rise' cliff on the left, 'drop' face on the right). Our
 * masonry stands IN FRONT of it: wall skins sit on the channel edge plane (|u| = halfWidth, trim <= 0.2 m).
 */
import { xf } from '../kit/GeoBuilder';
import {
  archRing, edgeX, edgeY, edgeZ, groundMin, HALF_PI, LF, makeStations, stationAt, sweep,
  type Sector, type Stn,
} from './plungeKit';
import { buildCanalDress } from './plungeCanalDress';
import { flatRows, spillRows } from './plungeWater';
import type { BuildContext } from '../kit/types';

export const CANAL_S0 = 3150;
export const CANAL_S1 = 3563;

export interface Gap { s: number; w: number }

export interface CanalInfo {
  /** Fine stations (3.5 m) over the canal. */
  stns: Stn[];
  /** Per station: the right bank is a real drop (arcade / parapet / spills are built there). */
  drop: boolean[];
  /** Per station: ground height just beyond the right edge (outer footprint). */
  base: number[];
  gaps: Gap[];
  bridgeS: number;
}

/** Broken-parapet gaps (main s, width). The landmark `brokenParapet` (s 3400) is the big one. */
const GAPS: readonly Gap[] = [
  { s: 3188, w: 3.6 }, { s: 3232, w: 5.2 }, { s: 3276, w: 4.4 }, { s: 3319, w: 6.0 }, { s: 3362, w: 3.4 },
  { s: 3400, w: 7.0 }, { s: 3446, w: 4.0 }, { s: 3490, w: 5.0 },
];

const BRIDGE_S = 3212;
const BELVEDERES: readonly number[] = [3207, 3303, 3468];
const GLOW = '#ffd98a';

// ───────────────────────────── cross-section profiles (right-side orientation, clockwise) ─────────────────────────────

/** Rusticated ashlar skin: three chamfered courses, a carved cornice and a top return into the bank. */
function skinProfile(): number[] {
  const p: number[] = [0, -0.7];
  for (let k = 0; k < 2; k++) {
    const y0 = -0.7 + k * 1.55;
    p.push(-0.08, y0 + 0.08, -0.08, y0 + 1.47, 0, y0 + 1.55);
  }
  p.push(-0.03, 2.5, -0.15, 2.58, -0.15, 2.72, -0.09, 2.78, -0.19, 2.86, -0.19, 3.02, -0.05, 3.1, 0.45, 3.1);
  return p;
}

/** Paved coping walkway over the terrain's drop coping: kerb, slab, fascia. */
const PAVING: readonly number[] = [-0.06, -0.8, -0.06, 0.6, 0, 0.72, 2.7, 0.72, 2.7, -0.4];

/** Parapet cross-section (x = metres outward from the channel edge, y = above the edge water), 10 vertices. */
const PARAPET: readonly number[] = [
  1.95, 0.7, 2.65, 0.7, 2.55, 0.95, 2.55, 1.75, 2.7, 1.82, 2.7, 1.98, 1.9, 1.98, 1.9, 1.82, 2.05, 1.75, 2.05, 0.95,
];

function damaged(top: number, lean: number): number[] {
  return [1.95, 0.7, 2.65, 0.7, 2.55, 0.95, 2.55, top, 2.3 + lean, top + 0.28, 2.1, top - 0.1, 2.05, top + 0.12, 2.05, 0.95];
}

// ───────────────────────────── builder ─────────────────────────────

export function buildCanal(sec: Sector): CanalInfo {
  const { ctx } = sec;
  const rnd = ctx.rng('plunge:canal');
  const fine = makeStations(ctx, CANAL_S0, CANAL_S1, 3.5);
  const coarse = makeStations(ctx, CANAL_S0, CANAL_S1, ctx.q.density < 0.75 ? 12 : 9);
  const n = fine.length;

  // where does the right bank actually fall away? (the terrain pass decides; never build into a hillside)
  const base: number[] = [];
  const drop: boolean[] = [];
  for (const st of fine) {
    let gb = 1e9;
    for (const du of [3.4, 5.2, 8]) {
      const g = ctx.ground.heightAt(edgeX(st, 1, du), edgeZ(st, 1, du));
      gb = Math.min(gb, g < -900 ? -30 : g);
    }
    base.push(gb);
    drop.push(st.yR - gb >= 8);
  }
  const info: CanalInfo = { stns: fine, drop, base, gaps: GAPS.map((g) => ({ ...g })), bridgeS: BRIDGE_S };

  const inGap = (s: number, pad = 0): Gap | null => {
    for (const g of GAPS) if (Math.abs(s - g.s) <= g.w / 2 + pad) return g;
    return null;
  };
  /** The parapet opens up where a belvedere balcony projects from the walkway. */
  const atBelvedere = (s: number, pad: number): boolean => BELVEDERES.some((b) => Math.abs(s - b) <= 3.4 + pad);

  // ── wall skins ──
  const skin = skinProfile();
  const SEG = 4; // coarse stations per kit chunk piece (~36 m)
  for (let i = 0; i < coarse.length - 1; i += SEG) {
    const j = Math.min(coarse.length - 1, i + SEG);
    const mid = coarse[(i + j) >> 1]!;
    const lime = ctx.kit.surface('limestone', mid.x, mid.z);
    sweep(lime, coarse, i, j, -1, skin);
    // the right bank: the same ashlar skin where there is no drop (paving + parapet where there is)
    const fi = Math.max(0, Math.min(n - 1, Math.round(((mid.s - CANAL_S0) / (CANAL_S1 - CANAL_S0)) * (n - 1))));
    if (!drop[fi]!) sweep(lime, coarse, i, j, 1, skin);
  }
  // paving runs on the fine stations
  let run0 = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && drop[i]!;
    if (on && run0 < 0) run0 = i;
    if (!on && run0 >= 0) {
      const a = run0;
      const e = i - 1;
      for (let k = a; k < e; k += 8) {
        const k1 = Math.min(e, k + 8);
        const mid = fine[(k + k1) >> 1]!;
        sweep(ctx.kit.surface('marble', mid.x, mid.z), fine, k, k1, 1, PAVING as number[]);
      }
      run0 = -1;
    }
  }

  // ── parapet bays (two stations long), posts, rubble ──
  const step = ctx.q.density < 0.75 ? 3 : 2;
  for (let i = 0; i + step < n; i += step) {
    if (!drop[i]! || !drop[i + step]!) continue;
    const a = fine[i]!;
    const b = fine[i + step]!;
    const sm = (a.s + b.s) / 2;
    if (inGap(sm, 1.2) || atBelvedere(sm, 0.6)) continue;
    const near = inGap(sm, 6.5);
    const len = b.s - a.s;
    const mx = (edgeX(a, 1, 0) + edgeX(b, 1, 0)) / 2;
    const mz = (edgeZ(a, 1, 0) + edgeZ(b, 1, 0)) / 2;
    const my = (edgeY(a, 1) + edgeY(b, 1)) / 2;
    const pitch = Math.atan2(edgeY(b, 1) - edgeY(a, 1), len);
    const m = xf(mx, my, mz, 1, 1, 1, (a.yaw + b.yaw) / 2, pitch, 0);
    const mk = ctx.kit.surface('marble', mx, mz);
    if (near || rnd() < 0.07) mk.prism(m, damaged(0.95 + rnd() * 0.6, (rnd() - 0.5) * 0.3), len - 0.1);
    else mk.prism(m, PARAPET, len - 0.1);
  }
  const lf = new LF();
  for (let i = 0; i < n; i += step * 2) {
    if (!drop[i]!) continue;
    const st = fine[i]!;
    if (inGap(st.s, 0.6) || atBelvedere(st.s, 0.2)) continue;
    const broken = !!inGap(st.s, 5.5) && rnd() < 0.6;
    const px = edgeX(st, 1, 2.3);
    const pz = edgeZ(st, 1, 2.3);
    const py = edgeY(st, 1);
    lf.set(px, py, pz, st.yaw);
    const mk = ctx.kit.surface('marble', px, pz);
    const h = broken ? 0.9 + rnd() * 0.8 : 2.2;
    mk.box(lf.m(0, 0.7 + h / 2, 0, 0.95, h, 0.95, 0, 0, broken ? (rnd() - 0.5) * 0.25 : 0));
    if (!broken) {
      mk.box(lf.m(0, 2.98, 0, 1.2, 0.2, 1.2));
      if (rnd() < 0.88) mk.cyl(lf.m(0, 3.08, 0, 1, 1, 1, Math.PI / 4), 0.5, 0, 0.62, 4, 'both');
      else mk.sphere(lf.m(0, 3.38, 0, 0.3, 0.3, 0.3), ctx.q.detail > 0.8 ? 8 : 6, 5);
    }
  }

  // ── spills, spouts and rubble at the gaps ──
  for (const g of GAPS) {
    const idx = Math.max(0, Math.min(n - 1, Math.round(((g.s - CANAL_S0) / (CANAL_S1 - CANAL_S0)) * (n - 1))));
    if (!drop[idx]!) continue;
    buildSpill(sec, stationAt(ctx, g.s), g, base[idx]!, rnd);
  }

  // ── belvedere balconies cantilevered over the drop (balustrade, corner piers with finials, corbels) ──
  for (const sB of BELVEDERES) {
    const idx = Math.max(0, Math.min(n - 1, Math.round(((sB - CANAL_S0) / (CANAL_S1 - CANAL_S0)) * (n - 1))));
    if (drop[idx]! && !inGap(sB, 8)) belvedere(sec, stationAt(ctx, sB));
  }

  // ── tiered arcade + buttresses on the drop, footbridge ──
  buildArcade(sec, info);
  buildBridge(sec, info);
  buildCanalDress(sec, info, rnd);
  return info;
}

// ───────────────────────────── spills ─────────────────────────────

function buildSpill(sec: Sector, st: Stn, g: Gap, groundBelow: number, rnd: () => number): void {
  const { ctx, falls } = sec;
  const lf = new LF(edgeX(st, 1, 0), edgeY(st, 1), edgeZ(st, 1, 0), st.yaw);
  const mk = ctx.kit.surface('marble', lf.base.elements[12]!, lf.base.elements[14]!);
  // carved scupper slab with upturned kerbs, cantilevered from the broken parapet out over the drop
  const w = g.w + 0.6;
  mk.box(lf.m(5.0, 0.61, 0, 5.2, 0.34, w, 0, 0, -0.02));
  for (const side of [-1, 1]) mk.box(lf.m(4.8, 0.92, side * (w / 2 - 0.12), 4.8, 0.3, 0.24, 0, 0, -0.02));
  mk.box(lf.m(7.5, 0.48, 0, 0.5, 0.5, w + 0.3)); // lip stone
  for (const side of [-1, 1]) {
    mk.prism(lf.m(7.0, 0.3, side * (w / 2 - 0.35), 1, 1, 1, HALF_PI), [-0.45, 0, 0.45, 0, 0, -1.3], 0.5); // corbels
  }
  // rubble: fallen blocks on the coping, one hanging off the broken end
  const lime = ctx.kit.surface('limestone', lf.base.elements[12]!, lf.base.elements[14]!);
  const count = 5 + Math.floor(rnd() * 4);
  for (let k = 0; k < count; k++) {
    const side = rnd() < 0.5 ? -1 : 1;
    const along = side * (g.w / 2 + 0.2 + rnd() * 2.6);
    const sz = 0.35 + rnd() * 0.7;
    const m = lf.m(1.3 + rnd() * 1.3, 0.72 + sz * 0.4, along, sz * 1.3, sz * 0.8, sz, rnd() * 3, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.4);
    (k % 3 === 0 ? mk : lime).box(m);
  }
  // water: a chute sliding over the coping and the spout, then ribbons that leave the lip on a parabola, widen and
  // break into foam on the sea (layered veils + foam strands, ragged edges, splash patch)
  const ey = edgeY(st, 1);
  const ribbons = g.w >= 5 ? 2 : 1;
  const fall = Math.max(12, Math.min(46, ey + 0.8 - Math.max(groundBelow - 2, -2)));
  const rowsN = ctx.q.density > 0.7 ? 10 : 7;
  for (let r = 0; r < ribbons; r++) {
    const wr = ribbons === 1 ? Math.min(4.6, g.w * 0.78) : (r === 0 ? 2.1 : 3.0);
    const off = ribbons === 1 ? 0 : (r === 0 ? -g.w * 0.22 : g.w * 0.2);
    const ax = st.x + st.rx * (st.hw + 0) + st.tx * off;
    const az = st.z + st.rz * (st.hw + 0) + st.tz * off;
    // flat chute over the coping + spout: from the water edge out to the lip, flowing outward (+right)
    const chute = flatRows(ax - st.rx * 0.35, ey + 0.86, az - st.rz * 0.35, st.rx, st.rz, 8.0, wr / 2, 5);
    sec.water.strip(chute, st.tx, st.tz, [0, 1, 0], { lat: 0, wScale: 1, nOff: 0.02, seed: 40 + r + st.s * 0.01, cols: 3, foamK: 1 }, 0.1);
    // the falling ribbon: thrown off the lip, bending into a free fall
    const fx = ax + st.rx * 7.7;
    const fz = az + st.rz * 7.7;
    const rows = spillRows(fx, ey + 0.82, fz, st.rx, st.rz, fall, 2.4, wr / 2, rowsN);
    sec.water.fall(rows, st.tx, st.tz, [st.rx, 0.1, st.rz], 1.1, ctx.q.density, ctx.q.density > 0.7 ? 2 : 1);
    const bot = rows[rows.length - 1]!;
    const yb = bot.y;
    sec.foam.patch(bot.x, Math.max(yb, 0) + 0.15, bot.z, st.rx, st.rz, 5 + wr * 1.4, g.s + r * 5);
    ctx.mist.push({ x: bot.x, y: Math.max(yb, 0), z: bot.z, radius: 6 + wr * 1.5, height: 11, density: 0.65 });
    ctx.waterfalls.push({ x: fx, y: ey + 0.8 - fall / 2, z: fz, radius: 55, kind: 'waterfall' });
    if (r === 0 && g.w >= 4.4) falls.mist.push({ x: bot.x, y: Math.max(yb, 0) - 1, z: bot.z, sx: 0.42, sy: 0.35, sz: 0.42 });
  }
}

// ───────────────────────────── tiered arcade ─────────────────────────────

const PIER = 10.4; // pier spacing along the canal
const PIER_W = 2.8;
const FACE = 2.9; // nominal start of the terrain's drop face (m beyond the channel edge)
const DEPTH0 = 2.4;

interface Pier { st: Stn; top: number; ground: number; ok: boolean; tiers: number; back: number[] }

/** Metres beyond the channel edge where the terrain's drop face passes world height y (the face batters outward going down). */
function faceDu(ctx: BuildContext, st: Stn, y: number): number {
  for (let du = 2.6; du < 16; du += 0.25) {
    if (ctx.ground.heightAt(edgeX(st, 1, du), edgeZ(st, 1, du)) < y) return du;
  }
  return FACE + 1;
}

function buildArcade(sec: Sector, info: CanalInfo): void {
  const { ctx } = sec;
  const { stns, drop } = info;
  const seg = Math.max(6, Math.round(8 * ctx.q.detail));
  // coarser quality: wider bays (fewer, taller arches) keep the same silhouette for about 20% fewer triangles
  const pier = ctx.q.density < 0.75 ? 13 : PIER;
  const rin = (pier - PIER_W) / 2;
  const tierSmall = rin + 0.9 + 0.7 + 2.3;
  const tierBig = tierSmall * 1.7;
  const lf = new LF();
  const tierTop = (t: number): number => (t === 0 ? 0 : t === 1 ? -tierSmall : -2 * tierSmall);
  const tierH = (t: number): number => (t === 2 ? tierBig : tierSmall);
  const tierDepth = (t: number): number => DEPTH0 + t * 0.45;
  const piers: Pier[] = [];
  for (let s = CANAL_S0 + 4; s <= CANAL_S1 - 12; s += pier) {
    const idx = Math.max(0, Math.min(stns.length - 1, Math.round(((s - CANAL_S0) / (CANAL_S1 - CANAL_S0)) * (stns.length - 1))));
    const st = stationAt(ctx, s);
    const top = st.yR + 0.72;
    const g = groundMin(ctx, edgeX(st, 1, FACE + 2.5), edgeZ(st, 1, FACE + 2.5), 2.6);
    const ground = g > 900 ? -10 : g;
    const H = top - ground;
    const ok = drop[idx]! && H >= 8;
    const tiers = H >= 29 ? 3 : H >= 17 ? 2 : 1;
    // where the face really is at the middle of each tier (and under the last one), so nothing floats or is buried
    const back: number[] = [];
    if (ok) {
      for (let t = 0; t < tiers; t++) back.push(Math.max(2.6, faceDu(ctx, st, top + tierTop(t) - tierH(t) / 2) - 0.35));
      back.push(Math.max(2.6, faceDu(ctx, st, Math.max(ground + 1.5, top + tierTop(tiers - 1) - tierH(tiers - 1) - 2)) - 0.35));
    }
    piers.push({ st, top, ground, ok, tiers, back });
  }
  const lime = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('limestone', x, z);
  const marble = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('marble', x, z);

  for (let k = 0; k < piers.length; k++) {
    const p = piers[k]!;
    if (!p.ok) continue;
    const st = p.st;
    const ox = edgeX(st, 1, FACE);
    const oz = edgeZ(st, 1, FACE);
    lf.set(ox, p.top, oz, st.yaw + HALF_PI);
    const L = lime(ox, oz);
    const M = marble(ox, oz);
    const odd = k % 2 === 1;
    // pier shafts, tier by tier (the big tier only has every second pier); each starts at the real face
    for (let t = 0; t < p.tiers; t++) {
      if (t === 2 && odd) continue;
      const top = tierTop(t);
      const bot = top - tierH(t);
      const w = PIER_W + (t === 2 ? 1.0 : t * 0.25);
      const dep = tierDepth(t);
      L.prism(lf.m(0, 0, p.back[t]! - FACE + dep / 2), [-w / 2 - 0.12, bot, w / 2 + 0.12, bot, w / 2, top - 0.7, -w / 2, top - 0.7], dep);
    }
    // string courses at every tier top (continuous marble band, proud of the piers)
    for (let t = 0; t < p.tiers; t++) {
      const dep = tierDepth(t);
      M.box(lf.m(0, tierTop(t) - 0.35, p.back[t]! - FACE + dep / 2 + 0.05, pier - 0.08, 0.7, dep + 0.3));
    }
    // stepped footing from the last tier down to the ground
    const lastT = p.tiers - 1;
    if (!(lastT === 2 && odd)) {
      const footTop = tierTop(lastT) - tierH(lastT);
      const footBot = p.ground - p.top - 0.8;
      const footH = footTop - footBot;
      if (footH > 0.5) {
        const nSteps = Math.max(1, Math.min(3, Math.ceil(footH / 8)));
        const bF = p.back[p.tiers]!;
        for (let q = 0; q < nSteps; q++) {
          const y1 = footTop - (footH * q) / nSteps;
          const y0 = footTop - (footH * (q + 1)) / nSteps;
          const grow = 0.5 * (q + 1);
          const w = PIER_W + (lastT === 2 ? 1.0 : lastT * 0.25) + grow;
          const dep = tierDepth(lastT) + grow;
          const bk = Math.max(p.back[lastT]!, bF * (q + 1) / nSteps + p.back[lastT]! * (1 - (q + 1) / nSteps)); // follows the batter
          L.box(lf.m(0, (y0 + y1) / 2, bk - FACE + dep / 2, w, y1 - y0 + 0.02, dep));
          if (q < nSteps - 1) M.box(lf.m(0, y0 + 0.12, bk - FACE + dep / 2, w + 0.3, 0.24, dep + 0.3));
        }
      }
    }
    // arches toward the next pier
    const nx = piers[k + 1];
    if (!nx || !nx.ok) continue;
    const mid = stationAt(ctx, (st.s + nx.st.s) / 2);
    const slope = Math.atan2(nx.top - p.top, nx.st.s - st.s);
    for (let t = 0; t < Math.min(p.tiers, nx.tiers); t++) {
      if (t === 2) break; // the big tier is handled below
      const dep = tierDepth(t);
      const bk = Math.min(p.back[t]!, nx.back[t]!);
      lf.set(edgeX(mid, 1, bk), (p.top + nx.top) / 2 + tierTop(t), edgeZ(mid, 1, bk), mid.yaw + HALF_PI);
      const spring = -1.9 - rin;
      archRing(L, lf.m(0, 0, dep / 2, 1, 1, 1, 0, 0, slope), 0, spring, rin, rin + 0.9, dep, seg, true, 0, Math.PI, { faceB: M, back: false });
      M.box(lf.m(0, spring + rin + 0.95, dep / 2, 0.9, 0.5, dep + 0.2, 0, 0, slope)); // keystone
    }
    // tall bottom tier: one double-span arch across piers k and k + 2 (even k)
    const nn = piers[k + 2];
    if (!odd && p.tiers === 3 && nn && nn.ok && nn.tiers === 3) {
      const sp = nn.st.s - st.s;
      const mid2 = stationAt(ctx, st.s + sp / 2);
      const r = (sp - (PIER_W + 1.0) - 0.4) / 2;
      const dep = tierDepth(2);
      const bk = Math.min(p.back[2]!, nn.back[2]!);
      lf.set(edgeX(mid2, 1, bk), (p.top + nn.top) / 2 + tierTop(2), edgeZ(mid2, 1, bk), mid2.yaw + HALF_PI);
      const spring = -1.9 - r;
      const roll = Math.atan2(nn.top - p.top, sp);
      archRing(L, lf.m(0, 0, dep / 2, 1, 1, 1, 0, 0, roll), 0, spring, r, r + 0.95, dep, seg + 4, true, 0, Math.PI, { faceB: M, back: false });
      M.box(lf.m(0, spring + r + 1.0, dep / 2, 1.2, 0.6, dep + 0.2, 0, 0, roll));
    }
  }
}

// ───────────────────────────── footbridge ─────────────────────────────

function buildBridge(sec: Sector, info: CanalInfo): void {
  const { ctx } = sec;
  const st = stationAt(ctx, info.bridgeS);
  const hw = st.hw;
  const yMid = (st.yL + st.yR) / 2;
  const spring = 7.2; // height of the springing above the local edge water
  const crown = 15.2;
  const rise = crown - spring;
  const half = hw + 0.4;
  const R = (half * half + rise * rise) / (2 * rise);
  const phi = Math.asin(Math.min(0.99, half / R));
  const depth = 7.0;
  const lf = new LF(st.x, yMid, st.z, st.yaw);
  const yc = crown - R; // arch centre height above yMid
  const lime = ctx.kit.surface('limestone', st.x, st.z);
  const marble = ctx.kit.surface('marble', st.x, st.z);
  const seg = Math.max(16, Math.round(26 * ctx.q.detail));
  // ring (limestone) with marble face band
  archRing(lime, lf.m(0, 0, 0), 0, yc, R, R + 1.7, depth, seg, true, HALF_PI - phi, HALF_PI + phi);
  archRing(marble, lf.m(0, 0, 0), 0, yc, R + 1.7, R + 2.0, depth + 0.5, seg, true, HALF_PI - phi, HALF_PI + phi);
  // spandrel walls up to the deck on both faces and the deck itself
  const deckY = crown + 2.0 + 1.1;
  const pts: number[] = [];
  const nsp = seg;
  for (let j = 0; j <= nsp; j++) {
    const a = HALF_PI - phi + (2 * phi * j) / nsp;
    const x = Math.cos(a) * (R + 2.0);
    const y = yc + Math.sin(a) * (R + 2.0);
    pts.push(x, y, 0, x, deckY, 0);
  }
  for (const zf of [-1, 1]) {
    const arr = Float32Array.from(pts);
    for (let j = 0; j <= nsp; j++) for (let k = 0; k < 2; k++) arr[(j * 2 + k) * 3 + 2] = (zf * (depth + 0.5)) / 2;
    lime.grid(nsp + 1, 2, arr, { flip: zf > 0 }, lf.m(0, 0, 0));
  }
  // abutment blocks, deck slab, balustrade and cornice
  const spanX = half + 3.2;
  marble.box(lf.m(0, deckY + 0.14, 0, spanX * 2, 0.28, depth + 0.9));
  lime.box(lf.m(0, deckY - 0.22, 0, spanX * 2, 0.5, depth + 0.4));
  const post = Math.max(10, Math.round(spanX / 2.4));
  for (const zf of [-1, 1]) {
    marble.box(lf.m(0, deckY + 1.2, zf * (depth / 2 + 0.1), spanX * 2, 0.16, 0.36));
    marble.box(lf.m(0, deckY + 0.42, zf * (depth / 2 + 0.1), spanX * 2, 0.34, 0.3));
    for (let i = 0; i <= post; i++) {
      const x = -spanX + (2 * spanX * i) / post;
      marble.box(lf.m(x, deckY + 0.8, zf * (depth / 2 + 0.1), 0.34, 0.8, 0.34));
      if (i % 3 === 0) marble.sphere(lf.m(x, deckY + 1.5, zf * (depth / 2 + 0.1), 0.3), 7, 4);
    }
  }
  // the sluice head under the arch: the curtain at s 3212 (dynamic/curtains: 14 m wide, falling from 12 m, with a rock
  // lip) pours from this carved stone trough, which hangs from the vault on stone struts and beds the lip rocks
  const TW = 9.5;
  lime.box(lf.m(0, 12.3, -0.55, TW * 2, 2.7, 6.2));
  for (const [y, h, grow] of [[13.75, 0.3, 0.45], [10.92, 0.26, 0.3], [12.6, 0.14, 0.14]] as const) {
    marble.box(lf.m(0, y, -0.55, TW * 2 + grow, h, 6.2 + grow));
  }
  for (const zf of [-1, 1]) {
    const face = -0.55 + zf * 3.16;
    for (let i = -3; i <= 3; i++) {
      marble.box(lf.m(i * 3.05, 12.2, face, 0.42, 2.5, 0.22));
      if (i < 3) marble.torus(lf.m(i * 3.05 + 1.52, 11.75, face, 1, 1, 1, 0, HALF_PI, 0), 0.46, 0.09, 12, 4);
    }
  }
  for (const x of [-8.6, -4.3, 0, 4.3, 8.6]) {
    const soffit = yc + Math.sqrt(Math.max(0, R * R - x * x));
    const top = soffit + 0.35;
    for (const z of [-2.4, 1.5]) {
      lime.box(lf.m(x, (13.9 + top) / 2, z, 0.7, Math.max(0.4, top - 13.9), 0.8));
      marble.box(lf.m(x, soffit - 0.18, z, 1.15, 0.28, 1.1));
    }
  }
  // abutments: down from the deck to the ground on each side (the left is the cliff, the right the drop)
  for (const side of [-1, 1] as const) {
    const ex = edgeX(st, side, 0);
    const ez = edgeZ(st, side, 0);
    const ey = edgeY(st, side);
    const g = groundMin(ctx, edgeX(st, side, 2.5), edgeZ(st, side, 2.5), 3);
    const bottom = g > 900 ? ey - 2 : Math.min(ey - 1, g - 0.5);
    const top = yMid + deckY - 0.4;
    if (top - bottom < 2) continue;
    const l2 = new LF(ex, 0, ez, st.yaw);
    const cx = side * 3.2;
    lime.box(l2.m(cx, (top + bottom) / 2, 0, 6.4, top - bottom, depth + 0.4));
    marble.box(l2.m(cx, ey + 3.3, 0, 6.7, 0.3, depth + 0.7));
    marble.box(l2.m(cx, ey + 0.9, 0, 6.6, 0.26, depth + 0.6));
  }
  // lamp posts at the four deck corners (bronze + glowing bulb)
  const bronze = ctx.kit.surface('bronze', st.x, st.z);
  const glow = ctx.kit.emissive(GLOW, 3.0, st.x, st.z);
  for (const sx of [-1, 1]) {
    for (const zf of [-1, 1]) {
      const x = sx * (spanX - 0.4);
      const z = zf * (depth / 2 + 0.1);
      bronze.cyl(lf.m(x, deckY + 0.28, z), 0.12, 0.07, 2.6, 6, 'both');
      glow.sphere(lf.m(x, deckY + 3.05, z, 0.26, 0.34, 0.26), 6, 4);
    }
  }
  ctx.lights.add({ x: st.x, y: yMid + deckY + 3, z: st.z, color: '#ffd9a0', intensity: 80, distance: 40 });
}

// ───────────────────────────── belvedere ─────────────────────────────

/** A stone balcony on the coping, projecting over the drop: slab, corbels, turned balustrade, corner piers, urns. */
function belvedere(sec: Sector, st: Stn): void {
  const { ctx } = sec;
  const lf = new LF(edgeX(st, 1, 0), edgeY(st, 1), edgeZ(st, 1, 0), st.yaw); // local +X = outward, -Z = forward
  const mb = ctx.kit.surface('marble', lf.base.elements[12]!, lf.base.elements[14]!);
  const lime = ctx.kit.surface('limestone', lf.base.elements[12]!, lf.base.elements[14]!);
  const L = 6.4;
  const x0 = 2.7;
  const x1 = 5.9;
  lime.box(lf.m((x0 + x1) / 2, 0.55, 0, x1 - x0, 0.36, L));
  for (const cz of [-L / 2 + 0.7, 0, L / 2 - 0.7]) lime.prism(lf.m(x1 - 0.5, 0.3, cz, 1, 1, 1, HALF_PI), [-0.35, 0, 0.35, 0, 0, -0.9], 0.5);
  mb.box(lf.m((x0 + x1) / 2, 0.76, 0, x1 - x0 - 0.1, 0.07, L - 0.1));
  const post = (x: number, z: number): void => {
    mb.box(lf.m(x, 1.35, z, 0.22, 0.95, 0.22));
  };
  const nz = 7;
  for (let i = 0; i <= nz; i++) post(x1 - 0.15, -L / 2 + 0.15 + ((L - 0.3) * i) / nz);
  const nx = 4;
  for (let i = 1; i < nx; i++) for (const sz of [-1, 1]) post(x0 + 0.15 + ((x1 - x0 - 0.3) * i) / nx, sz * (L / 2 - 0.15));
  mb.box(lf.m(x1 - 0.15, 1.9, 0, 0.3, 0.12, L));
  for (const sz of [-1, 1]) mb.box(lf.m((x0 + x1) / 2, 1.9, sz * (L / 2 - 0.15), x1 - x0, 0.12, 0.3));
  for (const sz of [-1, 1]) {
    for (const x of [x1 - 0.2, x0 + 0.2]) {
      mb.box(lf.m(x, 1.5, sz * (L / 2 - 0.2), 0.42, 1.4, 0.42));
      mb.sphere(lf.m(x, 2.4, sz * (L / 2 - 0.2), 0.28), 7, 4);
    }
  }
}
