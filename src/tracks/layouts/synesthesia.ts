/**
 * SYNESTHESIA RAPIDS (track 6), rebuilt as a theme-park ride: a 4866 m lap of 14 named rides with nine hidden routes, 3 laps.
 * Everything about the shape and the secrets is in docs/tracks/synesthesia-ride-design.md; this file only ASSEMBLES it:
 *
 *   ride/main.ts       the closed main loop (branch 0)                 Part 2
 *   ride/landmarks.ts  named places on it, the numbers everyone shares  Part 2
 *   ride/routes.ts     the nine hidden routes (branches 1-9)           Part 7
 *   ride/items.ts      pickups, rings, hazards, obstacles, destructibles, ramps, boosters, curtains, checkpoints, zones, pars
 *
 * and keeps the export names that the scenery, the catalogue, the audio and the tests have always read (SYNESTHESIA_*), now
 * pointing at the new course. The sim reads only plain data from here.
 *
 * BRANCHES: 0 main loop | 1 The Rabbit Hole (A) | 2 The Lava Lamp Grotto (B) | 3 The Third Eye (C) | 4 The Mobius Underside (D)
 * | 5 The Heart Chamber (E) | 6 The Pearl (F, child of E) | 7 The Mirror World (G) | 8 The Organ Pipes (H, opens after The
 * Drop) | 9 The Lotus Crown (I, opens after the bloom). The order is routes.ts's RIDE_ROUTE_BRANCH; tests/ride-items.test.ts
 * fails if it moves, because the omit ranges and the portal of the Mirror World name branches by index.
 *
 * RAMPS, in this order: 0 Ego Lip, 1 organ (bass ramp), 2 heart (bass ramp, feeder of the Heart Chamber), 3 the fallen pipe
 * (stands after The Drop, feeder of the Organ Pipes), 4 the petal (stands after the bloom, feeder of the Lotus Crown). Each
 * hidden route's `secret.feederRamps` is rebuilt here from where the ramps stand, so the AI keeps off all three feeders. The
 * lip comes first on purpose (see buildRideRamps): no feeder index is 0 or 1.
 *
 * WHAT COMES FROM routes.ts. buildRideRoutes() returns the nine branches (it is told where the feeder ramps stand, RIDE_FEEDER_RAMPS)
 * and RIDE_ROUTE_ITEMS everything that lies on them: their pods and rings, the iris of the Third Eye, the panel of the Rabbit Hole
 * and the membrane of the Pearl, the fallen pipe and the petal ramp, and the two catastrophes (The Drop and the bloom). They are
 * merged with the main loop's items from ride/items.ts; the rings of both are listed in course order. The one piece that is
 * built here from a finished route is the second mirror inside the Mirror World.
 *
 * Sim code reads only plain data from here.
 */
import type {
  BranchDef, CatastropheDef, CurtainDef, DestructibleDef, GateDef, HazardDef, LandingZone, ObstacleDef, PickupDef,
  PortalDef, RampDef, RingDef, TrackLayout, TripSpec, WaveSetSpec, ZoneDef,
} from '../../core/types';
import type { BeatSwellSpec } from '../../water/AnalyticalWaves';
import { TrackSpline } from '../TrackSpline';
import {
  buildRideBoosters, buildRideCachePods, buildRideCheckpoints, buildRideCurtains, buildRideDestructibles, buildRideHazards,
  buildRideLandingZones, buildRideObstacles, buildRidePickups, buildRideRamps, buildRideRings, buildRideTunnels, ridePars,
  routeExitMirror, RIDE_ARCHES, RIDE_EYE, RIDE_EYE_HOOP, RIDE_FEEDER_RAMPS, RIDE_MANDALAS, RIDE_MONOLITHS, RIDE_PORTALS, RIDE_TUBE,
} from './ride/items';
import { RIDE_CALM_S, RIDE_LANDMARKS, RIDE_LAP_M, RIDE_ZONE_S } from './ride/landmarks';
import { buildRideMain } from './ride/main';
import { buildRideRoutes, RIDE_AIR_EYE, RIDE_ROUTE_BRANCH, RIDE_ROUTE_ITEMS } from './ride/routes';

