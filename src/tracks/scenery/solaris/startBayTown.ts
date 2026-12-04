/**
 * Start Bay: the quayside town on the starboard spit (u > shore, all on dry land behind the promenade): a frontage of
 * tinted townhouses and taverna terraces, a row of date palms, striped beach cabanas, painted caiques drawn up on the
 * sand, olive gardens behind and a ragged blanket of dune grass out to the far beach. Nothing here is animated.
 */
import { fbm3 } from '../kit/noise';
import { Env, Frame, TAU, archProfile, groundStats, quad, strut } from './startBayCommon';
import { buildChapel, buildHouse, painted, plot, type HouseSpec, type RoofKind } from './startBayHouse';
import type { Shore } from './startBayMarina';
import { bougainvillea, drapeCover, olive, palm, shrub } from './worldFlora';
import { P, type PaintIndex } from './worldPaint';

const WALL_TINTS: readonly PaintIndex[] = [P.white, P.cream, P.ochre, P.white, P.peach, P.sky, P.rose, P.cream, P.sand];
const TILE_TINTS: ReadonlyArray<PaintIndex | undefined> = [undefined, P.tileOrange, P.tileRed, undefined, P.tileBrown];

/** The harbor master's building and its signal tower stand here. */
const taken = (s: number, half: number): boolean => s + half > 68 && s - half < 106;

function frontage(env: Env, rnd: () => number, shore: Shore): void {
  let s = 14;
  let n = 0;
  while (s < 398) {
    const w = 6 + rnd() * 5;
    const sc = s + w / 2;
    s += w + 1.2 + rnd() * rnd() * 9 + (1 - env.dens) * 18;
    if (taken(sc, w / 2 + 2)) continue;
    const d = 5.2 + rnd();
    const u = shore.u(sc) + 9.5 + rnd() * 3.5;
    const f = env.at(sc, u, 0);
    const yaw = Math.atan2(f.rx, f.rz); // facade (-z) toward the water
    const st = groundStats(env, f.x, f.z, yaw, w, d, 4, 3);
    if (st.n < 10) continue;
    const floorY = Math.max(st.max + 0.12, f.y + 1.1);
    const F = new Frame(f.x, floorY, f.z, yaw);
    painted(env, P.stone).box(F.m(0, (st.min - 1 - floorY) / 2, 0, w + 0.5, floorY - st.min + 1, d + 0.5));
    const r = rnd();
    const roof: RoofKind = r < 0.34 ? 'flat' : r < 0.64 ? 'hip' : r < 0.84 ? 'gable' : r < 0.93 ? 'barrel' : 'dome';
    const spec: HouseSpec = {
      w: roof === 'dome' ? Math.min(w, 7) : w, d, floors: roof === 'dome' ? 2 : rnd() < 0.55 ? 2 : rnd() < 0.5 ? 3 : 1, roof,
      lod: 0.72, door: (rnd() - 0.5) * 1.4, balcony: rnd() < 0.55, chimney: rnd() < 0.35, pergola: false, stairs: false,
      awning: rnd() < 0.7, loggia: rnd() < 0.2, paint: rnd() < 0.7 ? 0 : 1, awningColor: rnd() < 0.5 ? 0 : 1,
      wall: WALL_TINTS[n++ % WALL_TINTS.length]!, tiles: TILE_TINTS[Math.floor(rnd() * TILE_TINTS.length)]!,
    };
    spec.upper = roof === 'flat' && rnd() < 0.75;
    buildHouse(env, F, spec, rnd);
    if (rnd() < 0.45 * env.dens) {
      const c = F.p((rnd() < 0.5 ? -1 : 1) * spec.w * 0.42, 3.1, -d / 2 - 0.2);
      bougainvillea(plot(env), c.x, c.y, c.z, f.tx, f.tz, 2.2 + rnd() * 2, rnd);
    }
  }
}

