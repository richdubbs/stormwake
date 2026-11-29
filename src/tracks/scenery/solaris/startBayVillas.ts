/**
 * Start Bay: the terraced Mediterranean village climbing the 110 m limestone cliff on the PORT side (landmark
 * `villaCliffs`). The generic terrain already builds the cliff; this module stands everything on its real surface
 * (`ctx.ground.heightAt`):
 *
 *  - terrace ROWS cut along contour lines every 6.2-8.7 m of elevation: a continuous white retaining wall standing 2 m
 *    proud of the slope and reaching down to the local ground (no floating), a paved walkway on top and switchback
 *    stairways climbing from row to row;
 *  - whitewashed `plaster` villas with terracotta roofs (hipped, gabled, barrel, domed, flat terraces), arched loggias,
 *    balconies, shutters, doors, chimneys, pergolas with bougainvillea, densest low on the cliff and thinning upward,
 *    with foundations down to the lowest ground under each footprint;
 *  - a chapel with a blue dome and a campanile on a prominent terrace near s ~ 215, a waterfront row of arcaded
 *    shop-houses with awnings at the foot of the cliff on a pile-supported quay, and cypress / umbrella pine / shrub
 *    clusters.
 *
 * Counts scale with `ctx.q.density`; nothing here is animated.
 */
import { fbm3 } from '../kit/noise';
import { Env, Frame, groundStats, lerp, quad, startBayReport } from './startBayCommon';
import { buildBellTower, buildChapel, buildHouse, tree, type HouseSpec, type RoofKind } from './startBayHouse';
import { makeShore } from './startBayMarina';

/** Footprint in (s, k) track space: k is the distance left of the centre line (|u|). */
interface Footprint { s0: number; s1: number; k0: number; k1: number }
const clash = (list: Footprint[], s0: number, s1: number, k0: number, k1: number, sSlack = 0.5, kSlack = 1.6): boolean =>
  list.some((q) => s0 < q.s1 - sSlack && s1 > q.s0 + sSlack && k0 < q.k1 - kSlack && k1 > q.k0 + kSlack);

const S_MIN = -26;
const S_MAX = 414;
/** Rows below this elevation end here: the Inner Temple Run channel starts at s ~ 424 on the left. */
const S_LOW_MAX = 398;
const WALL_OUT = 2.0;
const FRONT = 0.5;

/** Contour crossing: smallest |u| (u < 0) at which the cliff reaches height y, or null. */
function contourK(env: Env, s: number, y: number): number | null {
  const hw = env.hw(s);
  for (let k = hw + 6; k < 270; k += 0.75) {
    const f = env.at(s, -k, 0);
    const h = env.ground(f.x, f.z);
    if (h === h && h >= y) {
      const f2 = env.at(s, -(k + 2), 0);
      const h2 = env.ground(f2.x, f2.z);
      if (h2 === h2 && h2 >= y - 0.6) return k;
    }
  }
  return null;
}

interface Row { y: number; k: number[]; s0: number; ds: number }

function buildRow(env: Env, y: number): Row {
  const ds = 3;
  const n = Math.floor((S_MAX - S_MIN) / ds) + 2;
  const raw: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = S_MIN + i * ds;
    const k = y < 34 && s > S_LOW_MAX ? null : contourK(env, s, y);
    raw.push(k === null ? Number.NaN : k);
  }
  const k = raw.map((v, i) => {
    if (v !== v) return v;
    let a = 0;
    let c = 0;
    for (let d = -4; d <= 4; d++) {
      const j = i + d;
      if (j < 0 || j >= n || raw[j] !== raw[j]) continue;
      a += raw[j]!; c++;
    }
    return a / c;
  });
  return { y, k, s0: S_MIN, ds };
}

function rowK(row: Row, s: number): number {
  const t = (s - row.s0) / row.ds;
  const i = Math.max(0, Math.min(row.k.length - 2, Math.floor(t)));
  const a = row.k[i]!;
  const b = row.k[i + 1]!;
  if (a !== a || b !== b) return Number.NaN;
  return lerp(a, b, t - i);
}

const densityAt = (y: number): number => 0.82 * Math.exp(-y / 58) + 0.06;

