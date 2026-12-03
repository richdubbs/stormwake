/**
 * THE VAULT'S HEADLAND: what carries the ice bridge, so the ledge reads as one thick shelf of ice and rock grown out of the shore and
 * never as a deck on a stalk or a heap of shards.
 *
 *  face      one smooth fluted skin: bedded rock in the water at the main's edge, lit blue ice leaning out above nine metres in a long
 *            hollow soffit to a rounded nose under the ledge's inner lip;
 *  piers     three great columns rooted in the shore that flare out into the soffit, the wall standing back between them;
 *  brim      one continuous rounded cornice of snow along both edges of the ledge, and a thick roll across its front;
 *  icicles   a few clumps of great spikes under the nose and the front;
 *  bed       a dark floor under the ledge's water (nothing below shows through it), closed underneath;
 *  mouth     crags that bed the hall's mouth into the headland.
 *
 * Nothing here stands lower than nine metres over the main's water inside its lane.
 */
import * as THREE from 'three/webgpu';
import { clamp, smoothstep } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import type { GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3, ridged3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { CRAG_REACH, cluster, crag, drape, pendant } from '../forms';
import { shared } from '../kit';
import { boulder, icicleAt } from '../shapes';
import { ICE, type Clearance, type Room, type Sink } from './kit';

type V = [number, number, number];

/** One cut across the headland at route distance `s`: the ledge there, and where it lies across the main. */
interface Cut {
  s: number;
  cx: number; cy: number; cz: number; rx: number; rz: number; tx: number; tz: number; hw: number; bank: number;
  /** Nearest main station, and the unit vector across it toward the ledge's side. */
  mx: number; mz: number; ox: number; oz: number;
  mhw: number;
  /** The main's water at its edge on that side. */
  yw: number;
}

function cutAt(ctx: BuildContext, room: Room, s: number): Cut {
  const q = createTrackSample();
  const hit = createTrackSample();
  const m = createTrackSample();
  ctx.spline.sampleAt(room.branch, s, 0, q);
  ctx.spline.project(q.cx, q.cy, q.cz, null, hit);
  ctx.spline.sampleAt(0, hit.mainS, 0, m);
  const side = (q.cx - m.cx) * m.rx + (q.cz - m.cz) * m.rz < 0 ? -1 : 1;
  return {
    s, cx: q.cx, cy: q.cy, cz: q.cz, rx: q.rx, rz: q.rz, tx: q.tx, tz: q.tz, hw: q.halfWidth, bank: q.bankTan,
    mx: m.cx, mz: m.cz, ox: m.rx * side, oz: m.rz * side, mhw: m.halfWidth, yw: m.cy + side * m.halfWidth * m.bankTan,
  };
}

/** Distance from the main's centre, toward the ledge's side, of the ledge's point at lateral `u`. */
function across(c: Cut, u: number): number {
  return (c.cx + c.rx * u - c.mx) * c.ox + (c.cz + c.rz * u - c.mz) * c.oz;
}

/** The ledge's own lateral sign toward the main's centre. */
function inward(c: Cut): 1 | -1 {
  return across(c, c.hw) < across(c, -c.hw) ? 1 : -1;
}

const waterAt = (c: Cut, u: number): number => c.cy + u * c.bank;

/** The point `d` metres out across the main from the cut's main station at height y, shifted `along` the route. */
function point(c: Cut, d: number, y: number, along = 0): V {
  // keep the cut on the ledge's own station: move from the ledge centre across the main
  const dc = across(c, 0);
  return [c.cx + c.ox * (d - dc) + c.tx * along, y, c.cz + c.oz * (d - dc) + c.tz * along];
}

/** How far past the ledge's channel edge its brim stands: the water surface reaches 3.5 m past the edge. */
const LIP = 3.6;

/** Columns each reach of the face's control line is cut into, from the bank foot to the ledge's inner lip. */
const FACE_STEPS = [2, 3, 3, 3, 4, 3, 3, 2] as const;
/** The same for the face on the bank side, from the ledge's outer lip down into the ground. */
const BACK_STEPS = [3, 3, 3, 2] as const;
/** The face turns from bedded rock to ice about this column. */
const ROCK_COLS = 8;
/** The piers that carry the shelf: route distance along the ledge, radius at the middle of the shaft. */
const PIERS: ReadonlyArray<readonly [s: number, r: number]> = [[17, 4.3], [51, 5.1], [90, 4.6]];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * The face that looks at the main as a control line of [distance across, height]: a foot in the water at the main's edge, a bedded
 * wall that leans out above nine metres, and one long hollow soffit climbing out to a rounded nose under the ledge's inner lip.
 * Between the piers the wall stands back (`recess`), so the shelf is carried on arches and not laid on a flat bank.
 */
function faceKeys(c: Cut, belly: number, end: number, recess: number): Array<[number, number]> {
  const side = inward(c);
  const dLip = across(c, side * (c.hw + LIP - 0.4));
  const dOut = across(c, -side * c.hw);
  const lip = waterAt(c, side * c.hw);
  const under = c.cy + belly;
  const jut = (fbm3(c.s * 0.07, 2.2, 7.7, 2) - 0.5) * 2;
  const spring = Math.max(c.mhw - 2.6 - jut * 1.5 + recess * 0.45, dLip + 1.6);
  const key: Array<[number, number]> = [
    [Math.max(c.mhw + 9, dOut + 4), c.yw - 3.5],
    [Math.max(c.mhw + 3 + recess * 0.4, spring + 3.4), c.yw + 0.2],
    [Math.max(c.mhw + 1.5 + recess, spring + 2.6), c.yw + 3.4 + jut * 0.7],
    [Math.max(c.mhw + 0.1 + recess, spring + 1.5), c.yw + 6.9 - jut * 0.9],
    [spring, c.yw + 9.9],
    [lerp(spring, dLip, 0.4), Math.max(lerp(c.yw + 9.9, under, 0.72), c.yw + 10.1)],
    [lerp(spring, dLip, 0.8), Math.max(under - 0.2, c.yw + 10.4)],
    [dLip - 0.75 - jut * 0.4, Math.max(lip - 4.3, c.yw + 10.8)],
    [dLip, lip - 2.8],
  ];
  // past the hall's mouth the face folds back into the bank
  if (end > 0) {
    for (let i = 3; i < key.length; i++) {
      key[i]![0] += (c.mhw + 2 + (i - 3) * 0.7 - key[i]![0]) * end;
      if (i > 3) key[i]![1] += (c.yw + 5 + (i - 3) * 1.6 - key[i]![1]) * end;
    }
  }
  return key;
}

/** The face on the bank side as a control line, from the ledge's outer lip down into the ground. */
function backKeys(c: Cut): Array<[number, number]> {
  const side = inward(c);
  const dOut = across(c, -side * (c.hw + LIP - 0.4));
  const lip = waterAt(c, -side * c.hw);
  return [
    [dOut, lip - 2.8], [dOut + 2, lip - 3.6], [dOut + 3.9, lip - 8], [dOut + 4.8, c.yw + 2.6], [dOut + 6.2, c.yw - 3.5],
  ];
}

/** A smooth curve through the control points, `steps[k]` columns to the k-th reach. */
function curve(key: ReadonlyArray<readonly [number, number]>, steps: ReadonlyArray<number>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  steps.forEach((n, k) => {
    const p0 = key[Math.max(0, k - 1)]!; const p1 = key[k]!; const p2 = key[k + 1]!; const p3 = key[Math.min(key.length - 1, k + 2)]!;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const at = (j: 0 | 1): number => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
        + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t * t * t);
      out.push([at(0), at(1)]);
    }
  });
  const last = key[key.length - 1]!;
  out.push([last[0], last[1]]);
  return out;
}

