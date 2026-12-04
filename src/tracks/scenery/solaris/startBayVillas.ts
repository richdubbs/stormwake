/**
 * Start Bay: the terraced Mediterranean village climbing the 110 m limestone cliff on the PORT side (landmark
 * `villaCliffs`). The generic terrain already builds the cliff; this module stands everything on its real surface
 * (`ctx.ground.heightAt`):
 *
 *  - limewashed villas in a dozen Aegean tints with tile roofs of three clays (hipped, gabled, barrel, domed, flat
 *    terraces with upper rooms), arched loggias, balconies, shutters, doors, chimneys, pergolas with bougainvillea,
 *    densest low on the cliff and thinning upward, with stone foundations down to the lowest ground under each footprint;
 *  - honey-stone garden walls only where houses (and a few olive terraces) need them: short runs with end piers,
 *    arched niches and bougainvillea spilling over, so the hill never reads as stripes;
 *  - limestone buttresses climbing the slope between the quarters, and a cut-out blanket of maquis and dry earth;
 *  - a chapel with a blue dome and a campanile on a prominent terrace near s ~ 215, a waterfront row of arcaded
 *    shop-houses on a stone quay with boat-house arches, stepped stairways, cypress, olive, umbrella pine and shrubs.
 *
 * Counts scale with `ctx.q.density`; nothing here is animated.
 */
import { fbm3 } from '../kit/noise';
import { Env, Frame, archProfile, groundStats, lerp, quad, startBayReport, strut } from './startBayCommon';
import { buildBellTower, buildChapel, buildHouse, painted, plot, tree, type HouseSpec, type RoofKind } from './startBayHouse';
import { makeShore } from './startBayMarina';
import { bougainvillea, crag, drapeCover, shrub } from './worldFlora';
import { P, type PaintIndex } from './worldPaint';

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

/** A run of retaining wall along a contour row, s0 .. s1 (may be clipped where the row has no ground). */
interface Run { s0: number; s1: number }

/**
 * Honey-stone retaining wall standing proud of the slope and reaching down to the local ground, with a pale coping and a
 * paved walk behind it. Each run is closed by a pier at both ends. `arches` cuts dark vaulted openings into tall faces.
 */
