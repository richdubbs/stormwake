/**
 * TRACK 2: IRONVALE SPILLWAY (4,680 m lap, 3 laps). Storm-lashed megastructure dam and flooded iron gorge.
 *
 * Authoring notes (full plan-view write-up: docs/tracks/ironvale-layout.md):
 *  - World: start line at the origin heading -Z (north on the plan; +X east). The main loop is a
 *    clockwise ring plus one counter-clockwise "curl" (the Vortex Lift spiral) west of the start tunnel.
 *  - Everything is authored as Turtle paths + envelopes (layoutKit). Planar distance `d` is NOT spline
 *    distance `s` (the chute adds ~11 m of vertical arc), so `planMainLoop` works in `d` and the layout
 *    converts to `s` through the real spline control distances (`MAIN.sOfD`).
 *  - Sector map (spline s): tunnel 0-480 | reservoir 480-1420 | mega-spillway 1420-2280 |
 *    iron gorge 2280-3520 | outflow rapids 3520-vortex entry | vortex lift | final run to s = 0.
 */
import { DEG } from '../../core/math';
import {
  createTrackSample,
  type BranchDef, type CheckpointDef, type CurtainDef, type DestructibleDef, type GateDef, type HazardDef,
  type ObstacleDef, type PickupDef, type RampDef, type RingDef, type TrackLayout, type TunnelDef, type WallKind,
} from '../../core/types';
import { Turtle, toPoints, type Envelope, type Station } from '../layoutKit';
import { TrackSpline } from '../TrackSpline';

// ═══════════════════════════ 1. PLAN VIEW OF THE MAIN LOOP ═══════════════════════════

/** Plan constants (metres, planar). Everything else on the main loop follows from these by closure. */
export const PLAN = {
  tunnel: 480, // turbine intake conduit, straight north from the origin
  apron: 40, // short straight after the blast doors
  reservoirR: 150, // both reservoir U-turn corners (right-handers)
  eastRun: 60, // straight between the two reservoir corners
  reservoirEnd: 1420, // planar d of the spillway crest (flat reservoir: d == s)
  chute: 849.3, // spillway planar length (spline length 860 once the 68 m drop is added)
  sRun: 133, // river leaves the basin heading south
  gorgeR: 110, // the three gorge corners (right-handers)
  leadIn: 26, // straight into the spiral
  vortexR: 92, // Vortex Lift plan radius (left-hander, counter-clockwise)
  vortexDeg: 450, // 1.25 turns
  finalRun: 80, // straight from the spiral exit to the tunnel mouth
} as const;

export interface MainPlan {
  stations: Station[];
  /** Named planar distances along the main path. */
  marks: Record<string, number>;
  closure: { dx: number; dz: number; dHeadingDeg: number };
}

/**
 * Main loop turtle path. Heading 0 = -Z, + turns left. Sequence:
 *   tunnel N -> reservoir (right U-turn, two corners) -> spillway S -> S-run -> three right corners
 *   (S->W, W->N, N->E) -> Vortex Lift (450 deg left spiral, entered heading E, exited heading N) -> tunnel.
 * The W-run length closes x and the N-run length closes z, so the loop closes exactly.
 */
export function planMainLoop(): MainPlan {
  const P = PLAN;
  const t = new Turtle(0, 0, 0);
  const m: Record<string, number> = { start: 0 };
  const mk = (k: string): void => { m[k] = t.distance; };
  t.straight(P.tunnel); mk('doors');
  t.straight(P.apron); mk('res1');
  t.arc(P.reservoirR, -90, 30); mk('res1End');
  t.straight(P.eastRun); mk('res2');
  t.arc(P.reservoirR, -90, 30); mk('res2End');
  t.straight(P.reservoirEnd - t.distance); mk('crest');
  t.straight(P.chute, 12); mk('chuteEnd');
  t.straight(P.sRun); mk('corner1');
  t.arc(P.gorgeR, -90, 30); mk('wRun0');
  t.straight(t.x + P.leadIn + P.vortexR); mk('wRun1'); // x closure: spiral entry sits at x = -R
  t.arc(P.gorgeR, -90, 30); mk('nRun0');
  t.straight(t.z - P.gorgeR - P.finalRun - P.vortexR, 30); mk('nRun1'); // z closure
  t.arc(P.gorgeR, -90, 30); mk('corner3End');
  t.straight(P.leadIn, 13); mk('vortex0');
  t.arc(P.vortexR, P.vortexDeg, 30); mk('vortex1');
  t.straight(P.finalRun, 20); mk('end');
  return { stations: t.stations, marks: m, closure: t.closureError() };
}

// ═══════════════════════════ 2. PROFILES AND THE MAIN BRANCH ═══════════════════════════

type Pt = readonly [number, number];

/** Piecewise-linear polyline rounded by a moving average whose window may vary along the path. */
function smoothedProfile(poly: readonly Pt[], windowAt: (d: number) => number): (d: number) => number {
  const lin = (d: number): number => {
    if (d <= poly[0]![0]) return poly[0]![1];
    const last = poly[poly.length - 1]!;
    if (d >= last[0]) return last[1];
    let i = 0;
    while (i < poly.length - 2 && poly[i + 1]![0] <= d) i++;
    const a = poly[i]!;
    const b = poly[i + 1]!;
    return a[1] + ((b[1] - a[1]) * (d - a[0])) / (b[0] - a[0]);
  };
  return (d: number): number => {
    const w = windowAt(d);
    if (w < 1) return lin(d);
    const n = Math.max(4, Math.ceil(w / 2));
    let sum = 0;
    for (let i = 0; i <= n; i++) sum += lin(d - w / 2 + (w * i) / n) * (i === 0 || i === n ? 0.5 : 1);
    return sum / n;
  };
}

/**
 * SPILLWAY RECONCILIATION. The spec wants a 68 m drop at a 26 degree maximum gradient in 860 m of sector.
 * Pure 26 degrees would be done in ~140 m, so the chute is a compound profile (planar metres from the crest):
 *   0-90     crest approach        2 % grade   (-1.8 m)
 *   90-170   PLUNGE A, 26 deg      0.488       (-39.0 m)   hero plunge, slope override 1
 *   170-440  baffle terrace T1     4 %         (-10.8 m)   staggered baffle blocks, jump ramps down the spine
 *   440-470  PLUNGE B, 26 deg      0.488       (-14.6 m)   floodgate sluice #4 sits just above it (s 1840); the 30 m reach is
 *            rounded by the 30 m smoothing window, so the built gradient peaks at ~23 deg here (plunge A keeps 26)
 *   470-520  baffle terrace T2     3.5 %       (-1.75 m)
 *   520-end  stilling basin        flat at +4 m
 * Total drop 1.8 + 39.0 + 10.8 + 14.6 + 1.75 = 68 m. Peak spline gradient is 0.50 (< 0.55 limit).
 */
