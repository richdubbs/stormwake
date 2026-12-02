/**
 * CALDERA ABYSS (track 5), the MAIN LOOP only (branch 0): a 5450 m ride of five named stretches, 3 laps.
 * Hidden routes are routes.ts's, the items are items.ts's; this file is the planar turtle program and the attribute
 * envelopes. Documentation of the whole course: docs/tracks/caldera-layout.md.
 *
 * THE SHAPE (heading 0 = north = -Z, + turn = left; the boats start at the origin heading north). A long thin "paperclip"
 * with the whirlpool basin at its far end, so the lap never crosses itself and no two parts of it are close:
 *
 *   leg B (north-bound)   Basalt Arch Gauntlet climbing out of the basin, the plateau, the Magma Falls Leap, the line
 *   cape sweep            a 180 degree left turn right after the grid (R 175)
 *   leg A (south-bound)   Geyser Bay (S-bends, two straights for the mounds), the Magma Tube Cavern (winding, a drop)
 *   whirlpool             a 270 degree left turn at R 230 in the caldera basin (the Whirlpool Slingshot), then a right turn
 *                         of R 125 that puts the loop back on leg B
 *
 * Two straights are not fixed numbers: `approach` (the run into the basin) closes the loop in z and the lane change of the
 * Gauntlet (`gauntA`) closes it in x. They are solved when the path is walked (Newton on the turtle's end point), so any
 * change to an arc keeps the loop closed to a hundredth of a metre. tests/caldera-layout.test.ts checks it.
 *
 * AUTHORING CONSTRAINTS (all of them found by the ride; keep them when tuning):
 *  - Envelope keys must stay STRICTLY sorted (pchip divides by the key spacing).
 *  - Roll a bank in over 100 m or more (the bank follows the plan's curvature, smoothed over 120 m); a quick roll-in or a
 *    sharp crest is a ramp for the whole field.
 *  - The steps of the climb out of the caldera are 14 m over 150 m at most (5 degrees): a steeper crest launches the field.
 *  - The only real launchers are the ramps of items.ts and the Magma Falls Leap (a 36 m fall face after a stone lip).
 *
 * Planar Turtle distance ('d', the keys) differs from the spline arc length ('s', every item): rideSOfD-style
 * `calderaSOfD(spline)` maps one to the other for a spline built from `buildCalderaMain()` as branch 0.
 */
import type { BranchDef, WallKind } from '../../../core/types';
import { Turtle, toPoints, type Keys, type Station } from '../../layoutKit';
import type { TrackSpline } from '../../TrackSpline';

// ───────────────────────────── 1. the turtle program ─────────────────────────────

/** `['s', metres]` is a straight run, `['a', radius, degrees]` an arc (+ left, - right). 'fz' and 'fx' are the two solved straights. */
export type CalderaOp = readonly ['s', number | 'fz' | 'fx'] | readonly ['a', number, number];

export type CalderaSegmentName =
  | 'grid' | 'sweep' | 'bayA' | 'mound' | 'bayB' | 'geyser' | 'bayC' | 'cavern' | 'approach' | 'whirl' | 'rim'
  | 'gauntA' | 'gauntB' | 'gauntC' | 'plateau';

export interface CalderaSegment { readonly name: CalderaSegmentName; readonly ops: readonly CalderaOp[] }

/**
 * The plan. Net heading of bay, cavern and gauntlet is zero each; the arcs add up to +360 (180 + 270 - 90 and the zero-sum
 * weaves), so the loop leaves and returns heading north.
 */
export const CALDERA_SEGMENTS: readonly CalderaSegment[] = [
  { name: 'grid', ops: [['s', 120]] },
  { name: 'sweep', ops: [['a', 175, 180]] },
  // Geyser Bay, heading south: S-bends between basalt arches; the two straights carry the geyser mounds
  { name: 'bayA', ops: [['a', 150, 30], ['s', 28], ['a', 150, -60]] },
  { name: 'mound', ops: [['s', 185]] },
  { name: 'bayB', ops: [['a', 150, 60], ['s', 28], ['a', 150, -60]] },
  { name: 'geyser', ops: [['s', 262]] },
  { name: 'bayC', ops: [['a', 150, 30]] },
  // Magma Tube Cavern: a winding channel of six tight turns
  {
    name: 'cavern',
    ops: [['a', 125, 40], ['s', 25], ['a', 125, -55], ['s', 25], ['a', 125, 55], ['s', 25], ['a', 125, -55], ['s', 25], ['a', 125, 55], ['s', 25], ['a', 125, -40], ['s', 15]],
  },
  { name: 'approach', ops: [['s', 'fz']] },
  // Whirlpool Slingshot: 270 degrees at R 230, then the right turn back onto leg B
  { name: 'whirl', ops: [['a', 250, 270]] },
  { name: 'rim', ops: [['a', 125, -90]] },
  // Basalt Arch Gauntlet: a lane change east, then two weaves and a last wiggle into the plateau (each part nets zero heading)
  { name: 'gauntA', ops: [['a', 150, -50], ['s', 'fx'], ['a', 150, 50], ['s', 35]] },
  { name: 'gauntB', ops: [['a', 140, -50], ['s', 30], ['a', 150, 50], ['s', 40]] },
  { name: 'gauntC', ops: [['a', 130, 35], ['s', 30], ['a', 130, -35], ['s', 20]] },
  // the plateau, the lip and the Magma Falls Leap; the line is the end of this straight
  { name: 'plateau', ops: [['s', 520]] },
];