const B = RIDE_ROUTE_BRANCH;

// ───────────────────────────── 0. this course's shapes of the shared types ─────────────────────────────

export type SynesthesiaRampDef = RampDef;
export type SynesthesiaWaveSpec = WaveSetSpec & { beatSwell: BeatSwellSpec };

/** A TrackLayout that always has its trip data and soft landing zones. */
export interface SynesthesiaLayout extends TrackLayout {
  trip: TripSpec;
  landingZones: LandingZone[];
}

// ───────────────────────────── 1. assembly ─────────────────────────────

/** The data of the whole layout, built once and cloned for every caller (the route builder takes about 0.2 s). */
interface Assembled {
  branches: BranchDef[];
  pickups: PickupDef[]; rings: RingDef[]; ramps: RampDef[]; obstacles: ObstacleDef[]; destructibles: DestructibleDef[];
  hazards: HazardDef[]; boosters: TrackLayout['boosters']; gates: GateDef[]; curtains: CurtainDef[];
  tunnels: TrackLayout['tunnels']; catastrophes: CatastropheDef[];
}

let assembled: Assembled | null = null;

function assemble(): Assembled {
  const branches: BranchDef[] = [buildRideMain(), ...buildRideRoutes({ feederRamps: RIDE_FEEDER_RAMPS })];
  const spline = new TrackSpline(branches);
  const route = RIDE_ROUTE_ITEMS;

  // ramps: lip, organ, heart, then the two that a catastrophe stands up (the fallen pipe and the petal)
  const ramps = [...buildRideRamps(), ...route.ramps];
  // curtains: jaws, veils, the falls of B and the mirror of G on the main loop; the second mirror inside G
  const curtains = [...buildRideCurtains(), routeExitMirror(spline, B.mirror)];
  // rings of the main loop and the routes in course order (the layout rule); a stable sort keeps equal distances as listed
  const rings = [...buildRideRings(), ...route.rings]
    .map((r, i) => ({ r, i, at: spline.mainSAt(r.branch, r.s) }))
    .sort((x, y) => x.at - y.at || x.i - y.i)
    .map((x) => x.r);

  return {
    branches,
    pickups: [...buildRidePickups(), ...buildRideCachePods(), ...route.pickups],
    rings, ramps,
    obstacles: buildRideObstacles(),
    destructibles: [...buildRideDestructibles(), ...route.destructibles],
    hazards: buildRideHazards(),
    boosters: buildRideBoosters(),
    gates: route.gates, curtains, tunnels: buildRideTunnels(), catastrophes: route.catastrophes,
  };
}

// ───────────────────────────── 2. layout ─────────────────────────────

/**
 * The air-only find (secret J, Ego's Third Eye): the gold core of the main line, in the upper half of the eye hoop. It is a
 * pickup, not a route, so the contract names it by its index in `pickups`. The list holds exactly one main-line gold.
 */
function airSecret(pickups: readonly PickupDef[]): NonNullable<TrackLayout['airSecret']> {
  const at = pickups.findIndex((p) => p.branch === 0 && p.kind === 'gold' && Math.abs(p.s - RIDE_EYE.s) < 1);
  if (at < 0) throw new Error('Synesthesia: the air-only gold core (RIDE_EYE) is missing from the pickups');
  return { ...RIDE_AIR_EYE, pickup: at };
}