const TAN26 = Math.tan(26 * DEG);
const CHUTE_Y = (() => {
  const a0 = 72 - 90 * 0.02;
  const a1 = a0 - 80 * TAN26;
  const t1 = a1 - 270 * 0.04;
  return { a0, a1, t1, b: t1 - 30 * TAN26 };
})();

interface MainBuild {
  plan: MainPlan;
  branch: BranchDef;
  spline: TrackSpline;
  /** Planar distance -> spline distance on the main loop. */
  sOfD: (d: number) => number;
  /** Named marks in spline distance. */
  S: Record<string, number>;
}

function buildMain(): MainBuild {
  const plan = planMainLoop();
  const M = plan.marks;
  const CH0 = M.crest!;
  const poly: Pt[] = [
    [0, 72], [CH0, 72], [CH0 + 90, CHUTE_Y.a0], [CH0 + 170, CHUTE_Y.a1], [CH0 + 440, CHUTE_Y.t1], [CH0 + 470, CHUTE_Y.b],
    [CH0 + 520, 4], [M.chuteEnd!, 4], [M.corner1!, 3.9], [M.wRun0!, 3.4], [M.nRun0!, 1.7], [M.nRun0! + 380, 0],
    [M.vortex0!, 0], [M.vortex1! - 60, 72], [M.end!, 72],
  ];
  // Wide rounding on the lift (soft entry and exit), medium on the plunges, light elsewhere.
  const yAt = smoothedProfile(poly, (d) => (d > M.vortex0! - 60 ? 90 : d > CH0 - 20 && d < CH0 + 560 ? 30 : 16));
  const env: Envelope = {
    w: [[0, 24], [480, 24], [560, 64], [700, 66], [1330, 64], [1420, 46], [1510, 42], [1590, 40], [2255, 40], [2300, 34],
      [2700, 38], [2936, 34], [3109, 32], [3700, 32], [3823, 30], [3849, 24], [3900, 21], [4540, 21], [4572, 22], [4651, 24]],
    // 'open' stretches at the two alt-line mouths: project() hands a hull to a branch only once it is OUTSIDE the main
    // channel (or well above/below it), and soft/hard walls stop hulls at the channel edge, so the inside lane (d 760-850)
    // and the Anvil Bend gutter (d 2290-2380) need a gap in the wall to be enterable.
    wall: [[0, 'hard' as WallKind], [540, 'soft'], [760, 'open'], [850, 'soft'], [1330, 'hard'], [2290, 'open'], [2380, 'hard']],
    waves: [[0, 0.25], [470, 0.25], [540, 1.2], [700, 1.65], [1250, 1.7], [1420, 1.1], [1510, 0.9], [2255, 0.7], [2400, 1],
      [3100, 1.15], [3490, 1.4], [3720, 1.45], [3849, 1], [3900, 0.35], [4572, 0.3], [4651, 0.25]],
    flow: [[0, 2], [470, 2], [540, 1], [1400, 1], [1450, 12], [1510, 15], [2000, 15], [2255, 5], [2400, 4], [3490, 4], [3500, 8],
      [3849, 8], [3900, 12], [4572, 12], [4651, 3]],
    depth: [[0, 14], [480, 14], [540, 45], [1330, 45], [1420, 10], [1510, 3], [1940, 3], [2000, 14], [2255, 14], [2400, 12],
      [3490, 10], [3500, 3.5], [3849, 3.5], [3900, 6], [4572, 6], [4651, 14]],
    // Banked into every turn: negative for right-handers, positive for the left-hand vortex.
    bank: [[0, 0], [520, 0], [560, -8], [715, -8], [756, 0], [816, 0], [850, -8], [1020, -8], [1051, 0],
      [2395, 0], [2430, -16], [2535, -16], [2568, 0], [2936, 0], [2970, -16], [3075, -16], [3109, 0],
      [3650, 0], [3685, -14], [3790, -14], [3823, 0], [3849, 0], [3920, 28], [4500, 28], [4572, 0]],
    slope: [[0, 0], [CH0, 0], [CH0 + 90, 0.25], [CH0 + 100, 1], [CH0 + 170, 1], [CH0 + 190, 0.65], [CH0 + 420, 0.6], [CH0 + 440, 1],
      [CH0 + 470, 1], [CH0 + 490, 0.5], [CH0 + 520, 0.4], [CH0 + 600, 0]],
  };
  const points = toPoints(plan.stations, env, { closed: true });
  points.forEach((p, i) => { p.y = Math.round(yAt(plan.stations[i]!.d) * 100) / 100; });
  const branch: BranchDef = { name: 'Main', kind: 'main', closed: true, risk: 0, targetSpeedKt: 150, points };
  const spline = new TrackSpline([branch]);
  const st = plan.stations;
  const cd = st.map((_, i) => (i < st.length - 1 ? spline.sAtControlPoint(0, i) : spline.mainLength));
  const sOfD = (d: number): number => {
    let i = 0;
    while (i < st.length - 2 && st[i + 1]!.d <= d) i++;
    const a = st[i]!;
    const b = st[i + 1]!;
    return cd[i]! + (cd[i + 1]! - cd[i]!) * ((d - a.d) / (b.d - a.d));
  };
  const S: Record<string, number> = {};
  for (const [k, d] of Object.entries(M)) S[k] = sOfD(d);
  return { plan, branch, spline, sOfD, S };
}

const MAIN = buildMain();
const S = MAIN.S;
const TMP = createTrackSample();

/** World pose of the main loop at spline s, lateral offset u (+ right). heading in degrees (0 = -Z, + left). */
function mainPose(s: number, u = 0): { x: number; y: number; z: number; headingDeg: number } {
  const q = MAIN.spline.sampleAt(0, s, 0, TMP);
  return { x: q.cx + q.rx * u, y: q.cy, z: q.cz + q.rz * u, headingDeg: Math.atan2(-q.tx, -q.tz) / DEG };
}