/** A pergola terrace with a vine roof, round tables and parasols, out in front of the houses. */
function taverna(env: Env, rnd: () => number, shore: Shore, s: number): void {
  const f = env.at(s, shore.u(s) + 4.6, 0);
  const yaw = Math.atan2(f.rx, f.rz);
  const st = groundStats(env, f.x, f.z, yaw, 8, 4, 3, 3);
  if (st.n < 6) return;
  const y = Math.max(st.max + 0.1, f.y + 0.9);
  const F = new Frame(f.x, y, f.z, yaw);
  const wood = painted(env, P.bark);
  painted(env, P.stonePale).box(F.m(0, (st.min - 0.6 - y) / 2, 0, 8.6, y - st.min + 0.6, 4.4));
  for (const x of [-4, 0, 4]) for (const z of [-1.9, 1.9]) wood.cyl(F.m(x, 0, z), 0.09, 0.09, 2.7, 5, 'none');
  for (let i = 0; i < 6; i++) wood.box(F.m(-3.6 + i * 1.44, 2.75, 0, 0.12, 0.12, 4.4));
  const at = plot(env);
  for (let i = 0; i < 3; i++) {
    const c = F.p(-2.8 + i * 2.8 + (rnd() - 0.5), 2.95, 0.6);
    shrub(at, c.x, c.y - 0.55, c.z, 0.85 + rnd() * 0.35, rnd, rnd() < 0.3 ? P.bougain : P.leafLime);
  }
  const cloth = painted(env, rnd() < 0.5 ? P.white : P.sky);
  for (const x of [-2.3, 0.2, 2.5]) {
    cloth.cyl(F.m(x, 0.72, -0.8), 0.55, 0.55, 0.07, 7, 'top');
    wood.cyl(F.m(x, 0, -0.8), 0.07, 0.07, 0.72, 4, 'none');
    for (const dx of [-0.85, 0.85]) painted(env, P.blue).box(F.m(x + dx, 0.45, -0.8, 0.42, 0.9, 0.42));
  }
}

/** A painted caique drawn up on the sand: a double-ended hull with a coloured sheer strake, thwarts and a short mast. */
function caique(env: Env, rnd: () => number, x: number, y: number, z: number, yaw: number): void {
  const L = 4.8 + rnd() * 2;
  const B = L * 0.3;
  const roll = (rnd() < 0.5 ? -1 : 1) * (0.1 + rnd() * 0.16);
  const F = new Frame(x, y + 0.05, z, yaw, 0, roll);
  const rows = 7;
  const hull = painted(env, rnd() < 0.5 ? P.white : P.cream);
  const trim = painted(env, rnd() < 0.4 ? P.blue : rnd() < 0.5 ? P.red : P.netting);
  const station = (t: number): { z: number; w: number; sheer: number } => {
    const k = 2 * t - 1;
    return { z: k * L / 2, w: Math.max(0.03, (B / 2) * (1 - k * k * k * k)), sheer: 0.82 + 0.38 * k * k };
  };
  for (const side of [-1, 1]) {
    const low = new Float32Array(rows * 2 * 3);
    const band = new Float32Array(rows * 2 * 3);
    for (let i = 0; i < rows; i++) {
      const p = station(i / (rows - 1));
      const put = (arr: Float32Array, c: number, px: number, py: number): void => { const o = (i * 2 + c) * 3; arr[o] = px; arr[o + 1] = py; arr[o + 2] = p.z; };
      put(low, 0, side * p.w * 0.35, 0.04);
      put(low, 1, side * p.w, p.sheer - 0.26);
      put(band, 0, side * p.w, p.sheer - 0.26);
      put(band, 1, side * p.w * 1.04, p.sheer);
    }
    hull.grid(rows, 2, low, { flip: side < 0 }, F.base);
    trim.grid(rows, 2, band, { flip: side < 0 }, F.base);
    hull.grid(rows, 2, low, { flip: side > 0 }, F.base);
  }
  const wood = painted(env, P.bark);
  wood.box(F.m(0, 0.3, 0, B * 0.66, 0.12, L * 0.62));
  for (const k of [-0.22, 0.2]) wood.box(F.m(0, 0.68, k * L, B * 0.92, 0.09, 0.26));
  if (rnd() < 0.6) {
    wood.cyl(F.m(0, 0.4, -L * 0.1), 0.07, 0.05, 2.6, 5, 'top');
    strut(wood, F, 0, 2.5, -L * 0.1, 0, 1.15, L * 0.3, 0.07);
  }
  // keel blocks
  painted(env, P.stoneDark).box(F.m(0, -0.06, 0, B * 0.9, 0.22, 0.4));
}

/** A striped bathing cabana with a little gabled roof. */
function cabana(env: Env, x: number, y: number, z: number, yaw: number, tint: PaintIndex): void {
  const F = new Frame(x, y - 0.15, z, yaw);
  for (let i = 0; i < 4; i++) painted(env, i % 2 === 0 ? tint : P.white).box(F.m(-0.75 + i * 0.5, 1.15, 0, 0.5, 2.3, 1.8));
  const roof = painted(env, tint);
  roof.prism(F.m(0, 2.3, 0), [-1.2, 0, 1.2, 0, 0, 0.75], 2.1);
  painted(env, P.bark).box(F.m(0, 0.85, -0.92, 0.72, 1.7, 0.06));
}