/** Nothing under nine metres over the main's water stands in its lane. */
function clearOfLane(c: Cut, d: number, y: number): [number, number] {
  let dd = d;
  let yy = y;
  if (yy < c.yw + 9.2) dd = Math.max(dd, c.mhw - 0.7);
  if (dd < c.mhw - 1.4) yy = Math.max(yy, c.yw + 9.6);
  return [dd, yy];
}

/**
 * One row of a face: the curve swollen and hollowed along its own normal by two scales of noise and by upright flutes that run down
 * the soffit, `rough` metres at most; its two ends stay where they are so that it meets its neighbours.
 */
function faceRow(c: Cut, line: ReadonlyArray<readonly [number, number]>, rough: number, way: 1 | -1): V[] {
  const n = line.length;
  return line.map(([d, y], i) => {
    const a = line[Math.max(0, i - 1)]!; const b = line[Math.min(n - 1, i + 1)]!;
    const td = b[0] - a[0]; const ty = b[1] - a[1];
    const l = Math.hypot(td, ty) || 1;
    const nd = (-ty / l) * way; const ny = (td / l) * way;
    const at = point(c, d, y);
    const held = smoothstep(0, 3, i) * smoothstep(0, 3.5, n - 1 - i);
    const swell = (fbm3(at[0] * 0.095 + 3.1, y * 0.13, at[2] * 0.095, 3) - 0.5) * 3.2;
    const fine = (fbm3(at[0] * 0.31, y * 0.34 + 7.3, at[2] * 0.31, 2) - 0.5) * 1.2;
    // deep sharp-edged flutes running out under the overhang from the wall to the nose, of no one width
    const flute = (Math.pow(ridged3(c.s * 0.2 + fbm3(c.s * 0.05, 1.7, 0.4, 2) * 2.2, i * 0.06, 4.1, 2), 2) - 0.34) * (i > ROCK_COLS ? 3.4 : 0.8);
    const off = (swell + fine + flute) * rough * held;
    let [dd, yy] = clearOfLane(c, d + nd * off, y + ny * off);
    // under the ledge's water the soffit stays below the dark bed, or the bed shows through it as black holes
    if (way === 1 && i > ROCK_COLS) {
      const u = (dd - across(c, 0)) / ((across(c, 1) - across(c, 0)) || 1);
      if (Math.abs(u) < c.hw * 1.12) yy = Math.min(yy, waterAt(c, u) - 3.35);
    }
    return point(c, dd, yy, fine * held * 0.8);
  });
}

/**
 * A smooth skin through `rows` (all of one length), its quads shared out between the builders as `pick` says, its front toward
 * what `want` answers.
 */
