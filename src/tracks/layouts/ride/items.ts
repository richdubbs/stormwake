/**
 * SYNESTHESIA RAPIDS (theme-park ride): the ITEMS of the main loop and the pieces of the set that stand on the hidden routes'
 * doorsteps (docs/tracks/synesthesia-ride-design.md, sections 2-4 and appendix B). Plain data in, plain data out: the
 * simulation reads only what these functions return, through the layout assembled in layouts/synesthesia.ts.
 *
 * HOW THE NUMBERS ARE WRITTEN. Every table row is `[real s, lane fraction, ...]`. A lane fraction is -1..1 across the room
 * the item has: u = f * (half width at s - margin - footprint), so a row says "left of the middle by half the room" and stays
 * inside the channel whatever main.ts later does to the width (Part 23 tunes widths). The `s` are REAL main-loop arc length,
 * the same numbers as ride/landmarks.ts, whose tests pin them to the geometry. u + is right of travel, h is metres over the
 * local water. Everything is built from the main loop alone (a spline of branch 0), so this file does not need the routes:
 * tests/ride-items.test.ts checks it against the main loop on its own.
 *
 * WHAT IS HERE.
 *  - main-line pickups (42 and the air-only eye), 22 ground rings and 4 aerial rings (the arc of the superjump), 21 hazards, 15
 *    obstacles, 3 main-line smashables and 5 caches (a cache is a breakable strip on a rail with two crimson pods behind it);
 *  - the three main-line ramps (lip, organ, heart), the two booster runs, the veils, the whale jaws, the painted falls of the
 *    Grotto and the mirror of the Mirror World, checkpoints, soft landing zones, the vortex tube;
 *  - the scenery anchors the effects hang on (arches, hoops, portals, sectors, monoliths) and the pars;
 *  - the one route-side piece that depends on how long a built route is: the second mirror at the end of the Mirror World.
 *    Everything else that lies ON a route (its pods and ring, the iris, the panel and membrane, the fallen pipe and petal
 *    ramps, the two catastrophes) is routes.ts's RIDE_ROUTE_ITEMS and is only merged in by layouts/synesthesia.ts.
 *
 * WHAT A LANE FRACTION CANNOT SAY, the rules the tests hold (tests/ride-items.test.ts and tests/synesthesia-layout.test.ts):
 *  - no obstacle or hazard in a soft landing zone, none in the lap-start grid (s 60-260), none standing in a doorway window on
 *    the doorway's own side;
 *  - nothing stands in the vortex tube, and no hazard or obstacle within 60 m of a ramp;
 *  - the two bass ramps want nearly straight water after them (the AI treats a ramp it cannot land from as a block and crawls
 *    past it): main.ts keeps the heart ramp's run straight; the organ ramp's run bends into the Bell Tower 126 m on.
 *    The organ ramp stands right of centre (u +7, aimed 4 deg left into the Bell Tower bend): the fallen pipe lies beside it on the left, and while the two overlapped
 *    across the channel the boats lined up on the pipe left from the organ ramp's edge and flew over it
 */
import {
  createTrackSample,
  type BoosterDef, type CheckpointDef, type CurtainDef, type DestructibleDef,
  type HazardDef, type LandingZone, type ObstacleDef, type PickupDef, type RampDef, type RingDef, type TrackLayout,
  type TrackSample, type TunnelDef,
} from '../../../core/types';
import { TrackSpline } from '../../TrackSpline';
import {
  RIDE_BOOSTER_S, RIDE_CHECKPOINT_S, RIDE_LANDING_ZONE_S, RIDE_LANDMARKS,
} from './landmarks';
import { buildRideMain } from './main';

const MAIN = 0;

// ───────────────────────────── the main loop's own spline ─────────────────────────────

let mainSplineMemo: TrackSpline | null = null;
/** A spline of the main loop alone (never mutated). Built once. */
export function rideMainSpline(): TrackSpline {
  if (!mainSplineMemo) mainSplineMemo = new TrackSpline([buildRideMain()]);
  return mainSplineMemo;
}

const scratch: TrackSample = createTrackSample();
/** Half width of the main water at real distance s. */
function hwAt(s: number): number {
  return rideMainSpline().sampleAt(MAIN, s, 0, scratch).halfWidth;
}
const r1 = (x: number): number => Math.round(x * 10) / 10;
/**
 * Lateral offset for lane fraction f at s: f = +1 puts an item of the given footprint (m, half its width) just inside the
 * right wall, -1 just inside the left wall, 0 on the centre line. `margin` is what the tests ask the wall to keep free (0.4).
 */
