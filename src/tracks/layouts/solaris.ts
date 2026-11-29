/**
 * SOLARIS COVE (track 1). 4152 m lap, 3 laps. Authored with the layoutKit Turtle + attribute envelopes.
 *
 * SPEC RECONCILIATION (docs/tracks/solaris-layout.md has the long version)
 * ------------------------------------------------------------------------
 * STORMWAKE_PROMPT 6.3 says the aqueduct climbs to +18 m (Sector 3) but Sector 4 describes a stone canal
 * 45 m above the bay that ends in a 45 m stepped plunge while still claiming "Elev +18 -> 0". Resolution
 * used here, kept flyable and monotone:
 *   - the canal is at exactly +18 m at s = 3150 (the Sector 3 / Sector 4 border, Aqueduct Gate CP2 at 3100)
 *   - it keeps climbing gently on a second jet-boosted stage to a +45 m crest (s ~3507-3563)
 *   - a stone launch-lip ramp at the crest, then 5 terraced steps (9 m each) take the surface 45 -> 0 m over
 *     s 3563-3802 (`slope` 1 on every drop), into a 0 m churning plunge pool and the cove sprint.
 * So "+18 -> 0" is honoured as the lip height of the canal at the sector border, and "45 m above the bay" as
 * the canal crest.
 *
 * PLAN VIEW (x east, z south, boats start at the origin heading -Z = north; anticlockwise lap, cliffs and the
 * island on the LEFT/west):  an elongated racetrack, two straights ~350 m apart joined by two U-turns:
 *   east leg  (x ~ 0, north-bound):  plunge pool + cove sprint -> finish -> start bay -> Colonnade S-curve
 *   north U-turn (R 175, centre ~(-175,-765)):  Colonnade exit, Solar Arch, Giant Natural Arch island
 *   west leg  (x ~ -330, south-bound):  Grotto S-bulge (outer bay) -> Harbor S-bulge -> aqueduct sluice
 *   south U-turn (R 175, centre ~(-130, 610)):  the stone canal climbing +18 -> +45 around the cove cliffs
 *   final straight (north-bound) from the crest: stepped plunge, pool, double-apex cove sprint, line.
 *
 * Planar Turtle distance and spline arc length differ only by the vertical component (< 2 m before the
 * plunge, +15.8 m at the end of it), so item positions below are given in real spline s.
 */
import { DEG, clamp } from '../../core/math';
import type {
  BranchDef, CatastropheDef, CheckpointDef, DestructibleDef, HazardDef, ObstacleDef, PickupDef, RampDef,
  RingDef, SplinePoint, TrackLayout, TunnelDef, BoosterDef, CurtainDef, WallKind,
} from '../../core/types';
import { Turtle, poseAt, ramp, rightOf, toPoints, type Envelope, type Keys, type Station } from '../layoutKit';

// ───────────────────────────── 1. main loop plan (planar turtle distance d) ─────────────────────────────

type MarkName =
  | 'mouth' | 'sEnd' | 'uTop' | 'uTopEnd' | 'P1' | 'P2' | 'bumpBeg' | 'bumpEnd' | 'uBot' | 'crest'
  | 'lipEnd' | 'plungeEnd' | 'sprint0' | 'sprint1' | 'end';
interface Mark { d: number; x: number; z: number; headingDeg: number; index: number }

/**
 * The closed main path. The numbers (11.378, 181.717, 45.5365 ...) were solved so that the loop closes in
 * position and heading with a smooth join at the start line and totals 4152 m of real spline length.
 */
export function buildMainPath(): { stations: Station[]; marks: Record<MarkName, Mark> } {
  const t = new Turtle(0, 0, 0);
  const marks = {} as Record<MarkName, Mark>;
  const mark = (n: MarkName): void => {
    marks[n] = { d: t.distance, x: t.x, z: t.z, headingDeg: t.heading / DEG, index: t.stations.length - 1 };
  };
  t.straight(420, 20); mark('mouth'); // 0-420 start bay, straight north
  t.arc(150, -34, 25).arc(150, 68, 25).arc(150, -34, 25); mark('sEnd'); // 420-776 Colonnade banked S (bulges east)
  t.straight(11.378, 20); mark('uTop');
  t.arc(175, 181.717, 25); mark('uTopEnd'); // north U-turn; 1.7 deg over 180 so the west leg leans slightly east
  t.straight(85, 20); mark('P1'); // Grotto reef ramp + mouth sit on this straight
  t.arc(180, -62, 25).arc(180, 124, 25).arc(180, -62, 25); mark('P2'); // wide S-bulge west into the outer bay
  t.straight(45.5365, 20); mark('bumpBeg');
  t.arc(172, 60, 25).arc(172, -120, 25).arc(172, 60, 25); mark('bumpEnd'); // harbor S-bulge east (inside)
  t.straight(10, 20); mark('uBot');
  t.arc(175, 178.283, 25); mark('crest'); // south U-turn = aqueduct canal
  t.straight(34, 10); mark('lipEnd'); // stone launch lip
  t.straight(225, 5); mark('plungeEnd'); // five stepped drops
  t.straight(6, 6); mark('sprint0');
  t.arc(420, 18, 25).arc(420, -18, 25); mark('sprint1'); // cove sprint: left apex then right apex
  t.straight(80, 20); mark('end');
  return { stations: t.stations, marks };
}