export interface CalderaMark { readonly d0: number; readonly d1: number }
export type CalderaMarks = Readonly<Record<CalderaSegmentName, CalderaMark>>;

export interface CalderaPath {
  stations: readonly Station[];
  marks: CalderaMarks;
  /** Planar length of the closed loop. */
  lapPlanar: number;
  closure: { dx: number; dz: number; dHeadingDeg: number };
  /** The two solved straights, m. */
  solved: { fz: number; fx: number };
}

function walk(fz: number, fx: number): { t: Turtle; marks: Record<string, CalderaMark> } {
  const t = new Turtle(0, 0, 0);
  const marks: Record<string, CalderaMark> = {};
  for (const seg of CALDERA_SEGMENTS) {
    const d0 = t.distance;
    for (const op of seg.ops) {
      if (op[0] === 's') t.straight(op[1] === 'fz' ? fz : op[1] === 'fx' ? fx : op[1], 10);
      else t.arc(op[1], op[2], 12);
    }
    marks[seg.name] = { d0, d1: t.distance };
  }
  return { t, marks };
}

function endError(fz: number, fx: number): { dx: number; dz: number } {
  const { t } = walk(fz, fx);
  const e = t.closureError();
  return { dx: e.dx, dz: e.dz };
}

/** Newton on the two free straights: the end point of the walk must be the start point. */
function solveClosure(): { fz: number; fx: number } {
  let fz = 120;
  let fx = 80;
  for (let it = 0; it < 60; it++) {
    const e = endError(fz, fx);
    if (Math.abs(e.dx) < 1e-6 && Math.abs(e.dz) < 1e-6) return { fz, fx };
    const a = endError(fz + 1, fx);
    const b = endError(fz, fx + 1);
    const j00 = a.dx - e.dx, j01 = b.dx - e.dx, j10 = a.dz - e.dz, j11 = b.dz - e.dz;
    const det = j00 * j11 - j01 * j10;
    if (Math.abs(det) < 1e-9) break;
    fz += (-e.dx * j11 + e.dz * j01) / det;
    fx += (-e.dz * j00 + e.dx * j10) / det;
    if (fz < 5 || fx < 5 || fz > 2000 || fx > 2000) {
      throw new Error(`caldera main: the loop did not close; check the arcs (a solved straight left 5..2000 m: fz ${fz.toFixed(1)}, fx ${fx.toFixed(1)})`);
    }
  }
  throw new Error('caldera main: the loop did not close; check the arcs (the solver did not converge)');
}

let pathMemo: CalderaPath | null = null;

/** Walk the turtle program. Memoised: the stations are never mutated. */
export function buildCalderaPath(): CalderaPath {
  if (pathMemo) return pathMemo;
  const solved = solveClosure();
  const { t, marks } = walk(solved.fz, solved.fx);
  if (Math.abs(t.closureError().dHeadingDeg) > 0.01) {
    throw new Error(`caldera main: the arcs add up to ${t.closureError().dHeadingDeg.toFixed(2)} degrees more than a full circle; the loop must leave and return heading north`);
  }
  pathMemo = {
    stations: t.stations, marks: marks as CalderaMarks, lapPlanar: t.distance, closure: t.closureError(), solved,
  };
  return pathMemo;
}

/** The planar distance a fraction f along a segment. */
export function calderaAt(name: CalderaSegmentName, f: number): number {
  const m = buildCalderaPath().marks[name];
  return m.d0 + (m.d1 - m.d0) * f;
}

// ───────────────────────────── 2. attribute envelopes ─────────────────────────────

/** Monotone cubic (Fritsch-Carlson), the same function as the other courses. Keys must be strictly sorted. */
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

/** The numbers of the Magma Falls Leap, planar. The lip is where the plateau ends; the face is an eased 29 degree fall. */
export const LEAP = {
  /** Plateau water height, m. */
  topY: 36,
  /** Planar metres from the lip to the end of the lap (the line). */
  lipBeforeLine: 390,
  /** Gradient and rounding of the fall face. */
  faceGradient: 0.55,
  faceEase: 36,
  /** Planar length of the fall face (the foot, where the water is level again, is this far past the lip). */
  faceFoot: 36 / 0.55 + 36,
} as const;