function skin(rows: readonly V[][], builders: readonly GeoBuilder[], pick: (r: number, c: number) => number, want: (r: number, c: number) => V): void {
  if (rows.length < 2) return;
  let vote = 0;
  for (let r = 0; r + 1 < rows.length; r++) {
    for (let c = 0; c + 1 < rows[r]!.length; c++) {
      const a = rows[r]![c]!; const col = rows[r]![c + 1]!; const row = rows[r + 1]![c]!;
      const ux = col[0] - a[0]; const uy = col[1] - a[1]; const uz = col[2] - a[2];
      const vx = row[0] - a[0]; const vy = row[1] - a[1]; const vz = row[2] - a[2];
      const w = want(r, c);
      vote += Math.sign((uy * vz - uz * vy) * w[0] + (uz * vx - ux * vz) * w[1] + (ux * vy - uy * vx) * w[2]);
    }
  }
  const points = rows.flat(2);
  builders.forEach((g, k) => g.grid(rows.length, rows[0]!.length, points, { flip: vote < 0, skipQuad: (i, j) => pick(i, j) !== k }));
}

/** How far the wall between the piers stands back at route distance `s`, m. */
function recessAt(s: number): number {
  let near = Infinity;
  for (const [p] of PIERS) near = Math.min(near, Math.abs(s - p));
  return smoothstep(3, 15, near) * 2.8;
}

/** The cliff shelf under the ledge, its end at the tip, the dark bed under the ledge's water, its piers and its snowy brim. */
export function buildHeadland(
  ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, s1: number, belly: (s: number) => number,
): number {
  const rnd = ctx.rng('frost:vault:headland');
  const stations: number[] = [];
  for (let s = 3.5; s < s1 + 15; s += 1.25 + rnd() * 0.45) stations.push(s);
  const cuts = stations.map((s) => cutAt(ctx, room, s));
  const mid = cuts[cuts.length >> 1]!;
  const mats = shared(ctx);
  const rock = ctx.kit.customTerrain(mats.outcrop, mid.cx, mid.cz);
  const ice = ctx.kit.customTerrain(mats.soffit, mid.cx, mid.cz);
  const snow = ctx.kit.terrain('plaster', mid.cx, mid.cz);
  rock.waterY = ice.waterY = mid.yw;
  snow.waterY = -1000;
  const before = rock.triangleCount + ice.triangleCount + snow.triangleCount;

  // the face toward the main: bedded rock at its foot, then ice all the way out to the nose
  const faces = cuts.map((c) => faceRow(c, curve(faceKeys(c, belly(c.s), smoothstep(s1, s1 + 14, c.s), recessAt(c.s)), FACE_STEPS), 1, 1));
  const turn = cuts.map((c) => ROCK_COLS + Math.round((fbm3(c.s * 0.09, 3.1, 5.5, 2) - 0.5) * 9));
  skin(faces, [rock, ice], (r, k) => (k < turn[r]! ? 0 : 1), (r, k) => {
    const q = cuts[r]!;
    return k < ROCK_COLS + 2 ? [-q.ox, 0.1, -q.oz] : [-q.ox * 0.3, -1, -q.oz * 0.3];
  });
  // the bank side: snow over the shoulder, rock down into the ground
  const backs = cuts.map((c) => faceRow(c, curve(backKeys(c), BACK_STEPS), 0.7, -1));
  skin(backs, [snow, rock], (r, k) => (k < 3 + (fbm3(cuts[r]!.s * 0.13, 8.8, 1.2, 2) > 0.5 ? 2 : 0) ? 0 : 1), (r) => [cuts[r]!.ox, 0.35, cuts[r]!.oz]);

  tip(cuts[0]!, faces[0]!, backs[0]!, rock, ice, snow);
  bed(ctx, room, s1 + 4);
  brim(ctx, room, s1 + 6, ice, snow);
  piers(ctx, clear, room, s1, rock, ice);
  icicles(ctx, room, sink, s1);
  return rock.triangleCount + ice.triangleCount + snow.triangleCount - before;
}

/**
 * The front of the shelf, where a boat comes up to it: its whole section closed by a bulging end, and across the ledge's front edge
 * a thick rounded roll of ice with snow along its top.
 */