// ───────────────────────────── 2. attribute envelopes ─────────────────────────────

/** Monotone cubic (Fritsch-Carlson) through keys: smooth gradient, flat on equal keys, never overshoots. */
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

/** Water elevation keys of the main loop, keyed by planar distance (see header for the +45 m reconciliation). */
function mainYKeys(M: Record<MarkName, Mark>): Keys {
  const c = M.mouth.d; // Colonnade hump 0 -> +8 -> 0
  const s0 = M.bumpBeg.d + 450; // aqueduct sluice start (planar 2702)
  const p = M.lipEnd.d; // plunge: five 9 m drops, terraces 31 m, drops 14 m
  return [
    [0, 0], [c, 0], [c + 140, 2.5], [c + 280, 7], [c + 410, 8], [c + 580, 8], [c + 710, 4], [c + 860, 0],
    [s0, 0], [s0 + 90, 2.5], [s0 + 190, 7.5], [s0 + 265, 12.5], [s0 + 380, 17], [s0 + 448, 18], // sluice 0 -> +18
    [3300, 28], [3430, 39], [M.crest.d - 20, 45], [p, 45], // second boosted stage to the +45 crest
    [p + 31, 45], [p + 45, 36], [p + 76, 36], [p + 90, 27], [p + 121, 27], [p + 135, 18], [p + 166, 18],
    [p + 180, 9], [p + 211, 9], [p + 225, 0], [4136, 0],
  ];
}

function mainEnvelope(M: Record<MarkName, Mark>): Envelope {
  const p = M.lipEnd.d;
  const drops: number[] = [31, 76, 121, 166, 211].map((o) => p + o);
  const slopeKeys: [number, number][] = [[p - 4, 0], [p + 2, 0.4]];
  for (const d0 of drops) slopeKeys.push([d0 - 3, 0.45], [d0 + 1, 1], [d0 + 13, 1], [d0 + 17, 0.45]);
  slopeKeys.push([p + 236, 0.45], [p + 250, 0]);
  const wall: Array<readonly [number, WallKind]> = [
    [0, 'soft'], // marina and Colonnade shallows: buoy lines
    [1100, 'hard'], // cliffs of the north U-turn and the Giant Arch
    [1400, 'open'], // the open lagoon (outer bay)
    [2180, 'hard'], // harbor quays, aqueduct stone
    [M.plungeEnd.d + 40, 'soft'], // plunge pool and cove: buoy lines, anchored yachts
  ];
  return {
    // y is overwritten with pchip() below; kept here so toPoints has a baseline
    y: [[0, 0]],
    w: [
      [0, 47.5], [300, 47.5], [400, 32], [420, 30], [450, 34], [776, 34], [900, 37], [1100, 41], [1280, 46],
      [1342, 48], [1427, 51], [1520, 54], [1900, 54], [2100, 52], [2207, 46], [2252, 44], [2300, 42], [2420, 43],
      [2650, 40], [2700, 36], [2800, 30], [2990, 25], [3150, 21], [3300, 20], [p, 20], [p + 30, 23],
      [M.plungeEnd.d, 26], [M.plungeEnd.d + 50, 45], [3900, 55], [4000, 53], [4136, 47.5],
    ],
    waves: [
      [0, 0.55], [300, 0.6], [420, 0.45], [1100, 0.5], [1342, 0.9], [1427, 1.0], [1560, 1.55], [1700, 1.7],
      [1900, 1.7], [2100, 1.3], [2207, 1.0], [2252, 0.8], [2400, 0.7], [2700, 0.4], [2800, 0.2], [3150, 0.15],
      [p, 0.1], [M.plungeEnd.d, 0.3], [M.plungeEnd.d + 50, 1.0], [3950, 0.9], [4136, 0.55],
    ],
    depth: [
      [0, 10], [400, 9], [480, 4.2], [1250, 4], [1342, 26], [1427, 30], [2207, 30], [2252, 20], [2700, 14],
      [2800, 6], [3150, 5], [M.crest.d, 4.5], [p + 30, 3], [M.plungeEnd.d, 3], [M.plungeEnd.d + 45, 20],
      [3950, 22], [4136, 10],
    ],
    flow: [
      [2690, 0], [2730, 5], [3140, 7], [3200, 5], [p - 10, 4], [p + 30, 9], [M.plungeEnd.d, 10],
      [M.plungeEnd.d + 50, 0],
    ],
    slope: slopeKeys,
    wall,
  };
}