// ═══════════════════════════ 3. SIDE BRANCHES ═══════════════════════════

/** Spec anchors that are fixed by the brief (spline s on the main loop). */
export const SPEC = { sluiceS: 1840, bridgeS: 2780, cp1: 1380, cp2: 3480, startS: 92 } as const;

interface SideBuild {
  branch: BranchDef;
  stations: Station[];
  length: number; // planar
}

function sideBranch(
  name: string, kind: BranchDef['kind'], risk: number, targetSpeedKt: number, requiresBoost: boolean,
  entryS: number, exitS: number, origin: { x: number; z: number; headingDeg: number },
  draw: (t: Turtle) => void, env: Envelope, yAt: (d: number) => number,
): SideBuild {
  const t = new Turtle(origin.x, origin.z, origin.headingDeg);
  draw(t);
  const points = toPoints(t.stations, env);
  points.forEach((p, i) => { p.y = Math.round(yAt(t.stations[i]!.d) * 100) / 100; });
  const branch: BranchDef = { name, kind, closed: false, risk, targetSpeedKt, points, entryS, exitS };
  if (requiresBoost) branch.requiresBoost = true;
  return { branch, stations: t.stations, length: t.distance };
}

// ── Branch 1: FLOODGATE SLUICE #4 / PENSTOCK (secret shortcut) ──
// Raised gate mouth on the right (island) side of the chute at s 1840, 8.5 m above the water. The whole mouth strip
// (u +25.5, half-width 13.5 -> u 12..39) lies INSIDE the 40 m chute half-width, so a Surge Vault from the chute lands
// on it without crossing the main wall and project() hands the hull over to the stacked branch. The penstock runs
// straight on above the right half of the chute for 260 m (room for the 130-225 kt vault flights to land: the AI wants a
// landing within 165 m, a human at 225 kt flies ~330 m and comes down on the start of the first arc), then sweeps right
// through a 45 deg arc (R 250), a 185 m straight and a 109 deg arc (R 200) across the "island" enclosed by the lower canyon
// (S-run, W-run, N-leg) and fires out of a cliffside nozzle on the N-leg at world (-190, 7.5, 775), 6 m over the river,
// heading 26 deg west of north (the main channel there runs due north): a 86 m flight lands on the centre line (u ~ 0). The
// booster ends at s 420, before the R 200 arc, so the boat is down to ~160 kt there (v^2/R = 32 m/s^2). The nozzle cannot go
// north of z 775 (a gorge wall rib stands there) or further south (the W-run is 62 m away) and needs an exit heading under
// ~30 deg, so the last arc is tighter than the first. Numbers solved offline (nozzle position, heading, length 1022 m).
const PEN = {
  mouthU: 25.5, ledge: 260, bend1R: 250, bend1Deg: 44.721, run1: 185.131, hookR: 200, hookDeg: 109.279,
  mouthRise: 8.5, noseY: 7.5, exitS: 3215,
} as const;

function buildPenstock(): SideBuild {
  const mouth = mainPose(SPEC.sluiceS, PEN.mouthU);
  const yMouth = mouth.y + PEN.mouthRise;
  const a1 = PEN.ledge + PEN.bend1R * PEN.bend1Deg * DEG;
  const a2 = a1 + PEN.run1;
  const total = a2 + PEN.hookR * PEN.hookDeg * DEG;
  const yAt = smoothedProfile([[0, yMouth], [60, yMouth], [260, 19.5], [total, PEN.noseY]], () => 40);
  const env: Envelope = {
    w: [[0, 13.5], [60, 13.5], [100, 13], [total - 60, 13], [total - 20, 14], [total, 15]],
    wall: [[0, 'hard' as WallKind]],
    waves: [[0, 0.2]],
    flow: [[0, 4], [60, 10], [total, 10]],
    depth: [[0, 3]],
    bank: [[0, 0], [PEN.ledge, 0], [PEN.ledge + 50, -10], [a1 - 50, -10], [a1 + 20, -8], [a2 + 40, -8], [total - 20, 0]],
  };
  return sideBranch(
    'Floodgate Sluice #4', 'shortcut', 0.85, 168, true, SPEC.sluiceS, PEN.exitS, mouth,
    (t) => {
      t.straight(PEN.ledge, 20).arc(PEN.bend1R, -PEN.bend1Deg, 12).straight(PEN.run1, 12).arc(PEN.hookR, -PEN.hookDeg, 12);
    },
    env, yAt,
  );
}

// ── Branch 2: GANTRY GRAVEYARD INSIDE LANE (alt) ──
// Cuts the inside of the second reservoir corner, 82 m inside the main centreline, threading the crane legs.
const LANE_EXIT_S = 1280;
function buildLane(): SideBuild {
  const dStart = PLAN.tunnel + PLAN.apron + (Math.PI / 2) * PLAN.reservoirR + 35;
  const sStart = MAIN.sOfD(dStart);
  const origin = mainPose(sStart, 82);
  const env: Envelope = {
    w: [[0, 10]], wall: [[0, 'soft' as WallKind]], waves: [[0, 1.6]], flow: [[0, 1]], depth: [[0, 40]],
    bank: [[0, 0], [30, 0], [60, -8], [140, -8], [170, 0]],
  };
  return sideBranch(
    'Gantry Graveyard Inside Lane', 'alt', 0.5, 150, false, sStart, LANE_EXIT_S, origin,
    (t) => { t.straight(25, 12).arc(68, -90, 20).straight(150, 20).arc(60, 40, 15).arc(60, -40, 15); },
    env, () => 72,
  );
}

// ── Branch 3: ANVIL BEND FLUME (alt) ──
// Inside gutter around the first gorge corner, 52 m inside the main centreline. Hard concrete, fast, tight.
const FLUME_START_S = 2322;
const FLUME_EXIT_S = 2705;
function buildFlume(): SideBuild {
  const origin = mainPose(FLUME_START_S, 52);
  const zCorner = mainPose(S.corner1!).z;
  const env: Envelope = {
    w: [[0, 10]], wall: [[0, 'hard' as WallKind]], waves: [[0, 0.9]], flow: [[0, 5]], depth: [[0, 6]],
    bank: [[0, 0], [90, 0], [120, -14], [170, -14], [190, 0]],
  };
  return sideBranch(
    'Anvil Bend Flume', 'alt', 0.45, 145, false, FLUME_START_S, FLUME_EXIT_S, origin,
    (t) => {
      t.straight(zCorner - origin.z, 20);
      t.arc(PLAN.gorgeR - 52, -90, 20).straight(40, 10).arc(60, 40, 15).arc(60, -40, 15);
    },
    env, (d) => 3.95 - 0.7 * Math.min(1, d / 360),
  );
}


