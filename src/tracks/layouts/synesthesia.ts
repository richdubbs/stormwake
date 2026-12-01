/**
 * SYNESTHESIA RAPIDS (track 6). 5160 m lap, 3 laps. Authored with the layoutKit Turtle + attribute envelopes.
 * Long form, measurements and the reasons behind the numbers: docs/tracks/synesthesia-layout.md.
 *
 * PLAN (heading 0 = north = -Z, + turn = left; the boats start at the origin): a basin straight north, the banked
 * Tie-Dye Bend, three spillway steps, the Ascension jet climb to +50 m, a sky lagoon and an S ribbon at +48..54 m,
 * a 48 m water slide into the cathedral, the south leg at +15 m with the Kaleidoscope Vortex, a 12 degree climb to
 * +52 m and the Ego-Death Superjump that splashes down in the start basin.
 *
 * BRANCHES: 0 main loop | 1 Lotus Slipstream (alt, inside the Tie-Dye Bend) | 2 Whale Throat (shortcut, boost, a
 * sky tube beside the S ribbon, entered over the Breach ramp) | 3 Mirror Aisle (alt, inside the Rose Window).
 *
 * AUTHORING CONSTRAINTS. Each one was found by a headless failure; keep them when tuning.
 *  - Envelope keys must stay STRICTLY sorted (pchip divides by the key spacing). tests/synesthesia-layout checks it.
 *  - The sky lagoon and the third sky arc (planar 2345-2860) stay unbanked.
 *  - The Whale Throat chute keeps climbing about 1 %.
 *  - Both alt mouths start at the main channel edge, that edge is 'open' (Lotus s94-214, Aisle s2730-2881), and
 *    each route leaves it at an angle (see the alt rows).
 *  - Keep s2730-2881 open. Closing it dropped AI use of the Mirror Aisle to zero. Scenery owes it a skirt or apron
 *    down to the sea (SYNESTHESIA_SECTORS.aisleApron), because the water there is 2-6 m above it.
 *  - No other main-line node higher than sea level + 6 m may be 'open' (a boat could sit on nothing).
 *  - No obstacles inside the soft-landing zones, and keep arch legs off the full banking.
 *  - No extra ramp on the sky straight (it threw the AI off the ribbon).
 *  - Keep the 2.4 m Ego Lip. Lips of 0.5-1.0 m split the superjump into two different flight lengths.
 *  - Nothing steeper than 28 degrees of bank has been raced.
 *  - Roll a bank in over 150 m or more, and end climbs and falls with long rounded ends. On a 50-130 m wide channel a
 *    quick roll-in or a sharp crest is a ramp: it threw the field 10-40 m into the air and into the walls.
 *  - Keep each rounded end of an eased run no longer than rise / gradient (easedRun throws otherwise).
 *
 * Planar Turtle distance ('planar', used by the envelope keys and the alt rows) and spline arc length ('s', used by
 * every item) differ by the vertical component, up to about 38 m at the end of the lap.
 *
 *  - The beat swell is flattened (BEAT_SWELL_CALM_S) from the vortex exit over the Ego Lip. With the swell under it a
 *    hull sometimes slid up the lip's deck and only hopped: 89 of 144 headless superjumps flew, against 144 of 144
 *    with these calm spots.
 *
 * Sim code reads only plain data from here.
 */
import { DEG } from '../../core/math';
import type {
  BoosterDef, BranchDef, CatastropheDef, CheckpointDef, CurtainDef, DestructibleDef, HazardDef, LandingZone, ObstacleDef,
  PickupDef, PortalDef, RampDef, RingDef, SplinePoint, TrackLayout, TripSpec, TunnelDef, WallKind, WaveSetSpec,
  ZoneDef,
} from '../../core/types';
import type { BeatSwellSpec } from '../../water/AnalyticalWaves';
import { Turtle, poseAt, ramp, rightOf, toPoints, type Keys, type Station } from '../layoutKit';

// ───────────────────────────── 0. this course's shapes of the shared types ─────────────────────────────

export type SynesthesiaRampDef = RampDef;
export type SynesthesiaWaveSpec = WaveSetSpec & { beatSwell: BeatSwellSpec };

/** A TrackLayout that always has its trip data and soft landing zones. */
export interface SynesthesiaLayout extends TrackLayout {
  trip: TripSpec;
  landingZones: LandingZone[];
}

// ───────────────────────────── 1. main loop plan (planar turtle distance d) ─────────────────────────────

/** Corner radius of the four right-angle turns, the sky S radius and its half angle, and the straight lengths. */
const R = 225;
const RS = 220;
const SKY_DEG = 52;
const NORTH_STRAIGHT = 680;
const SOUTH_STRAIGHT = 680;
const BASIN = 300;
const SKY_LEAD = 80;
const SKY_TAIL = 350;
const SKY_CHORD = 4 * RS * Math.sin(SKY_DEG * DEG);
/** Length of the closing straight. Computed, so the loop closes exactly. */
const HOME_STRAIGHT = SKY_CHORD + SKY_LEAD + SKY_TAIL - BASIN;

export type SynesthesiaMark =
  | 'lotusIn' | 'ne0' | 'ne1' | 'hold1' | 'spill1' | 'nw0' | 'nw1' | 'p1' | 's1' | 's2' | 's3'
  | 'sw0' | 'sw1' | 'se0' | 'se1' | 'end';
type Marks = Record<SynesthesiaMark, number>;

