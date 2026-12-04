/**
 * SYNESTHESIA RAPIDS rebuilt as a theme-park ride: the MAIN LOOP only (branch 0). 4866 m, 3 laps, 14 named rides.
 * The hidden routes live in ride/routes.ts, the items in ride/items.ts; this file is the planar turtle program and the
 * attribute envelopes (docs/tracks/synesthesia-ride-design.md, appendix B; the bank and the height of the run into the heart
 * ramp have been changed since, see bankKeys and yKeys).
 *
 * PLAN (heading 0 = north = -Z, + turn = left; the boats start at the origin heading north):
 *   basin 150 | Lotus Lift L90 R145 + L90 R120 | Melt Drop 90 | half-pipe R30 L60 R60 L30 at R108 | corkscrew L540 at R80 |
 *   sky ribbon R28 L56 R28 at R140 | coaster R90, S, R90 at R130 | whale S at R190 | rose window 36 | nave S at R230 |
 *   bell tower L360 at R78 | crypt S at R90 then the 150 m TOMB CORRIDOR | vortex R180 at R127 | light waterfall 80 |
 *   superjump 580 (430 of the shipped run + the 150 m the corridor moved it, so the loop closes exactly).
 *
 * WHY THE 150 m CORRIDOR: without it the vortex exit was only 88 m of straight water before the Ego Lip, and flights
 * landed up to 631 m past the lip, inside the first bend. With it the run-up is the shipped 230 m climb: flights peak 63 m
 * and land 157-412 m past the lip, no tumbles. It is also where secrets G and H come back out. Do not trim it first when
 * the lap is too long (trim one coaster bend instead).
 *
 * AUTHORING CONSTRAINTS (all found by a headless failure; keep them when tuning):
 *  - Envelope keys must stay STRICTLY sorted (pchip divides by the key spacing). tests/ride-main.test.ts checks it.
 *  - easedRun throws when an ease is longer than rise / gradient.
 *  - The drops are gentle on purpose (19, 11, 10 deg): a steeper Melt Drop threw boats up to 36 m into the half-pipe walls.
 *  - Roll a bank in over 150 m or more; a quick roll-in or a sharp crest is a ramp for the whole field.
 *  - No main-line wall is `open`: every way into a hidden route is a one-sided doorway (core/types DoorwayDef).
 *
 * Planar Turtle distance ('d', used by the keys) differs from the spline arc length ('s', used by every item): the
 * lap is 4840 planar and 4866 real. rideSOfD() maps one to the other for a built spline.
 */
import { DEG } from '../../../core/math';
import type { BranchDef, WallKind } from '../../../core/types';
import { Turtle, ramp, toPoints, type Keys, type Station } from '../../layoutKit';
import type { TrackSpline } from '../../TrackSpline';

// ───────────────────────────── 1. the turtle program ─────────────────────────────

/** `['s', metres]` is a straight run, `['a', radius, degrees]` an arc (+ left, - right). */
export type RideOp = readonly ['s', number] | readonly ['a', number, number];

export type RideSegmentName =
  | 'basin' | 'lotusLiftA' | 'lotusLiftB' | 'meltDrop' | 'halfPipe' | 'corkscrew' | 'skyMobius' | 'skyTurnA' | 'skyEast'
  | 'skyTurnB' | 'whale' | 'roseFall' | 'nave' | 'bellLoop' | 'crypt' | 'vortex' | 'lightfall' | 'superjump';

export interface RideSegment { readonly name: RideSegmentName; readonly ops: readonly RideOp[] }