/** Where the water is banked: river-like stretches yes, the flat open lagoon and the harbor basin no. */
const BANK_SCALE: Keys = [[0, 1], [1342, 1], [1400, 0], [2700, 0], [2780, 1], [4136, 1]];

/** Bank (deg, + raises the right side) from local curvature: banked into every turn, capped at 8.5 deg. */
function bankFor(stations: readonly Station[], i: number): number {
  const a = stations[Math.max(0, i - 1)]!;
  const b = stations[Math.min(stations.length - 1, i + 1)]!;
  const k = (b.heading - a.heading) / Math.max(1e-6, b.d - a.d); // rad/m, + = left
  return clamp(k * 1300, -8.5, 8.5) * ramp(BANK_SCALE, stations[i]!.d, false);
}

// ───────────────────────────── 3. side branches ─────────────────────────────

type Node = readonly [x: number, z: number, y: number, w: number];

function nodesToPoints(nodes: readonly Node[], extra: Partial<SplinePoint>): SplinePoint[] {
  return nodes.map(([x, z, y, w]) => ({
    x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, z: Math.round(z * 100) / 100, w, ...extra,
  }));
}

/** Unit forward and right vectors (horizontal) for a heading in radians. */
const fwd = (h: number): { x: number; z: number } => ({ x: -Math.sin(h), z: -Math.cos(h) });

/**
 * Branch 1 "Inner Temple Run": kind alt, tight left. A narrow, straighter water-level line through fallen
 * colonnade piers that starts in the left edge of the main channel at the harbor mouth (boats just turn
 * in), cuts the inside of the Colonnade S and of the first third of the north U-turn, and drops back into
 * the main channel left of its centre. Same water level as the main loop (follows its hump).
 */
function buildInnerTempleRun(stations: readonly Station[], yKeys: Keys): BranchDef {
  const xz: ReadonlyArray<readonly [number, number, number]> = [
    [-38, -424, 14], [-44, -485, 12.5], [-49, -575, 12], [-54, -685, 11.5], [-64, -795, 11.5],
    [-78, -858, 13], [-92, -905, 18],
  ];
  const nodes: Node[] = xz.map(([x, z, w]) => {
    let best = Infinity;
    let bd = 0;
    for (const st of stations) {
      if (st.d < 380 || st.d > 1000) continue;
      const dist = Math.hypot(st.x - x, st.z - z);
      if (dist < best) { best = dist; bd = st.d; }
    }
    return [x, z, pchip(yKeys, bd), w];
  });
  return {
    name: 'Inner Temple Run', kind: 'alt', closed: false, risk: 0.55, targetSpeedKt: 125,
    entryS: 428, exitS: 962,
    points: nodesToPoints(nodes, { waves: 0.3, depth: 3.5, wall: 'hard' }),
  };
}

/** Axis frame of the west leg at the start of the Grotto S-bulge (heading ~181.7 deg). */
function westLeg(stations: readonly Station[], M: Record<MarkName, Mark>): { h: number; px: number; pz: number } {
  const p = poseAt(stations, M.P1.d);
  return { h: p.heading, px: p.x, pz: p.z };
}

/**
 * Branch 2 "Grotto Vault": kind shortcut, requiresBoost. Raised +7.5 m sea-cave cut straight through the
 * island along the west leg while the main line swings 190 m out into the exposed outer bay. Mouth on the
 * inside-left wall (u ~ -47), fronted by the slanted reef ramp and a 25 m waterfall curtain; straight
 * cathedral line with skylights and the Apex Gold Core; the last 195 m climb 4 m and end in a cliffside
 * chute 14 m above the lagoon that flings the boat back onto the main bay near the harbor entrance.
 */