export function createSynesthesiaLayout(): SynesthesiaLayout {
  if (!assembled) assembled = assemble();
  const a = structuredClone(assembled);
  return {
    id: 'synesthesia', laps: 3, branches: a.branches, startS: RIDE_LANDMARKS.startGrid.s, initialCountdown: 28,
    checkpoints: buildRideCheckpoints(), pickups: a.pickups, ramps: a.ramps, obstacles: a.obstacles,
    destructibles: a.destructibles, rings: a.rings, hazards: a.hazards, boosters: a.boosters, gates: a.gates,
    curtains: a.curtains, tunnels: a.tunnels, catastrophes: a.catastrophes, trip: trip(), landingZones: buildRideLandingZones(),
    // Solo medals: the race par keeps the shipped ratio to the field's pace; slalom and gauntlet come from the headless
    // drivers (tests/ride-items.test.ts). Not yet checked against a person.
    par: ridePars(),
    // a new geometry: the record key becomes synesthesia@2:<mode>, so the old course's bests do not sit on this one
    recordVersion: 2,
    // nine hidden routes plus the air-only third eye: ten petals on the lotus counter
    secretCount: a.branches.filter((b) => b.secret !== undefined).length + 1,
    airSecret: airSecret(a.pickups),
  };
}

// ───────────────────────────── 3. trip data ─────────────────────────────

/** The same four keys and names as v0.2.0. `ego` starts in the middle of the Kaleidoscope Vortex. */
export const SYNESTHESIA_ZONES: readonly Readonly<ZoneDef>[] = [
  { s0: RIDE_ZONE_S.melt, key: 'melt', name: 'THE MELTING SPILLWAY' },
  { s0: RIDE_ZONE_S.mobius, key: 'mobius', name: 'THE MÖBIUS RAPIDS' },
  { s0: RIDE_ZONE_S.cathedral, key: 'cathedral', name: 'THE KALEIDOSCOPE CATHEDRAL' },
  { s0: RIDE_ZONE_S.ego, key: 'ego', name: 'THE EGO-DEATH SUPERJUMP' },
];

/**
 * Mirror portals: visual only (thin frames the boat drives through), never physics. The nave, the foot of the tower, the
 * vortex mouth and the frame of the Mirror World, a few metres inside its first mirror.
 */
export const SYNESTHESIA_PORTALS: readonly Readonly<PortalDef>[] = [
  ...RIDE_PORTALS,
  { branch: RIDE_ROUTE_BRANCH.mirror, s: 14, u: 0, h: 6, radius: 9 },
];

const trip = (): TripSpec => ({
  zones: SYNESTHESIA_ZONES.map((z) => ({ ...z })),
  blendM: 80,
  portals: SYNESTHESIA_PORTALS.map((p) => ({ ...p })),
  speedUnit: 'mph',
});

// ───────────────────────────── 4. exports for the catalog, scenery, audio, UI and docs teams ─────────────────────────

/** Real lap length of the main loop in metres (spline arc length 4865.64; the catalogue shows it as 4866). */
export const SYNESTHESIA_LAP_M = RIDE_LAP_M;

/**
 * Main-line distances where the beat swell is flat, like at a junction: the vortex exit, the climb and the Ego Lip. With the
 * swell under it a hull sometimes slid up the lip's deck and only hopped: 89 of 144 headless superjumps flew, against 144 of
 * 144 with these calm spots. The nine hidden routes do not flatten the swell (SecretDef.swellOptOut), so these are the only ones.
 */
export const BEAT_SWELL_CALM_S: readonly number[] = RIDE_CALM_S;

/** The `waves` of the trackCatalog entry. */
export const SYNESTHESIA_WAVES: Readonly<SynesthesiaWaveSpec> = {
  windDirDeg: 40, windSpeed: 8, swellAmp: 0.35, chopAmp: 0.16, choppiness: 0.9, seed: 6606,
  beatSwell: { gain: 1, wavelength: 38.4, calmAt: [...BEAT_SWELL_CALM_S] },
};

/**
 * Main-line ranges (real s). The first four are the zones; the rest locate the set pieces and keep the names the scenery
 * has always read. `tieDyeBend` is now the Lotus Lift, `spillwaySteps` the Melt Drop, `ascension` the Corkscrew's updraft,
 * `theFall` the whale and the blowhole. `aisleApron` is empty: no wall of this course is open, so no edge needs an apron.
 */