export function rideLane(s: number, f: number, footprint = 0, margin = 0.6): number {
  const room = Math.max(0, hwAt(s) - margin - footprint);
  return r1(Math.max(-1, Math.min(1, f)) * room);
}

// ───────────────────────────── the superjump arc ─────────────────────────────

/** Decorative neon hoops on the superjump arc: past the lip by 56, 106, 156 and 206 m. The third carries the air-only eye. */
export const RIDE_MANDALAS: ReadonlyArray<{ s: number; h: number; radius: number; innerClear: number }> = [
  { s: RIDE_LANDMARKS.lip.s + 56, h: 17, radius: 31, innerClear: 26 },
  { s: RIDE_LANDMARKS.lip.s + 106, h: 43, radius: 31, innerClear: 26 },
  { s: RIDE_LANDMARKS.lip.s + 156, h: 58, radius: 31, innerClear: 26 },
  { s: RIDE_LANDMARKS.lip.s + 206, h: 52, radius: 31, innerClear: 26 },
];

/** Index of the hoop that carries the air-only gold eye (ego.ts draws that one as the eye). */
export const RIDE_EYE_HOOP = 2;
/**
 * The gold core of secret J: in the upper half of the eye hoop, 24 m above its centre (the hoop's radius is 31), 2.5 m right of
 * the centre line. FITTED BY SWEEP (tests/ride-sweeps.test.ts, acceptance AC-12). An un-vaulted flight off the Ego Lip peaks
 * 55-63 m over the water (59 m at this hoop); a Surge Vault carries the arc to 74-87 m at the same place and holds that plateau
 * from about 150 to 210 m past the lip, so the eye sits in the middle of it at 82 m (the pickup grabs within 3.8 m sideways and
 * 4.5 m up). The 2.5 m sideways is where the flights are: leaving the vortex hairpin, a pilot that steers straight crosses the
 * hoop 0-6.5 m right of the centre line (median +2.5 m). Headless, 46 of the 48 vaulted flights of that pilot collect it, none
 * of the 432 un-vaulted flights of both pilots does (the highest of them is 19 m under it). The pilot the design measured the
 * jump with swings 25 m either side of the line in the air and collects it in 9 of 48: no pickup could be caught by that.
 * The first guess (70 m up, on the centre line) was caught by 5 of 9 vaults flown by the game AI.
 */
export const RIDE_EYE = {
  s: RIDE_MANDALAS[RIDE_EYE_HOOP]!.s, u: 2.5, h: RIDE_MANDALAS[RIDE_EYE_HOOP]!.h + 24,
} as const;

// ───────────────────────────── pickups ─────────────────────────────

type PodKind = 'B' | 'C' | 'G';
const POD_KIND = { B: 'blue', C: 'crimson', G: 'gold' } as const;

/**
 * [s, lane, kind, h?]. About one blue pod every 130 m (the stand-in the AI raced was one every 118 m), the crimsons at the
 * ride's high points. The crimson at s 2945 hangs 7 m up, over the flight off the organ ramp. The only main-line gold is the
 * air-only "third eye" (secret J), 156 m past the lip in the third hoop of the superjump, where RIDE_EYE says (fitted by the
 * sweep of tests/ride-sweeps.test.ts, AC-12). The routes pay their own pods (routes.ts).
 *
 * NO POD IN THE MIDDLE OF THE LAST 100 m BEFORE THE LIP. Fuel is seconds of Overdrive: a blue pod is 4 s. At lane -0.3 the pod at
 * s 4350 (62 m before the lip) was in the path of the sweep's wobbling pilot, refilled its tank at the foot of the ramp, kept
 * Overdrive on to the lip and flew the fastest hull (phantom, Overdrive on from 125 kt) 543 m past it: 113 m over the 430 m
 * of AC-11, 61 m short of the 604 m where the first bend begins. On the left wall (lane -0.85) no line that holds the middle
 * picks it up, and the same sweep ends 154-416 m past the lip.
 */
