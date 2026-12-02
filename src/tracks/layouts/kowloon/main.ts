/**
 * KOWLOON DELUGE as a ride: the MAIN LOOP only (branch 0). 5150 m lap, 3 laps, six named stretches.
 * Items live in ./items.ts, the named places in ./landmarks.ts, the hidden routes in ./routes.ts; this file is the planar turtle
 * program and the attribute envelopes.
 *
 * PLAN (heading 0 = north = -Z, + turn = left; the boats start at the origin heading north; the loop runs CLOCKWISE):
 *   NEON BOULEVARD   the lap-end run-in and 400 m of 8-lane road (the one near-straight the bar allows), the bus-jam chicane
 *                    (L40 R80 L40 at R150), the gantry stretch with the collapsed overpass, then a right to the east.
 *   METRO CONCOURSE  the torrent: a 28 m cascade through an S of R230, a flat station hall (S of R250), the stair-ramp up to the
 *                    elevated market viaduct.
 *   MARKET CANALS    the viaduct runs into a 270 degree LEFT knot (R85, descending 20 m); the way out leaves the knot and
 *                    crosses UNDER the viaduct (the 18 m stack), then a W dogleg and an E dogleg (R85, 90 degree corners).
 *   CONTAINER HARBOR a container yard S (R160), the capsized freighter's deck (ramp), the leap run and a landing basin, then the
 *                    R200 corner out of the harbor.
 *   CRANE YARD       S-bends under the cranes, the harbor canal under the monorail, then the on-ramp: a right turn, a climb
 *                    back to the boulevard.
 *
 * THREE FREE STRAIGHTS (A, B, C) close the loop and fix its planar length: `buildKowloonPath` solves the 2 x 2 closure and the
 * length target together, so a change to any arc keeps the loop shut and the lap on target. Tests keep each of them above 20 m.
 *
 * AUTHORING CONSTRAINTS (every one found by a headless failure on the ride or the other courses; keep them when tuning):
 *  - Envelope keys must stay STRICTLY sorted (pchip divides by the key spacing). `kowloonEnvelopeKeys` is there for the test.
 *  - easedRun throws when an ease is longer than rise / gradient.
 *  - Bank is decoration: it follows the smoothed curvature and never passes 10 degrees.
 *  - No main-line wall is `open`: every way into a hidden route is a one-sided doorway (core/types DoorwayDef).
 *
 * Planar Turtle distance ('d', used by the keys) differs from the spline arc length ('s', used by every item):
 * kowloonSOfD() maps one to the other for a built spline.
 */
import type { BranchDef, WallKind } from '../../../core/types';
import { Turtle, toPoints, type Keys, type Station } from '../../layoutKit';
import type { TrackSpline } from '../../TrackSpline';

// ───────────────────────────── 1. the turtle program ─────────────────────────────

/** `['s', metres]` is a straight run, `['a', radius, degrees]` an arc (+ left, - right), `['f', 'A'|'B'|'C']` a free straight. */
export type KowloonOp = readonly ['s', number] | readonly ['a', number, number] | readonly ['f', FreeStraight];
export type FreeStraight = 'A' | 'B' | 'C';

export type KowloonSegmentName =
  | 'boulevard' | 'busJam' | 'gantry' | 'overpass' | 'torrent' | 'station' | 'stairs' | 'viaduct' | 'knot' | 'exit' | 'marketW'
  | 'marketMid' | 'marketE' | 'marketOut' | 'harbor' | 'freighter' | 'leap' | 'basin' | 'craneYard' | 'canal' | 'onramp' | 'finalRun';

export interface KowloonSegment { readonly name: KowloonSegmentName; readonly ops: readonly KowloonOp[] }

/** The planar length the free straights are solved to (the real lap is read off the built spline; see kowloon-layout test). */
export const KOWLOON_PLAN_LAP_M = 5143;