/** The stone sea wall behind the promenade: coursed blocks, a pale coping, buttresses and boat-house arches. */
function revetment(env: Env, rnd: () => number, shore: Shore): void {
  const stone = painted(env, P.stone);
  const cap = painted(env, P.stonePale);
  const step = env.det > 0.8 ? 6 : 12;
  let prev: [number, number, number, number, number] | null = null; // x, z, top, nx, nz
  let i = 0;
  for (let s = 4; s <= 422; s += step, i++) {
    const f = env.at(s, shore.u(s) + 1.15, 0);
    const x = f.x;
    const z = f.z;
    const nx = -f.rx; // toward the channel
    const nz = -f.rz;
    const sea = f.y;
    const back = env.at(s, shore.u(s) + 4.2, 0);
    const h = env.ground(back.x, back.z);
    if (h !== h) { prev = null; continue; }
    const top = Math.max(sea + 1.05, Math.min(sea + 3.1, h + 0.18));
    if (prev) {
      const [px, pz, pt] = prev;
      quad(stone, null, x, sea - 1.2, z, px, sea - 1.2, pz, px, pt, pz, x, top, z);
      quad(cap, null, x + nx * 0.2, top - 0.18, z + nz * 0.2, px + nx * 0.2, pt - 0.18, pz + nz * 0.2, px + nx * 0.2, pt + 0.14, pz + nz * 0.2, x + nx * 0.2, top + 0.14, z + nz * 0.2);
      quad(cap, null, x + nx * 0.2, top + 0.14, z + nz * 0.2, px + nx * 0.2, pt + 0.14, pz + nz * 0.2, px - nx * 1.1, pt + 0.1, pz - nz * 1.1, x - nx * 1.1, top + 0.1, z - nz * 1.1);
      const F = new Frame((x + px) / 2, sea, (z + pz) / 2, Math.atan2(-nx, -nz));
      const hh = Math.min(top, pt) - sea;
      if (hh > 1.7 && rnd() < 0.45) {
        cap.prism(F.m(0, -0.1, -0.06), archProfile(2.1, hh - 1.35, 4), 0.1);
        painted(env, rnd() < 0.5 ? P.blue : P.shadow).prism(F.m(0, -0.1, -0.13), archProfile(1.7, hh - 1.35, 4), 0.1);
      }
      if (i % 2 === 0) stone.box(new Frame(px, sea, pz, Math.atan2(-nx, -nz)).m(0, (pt - sea) / 2 - 0.5, -0.2, 0.8, pt - sea + 0.9, 0.55));
    }
    prev = [x, z, top, nx, nz];
  }
}

/** A Cycladic windmill: a whitewashed drum, a thatch cone and a wheel of furled and set sails. */
function windmill(env: Env, rnd: () => number, x: number, y: number, z: number, yaw: number): void {
  const F = new Frame(x, y - 0.4, z, yaw);
  painted(env, P.stone).cyl(F.m(0, -0.8, 0), 2.9, 2.8, 1.6, 12, 'top');
  painted(env, P.white).cyl(F.m(0, 0, 0), 2.45, 2.1, 7.2, 12, 'none');
  painted(env, P.sand).cyl(F.m(0, 7.2, 0), 2.35, 0.1, 2.5, 12, 'none');
  painted(env, P.blue).box(F.m(0, 1.8, -2.4, 0.95, 1.9, 0.16));
  env.g('glass').box(F.m(0.2, 4.7, -2.24, 0.55, 0.7, 0.14));
  const wood = painted(env, P.bark);
  const cloth = painted(env, P.white);
  const cy = 6.5;
  const cz = -3.1;
  wood.box(F.m(0, cy, -2.55, 0.35, 0.35, 1.3));
  const spin = rnd();
  const R = 4.1;
  for (let k = 0; k < 8; k++) {
    const a = ((k + spin) / 8) * TAU;
    const b = ((k + spin + 0.62) / 8) * TAU;
    strut(wood, F, 0, cy, cz, Math.cos(a) * R, cy + Math.sin(a) * R, cz, 0.11);
    const ax = Math.cos(a) * R;
    const ay = cy + Math.sin(a) * R;
    const mx = Math.cos(a) * R * 0.3;
    const my = cy + Math.sin(a) * R * 0.3;
    const bx = Math.cos(b) * R * 0.82;
    const by = cy + Math.sin(b) * R * 0.82;
    quad(cloth, F, mx, my, cz - 0.04, ax, ay, cz - 0.04, bx, by, cz - 0.04, mx, my, cz - 0.04);
    quad(cloth, F, ax, ay, cz + 0.04, mx, my, cz + 0.04, mx, my, cz + 0.04, bx, by, cz + 0.04);
  }
}