/** The closed main path as turtle stations, plus the planar distance of every named point on it. */
export function buildSynesthesiaMainPath(): {
  stations: Station[]; marks: Marks; closure: { dx: number; dz: number; dHeadingDeg: number };
} {
  const t = new Turtle(0, 0, 0);
  const marks = {} as Marks;
  const mark = (n: SynesthesiaMark): void => { marks[n] = t.distance; };
  t.straight(130, 10); mark('lotusIn');
  t.straight(BASIN - 130, 10); mark('ne0');
  t.arc(R, 90, 20); mark('ne1'); // Tie-Dye Bend
  t.straight(80, 10); mark('hold1');
  t.straight(130, 5); mark('spill1'); // three spillway steps
  t.straight(NORTH_STRAIGHT - 210, 10); mark('nw0'); // First Drop bass ramp
  t.arc(R, 90, 20); mark('nw1'); // Ascension
  t.straight(SKY_LEAD, 10); mark('p1'); // sky lagoon
  t.arc(RS, -SKY_DEG, 20); mark('s1');
  t.arc(RS, 2 * SKY_DEG, 20); mark('s2');
  t.arc(RS, -SKY_DEG, 20); mark('s3');
  t.straight(SKY_TAIL, 8); mark('sw0'); // The Fall
  t.arc(R, 90, 20); mark('sw1'); // Rose Window corner
  t.straight(SOUTH_STRAIGHT, 10); mark('se0'); // nave, Organ ramp
  t.arc(R, 90, 20); mark('se1'); // Kaleidoscope Vortex
  t.straight(HOME_STRAIGHT, 8); mark('end'); // light waterfall, Ego Lip, splashdown
  return { stations: t.stations, marks, closure: t.closureError() };
}

// ───────────────────────────── 2. attribute envelopes ─────────────────────────────

/** Monotone cubic (Fritsch-Carlson), the same function as layouts/solaris.ts: never overshoots, flat on equal keys. */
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
 * g is the middle gradient (rise per planar metre), ease the length of each rounded end.
 */