const PENSTOCK = buildPenstock();
const LANE = buildLane();
const FLUME = buildFlume();

const ALL_BRANCH_DEFS: BranchDef[] = [MAIN.branch, PENSTOCK.branch, LANE.branch, FLUME.branch];
const FULL_SPLINE = new TrackSpline(ALL_BRANCH_DEFS);

/** Branch indices in `TrackLayout.branches`. */
export const IRONVALE_BRANCH = { main: 0, penstock: 1, lane: 2, flume: 3 } as const;

const LEN = {
  main: FULL_SPLINE.mainLength,
  pen: FULL_SPLINE.length(1),
  lane: FULL_SPLINE.length(2),
  flume: FULL_SPLINE.length(3),
};

// ═══════════════════════════ 4. SECTORS, LANDMARKS, STRUCTURES (for scenery / HUD) ═══════════════════════════

const r1 = (v: number): number => Math.round(v * 10) / 10;
const clean = (v: number): number => (Math.abs(v) < 0.005 ? 0 : Math.round(v * 100) / 100);

/** Sector ranges on the main loop (spline s). Sector 4 of the brief = outflowRapids + vortexLift + finalRun. */
export const IRONVALE_SECTORS: Record<string, { s0: number; s1: number }> = {
  startTunnel: { s0: 0, s1: 480 },
  upperReservoir: { s0: 480, s1: 1420 },
  megaSpillway: { s0: 1420, s1: 2280 },
  ironGorge: { s0: 2280, s1: 3520 },
  outflowRapids: { s0: 3520, s1: r1(S.vortex0!) },
  vortexLift: { s0: r1(S.vortex0!), s1: r1(S.vortex1!) },
  finalRun: { s0: r1(S.vortex1!), s1: r1(LEN.main) },
};

export interface IronvaleLandmark { branch: number; s: number; u?: number; h?: number; note: string }

const lm = (branch: number, s: number, note: string, u?: number, h?: number): IronvaleLandmark => {
  const o: IronvaleLandmark = { branch, s: r1(s), note };
  if (u !== undefined) o.u = u;
  if (h !== undefined) o.h = h;
  return o;
};

const SPIRAL_MID = (S.vortex0! + S.vortex1!) / 2;
/**
 * The four overflow gates as built by src/tracks/scenery/ironvale/spillwayGates.ts (GATES: side, s): their lips are on the
 * 100.5 m plateau a few metres outside the chute wall, so u = side x (half-width + 6) and the anchor is ~99.5 m up.
 */
const gateLm = (side: -1 | 1, s: number, note: string): IronvaleLandmark => {
  const q = MAIN.spline.sampleAt(0, s, 0, createTrackSample());
  return { branch: 0, s, u: side * Math.round(q.halfWidth + 6), h: Math.round(99.5 - q.cy), note };
};
/** Spline s at a planar offset (m) down the spillway from the crest; the 26 deg plunges add ~13 m of arc. */
const chuteS = (dOff: number): number => MAIN.sOfD(PLAN.reservoirEnd + dOff);
const T1 = { s0: r1(chuteS(170)), s1: r1(chuteS(440)) };
const T2 = { s0: r1(chuteS(470)), s1: r1(chuteS(520)) };