function terraceWall(env: Env, row: Row, run: Run, proud: number, rnd: () => number, arches = false): void {
  const stone = painted(env, rnd() < 0.72 ? P.stone : P.stoneDark);
  const cap = painted(env, P.stonePale);
  const yTop = row.y + 0.3;
  const step = Math.max(3, Math.round(4.5 / env.det));
  const n = Math.max(1, Math.ceil((run.s1 - run.s0) / step));
  interface Node { x: number; z: number; xi: number; zi: number; xo: number; zo: number; bot: number; nx: number; nz: number }
  let prev: Node | null = null;
  const pier = (c: Node): void => {
    const yaw = Math.atan2(-c.nx, -c.nz);
    const F = new Frame(c.x, 0, c.z, yaw);
    const bot = c.bot - 0.2;
    stone.box(F.m(0, (bot + yTop + 0.55) / 2, 0.25, 1.15, yTop + 0.55 - bot, 1.15));
    cap.box(F.m(0, yTop + 0.68, 0.25, 1.4, 0.26, 1.4));
  };
  let first = true;
  for (let i = 0; i <= n; i++) {
    const s = lerp(run.s0, run.s1, i / n);
    const k = rowK(row, s);
    if (k !== k) { if (prev) pier(prev); prev = null; first = true; continue; }
    const f = env.at(s, -(k - proud), 0);
    const x = f.x;
    const z = f.z;
    const nx = f.rx; // toward the water (port side)
    const nz = f.rz;
    const fi = env.at(s, -(k + 0.4), 0);
    const xi = fi.x; // `env.at` returns a shared scratch frame: copy before the next call
    const zi = fi.z;
    const fo = env.at(s, -(k - proud - 0.28), 0);
    const xo = fo.x;
    const zo = fo.z;
    let bot = row.y - 1.2;
    for (let q = 0; q < 3; q++) {
      const fq = env.at(s, -(k - proud - 0.8 + q * 1.0), 0);
      const h = env.ground(fq.x, fq.z);
      if (h === h) bot = Math.min(bot, h - 0.7);
    }
    const cur: Node = { x, z, xi, zi, xo, zo, bot, nx, nz };
    if (prev) {
      const b0 = Math.min(prev.bot, cur.bot);
      quad(stone, null, prev.x, b0, prev.z, cur.x, b0, cur.z, cur.x, yTop, cur.z, prev.x, yTop, prev.z);
      quad(cap, null, prev.xo, yTop - 0.3, prev.zo, cur.xo, yTop - 0.3, cur.zo, cur.xo, yTop + 0.18, cur.zo, prev.xo, yTop + 0.18, prev.zo);
      quad(cap, null, prev.xo, yTop + 0.18, prev.zo, cur.xo, yTop + 0.18, cur.zo, cur.xi, yTop + 0.02, cur.zi, prev.xi, yTop + 0.02, prev.zi);
      const mx = (prev.x + cur.x) / 2;
      const mz = (prev.z + cur.z) / 2;
      const gm = env.ground(mx + cur.nx * 0.4, mz + cur.nz * 0.4);
      const foot = Math.max(b0 + 0.6, gm === gm ? gm : b0);
      if (arches && yTop - foot > 2.3 && rnd() < 0.7) {
        const hh = Math.min(2.6, yTop - foot - 0.75);
        const F = new Frame(mx, foot, mz, Math.atan2(-cur.nx, -cur.nz));
        cap.prism(F.m(0, 0, -0.07), archProfile(2.35, hh * 0.58 + 0.12, 4), 0.1);
        painted(env, rnd() < 0.45 ? P.blue : P.shadow).prism(F.m(0, 0, -0.15), archProfile(1.9, hh * 0.58, 4), 0.1);
      }
      if (!first && i % 3 === 0) {
        const F = new Frame(prev.x, 0, prev.z, Math.atan2(-prev.nx, -prev.nz));
        stone.box(F.m(0, (prev.bot + yTop) / 2 - 0.15, -0.18, 0.75, yTop - prev.bot - 0.3, 0.5));
      }
      first = false;
    } else {
      pier(cur);
    }
    prev = cur;
  }
  if (prev) pier(prev);
}

/** Stepped stone stairway from row `a` up to row `b`, with a low pale balustrade on the water side. */
function stairLeg(env: Env, ra: Row, rb: Row, s0: number, s1: number): void {
  const stone = painted(env, P.stone);
  const cap = painted(env, P.stonePale);
  const ka0 = rowK(ra, s0);
  const kb1 = rowK(rb, s1);
  if (ka0 !== ka0 || kb1 !== kb1) return;
  const ya = ra.y + 0.3;
  const yb = rb.y + 0.3;
  const n = Math.max(5, Math.round(8 * env.det));
  let px = 0;
  let py = 0;
  let pz = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const s = lerp(s0, s1, t);
    const kc = lerp(ka0, kb1, t) - 1.5;
    const f = env.at(s, -kc, 0);
    const x = f.x;
    const z = f.z;
    const y = lerp(ya, yb, t);
    if (i > 0) {
      const mx = (px + x) / 2;
      const mz = (pz + z) / 2;
      const len = Math.hypot(x - px, z - pz) + 0.15;
      const yaw = Math.atan2(-(x - px), -(z - pz));
      const g = env.ground(mx, mz);
      const top = Math.max(py, y);
      const bot = Math.min(top - 0.9, g === g ? g - 0.5 : top - 3);
      stone.box(new Frame(mx, 0, mz, yaw).m(0, (bot + top) / 2, 0, 1.7, top - bot, len));
      strut(cap, null, px + f.rx * 0.85, py + 0.9, pz + f.rz * 0.85, x + f.rx * 0.85, y + 0.9, z + f.rz * 0.85, 0.22, 0.2);
    }
    px = x; py = y; pz = z;
  }
}

/**
 * Limestone buttresses climbing the slope: chains of fissured crags that cut across the contour rows and break the hill
 * into quarters. They reserve their ground, so no villa is placed inside one.
 */