function easedRun(d0: number, y0: number, y1: number, g: number, ease: number): [number, number][] {
  const rise = Math.abs(y1 - y0);
  const sign = Math.sign(y1 - y0);
  // two ends longer than this would overlap and leave a step in the water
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

/**
 * The 12 degree light-waterfall climb up to the Ego Lip. Its start keeps the crest at real s 4630, 18 m past the foot
 * of the lip: the superjump depends on that distance.
 */
const egoClimb = (M: Marks): [number, number][] => easedRun(M.se1 + 65, 15, 52, Math.tan(12 * DEG), 70);
/** Planar distance of the superjump crest. */
function crestD(M: Marks): number {
  const climb = egoClimb(M);
  return climb[climb.length - 1]![0];
}

function yKeys(M: Marks): Keys {
  const keys: [number, number][] = [];
  // basin, then the Tie-Dye Bend lifts to +15.5 while it banks (inner edge stays just above the sea). The lift and the
  // bank roll-in are spread over about 190 m: packed into 100 m they threw hulls 15-20 m into the air.
  keys.push([0, 0], [M.ne0 - 110, 0], [M.ne0 - 60, 2.6], [M.ne0 + 20, 12.4], [M.ne0 + 80, 15.5], [M.hold1, 15.5]);
  // three 5 m spillway steps
  const h = M.hold1;
  keys.push(
    [h + 12, 15.5], [h + 26, 10.3], [h + 52, 10.3], [h + 66, 5.1], [h + 92, 5.1], [h + 106, 0], [M.nw0 - 100, 0],
  );
  // Ascension (long rounded ends, so the jets do not fling hulls off its crest), sky lagoon, sky ribbon
  keys.push(...easedRun(M.nw0 - 100, 0, 50, 0.31, 140).slice(1));
  keys.push([M.p1 + 300, 50], [M.s1 + 200, 53], [M.s2 - 40, 48], [M.s3 - 54, 50]);
  // The Fall, rolled over gently so that it is a water slide and not a ramp, then the cathedral floor
  keys.push(...easedRun(M.s3 - 40, 50, 2, 0.44, 105));
  keys.push([M.sw0 - 126, 2], [M.sw0 - 55, 5.6], [M.sw0 + 75, 14], [M.sw0 + 140, 15], [M.se1 + 55, 15]);
  // light waterfall, crest, the fall face and the splashdown
  keys.push(...egoClimb(M));
  const top = crestD(M);
  keys.push([top + 6, 51.9]);
  keys.push(...easedRun(top + 14, 51.8, 0, 0.7, 34).slice(1));
  keys.push([M.end, 0]);
  return keys;
}

/** Half width. */
function wKeys(M: Marks): Keys {
  const top = crestD(M);
  return [
    [0, 42], [95, 34], [130, 30], [215, 29], [M.ne0, 28], [M.ne1, 28], [M.hold1, 27], [M.spill1, 26], [M.nw0, 26],
    [M.nw1 - 150, 26], [M.nw1 - 20, 56], [M.p1, 57], [M.p1 + 160, 57], [M.p1 + 260, 36], [M.s2 - 80, 40],
    // the sky river narrows slowly through The Fall: hulls drift wide off the flat third arc
    [M.s3 - 190, 64], [M.s3 - 60, 60], [M.s3 + 90, 46], [M.sw0 - 170, 36], [M.sw0 - 60, 27], [M.sw1, 27],
    [M.sw1 + 285, 27], [M.sw1 + 500, 28], [M.sw1 + 590, 26], [M.se1, 26], [M.se1 + 80, 24],
    [top, 24], [top + 70, 32], [M.end - 300, 38], [M.end, 42],
  ];
}

/** Bank in degrees; positive raises the right side, so a left turn banks positive. */
function bankKeys(M: Marks): Keys {
  const vortex = M.sw1 + 590;
  // On a channel this wide a bank is a ramp for every hull off the centre line, so each roll-in is long and the sky S
  // and the vortex entry are only lightly tilted.
  return [
    [0, 0], [M.ne0 - 100, 0], [M.ne0 + 90, 28], [M.ne1 - 15, 28], [M.ne1 + 75, 0], // Tie-Dye Bend
    [M.nw0 - 100, 0], [M.nw0 + 120, 28], [M.nw1 - 200, 28], [M.nw1 - 40, 0], // Ascension (flat before the lagoon)
    [M.p1 + 120, 0], [M.s1 - 40, -4], [M.s1 + 130, 8], [M.s2 - 150, 8], [M.s2 - 20, 0], // sky S; third arc flat
    [M.sw0 - 70, 0], [M.sw0 + 140, 28], [M.sw1 - 15, 28], [M.sw1 + 75, 0], // Rose Window
    [vortex, 0], [vortex + 70, -4], [M.se0 + 90, 19], [M.se0 + 230, 19], [M.se1 - 20, 24], [M.se1 + 75, 0], // Vortex
  ];
}

function wavesKeys(M: Marks): Keys {
  const top = crestD(M);
  return [
    [0, 0.35], [M.ne0, 0.3], [M.spill1, 0.45], [M.nw0, 0.3], [M.nw1, 0.3], [M.s3, 0.25], [M.sw0 - 100, 0.2],
    [M.sw1 + 100, 0.35], [M.sw1 + 520, 0.15], [M.se1, 0.1], [top, 0.05], [top + 120, 0.2], [M.end, 0.35],
  ];
}

/** Whitewater override on the three spillway steps; everywhere else the spline derives slope from the gradient. */
function slopeKeys(M: Marks): Keys {
  const h = M.hold1;
  const keys: [number, number][] = [[h + 6, 0]];
  for (const d of [h + 12, h + 52, h + 92]) keys.push([d - 3, 0.3], [d + 1, 1], [d + 12, 1], [d + 17, 0.2]);
  keys.push([h + 125, 0]);
  return keys;
}

/**
 * Step keys: the wall kind holds from its distance onward. The sky lagoon (from nw1) stays soft all the way to the
 * Fall, and the cathedral (from sw0 - 55) stays hard all the way to the light waterfall: both are far above the sea.
 */
function wallKeys(M: Marks): Array<readonly [number, WallKind]> {
  return [
    [0, 'soft'],
    [95, 'open'], // the Lotus Slipstream leaves through the left edge
    [215, 'soft'],
    [250, 'hard'], // Tie-Dye Bend and the spillway steps
    [M.hold1 + 160, 'open'], // basin below the steps, water at sea level
    [M.hold1 + 250, 'hard'],
    [M.nw1, 'soft'], // sky lagoon and ribbon
    [M.sw0 - 200, 'open'], // foot of the Fall: the Mirror Aisle leaves here
    [M.sw0 - 55, 'hard'], // cathedral
    [crestD(M) + 80, 'soft'], // splashdown and start basin
  ];
}

/** Every envelope of the main loop, exported so a test can check that the keys stay strictly sorted. */
export function synesthesiaEnvelopeKeys(): Record<'y' | 'w' | 'bank' | 'waves' | 'slope' | 'wall', ReadonlyArray<readonly [number, unknown]>> {
  const { marks } = buildSynesthesiaMainPath();
  return {
    y: yKeys(marks), w: wKeys(marks), bank: bankKeys(marks), waves: wavesKeys(marks), slope: slopeKeys(marks),
    wall: wallKeys(marks),
  };
}

function buildMain(stations: readonly Station[], M: Marks): BranchDef {
  const points = toPoints(
    stations,
    { w: wKeys(M), waves: wavesKeys(M), slope: slopeKeys(M), wall: wallKeys(M), depth: [[0, 12]] },
    { closed: true },
  );
  const y = yKeys(M);
  const bank = bankKeys(M);
  points.forEach((p, i) => {
    p.y = Math.round(pchip(y, stations[i]!.d) * 100) / 100;
    p.bank = Math.round(ramp(bank, stations[i]!.d) * 10) / 10;
  });
  return { name: 'Synesthesia Lap', kind: 'main', closed: true, risk: 0, targetSpeedKt: 150, points };
}

// ───────────────────────────── 3. side branches ─────────────────────────────

/** [planar distance on the main path, lateral offset u (+ right), water elevation, half width] */
type AltRow = readonly [d: number, u: number, y: number, w: number];

// A driver lines up on the backward extension of a side route's first tangent. Both routes therefore leave the main edge
// at an angle (see offsetPoints): when they left parallel to it, boats rode the left wall all the way to the mouth.
// The mouths themselves must sit on the edge, or the projector never hands a boat over to the side route.
const lotusRows = (M: Marks): readonly AltRow[] => [
  [105, -31, 0, 12], [262, -51, 0, 15], [M.ne0 + 70, -52, 0, 15], [M.ne1 - 40, -52, 0, 15],
  [M.hold1 + 92, -49, 0, 15], [M.hold1 + 185, -17, 0, 14],
];
const aisleRows = (M: Marks): readonly AltRow[] => [
  [M.sw0 - 178, -36, 2, 12], [M.sw0 - 20, -48, 2.8, 14], [M.sw0 + 60, -50, 6, 14], [M.sw1 - 40, -50, 12.5, 14],
  [M.sw1 + 160, -48, 15, 12], [M.sw1 + 272, -22, 15, 12],
];

/**
 * A line offset from the main path: u, y and half width are smoothstepped between rows, about every 22 m. The offset u
 * of the first span only eases out, so the line leaves the main channel at an angle instead of parallel to it.
 */
function offsetPoints(stations: readonly Station[], rows: readonly AltRow[], extra: Partial<SplinePoint>): SplinePoint[] {
  const out: SplinePoint[] = [];
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i]!;
    const b = rows[i + 1]!;
    const steps = Math.max(1, Math.ceil((b[0] - a[0]) / 22));
    const last = i === rows.length - 2 ? 1 : 0;
    for (let k = 0; k < steps + last; k++) {
      const t = k / steps;
      const e = t * t * (3 - 2 * t);
      const pose = poseAt(stations, a[0] + (b[0] - a[0]) * t);
      const r = rightOf(pose.heading);
      const u = a[1] + (b[1] - a[1]) * (i === 0 ? t * (2 - t) : e);
      out.push({
        x: Math.round((pose.x + r.x * u) * 100) / 100,
        y: Math.round((a[2] + (b[2] - a[2]) * e) * 100) / 100,
        z: Math.round((pose.z + r.z * u) * 100) / 100,
        w: Math.round((a[3] + (b[3] - a[3]) * e) * 10) / 10,
        ...extra,
      });
    }
  }
  return out;
}