export const KOWLOON_SEGMENTS: readonly KowloonSegment[] = [
  { name: 'boulevard', ops: [['s', 360]] },
  { name: 'busJam', ops: [['a', 150, 40], ['a', 150, -80], ['a', 150, 40]] },
  { name: 'gantry', ops: [['a', 300, 8], ['a', 300, -8]] },
  { name: 'overpass', ops: [['a', 115, -90]] },
  { name: 'torrent', ops: [['s', 20], ['a', 230, -35], ['a', 230, 35]] },
  { name: 'station', ops: [['s', 10], ['a', 250, 40], ['f', 'C'], ['a', 250, -40], ['s', 10]] },
  { name: 'stairs', ops: [['a', 320, -9], ['a', 320, 9]] },
  { name: 'viaduct', ops: [['a', 320, 9], ['a', 320, -9]] },
  { name: 'knot', ops: [['a', 85, 270]] },
  { name: 'exit', ops: [['a', 300, 12], ['a', 300, -12]] },
  { name: 'marketW', ops: [['a', 85, -90], ['s', 100], ['a', 85, 90]] },
  { name: 'marketMid', ops: [['s', 20]] },
  { name: 'marketE', ops: [['a', 85, 90], ['s', 50], ['a', 85, -90]] },
  { name: 'marketOut', ops: [['s', 20]] },
  { name: 'harbor', ops: [['a', 160, 45], ['s', 60], ['a', 160, -45]] },
  { name: 'freighter', ops: [['s', 120]] },
  { name: 'leap', ops: [['f', 'A']] },
  { name: 'basin', ops: [['a', 200, -90]] },
  { name: 'craneYard', ops: [['a', 150, -40], ['a', 150, 40], ['f', 'B'], ['a', 220, 30], ['a', 220, -30]] },
  { name: 'canal', ops: [['a', 180, 40], ['a', 180, -40], ['s', 20]] },
  { name: 'onramp', ops: [['a', 120, -90]] },
  { name: 'finalRun', ops: [['s', 60]] },
];

/** Planar distance span of one segment. */
export interface KowloonMark { readonly d0: number; readonly d1: number }
export type KowloonMarks = Readonly<Record<KowloonSegmentName, KowloonMark>>;

export interface KowloonPath {
  stations: readonly Station[];
  marks: KowloonMarks;
  /** Planar length of the closed loop. */
  lapPlanar: number;
  closure: { dx: number; dz: number; dHeadingDeg: number };
  /** The solved lengths of the three free straights, m. */
  free: Readonly<Record<FreeStraight, number>>;
}

const STEP_M = 12;

interface Walk { t: Turtle; marks: Record<string, KowloonMark>; dirs: Partial<Record<FreeStraight, [number, number]>> }

function walk(free: Record<FreeStraight, number>): Walk {
  const t = new Turtle(0, 0, 0);
  const marks: Record<string, KowloonMark> = {};
  const dirs: Partial<Record<FreeStraight, [number, number]>> = {};
  for (const seg of KOWLOON_SEGMENTS) {
    const d0 = t.distance;
    for (const op of seg.ops) {
      if (op[0] === 's') t.straight(op[1], STEP_M);
      else if (op[0] === 'a') t.arc(op[1], op[2], STEP_M);
      else {
        dirs[op[1]] = [-Math.sin(t.heading), -Math.cos(t.heading)];
        t.straight(free[op[1]], STEP_M);
      }
    }
    marks[seg.name] = { d0, d1: t.distance };
  }
  return { t, marks, dirs };
}

/** Cramer's rule for the 3 x 3 system M x = v. */
function solve3(M: readonly (readonly number[])[], v: readonly number[]): number[] {
  const det = (m: readonly (readonly number[])[]): number =>
    m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) -
    m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) +
    m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!);
  const D = det(M);
  return [0, 1, 2].map((c) => det(M.map((row, i) => row.map((val, j) => (j === c ? v[i]! : val)))) / D);
}