function buildGrotto(stations: readonly Station[], M: Record<MarkName, Mark>): BranchDef {
  const { h, px, pz } = westLeg(stations, M);
  const f = fwd(h);
  const r = rightOf(h);
  const ox = px - r.x * 46 + f.x * 22; // 46 m left of the main axis, 22 m past the S-bulge start
  const oz = pz - r.z * 46 + f.z * 22;
  // [t along axis, right shift, y, half width]
  const rows: ReadonlyArray<readonly [number, number, number, number]> = [
    [0, 0, 7.5, 11], [24, 0, 7.5, 13], [60, 0, 7.6, 15], [120, 0, 7.8, 16], [200, 0, 8.0, 16], [290, 0, 8.3, 16],
    [380, 0, 8.8, 15], [430, 0, 9.8, 14], [480, 1.0, 11.2, 13], [530, 4.3, 12.6, 12.5], [575, 8.5, 14.0, 12],
  ];
  const nodes: Node[] = rows.map(([t, shift, y, w]) => [ox + f.x * t + r.x * shift, oz + f.z * t + r.z * shift, y, w]);
  return {
    name: 'Grotto Vault', kind: 'shortcut', closed: false, requiresBoost: true, risk: 0.8, targetSpeedKt: 165,
    entryS: 1449, exitS: 2297,
    points: nodesToPoints(nodes, { waves: 0.1, depth: 8, wall: 'hard' }),
  };
}

/** Lip of the barge mega-ramp and the leg axis it launches along (the Breakwater Leap chord). */
function leapFrame(stations: readonly Station[]): { lx: number; lz: number; h: number } {
  const d = 2290;
  const p = poseAt(stations, d);
  const r = rightOf(p.heading);
  const yawRad = (12.62 * DEG);
  const hRamp = p.heading - yawRad;
  const f = fwd(hRamp);
  return { lx: p.x + r.x * 20 + f.x * 15, lz: p.z + r.z * 20 + f.z * 15, h: hRamp };
}

/**
 * Branch 3 "Breakwater Leap": kind shortcut. Exists physically only after the Lap-2 Barge Drop: the lodged
 * barge becomes a tilted mega-ramp that launches boats straight across the harbor S-bulge, over the lower
 * breakwater, onto the elevated canal lip (+15 m) and a straight jet flume that merges into the sluice.
 * The first 270 m are the ballistic "ghost" surface under the flight path (y follows the apex).
 */
function buildBreakwaterLeap(stations: readonly Station[]): BranchDef {
  const { lx, lz, h } = leapFrame(stations);
  const f = fwd(h);
  const r = rightOf(h);
  // [t along chord, shift toward the main (left = east), y, half width]
  const rows: ReadonlyArray<readonly [number, number, number, number]> = [
    [0, 0, 8.5, 16], [60, 0, 12.0, 18], [120, 0, 14.5, 20], [180, 0, 15.5, 20], [240, 0, 15.8, 18],
    [290, 0, 15.6, 16], [380, 0, 15.0, 15], [440, 1, 14.6, 15], [485, 5, 13.9, 14.5], [530, 9, 12.8, 14],
  ];
  const nodes: Node[] = rows.map(([t, shift, y, w]) => [
    lx + f.x * t - r.x * shift, lz + f.z * t - r.z * shift, y, w,
  ]);
  return {
    name: 'Breakwater Leap', kind: 'shortcut', closed: false, risk: 0.9, targetSpeedKt: 170,
    entryS: 2302, exitS: 3000,
    points: nodesToPoints(nodes, { waves: 0.12, depth: 5, wall: 'hard', flow: 3 }),
  };
}

// ───────────────────────────── 4. item tables (real main s; u + = right, h = height above water) ─────────────────────────────

const B_MAIN = 0;
const B_TEMPLE = 1;
const B_GROTTO = 2;
const B_LEAP = 3;

/** Ids used by the catastrophe cross references. */
const BARGE_ID = 'barge-drop';

/**
 * Surge pickups on risk/reward lines. Blue +4 s on the racing line / outer drift arcs, Crimson +9 s on the
 * high-risk lines (behind the scaffold, over the floating ramps, inside the Grotto, aerial over the plunge),
 * Gold = full tank + 2.5 s Hyper-Surge (Grotto, Breakwater flume, above the waterfall crest).
 */