/** Anchor points for scenery, audio and the HUD. u is lateral offset (+ right), h is height above base water. */
export const IRONVALE_LANDMARKS: Record<string, IronvaleLandmark> = {
  // Start tunnel
  startGrid: lm(0, SPEC.startS, 'Front grid row, 12 boats staggered back along the tunnel floor'),
  intakeTunnel: lm(0, 240, 'Turbine intake conduit mid-point: 48 m wide, 28 m vaulted ribs, amber warning strips, water curtains'),
  blastDoors: lm(0, 480, 'Colossal steel blast doors; lightning flash and gale as the reservoir opens up', 0, 14),
  finishGantry: lm(0, 0, 'Neon finish gantry across the tunnel mouth (CP0 / lap line)', 0, 24),
  // Sector 1: upper reservoir and gantry graveyard
  damRim: lm(0, 1400, 'Arch dam crest line seen across the reservoir; spillway lip gantry (CP1) stands here', 0, 4),
  damBody: lm(0, 1420, 'Mass of the 180 m arch dam (see IRONVALE_STRUCTURES.damArch); anchor is the east flank', -120, -30),
  reservoirGantries: lm(0, 900, 'Rusted 80 m shipyard gantry cranes: obstacles at s 615/790/905/1010/1120/1255/1300', 54, 40),
  intakePylons: lm(0, 830, 'Submerged concrete intake pylons (obstacle kind pylon), staggered s 760-1100', 30, 7),
  buoyChains: lm(0, 1000, 'Yellow hazard-buoy chains riding the soft wall line on both sides of the reservoir', -64, 0),
  bargeRampLeft: lm(0, 1196, 'Rusted half-sunk maintenance barge ramp (left), yawed 12 deg inward', -32, 2),
  bargeRampRight: lm(0, 1196, 'Rusted half-sunk maintenance barge ramp (right); its jump snatches the crimson core', 32, 2),
  debrisBoom: lm(0, 1228, 'Floating timber debris boom across the channel between the barges', 0, 1),
  craneHook: lm(0, 1248, 'Swinging crane hook above the crimson core (+9 s), right-hand line', 30, 14),
  // Sector 2: mega-spillway
  spillwayCrest: lm(0, 1420, 'Concrete spillway crest, +72 m; overflow gates left and right; gold core above the lip', 0, 0),
  overflowGates: gateLm(-1, 1472, 'Four overflow-gate waterfalls on the plateau beside the chute (see overflowGateA-D), built by the spillway module'),
  overflowGateA: gateLm(-1, 1472, 'Overflow gate bay 1, left (east) wall'),
  overflowGateB: gateLm(-1, 1594, 'Overflow gate bay 2, left (east) wall'),
  overflowGateC: gateLm(1, 1506, 'Overflow gate bay 3, right (west) wall'),
  overflowGateD: gateLm(1, 1634, 'Overflow gate bay 4, right (west) wall'),
  bafflesTerrace: lm(0, (T1.s0 + T1.s1) / 2, `Baffle terrace T1 (s ${T1.s0}-${T1.s1}): staggered concrete baffle blocks, jump ramps down the spine`, 0, 0),
  bafflesTerrace2: lm(0, (T2.s0 + T2.s1) / 2, `Baffle terrace T2 below plunge B (s ${T2.s0}-${T2.s1})`, 0, 0),
  floodgateSluice4: lm(1, 8, 'Crimson steel floodgate #4: 14 s cycle, raised 8 m above the chute, right (island) side, 340 m straight ledge before the first bend', 0, 0),
  penstockPipe: lm(1, LEN.pen * 0.5, 'Interior high-pressure steel penstock, emergency blue strips; island interior', 0, 0),
  penstockNozzle: lm(1, LEN.pen - 6, 'Cliffside pressure nozzle on the canyon N-leg; Apex Gold Core on the lip', 0, 0),
  stillingBasin: lm(0, 2150, 'Boiling stilling basin at +4 m; volumetric mist billows up the chute', 0, 0),
  // Sector 3: iron gorge
  ironGorge: lm(0, 2400, 'Canyon mouth at the dam toe: rain-slicked brutalist concrete, 34 m half-width', 0, 0),
  retainingWalls: lm(0, 2650, 'Concrete retaining walls with streaming drainage pipes along the W-run', -40, 12),
  fuelBargesGorge: lm(0, 2930, 'Listing fuel barges beside the N-leg corner (obstacles kind barge)', 25.65, 2),
  trussTowers: lm(0, 2740, 'Steel lattice truss towers on the cliff tops either side of the bridge', -46, 35),
  railBridgeDeck: lm(0, SPEC.bridgeS, 'Rusted 120 m freight bridge deck, 24 m over the river; collapses on lap 2 (see structures.bridge)', 0, 24),
  bridgePylonLeft: lm(0, SPEC.bridgeS, 'Left suspension pylon (weakens lap 1, welding sparks)', -31, 0),
  bridgePylonRight: lm(0, SPEC.bridgeS, 'Right suspension pylon', 31, 0),
  railBridgeWreck: lm(0, 2796, 'Tilted left steel arch of the fallen bridge (lap 2+): obstacle wreck + submerged railcar ramp', -18, 4),
  // Sector 4: rapids and vortex lift
  rapids: lm(0, 3560, 'Outflow rapids: whitewater, flow 8 m/s, waves 1.4', 0, 0),
  fuelDrumField: lm(0, 3650, 'Floating explosive fuel drums (hazards, always live)', 0, 0),
  oilBarges: lm(0, 3570, 'Listing oil barges either side of the line (s 3570 left, 3705 right)', -22.55, 2),
  vortexLiftBase: lm(0, S.vortex0!, 'Vortex Lift mouth at 0 m: glowing neon-cyan conduit begins', 0, 8),
  vortexLiftTop: lm(0, S.vortex1!, 'Vortex Lift exit at +72 m, joins the start tunnel approach', 0, 8),
  spiralCentre: lm(0, SPIRAL_MID, 'Axis of the lift: centre sits 92 m to the LEFT of the lane (u = -92) at every point of the spiral', -92, 0),
  // Lighting
  floodlightTowers: lm(0, 1000, 'Amber sodium floodlight towers lining the reservoir shore', 78, 30),
  floodlightTowersSpillway: lm(0, 1700, 'Floodlight towers on the spillway shoulders', 52, 28),
  floodlightTowersGorge: lm(0, 3200, 'Floodlight towers on the canyon rim; crimson alarm beacons at CP2', -44, 30),
  floodlightTowersRapids: lm(0, 3640, 'Floodlight towers over the outflow rapids', 40, 26),
};

const bridgePose = mainPose(SPEC.bridgeS);
const bridgeQ = MAIN.spline.sampleAt(0, SPEC.bridgeS, 0, createTrackSample());
const crestPose = mainPose(S.crest!);
const BRIDGE_HALF_SPAN = 60;
const BRIDGE_DECK_RISE = 24;

/** Extra world geometry the splines do not give. World coordinates (x east, z south, y up), metres. */
export const IRONVALE_STRUCTURES = {
  /**
 * 180 m concrete arch dam: crest circle passes through the spillway crest (crown); convex toward the reservoir. The built dam
 * (spillway module) carries its crest deck at y 142.5 over the 100.5 m plateau the terrain leaves around the chute, so the
 * 180 m is nominal (foundation at -37.5 included) and the face seen from the stilling basin is ~138 m.
 */
  damArch: {
    centreX: r1(crestPose.x), centreZ: r1(crestPose.z + 700), radius: 700, halfSpanDeg: 26,
    crestY: 142.5, baseY: -37.5, height: 180, plateauY: 100.5, visibleFaceFromBasin: 138, crestWidth: 34, spillwayCrownS: 1420,
    abutmentLeft: { x: r1(crestPose.x - 700 * Math.sin(26 * DEG)), z: r1(crestPose.z + 700 - 700 * Math.cos(26 * DEG)) },
    abutmentRight: { x: r1(crestPose.x + 700 * Math.sin(26 * DEG)), z: r1(crestPose.z + 700 - 700 * Math.cos(26 * DEG)) },
  },
  /** Intake monolith containing the 480 m start tunnel (left abutment of the arch). */
  intakeMonolith: { x0: -72, x1: 72, z0: -520, z1: 12, topY: 112, tunnelFloorY: 72, tunnelHeight: 28 },
  /** Straight concrete spillway flume on the arch crown, x constant. */
  spillway: {
    x: r1(crestPose.x), zCrest: r1(crestPose.z), zBasinEnd: r1(mainPose(S.chuteEnd!).z), crestY: 72, basinY: 4,
    plungeA: { s0: r1(chuteS(90)), s1: r1(chuteS(170)) }, plungeB: { s0: r1(chuteS(440)), s1: r1(chuteS(470)) },
    terraceT1: T1, terraceT2: T2,
  },
  /** Cylindrical silo around the Vortex Lift. */
  vortexSilo: {
    // The spiral exits heading north at (0, finalRun) with the axis 92 m to its left: world centre (-R, finalRun).
    centreX: -PLAN.vortexR, centreZ: PLAN.finalRun,
    radius: PLAN.vortexR, outerRadius: PLAN.vortexR + 30, baseY: -8, topY: 104, turns: PLAN.vortexDeg / 360,
    entryS: r1(S.vortex0!), exitS: r1(S.vortex1!), riseM: 72, rotation: 'counter-clockwise (left-hand) viewed from above',
  },
  /** Collapsing rail bridge. canyonDir is the travel direction; the deck spans perpendicular to it. */
  bridge: {
    s: SPEC.bridgeS, centre: { x: r1(bridgePose.x), y: r1(bridgePose.y), z: r1(bridgePose.z) },
    canyonDir: { x: clean(bridgeQ.tx), z: clean(bridgeQ.tz) }, span: 2 * BRIDGE_HALF_SPAN, deckY: r1(bridgePose.y + BRIDGE_DECK_RISE),
    endA: { x: r1(bridgePose.x + bridgeQ.rx * BRIDGE_HALF_SPAN), y: r1(bridgePose.y + BRIDGE_DECK_RISE), z: r1(bridgePose.z + bridgeQ.rz * BRIDGE_HALF_SPAN), side: 'right of travel' },
    endB: { x: r1(bridgePose.x - bridgeQ.rx * BRIDGE_HALF_SPAN), y: r1(bridgePose.y + BRIDGE_DECK_RISE), z: r1(bridgePose.z - bridgeQ.rz * BRIDGE_HALF_SPAN), side: 'left of travel' },
    canyonHalfWidth: r1(bridgeQ.halfWidth), pylonOffsetU: 31, collapseCatastropheId: 'bridgeCollapse',
  },
  /** The gorge "island" the penstock crosses: bounded by S-run (x 360), W-run (z 941) and N-leg (x -228). */
  gorgeIsland: { x0: -196, x1: 320, z0: 262, z1: 904 },
  /** World pose of the penstock mouth and nozzle. */
  penstock: {
    mouth: { x: r1(mainPose(SPEC.sluiceS, PEN.mouthU).x), z: r1(mainPose(SPEC.sluiceS, PEN.mouthU).z) },
    nozzle: (() => {
      const q = FULL_SPLINE.sampleAt(1, LEN.pen, 0, createTrackSample());
      return { x: r1(q.cx), y: r1(q.cy), z: r1(q.cz) };
    })(),
  },
} as const;