let pathMemo: KowloonPath | null = null;

/** Walk the turtle program, solving the three free straights for closure and for the planar lap length. Memoised. */
export function buildKowloonPath(): KowloonPath {
  if (pathMemo) return pathMemo;
  const probe = walk({ A: 0.001, B: 0.001, C: 0.001 });
  const d = probe.dirs;
  const need = [-probe.t.x, -probe.t.z, KOWLOON_PLAN_LAP_M - probe.t.distance];
  const [A, B, C] = solve3(
    [[d.A![0], d.B![0], d.C![0]], [d.A![1], d.B![1], d.C![1]], [1, 1, 1]],
    need,
  ) as [number, number, number];
  if (A < 10 || B < 10 || C < 10) throw new Error(`kowloon plan: a free straight is too short (A ${A.toFixed(1)}, B ${B.toFixed(1)}, C ${C.toFixed(1)})`);
  const w = walk({ A, B, C });
  pathMemo = {
    stations: w.t.stations, marks: w.marks as KowloonMarks, lapPlanar: w.t.distance, closure: w.t.closureError(),
    free: { A, B, C },
  };
  return pathMemo;
}

/** The planar distance a fraction f along a segment (f may be outside 0..1 to reach past its ends). */
export function kowloonAt(name: KowloonSegmentName, f: number): number {
  const m = buildKowloonPath().marks[name];
  return m.d0 + (m.d1 - m.d0) * f;
}

// ───────────────────────────── 2. attribute envelopes ─────────────────────────────