/** Appendix B, verbatim. Straights are sampled every 10 m and arcs every 12 m at most (Turtle.arc maxStep 12). */
export const RIDE_SEGMENTS: readonly RideSegment[] = [
  { name: 'basin', ops: [['s', 150]] },
  { name: 'lotusLiftA', ops: [['a', 145, 90]] },
  { name: 'lotusLiftB', ops: [['a', 120, 90]] },
  { name: 'meltDrop', ops: [['s', 90]] },
  { name: 'halfPipe', ops: [['a', 108, -30], ['a', 108, 60], ['a', 108, -60], ['a', 108, 30]] },
  { name: 'corkscrew', ops: [['a', 80, 540]] },
  { name: 'skyMobius', ops: [['a', 140, -28], ['a', 140, 56], ['a', 140, -28]] },
  { name: 'skyTurnA', ops: [['a', 130, -90]] },
  { name: 'skyEast', ops: [['a', 130, 18], ['a', 130, -36], ['a', 130, 18]] },
  { name: 'skyTurnB', ops: [['a', 130, -90]] },
  { name: 'whale', ops: [['a', 190, 18], ['a', 190, -36], ['a', 190, 18]] },
  { name: 'roseFall', ops: [['s', 36]] },
  { name: 'nave', ops: [['a', 230, -10], ['a', 230, 20], ['a', 230, -10]] },
  { name: 'bellLoop', ops: [['a', 78, 360]] },
  { name: 'crypt', ops: [['a', 90, -35], ['a', 90, 35], ['s', 150]] }, // the last 150 m is the tomb corridor
  { name: 'vortex', ops: [['a', 127.1, -180]] },
  { name: 'lightfall', ops: [['s', 80]] },
  { name: 'superjump', ops: [['s', 580]] }, // 430 + 150: closes the loop exactly
];

/** Planar distance span of one segment. */
export interface RideMark { readonly d0: number; readonly d1: number }
export type RideMarks = Readonly<Record<RideSegmentName, RideMark>>;

export interface RidePath {
  stations: readonly Station[];
  marks: RideMarks;
  /** Planar length of the closed loop (4840 m). */
  lapPlanar: number;
  closure: { dx: number; dz: number; dHeadingDeg: number };
}

let pathMemo: RidePath | null = null;

/** Walk the turtle program. Memoised: the stations are never mutated. */
export function buildRidePath(): RidePath {
  if (pathMemo) return pathMemo;
  const t = new Turtle(0, 0, 0);
  const marks = {} as Record<RideSegmentName, RideMark>;
  for (const seg of RIDE_SEGMENTS) {
    const d0 = t.distance;
    for (const op of seg.ops) {
      if (op[0] === 's') t.straight(op[1], 10);
      else t.arc(op[1], op[2], 12);
    }
    marks[seg.name] = { d0, d1: t.distance };
  }
  pathMemo = { stations: t.stations, marks, lapPlanar: t.distance, closure: t.closureError() };
  return pathMemo;
}