// ═══════════════════════════ 5. ITEMS ═══════════════════════════

const B = IRONVALE_BRANCH;
const CAT_ID = 'bridgeCollapse';

const pk = (kind: PickupDef['kind'], s: number, u = 0, h = 0, branch: number = B.main): PickupDef => {
  const o: PickupDef = { branch, s, u, kind };
  if (h) o.h = h;
  return o;
};
const ring = (s: number, u: number, h: number, radius: number): RingDef => ({ branch: B.main, s, u, h, radius });
const hz = (kind: HazardDef['kind'], s: number, u: number, always = false): HazardDef =>
  always ? { branch: B.main, s, u, kind, always: true } : { branch: B.main, s, u, kind };
const ob = (kind: ObstacleDef['kind'], s: number, u: number, radius: number, height: number, branch: number = B.main, catastrophe?: string): ObstacleDef => {
  const o: ObstacleDef = { branch, s, u, radius, height, kind };
  if (catastrophe) o.catastrophe = catastrophe;
  return o;
};

function buildPickups(): PickupDef[] {
  const out: PickupDef[] = [];
  // Blue cells on the racing lines (apex-hugging through the corners, centre line on the straights).
  const blue: Array<[number, number]> = [
    [170, -12], [260, 12], [350, -12], // intake tunnel
    [590, -10], [650, 10], [700, 28], [810, -24], [870, 6], [930, 26], [1040, 0], [1090, -18], // reservoir corners
    [1150, -10], [1330, 14], // dam approach
    [1475, -14], [1605, -12], [1675, 14], [1735, -12], [1930, 10], [2100, -10], // spillway
    [2350, 10], [2480, -18], [2550, 10], [2660, 10], [2850, -12], [2930, 2], [3040, -14], [3220, -12], [3330, -8], [3430, -10], // gorge
    [3560, 12], [3630, -8], [3740, 12], [3810, -12], // rapids
    [3950, 0], [4070, 0], [4190, 0], [4310, 0], [4430, 0], [4550, 0], // vortex lift, along the spiral axis
  ];
  for (const [s, u] of blue) out.push(pk('blue', s, u));
  // Crimson cores: tunnel edges, barge-hook (+9 s), terrace jump line, behind the bridge wreck, behind the drums.
  out.push(pk('crimson', 330, 21), pk('crimson', 430, -21));
  out.push(pk('crimson', 1248, 30, 8)); // under the swinging crane hook: every 130-210 kt flight off the right barge passes it
  out.push(pk('crimson', 1830, -10, 7)); // flying off the last spine ramp on T1
  out.push(pk('crimson', 2840, -28)); // tucked behind the wreck
  out.push(pk('crimson', 3660, 22)); // behind the drum line
  out.push(pk('crimson', 4000, 14)); // outside lane of the lift
  // Apex Gold Cores: above the spillway lip, and inside / at the end of the penstock.
  out.push(pk('gold', 1405, 0, 12));
  out.push(pk('gold', LEN.pen * 0.5, 0, 1.5, B.penstock));
  out.push(pk('gold', LEN.pen - 14, 0, 2, B.penstock));
  // Penstock cells.
  for (const s of [110, 190, 290, 420, 620, 800]) out.push(pk('blue', s, s % 2 === 0 ? 4 : -4, 0, B.penstock));
  out.push(pk('crimson', LEN.pen * 0.75, 0, 0, B.penstock));
  // Inside lane (reservoir) and anvil flume (gorge).
  for (const s of [60, 135, 250, 320]) out.push(pk('blue', s, 0, 0, B.lane));
  out.push(pk('crimson', 190, 0, 0, B.lane));
  for (const s of [50, 130, 220]) out.push(pk('blue', s, 0, 0, B.flume));
  out.push(pk('crimson', 285, 0, 0, B.flume));
  return out;
}