/** Continuous retaining wall (2 m proud of the slope, down to the local ground) with a paved walkway on top. */
function terraceWall(env: Env, row: Row): void {
  const plaster = env.g('plaster');
  const lime = env.g('limestone');
  const yTop = row.y + 0.3;
  const step = Math.round(5 / env.det);
  let prev: { x: number; z: number; xi: number; zi: number; bot: number } | null = null;
  const nSeg = Math.floor((S_MAX - S_MIN) / step);
  for (let i = 0; i <= nSeg; i++) {
    const s = S_MIN + i * step;
    const k = rowK(row, s);
    if (k !== k) { prev = null; continue; }
    const f = env.at(s, -(k - WALL_OUT), 0);
    const x = f.x;
    const z = f.z;
    const fi = env.at(s, -(k + 0.4), 0);
    const xi = fi.x; // `env.at` returns a shared scratch frame: copy before the next call
    const zi = fi.z;
    let bot = row.y - 1.5;
    for (let q = 0; q < 3; q++) {
      const fq = env.at(s, -(k - WALL_OUT - 0.8 + q * 1.0), 0);
      const h = env.ground(fq.x, fq.z);
      if (h === h) bot = Math.min(bot, h - 0.7);
    }
    const cur = { x, z, xi, zi, bot };
    if (prev) {
      const b0 = Math.min(prev.bot, cur.bot);
      quad(plaster, null, prev.x, b0, prev.z, cur.x, b0, cur.z, cur.x, yTop, cur.z, prev.x, yTop, prev.z);
      quad(lime, null, prev.x, yTop + 0.02, prev.z, cur.x, yTop + 0.02, cur.z, cur.xi, yTop + 0.02, cur.zi, prev.xi, yTop + 0.02, prev.zi);
    }
    prev = cur;
  }
}

/** Stairway leg from row `a` up to row `b`: ribbon + guard walls with a support wall down to the ground. */
function stairLeg(env: Env, ra: Row, rb: Row, s0: number, s1: number): void {
  const lime = env.g('limestone');
  const plaster = env.g('plaster');
  const ka0 = rowK(ra, s0);
  const kb1 = rowK(rb, s1);
  if (ka0 !== ka0 || kb1 !== kb1) return;
  const ya = ra.y + 0.3;
  const yb = rb.y + 0.3;
  const n = 3;
  const pts: Array<{ x: number; y: number; z: number; xi: number; zi: number }> = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const s = lerp(s0, s1, t);
    const kc = lerp(ka0, kb1, t) - 0.6;
    const f = env.at(s, -(kc - 0.8), 0);
    const x = f.x; // `env.at` returns a shared scratch frame: copy before the next call
    const z = f.z;
    const fi = env.at(s, -(kc + 0.8), 0);
    pts.push({ x, y: lerp(ya, yb, t), z, xi: fi.x, zi: fi.z });
  }
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    quad(lime, null, a.x, a.y + 0.04, a.z, b.x, b.y + 0.04, b.z, b.xi, b.y + 0.04, b.zi, a.xi, a.y + 0.04, a.zi);
    const g0 = env.ground(a.x, a.z);
    const g1 = env.ground(b.x, b.z);
    const bot0 = Math.min(a.y - 1, g0 === g0 ? g0 - 0.6 : a.y - 3);
    const bot1 = Math.min(b.y - 1, g1 === g1 ? g1 - 0.6 : b.y - 3);
    quad(plaster, null, a.x, bot0, a.z, b.x, bot1, b.z, b.x, b.y + 0.62, b.z, a.x, a.y + 0.62, a.z);
    quad(plaster, null, b.xi, bot1, b.zi, a.xi, bot0, a.zi, a.xi, a.y + 0.62, a.zi, b.xi, b.y + 0.62, b.zi);
  }
}

function pickRoof(rnd: () => number): RoofKind {
  const r = rnd();
  return r < 0.36 ? 'hip' : r < 0.58 ? 'flat' : r < 0.74 ? 'gable' : r < 0.87 ? 'barrel' : 'dome';
}