/** A short line of tilted beach parasols, each with a towel in its shade. */
function parasols(env: Env, rnd: () => number, x: number, y: number, z: number): void {
  const tint = [P.red, P.blue, P.netting, P.ochre][Math.floor(rnd() * 4)]!;
  const n = 2 + Math.floor(rnd() * 3);
  const yaw = rnd() * TAU;
  for (let i = 0; i < n; i++) {
    const px = x + Math.cos(yaw) * i * 3.1 + (rnd() - 0.5);
    const pz = z - Math.sin(yaw) * i * 3.1 + (rnd() - 0.5);
    const g = env.ground(px, pz);
    if (g !== g || g < 0.25 || Math.abs(g - y) > 1) continue;
    const F = new Frame(px, g, pz, yaw, 0, (rnd() - 0.5) * 0.2);
    painted(env, P.bark).cyl(F.m(0, -0.2, 0), 0.06, 0.06, 2.2, 4, 'none');
    painted(env, i % 2 === 1 ? P.white : tint).cyl(F.m(0, 1.75, 0), 1.45, 0.06, 0.6, 8, 'bottom');
    painted(env, tint).box(F.m(0.9, 0.07, 0.3, 0.85, 0.09, 1.8));
  }
}

export function buildQuayTown(env: Env, shore: Shore): void {
  const rnd = env.rng('quay-town');
  const at = plot(env);
  frontage(env, rnd, shore);
  revetment(env, env.rng('revetment'), shore);
  // windmills and a chapel out on the spit give the skyline something to read
  for (const [s, off] of [[112, 36], [135, 43], [338, 40]] as const) {
    const f = env.at(s, shore.u(s) + off, 0);
    const h = env.ground(f.x, f.z);
    if (h === h && h > 0.4) windmill(env, rnd, f.x, h, f.z, Math.atan2(f.rx, f.rz) + (rnd() - 0.5) * 0.5);
  }
  {
    const f = env.at(236, shore.u(236) + 34, 0);
    const yaw = Math.atan2(f.rx, f.rz);
    const st = groundStats(env, f.x, f.z, yaw, 9, 13, 3, 4);
    if (st.n >= 8) {
      const floorY = st.max + 0.1;
      const F = new Frame(f.x, floorY, f.z, yaw);
      painted(env, P.stonePale).box(F.m(0, (st.min - 1 - floorY) / 2, 0, 9.4, floorY - st.min + 1, 13.4));
      buildChapel(env, F);
    }
  }
  for (const s of env.dens > 0.6 ? [46, 150, 232, 306] : [150, 306]) taverna(env, rnd, shore, s);

  // date palms along the back of the promenade, a few doubled
  const step = 15 / Math.max(0.45, env.dens);
  for (let s = 8; s < 420; s += step) {
    const sc = s + (rnd() - 0.5) * 6;
    if (taken(sc, 3)) continue;
    const f = env.at(sc, shore.u(sc) + 2.6 + rnd() * 1.4, 0);
    const h = env.ground(f.x, f.z);
    if (h !== h || h < 0.15) continue;
    palm(at, f.x, h, f.z, 5.2 + rnd() * 3.4, rnd);
    if (rnd() < 0.3) palm(at, f.x + 1.6, h, f.z + 1.2, 3.6 + rnd() * 2, rnd);
  }

  // gardens behind the houses: olives, shrubs, the odd palm
  for (let i = 0; i < Math.round(34 * env.dens); i++) {
    const s = 6 + rnd() * 430;
    const f = env.at(s, shore.u(s) + 18 + rnd() * (28 + rnd() * 34), 0);
    const h = env.ground(f.x, f.z);
    if (h !== h || h < 0.5) continue;
    const r = rnd();
    if (r < 0.52) olive(at, f.x, h, f.z, 0.8 + rnd() * 0.7, rnd);
    else if (r < 0.9) shrub(at, f.x, h - 0.1, f.z, 0.7 + rnd() * 1.1, rnd);
    else palm(at, f.x, h, f.z, 5 + rnd() * 3, rnd);
  }

  // cabanas in short rows and caiques drawn up on the sand
  const tints: readonly PaintIndex[] = [P.blue, P.red, P.netting];
  for (const [s0, off] of [[34, 22], [214, 24], [346, 21]] as const) {
    for (let i = 0; i < Math.round(5 * env.dens); i++) {
      const s = s0 + i * 3.4;
      const f = env.at(s, shore.u(s) + off, 0);
      const h = env.ground(f.x, f.z);
      if (h === h && h > 0.2) cabana(env, f.x, h, f.z, Math.atan2(f.rx, f.rz), tints[i % tints.length]!);
    }
  }
  for (let i = 0; i < Math.round(9 * env.dens); i++) {
    const s = 20 + i * 42 + rnd() * 16;
    const f = env.at(s, shore.u(s) + 24 + rnd() * 16, 0);
    const h = env.ground(f.x, f.z);
    if (h === h && h > 0.15) caique(env, rnd, f.x, h, f.z, f.yaw + (rnd() - 0.5) * 1.6 + (rnd() < 0.5 ? 0 : Math.PI / 2));
  }

  // dune grass and maquis over the sand, clear of the promenade and fraying out toward the far beach
  const ds = env.det > 0.8 ? 6.2 : 9;
  const nS = Math.ceil(470 / ds) + 1;
  const nU = Math.ceil(96 / ds) + 1;
  drapeCover(at, nS, nU, (i, j, out) => {
    const s = -24 + i * ds;
    const off = 7 + j * ds;
    const f = env.at(s, shore.u(s) + off, 0);
    const h = env.ground(f.x, f.z);
    if (h !== h || h < 0.3) return false;
    out.x = f.x; out.z = f.z; out.y = h + 0.14;
    let cover = fbm3(f.x * 0.038, 9.4, f.z * 0.038, 3) * 1.25 - 0.02;
    if (off < 15) cover -= (15 - off) * 0.05;
    if (off > 74) cover -= (off - 74) * 0.025;
    if (h < 0.9) cover -= (0.9 - h) * 0.8;
    if (s < 40) cover -= (40 - s) * 0.011; // thin out at both ends, no ruled edge
    if (s > 320) cover -= (s - 320 + (fbm3(f.x * 0.11, 2.2, f.z * 0.11, 2) - 0.5) * 70) * 0.006;
    out.cover = Math.max(0, Math.min(1, cover));
    return true;
  }, 4);

  // garden walls: short dry-stone runs that give the plots an edge
  const wall = painted(env, P.stone);
  for (let i = 0; i < Math.round(16 * env.dens); i++) {
    const s = 10 + rnd() * 390;
    const u = shore.u(s) + 17 + rnd() * 20;
    const len = 5 + rnd() * 8;
    const along = rnd() < 0.65;
    const a = env.at(s, u, 0);
    const ax = a.x;
    const az = a.z;
    const b = env.at(s + (along ? len : 0), u + (along ? (rnd() - 0.5) * 2 : len), 0);
    const ha = env.ground(ax, az);
    const hb = env.ground(b.x, b.z);
    if (ha !== ha || hb !== hb || ha < 0.4 || hb < 0.4) continue;
    quad(wall, null, ax, ha - 0.3, az, b.x, hb - 0.3, b.z, b.x, hb + 0.75, b.z, ax, ha + 0.75, az);
    quad(wall, null, b.x, hb - 0.3, b.z, ax, ha - 0.3, az, ax, ha + 0.75, az, b.x, hb + 0.75, b.z);
    strut(painted(env, P.stonePale), null, ax, ha + 0.82, az, b.x, hb + 0.82, b.z, 0.4, 0.18);
  }
  // pebbles of colour: towels on the sand
  for (let i = 0; i < Math.round(26 * env.dens); i++) {
    const s = 10 + rnd() * 395;
    const f = env.at(s, shore.u(s) + 19 + rnd() * 26, 0);
    const h = env.ground(f.x, f.z);
    if (h !== h || h < 0.25) continue;
    painted(env, rnd() < 0.34 ? P.red : rnd() < 0.5 ? P.blue : P.white).box(new Frame(f.x, h + 0.06, f.z, rnd() * TAU).m(0, 0, 0, 0.9, 0.1, 1.8));
  }
  // the open beach out to the far water: parasol lines, boats hauled up and tamarisk shade, so it is not one bare sheet
  const beach = env.rng('far-beach');
  const spots = Math.round(44 * env.dens);
  for (let i = 0; i < spots; i++) {
    const s = -150 + (i + beach() * 0.9) * (564 / spots);
    const f = env.at(s, shore.u(s) + 30 + beach() * 62, 0);
    const h = env.ground(f.x, f.z);
    if (h !== h || h < 0.3 || h > 4) continue;
    const r = beach();
    if (r < 0.52) parasols(env, beach, f.x, h, f.z);
    else if (r < 0.68) caique(env, beach, f.x, h, f.z, beach() * TAU);
    else {
      olive(at, f.x, h - 0.1, f.z, 1.1 + beach() * 0.9, beach);
      shrub(at, f.x + 2.6, h - 0.15, f.z + 1, 0.8 + beach() * 0.8, beach);
    }
  }
}