function buttresses(env: Env, rows: Row[], fps: Footprint[]): void {
  const rnd = env.rng('villas-crags');
  const at = plot(env);
  const anchors: ReadonlyArray<readonly [number, number, number]> = [
    // s, first row, last row (exclusive): outcrops of different heights, never a regular comb
    [-18, 0, 13], [42, 3, 9], [118, 6, 13], [164, 0, 5], [262, 2, 12], [316, 7, 13], [362, 0, 8], [409, 1, 11],
  ];
  anchors.forEach(([s0, from, to]) => {
    let s = s0 + (rnd() - 0.5) * 8;
    for (let ri = from; ri < Math.min(to, rows.length); ri += env.dens > 0.7 ? 1 : 2) {
      const row = rows[ri]!;
      s += (rnd() - 0.46) * 13;
      const k = rowK(row, s);
      if (k !== k) continue;
      const kUp = ri + 1 < rows.length ? rowK(rows[ri + 1]!, s) : k + 6;
      const rise = ri + 1 < rows.length ? rows[ri + 1]!.y - row.y : 7;
      const run = kUp === kUp ? Math.max(1, kUp - k) : 8;
      const lean = Math.atan2(run, rise);
      const f = env.at(s, -(k + 0.9), 0);
      const h = env.ground(f.x, f.z);
      if (h !== h) continue;
      const yaw = Math.atan2(-f.rx, -f.rz);
      const w = 2.4 + rnd() * rnd() * 6;
      const long = Math.min(12, Math.hypot(run, rise) * (0.5 + rnd() * 0.55));
      // two shallow ledges stepped up the slope, bedded into it: the hill's own rock, not a boulder resting on the walls
      const turn = yaw + (rnd() - 0.5) * 0.4;
      const tilt = lean * (0.9 + rnd() * 0.14);
      const full = env.det > 0.7; // medium and low keep to one longer ledge
      for (const step of full ? [-0.42, 0.46] : [0]) {
        const along = step * long;
        const across = (rnd() - 0.5) * w * 0.8;
        const into = Math.sin(tilt) * along;
        crag(at, f.x - f.rx * into - f.rz * across, h + 0.1 + rnd() * 0.35 + Math.cos(tilt) * along, f.z - f.rz * into + f.rx * across,
          w * (step > 0 ? 0.74 : 1.05), long * (full ? 0.44 : 0.62), 1.05 + rnd() * 0.9, rnd, turn, tilt, (rnd() - 0.5) * 0.3, full ? 5 : 4, full ? 8 : 7);
      }
      // a shoulder block beside it and boulders shed at its foot
      if (rnd() < 0.5) {
        const fs = env.at(s + (rnd() < 0.5 ? -1 : 1) * w * 0.9, -(k + 1.4), 0);
        const hs = env.ground(fs.x, fs.z);
        if (hs === hs) crag(at, fs.x, hs, fs.z, 1.6 + rnd() * 2.2, 1.8 + rnd() * 2.6, 1.5 + rnd(), rnd, rnd() * 6.28, lean * 0.5, (rnd() - 0.5) * 0.8, 5, 8);
      }
      if (rnd() < 0.5) {
        const fb = env.at(s + (rnd() - 0.5) * 10, -(k - 0.6), 0);
        const hb = env.ground(fb.x, fb.z);
        if (hb === hb && Math.abs(fb.u) > fb.halfWidth + 10) crag(at, fb.x, hb + 0.3, fb.z, 1.2 + rnd() * 1.4, 0.9 + rnd(), 1.1 + rnd(), rnd, rnd() * 6.28, 0, (rnd() - 0.5), 4, 7);
      }
      fps.push({ s0: s - w * 0.8, s1: s + w * 0.8, k0: k - 1, k1: k + 5.5 });
    }
  });
}