function tip(c: Cut, face: readonly V[], back: readonly V[], rock: GeoBuilder, ice: GeoBuilder, snow: GeoBuilder): void {
  // the section in [distance across, height]: closed upright strip by strip between what bounds it below and above (a fan about
  // one point left holes where the soffit climbed past that point)
  const flat = (p: V): [number, number] => [(p[0] - c.mx) * c.ox + (p[2] - c.mz) * c.oz, p[1]];
  const under = face.map(flat);
  const behind = back.map(flat);
  const crossings = (line: ReadonlyArray<readonly [number, number]>, d: number): number[] => {
    const ys: number[] = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const [d0, y0] = line[i]!; const [d1, y1] = line[i + 1]!;
      if ((d - d0) * (d - d1) <= 0 && Math.abs(d1 - d0) > 1e-4) ys.push(y0 + ((y1 - y0) * (d - d0)) / (d1 - d0));
    }
    return ys;
  };
  const from = under[under.length - 1]![0] - 0.5;
  const to = behind[behind.length - 1]![0];
  const COLS = 26;
  const ROWS = 7;
  const rows: V[][] = Array.from({ length: ROWS }, () => []);
  for (let k = 0; k <= COLS; k++) {
    const d = lerp(from, to, k / COLS);
    const low = crossings(under, Math.max(d, under[under.length - 1]![0]));
    // the ledge's own lateral at that distance across (distance across runs linearly with it)
    const u = (d - across(c, 0)) / ((across(c, 1) - across(c, 0)) || 1);
    const bottom = low.length > 0 ? Math.min(...low) : c.yw - 3.5;
    // (past the ledge's outer lip the top comes down the bank side)
    const down = d > behind[0]![0] ? crossings(behind, d) : [];
    const top = down.length > 0 ? Math.max(...down) : d > behind[0]![0] ? c.yw - 3 : waterAt(c, clamp(u, -c.hw - LIP, c.hw + LIP)) - 2.6;
    for (let r = 0; r < ROWS; r++) {
      const t = r / (ROWS - 1);
      const y = lerp(Math.min(bottom, top - 0.2), top, t);
      const at = point(c, d, y);
      const swell = smoothstep(0, 0.12, k / COLS) * smoothstep(0, 0.12, 1 - k / COLS) * Math.sin(Math.PI * t);
      const bulge = swell * (2.1 * smoothstep(-2, 6, y - c.yw) + (fbm3(at[0] * 0.2, y * 0.23, at[2] * 0.2, 2) - 0.5) * 3.4);
      const [dd, yy] = clearOfLane(c, d, y);
      rows[r]!.push(point(c, dd, yy, -bulge));
    }
  }
  skin(rows, [rock, ice], (r, k) => (rows[r]![k]![1] < c.yw + 7.5 + (k % 3) ? 0 : 1), () => [-c.tx, 0, -c.tz]);
  // the roll across the front edge
  const N = 34;
  const profile: ReadonlyArray<readonly [along: number, drop: number, hang: number]> = [
    [0.25, 0.02, 0], [-0.55, 0.14, 0], [-1.05, 0.7, 0.2], [-1.15, 1.6, 0.5], [-0.7, 2.6, 0.85], [0.2, 3.3, 1], [1.4, 3.1, 0.4],
  ];
  const edge: V[][] = [];
  for (let i = 0; i <= N; i++) {
    const u = (-1 + (2 * i) / N) * (c.hw + LIP + 0.3);
    // lobes where meltwater built it up: some hang far down and stand forward, others are bitten back, so its edges never run level
    const sag = Math.max(0, fbm3(u * 0.31, 4.4, 9.1, 3) - 0.4) * 7.5;
    const fore = (fbm3(u * 0.24, 1.3, 2.2, 3) - 0.5) * 3.4;
    const wave = (fbm3(u * 0.47, 7.9, 0.6, 2) - 0.5) * 1.1;
    const end = smoothstep(0, 2.5, Math.min(i, N - i));
    edge.push(profile.map(([along, drop, hang], k): V => {
      const a = along + (along < 0 ? fore * end : 0);
      const y = waterAt(c, u) - drop - sag * hang + (k > 0 && k < 5 ? wave * (k % 2 === 0 ? 1 : -0.4) * end : 0);
      return [c.cx + c.rx * u + c.tx * a, Math.max(y, c.yw + 9.8), c.cz + c.rz * u + c.tz * a];
    }));
  }
  skin(edge, [snow, ice], (_r, k) => (k < 2 ? 0 : 1), () => [-c.tx, 0.2, -c.tz]);
}

/** The dark floor under the ledge's water, faced both ways: nothing below shows through the water, no hole shows from beneath. */
function bed(ctx: BuildContext, room: Room, s1: number): void {
  const shares = [-1.06, -0.55, 0, 0.55, 1.06];
  const stations: number[] = [];
  // (it begins behind the front roll: sticking out under it, its dark edge showed as a black slot across the shelf's front)
  for (let s = 4.2; s < s1; s += 4.5) stations.push(s);
  stations.push(s1);
  const cuts = stations.map((s) => cutAt(ctx, room, s));
  const mid = cuts[cuts.length >> 1]!;
  const g = ctx.kit.terrain('rock', mid.cx, mid.cz);
  g.waterY = mid.cy;
  const rows = (drop: number): V[][] => cuts.map((c) => shares.map((f): V => {
    const u = f * c.hw * (0.82 + 0.18 * smoothstep(1, 14, c.s));
    const h = drop + (fbm3(c.s * 0.21, f * 4.1, 3.7, 2) - 0.5) * 0.7;
    return [c.cx + c.rx * u, waterAt(c, u) - h, c.cz + c.rz * u];
  }));
  skin(rows(2), [g], () => 0, () => [0, 1, 0]);
  skin(rows(2.7), [g], () => 0, () => [0, -1, 0]);
}