/** Monotone cubic (Fritsch-Carlson), the same function as the ride's and Solaris's. */
function pchip(keys: Keys, d: number): number {
  const n = keys.length;
  if (d <= keys[0]![0]) return keys[0]![1];
  if (d >= keys[n - 1]![0]) return keys[n - 1]![1];
  let i = 0;
  while (i < n - 2 && keys[i + 1]![0] <= d) i++;
  const h = (k: number): number => keys[k + 1]![0] - keys[k]![0];
  const delta = (k: number): number => (keys[k + 1]![1] - keys[k]![1]) / h(k);
  const slope = (k: number): number => {
    if (k === 0) return delta(0);
    if (k === n - 1) return delta(n - 2);
    const a = delta(k - 1);
    const b = delta(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const t = (d - keys[i]![0]) / h(i);
  const t2 = t * t;
  const t3 = t2 * t;
  const m0 = slope(i) * h(i);
  const m1 = slope(i + 1) * h(i);
  return (2 * t3 - 3 * t2 + 1) * keys[i]![1] + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * keys[i + 1]![1] + (t3 - t2) * m1;
}

/**
 * A climb or fall with a constant-gradient middle and parabolic ends, sampled about every 10 m into elevation keys. g is the
 * middle gradient (rise per planar metre), ease the length of each rounded end. Throws when an ease is longer than rise / g.
 */
function easedRun(d0: number, y0: number, y1: number, g: number, ease: number): [number, number][] {
  const rise = Math.abs(y1 - y0);
  const sign = Math.sign(y1 - y0);
  if (ease > rise / g) throw new Error(`easedRun: ease ${ease} is longer than rise / g = ${(rise / g).toFixed(0)}`);
  const length = rise / g + ease;
  const f = (x: number): number => {
    if (x < ease) return (g * x * x) / (2 * ease);
    if (x < length - ease) return (g * ease) / 2 + g * (x - ease);
    const left = length - x;
    return rise - (g * left * left) / (2 * ease);
  };
  const n = Math.ceil(length / 10);
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const x = (length * i) / n;
    out.push([d0 + x, y0 + sign * f(x)]);
  }
  return out;
}

/** Water heights of the six stretches (m above the harbor's mean level). */
export const KOWLOON_Y = {
  /** the boulevard, the chicane, the overpass: the upper city */
  street: 30,
  /** the station hall, under the street */
  station: 2,
  /** the elevated market viaduct */
  viaduct: 28,
  /** the market canals after the knot */
  canals: 6,
  /** the container yard and the freighter's deck */
  yard: 14,
  /** the landing basin, the crane yard and the foot of the on-ramp */
  basin: 2,
} as const;

/** Start of the torrent's fall, planar d (10 m into the stretch: the 20 m lead-in straight is flat). */
export const TORRENT_FALL = { rise: 28, gradient: 0.16, ease: 70 } as const;

function yKeys(): Keys {
  const at = kowloonAt;
  const Y = KOWLOON_Y;
  const k: [number, number][] = [];
  const push = (run: [number, number][]): void => { k.push(...run); };
  k.push([0, Y.street], [at('torrent', 0) - 10, Y.street]);
  // the torrent: 30 -> 2 over about 245 m, through the two bends of the sweep
  push(easedRun(at('torrent', 0) + 10, Y.street, Y.station, TORRENT_FALL.gradient, TORRENT_FALL.ease).slice(1));
  const fallEnd = k[k.length - 1]![0];
  k.push([Math.max(fallEnd + 20, at('station', 0.3)), Y.station], [at('stairs', 0) - 60, Y.station]);
  // the stair-ramp: 2 -> 28 up into the market viaduct (steep for 26 m, then flat: the viaduct runs level into the knot). It
  // starts 90 m early so the viaduct is at full height where the way out of the knot crosses under it (the 18 m stack).
  push(easedRun(at('stairs', 0) - 90, Y.station, Y.viaduct, 0.2, 45).slice(1));
  const topOfStairs = k[k.length - 1]![0];
  k.push([Math.max(topOfStairs + 10, at('knot', 0)), Y.viaduct]);
  // the knot descends: 26 -> 6 over about 500 m, so the way out crosses 20 m under the viaduct
  push(easedRun(at('knot', 0), Y.viaduct, Y.canals, 0.045, 60).slice(1));
  const knotEnd = k[k.length - 1]![0];
  k.push([Math.max(knotEnd + 20, at('marketW', 0.5)), Y.canals], [at('marketOut', 1), Y.canals]);
  // the container yard climbs 6 -> 14 under the freighter's deck ramp, level to the lip, then the leap's fall
  push(easedRun(at('harbor', 0.1), Y.canals, Y.yard, 0.06, 40).slice(1));
  const yardTop = k[k.length - 1]![0];
  k.push([Math.max(yardTop + 10, at('freighter', 0.85)), Y.yard]);
  const lipD = at('freighter', 1);
  push(easedRun(lipD + 30, Y.yard, Y.basin, 0.2, 40).slice(1));
  const basinIn = k[k.length - 1]![0];
  k.push([Math.max(basinIn + 20, at('craneYard', 0.5)), Y.basin], [at('craneYard', 0.85), Y.basin]);
  // the on-ramp: 2 -> 30 over the last S bend, the harbor canal and the turn; it tops out about 35 m before the line so the
  // boulevard begins level (a climb still rising at the line would be a crest at the start)
  push(easedRun(at('craneYard', 0.85), Y.basin, Y.street, 0.06, 70).slice(1));
  const rampTop = k[k.length - 1]![0];
  const { lapPlanar } = buildKowloonPath();
  k.push([Math.min(rampTop + 20, lapPlanar - 1), Y.street]);
  if (k[k.length - 1]![0] < lapPlanar) k.push([lapPlanar, Y.street]);
  return strict(k);
}

/** Drop keys that are not strictly ahead of the one before (an easedRun may end where the next hold starts). */
function strict(keys: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const kv of keys) {
    const last = out[out.length - 1];
    if (last && kv[0] <= last[0] + 1e-6) {
      if (Math.abs(kv[1] - last[1]) > 1e-6) last[1] = kv[1];
      continue;
    }
    out.push([kv[0], kv[1]]);
  }
  return out;
}