function villaSpec(rnd: () => number, w: number, d: number, yRow: number, roof: RoofKind, dens: number): HouseSpec {
  const lod = Math.max(0.3, (1 - (yRow / 110) * 0.75) * (0.55 + 0.45 * dens));
  const tall = rnd();
  const floors = yRow > 70 ? (tall < 0.8 ? 1 : 2) : tall < 0.2 ? 1 : tall < 0.78 ? 2 : 3;
  return {
    w, d, floors: roof === 'dome' ? Math.min(2, floors) : floors, roof, lod,
    door: (rnd() - 0.5) * 1.6,
    balcony: rnd() < 0.4, chimney: rnd() < 0.36, pergola: rnd() < 0.18, stairs: rnd() < 0.2, awning: rnd() < 0.34,
    loggia: rnd() < 0.14,
    paint: rnd() < 0.62 ? 0 : rnd() < 0.65 ? 1 : 2,
    awningColor: rnd() < 0.55 ? 0 : 1,
  };
}

/** Waterfront row: narrow arcaded shop-houses with awnings along the cliff foot. */
function waterfrontRow(env: Env, rnd: () => number, fps: Footprint[]): void {
  const row = buildRow(env, 3.4);
  const wall = env.g('plaster');
  terraceWall(env, row);
  let s = S_MIN + 4;
  while (s < S_MAX - 24) {
    const w = 5.4 + rnd() * 3.4;
    const sc = s + w / 2;
    const gap = 0.6 + rnd() * 3.2;
    const k = rowK(row, sc);
    s += w + gap;
    if (k !== k || rnd() < 0.5 + (1 - env.dens) * 0.3) continue;
    const d = 5.2;
    const f = env.at(sc, -(k + FRONT + d / 2), 0);
    const yaw = Math.atan2(-f.rx, -f.rz);
    const floorY = row.y + 0.3;
    const st = groundStats(env, f.x, f.z, yaw, w, d, 3, 3);
    if (st.n < 4) continue;
    const F = new Frame(f.x, floorY, f.z, yaw);
    const base = Math.min(st.min, floorY - 1.5) - 1.0;
    wall.box(F.m(0, (base - floorY) / 2, 0, w + 0.3, floorY - base, d + 0.3));
    const spec: HouseSpec = {
      w, d, floors: rnd() < 0.55 ? 2 : 3, roof: rnd() < 0.55 ? 'flat' : 'hip', lod: 0.6, door: (rnd() - 0.5) * 1.4,
      balcony: rnd() < 0.5, chimney: rnd() < 0.2, pergola: false, stairs: false, awning: true, loggia: false,
      paint: rnd() < 0.7 ? 0 : 1, awningColor: rnd() < 0.5 ? 0 : 1,
    };
    buildHouse(env, F, spec, rnd);
    fps.push({ s0: sc - w / 2, s1: sc + w / 2, k0: k + FRONT, k1: k + FRONT + d });
  }
}

/** Left quay on piles at the waterline of the cliff foot, with moored bollards. */
function leftQuay(env: Env, rnd: () => number): void {
  const shore = makeShore(env, -1);
  const lime = env.g('limestone');
  const timber = env.g('timber');
  const bronze = env.g('bronze');
  const yD = 1.1;
  for (let s = S_MIN; s < 394; s += 40) {
    const segL = Math.min(40, 394 - s);
    if (segL < 6) break;
    const sc = s + segL / 2;
    const u = shore.u(sc) + 1.8; // deck centre, toward the water
    const f = env.at(sc, u, 0);
    const F = new Frame(f.x, f.y, f.z, f.yaw);
    timber.box(F.m(0, yD - 0.12, 0, 4.4, 0.2, segL - 0.1));
    lime.box(F.m(2.2 - 0.2, yD - 0.02, 0, 0.45, 0.4, segL));
    const nP = Math.max(2, Math.round(segL / 10));
    for (let k = 0; k < nP; k++) {
      const z = -segL / 2 + 2 + (k / (nP - 1)) * (segL - 4);
      const wp = F.p(1.6, 0, z);
      const gh = env.ground(wp.x, wp.z);
      const yb = gh === gh ? Math.min(gh - 0.2, yD - 2) : -4;
      timber.cyl(F.m(1.6, yb - f.y, z), 0.19, 0.17, yD - yb + f.y + 0.1, 5, 'none');
    }
    if (rnd() < 0.5) bronze.cyl(F.m(2.0, yD, -segL / 2 + 4 + rnd() * (segL - 8)), 0.2, 0.15, 0.5, 5, 'top');
  }
}