const PICKUPS: PickupDef[] = [
  // Start bay: three alternating Blue cells down the launch corridor
  { branch: B_MAIN, s: 170, u: -14, kind: 'blue' }, { branch: B_MAIN, s: 215, u: 14, kind: 'blue' },
  { branch: B_MAIN, s: 260, u: -14, kind: 'blue' }, { branch: B_MAIN, s: 345, u: 18, kind: 'blue' },
  // Sunken Colonnade: two Blue cells lining the banked S-curve
  { branch: B_MAIN, s: 505, u: 11, kind: 'blue' }, { branch: B_MAIN, s: 690, u: -11, kind: 'blue' },
  // Inner Temple Run: Crimson Overdrive Core behind the wooden scaffold bridge
  { branch: B_TEMPLE, s: 100, u: 0, kind: 'blue' }, { branch: B_TEMPLE, s: 262, u: 0, kind: 'crimson', h: 1.2 },
  { branch: B_TEMPLE, s: 400, u: 0, kind: 'blue' },
  // North U-turn, inside line (wake troughs) and the cliff chicane Crimson
  { branch: B_MAIN, s: 880, u: -16, kind: 'blue' }, { branch: B_MAIN, s: 1000, u: -20, kind: 'blue' },
  { branch: B_MAIN, s: 1120, u: -20, kind: 'blue' }, { branch: B_MAIN, s: 1205, u: -38, kind: 'crimson' },
  // Azure Sea-Arches: wake trough, outer drift arcs, Crimson cores hanging over the two floating ramps
  { branch: B_MAIN, s: 1385, u: 0, kind: 'blue' }, { branch: B_MAIN, s: 1500, u: -24, kind: 'blue' },
  { branch: B_MAIN, s: 1726, u: 6, kind: 'crimson', h: 7.5 }, { branch: B_MAIN, s: 1815, u: 30, kind: 'blue' },
  { branch: B_MAIN, s: 2032, u: -4, kind: 'crimson', h: 7.5 }, { branch: B_MAIN, s: 2110, u: -28, kind: 'blue' },
  // Grotto Vault: Apex Gold Core mid-cave, Blue cells either side, Crimson at the lip of the chute
  { branch: B_GROTTO, s: 150, u: -5, kind: 'blue', h: 1 }, { branch: B_GROTTO, s: 300, u: 0, kind: 'gold', h: 1.5 },
  { branch: B_GROTTO, s: 450, u: 5, kind: 'blue', h: 1 }, { branch: B_GROTTO, s: 535, u: 0, kind: 'crimson', h: 1 },
  // Bronze Colossus Harbor
  { branch: B_MAIN, s: 2380, u: -20, kind: 'blue' }, { branch: B_MAIN, s: 2470, u: -12, kind: 'blue' },
  { branch: B_MAIN, s: 2560, u: 14, kind: 'blue' }, { branch: B_MAIN, s: 2640, u: -4, kind: 'blue' },
  // Breakwater Leap: Crimson in the flight, Gold on the canal lip flume
  { branch: B_LEAP, s: 130, u: 0, kind: 'crimson', h: 8 }, { branch: B_LEAP, s: 390, u: 0, kind: 'gold', h: 1.2 },
  // Aqueduct sluice (jets) and canal
  { branch: B_MAIN, s: 2760, u: 0, kind: 'blue' }, { branch: B_MAIN, s: 2850, u: 8, kind: 'blue' },
  { branch: B_MAIN, s: 2940, u: -8, kind: 'blue' }, { branch: B_MAIN, s: 3030, u: 6, kind: 'blue' },
  { branch: B_MAIN, s: 3110, u: 0, kind: 'blue' }, { branch: B_MAIN, s: 3200, u: -8, kind: 'blue' },
  { branch: B_MAIN, s: 3250, u: 8, kind: 'blue' }, { branch: B_MAIN, s: 3350, u: 0, kind: 'crimson', h: 1 },
  { branch: B_MAIN, s: 3430, u: 0, kind: 'blue' },
  // Waterfall crest: Apex Gold perched above the lip, Crimson mid-flight
  { branch: B_MAIN, s: 3598, u: 0, kind: 'gold', h: 11 }, { branch: B_MAIN, s: 3695, u: 0, kind: 'crimson', h: 29 },
  // Plunge pool and cove sprint apexes
  { branch: B_MAIN, s: 3890, u: -10, kind: 'blue' }, { branch: B_MAIN, s: 3945, u: 16, kind: 'blue' },
  { branch: B_MAIN, s: 4000, u: -16, kind: 'blue' }, { branch: B_MAIN, s: 4055, u: 12, kind: 'blue' },
  { branch: B_MAIN, s: 4110, u: 0, kind: 'blue' },
];

/**
 * Ramps. wood = floating wooden jump ramps; reef = slanted mossy Grotto ramp (yawed toward the left wall);
 * barge = the lodged cargo barge (exists only after the Lap-2 impact); stone = the crest launch lip
 * (3.6 m over 32 m: ~7 deg, 4+ s of air at 150-210 kt over the 45 m drop).
 */
const RAMPS: RampDef[] = [
  { branch: B_MAIN, s: 1392, u: -30, width: 20, length: 40, height: 6, kind: 'reef', yawDeg: -20 },
  { branch: B_MAIN, s: 1655, u: 8, width: 14, length: 26, height: 3.6, kind: 'wood' },
  { branch: B_MAIN, s: 1962, u: -6, width: 14, length: 26, height: 3.6, kind: 'wood' },
  { branch: B_MAIN, s: 2290, u: 20, width: 22, length: 30, height: 8, kind: 'barge', yawDeg: 12.6, catastrophe: BARGE_ID },
  { branch: B_MAIN, s: 3547, u: 0, width: 30, length: 32, height: 3.6, kind: 'stone' },
];