/** A rounded lopsided drift: a dome `long` along (ax, az), `wide` across it and `high`, swollen unevenly, its foot sunk at `y`. */
function mound(g: GeoBuilder, x: number, y: number, z: number, ax: number, az: number, long: number, high: number, wide: number, seed: number): void {
  const ROWS = 6;
  const SIDES = 12;
  const rows: V[][] = [];
  for (let r = 0; r < ROWS; r++) {
    const t = r / (ROWS - 1);
    const rad = Math.cos(t * Math.PI * 0.5) * (r === ROWS - 1 ? 0 : 1);
    const row: V[] = [];
    for (let k = 0; k <= SIDES; k++) {
      const a = ((k % SIDES) / SIDES) * Math.PI * 2;
      const n = 0.72 + fbm3(Math.cos(a) * 1.3 + seed, t * 2.1, Math.sin(a) * 1.3, 2) * 0.62;
      const l = Math.cos(a) * long * rad * n;
      const w = Math.sin(a) * wide * rad * n;
      row.push([x + ax * l - az * w, y + Math.sin(t * Math.PI * 0.5) * high * (0.8 + n * 0.3), z + az * l + ax * w]);
    }
    rows.push(row);
  }
  skin(rows, [g], () => 0, (r, k) => {
    const p = rows[r]![k]!;
    return [p[0] - x, p[1] - y + 0.3, p[2] - z];
  });
}

/**
 * The brim of the ledge on both sides: one continuous rounded cornice of snow over ice, swelling and sinking, low toward the main so
 * that the bay stays in view and higher on the bank side.
 */
function brim(ctx: BuildContext, room: Room, s1: number, ice: GeoBuilder, snow: GeoBuilder): void {
  const stations: number[] = [];
  for (let s = 0.2; s < s1; s += 1.7) stations.push(s);
  const cuts = stations.map((s) => cutAt(ctx, room, s));
  // rounded drifts of snow heaped on the brim, no two alike: the front corners carry the biggest
  for (const [k, [s, bankSide, r]] of ([
    [3.6, false, 1.7], [4.2, true, 2.6], [21, true, 2.2], [38, false, 1.1], [57, true, 3.1], [74, false, 1.3], [93, true, 2.4],
  ] as ReadonlyArray<readonly [number, boolean, number]>).entries()) {
    if (s > s1 - 3) continue;
    const c = cutAt(ctx, room, s);
    const side = inward(c) * (bankSide ? -1 : 1);
    const u = side * (c.hw + 3.1 + r * 0.45);
    mound(snow, c.cx + c.rx * u, waterAt(c, side * c.hw) - 0.55, c.cz + c.rz * u, c.tx, c.tz, r * 1.7, r * (bankSide ? 1.05 : 0.7), r, 31 + k * 7);
  }
  for (const bankSide of [false, true]) {
    const rows = cuts.map((c): V[] => {
      const side = inward(c) * (bankSide ? -1 : 1);
      const n = fbm3(c.s * 0.083, bankSide ? 8.3 : 1.7, 4.4, 2);
      const small = fbm3(c.s * 0.29, bankSide ? 2.9 : 6.1, 0.4, 2) - 0.5;
      // it starts low at the tip, where the boat comes in
      const h = Math.max(0.12, (bankSide ? 0.7 + (n - 0.42) * 5.4 : 0.34 + (n - 0.46) * 2.6) + small * 0.7) * smoothstep(-2, 10, c.s);
      const sag = Math.max(0, fbm3(c.s * 0.33, 12.4, bankSide ? 3 : 7, 2) - 0.45) * 2.6;
      const out = (fbm3(c.s * 0.13, 5.2, bankSide ? 1 : 4, 2) - 0.5) * 0.8;
      const at = (o: number, y: number): V => {
        const u = side * (c.hw + o);
        return [c.cx + c.rx * u, waterAt(c, side * c.hw) + y, c.cz + c.rz * u];
      };
      return [
        at(1.7, -0.75), at(2.15, h * 0.45 - 0.05), at(2.75 + out * 0.4, h * 0.9), at(3.45 + out * 0.7, h), at(4.15 + out, h * 0.74 - 0.12),
        at(4.65 + out, h * 0.2 - 0.62), at(4.55 + out, -1.35 - sag * 0.55), at(4.05 + out * 0.6, -2.15 - sag), at(LIP - 0.4, -2.9),
      ];
    });
    skin(rows, [snow, ice], (_r, k) => (k < 5 ? 0 : 1), (r, k) => {
      const c = cuts[r]!;
      const side = inward(c) * (bankSide ? -1 : 1);
      const out = k >= 4 ? 1 : k >= 2 ? 0.2 : -0.7;
      return [c.rx * side * out, k >= 6 ? -0.8 : 1, c.rz * side * out];
    });
  }
}

/**
 * The piers that carry the shelf: three great columns rooted in the shore at the main's edge, bedded rock below and ice above, waisted
 * in the middle and flaring out into the soffit, with fallen blocks bedded about their feet on the bank side.
 */