/**
 * Whale Throat: a straight raised line past the sky S, 47 m left of the lagoon axis, whose last 150 m or so bend
 * right to fling the boat back onto the sky ribbon. [x, z, y, half width]. The mouth stands about 7.5 m above the
 * lagoon; the water climbs about 1 % all the way (a flat or falling chute stalls the launch).
 */
const THROAT_NODES: ReadonlyArray<readonly [number, number, number, number]> = [
  [-1083, -198, 57.5, 15], [-1083, -174, 57.66, 16], [-1083, -138, 57.9, 18], [-1083, -78, 58.31, 19],
  [-1083, 22, 58.98, 19], [-1083, 122, 59.65, 17], [-1083, 163.45, 59.93, 15], [-1084.4, 228.45, 60.36, 14],
  [-1089.4, 278.45, 60.7, 13], [-1096, 323.45, 61, 12],
];

const B_MAIN = 0;
const B_LOTUS = 1;
const B_THROAT = 2;
const B_AISLE = 3;

function buildBranches(stations: readonly Station[], M: Marks): BranchDef[] {
  const alt = { waves: 0.2, depth: 4, wall: 'soft' as const };
  return [
    buildMain(stations, M),
    {
      name: 'Lotus Slipstream', kind: 'alt', closed: false, risk: 0.45, targetSpeedKt: 135,
      points: offsetPoints(stations, lotusRows(M), alt),
    },
    {
      name: 'Whale Throat', kind: 'shortcut', closed: false, requiresBoost: true, risk: 0.8, targetSpeedKt: 165,
      points: THROAT_NODES.map(([x, z, y, w]): SplinePoint => ({ x, y, z, w, waves: 0.08, depth: 4, wall: 'hard' })),
    },
    {
      name: 'Mirror Aisle', kind: 'alt', closed: false, risk: 0.55, targetSpeedKt: 135,
      points: offsetPoints(stations, aisleRows(M), alt),
    },
  ];
}

// ───────────────────────────── 4. item tables (real s; u + = right, h = height above the local water) ─────────────

type Pick = readonly [branch: number, s: number, u: number, kind: 'B' | 'C' | 'G', h?: number];
const PICKUP_KIND = { B: 'blue', C: 'crimson', G: 'gold' } as const;

/**
 * 47 pods: 34 blue, 10 crimson, 3 gold. The h 7 crimsons after the two bass ramps (main s 1040 and 3670) can only be
 * taken off a raised ramp; the pods at h 51 and 59 hang in the superjump arc.
 */
const PICKUP_TABLE: readonly Pick[] = [
  [B_MAIN, 170, -12, 'B'], [B_MAIN, 222, 12, 'B'], [B_MAIN, 262, -8, 'B'], [B_MAIN, 420, 17, 'B'],
  [B_MAIN, 520, 19, 'C', 1.2], [B_MAIN, 610, 10, 'B'], [B_MAIN, 700, -6, 'B'], [B_MAIN, 800, 0, 'B', 1.2],
  [B_MAIN, 890, 8, 'B'], [B_MAIN, 1040, 3, 'C', 7], [B_MAIN, 1180, -8, 'B'], [B_MAIN, 1250, 8, 'B'],
  [B_MAIN, 1400, 0, 'B'], [B_MAIN, 1520, 10, 'B'], [B_MAIN, 1900, 18, 'B'], [B_MAIN, 2060, -6, 'B'],
  [B_MAIN, 2210, 6, 'B'], [B_MAIN, 2300, -14, 'C', 1.2], [B_MAIN, 2480, 0, 'B'], [B_MAIN, 2660, -20, 'C', 1.2],
  [B_MAIN, 2800, -8, 'B'], [B_MAIN, 2870, 8, 'B'], [B_MAIN, 3050, 12, 'B'], [B_MAIN, 3180, -10, 'B'],
  [B_MAIN, 3565, -12, 'B'], [B_MAIN, 3670, 2, 'C', 7], [B_MAIN, 3850, 0, 'B'], [B_MAIN, 3995, -6, 'B'],
  [B_MAIN, 4090, 13, 'C', 1.2], [B_MAIN, 4200, 0, 'B'], [B_MAIN, 4300, -6, 'B'], [B_MAIN, 4480, 0, 'B'],
  [B_MAIN, 4585, 0, 'G', 1.5], [B_MAIN, 4735, -3, 'C', 51], [B_MAIN, 4766, 3, 'G', 59], [B_MAIN, 4990, -14, 'B'],
  [B_MAIN, 5060, 14, 'B'],
  [B_LOTUS, 260, 0, 'B'], [B_LOTUS, 420, 0, 'C'], [B_LOTUS, 560, 0, 'B'],
  [B_THROAT, 120, -5, 'B', 1], [B_THROAT, 260, 0, 'G', 1.5], [B_THROAT, 390, 5, 'B', 1], [B_THROAT, 480, 0, 'C', 1],
  [B_AISLE, 200, 0, 'B'], [B_AISLE, 360, 0, 'C'], [B_AISLE, 500, 0, 'B'],
];

