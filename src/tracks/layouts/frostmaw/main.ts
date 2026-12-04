/**
 * FROSTMAW FJORD: the MAIN LOOP only (branch 0). A 4.9 km counter-clockwise lap of twelve named stretches, 3 laps.
 * The hidden routes live in frostmaw/routes.ts, the items in frostmaw/items.ts, the named places in frostmaw/landmarks.ts;
 * this file is the planar turtle program and the attribute envelopes. docs/tracks/frostmaw-layout.md explains the design.
 *
 * PLAN (heading 0 = north = -Z, + turn = left; the boats start at the origin heading north; the lap turns LEFT four times):
 *   start run 80 | HARBOR MOUTH L40 R80 L40 at R150 | SHELF corner L90 at R150 | BLUE GORGE R50 L100 R50 at R120 |
 *   GLACIER corner L90 at R150 | TERRACE STEPS R40 L80 R40 at R150 | ICEBREAKER STRAIT 470 straight | cave mouth 30 |
 *   AURORA CAVERN spiral R360 at R90 (a full circle that passes UNDER its own entry) | cave exit 30 | BAY corner L90 at R150 |
 *   SKERRY BAY L30 R60 L30 at R200 | MELTWATER CASCADE L180 at R80, 50, R180 at R80 | the glide home: a solved straight, a
 *   solved closing left arc (R150) and a solved straight, so the lap closes to the centimetre.
 *
 * WHY THIS SHAPE. The first plan was a rectangle of long straights, which is exactly what the owner did not want. This one
 * has no straight over 300 m except the Strait (a deliberate set piece, 470 m authored, about 390 m measured): every
 * other stretch is bends, S-bends, a spiral or a hairpin pair. The left corners are all R150 and the S-bends R120-R200, so
 * the whole lap reads as a technical fjord with a long vista in the middle.
 *
 * VERTICAL PLAN. Sea level at the harbor, a 42 m climb up the fjord wall (the Shelf and the Gorge), two 8 m terrace drops
 * to the Strait at 26 m, a 24 m spiral drop through the cavern to 2 m, a 14 m rise across the bay and a 16 m cascade back to
 * sea level. Every slope is under 7 degrees except where noted, which keeps every crest glued to the water (the physics
 * limit is 17 degrees on a 100 m ease; check with Overdrive before steepening anything).
 *
 * AUTHORING CONSTRAINTS (all found by a headless failure on the ride; keep them when tuning):
 *  - Envelope keys must stay STRICTLY sorted (pchip divides by the key spacing). tests/frostmaw-layout.test.ts checks it.
 *  - easedRun throws when an ease is longer than rise / gradient.
 *  - Roll a bank in over 150 m or more; a quick roll-in or a sharp crest is a ramp for the whole field.
 *  - No main-line wall is `open`: every way into a hidden route is a one-sided doorway (core/types DoorwayDef).
 *  - The cavern spiral must drop at least 20 m per turn: the entry and the exit pass through the same plan point, and the
 *    layout test wants 18 m between stacked main channels once the course has secrets.
 *
 * Planar Turtle distance ('d', used by the keys) differs from the spline arc length ('s', used by every item):
 * frostSOfD() maps one to the other for a built spline.
 */
import type { BranchDef, WallKind } from '../../../core/types';
import { Turtle, ramp, toPoints, type Keys, type Station } from '../../layoutKit';
import type { TrackSpline } from '../../TrackSpline';

// ───────────────────────────── 1. the turtle program ─────────────────────────────

/**
 * `['s', metres]` is a straight run, `['a', radius, degrees]` an arc (+ left, - right). The three closing pieces are solved
 * when the path is built: `sA` and `sB` are straights whose lengths make the end of the loop land on the start, `close` is
 * the arc between them (its angle is whatever makes the total turning zero).
 */
export type FrostOp =
  | readonly ['s', number]
  | readonly ['a', number, number]
  | readonly ['sA']
  | readonly ['sB']
  | readonly ['close', number];

export type FrostSegmentName =
  | 'startRun' | 'harbor' | 'shelf' | 'gorge' | 'glacier' | 'terraces' | 'strait' | 'caveMouth' | 'spiral' | 'caveExit'
  | 'bendBay' | 'bay' | 'cascade' | 'glideA' | 'glideTurn' | 'glideB';

export interface FrostSegment { readonly name: FrostSegmentName; readonly ops: readonly FrostOp[] }