/** Planar distance of the lip (the end of the plateau, the start of the fall face). */
export function leapLipD(): number { return buildCalderaPath().lapPlanar - LEAP.lipBeforeLine; }

/** Heights of the shelf of Geyser Bay, the cavern floor and the caldera basin, m. */
export const HEIGHTS = { shelf: 10, cavernMid: -4, basin: -22, plateau: LEAP.topY } as const;

function yKeys(): Keys {
  const { marks: M, lapPlanar } = buildCalderaPath();
  const at = calderaAt;
  const lip = leapLipD();
  const k: [number, number][] = [];
  // the landing basin, the cape sweep and the first mound: flat sea level
  k.push([0, 0], [at('bayB', 0), 0]);
  // Geyser Bay climbs onto the lava shelf across its second S-bend, then lies flat at +10 for the Great Geyser
  k.push([at('bayB', 0.55), HEIGHTS.shelf * 0.5], [at('bayB', 1), HEIGHTS.shelf], [at('bayC', 1), HEIGHTS.shelf]);
  // Magma Tube Cavern: two steps down, 10 -> -4 at the mouth, -4 -> -22 deep inside, then the basin floor. Each drop is eased
  // over 250 m or more: a flat-ended drop of h metres over L peaks at 6h/L^2 of vertical curvature, and a hull at 150 kt
  // (77 m/s) leaves the water above g / v^2 = 1.7e-3, so 14 m needs L over 220 m and 15 m needs L over 230 m.
  const c = M.cavern;
  const cl = c.d1 - c.d0;
  k.push(
    [c.d0 + cl * 0.02, HEIGHTS.shelf], [c.d0 + cl * 0.33, HEIGHTS.cavernMid], [c.d0 + cl * 0.42, HEIGHTS.cavernMid],
    [c.d0 + cl * 0.8, HEIGHTS.basin + 3], [c.d0 + cl * 0.95, HEIGHTS.basin],
  );
  k.push([M.whirl.d1, HEIGHTS.basin], [M.rim.d0 + (M.rim.d1 - M.rim.d0) * 0.5, HEIGHTS.basin]);
  // the climb out of the caldera: two long climbs of 29 m with a flat between (a flat-ended climb of 29 m over 400 m peaks at
  // 1.1e-3 of vertical curvature, under the 1.7e-3 a 150 kt hull needs to leave the water; the older four terraces of 14 m
  // over 150 m peaked at 3.7e-3 and launched every hull at the top of each step)
  const g = M.gauntA.d0;
  k.push(
    [g - 70, HEIGHTS.basin], [g + 330, HEIGHTS.basin + 29], [g + 420, HEIGHTS.basin + 29], [g + 830, HEIGHTS.plateau],
  );
  // the plateau, then the Magma Falls Leap: a flat run to the lip and an eased fall to sea level
  const face = easedRun(lip, HEIGHTS.plateau, 0, LEAP.faceGradient, LEAP.faceEase);
  k.push([lip - 120, HEIGHTS.plateau], ...face);
  const last = face[face.length - 1]![0];
  if (last > lapPlanar - 20) throw new Error(`caldera main: the Leap face ends at ${last.toFixed(0)}, past the lap (${lapPlanar.toFixed(0)})`);
  k.push([lapPlanar, 0]);
  return k;
}

/** Half width. Wide where boats land or slingshot, narrow in the cavern and between the arches. */
function wKeys(): Keys {
  const { lapPlanar } = buildCalderaPath();
  const at = calderaAt;
  const lip = leapLipD();
  return [
    [0, 46], [90, 44], [at('sweep', 0.2), 40], [at('sweep', 1), 36], [at('bayA', 0.3), 32], [at('mound', 0), 32], [at('mound', 0.5), 30],
    [at('mound', 1), 32], [at('bayB', 0.5), 32], [at('geyser', 0), 34], [at('geyser', 0.5), 36], [at('geyser', 1), 34],
    [at('bayC', 0.8), 30], [at('cavern', 0.04), 26], [at('cavern', 0.15), 24], [at('cavern', 0.35), 25], [at('cavern', 0.55), 23],
    [at('cavern', 0.75), 25], [at('cavern', 0.95), 25], [at('approach', 0.3), 28], [at('approach', 1), 40],
    [at('whirl', 0.08), 44], [at('whirl', 0.92), 44], [at('rim', 0.5), 34], [at('gauntA', 0.1), 28], [at('gauntA', 0.8), 27],
    [at('gauntB', 0.2), 26], [at('gauntB', 0.8), 26], [at('gauntC', 0.3), 27], [at('gauntC', 1), 28],
    [lip - 100, 32], [lip - 45, 40], [lip, 48], [lip + 160, 50], [lapPlanar - 130, 46], [lapPlanar, 46],
  ];
}