export function buildVillas(env: Env): void {
  const rnd = env.rng('villas');
  const fps: Footprint[] = [];

  // contour rows (every 6.2 m up to 40 m, then 8.7 m)
  const ys: number[] = [];
  for (let y = 9.6; y < 106; y += y < 40 ? 6.2 : 8.7) ys.push(y);
  const rows = ys.map((y) => buildRow(env, y));
  rows.forEach((r) => { if (r.y < 62) terraceWall(env, r); });
  waterfrontRow(env, env.rng('villas-quay'), fps);
  leftQuay(env, rnd);

  // landmark terrace: chapel + bell tower (reserved before the villas)
  const landRow = rows.find((r) => r.y > 24 && r.y < 36) ?? rows[3]!;
  const landmark = (kind: 'chapel' | 'tower', sc: number): void => {
    const k = rowK(landRow, sc);
    if (k !== k) return;
    const d = kind === 'chapel' ? 7.6 : 4.4;
    const w = kind === 'chapel' ? 6.9 : 5.0;
    const f = env.at(sc, -(k + FRONT + d / 2), 0);
    const yaw = Math.atan2(-f.rx, -f.rz);
    const floorY = landRow.y + 0.3;
    const F = new Frame(f.x, floorY, f.z, yaw);
    const st = groundStats(env, f.x, f.z, yaw, w, d, 3, 3);
    const base = (Number.isNaN(st.min) ? landRow.y - 3 : Math.min(st.min, landRow.y)) - 1.2;
    env.g('plaster').box(F.m(0, (base - floorY) / 2, 0, w, floorY - base, d + 0.4));
    if (kind === 'chapel') buildChapel(env, F); else buildBellTower(env, F);
    fps.push({ s0: sc - w / 2 - 1, s1: sc + w / 2 + 1, k0: k + FRONT, k1: k + FRONT + d });
  };
  landmark('tower', 203);
  landmark('chapel', 228);

  // villas along each row: collect candidates first, then thin them uniformly to the quota (keeps the low-dense profile)
  interface Cand {
    sc: number; k0: number; w: number; d: number; yL: number; ri: number; big: boolean; fp: Footprint;
    x: number; z: number; yaw: number; st: { min: number; max: number };
  }
  const cands: Cand[] = [];
  ys.forEach((yL, ri) => {
    const row = rows[ri]!;
    const base = densityAt(yL);
    let s = S_MIN + rnd() * 8;
    while (s < S_MAX) {
      const big = rnd() < 0.18 && yL < 60;
      const w = (big ? 10.6 : 6.2) + rnd() * 4.0;
      const d = 4.8 + rnd() * 1.3;
      const sc = s + w / 2;
      s += w + 1.0 + rnd() * 4.5;
      const cluster = fbm3(sc * 0.022, ri * 0.9, 4.1, 3);
      const p = Math.min(0.95, base * (0.5 + 1.1 * cluster));
      if (rnd() > p) continue;
      const k = rowK(row, sc);
      if (k !== k) continue;
      const k0 = k + FRONT;
      if (clash(fps, sc - w / 2, sc + w / 2, k0, k0 + d)) continue;
      const f = env.at(sc, -(k0 + d / 2), 0);
      const yaw = Math.atan2(-f.rx, -f.rz) + (rnd() - 0.5) * 0.05;
      const st = groundStats(env, f.x, f.z, yaw, w, d, 4, 4);
      const floorY = yL + 0.3;
      if (st.n < 8 || st.max - floorY > 13 || floorY - st.min > 9) continue;
      const fp: Footprint = { s0: sc - w / 2, s1: sc + w / 2, k0, k1: k0 + d };
      fps.push(fp);
      cands.push({ sc, k0, w, d, yL, ri, big, fp, x: f.x, z: f.z, yaw, st: { min: st.min, max: st.max } });
    }
  });
  const quota = Math.round(84 * env.dens);
  const keepP = Math.min(1, quota / Math.max(1, cands.length));
  for (const c of cands) {
    if (rnd() > keepP) { fps.splice(fps.indexOf(c.fp), 1); continue; }
    const { w, d, yL, k0, sc } = c;
    const floorY = yL + 0.3;
    const roof = pickRoof(rnd);
    const ww = roof === 'dome' ? Math.min(w, 7.4) : w;
    const spec = villaSpec(rnd, ww, d, yL, roof, env.dens);
    const base0 = Math.min(c.st.min, floorY - 0.6) - 1.0;
    const F = new Frame(c.x, floorY, c.z, c.yaw);
    env.g('plaster').box(F.m(0, (base0 - floorY) / 2, 0, ww + 0.3, floorY - base0, d + 0.3));
    if (c.big && ww > 10.4) {
      // two joined houses of different height and roof: split the frontage
      const wa = ww * (0.45 + rnd() * 0.12);
      const wb = ww - wa;
      const A = new Frame();
      A.base.copy(F.m(-ww / 2 + wa / 2, 0, 0));
      buildHouse(env, A, { ...spec, w: wa, roof: 'hip', door: 0.2 }, rnd);
      const B = new Frame();
      B.base.copy(F.m(ww / 2 - wb / 2, 0, 0));
      buildHouse(env, B, { ...spec, w: wb, floors: Math.max(1, spec.floors - 1), roof: rnd() < 0.5 ? 'flat' : 'barrel', door: -0.2 }, rnd);
    } else {
      buildHouse(env, F, spec, rnd);
    }
    startBayReport.villas.push({
      x: c.x, z: c.z, s: sc, k: k0 + d / 2, w: ww, d, floorY, baseY: base0, groundMin: c.st.min, groundMax: c.st.max, row: c.ri,
    });
  }

  // stair legs between rows (switchbacks: alternate the climb direction)
  for (let ri = 0; ri + 1 < rows.length; ri++) {
    if (rows[ri]!.y > 62) break;
    const dir = ri % 2 === 0 ? 1 : -1;
    const base = 20 + ((ri * 67) % 120);
    for (let s = base; s < S_MAX - 30; s += 130 + ((ri * 13) % 40)) {
      stairLeg(env, rows[ri]!, rows[ri + 1]!, dir > 0 ? s : s + 14, dir > 0 ? s + 14 : s);
    }
  }

  // vegetation: cypress and shrubs beside villas and in the gaps, umbrella pines on the upper terraces
  const nCy = Math.round(30 * env.dens);
  const nPi = Math.round(12 * env.dens);
  const nSh = Math.round(38 * env.dens);
  const pick = (): { x: number; z: number; y: number } | null => {
    const ri = Math.floor(rnd() * rows.length);
    const row = rows[ri]!;
    const s = S_MIN + rnd() * (S_MAX - S_MIN);
    const k = rowK(row, s);
    if (k !== k) return null;
    const off = rnd() < 0.5 ? 0.5 + rnd() * 1.6 : FRONT + 5.5 + rnd() * 4;
    if (clash(fps, s - 1.2, s + 1.2, k + off - 0.6, k + off + 0.6, 0, 0)) return null;
    const f = env.at(s, -(k + off), 0);
    return { x: f.x, z: f.z, y: row.y };
  };
  for (let i = 0, t = 0; i < nCy && t < nCy * 10; t++) {
    const p = pick();
    if (!p) continue;
    tree(env, p.x, p.z, 'cypress', 0.8 + rnd() * 0.9, rnd);
    i++;
  }
  for (let i = 0, t = 0; i < nPi && t < nPi * 12; t++) {
    const p = pick();
    if (!p || p.y < 20) continue;
    tree(env, p.x, p.z, 'pine', 0.8 + rnd() * 0.7, rnd);
    i++;
  }
  for (let i = 0, t = 0; i < nSh && t < nSh * 8; t++) {
    const p = pick();
    if (!p) continue;
    tree(env, p.x, p.z, 'shrub', 0.7 + rnd() * 1.0, rnd);
    i++;
  }
  // bougainvillea tumbling over the terrace walls
  const em = env.e('#d6338a', 1.15);
  for (let i = 0; i < Math.round(20 * env.dens); i++) {
    const row = rows[Math.floor(rnd() * Math.min(7, rows.length))]!;
    const s = S_MIN + rnd() * (S_MAX - S_MIN);
    const k = rowK(row, s);
    if (k !== k) continue;
    const f = env.at(s, -(k - WALL_OUT + 0.3), 0);
    const F = new Frame(f.x, row.y + 0.3, f.z, Math.atan2(-f.rx, -f.rz));
    em.sphere(F.m(0, 0.0, 0, 0.9 + rnd() * 0.5, 0.45, 0.8), 5, 2);
    em.sphere(F.m(0.9, -0.5, -0.2, 0.7, 0.8, 0.5), 5, 2);
  }
}