function piers(ctx: BuildContext, clear: Clearance, room: Room, s1: number, rock: GeoBuilder, ice: GeoBuilder): void {
  const rnd = ctx.rng('frost:vault:piers');
  const mats = shared(ctx);
  for (const [i, [s, R]] of PIERS.entries()) {
    if (s > s1 + 4) continue;
    const c = cutAt(ctx, room, s);
    const base = point(c, c.mhw + R * 1.1, 0);
    if (clear.blockedColumn(base[0], base[2], c.yw - 8, c.yw + 8, R * 0.5, room.branch, s, 160, 8)) continue;
    const ROWS = 14;
    const SIDES = 18;
    const rows: V[][] = [];
    for (let r = 0; r < ROWS; r++) {
      const t = r / (ROWS - 1);
      const y = lerp(c.yw - 4, c.yw + 13.2, t);
      const waist = Math.sin(Math.PI * Math.min(1, t * 1.12));
      const flare = Math.max(0, t - 0.66) * R * 2.4;
      const rad = R * (1.24 - 0.5 * waist) + flare;
      const dc = c.mhw + R * 1.12 - 4.6 * t * t;
      const row: V[] = [];
      for (let k = 0; k <= SIDES; k++) {
        const a = ((k % SIDES) / SIDES) * Math.PI * 2;
        const rib = (ridged3(Math.cos(a) * 1.9 + i * 5.3, y * 0.07, Math.sin(a) * 1.9, 2) - 0.5) * 0.46;
        const bed = (fbm3(Math.cos(a) * 1.1 + i, y * 0.62, Math.sin(a) * 1.1, 2) - 0.5) * 0.34;
        const rr = rad * (1 + rib + bed);
        const [dd, yy] = clearOfLane(c, dc + Math.cos(a) * rr, y + (r > 0 && r < ROWS - 1 ? bed * 1.6 : 0));
        row.push(point(c, dd, yy, Math.sin(a) * rr * 1.2));
      }
      rows.push(row);
    }
    skin(rows, [rock, ice], (r, k) => (r < 8 + ((k * 7 + i * 3) % 5 > 2 ? 1 : 0) - (k % 4 === 0 ? 2 : 0) ? 0 : 1), (r, k) => {
      const p = rows[r]![k]!;
      const m = point(c, c.mhw + R * 1.12 - 4.6 * (r / (ROWS - 1)) ** 2, p[1]);
      return [p[0] - m[0], 0, p[2] - m[2]];
    });
    // fallen blocks about its foot, on the bank side
    for (let k = 0; k < 5; k++) {
      const p = point(c, c.mhw + R * (1.5 + rnd() * 0.9), c.yw + 0.2 + rnd() * 0.9, (rnd() - 0.5) * R * 3.8);
      const big = 0.8 + rnd() * rnd() * 2.2;
      const g = k % 3 === 0 ? ctx.kit.customTerrain(mats.drape, p[0], p[2]) : ctx.kit.customTerrain(mats.outcrop, p[0], p[2]);
      g.waterY = c.yw;
      boulder(g, compose(p, rnd, big * 1.35, big * 0.65, big), s + k * 3.7, 0.34);
    }
  }
}

/** Water from the springs has frozen over the nose and the front edge: a few clumps of great icicles, one long spike leading each. */
function icicles(ctx: BuildContext, room: Room, sink: Sink, s1: number): void {
  const rnd = ctx.rng('frost:vault:icicles');
  const spike = (x: number, y: number, z: number, ax: number, az: number, long: number, floor: number): void => {
    const g = sink.paint(ICE.shell[0][2]);
    g.waterY = y - 14;
    const len = Math.min(long, y - floor);
    if (len < 0.8) return;
    icicleAt(g, x, y + 0.5, z, 0.2 + len * 0.13, len + 0.5, 8);
    for (let k = 0; k < 5; k++) {
      const t = (k < 3 ? 1 : -1) * (0.35 + rnd() * 1.5);
      const small = Math.min(len * (0.16 + rnd() * rnd() * 0.5), y - floor);
      if (small < 0.4) continue;
      icicleAt(g, x + ax * t - az * (rnd() - 0.5) * 0.6, y + 0.45, z + az * t + ax * (rnd() - 0.5) * 0.6, 0.1 + small * 0.1, small + 0.45, 6, (rnd() - 0.5) * 0.08, rnd() * 6);
    }
  };
  for (const [s, long] of [[9, 4.4], [27, 2.4], [44, 4.8], [66, 3.1], [80, 4.2], [101, 2.6]] as const) {
    if (s > s1 - 3) continue;
    const c = cutAt(ctx, room, s + (rnd() - 0.5) * 3);
    const side = inward(c);
    const u = side * (c.hw + LIP - 0.7);
    spike(c.cx + c.rx * u, waterAt(c, side * c.hw) - 3.7, c.cz + c.rz * u, c.tx, c.tz, long, c.yw + 9.6);
  }
  const c = cutAt(ctx, room, 3.5);
  for (const [f, long] of [[-0.78, 4.6], [-0.12, 2.2], [0.64, 3.8]] as const) {
    const u = f * (c.hw + LIP);
    spike(c.cx + c.rx * u - c.tx * 0.55, waterAt(c, u) - 2.9, c.cz + c.rz * u - c.tz * 0.55, c.rx, c.rz, long, c.yw + 9.6);
  }
}

function compose(p: V, rnd: () => number, sx: number, sy: number, sz: number, tilt = 0.5): THREE.Matrix4 {
  const e = new THREE.Euler((rnd() - 0.5) * tilt, rnd() * Math.PI, (rnd() - 0.5) * tilt);
  return new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(e), new THREE.Vector3(sx, sy, sz));
}

/**
 * A horn of weathered rock from `y0` to `y1`: broad at the foot, drawn in unevenly to a blunt broken head that leans by (lx, lz),
 * its flanks cut into ribs and gullies and stepped by a few ragged shoulders.
 */