export const FROST_SEGMENTS: readonly FrostSegment[] = [
  { name: 'startRun', ops: [['s', 80]] },
  { name: 'harbor', ops: [['a', 150, 40], ['a', 150, -80], ['a', 150, 40], ['s', 20]] },
  { name: 'shelf', ops: [['a', 150, 90]] },
  { name: 'gorge', ops: [['s', 40], ['a', 120, -50], ['a', 120, 100], ['a', 120, -50], ['s', 40]] },
  { name: 'glacier', ops: [['a', 150, 90]] },
  { name: 'terraces', ops: [['s', 60], ['a', 150, -40], ['a', 150, 80], ['a', 150, -40], ['s', 40]] },
  { name: 'strait', ops: [['s', 40], ['s', 400], ['s', 30]] },
  { name: 'caveMouth', ops: [['s', 30]] },
  { name: 'spiral', ops: [['a', 90, -360]] },
  { name: 'caveExit', ops: [['s', 30]] },
  { name: 'bendBay', ops: [['a', 150, 90]] },
  { name: 'bay', ops: [['a', 200, 30], ['a', 200, -60], ['a', 200, 30]] },
  { name: 'cascade', ops: [['a', 80, 180], ['s', 50], ['a', 80, -180], ['s', 30]] },
  { name: 'glideA', ops: [['sA']] },
  { name: 'glideTurn', ops: [['close', 150]] },
  { name: 'glideB', ops: [['sB']] },
];

/** Planar distance span of one segment. */
export interface FrostMark { readonly d0: number; readonly d1: number }
export type FrostMarks = Readonly<Record<FrostSegmentName, FrostMark>>;

export interface FrostPath {
  stations: readonly Station[];
  marks: FrostMarks;
  /** Planar length of the closed loop. */
  lapPlanar: number;
  closure: { dx: number; dz: number; dHeadingDeg: number };
  /** The solved closing pieces: two straights (m) and the closing arc (degrees). */
  closers: { a: number; b: number; angleDeg: number };
}

function walk(lenA: number, lenB: number, closeDeg: number): { t: Turtle; marks: Record<string, FrostMark>; hA: number; hB: number } {
  const t = new Turtle(0, 0, 0);
  const marks: Record<string, FrostMark> = {};
  let hA = 0;
  let hB = 0;
  for (const seg of FROST_SEGMENTS) {
    const d0 = t.distance;
    for (const op of seg.ops) {
      if (op[0] === 's') t.straight(op[1], 10);
      else if (op[0] === 'a') t.arc(op[1], op[2], 12);
      else if (op[0] === 'sA') { hA = t.heading; t.straight(Math.max(lenA, 1e-6), 10); }
      else if (op[0] === 'sB') { hB = t.heading; t.straight(Math.max(lenB, 1e-6), 10); }
      else t.arc(op[1], closeDeg, 12);
    }
    marks[seg.name] = { d0, d1: t.distance };
  }
  return { t, marks, hA, hB };
}

let pathMemo: FrostPath | null = null;

/** Walk the turtle program and solve the closing pieces. Memoised: the stations are never mutated. */
export function buildFrostPath(): FrostPath {
  if (pathMemo) return pathMemo;
  let turning = 0;
  for (const seg of FROST_SEGMENTS) for (const op of seg.ops) if (op[0] === 'a') turning += op[2];
  const angleDeg = -turning; // net turning of the whole lap is zero: four left corners, one right spiral
  const r0 = walk(0, 0, angleDeg);
  // the two straights point along headings hA and hB (not parallel); solve end0 + a*fA + b*fB = start
  const fA = [-Math.sin(r0.hA), -Math.cos(r0.hA)] as const;
  const fB = [-Math.sin(r0.hB), -Math.cos(r0.hB)] as const;
  const det = fA[0] * fB[1] - fB[0] * fA[1];
  const ex = -r0.t.x;
  const ez = -r0.t.z;
  const a = (ex * fB[1] - fB[0] * ez) / det;
  const b = (fA[0] * ez - ex * fA[1]) / det;
  const r = walk(a, b, angleDeg);
  pathMemo = {
    stations: r.t.stations,
    marks: r.marks as FrostMarks,
    lapPlanar: r.t.distance,
    closure: r.t.closureError(),
    closers: { a, b, angleDeg },
  };
  return pathMemo;
}

/** The planar distance a fraction f along a segment. */
export function frostAt(name: FrostSegmentName, f: number): number {
  const m = buildFrostPath().marks[name];
  return m.d0 + (m.d1 - m.d0) * f;
}

// ───────────────────────────── 2. attribute envelopes ─────────────────────────────

/** Monotone cubic (Fritsch-Carlson), the same function as layouts/synesthesia.ts and solaris.ts. */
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
 * A climb or fall with a constant-gradient middle and parabolic ends, sampled about every 10 m into elevation keys.
 * g is the middle gradient (rise per planar metre), ease the length of each rounded end. It throws when an ease is longer
 * than rise / g.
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