const OBSTACLES: ObstacleDef[] = [
  // Twin marble pillars of the harbor mouth
  { branch: B_MAIN, s: 420, u: -25.4, radius: 4, height: 40, kind: 'pylon' },
  { branch: B_MAIN, s: 420, u: 25.4, radius: 4, height: 40, kind: 'pylon' },
  // Colonnade archway columns on both banks of the S (templeArches) and toppled drums in the water
  { branch: B_MAIN, s: 480, u: -27.5, radius: 2.4, height: 16, kind: 'column' },
  { branch: B_MAIN, s: 480, u: 27.5, radius: 2.4, height: 16, kind: 'column' },
  { branch: B_MAIN, s: 600, u: -27.5, radius: 2.4, height: 16, kind: 'column' },
  { branch: B_MAIN, s: 600, u: 27.5, radius: 2.4, height: 16, kind: 'column' },
  { branch: B_MAIN, s: 720, u: -27.5, radius: 2.4, height: 16, kind: 'column' },
  { branch: B_MAIN, s: 720, u: 27.5, radius: 2.4, height: 16, kind: 'column' },
  { branch: B_MAIN, s: 545, u: 12, radius: 2.2, height: 2.5, kind: 'column' },
  { branch: B_MAIN, s: 655, u: -10, radius: 2.2, height: 2.5, kind: 'column' },
  // Fallen colonnade piers inside the Inner Temple Run
  { branch: B_TEMPLE, s: 135, u: 5, radius: 2, height: 4, kind: 'column' },
  { branch: B_TEMPLE, s: 185, u: -6, radius: 2, height: 4, kind: 'column' },
  { branch: B_TEMPLE, s: 310, u: 5, radius: 2, height: 4, kind: 'column' },
  { branch: B_TEMPLE, s: 355, u: -5, radius: 2, height: 4, kind: 'column' },
  // Lagoon rocks hugging the outer drift
  { branch: B_MAIN, s: 1470, u: -42, radius: 5, height: 4, kind: 'rock' },
  { branch: B_MAIN, s: 1840, u: 44, radius: 5, height: 5, kind: 'rock' },
  { branch: B_MAIN, s: 2120, u: -44, radius: 5, height: 4, kind: 'rock' },
  // Bronze Colossus archway legs, harbor cranes and dry-dock piers
  { branch: B_MAIN, s: 2300, u: -35.5, radius: 4.5, height: 50, kind: 'pylon' },
  { branch: B_MAIN, s: 2300, u: 35.5, radius: 4.5, height: 50, kind: 'pylon' },
  { branch: B_MAIN, s: 2335, u: -37, radius: 3, height: 62, kind: 'crane' },
  { branch: B_MAIN, s: 2480, u: 36, radius: 3, height: 58, kind: 'crane' },
  { branch: B_MAIN, s: 2530, u: -36, radius: 3.5, height: 5, kind: 'pier' },
  { branch: B_MAIN, s: 2600, u: -36, radius: 3.5, height: 5, kind: 'pier' },
  { branch: B_MAIN, s: 2570, u: 35, radius: 3.5, height: 5, kind: 'pier' },
  // The Barge Drop leaves wreckage across the right-hand channel (Laps 2 and 3 only)
  { branch: B_MAIN, s: 2312, u: 33, radius: 5, height: 5, kind: 'wreck', catastrophe: BARGE_ID },
  { branch: B_MAIN, s: 2338, u: 35, radius: 5, height: 4, kind: 'barge', catastrophe: BARGE_ID },
  // Canal stone pylons flanking the Aqueduct Gate
  { branch: B_MAIN, s: 3100, u: -17, radius: 2.5, height: 14, kind: 'pylon' },
  { branch: B_MAIN, s: 3100, u: 17, radius: 2.5, height: 14, kind: 'pylon' },
];

const DESTRUCTIBLES: DestructibleDef[] = [
  { branch: B_TEMPLE, s: 215, u: 0, width: 21, height: 6, depth: 3, kind: 'scaffold' }, // guards the Crimson core
  { branch: B_MAIN, s: 1790, u: 10, width: 12, height: 1.2, depth: 8, kind: 'raft' },
  { branch: B_MAIN, s: 2420, u: -14, width: 7, height: 2.5, depth: 16, kind: 'pier' },
  { branch: B_MAIN, s: 2562, u: 16, width: 7, height: 2.5, depth: 16, kind: 'pier' },
  { branch: B_MAIN, s: 3335, u: 0, width: 37, height: 9, depth: 3, kind: 'masonry' }, // canal gate, Crimson behind
];