/** Maquis, dry earth and garden green draped over the slope, ragged edged, thinning toward the water and the crest. */
function hillCover(env: Env): void {
  const ds = env.det > 0.8 ? 4.8 : 7.5;
  const dk = ds * 0.98;
  const s0 = S_MIN - 8;
  const nS = Math.ceil((S_MAX + 22 - s0) / ds) + 1;
  const nK = Math.ceil(170 / dk) + 1;
  drapeCover(plot(env), nS, nK, (i, j, out) => {
    const s = s0 + i * ds;
    const hw = env.hw(Math.max(0, s));
    const k = hw + 8.5 + j * dk;
    const f = env.at(s, -k, 0);
    const x = f.x;
    const z = f.z;
    const h = env.ground(x, z);
    if (h !== h) return false;
    out.x = x; out.z = z; out.y = h + 0.5;
    const patch = fbm3(x * 0.031, 2.7, z * 0.031, 3);
    let cover = 0.2 + patch * 0.98;
    if (h < 3.6) cover = 0;
    else if (h < 8) cover -= (8 - h) * 0.07;
    if (h > 92) cover -= (h - 92) * 0.012;
    if (s > S_MAX + 4 || s < S_MIN - 2) cover *= 0.6;
    out.cover = Math.max(0, Math.min(1, cover));
    return true;
  }, 9);
}

/**
 * The same hill running on past the harbor mouth (s 430-560): the bare faceted slope gets the maquis blanket, thinning out,
 * with cypress, olive and shrub on it and a few outcrops. All of it well up the bank, far from the water.
 */
function southSlope(env: Env): void {
  const ds = env.det > 0.8 ? 6.4 : 10;
  const s0 = S_MAX + 14;
  const s1 = 640;
  const nS = Math.ceil((s1 - s0) / ds) + 1;
  const nK = Math.ceil(150 / ds) + 1;
  drapeCover(plot(env), nS, nK, (i, j, out) => {
    const s = s0 + i * ds;
    const f = env.at(s, -(env.hw(s) + 22 + j * ds), 0);
    const h = env.ground(f.x, f.z);
    if (h !== h || h < 5) return false;
    out.x = f.x; out.z = f.z; out.y = h + 0.55;
    let cover = 0.32 + fbm3(f.x * 0.031, 2.7, f.z * 0.031, 3) * 0.98;
    if (h < 9) cover -= (9 - h) * 0.09;
    if (s > s1 - 45) cover -= (s - (s1 - 45)) * 0.011;
    out.cover = Math.max(0, Math.min(1, cover));
    return true;
  }, 9);
  const rnd = env.rng('south-slope');
  const at = plot(env);
  for (let i = 0; i < Math.round(46 * env.dens); i++) {
    const s = s0 - 8 + rnd() * (s1 - s0 - 14);
    const f = env.at(s, -(env.hw(s) + 27 + rnd() * 100), 0);
    const x = f.x;
    const z = f.z;
    const h = env.ground(x, z);
    if (h !== h || h < 9) continue;
    const r = rnd();
    if (i % 6 === 0) crag(at, x, h, z, 2.2 + rnd() * 3, 1.6 + rnd() * 2, 1.8 + rnd() * 2, rnd, rnd() * 6.28, 0, (rnd() - 0.5) * 0.5, 5, 8);
    else tree(env, x, z, r < 0.34 ? 'cypress' : r < 0.58 ? 'olive' : 'shrub', 1 + rnd() * 0.8, rnd);
  }
}

function pickRoof(rnd: () => number): RoofKind {
  const r = rnd();
  return r < 0.36 ? 'hip' : r < 0.58 ? 'flat' : r < 0.74 ? 'gable' : r < 0.87 ? 'barrel' : 'dome';
}

function villaSpec(rnd: () => number, w: number, d: number, yRow: number, roof: RoofKind, dens: number): HouseSpec {
  const lod = Math.max(0.3, (0.94 - (yRow / 110) * 0.8) * (0.55 + 0.45 * dens));
  const tall = rnd();
  const floors = yRow > 70 ? (tall < 0.8 ? 1 : 2) : tall < 0.2 ? 1 : tall < 0.78 ? 2 : 3;
  return {
    w, d, floors: roof === 'dome' ? Math.min(2, floors) : floors, roof, lod,
    door: (rnd() - 0.5) * 1.6,
    balcony: rnd() < 0.4, chimney: rnd() < 0.36, pergola: rnd() < 0.18, stairs: rnd() < 0.2, awning: rnd() < 0.34,
    loggia: rnd() < 0.14,
    paint: rnd() < 0.62 ? 0 : rnd() < 0.65 ? 1 : 2,
    awningColor: rnd() < 0.55 ? 0 : 1,
    wall: pickWall(rnd),
    tiles: pickTiles(rnd),
    upper: roof === 'flat' && yRow < 72 && rnd() < 0.7,
  };
}