const pickups = (): PickupDef[] => PICKUP_TABLE.map(([branch, s, u, k, h]): PickupDef => (
  h === undefined ? { branch, s, u, kind: PICKUP_KIND[k] } : { branch, s, u, kind: PICKUP_KIND[k], h }
));

/** Ramps, in this order: First Drop, Breach, Organ, Ego Lip. `height` is the PEAK (what the AI plans on). */
function ramps(): SynesthesiaRampDef[] {
  return [
    // First Drop: bass ramp. Rests at 1.2 m and climbs in four steps on the build kicks to 3.6 m on the sub boom.
    { branch: B_MAIN, s: 958, u: 3, width: 30, length: 30, height: 3.6, kind: 'wood', beat: { rest: 1.2, offsetBeats: 0 } },
    // Breach: the static way into the Whale Throat, wide enough to be hit off the fast left-hand climb
    { branch: B_MAIN, s: 1732, u: -44, width: 22, length: 26, height: 3.4, kind: 'reef', yawDeg: -1.5 },
    // Organ: the second bass ramp, same phase as the first
    { branch: B_MAIN, s: 3590, u: 2, width: 30, length: 30, height: 3.6, kind: 'wood', beat: { rest: 1.2, offsetBeats: 0 } },
    // Ego Lip: the superjump. 40 m of its 48 m channel, so a hull well off the centre line still gets the lip
    { branch: B_MAIN, s: 4612, u: 0, width: 40, length: 32, height: 2.4, kind: 'stone' },
  ];
}

/** 33 rings, all on the main line. The four aerial rings follow the superjump arc. */
const RING_TABLE: ReadonlyArray<readonly [s: number, u: number, h: number, radius: number]> = [
  [170, -10, 2.2, 5.5], [262, 10, 2.2, 5.5], [380, 6, 2.4, 5.5], [480, 12, 2.4, 5], [590, 8, 2.4, 5.5],
  [720, -6, 2.4, 5.5], [905, 4, 2.4, 5.5], [1180, -8, 2.4, 5.5], [1330, 0, 2.4, 5.5], [1520, 8, 2.4, 5.5],
  [1760, 4, 2.4, 5.5], [1900, 16, 2.4, 5.5], [2060, -8, 2.4, 5.5], [2200, 4, 2.4, 5.5], [2440, 0, 2.4, 5.5],
  [2590, 0, 2.4, 5.5], [2790, -6, 2.4, 5.5], [2920, 4, 2.4, 5.5], [3110, 8, 2.4, 5.5], [3250, -6, 2.4, 5.5],
  [3530, -6, 2.4, 5.5], [3860, 0, 2.4, 5.5], [4000, -6, 2.4, 5.5], [4150, 6, 2.4, 5.5], [4290, -4, 2.4, 5.5],
  [4450, 0, 2.4, 5.5], [4590, 0, 2.4, 5.5],
  [4690, 0, 25.5, 7], [4730, 0, 49, 7], [4770, 0, 58.5, 7], [4820, 0, 52, 8],
  [5000, -10, 2.4, 5.5], [5100, 8, 2.4, 5.5],
];

const rings = (): RingDef[] => RING_TABLE.map(([s, u, h, radius]): RingDef => ({ branch: B_MAIN, s, u, h, radius }));

/** 21 hazards, 7 of each kind, none `always` (Hazard Gauntlet only). */
const HAZARD_TABLE: ReadonlyArray<readonly [branch: number, s: number, u: number, kind: HazardDef['kind']]> = [
  [B_MAIN, 345, 16, 'mine'], [B_MAIN, 560, -6, 'drum'], [B_MAIN, 665, 12, 'debris'], [B_MAIN, 895, -9, 'mine'],
  [B_MAIN, 1230, -7, 'drum'], [B_MAIN, 1480, -8, 'debris'], [B_MAIN, 1880, 0, 'mine'], [B_MAIN, 2140, 10, 'drum'],
  [B_MAIN, 2330, 6, 'debris'], [B_MAIN, 2850, -4, 'mine'], [B_MAIN, 3090, -8, 'drum'], [B_MAIN, 3240, 8, 'debris'],
  [B_MAIN, 3760, 6, 'mine'], [B_MAIN, 4050, -9, 'drum'], [B_MAIN, 4230, 8, 'debris'], [B_MAIN, 4420, -8, 'mine'],
  [B_MAIN, 4960, 10, 'drum'], [B_MAIN, 5080, -12, 'debris'],
  [B_LOTUS, 340, 3, 'mine'], [B_THROAT, 330, 6, 'drum'], [B_AISLE, 300, -3, 'debris'],
];