export const SYNESTHESIA_SECTORS = {
  meltingSpillway: { s0: RIDE_ZONE_S.melt, s1: RIDE_ZONE_S.mobius },
  mobiusRapids: { s0: RIDE_ZONE_S.mobius, s1: RIDE_ZONE_S.cathedral },
  kaleidoscopeCathedral: { s0: RIDE_ZONE_S.cathedral, s1: RIDE_ZONE_S.ego },
  egoDeathSuperjump: { s0: RIDE_ZONE_S.ego, s1: RIDE_LAP_M },
  startBasin: { s0: 0, s1: 150 },
  tieDyeBend: { s0: 150, s1: 569 },
  spillwaySteps: { s0: 569, s1: 661 },
  ascension: { s0: 1061, s1: 1529 },
  skyRibbon: { s0: 1756, s1: 2601 },
  mobiusTwist: { s0: RIDE_LANDMARKS.mobiusTwist.s, s1: RIDE_LANDMARKS.mobiusTwist.s1 },
  theFall: { s0: 2601, s1: 2877 },
  aisleApron: { s0: 0, s1: 0 },
  nave: { s0: 2877, s1: 3200 },
  vortex: { s0: RIDE_TUBE.s0, s1: RIDE_TUBE.s1 },
  lightWaterfall: { s0: RIDE_LANDMARKS.lightfall.s, s1: RIDE_LANDMARKS.lightfall.s1 },
  splashdown: { s0: 4500, s1: RIDE_LAP_M },
} as const;

/**
 * No solid-looking scenery may stand inside |u| <= halfWidth below this height above the local water, on the main line
 * or any branch. The layout's own obstacles, destructibles and ramps are the only exceptions.
 */
export const SYNESTHESIA_MIN_CLEAR_HEIGHT = 24;

/**
 * Stretches where the terrain must draw no floor or walls (sea shows below the water ribbon, and skyRibbon.ts builds a thin
 * underside deck). Rule: everything more than about 16 m over the sea floats (a floor 12 m under it would stand as a
 * pedestal). `s1: Infinity` means the rest of the branch. Routes carry their key in `route` (routes.ts RIDE_ROUTE_BRANCH
 * gives the index). The Lava Lamp Grotto (y 9-15) keeps its floor.
 */
export interface SynesthesiaOmitRange { branch: number; s0: number; s1: number; why: string; route?: string }
export const SYNESTHESIA_OMIT_RANGES: ReadonlyArray<SynesthesiaOmitRange> = [
  { branch: 0, s0: 335, s1: 640, why: 'the top of the Lotus Lift and the Melt Drop float 16-36 m over the sea' },
  { branch: 0, s0: 1120, s1: 3330, why: 'the Corkscrew climb, the sky ribbon, the coaster, the whale, the nave and the upper Bell Tower' },
  { branch: 0, s0: 4182, s1: 4530, why: 'light waterfall: the climb, the flight and the face of the superjump (ribbons rise from the sea)' },
  { branch: B.rabbit, s0: 0, s1: 170, route: 'rabbit', why: 'the Rabbit Hole falls down the outside of the lift through floating clocks' },
  { branch: B.eye, s0: 0, s1: Infinity, route: 'eye', why: 'the Third Eye hovers over the park interior' },
  { branch: B.underside, s0: 0, s1: Infinity, route: 'underside', why: 'the Mobius Underside is the other face of the sky ribbon' },
  { branch: B.heart, s0: 0, s1: Infinity, route: 'heart', why: 'the Heart Chamber is inside the whale' },
  { branch: B.pearl, s0: 0, s1: Infinity, route: 'pearl', why: 'the Pearl hall is inside the Heart Chamber' },
  { branch: B.mirror, s0: 0, s1: 290, route: 'mirror', why: 'the Mirror World hangs from the nave and spirals down' },
  { branch: B.organ, s0: 0, s1: 270, route: 'organ', why: 'the Organ Pipes run over the Bell Tower before the plunge' },
  { branch: B.bloom, s0: 105, s1: Infinity, route: 'bloom', why: 'the Lotus Crown climbs through the flower and across the inside of the lift' },
];