const POD_TABLE: ReadonlyArray<readonly [s: number, f: number, kind: PodKind, h?: number]> = [
  [175, -0.5, 'B'], [240, 0.45, 'B'], [335, -0.3, 'B'], [410, 0.55, 'B'], [520, -0.5, 'C', 1.2], [610, 0.4, 'B'],
  [700, -0.2, 'B'], [805, 0, 'B'], [885, 0.35, 'B'], [980, -0.4, 'B'], [1120, -0.45, 'B'], [1215, 0.4, 'C', 1.2],
  [1335, -0.3, 'B'], [1445, 0.5, 'B'], [1565, 0, 'B'], [1675, -0.45, 'B'], [1790, 0.3, 'B'], [1905, -0.5, 'B'],
  [2020, 0.4, 'B'], [2135, -0.35, 'C', 1.2], [2225, 0.45, 'B'], [2395, -0.2, 'B'], [2490, 0.35, 'B'], [2580, -0.4, 'B'],
  [2660, 0, 'B'], [2790, -0.55, 'B'], [2855, 0.3, 'B'], [2945, 0, 'C', 7], [3080, -0.45, 'B'], [3175, -0.4, 'B'],
  [3285, 0.4, 'B'], [3395, -0.35, 'B'], [3485, 0.3, 'B'], [3595, -0.2, 'B'], [3850, 0, 'B'], [3990, -0.3, 'B'],
  [4105, 0.5, 'C', 1.2], [4255, 0, 'B'], [4350, -0.85, 'B'], [4640, 0.4, 'B'], [4755, -0.35, 'B'], [4830, 0.3, 'B'],
  // the air-only third eye, in the third hoop of the superjump (RIDE_EYE; its lane is the absolute u of RIDE_EYE, below)
  [RIDE_EYE.s, 0, 'G', RIDE_EYE.h],
];

export function buildRidePickups(): PickupDef[] {
  return POD_TABLE.map(([s, f, k, h]): PickupDef => {
    const def: PickupDef = { branch: MAIN, s, u: k === 'G' ? RIDE_EYE.u : rideLane(s, f, 1.5, 0.5), kind: POD_KIND[k] };
    if (h !== undefined) def.h = h;
    return def;
  });
}

// ───────────────────────────── rings ─────────────────────────────

/**
 * 22 ground rings about 190 m apart, then the 4 aerial rings of the superjump arc (the shipped offsets from the lip: the
 * flight off the 12 degree climb and the 35 degree face is unchanged). 26 on the main loop plus one on each route that skips
 * main rings makes the 28-36 of the layout rule. Course order.
 */
const RING_LANES = [-0.5, 0.4, -0.3, 0.5, -0.45, 0.2, -0.55, 0.35, 0, -0.4, 0.5, -0.25, 0.3, -0.5, 0.45, -0.2, 0.4, -0.35, 0.25, -0.45, 0.35, 0];
export const RIDE_RING_S: readonly number[] = RING_LANES.map((_, k) => 175 + k * 190);

/** The four aerial rings: [offset past the lip, height over the water, radius]. */
const AERIAL_RINGS: ReadonlyArray<readonly [past: number, h: number, radius: number]> = [
  [78, 25.5, 7], [118, 49, 7], [158, 58.5, 7], [208, 52, 8],
];

export function buildRideRings(): RingDef[] {
  const out: RingDef[] = RIDE_RING_S.map((s, k): RingDef => ({
    branch: MAIN, s, u: rideLane(s, RING_LANES[k]!, 5.5, 0.6), h: 2.4, radius: 5.5,
  }));
  const lip = RIDE_LANDMARKS.lip.s;
  for (const [past, h, radius] of AERIAL_RINGS) out.push({ branch: MAIN, s: lip + past, u: 0, h, radius });
  return out;
}

// ───────────────────────────── hazards ─────────────────────────────

/**
 * 21 hazards, 7 of each kind, none `always` (Hazard Gauntlet only). On the wide water only: none in the lap-start grid, a
 * soft landing zone, the tube, the tomb corridor or a doorway window, and none within 60 m of a ramp.
 */