function wavesKeys(): Keys {
  const { lapPlanar } = buildCalderaPath();
  const at = calderaAt;
  const lip = leapLipD();
  return [
    [0, 0.3], [at('sweep', 0.5), 0.55], [at('bayA', 0.5), 0.95], [at('mound', 0.5), 0.8], [at('geyser', 0.5), 1.1], [at('bayC', 1), 0.8],
    [at('cavern', 0.1), 0.45], [at('cavern', 0.9), 0.4], [at('whirl', 0.15), 0.6], [at('whirl', 0.85), 0.6], [at('rim', 1), 0.7],
    [at('gauntB', 0.5), 0.75], [lip - 150, 0.35], [lip - 60, 0.2], [lip + 120, 0.2], [lapPlanar, 0.3],
  ];
}

/** Current along the tangent, m/s: the basin's slingshot current builds across the rim and dies out down the climb. */
function flowKeys(): Keys {
  const at = calderaAt;
  return [
    [0, 0], [at('bayA', 0.5), 1.5], [at('cavern', 0.5), 3], [at('approach', 0.5), 3.5], [at('whirl', 0.06), 5], [at('whirl', 0.3), 8],
    [at('whirl', 0.75), 9], [at('whirl', 0.97), 6], [at('rim', 0.8), 3], [at('gauntA', 0.5), 1.5], [at('gauntC', 1), 0],
  ];
}

function depthKeys(): Keys {
  const at = calderaAt;
  return [
    [0, 40], [at('bayA', 0), 30], [at('geyser', 0.5), 22], [at('cavern', 0.1), 9], [at('cavern', 0.9), 12], [at('whirl', 0.1), 60],
    [at('rim', 1), 40], [at('gauntB', 0.5), 18], [at('plateau', 0.3), 16], [leapLipD() + 100, 40],
  ];
}

/** Step keys: the wall kind holds from its distance onward. Soft at the landing basin and the grid, hard everywhere else. */
function wallKeys(): Array<readonly [number, WallKind]> {
  return [[0, 'soft'], [calderaAt('sweep', 0.05), 'hard'], [leapLipD() - 90, 'soft']];
}

const MAX_BANK_DEG = 7;

/**
 * Bank in degrees; positive raises the right side, so a left turn banks positive. It is decoration: it follows the plan's
 * curvature smoothed over 120 m (so it rolls in gently), at 1600 deg per (rad/m) up to MAX_BANK_DEG.
 */
function bankAt(stations: readonly Station[], i: number): number {
  const lo = Math.max(0, i - 6);
  const hi = Math.min(stations.length - 1, i + 6);
  const a = stations[lo]!;
  const b = stations[hi]!;
  const k = (b.heading - a.heading) / Math.max(1e-6, b.d - a.d);
  return Math.max(-MAX_BANK_DEG, Math.min(MAX_BANK_DEG, k * 1100));
}

/** Every envelope of the main loop, exported so a test can check that the keys stay strictly sorted. */
export function calderaEnvelopeKeys(): Record<'y' | 'w' | 'waves' | 'flow' | 'depth' | 'wall', ReadonlyArray<readonly [number, unknown]>> {
  return { y: yKeys(), w: wKeys(), waves: wavesKeys(), flow: flowKeys(), depth: depthKeys(), wall: wallKeys() };
}

// ───────────────────────────── 3. the branch ─────────────────────────────

/** Branch 0 of Caldera: the closed main loop. A fresh object every call (callers may edit it). */
export function buildCalderaMain(): BranchDef {
  const { stations } = buildCalderaPath();
  const points = toPoints(
    stations,
    { w: wKeys(), waves: wavesKeys(), flow: flowKeys(), depth: depthKeys(), wall: wallKeys() },
    { closed: true },
  );
  const y = yKeys();
  points.forEach((p, i) => {
    const st = stations[i]!;
    p.y = Math.round(pchip(y, st.d) * 100) / 100;
    p.bank = Math.round(bankAt(stations, i) * 10) / 10;
  });
  return { name: 'Caldera Abyss', kind: 'main', closed: true, risk: 0, targetSpeedKt: 150, points };
}

/**
 * Planar turtle distance -> real spline arc length, for a spline built from buildCalderaMain() as branch 0 (control point i
 * is station i). Linear between control points, so it is exact at them and within centimetres between.
 */
export function calderaSOfD(spline: TrackSpline): (d: number) => number {
  const { stations, lapPlanar } = buildCalderaPath();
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