const hazards = (): HazardDef[] => HAZARD_TABLE.map(([branch, s, u, kind]): HazardDef => ({ branch, s, u, kind }));

/** Arch legs, spillway rocks and cathedral columns. None in the soft-landing zones. */
const OBSTACLE_TABLE: ReadonlyArray<
  readonly [branch: number, s: number, u: number, radius: number, height: number, kind: ObstacleDef['kind']]
> = [
  [B_MAIN, 290, -25, 1.8, 30, 'pylon'], [B_MAIN, 290, 25, 1.8, 30, 'pylon'], // first lotus arch
  [B_MAIN, 690, -24.4, 1.8, 30, 'pylon'], [B_MAIN, 690, 24.4, 1.8, 30, 'pylon'], // second lotus arch
  [B_MAIN, 2050, -33, 2, 30, 'pylon'], [B_MAIN, 2050, 33, 2, 30, 'pylon'], // sky-lagoon arch
  [B_MAIN, 790, 12, 2.2, 3, 'rock'], [B_MAIN, 2250, -9, 2.4, 3, 'rock'],
  [B_MAIN, 2915, -22, 1.8, 24, 'column'], [B_MAIN, 2915, 22, 1.8, 24, 'column'], // cathedral door, past the Aisle split
  [B_MAIN, 3420, -23, 1.8, 24, 'column'], [B_MAIN, 3420, 23, 1.8, 24, 'column'], // nave
  [B_AISLE, 260, 10, 1.4, 3, 'column'], [B_LOTUS, 330, -10, 1.4, 3, 'rock'],
];

const obstacles = (): ObstacleDef[] => OBSTACLE_TABLE.map(
  ([branch, s, u, radius, height, kind]): ObstacleDef => ({ branch, s, u, radius, height, kind }),
);

const destructibles = (): DestructibleDef[] => [
  { branch: B_LOTUS, s: 390, u: 0, width: 18, height: 5, depth: 3, kind: 'scaffold' },
  { branch: B_MAIN, s: 500, u: 17, width: 9, height: 4, depth: 3, kind: 'barricade' },
  { branch: B_MAIN, s: 2275, u: -14, width: 11, height: 1.4, depth: 7, kind: 'raft' },
  { branch: B_AISLE, s: 330, u: 0, width: 16, height: 5, depth: 3, kind: 'masonry' },
  { branch: B_MAIN, s: 4060, u: 13, width: 8, height: 4, depth: 3, kind: 'barricade' },
];

const boosters = (): BoosterDef[] => [
  { branch: B_MAIN, s0: 1285, s1: 1560, accel: 7, maxKt: 150, kind: 'vortex' }, // Ascension jets
];

const tunnels = (): TunnelDef[] => [{ branch: B_MAIN, s0: 3940, s1: 4325, height: 34, kind: 'vortex' }];

/** The whale-jaw portal at the Throat mouth (the shortcut's device). */
const curtains = (): CurtainDef[] => [{ branch: B_THROAT, s: 14, u: 0, width: 24, height: 18 }];

const checkpoints = (): CheckpointDef[] => [
  { s: 0, bonus: 14, name: 'Basin Line' },
  { s: 720, bonus: 14, name: 'Tie-Dye Gate' },
  { s: 1460, bonus: 14, name: 'Ascension Gate' },
  { s: 2220, bonus: 13, name: 'Skywhale Gate' },
  { s: 2960, bonus: 14, name: 'Rose Window Gate' },
  { s: 3720, bonus: 13, name: 'Vortex Gate' },
  { s: 4420, bonus: 13, name: 'Ego Gate' },
];

/** Splash point of The Drop: main s 3470, u +40, just outside the nave. */
const DROP_POINT = { x: -720.7, y: 15, z: 1088.5 } as const;

/**
 * The Drop: armed when the race leader passes main s 2960 on lap 2. For kind 'drop' the sim rounds the impact up to the
 * next bar line (beatClock.nextBarTime(triggeredAt + impactDelay)).
 */
function theDrop(): CatastropheDef {
  const { x, y, z } = DROP_POINT;
  const ring = (speed: number, amplitude: number, width: number, halfSpan: number, duration: number, delay: number) => ({
    shape: 'ring' as const, x, z, baseY: y, dirX: 0, dirZ: 0, speed, amplitude, width, halfSpan, duration, delay,
  });
  return {
    id: 'the-drop', name: 'The Drop', kind: 'drop', triggerLap: 2, triggerS: 2960, impactDelay: 2,
    x, y, z, dirX: 0, dirZ: 1,
    waves: [ring(28, 3.6, 18, 190, 9, 0), ring(18, 2.2, 22, 140, 8, 0.8)],
  };
}

// ───────────────────────────── 5. trip data ─────────────────────────────

export const SYNESTHESIA_ZONES: readonly Readonly<ZoneDef>[] = [
  { s0: 0, key: 'melt', name: 'THE MELTING SPILLWAY' },
  { s0: 1300, key: 'mobius', name: 'THE MÖBIUS RAPIDS' },
  { s0: 2720, key: 'cathedral', name: 'THE KALEIDOSCOPE CATHEDRAL' },
  { s0: 4330, key: 'ego', name: 'THE EGO-DEATH SUPERJUMP' },
];

/** Mirror portals: visual only (thin frames the boat drives through), never physics. */
export const SYNESTHESIA_PORTALS: readonly Readonly<PortalDef>[] = [
  { branch: B_MAIN, s: 2760, u: 0, h: 7, radius: 11 },
  { branch: B_MAIN, s: 3380, u: 0, h: 7, radius: 11 },
  { branch: B_MAIN, s: 3885, u: 0, h: 7, radius: 11 },
  { branch: B_AISLE, s: 365, u: 0, h: 6, radius: 9 },
];