const WALLS: ReadonlyArray<readonly [PaintIndex, number]> = [
  [P.white, 0.34], [P.cream, 0.18], [P.ochre, 0.14], [P.peach, 0.12], [P.rose, 0.09], [P.sky, 0.06], [P.sand, 0.07],
];
function pickWall(rnd: () => number): PaintIndex {
  let r = rnd();
  for (const [c, w] of WALLS) { r -= w; if (r <= 0) return c; }
  return P.white;
}
function pickTiles(rnd: () => number): PaintIndex | undefined {
  const r = rnd();
  return r < 0.4 ? undefined : r < 0.68 ? P.tileOrange : r < 0.86 ? P.tileRed : P.tileBrown;
}

/** Waterfront row: narrow arcaded shop-houses with awnings along the cliff foot. */
function waterfrontRow(env: Env, rnd: () => number, fps: Footprint[]): void {
  const row = buildRow(env, 3.4);
  const wall = painted(env, P.stone);
  terraceWall(env, row, { s0: S_MIN, s1: S_MAX }, WALL_OUT, rnd, true);
  let s = S_MIN + 4;
  while (s < S_MAX - 24) {
    const w = 5.4 + rnd() * 3.4;
    const sc = s + w / 2;
    const gap = 0.6 + rnd() * 3.2;
    const k = rowK(row, sc);
    s += w + gap;
    if (k !== k || rnd() < 0.34 + (1 - env.dens) * 0.4) continue;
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
      wall: pickWall(rnd), tiles: pickTiles(rnd),
    };
    spec.upper = spec.roof === 'flat' && rnd() < 0.6;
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
  waterfrontRow(env, env.rng('villas-quay'), fps);
  leftQuay(env, rnd);
  buttresses(env, rows, fps);
  /** stretches of each row that carry a building and so want a wall under them */
  const wanted: Run[][] = rows.map(() => []);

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
    painted(env, P.stonePale).box(F.m(0, (base - floorY) / 2, 0, w, floorY - base, d + 0.4));
    wanted[rows.indexOf(landRow)]!.push({ s0: sc - w / 2 - 5, s1: sc + w / 2 + 5 });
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
      const big = rnd() < 0.22 && yL < 60;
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
  const quota = Math.round(82 * env.dens);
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
    painted(env, rnd() < 0.7 ? P.stone : P.stoneDark).box(F.m(0, (base0 - floorY) / 2, 0, ww + 0.3, floorY - base0, d + 0.3));
    wanted[c.ri]!.push({ s0: sc - ww / 2 - 1.5 - rnd() * 4.5, s1: sc + ww / 2 + 1.5 + rnd() * 4.5 });
    if (c.big && ww > 10.4) {
      // two joined houses of different height and roof: split the frontage
      const wa = ww * (0.45 + rnd() * 0.12);
      const wb = ww - wa;
      const A = new Frame();
      A.base.copy(F.m(-ww / 2 + wa / 2, 0, 0));
      buildHouse(env, A, { ...spec, w: wa, roof: 'hip', door: 0.2 }, rnd);
      const B = new Frame();
      B.base.copy(F.m(ww / 2 - wb / 2, 0, 0));
      buildHouse(env, B, { ...spec, w: wb, floors: Math.max(1, spec.floors - 1), roof: rnd() < 0.5 ? 'flat' : 'barrel', door: -0.2, wall: pickWall(rnd), upper: false }, rnd);
    } else {
      buildHouse(env, F, spec, rnd);
    }
    startBayReport.villas.push({
      x: c.x, z: c.z, s: sc, k: k0 + d / 2, w: ww, d, floorY, baseY: base0, groundMin: c.st.min, groundMax: c.st.max, row: c.ri,
    });
  }

  // walls under the buildings (merged per row) plus a few bare olive terraces
  const wallRnd = env.rng('villas-walls');
  const runs: Run[][] = rows.map((row, ri) => {
    if (row.y > 74) return [];
    const list = wanted[ri]!.slice();
    const extra = ri < 4 ? 1 : ri % 2;
    for (let i = 0; i < extra; i++) {
      const s = S_MIN + 20 + wallRnd() * (S_MAX - S_MIN - 60);
      list.push({ s0: s, s1: s + 9 + wallRnd() * 16 });
    }
    list.sort((a, b) => a.s0 - b.s0);
    const merged: Run[] = [];
    for (const r of list) {
      const last = merged[merged.length - 1];
      // long unbroken walls read as stripes: a merged run stops growing at ~34 m and the next one starts after a gap
      if (last && r.s0 <= last.s1 + 2 && last.s1 - last.s0 < 30) last.s1 = Math.max(last.s1, r.s1);
      else merged.push({ s0: Math.max(r.s0, last ? last.s1 + 2.6 : S_MIN), s1: r.s1 });
    }
    return merged.filter((r) => r.s1 - r.s0 > 3 && r.s0 < S_MAX);
  });
  const trim = plot(env);
  runs.forEach((list, ri) => {
    const row = rows[ri]!;
    for (const r of list) {
      const proud = 1.45 + wallRnd() * 0.75;
      terraceWall(env, row, r, proud, wallRnd, wallRnd() < 0.55);
      if (wallRnd() < 0.34 * env.dens + 0.06) {
        const s = lerp(r.s0, r.s1, 0.2 + wallRnd() * 0.6);
        const k = rowK(row, s);
        if (k === k) {
          const f = env.at(s, -(k - proud - 0.35), 0);
          bougainvillea(trim, f.x, row.y + 0.35, f.z, f.tx, f.tz, 2 + wallRnd() * 4, wallRnd);
        }
      }
      for (const s of [r.s0 - 1.1, r.s1 + 1.1]) {
        if (wallRnd() > 0.3 * env.dens) continue;
        const k = rowK(row, s);
        if (k !== k) continue;
        const f = env.at(s, -(k - 0.4), 0);
        const h = env.ground(f.x, f.z);
        if (h === h) shrub(trim, f.x, h, f.z, 0.8 + wallRnd() * 0.9, wallRnd);
      }
    }
  });

  // stair legs between rows (switchbacks: alternate the climb direction)
  for (let ri = 0; ri + 1 < rows.length; ri++) {
    if (rows[ri]!.y > 56) break;
    const dir = ri % 2 === 0 ? 1 : -1;
    const base = 20 + ((ri * 67) % 120);
    for (let s = base; s < S_MAX - 30; s += 195 + ((ri * 13) % 40)) {
      stairLeg(env, rows[ri]!, rows[ri + 1]!, dir > 0 ? s : s + 13, dir > 0 ? s + 13 : s);
    }
  }

  // vegetation: cypress, olives and shrubs beside villas and in the gaps, umbrella pines on the upper terraces
  const nCy = Math.round(42 * env.dens);
  const nOl = Math.round(18 * env.dens);
  const nPi = Math.round(11 * env.dens);
  const nSh = Math.round(36 * env.dens);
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
    // cypresses grow in twos and threes
    tree(env, p.x, p.z, 'cypress', 0.7 + rnd() * 0.9, rnd);
    i++;
    if (rnd() < 0.5 && i < nCy) { tree(env, p.x + 1.4 + rnd(), p.z + (rnd() - 0.5) * 2.4, 'cypress', 0.45 + rnd() * 0.6, rnd); i++; }
  }
  for (let i = 0, t = 0; i < nOl && t < nOl * 10; t++) {
    const p = pick();
    if (!p || p.y > 70) continue;
    tree(env, p.x, p.z, 'olive', 0.75 + rnd() * 0.65, rnd);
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
    tree(env, p.x, p.z, 'shrub', 0.7 + rnd() * 1.1, rnd);
    i++;
  }
  hillCover(env);
  southSlope(env);
}