/** The planar distance a fraction f along a segment. */
export function rideAt(name: RideSegmentName, f: number): number {
  const m = buildRidePath().marks[name];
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
 * g is the middle gradient (rise per planar metre), ease the length of each rounded end. Same function as the shipped
 * layout (not exported there): it throws when an ease is longer than rise / g.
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

/** The superjump crest sits 422 planar metres before the line; the 12 degree light-waterfall climb starts 244 m earlier. */
export const RIDE_CREST_PLANAR_BEFORE_LINE = 422;
const CLIMB_DEG = 12;
const CLIMB_RISE = 37; // y 15 to y 52
const CLIMB_EASE = 70;

/** Planar distance of the superjump crest. */
export function rideCrestD(): number { return buildRidePath().lapPlanar - RIDE_CREST_PLANAR_BEFORE_LINE; }
/** Planar distance where the climb to the Ego Lip begins (the vortex exit with the corridor behind it). */
export function rideClimbD(): number { return rideCrestD() - (CLIMB_RISE / Math.tan(CLIMB_DEG * DEG) + CLIMB_EASE); }

function yKeys(): Keys {
  const { marks: M, lapPlanar } = buildRidePath();
  const at = rideAt;
  const climbD = rideClimbD();
  const k: [number, number][] = [];
  // Splashdown lagoon and the Lotus Lift: flat, then 0 -> 36 m (eased run)
  k.push([0, 0], [at('lotusLiftA', 0.08), 0]);
  k.push(...easedRun(at('lotusLiftA', 0.1), 0, 36, 0.132, 80).slice(1));
  // Melt Drop: the plunge from the lift crest, 36 -> 13 (gentle on purpose)
  k.push(
    [at('lotusLiftB', 0.86), 36], [at('lotusLiftB', 0.96), 34.8], [at('meltDrop', 0.15), 29], [at('meltDrop', 0.55), 19.5],
    [at('meltDrop', 0.88), 14.2], [at('meltDrop', 1) + 15, 13.2],
  );
  // Tie-Dye Half-Pipe: rolling flume, high enough that a 22 degree bank keeps the low edge above the sea
  k.push([at('halfPipe', 0.05), 13], [at('halfPipe', 0.45), 12], [at('halfPipe', 0.97), 12]);
  // Jellyfish Corkscrew: one and a half turns, 12 -> 54
  k.push(...easedRun(at('corkscrew', 0.03), 12, 54, 42 / ((M.corkscrew.d1 - M.corkscrew.d0) * 0.95 - 100), 100).slice(1));
  // Mobius Sky Ribbon and the Skywhale Coaster: two rolling hills
  k.push(
    [at('skyMobius', 0.15), 54], [at('skyMobius', 0.7), 58], [at('skyTurnA', 0.5), 50], [at('skyEast', 0.5), 56],
  );
  // Swallowed: into the mouth, slide down the gullet, belly lagoon, blowhole lip, fall to the rose window, the nave.
  // The fall into the whale starts early and rolls in over 50 m, with no shelf and sharp lip in front of it: the old
  // profile (flat at 52 up to the jaws, then 9 m down in 60 m) threw fast boats clean over the heart ramp
  // (tests/synesthesia-ramps.test.ts).
  k.push(
    [at('skyTurnB', 0.8), 50.4], [at('skyTurnB', 0.9), 49.4], [at('skyTurnB', 0.975), 48.2], [at('whale', 0.035), 46.1],
    [at('whale', 0.085), 43.8], [at('whale', 0.14), 42.5], [at('whale', 0.21), 41.8], [at('whale', 0.3), 41.5],
    [at('whale', 0.55), 40], [at('whale', 0.86), 40], [at('roseFall', 0.2), 37], [at('nave', 0.12), 30.4],
  );
  k.push([at('nave', 0.9), 30]);
  // Bell Tower Helix: 360 degrees down to +5, under its own entry
  k.push(...easedRun(at('bellLoop', 0.02), 30, 5, 25 / ((M.bellLoop.d1 - M.bellLoop.d0) * 0.97 - 80), 80).slice(1));
  k.push([at('crypt', 0.9), 4], [at('vortex', 0.15), 4]);
  // Kaleidoscope Vortex rises to +15, then the shipped light waterfall, crest, fall face and splashdown
  k.push([climbD - 14, 14.6]);
  const climb = easedRun(climbD, 15, 52, Math.tan(CLIMB_DEG * DEG), CLIMB_EASE);
  k.push(...climb);
  const top = climb[climb.length - 1]![0];
  k.push([top + 6, 51.9]);
  k.push(...easedRun(top + 14, 51.8, 0, 0.7, 34).slice(1));
  k.push([lapPlanar, 0]);
  return k;
}

/** Half width. (A later part may widen the corridor, e.g. add [at('crypt', 0.75), 28], for the two routes that merge there.) */
function wKeys(): Keys {
  const { lapPlanar } = buildRidePath();
  const at = rideAt;
  const top = rideCrestD();
  return [
    [0, 40], [90, 34], [at('lotusLiftA', 0.2), 27], [at('lotusLiftB', 0.9), 26], [at('meltDrop', 0.5), 26],
    [at('halfPipe', 0.1), 24], [at('halfPipe', 0.9), 24], [at('corkscrew', 0.1), 25], [at('corkscrew', 0.9), 25],
    [at('skyMobius', 0.2), 26], [at('skyTurnA', 0.5), 30], [at('skyEast', 0.8), 26], [at('skyTurnB', 0.6), 30],
    [at('whale', 0.1), 27], [at('whale', 0.4), 38], [at('whale', 0.62), 38], [at('whale', 0.84), 24],
    [at('roseFall', 0.5), 28], [at('nave', 0.2), 28], [at('nave', 0.85), 24],
    [at('bellLoop', 0.1), 25], [at('bellLoop', 0.9), 25], [at('crypt', 0.5), 22], [at('vortex', 0.15), 24],
    [at('vortex', 0.85), 24], [top, 24], [top + 70, 32], [lapPlanar - 160, 38], [lapPlanar, 40],
  ];
}

/** Bank in degrees; positive raises the right side, so a left turn banks positive. Never above 22. */
function bankKeys(): Keys {
  const { lapPlanar } = buildRidePath();
  const at = rideAt;
  return [
    [0, 0], [at('lotusLiftA', 0.15), 0], [at('lotusLiftA', 0.75), 12], [at('lotusLiftB', 0.55), 12], [at('lotusLiftB', 0.98), 0],
    [at('meltDrop', 0.98), 0],
    [at('halfPipe', 0.125), -18], [at('halfPipe', 0.375), 22], [at('halfPipe', 0.625), -22], [at('halfPipe', 0.875), 18],
    [at('halfPipe', 1), 6], [at('corkscrew', 0.25), 22], [at('corkscrew', 0.78), 22], [at('corkscrew', 1), 0],
    [at('skyMobius', 0.17), -8], [at('skyMobius', 0.5), 10], [at('skyMobius', 0.83), -8],
    [at('skyTurnA', 0.5), -18], [at('skyEast', 0.2), 8], [at('skyEast', 0.5), -10], [at('skyEast', 0.82), 8],
    // The run into the heart ramp, on the right of the whale's mouth: one slow roll-out. -18 degrees here, rolled back to
    // flat in 100 m and on to +8, lifted the water 8 m on that side and dropped it 15 m again: a crest that threw one
    // fast boat in four clean over the ramp (tests/synesthesia-ramps.test.ts).
    [at('skyTurnB', 0.24), -14], [at('skyTurnB', 0.53), -10], [at('whale', 0.02), -7], [at('whale', 0.27), -5],
    [at('whale', 0.52), -3], [at('whale', 0.75), 0], [at('nave', 0.15), 0],
    [at('nave', 0.5), 8], [at('nave', 0.85), 0], [at('bellLoop', 0.3), 14], [at('bellLoop', 0.65), 10], [at('bellLoop', 0.9), 0],
    [at('vortex', 0.1), 0], [at('vortex', 0.4), 12], [at('vortex', 0.65), 14], [at('vortex', 0.9), 0], [lapPlanar, 0],
  ];
}

function wavesKeys(): Keys {
  const { lapPlanar } = buildRidePath();
  const at = rideAt;
  const crest = rideCrestD();
  return [
    [0, 0.35], [at('lotusLiftA', 0.3), 0.25], [at('meltDrop', 0.2), 0.3], [at('halfPipe', 0.3), 0.45], [at('corkscrew', 0.1), 0.2],
    [at('skyMobius', 0.5), 0.28], [at('whale', 0.4), 0.35], [at('nave', 0.5), 0.25], [at('bellLoop', 0.3), 0.15],
    [at('vortex', 0.4), 0.1], [crest, 0.05], [crest + 120, 0.2], [lapPlanar, 0.35],
  ];
}

/** Step keys: the wall kind holds from its distance onward. Soft start, hard lift to corkscrew, soft sky, hard whale to the lip. */
function wallKeys(): Array<readonly [number, WallKind]> {
  const at = rideAt;
  return [[0, 'soft'], [at('lotusLiftA', 0.1), 'hard'], [at('skyMobius', 0.05), 'soft'], [at('whale', 0.02), 'hard'], [rideCrestD() + 80, 'soft']];
}

/** Every envelope of the main loop, exported so a test can check that the keys stay strictly sorted. */
export function rideEnvelopeKeys(): Record<'y' | 'w' | 'bank' | 'waves' | 'wall', ReadonlyArray<readonly [number, unknown]>> {
  return { y: yKeys(), w: wKeys(), bank: bankKeys(), waves: wavesKeys(), wall: wallKeys() };
}

// ───────────────────────────── 3. the branch ─────────────────────────────

/** Branch 0 of the ride: the closed 4866 m main loop. A fresh object every call (callers may edit it). */
export function buildRideMain(): BranchDef {
  const { stations } = buildRidePath();
  const points = toPoints(
    stations,
    { w: wKeys(), waves: wavesKeys(), wall: wallKeys(), depth: [[0, 12]] },
    { closed: true },
  );
  const y = yKeys();
  const bank = bankKeys();
  points.forEach((p, i) => {
    p.y = Math.round(pchip(y, stations[i]!.d) * 100) / 100;
    p.bank = Math.round(ramp(bank, stations[i]!.d) * 10) / 10;
  });
  return { name: 'Synesthesia Rapids', kind: 'main', closed: true, risk: 0, targetSpeedKt: 140, points };
}

/**
 * Planar turtle distance -> real spline arc length, for a spline built from buildRideMain() as branch 0 (control point i
 * is station i). Linear between control points, so it is exact at them and within centimetres between.
 */
export function rideSOfD(spline: TrackSpline): (d: number) => number {
  const { stations, lapPlanar } = buildRidePath();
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