const trip = (): TripSpec => ({
  zones: SYNESTHESIA_ZONES.map((z) => ({ ...z })),
  blendM: 80,
  portals: SYNESTHESIA_PORTALS.map((p) => ({ ...p })),
  speedUnit: 'mph',
});

/**
 * Soft landing zones. The superjump touches down at 31.8-33.8 m/s against the normal limit of 24, and neutral pitch
 * lands bow-down past the Expert tolerance. Inside these zones the clean-skim test uses heavyFall and adds
 * toleranceBonusDeg; the nose-dive rule does not change. The second zone covers Surge Vault carries into the next lap.
 */
const landingZones = (): LandingZone[] => [
  { branch: B_MAIN, s0: 4700, s1: 5164, heavyFall: 38, toleranceBonusDeg: 8 },
  { branch: B_MAIN, s0: 0, s1: 260, heavyFall: 40, toleranceBonusDeg: 8 },
];

// ───────────────────────────── 6. layout ─────────────────────────────

export function createSynesthesiaLayout(): SynesthesiaLayout {
  const { stations, marks } = buildSynesthesiaMainPath();
  return {
    id: 'synesthesia', laps: 3, branches: buildBranches(stations, marks), startS: 100, initialCountdown: 28,
    checkpoints: checkpoints(), pickups: pickups(), ramps: ramps(), obstacles: obstacles(),
    destructibles: destructibles(), rings: rings(), hazards: hazards(), boosters: boosters(), gates: [],
    curtains: curtains(), tunnels: tunnels(), catastrophes: [theDrop()], trip: trip(), landingZones: landingZones(),
    // Solo medals are set to be about as hard as Solaris and Ironvale for the same headless drivers, slalom a little
    // easier (docs/tracks/synesthesia-layout.md, Pars). Not yet checked against a person.
    par: { race: 170, slalom: [64, 71, 79], gauntlet: [65, 73, 82] },
  };
}

// ───────────────────────────── 7. exports for the catalog, scenery, audio, UI and docs teams ─────────────────────────

/** Real lap length of the main loop in metres (spline arc length). The catalog shows 5160. */
export const SYNESTHESIA_LAP_M = 5160.0;

/** Main-line distances where the beat swell is flat, like at a junction: from the vortex exit over the Ego Lip. */
export const BEAT_SWELL_CALM_S: readonly number[] = [4250, 4380, 4612];

/** The `waves` of the trackCatalog entry. */
export const SYNESTHESIA_WAVES: Readonly<SynesthesiaWaveSpec> = {
  windDirDeg: 40, windSpeed: 8, swellAmp: 0.35, chopAmp: 0.16, choppiness: 0.9, seed: 6606,
  beatSwell: { gain: 1, wavelength: 38.4, calmAt: BEAT_SWELL_CALM_S },
};

/** Real s of the planar turtle marks (checked against the spline in the tests). */
export const SYNESTHESIA_MARKS_S: Readonly<Record<SynesthesiaMark | 'crest', number>> = {
  lotusIn: 130, ne0: 301, ne1: 654, hold1: 734, spill1: 867, nw0: 1338, nw1: 1696, p1: 1776, s1: 1976, s2: 2375,
  s3: 2575, sw0: 2932, sw1: 3286, se0: 3966, se1: 4319, crest: 4630, end: SYNESTHESIA_LAP_M,
};

/** Main-line ranges (real s). The first four are the zones; the rest locate the set pieces. */
export const SYNESTHESIA_SECTORS = {
  meltingSpillway: { s0: 0, s1: 1300 },
  mobiusRapids: { s0: 1300, s1: 2720 },
  kaleidoscopeCathedral: { s0: 2720, s1: 4330 },
  egoDeathSuperjump: { s0: 4330, s1: SYNESTHESIA_LAP_M },
  startBasin: { s0: 0, s1: 301 },
  tieDyeBend: { s0: 301, s1: 655 },
  spillwaySteps: { s0: 735, s1: 868 },
  ascension: { s0: 1285, s1: 1560 },
  skyRibbon: { s0: 1778, s1: 2577 },
  mobiusTwist: { s0: 1980, s1: 2380 },
  theFall: { s0: 2577, s1: 2750 },
  aisleApron: { s0: 2716, s1: 2881 },
  nave: { s0: 3290, s1: 3970 },
  vortex: { s0: 3940, s1: 4325 },
  lightWaterfall: { s0: 4362, s1: 4606 },
  splashdown: { s0: 4700, s1: SYNESTHESIA_LAP_M },
} as const;

/**
 * No solid-looking scenery may stand inside |u| <= halfWidth below this height above the local water, on the main line
 * or any branch. The layout's own obstacles, destructibles and ramps are the only exceptions.
 */
export const SYNESTHESIA_MIN_CLEAR_HEIGHT = 24;

/**
 * Stretches where the terrain must draw no floor or walls (sea shows below the water ribbon). `s1: Infinity` means the
 * whole branch.
 */
export const SYNESTHESIA_OMIT_RANGES: ReadonlyArray<{ branch: number; s0: number; s1: number; why: string }> = [
  { branch: B_MAIN, s0: 1500, s1: 2750, why: 'floating sky river: upper Ascension, sky lagoon, ribbon and The Fall' },
  { branch: B_THROAT, s0: 0, s1: Infinity, why: 'the Whale Throat floats in the sky' },
  { branch: B_MAIN, s0: 4362, s1: 4700, why: 'light waterfall: side ribbons rise from the sea' },
];