const HAZARD_TABLE: ReadonlyArray<readonly [s: number, f: number, kind: HazardDef['kind']]> = [
  [330, 0.55, 'mine'], [470, -0.45, 'drum'], [790, 0.5, 'debris'], [930, -0.4, 'mine'], [1120, 0.35, 'drum'],
  [1290, -0.4, 'debris'], [1450, 0.2, 'mine'], [1560, -0.35, 'drum'], [1700, 0.4, 'drum'], [1860, -0.4, 'debris'],
  [2000, 0.3, 'mine'], [2060, 0.35, 'debris'], [2160, -0.35, 'drum'], [2330, -0.3, 'debris'], [2440, 0.2, 'mine'],
  [2540, -0.3, 'debris'], [2575, 0.3, 'mine'], [3040, 0, 'drum'], [3150, -0.4, 'debris'], [3290, 0.4, 'mine'],
  [3480, -0.35, 'drum'],
];

export function buildRideHazards(): HazardDef[] {
  return HAZARD_TABLE.map(([s, f, kind]): HazardDef => ({ branch: MAIN, s, u: rideLane(s, f, 1.5, 0.5), kind }));
}

// ───────────────────────────── obstacles ─────────────────────────────

/**
 * Glowing arches whose legs are pylon obstacles at the channel edge (|u| = legU). Only two stand here: the lotus arches of
 * the design at s 60 and s 660 would put legs inside the soft landing zones 0-160 and 589-751 (a landing must not meet a
 * pylon), so those two are look-only set pieces (RIDE_LANDMARKS.lotusArchA / lotusArchC). The petals clear `crownH`.
 */
export const RIDE_ARCHES: ReadonlyArray<{ id: string; branch: number; s: number; legU: number; crownH: number; radius: number }> = [
  { id: 'lotusArchB', branch: MAIN, s: 330, legU: 24.4, crownH: 26, radius: 1.8 },
  { id: 'skyLagoonArch', branch: MAIN, s: 1950, legU: 25, crownH: 26, radius: 2 },
];

/**
 * Columns of the Bell Tower's outer wall, the crypt and the tomb corridor, and rocks of the sky river. They all stand toward the
 * walls (lane 0.7-0.92) and leave the middle open: columns in the line (a crypt slalom at lane 0.5, two nave columns at 0.85) cost
 * the AI field up to 9 s of best three-lap time, while the same columns against the wall are still a corridor of columns to look
 * at and an obstacle to any boat that drifts. None stands in the nave: both its walls are doorways (H left, G right), the organ
 * ramp's flight and The Drop's fallen pipe lie in it, and a column there put 50-60 wall events a race at the tower's first bend.
 */
const OBSTACLE_TABLE: ReadonlyArray<readonly [s: number, f: number, radius: number, height: number, kind: ObstacleDef['kind']]> = [
  [3260, 0.92, 1.8, 24, 'column'],
  // 22 m, not 24, for these three: the tower's upper turn (main s 3010-3120) and the Mirror World (secret G) have their water 28-30 m up,
  // right over the tomb corridor, and a cylinder counts by height only. A 24 m column reached 28-29 m: its top stood in the hull's height
  // band up there, with the wedge it carries for squeezing the wall. The one at s 3565 was a stop in the middle of the channel at main
  // s 3077, where a boat comes down off the organ ramp (97 kt to 40 in one tick, nothing to see); the one at s 3595 took 26-60 kt off a
  // boat at Mirror World s 81-96 (tests/review-synesthesia-mirror-world.test.ts). tests/synesthesia-ramps.test.ts holds every cylinder
  // of the course clear of the water above it.
  [3535, 0.92, 1.8, 22, 'column'], [3565, -0.92, 1.8, 22, 'column'], [3625, -0.92, 1.8, 24, 'column'],
  [3595, 0.92, 1.8, 22, 'column'],
  [3750, -0.92, 1.8, 24, 'column'],
  [1980, -0.7, 2.2, 3, 'rock'], [2160, 0.7, 2.2, 3, 'rock'], [2420, 0.7, 2.4, 3, 'rock'], [2480, -0.7, 2.4, 3, 'rock'],
  [3470, 0.7, 2.2, 3, 'rock'],
];

export function buildRideObstacles(): ObstacleDef[] {
  const out: ObstacleDef[] = [];
  for (const a of RIDE_ARCHES) {
    for (const side of [-1, 1] as const) {
      out.push({ branch: a.branch, s: a.s, u: side * a.legU, radius: a.radius, height: 30, kind: 'pylon' });
    }
  }
  for (const [s, f, radius, height, kind] of OBSTACLE_TABLE) {
    out.push({ branch: MAIN, s, u: rideLane(s, f, radius, 0.6), radius, height, kind });
  }
  return out;
}