/** Half width of the channel. The 8-lane boulevard is the widest and the market canals the narrowest (about 15 m). */
function wKeys(): Keys {
  const at = kowloonAt;
  const { lapPlanar } = buildKowloonPath();
  return strict([
    [0, 36], [at('boulevard', 0.9), 36], [at('busJam', 0.1), 33], [at('busJam', 0.9), 33], [at('gantry', 0.4), 29],
    [at('overpass', 0.5), 26], [at('torrent', 0.15), 24], [at('torrent', 0.85), 22], [at('station', 0.2), 27], [at('station', 0.85), 27],
    [at('stairs', 0.3), 20], [at('viaduct', 0.2), 17], [at('knot', 0.2), 16], [at('exit', 0.5), 16],
    [at('marketW', 0.3), 16], [at('marketW', 0.4), 18], [at('marketW', 0.62), 18], [at('marketW', 0.74), 15], [at('marketE', 0.5), 15], [at('marketOut', 1), 16], [at('harbor', 0.15), 24], [at('harbor', 0.6), 30],
    [at('freighter', 0.2), 32], [at('leap', 0.9), 36], [at('basin', 0.15), 40], [at('basin', 0.5), 42], [at('basin', 0.9), 40],
    [at('craneYard', 0.1), 29], [at('craneYard', 0.45), 30], [at('craneYard', 0.7), 28], [at('craneYard', 1), 27],
    [at('canal', 0.5), 26], [at('onramp', 0.5), 24], [at('onramp', 1), 26], [lapPlanar - 160, 30], [lapPlanar, 36],
  ]);
}

function wavesKeys(): Keys {
  const at = kowloonAt;
  const { lapPlanar } = buildKowloonPath();
  // The catalog's storm (swell 1.2 m, chop 0.7 m) is scaled down where the line has to be held: the open basin and the yard
  // carry the most, the stations and canals the least.
  return strict([
    [0, 0.4], [at('busJam', 0.5), 0.5], [at('overpass', 0.5), 0.4], [at('torrent', 0.1), 0.3], [at('station', 0.3), 0.15],
    [at('stairs', 0.5), 0.2], [at('knot', 0.5), 0.3], [at('marketW', 0.5), 0.3], [at('marketOut', 1), 0.35], [at('harbor', 0.4), 0.65],
    [at('freighter', 0.5), 0.6], [at('leap', 0.5), 0.5], [at('basin', 0.5), 0.6], [at('craneYard', 0.5), 0.55], [at('canal', 0.5), 0.6],
    [at('onramp', 0.5), 0.45], [lapPlanar, 0.4],
  ]);
}

/** Current along the tangent (m/s): the torrent runs, the station hall drifts, the canals creep. */
function flowKeys(): Keys {
  const at = kowloonAt;
  const { lapPlanar } = buildKowloonPath();
  return strict([
    [0, 1], [at('overpass', 0.5), 1], [at('torrent', 0.1), 6], [at('torrent', 0.45), 14], [at('torrent', 1), 12], [at('station', 0.15), 5],
    [at('station', 0.9), 3], [at('stairs', 0.5), 2], [at('knot', 0.5), 2], [at('marketOut', 1), 2], [at('harbor', 0.5), 1],
    [at('basin', 0.5), 3], [at('canal', 0.5), 2], [lapPlanar, 1],
  ]);
}

function depthKeys(): Keys {
  const at = kowloonAt;
  const { lapPlanar } = buildKowloonPath();
  return strict([
    [0, 12], [at('overpass', 1), 12], [at('torrent', 0.3), 5], [at('station', 0.1), 4], [at('station', 0.9), 4], [at('stairs', 0.5), 6],
    [at('marketW', 0.5), 7], [at('harbor', 0.2), 12], [at('basin', 0.5), 16], [at('craneYard', 0.5), 12], [lapPlanar, 12],
  ]);
}