/** 33 rings in course order; ground rings hug the racing line, 6 aerial rings (h >= 6). */
const RINGS: RingDef[] = [
  { branch: B_MAIN, s: 170, u: -10, h: 2.2, radius: 5.5 }, { branch: B_MAIN, s: 260, u: 12, h: 2.2, radius: 5.5 },
  { branch: B_MAIN, s: 345, u: -8, h: 2.2, radius: 5.5 }, { branch: B_MAIN, s: 500, u: 12, h: 2.2, radius: 5 },
  { branch: B_MAIN, s: 598, u: -14, h: 2.2, radius: 5 }, { branch: B_MAIN, s: 735, u: 12, h: 2.2, radius: 5 },
  { branch: B_MAIN, s: 860, u: -16, h: 2.4, radius: 5 }, { branch: B_MAIN, s: 960, u: -18, h: 2.4, radius: 5 },
  { branch: B_MAIN, s: 1010, u: -20, h: 8, radius: 6 }, // aerial: through the temple arch
  { branch: B_MAIN, s: 1110, u: -20, h: 2.4, radius: 5 }, { branch: B_MAIN, s: 1200, u: -18, h: 2.4, radius: 5 },
  { branch: B_MAIN, s: 1262, u: -10, h: 2.4, radius: 5.5 }, { branch: B_MAIN, s: 1360, u: -4, h: 2.4, radius: 5.5 },
  { branch: B_MAIN, s: 1560, u: 18, h: 2.4, radius: 5.5 },
  { branch: B_MAIN, s: 1722, u: 6, h: 7.5, radius: 6 }, // aerial: over floating ramp A
  { branch: B_MAIN, s: 1830, u: -12, h: 2.4, radius: 5.5 }, { branch: B_MAIN, s: 1915, u: -8, h: 2.4, radius: 5.5 },
  { branch: B_MAIN, s: 2030, u: -4, h: 7.5, radius: 6 }, // aerial: over floating ramp B
  { branch: B_MAIN, s: 2120, u: 14, h: 2.4, radius: 5.5 }, { branch: B_MAIN, s: 2200, u: 0, h: 2.4, radius: 5.5 },
  { branch: B_MAIN, s: 2300, u: -6, h: 2.4, radius: 5.5 }, { branch: B_MAIN, s: 2400, u: -16, h: 2.4, radius: 5.5 },
  { branch: B_MAIN, s: 2500, u: -10, h: 2.4, radius: 5.5 }, { branch: B_MAIN, s: 2610, u: 8, h: 2.4, radius: 5.5 },
  { branch: B_MAIN, s: 2760, u: 0, h: 2.4, radius: 5 }, { branch: B_MAIN, s: 2900, u: 0, h: 2.4, radius: 5 },
  { branch: B_MAIN, s: 3040, u: 0, h: 2.4, radius: 5 }, { branch: B_MAIN, s: 3220, u: 0, h: 2.4, radius: 5 },
  { branch: B_MAIN, s: 3420, u: 0, h: 2.4, radius: 5 },
  { branch: B_MAIN, s: 3652, u: 0, h: 22, radius: 7 }, // aerial: the 45 m plunge
  { branch: B_MAIN, s: 3742, u: 0, h: 30, radius: 7 }, { branch: B_MAIN, s: 3832, u: 0, h: 32, radius: 7 },
  { branch: B_MAIN, s: 3935, u: 12, h: 2.4, radius: 5.5 }, { branch: B_MAIN, s: 4040, u: -14, h: 2.4, radius: 5.5 },
];

/** Hazards sit on the optimal apexes; none in the first 160 m after the grid, never `always` on Solaris. */
const HAZARDS: HazardDef[] = [
  { branch: B_MAIN, s: 330, u: 20, kind: 'drum' }, { branch: B_MAIN, s: 598, u: 10, kind: 'mine' },
  { branch: B_MAIN, s: 690, u: -8, kind: 'debris' }, { branch: B_MAIN, s: 905, u: -16, kind: 'mine' },
  { branch: B_MAIN, s: 1080, u: -19, kind: 'drum' }, { branch: B_MAIN, s: 1215, u: -14, kind: 'debris' },
  { branch: B_MAIN, s: 1520, u: 20, kind: 'mine' }, { branch: B_MAIN, s: 1700, u: -2, kind: 'drum' },
  { branch: B_MAIN, s: 1855, u: -22, kind: 'debris' }, { branch: B_MAIN, s: 2090, u: 18, kind: 'mine' },
  { branch: B_MAIN, s: 2400, u: -10, kind: 'drum' }, { branch: B_MAIN, s: 2520, u: 12, kind: 'debris' },
  { branch: B_MAIN, s: 2800, u: 0, kind: 'mine' }, { branch: B_MAIN, s: 3060, u: 4, kind: 'drum' },
  { branch: B_MAIN, s: 3230, u: 0, kind: 'mine' }, { branch: B_MAIN, s: 3885, u: 8, kind: 'debris' },
  { branch: B_MAIN, s: 3960, u: -14, kind: 'mine' }, { branch: B_MAIN, s: 4040, u: 10, kind: 'drum' },
  { branch: B_TEMPLE, s: 330, u: 2, kind: 'mine' }, { branch: B_GROTTO, s: 360, u: 6, kind: 'drum' },
];