export function horn(g: GeoBuilder, x: number, z: number, y0: number, y1: number, r: number, seed: number, lx: number, lz: number): void {
  const ROWS = 13;
  const SIDES = 15;
  const rows: V[][] = [];
  const centre: Array<[number, number, number]> = [];
  for (let i = 0; i < ROWS; i++) {
    const t = i / (ROWS - 1);
    const lean = t * t;
    const cx = x + lx * lean + (fbm3(seed * 0.7, t * 3.1, 0.4, 2) - 0.5) * r * 0.6 * t;
    const cz = z + lz * lean + (fbm3(0.9, t * 3.1, seed * 0.7, 2) - 0.5) * r * 0.6 * t;
    const y = y0 + (y1 - y0) * t;
    centre.push([cx, y, cz]);
    const shoulder = 1 + (fbm3(seed * 0.31, t * 7.5, 2.2, 2) - 0.5) * 0.55;
    const rad = r * (1.18 - 0.9 * Math.pow(t, 1.5)) * shoulder * (i === ROWS - 1 ? 0.18 : 1);
    const row: V[] = [];
    for (let k = 0; k <= SIDES; k++) {
      const a = ((k % SIDES) / SIDES) * Math.PI * 2;
      const rib = (ridged3(Math.cos(a) * 1.7 + seed, t * 1.3, Math.sin(a) * 1.7, 3) - 0.5) * 0.95;
      const knob = (fbm3(Math.cos(a) * 2.9, y * 0.37, Math.sin(a) * 2.9 + seed, 2) - 0.5) * 0.5;
      const rr = rad * (1 + rib + knob);
      row.push([cx + Math.cos(a) * rr, y + (i > 0 ? knob * 3.1 + (i === ROWS - 1 ? 0 : rib * 0.9) : 0), cz + Math.sin(a) * rr]);
    }
    rows.push(row);
  }
  skin(rows, [g], () => 0, (i, k) => {
    const p = rows[i]![k]!; const m = centre[i]!;
    return [p[0] - m[0], 0.05, p[2] - m[2]];
  });
}

/**
 * The hall's mouth bedded in the headland: stepped crags stand in front of the ice's end face and up its flanks, heavy on the bank
 * side, a leaning buttress with a ragged root toward the main, and a broken brow of hanging rock over the opening.
 */
export function buildMouthCrags(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink): void {
  const rnd = ctx.rng('frost:vault:mouth');
  const at = room.mouthS;
  const mid = cutAt(ctx, room, at);
  // (bedded stone with rime on it: the near-black basalt read as boxes stacked beside the mouth)
  const rock = ctx.kit.customTerrain(shared(ctx).outcrop, mid.cx, mid.cz);
  const ice = sink.massif();
  rock.waterY = mid.yw;
  ice.waterY = -1000;
  // [route distance past the mouth, bank side?, lateral beyond the half width, radius, foot under the ledge, top over it, ice?]
  const specs: ReadonlyArray<readonly [number, boolean, number, number, number, number, boolean]> = [
    [-8, true, 7.5, 4.4, 13, 12, false], [-1, true, 13.5, 7.2, 17, 25, true], [-9, true, 19, 6.4, 19, 8, false],
    [10, true, 21, 7.4, 18, 20, false], [26, true, 18, 6.4, 16, 17, true], [41, true, 13, 4.8, 14, 9, false],
    [-7, false, 4.6, 2.1, 7, 5, false],
  ];
  specs.forEach(([ds, bank, off, R, down, up, icy], i) => {
    const c = cutAt(ctx, room, at + ds);
    const side = inward(c) * (bank ? -1 : 1);
    const u = side * (c.hw + off);
    const x = c.cx + c.rx * u;
    const z = c.cz + c.rz * u;
    const y0 = c.cy - down;
    const y1 = c.cy + up;
    if (clear.blockedColumn(x, z, Math.max(y0, c.yw + 9.2), y1, R * 0.55, room.branch, c.s, 160, 9)) return;
    if (icy) {
      crag(ice, {
        x, z, y0, y1, rx: R, rz: R * (1 + rnd() * 0.45), yaw: Math.atan2(-c.tz, c.tx) + rnd() * 0.7 - 0.2, seed: 5300 + i * 11, layers: up > 15 ? 5 : 3, sides: 9,
        leanX: -c.rx * side * 2.6, leanZ: -c.rz * side * 2.6,
      });
    } else {
      // weathered rock horns, broken and ribbed, with snow lying on their shoulders (stacked beds of flat faces read as crates)
      horn(rock, x, z, y0, y1, R * 1.15, 5300 + i * 11, -c.rx * side * 2.6, -c.rz * side * 2.6);
      horn(rock, x + c.tx * R * 0.9 + c.rx * side * R * 0.3, z + c.tz * R * 0.9 + c.rz * side * R * 0.3, y0, y0 + (y1 - y0) * (0.55 + rnd() * 0.2), R * 0.72, 5400 + i * 13, 0, 0);
    }
    // toward the main it has no ground under it: a ragged root closes it from beneath
    if (!bank) pendant(rock, { x, z, top: y0 + 1.6, bottom: Math.max(c.yw + 9.6, y0 - 3.4), rx: R * 1.3, rz: R * 1.3, yaw: rnd() * 3, seed: 5500 + i, sides: 8 });
  });
  // toward the main the flank is hung with ice instead: a crag out there would stand over the lane like a stack of boxes
  [[-5.5, 2.9, 13, 4, 1.2], [-4.5, 5.4, 22, 5.5, 1.45], [-3, 8.4, 11, 4, 1.1]].forEach(([ds, off, up, width, r], i) => {
    const c = cutAt(ctx, room, at + ds!);
    const u = inward(c) * (c.hw + off!);
    const x = c.cx + c.rx * u;
    const z = c.cz + c.rz * u;
    const g = ctx.kit.customTerrain(shared(ctx).drape, x, z);
    g.waterY = c.yw;
    drape(g, {
      x, z, ax: c.rx, az: c.rz, width: width!, top: (t) => c.cy + up! - Math.abs(t) * 1.2, low: Math.max(c.yw + 9.6, c.cy - 7 + rnd() * 3),
      radius: r!, depth: 1.8, seed: 5800 + i * 23, waterY: c.yw, rows: 8, seg: 6,
    });
  });
  // the brow: the ice over the opening breaks forward in lumps of no two sizes, hung with icicles
  const front = cutAt(ctx, room, at - 5);
  [[-14, 31, 5.8], [-8, 36.5, 5], [-1.5, 38, 6], [6.5, 36, 4.6], [12.5, 30, 5.2]].forEach(([u, low, R], i) => {
    const back = 1.2 + rnd() * 2.2;
    const x = front.cx + front.rx * u! + front.tx * back;
    const z = front.cz + front.rz * u! + front.tz * back;
    pendant(ice, { x, z, top: front.cy + 43 + rnd() * 3, bottom: front.cy + low!, rx: R!, rz: R! * (0.75 + rnd() * 0.35), yaw: Math.atan2(-front.tz, front.tx), seed: 5600 + i * 7, sides: 9 });
    const g = sink.paint(ICE.shell[0][2]);
    g.waterY = front.cy + low! - 14;
    cluster(g, x - front.tx * 1.5, front.cy + low! + 1.8, z - front.tz * 1.5, front.rx, front.rz, 3 + Math.floor(rnd() * 4), R!, 2.5 + rnd() * 4, front.cy + 24, rnd);
  });
}