/** The heights the plan quotes, m above the harbor's sea level. */
export const FROST_Y = {
  harbor: 0, fjord: 42, terraceA: 34, strait: 26, caveFloor: 2, bayTop: 16, home: 0,
} as const;

function yKeys(): Keys {
  const { lapPlanar } = buildFrostPath();
  const at = frostAt;
  const k: [number, number][] = [];
  // Harbor Mouth: sea level. The Shelf and the Gorge climb the fjord wall, 0 -> 42 (eased run)
  k.push([0, FROST_Y.harbor], [at('shelf', 0.12), FROST_Y.harbor]);
  k.push(...easedRun(at('shelf', 0.15), FROST_Y.harbor, FROST_Y.fjord, 0.11, 60).slice(1));
  // the Gorge swells over a low crest, then settles into the Glacier corner
  k.push([at('gorge', 0.62), 42], [at('gorge', 0.82), 44.5], [at('glacier', 0.35), 43], [at('glacier', 0.95), 42]);
  // Terrace Steps: two 8 m drops with a flat terrace between them
  const t = at('terraces', 0);
  k.push(...easedRun(t + 10, 42, FROST_Y.terraceA, 0.12, 25));
  k.push(...easedRun(t + 152, FROST_Y.terraceA, FROST_Y.strait, 0.12, 25).slice(1));
  // Icebreaker Strait: a flat shelf of water, 26 m up
  k.push([at('strait', 0.2), FROST_Y.strait], [at('caveMouth', 1), FROST_Y.strait]);
  // Aurora Cavern: one full turn down 24 m, under its own entry
  const spLen = buildFrostPath().marks.spiral.d1 - buildFrostPath().marks.spiral.d0;
  k.push(...easedRun(at('spiral', 0.02), FROST_Y.strait, FROST_Y.caveFloor, 24 / (spLen * 0.95 - 80), 80).slice(1));
  k.push([at('caveExit', 1), FROST_Y.caveFloor], [at('bendBay', 0.5), FROST_Y.caveFloor]);
  // Skerry Bay rises 14 m over its sweeps; the Meltwater Cascade then falls 16 m in two hairpins
  k.push(...easedRun(at('bay', 0.15), FROST_Y.caveFloor, FROST_Y.bayTop, 0.06, 40).slice(1));
  k.push([at('cascade', 0.02), FROST_Y.bayTop]);
  k.push(...easedRun(at('cascade', 0.04), FROST_Y.bayTop, FROST_Y.home, 16 / 440, 60).slice(1));
  k.push([lapPlanar, FROST_Y.home]);
  return k;
}

/** Half width. Narrow in the gorge and the cavern, wide in the harbor, the strait and the bay. */
function wKeys(): Keys {
  const { lapPlanar } = buildFrostPath();
  const at = frostAt;
  return [
    [0, 38], [80, 36], [at('harbor', 0.5), 34], [at('harbor', 1), 32], [at('shelf', 0.5), 30],
    [at('gorge', 0.1), 26], [at('gorge', 0.5), 22], [at('gorge', 0.9), 25], [at('glacier', 0.15), 28], [at('glacier', 0.5), 32],
    [at('terraces', 0.2), 29], [at('terraces', 0.8), 30], [at('strait', 0.1), 32], [at('strait', 0.5), 36], [at('strait', 0.9), 32],
    [at('caveMouth', 1), 26], [at('spiral', 0.1), 24], [at('spiral', 0.9), 24], [at('caveExit', 1), 28],
    [at('bendBay', 0.5), 32], [at('bay', 0.5), 38], [at('bay', 1), 34], [at('cascade', 0.05), 27], [at('cascade', 0.5), 26],
    [at('cascade', 0.95), 27], [at('glideA', 0.5), 32], [at('glideTurn', 0.5), 36], [lapPlanar, 38],
  ];
}