// ───────────────────────────── destructibles and caches ─────────────────────────────

/** [s, lane (centre of the box), width, height, depth, kind]: the three plain smashables on the main loop. */
const SMASH_TABLE: ReadonlyArray<readonly [s: number, f: number, width: number, height: number, depth: number, kind: DestructibleDef['kind']]> = [
  [1680, 0.4, 7, 4, 3, 'barricade'],
  [2500, -0.45, 11, 1.4, 7, 'raft'],
  [4700, 0.6, 9, 4, 3, 'barricade'],
];

/**
 * The five caches: a breakable strip on the rail, two crimson pods behind it. `side` is the wall (+1 right). Three are the
 * design's (section 3), the Corkscrew's and the Bell Tower's come from section 4 (an event every few seconds inside the two
 * long turns). Landmarks: cacheLift, cacheCorkscrew, cacheCoaster, cacheRose, cacheTower.
 */
export interface RideCache { id: string; s: number; side: -1 | 1; kind: DestructibleDef['kind']; width: number; height: number; depth: number }
export const RIDE_CACHES: readonly RideCache[] = [
  { id: 'cacheLift', s: RIDE_LANDMARKS.cacheLift.s, side: RIDE_LANDMARKS.cacheLift.side, kind: 'barricade', width: 6, height: 4.5, depth: 3 },
  { id: 'cacheCorkscrew', s: RIDE_LANDMARKS.cacheCorkscrew.s, side: RIDE_LANDMARKS.cacheCorkscrew.side, kind: 'scaffold', width: 6, height: 5, depth: 3 },
  { id: 'cacheCoaster', s: RIDE_LANDMARKS.cacheCoaster.s, side: RIDE_LANDMARKS.cacheCoaster.side, kind: 'barricade', width: 6, height: 4.5, depth: 3 },
  { id: 'cacheRose', s: RIDE_LANDMARKS.cacheRose.s, side: RIDE_LANDMARKS.cacheRose.side, kind: 'masonry', width: 6, height: 5, depth: 3 },
  { id: 'cacheTower', s: RIDE_LANDMARKS.cacheTower.s, side: RIDE_LANDMARKS.cacheTower.side, kind: 'barricade', width: 6, height: 4.5, depth: 3 },
];

export function buildRideDestructibles(): DestructibleDef[] {
  const out: DestructibleDef[] = [];
  for (const c of RIDE_CACHES) {
    // the strip hugs the rail: its outer edge is 0.8 m inside the wall
    out.push({ branch: MAIN, s: c.s, u: r1(c.side * (hwAt(c.s) - 0.8 - c.width / 2)), width: c.width, height: c.height, depth: c.depth, kind: c.kind });
  }
  for (const [s, f, width, height, depth, kind] of SMASH_TABLE) {
    out.push({ branch: MAIN, s, u: rideLane(s, f, width / 2, 0.8), width, height, depth, kind });
  }
  return out;
}

/** The two crimson pods behind each cache: just past the strip, in its lane, on the wall side so the free lanes cannot reach them. */
export function buildRideCachePods(): PickupDef[] {
  const out: PickupDef[] = [];
  for (const c of RIDE_CACHES) {
    const u = r1(c.side * (hwAt(c.s) - 2.2));
    for (const ds of [5, 10]) out.push({ branch: MAIN, s: c.s + ds, u, kind: 'crimson', h: 1.2 });
  }
  return out;
}

// ───────────────────────────── ramps ─────────────────────────────

/**
 * Where the ramps stand in layout.ramps for the routes they feed (SecretDef.feederRamps): the heart ramp, the fallen pipe and the
 * petal. Passed to buildRideRoutes; the fallen pipe and the petal are routes.ts's, appended after the three ramps built here.
 */
export const RIDE_FEEDER_RAMPS = { heart: 2, organ: 3, bloom: 4 } as const;