function buildRings(): RingDef[] {
  // Course order (ascending main s). Aerial rings (h >= 6): barge jump, crest, both plunges, the whole lift.
  // Past the s 1540 ring a hull is in the air for seconds, anywhere from 0 m up (braked) to 35 m up (boosting), and
  // cannot change course, so the next three rings wait at s 1735-1845 where those flights have come down again, on a
  // gentle line clear of the baffle-ramp spine (u -15..-5). tests/tracks-ironvale flies the chain with the real hulls.
  return [
    ring(190, 0, 2.2, 6.5), ring(300, -8, 2.2, 6), ring(410, 8, 2.2, 6), ring(540, 0, 2.5, 6), ring(640, -14, 2.2, 6),
    ring(745, 20, 2.2, 6), ring(840, 28, 2.5, 6), ring(950, 24, 2.2, 6), ring(1060, 4, 2.2, 6), ring(1140, -14, 2.2, 6),
    ring(1252, 30, 8.5, 5), ring(1345, 0, 2.2, 6), ring(1440, 0, 8, 6), ring(1540, 0, 7, 6), ring(1735, 0, 5, 6),
    ring(1790, 5, 3, 6), ring(1845, 1, 3, 6), ring(1900, 0, 8, 6), ring(2050, 0, 2.5, 6), ring(2230, -12, 2.5, 6),
    ring(2420, 18, 2.5, 5.5), ring(2560, 14, 2.5, 5.5), ring(2700, -10, 2.5, 5.5), ring(2860, 12, 2.5, 5.5),
    ring(3010, -6, 2.5, 5.5), ring(3230, 8, 2.5, 5.5), ring(3420, -10, 2.5, 5.5), ring(3600, 6, 2.5, 5.5),
    ring(3720, -8, 2.5, 5.5), ring(3960, 0, 7.5, 6), ring(4130, 0, 8, 6), ring(4300, 0, 8, 6), ring(4470, 0, 8, 6),
    ring(4640, 0, 2.2, 6),
  ];
}

function buildRamps(): RampDef[] {
  return [
    // Twin angled barge ramps over the debris boom (barge hulls, yawed 12 deg toward the centre line).
    { branch: B.main, s: 1196, u: -32, width: 12, length: 26, height: 5.5, kind: 'barge', yawDeg: 12 },
    { branch: B.main, s: 1196, u: 32, width: 12, length: 26, height: 5.5, kind: 'barge', yawDeg: -12 },
    // Baffle jump ramps down the left-of-centre spine of terrace T1 (u -10: kept clear of the sluice #4 ledge on the right,
    // so the AI does not read them as a feeder ramp for the penstock mouth; the vault is the way in).
    { branch: B.main, s: 1700, u: -10, width: 10, length: 16, height: 3.2, kind: 'baffle' },
    { branch: B.main, s: 1750, u: -10, width: 10, length: 16, height: 3.2, kind: 'baffle' },
    { branch: B.main, s: 1800, u: -10, width: 10, length: 16, height: 3.4, kind: 'baffle' },
    // Submerged railcar deck: exists only once the bridge has hit the river.
    { branch: B.main, s: 2806, u: 6, width: 14, length: 30, height: 1.6, kind: 'railcar', yawDeg: -8, catastrophe: CAT_ID },
    { branch: B.main, s: 3330, u: 10, width: 10, length: 18, height: 2.6, kind: 'stone' }, // concrete outfall apron (right: the nozzle exit lands left of it)
    { branch: B.main, s: 3540, u: 8, width: 12, length: 20, height: 2.4, kind: 'reef' }, // rock reef: hop over the drum field
    { branch: B.lane, s: 150, u: 3, width: 7, length: 12, height: 2.2, kind: 'wood' }, // jetty plank in the inside lane
  ];
}

function buildObstacles(): ObstacleDef[] {
  const out: ObstacleDef[] = [];
  // 80 m gantry cranes (legs) and submerged intake pylons in the reservoir.
  // The crane at s 1255 stands 6 m further out than its neighbours: at u -54 it formed a pocket with the sunken barge
  // at s 1244 that stopped the widest hulls dead (rivals could sit there until they missed the finish).
  for (const [s, u] of [[615, -54], [790, -56], [905, 56], [1010, -54], [1120, 54], [1255, -60], [1300, 54]] as const) {
    out.push(ob('crane', s, u, 3.5, 80));
  }
  for (const [s, u] of [[760, -34], [830, 30], [880, -12], [960, 32], [1040, -30], [1100, 20]] as const) {
    out.push(ob('pylon', s, u, 4.5, 14));
  }
  out.push(ob('crane', 110, -5, 3.2, 80, B.lane), ob('crane', 230, 5, 3.2, 80, B.lane));
  // Half-sunk barge hulls behind the boom.
  out.push(ob('barge', 1244, -44, 8, 5), ob('barge', 1244, 44, 8, 5));
  // Concrete baffle blocks on the chute edges, staggered (terraces T1 and T2).
  // u +-36.55 puts each block flush against the chute wall (half width 40; the acceptance test keeps 0.4 m inside the edge): a 4 m crack behind a block is a
  // trap that wedges wide hulls on the 0.63 slope (the Kraken sat there at 0 kt for 12 s in the headless AI race).
  for (let i = 0; i < 8; i++) out.push(ob('baffle', 1620 + i * 30, i % 2 === 0 ? -36.55 : 36.55, 3, 5.5));
  out.push(ob('baffle', 1905, -30, 3, 5), ob('baffle', 1925, 30, 3, 5));
  // Gorge: rocks, listing fuel barges, bridge pylons, the fallen arch.
  out.push(ob('rock', 2370, -24, 4, 6.4), ob('rock', 3010, 22, 4, 6.4), ob('rock', 3410, 20, 4, 6.4));
  // Moored hard against the gorge walls (a 2-4 m crack between hull and wall wedges boats).
  out.push(ob('barge', 2930, 25.65, 8, 5), ob('barge', 3340, -23.55, 8, 5));
  out.push(ob('pier', SPEC.bridgeS, -31, 5.2, 34), ob('pier', SPEC.bridgeS, 31, 5.2, 34));
  // The tilted LEFT steel arch of the fallen bridge: a solid cylinder (r 9), so "weave under the arch" is realised as weaving
  // around it (the open lane is on the right, with the submerged railcar ramp for the vault line).
  out.push(ob('wreck', 2796, -18, 9, 14, B.main, CAT_ID));
  // Rapids: oil barges.
  out.push(ob('barge', 3570, -22.55, 9, 5), ob('barge', 3705, 22.55, 9, 5), ob('rock', 3780, -14, 4, 6.4));
  return out;
}