/** Bank in degrees; positive raises the right side, so a left turn banks positive. Never above 20 here. */
function bankKeys(): Keys {
  const { lapPlanar } = buildFrostPath();
  const at = frostAt;
  return [
    [0, 0], [at('harbor', 0.1), 0], [at('harbor', 0.22), 8], [at('harbor', 0.5), -9], [at('harbor', 0.78), 8], [at('harbor', 0.95), 0],
    [at('shelf', 0.2), 0], [at('shelf', 0.5), 14], [at('shelf', 0.9), 0],
    [at('gorge', 0.2), -10], [at('gorge', 0.5), 16], [at('gorge', 0.8), -10], [at('gorge', 1), 0],
    [at('glacier', 0.15), 0], [at('glacier', 0.5), 14], [at('glacier', 0.9), 0],
    [at('terraces', 0.25), -7], [at('terraces', 0.5), 11], [at('terraces', 0.75), -7], [at('terraces', 0.95), 0],
    [at('caveMouth', 1), 0], [at('spiral', 0.2), -16], [at('spiral', 0.8), -16], [at('spiral', 1), 0],
    // the bay bend is flat: the vault's feeder ramp stands on its inside, and a banked left there is a 4.5 m dip under that lane
    // (a hull at 100 kt dived into it, came up under the deck and never took the ramp)
    [at('bendBay', 0.2), 0], [at('bendBay', 0.9), 0],
    [at('bay', 0.18), 7], [at('bay', 0.5), -8], [at('bay', 0.82), 7], [at('bay', 1), 0],
    [at('cascade', 0.12), 15], [at('cascade', 0.28), 15], [at('cascade', 0.4), 0], [at('cascade', 0.55), 0],
    [at('cascade', 0.62), -15], [at('cascade', 0.78), -15], [at('cascade', 0.92), 0],
    [at('glideTurn', 0.2), 0], [at('glideTurn', 0.5), 13], [at('glideTurn', 0.85), 0], [lapPlanar, 0],
  ];
}

function wavesKeys(): Keys {
  const { lapPlanar } = buildFrostPath();
  const at = frostAt;
  return [
    [0, 0.4], [at('harbor', 0.5), 0.55], [at('shelf', 0.5), 0.35], [at('gorge', 0.5), 0.25], [at('glacier', 0.5), 0.3],
    [at('terraces', 0.5), 0.3], [at('strait', 0.3), 0.55], [at('strait', 0.8), 0.5], [at('caveMouth', 1), 0.2],
    [at('spiral', 0.5), 0.12], [at('caveExit', 1), 0.2], [at('bay', 0.5), 0.5], [at('cascade', 0.5), 0.3],
    [at('glideA', 0.5), 0.35], [lapPlanar, 0.4],
  ];
}

/** Step keys: the wall kind holds from its distance onward. Soft buoy lines in the open water, hard ice and rock elsewhere. */
function wallKeys(): Array<readonly [number, WallKind]> {
  const at = frostAt;
  return [
    [0, 'soft'], [at('shelf', 0.1), 'hard'], [at('strait', 0.05), 'soft'], [at('caveMouth', 0), 'hard'],
    [at('bendBay', 0.5), 'soft'], [at('cascade', 0), 'hard'], [at('glideA', 0), 'soft'],
  ];
}

/**
 * The seabed. 14 m everywhere except over the cavern's entry pass: the spiral crosses UNDER its own entry with an 18 m gap, and
 * the lower pass's roof (tunnel height plus skin) would otherwise stand inside the water of the upper channel. The upper pass
 * is shallow there (4 m, eased over 40 m each way), so the lower roof stays below the upper seabed.
 */
function depthKeys(): Keys {
  return [[0, 14], [2370, 14], [2410, 4], [2575, 4], [2620, 14]];
}

/** Every envelope of the main loop, exported so a test can check that the keys stay strictly sorted. */
export function frostEnvelopeKeys(): Record<'y' | 'w' | 'bank' | 'waves' | 'wall', ReadonlyArray<readonly [number, unknown]>> {
  return { y: yKeys(), w: wKeys(), bank: bankKeys(), waves: wavesKeys(), wall: wallKeys() };
}

// ───────────────────────────── 3. the branch ─────────────────────────────

/** Branch 0 of Frostmaw: the closed main loop. A fresh object every call (callers may edit it). */
export function buildFrostmawMain(): BranchDef {
  const { stations } = buildFrostPath();
  const points = toPoints(
    stations,
    { w: wKeys(), waves: wavesKeys(), wall: wallKeys(), depth: depthKeys() },
    { closed: true },
  );
  const y = yKeys();
  const bank = bankKeys();
  points.forEach((p, i) => {
    p.y = Math.round(pchip(y, stations[i]!.d) * 100) / 100;
    p.bank = Math.round(ramp(bank, stations[i]!.d) * 10) / 10;
  });
  return { name: 'Frostmaw Fjord', kind: 'main', closed: true, risk: 0, targetSpeedKt: 120, points };
}

/**
 * Planar turtle distance -> real spline arc length, for a spline built from buildFrostmawMain() as branch 0 (control point i
 * is station i). Linear between control points, so it is exact at them and within centimetres between.
 */
export function frostSOfD(spline: TrackSpline): (d: number) => number {
  const { stations, lapPlanar } = buildFrostPath();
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