/**
 * The bass ramps climb in four steps on the build kicks to their peak on the sub boom: the organ ramp from 2.4 m to 4.2 m,
 * the heart ramp from 3.7 m to 4.7 m. THE REST HEIGHT IS A JUMP TOO. At 1.2 m the wedge, whose base is at the water of its
 * centre on a falling stretch, had its foot more than a metre under water and a deck of 2 to 3 degrees: a boat arriving on
 * the wrong beat got a bump. Now every phase of the phrase throws a boat at 70 kt and up for 0.8 s or more
 * (tests/synesthesia-ramps.test.ts). THE WAY INTO THE HEART DOES NOT KEEP TIME ANY MORE: it was meant to open on the peak of
 * the beat alone, and a player cannot choose the beat on which they arrive, so the ledge is now reached on every beat and the
 * heart ramp moves 1 m, not 2.3 m. Both decks are off the surface hug (RampDef.hugOff), which pulled a slow hop straight back
 * down. The heart deck also has a ceiling on the flight it gives (RampDef.launchMaxVy): it keeps fast hulls under the
 * ribcage dome 30 m up and brings them down on the ledge instead of past it.
 */
const BASS = { rest: 2.4, offsetBeats: 0 } as const;
const HEART_BASS = { rest: 3.7, offsetBeats: 0 } as const;

/**
 * The three main-line ramps, in this order: the Ego Lip, the organ ramp, the heart ramp (feeder of the Heart Chamber). The two
 * ramps that a catastrophe stands up (the fallen pipe, the petal) follow them in layouts/synesthesia.ts, so the feeder indices
 * the routes carry are heart 2, pipe 3, petal 4. THE ORDER MATTERS to the tests that swap `ramps` for a short list of their
 * own (tests/synesthesia-layout.test.ts flies the lip alone) and leave the branches as they are: a feeder index of 0 or 1
 * would then point at the lip and the AI would treat the lip as a ramp it must keep off (it slowed to 14 kt in front of it).
 */
export function buildRideRamps(): RampDef[] {
  return [
    // Ego Lip: 40 m of the channel; the lip, the climb and the fall face are those of v0.2.0
    { branch: MAIN, s: RIDE_LANDMARKS.lip.s, u: RIDE_LANDMARKS.lip.u, width: 40, length: 32, height: 2.4, kind: 'stone' },
    { branch: MAIN, s: RIDE_LANDMARKS.organRamp.s, u: RIDE_LANDMARKS.organRamp.u, width: 20, length: 30, height: 4.2, kind: 'wood', yawDeg: -4, beat: { ...BASS }, hugOff: true },
    { branch: MAIN, s: RIDE_LANDMARKS.heartRamp.s, u: RIDE_LANDMARKS.heartRamp.u, width: 24, length: 26, height: 4.7, kind: 'wood', yawDeg: 13.4, beat: { ...HEART_BASS }, hugOff: true, launchMaxVy: 11.9 },
  ];
}

// ───────────────────────────── boosters, curtains, tunnel, checkpoints, zones ─────────────────────────────

export function buildRideBoosters(): BoosterDef[] {
  return RIDE_BOOSTER_S.map(([s0, s1], k): BoosterDef => ({
    branch: MAIN, s0, s1, accel: 6, maxKt: k === 0 ? 118 : 125, kind: 'vortex',
  }));
}

/**
 * Curtains of the main loop: the whale jaws, the two jellyfish tentacle veils of the Corkscrew, the two stained-glass veils of
 * the Bell Tower, the painted falls of the Grotto (they hide its doorway) and the mirror of the Mirror World. Widths keep the
 * curtain inside the channel (the layout rule is |u| + width / 2 <= half width - 0.4).
 */
export function buildRideCurtains(): CurtainDef[] {
  const wide = (s: number, f: number, width: number, height: number, style: NonNullable<CurtainDef['style']>): CurtainDef => ({
    branch: MAIN, s, u: rideLane(s, f, width / 2, 0.6), width, height, style,
  });
  return [
    wide(RIDE_LANDMARKS.veilJellyA.s, 0, 40, 26, 'veil'),
    wide(RIDE_LANDMARKS.veilJellyB.s, 0, 40, 26, 'veil'),
    wide(RIDE_LANDMARKS.whaleJaws.s, 0, 50, 30, 'jaws'),
    wide(RIDE_LANDMARKS.fallsGrotto.s, -1, 18, 22, 'waterfall'),
    wide(3030, 1, 20, 24, 'mirror'),
    wide(RIDE_LANDMARKS.veilTowerA.s, 0, 40, 26, 'veil'),
    wide(RIDE_LANDMARKS.veilTowerB.s, 0, 40, 26, 'veil'),
  ];
}