/** Glowing arches: petals clear `crownH` above the water across the channel; the legs are the pylon obstacles. */
export const SYNESTHESIA_ARCHES: ReadonlyArray<{ id: string; branch: number; s: number; legU: number; crownH: number }> =
  RIDE_ARCHES.map(({ id, branch, s, legU, crownH }) => ({ id, branch, s, legU, crownH }));

/** Decorative neon mandalas on the superjump arc: centre height above local water, ring radii in metres. */
export const SYNESTHESIA_MANDALAS: ReadonlyArray<{ s: number; h: number; radius: number; innerClear: number }> = RIDE_MANDALAS;
/** Which of the hoops carries the air-only gold eye (secret J). */
export const SYNESTHESIA_EYE_HOOP = RIDE_EYE_HOOP;
/** Highest allowed spoke-passage frequency (spokes * revolutions per second) of a mandala. */
export const SYNESTHESIA_MANDALA_MAX_SPOKE_HZ = 2;

/**
 * Kaleidoscope Vortex shell: a circle of `radius` whose axis stands `axisHeight` above the centre of the water. At
 * every (s, u) of the channel the shell is at least SYNESTHESIA_MIN_CLEAR_HEIGHT above the banked water (tested).
 */
export const SYNESTHESIA_TUBE = RIDE_TUBE;

/** Equalizer monoliths along the nave stand between halfWidth + uInner and halfWidth + uOuter on both sides. */
export const SYNESTHESIA_MONOLITHS = RIDE_MONOLITHS;

export interface SynesthesiaLandmark {
  branch: number;
  s: number;
  u?: number;
  h?: number;
  note: string;
}

/**
 * Anchors for set dressing: every named place of ride/landmarks.ts (the numbers the whole ride shares) and the names the
 * scenery used before, pointing at the new course. (branch, s, u) are track coordinates (u + = right); h is above the local water.
 */
export const SYNESTHESIA_LANDMARKS: Readonly<Record<string, SynesthesiaLandmark>> = {
  ...RIDE_LANDMARKS,
  // names of v0.2.0, now on the ride
  tieDyeCanyon: { ...RIDE_LANDMARKS.canyonWalls, note: 'Tie-dye canyon walls reshaped into the half-pipe silhouette.' },
  lotusTunnel: { branch: RIDE_ROUTE_BRANCH.bloom, s: 60, u: 0, note: 'Petal tunnel over the Lotus Crown (secret I).' },
  spillwaySteps: { ...RIDE_LANDMARKS.fallsMelt, note: 'The Melt Drop plunges into the tie-dye falls.' },
  firstDropRamp: { ...RIDE_LANDMARKS.heartRamp, note: 'The heart ramp: first of the two bass ramps.' },
  ascensionFoot: { ...RIDE_LANDMARKS.corkscrewJets, note: 'Foot of the Corkscrew updraft.' },
  whaleJaws: { ...RIDE_LANDMARKS.whaleJaws, note: 'Jaws of the host whale on the main line.' },
  skyLagoonArch: { branch: 0, s: RIDE_ARCHES[1]!.s, u: 0, h: RIDE_ARCHES[1]!.crownH, note: 'Arch over the sky ribbon; legs are the pylons.' },
  theFall: { ...RIDE_LANDMARKS.blowhole, note: 'The slide out of the blowhole into the rose window.' },
  vortexMouth: { ...RIDE_LANDMARKS.tubeEntry, note: 'Kaleidoscope Vortex tube. No ramps inside.' },
  egoLip: { ...RIDE_LANDMARKS.lip, note: 'Launch structure entirely outside |u| > halfWidth.' },
  splashdown: { ...RIDE_LANDMARKS.splashdown, note: 'Soft neon splashdown past the lip.' },
};