function buildDestructibles(): DestructibleDef[] {
  return [
    { branch: B.main, s: 590, u: -24, width: 8, height: 7, depth: 3, kind: 'scaffold' },
    // THE DEBRIS BOOM (s 1228): eight timber rafts, 14.5 m each, bank to bank except an 11 m gap on the centre line (u -5.5..5.5).
    // Everything else is collidable: vault over it from a barge ramp, smash it in Overdrive, or pay the speed. The scenery's
    // reservoirBoom.ts has to leave the same gap.
    ...[-56.25, -41.75, -27.25, -12.75, 12.75, 27.25, 41.75, 56.25].map((u): DestructibleDef => ({ branch: B.main, s: 1228, u, width: 14.5, height: 1.4, depth: 4, kind: 'raft' })),
    { branch: B.main, s: 1398, u: -16, width: 12, height: 3.2, depth: 1.6, kind: 'barricade' },
    { branch: B.main, s: 1960, u: 14, width: 10, height: 4, depth: 2, kind: 'pier' },
    { branch: B.main, s: 3075, u: -8, width: 8, height: 7, depth: 3, kind: 'scaffold' },
    { branch: B.main, s: 3650, u: 0, width: 14, height: 1.4, depth: 4, kind: 'raft' },
    { branch: B.penstock, s: 330, u: 0, width: 9, height: 7, depth: 1.5, kind: 'masonry' },
  ];
}

function buildHazards(): HazardDef[] {
  const out: HazardDef[] = [];
  // Mines (Hazard Gauntlet only). None within 160 m of the grid.
  for (const [s, u] of [[700, -22], [880, 6], [980, -26], [1100, -10], [2090, -20], [2180, 14], [2660, -16], [2960, 14], [3180, -12], [3380, 10]] as const) {
    out.push(hz('mine', s, u));
  }
  // Debris chains (Gauntlet only): across the boom, in the gorge.
  for (const [s, u] of [[1238, -14], [1238, 12], [2880, -8], [3395, -8], [1350, 20]] as const) out.push(hz('debris', s, u));
  // Outflow rapids: fuel drums are live in EVERY mode.
  for (const [s, u] of [[3545, -14], [3575, 12], [3605, -6], [3640, 16], [3665, -18], [3700, 4], [3745, -12], [3790, 14]] as const) {
    out.push(hz('drum', s, u, true));
  }
  return out;
}

export function createIronvaleLayout(): TrackLayout {
  const branches = ALL_BRANCH_DEFS.map((b) => ({ ...b, points: b.points.map((p) => ({ ...p })) }));
  const checkpoints: CheckpointDef[] = [
    { s: 0, bonus: 14, name: 'Turbine Intake Finish Gantry' },
    { s: 780, bonus: 14, name: 'Gantry Graveyard Buoy Arch' },
    { s: SPEC.cp1, bonus: 16, name: 'Spillway Lip Gantry' },
    { s: 2280, bonus: 14, name: 'Stilling Basin Arch' },
    { s: SPEC.cp2, bonus: 16, name: 'Canyon Steel Arch' },
    { s: 3880, bonus: 14, name: 'Vortex Mouth Arch' },
  ];
  // The gate spans the penstock's whole width at s 8 (half-width 13.5: 2 x (13.5 - 0.4) is the widest the shared footprint
  // test allows, leaving 0.4 m each side, less than a hull beam) and its full 16 m tunnel height.
  const gates: GateDef[] = [{ branch: B.penstock, s: 8, u: 0, id: 'sluice4', width: 26.2, height: 16, period: 14, openFraction: 0.5 }];
  const curtains: CurtainDef[] = [
    ...[140, 230, 330, 420].map((s) => ({ branch: B.main, s, u: 0, width: 40, height: 24 })),
    { branch: B.penstock, s: 16, u: 0, width: 24, height: 11 },
    { branch: B.penstock, s: LEN.pen - 22, u: 0, width: 24, height: 10 },
  ];
  const tunnels: TunnelDef[] = [
    { branch: B.main, s0: 0, s1: 480, height: 28, kind: 'intake' },
    { branch: B.penstock, s0: 12, s1: LEN.pen, height: 16, kind: 'penstock' },
    { branch: B.main, s0: r1(S.vortex0!), s1: r1(S.vortex1!), height: 26, kind: 'vortex' },
    { branch: B.main, s0: r1(S.vortex1!), s1: Math.floor(LEN.main), height: 28, kind: 'intake' },
  ];
  const bridge = IRONVALE_STRUCTURES.bridge;
  const impactDir = { x: bridge.canyonDir.x, z: bridge.canyonDir.z };
  return {
    id: 'ironvale', laps: 3, branches, startS: SPEC.startS, initialCountdown: 28, checkpoints,
    pickups: buildPickups(), ramps: buildRamps(), obstacles: buildObstacles(), destructibles: buildDestructibles(),
    rings: buildRings(), hazards: buildHazards(),
    boosters: [
      { branch: B.penstock, s0: 40, s1: 420, accel: 12, maxKt: 180, kind: 'penstock' },
      { branch: B.main, s0: r1(S.vortex0! + 40), s1: r1(S.vortex1! - 20), accel: 7, maxKt: 178, kind: 'vortex' },
    ],
    gates, curtains, tunnels,
    catastrophes: [{
      id: CAT_ID, name: 'Rail Bridge Collapse', kind: 'bridge', triggerLap: 2, triggerS: 2455, impactDelay: 2.7,
      x: bridge.centre.x, y: bridge.centre.y, z: bridge.centre.z, dirX: impactDir.x, dirZ: impactDir.z,
      waves: [
        // 7 m curling tidal bore racing UPSTREAM (against the travel direction) through the oncoming pack.
        {
          shape: 'bore', x: bridge.centre.x, z: bridge.centre.z, baseY: bridge.centre.y, dirX: -impactDir.x, dirZ: -impactDir.z,
          speed: 26, amplitude: 7, width: 14, halfSpan: 40, duration: 14, delay: 0.1,
        },
        // 35 m wall of water: a tall splash ring that spreads over the basin.
        {
          shape: 'ring', x: bridge.centre.x, z: bridge.centre.z, baseY: bridge.centre.y, dirX: 0, dirZ: 0,
          speed: 22, amplitude: 3.6, width: 9, halfSpan: 150, duration: 9, delay: 0,
        },
      ],
    }],
    par: { race: 170, slalom: [62, 69, 78], gauntlet: [66, 74, 84] },
  };
}