/** The vortex tube: the shipped shell (radius 40, axis +8 m), moved to the new Kaleidoscope Vortex. */
export const RIDE_TUBE = { branch: MAIN, s0: 3789, s1: 4188, radius: 40, axisHeight: 8 } as const;

export function buildRideTunnels(): TunnelDef[] {
  return [{ branch: MAIN, s0: RIDE_TUBE.s0, s1: RIDE_TUBE.s1, height: 34, kind: 'vortex' }];
}

const CHECKPOINT_NAMES = [
  'Splashdown Line', 'Half-Pipe Gate', 'Corkscrew Gate', 'Skywhale Gate', 'Nave Gate', 'Crypt Gate', 'Superjump Gate',
] as const;
const CHECKPOINT_BONUS = [14, 14, 14, 13, 14, 13, 13] as const;

/** Seven checkpoints (RIDE_CHECKPOINT_S), bonuses 13-14 s; the clock starts at 28 s. */
export function buildRideCheckpoints(): CheckpointDef[] {
  return RIDE_CHECKPOINT_S.map((s, k): CheckpointDef => ({ s, bonus: CHECKPOINT_BONUS[k]!, name: CHECKPOINT_NAMES[k]! }));
}

/**
 * Soft landing zones: the splashdown (a 31.8-33.8 m/s touchdown against the normal 24), the lap seam (a Surge Vault carries
 * over the line), the foot of the Melt Drop and the whale-to-nave fall.
 */
export function buildRideLandingZones(): LandingZone[] {
  return RIDE_LANDING_ZONE_S.map(([s0, s1], k): LandingZone => ({
    branch: MAIN, s0, s1, heavyFall: k === 1 ? 40 : 38, toleranceBonusDeg: 8,
  }));
}

// ───────────────────────────── scenery anchors ─────────────────────────────

/** Equalizer monoliths of the nave, continuing outside the tower to about s 3200. */
export const RIDE_MONOLITHS = { branch: MAIN, s0: 2877, s1: 3200, uInner: 8, uOuter: 22 } as const;

/**
 * Race pars (s): the 3-lap race (the catalogue shows it as 3:15), and the one-lap slalom and gauntlet medals [gold, silver,
 * bronze]. The race par keeps the shipped ratio to the field's pace (170 s against the field's 221 s median for three laps:
 * 0.77, so 195 s against this ride's 253 s). The solo medals follow the rule the shipped ones were set by, a fixed share of
 * the game AI's one-lap time on the main line (0.88 gold, 0.99 silver, 1.11 bronze of the median): the AI drives all nine
 * craft round one lap in 83.8-97.5 s (median 92) of gauntlet and 81.5-91.0 s (median 85) of slalom with its ring penalties
 * left out, which gives 80/90/101 and 75/83/92. No scripted keyboard player was run on this lap and no person has raced it:
 * check the solo pars in a playtest.
 */
export function ridePars(): TrackLayout['par'] {
  return { race: 195, slalom: [75, 83, 92], gauntlet: [80, 90, 101] };
}

/** The mirror portals: the nave, the foot of the tower and the vortex mouth. Frames the boat drives through (visual only). */
export const RIDE_PORTALS: ReadonlyArray<{ branch: number; s: number; u: number; h: number; radius: number }> = [
  { branch: MAIN, s: 2885, u: 0, h: 7, radius: 11 },
  { branch: MAIN, s: 3050, u: 0, h: 7, radius: 11 },
  { branch: MAIN, s: RIDE_TUBE.s0, u: 0, h: 7, radius: 11 },
];

// ───────────────────────────── the second mirror of the Mirror World ─────────────────────────────

/**
 * The second mirror of the Mirror World: across the route 95 m before its end (the 80 m parallel run-out and a margin), so a
 * boat leaves the hall through its own reflection.
 */
export function routeExitMirror(spline: TrackSpline, route: number): CurtainDef {
  const s = Math.max(20, spline.length(route) - 95);
  const hw = spline.sampleAt(route, s, 0, createTrackSample()).halfWidth;
  return { branch: route, s: r1(s), u: 0, width: Math.floor((hw - 0.6) * 2 * 10) / 10, height: 22, style: 'mirror' };
}