const BOOSTERS: BoosterDef[] = [
  { branch: B_MAIN, s0: 2735, s1: 3150, accel: 8, maxKt: 190, kind: 'jet' }, // sluice, stage 1
  { branch: B_MAIN, s0: 3165, s1: 3500, accel: 6, maxKt: 205, kind: 'jet' }, // canal, stage 2 to the +45 crest
  { branch: B_LEAP, s0: 300, s1: 500, accel: 9, maxKt: 195, kind: 'jet' }, // flume replaces the skipped sluice jets
];

const CHECKPOINTS: CheckpointDef[] = [
  { s: 0, bonus: 14, name: 'Finish Line' },
  { s: 1250, bonus: 15, name: 'Solar Arch' },
  { s: 1900, bonus: 14, name: 'Sea Arch Gate' },
  { s: 2520, bonus: 14, name: 'Colossus Dock' },
  { s: 3100, bonus: 16, name: 'Aqueduct Gate' },
  { s: 3700, bonus: 14, name: 'Plunge Pool' },
];

// ───────────────────────────── 5. layout ─────────────────────────────

export function createSolarisLayout(): TrackLayout {
  const { stations, marks } = buildMainPath();
  const env = mainEnvelope(marks);
  const yKeys = mainYKeys(marks);
  const pts = toPoints(stations, env, { closed: true });
  pts.forEach((p, i) => {
    p.y = Math.round(pchip(yKeys, stations[i]!.d) * 100) / 100;
    p.bank = Math.round(bankFor(stations, i) * 10) / 10;
  });
  const main: BranchDef = {
    name: 'Solaris Lap', kind: 'main', closed: true, risk: 0, targetSpeedKt: 150, points: pts,
  };
  const branches: BranchDef[] = [
    main,
    buildInnerTempleRun(stations, yKeys),
    buildGrotto(stations, marks),
    buildBreakwaterLeap(stations),
  ];
  const grottoLen = 575;
  const tunnels: TunnelDef[] = [{ branch: B_GROTTO, s0: 16, s1: grottoLen - 70, height: 30, kind: 'cave' }];
  const curtains: CurtainDef[] = [
    { branch: B_GROTTO, s: 14, u: 0, width: 22, height: 25 }, // the 25 m waterfall over the Grotto mouth
    { branch: B_MAIN, s: 1905, u: 26, width: 20, height: 18 }, // sea-arch fall on the outer drift
    { branch: B_MAIN, s: 3270, u: 8, width: 12, height: 12 }, // spill over the broken canal parapet
  ];
  /**
   * Lap-2 Barge Drop: the crane cable on the Bronze Colossus archway snaps as the race leader passes
   * triggerS; 2.5 s later (the fall) the 28 m barge hits the right-hand harbor channel (s 2318, u +12) as the
   * pack is ~30 m short of it, and launches a 5.5 m radial wave plus a smaller slosh ring.
   */
  const catastrophes: CatastropheDef[] = [{
    id: BARGE_ID, name: 'Barge Drop', kind: 'barge', triggerLap: 2, triggerS: 2095, impactDelay: 2.5,
    x: -323.6, y: 0, z: 72.9, dirX: 0.03, dirZ: 0.9995,
    waves: [
      { shape: 'ring', x: -323.6, z: 72.9, baseY: 0, dirX: 0, dirZ: 0, speed: 24, amplitude: 5.5, width: 16, halfSpan: 230, duration: 11, delay: 0 },
      { shape: 'ring', x: -323.6, z: 72.9, baseY: 0, dirX: 0, dirZ: 0, speed: 15, amplitude: 2.4, width: 24, halfSpan: 150, duration: 9, delay: 0.9 },
    ],
  }];
  return {
    id: 'solaris', laps: 3, branches, startS: 90, initialCountdown: 28, checkpoints: CHECKPOINTS,
    pickups: PICKUPS, ramps: RAMPS, obstacles: OBSTACLES, destructibles: DESTRUCTIBLES, rings: RINGS,
    hazards: HAZARDS, boosters: BOOSTERS, gates: [], curtains, tunnels, catastrophes,
    par: { race: 155, slalom: [58, 64, 72], gauntlet: [60, 67, 76] },
  };
}