/**
 * Step keys: the wall kind holds from its distance onward. Street, station, canals and the harbor are hard (concrete, tile, timber, containers);
 * the leap, the basin and the crane yard are soft buoy lines on the open water, hard again on the harbor canal and the on-ramp.
 */
function wallKeys(): Array<readonly [number, WallKind]> {
  const at = kowloonAt;
  return [
    [0, 'hard'], [at('leap', 0.3), 'soft'], [at('craneYard', 0.9), 'hard'],
  ];
}

/** Every envelope of the main loop, exported so a test can check that the keys stay strictly sorted. */
export function kowloonEnvelopeKeys(): Record<'y' | 'w' | 'waves' | 'flow' | 'depth' | 'wall', ReadonlyArray<readonly [number, unknown]>> {
  return { y: yKeys(), w: wKeys(), waves: wavesKeys(), flow: flowKeys(), depth: depthKeys(), wall: wallKeys() };
}

/** Banking is decoration: 800 degrees-metre times the signed curvature over a 120 m window (R 85 gives 9.4 degrees), capped at 10. */
export const KOWLOON_BANK_K = 800;
export const KOWLOON_BANK_MAX = 10;

function bankDeg(stations: readonly Station[]): number[] {
  const n = stations.length - 1; // the closing station repeats the first
  const wrapA = (a: number): number => {
    let x = a;
    while (x > Math.PI) x -= 2 * Math.PI;
    while (x <= -Math.PI) x += 2 * Math.PI;
    return x;
  };
  const W = 5;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let turned = 0;
    let len = 0;
    for (let j = -W; j < W; j++) {
      const a = stations[(i + j + n) % n]!;
      const b = stations[(i + j + 1 + n) % n]!;
      turned += wrapA(b.heading - a.heading);
      len += b.d >= a.d ? b.d - a.d : STEP_M;
    }
    const kappa = len > 0 ? turned / len : 0;
    out.push(Math.round(Math.max(-KOWLOON_BANK_MAX, Math.min(KOWLOON_BANK_MAX, kappa * KOWLOON_BANK_K)) * 10) / 10);
  }
  return out;
}

// ───────────────────────────── 3. the branch ─────────────────────────────

/** Branch 0 of the course: the closed main loop. A fresh object every call (callers may edit it). */
export function buildKowloonMain(): BranchDef {
  const { stations } = buildKowloonPath();
  const points = toPoints(
    stations,
    { w: wKeys(), waves: wavesKeys(), flow: flowKeys(), depth: depthKeys(), wall: wallKeys() },
    { closed: true },
  );
  const y = yKeys();
  const bank = bankDeg(stations);
  points.forEach((p, i) => {
    p.y = Math.round(pchip(y, stations[i]!.d) * 100) / 100;
    p.bank = bank[i]!;
  });
  return { name: 'Kowloon Deluge', kind: 'main', closed: true, risk: 0, targetSpeedKt: 140, points };
}

/**
 * Planar turtle distance -> real spline arc length, for a spline built from buildKowloonMain() as branch 0 (control point i is
 * station i). Linear between control points, so it is exact at them and within centimetres between.
 */
export function kowloonSOfD(spline: TrackSpline): (d: number) => number {
  const { stations, lapPlanar } = buildKowloonPath();
  const ds = stations.slice(0, -1).map((s) => s.d);
  const ss = ds.map((_, i) => spline.sAtControlPoint(0, i));
  ds.push(lapPlanar);
  ss.push(spline.mainLength);
  return (d: number): number => {
    let i = 0;
    while (i < ds.length - 2 && ds[i + 1]! <= d) i++;
    return ss[i]! + ((ss[i + 1]! - ss[i]!) * (d - ds[i]!)) / (ds[i + 1]! - ds[i]!);
  };
}