/**
 * The hall's way out at route distance `at`: a ragged brow of broken ice and clumps of icicles over the opening, high over the
 * lane, and stepped crags at its feet where no channel runs, so the shell ends in a broken cave mouth and not in a smooth cut ring.
 */
export function buildExitCrags(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, at: number): void {
  const rnd = ctx.rng('frost:vault:wayout');
  const c = cutAt(ctx, room, at);
  const ice = sink.massif();
  ice.waterY = -1000;
  // [lateral, underside over the water, top over the water, radius]
  const brow: ReadonlyArray<readonly [number, number, number, number]> = [
    [-14.5, 25.5, 35, 3.6], [-10, 31, 39.5, 4.6], [-5.5, 28.5, 40, 2.8], [-1, 33.5, 41.5, 4.2], [4.5, 29, 41, 3.4], [9, 32, 39, 4.8], [14, 26.5, 36, 3.2],
  ];
  brow.forEach(([u, low, top, R], i) => {
    const fwd = -0.8 + rnd() * 2.6;
    const x = c.cx + c.rx * u + c.tx * fwd;
    const z = c.cz + c.rz * u + c.tz * fwd;
    if (clear.blockedByOthers(x, c.cy + low, z, R, room.branch, c.s)) return;
    pendant(ice, { x, z, top: c.cy + top + rnd() * 1.5, bottom: c.cy + low, rx: R, rz: R * (0.55 + rnd() * 0.35), yaw: Math.atan2(-c.tz, c.tx), seed: 6100 + i * 13, sides: 8 });
    const g = sink.paint(ICE.shell[0][2]);
    g.waterY = c.cy + low - 14;
    cluster(g, x + c.tx * 1.2, c.cy + low + 1.9, z + c.tz * 1.2, c.rx, c.rz, 2 + Math.floor(rnd() * 5), R * 0.9, 1.6 + rnd() * rnd() * 4, c.cy + 24.4, rnd);
  });
  // [route distance past the cut, side, lateral beyond the half width, radius, top over the water]
  const feet: ReadonlyArray<readonly [number, 1 | -1, number, number, number]> = [
    [1.5, -1, 4.2, 3.4, 21], [4.5, -1, 6.5, 4.2, 13], [-3, -1, 8, 4.8, 29], [1.5, 1, 4.2, 3.4, 18], [-3.5, 1, 7.5, 4.4, 27],
  ];
  feet.forEach(([ds, side, off, R, up], i) => {
    const f = cutAt(ctx, room, at + ds);
    const u = side * (f.hw + off);
    const x = f.cx + f.rx * u;
    const z = f.cz + f.rz * u;
    if (clear.blockedColumn(x, z, f.cy - 5, f.cy + up, R * CRAG_REACH + 0.5, room.branch, f.s)) return;
    crag(ice, {
      x, z, y0: f.cy - 5, y1: f.cy + up, rx: R, rz: R * (0.8 + rnd() * 0.35), yaw: Math.atan2(-f.tz, f.tx) + rnd() * 0.8 - 0.4, seed: 6300 + i * 17, layers: up > 15 ? 5 : 3, sides: 9,
      leanX: -f.rx * side * 1.8, leanZ: -f.rz * side * 1.8,
    });
  });
}