/** Glowing arches: petals clear `crownH` above the water across the channel; the legs are the pylon obstacles. */
export const SYNESTHESIA_ARCHES: ReadonlyArray<{ id: string; branch: number; s: number; legU: number; crownH: number }> = [
  { id: 'lotusArchA', branch: B_MAIN, s: 290, legU: 25, crownH: 26 },
  { id: 'lotusArchB', branch: B_MAIN, s: 690, legU: 24.4, crownH: 26 },
  { id: 'skyLagoonArch', branch: B_MAIN, s: 2050, legU: 33, crownH: 26 },
];

/** Decorative neon mandalas on the superjump arc: centre height above local water, ring radii in metres. */
export const SYNESTHESIA_MANDALAS: ReadonlyArray<{ s: number; h: number; radius: number; innerClear: number }> = [
  { s: 4668, h: 17, radius: 31, innerClear: 26 },
  { s: 4718, h: 43, radius: 31, innerClear: 26 },
  { s: 4768, h: 58, radius: 31, innerClear: 26 },
  { s: 4818, h: 52, radius: 31, innerClear: 26 },
];
/** Highest allowed spoke-passage frequency (spokes * revolutions per second) of a mandala. */
export const SYNESTHESIA_MANDALA_MAX_SPOKE_HZ = 2;

/**
 * Kaleidoscope Vortex shell: a circle of `radius` whose axis stands `axisHeight` above the centre of the water. At
 * every (s, u) of the channel the shell is at least SYNESTHESIA_MIN_CLEAR_HEIGHT above the banked water (tested).
 */
export const SYNESTHESIA_TUBE = { branch: B_MAIN, s0: 3940, s1: 4325, radius: 40, axisHeight: 8 } as const;

/** Equalizer monoliths along the nave stand between halfWidth + uInner and halfWidth + uOuter on both sides. */
export const SYNESTHESIA_MONOLITHS = { branch: B_MAIN, s0: 3290, s1: 3970, uInner: 8, uOuter: 22 } as const;

export interface SynesthesiaLandmark {
  branch: number;
  s: number;
  u?: number;
  h?: number;
  note: string;
}

/** Anchors for set dressing. (branch, s, u) are track coordinates (u + = right); h is above the local water. */
export const SYNESTHESIA_LANDMARKS: Readonly<Record<string, SynesthesiaLandmark>> = {
  startGantry: { branch: B_MAIN, s: 0, u: 0, h: 0, note: 'Calm neon start gantry (no strobes) over the 84 m basin.' },
  lotusArchA: { branch: B_MAIN, s: 290, u: 0, h: 26, note: 'Glowing petal lotus arch; legs are the pylons at u +-25.' },
  tieDyeCanyon: { branch: B_MAIN, s: 480, u: 0, note: '28 deg water wall; tie-dye canyon walls 40-70 m tall outside the channel.' },
  lotusTunnel: { branch: B_LOTUS, s: 370, u: 0, note: 'Petal tunnel over the Lotus Slipstream (obey the pattern rule).' },
  lotusArchB: { branch: B_MAIN, s: 690, u: 0, h: 26, note: 'Second lotus arch; legs are the pylons at u +-24.4.' },
  spillwaySteps: { branch: B_MAIN, s: 735, u: 0, note: 'Three 5 m water steps, s 735-868.' },
  firstDropRamp: { branch: B_MAIN, s: 958, u: 3, h: 0, note: 'Bass ramp with four step lamps on its lip, one per bass-hit step.' },
  ascensionFoot: { branch: B_MAIN, s: 1285, u: 0, note: 'Foot of the banked jet climb into the sky (vortex booster to s 1560).' },
  breachRamp: { branch: B_MAIN, s: 1732, u: -44, h: 0, note: 'Reef ramp into the Whale Throat.' },
  whaleJaws: { branch: B_THROAT, s: 14, u: 0, note: 'Jaws of the giant wireframe sky whale around the Throat mouth.' },
  skyLagoonArch: { branch: B_MAIN, s: 2050, u: 0, h: 26, note: 'Sky-lagoon arch; legs are the pylons at u +-33.' },
  mobiusTwist: { branch: B_MAIN, s: 2180, u: 0, note: 'Rails and underside deck show a 180 deg half twist over s 1980-2380. Clearance beats the illusion.' },
  theFall: { branch: B_MAIN, s: 2640, u: 0, note: '48 m water slide into the cathedral.' },
  aisleApron: { branch: B_MAIN, s: 2790, u: 0, note: 'Open edge 2-5 m above the sea: draw a skirt or apron down to the water.' },
  roseWindow: { branch: B_MAIN, s: 3110, u: 60, h: 30, note: 'Giant rose window outside the corner, facing the Mirror Aisle apse.' },
  organRamp: { branch: B_MAIN, s: 3590, u: 2, h: 0, note: 'Second bass ramp.' },
  dropSpeakers: { branch: B_MAIN, s: 3470, u: 40, h: 0, note: 'Giant speaker-cone rings beside the nave: The Drop on lap 2.' },
  vortexMouth: { branch: B_MAIN, s: 3940, u: 0, note: 'Kaleidoscope Vortex tube, s 3940-4325. No ramps inside.' },
  egoLip: { branch: B_MAIN, s: 4612, u: 0, h: 0, note: 'Huge launch structure entirely outside |u| > halfWidth.' },
  splashdown: { branch: B_MAIN, s: 5040, u: 0, h: 0, note: 'Soft neon splashdown in the start basin.' },
};
