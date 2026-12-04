/**
 * FROSTMAW FJORD: named places on the main loop. One table that the scenery, the items, the secrets agent's routes and the AI
 * harness all anchor on, so nobody hard-codes a distance (the same idea as layouts/ride/landmarks.ts).
 *
 * Every `s` is REAL main-loop arc length in metres (spline arc length, not the planar turtle distance used by main.ts), measured
 * on the built lap (4858 m). `u` is lateral, + right of travel (the lap turns LEFT, so + is the outside of every corner);
 * `h` is height above the local water. tests/frostmaw-layout.test.ts rebuilds the lap and fails when a sector boundary, a ramp,
 * a booster, a curtain, the tunnel or the catastrophe drifts more than 1.5 m from the geometry it names, so a change to the
 * planar plan or the heights in main.ts (not to w / bank / waves, which never move s) must update this file. THESE NUMBERS ARE
 * PUBLISHED: the scenery and secrets agents build on them, so move one only when the geometry forces it and say so in the commit.
 *
 * Heading 0 = north = -Z. The lap runs counter-clockwise on the map: north up the harbor, west along the gorge, south down the
 * glacier wall (strait, cavern), east across the bay, back north through the cascade and the glide home.
 */
import { createTrackSample, type TrackSample } from '../../../core/types';
import { TrackSpline } from '../../TrackSpline';
import { buildFrostmawMain } from './main';

/** Real length of the lap (4858.0 m measured); the catalog quotes 4900 (within 2 percent). */
export const FROST_LAP_M = 4858;
/** Front grid row. The first bend begins at s 80, so the grid has 20 m of run; rows stack behind it down the start run. */
export const FROST_START_S = 100;

// ───────────────────────────── the ten sectors ─────────────────────────────

export interface FrostSector {
  readonly id: string;
  readonly name: string;
  readonly s0: number;
  readonly s1: number;
  /** One line of how it should feel (the scenery's brief and the item density's rule). */
  readonly feel: string;
}

/** The sectors in lap order; each starts where the last ends and the last ends at the lap length. */
export const FROST_SECTORS: readonly FrostSector[] = [
  { id: 'harbor', name: 'Harbor Mouth', s0: 0, s1: 519, feel: 'Wide black-cobalt water, brash ice drifting, three easy S-bends: a warm-up with room to pass.' },
  { id: 'shelf', name: 'Shelf Climb', s0: 519, s1: 755, feel: 'The first big bend and the water climbing the fjord wall on jets: the lap starts to lift.' },
  { id: 'gorge', name: 'Blue Gorge', s0: 755, s1: 1256, feel: 'Narrow, hard blue ice walls, three tight S-bends and a drip curtain: technical, enclosed, loud.' },
  { id: 'glacier', name: 'Calving Glacier', s0: 1256, s1: 1491, feel: 'A sweeping left under the glacier face; on lap 2 the face lets go and the corner is full of ice.' },
  { id: 'terraces', name: 'Terrace Steps', s0: 1491, s1: 2011, feel: 'Two 8 m drops down meltwater terraces with S-bends between them: the first real fall.' },
  { id: 'strait', name: 'Icebreaker Strait', s0: 2011, s1: 2481, feel: 'The one long run: boosters, a brash-ice field and a nuclear icebreaker ploughing alongside. Power and jumps.' },
  { id: 'cavern', name: 'Aurora Cavern', s0: 2481, s1: 3107, feel: 'Into the ice: a full spiral that drops 24 m and passes under its own entry, aurora light on the walls.' },
  { id: 'bay', name: 'Skerry Bay', s0: 3107, s1: 3762, feel: 'Out into open water: a wide corner and three sweeping S-bends between skerries while the water rises.' },
  { id: 'cascade', name: 'Meltwater Cascade', s0: 3762, s1: 4345, feel: 'Two R80 hairpins down a 16 m meltwater staircase and a waterfall between them.' },
  { id: 'glide', name: 'Home Glide', s0: 4345, s1: 4858, feel: 'The fast left onto the home straight, one last ice-floe jump and the harbor opening again.' },
];

// ───────────────────────────── the set pieces ─────────────────────────────

export interface FrostSetPiece {
  readonly id: string;
  readonly name: string;
  /** Centre of the piece on the main loop. */
  readonly s: number;
  readonly s0: number;
  readonly s1: number;
  /** What makes it a set piece (the scenery's and the items' brief). */
  readonly what: string;
  /** True for the two signature pieces of the catalog highlights. */
  readonly signature: boolean;
}

export const FROST_SET_PIECES: readonly FrostSetPiece[] = [
  {
    id: 'icebreaker', name: 'Nuclear Icebreaker', s: 2290, s0: 2200, s1: 2400, signature: true,
    what: 'A nuclear icebreaker ploughs the strait beside the racing line. Its hull is a row of barge obstacles along the LEFT wall (s 2250-2335), the bow wave (4 m) and the stern wake (3 m) are two reef ramps on the open right-centre water, and a brash-ice field of three rafts leads into it. The strait is the one near-straight of the lap (measured about 530 m), so this is where the pack bunches and breaks.',
  },
  {
    id: 'calving', name: 'Calving Glacier', s: 1390, s0: 1120, s1: 1491, signature: true,
    what: 'The glacier face over the corner after the gorge. Lap 1 it only looms. When the lap-2 leader passes s 1120 the face calves: after 3.2 s a slab hits the water at the apex of the corner (s 1390, u +12), two rings of waves run down the fjord, five icebergs stand on the inside of the corner from then on (laps 2 and 3) and a 3 m slab ramp rises in the middle of its exit.',
  },
  {
    id: 'cavern', name: 'Aurora Cavern Spiral', s: 2794, s0: 2481, s1: 3107, signature: false,
    what: 'A tunnel (TunnelDef cave) around a full R90 right-hand circle that descends 24 m and crosses UNDER its own entry; the entry and exit share a plan point 24 m apart. Aurora light on the walls, the quietest water of the lap.',
  },
  {
    id: 'cascade', name: 'Meltwater Cascade', s: 4053, s0: 3762, s1: 4345, signature: false,
    what: 'Two R80 hairpins (L180, R180) joined by a 50 m straight with a waterfall curtain, falling 16 m with a penstock current under the second hairpin.',
  },
  {
    id: 'terraces', name: 'Terrace Steps', s: 1650, s0: 1501, s1: 1740, signature: false,
    what: 'Two 8 m drops of 7 degrees with a flat terrace between them (s 1594-1644) and S-bends over both.',
  },
  {
    id: 'floe', name: 'Floe Jump', s: 4690, s0: 4648, s1: 4858, signature: false,
    what: 'The last ramp of the lap on the home straight: a 3 m stone lip, a soft landing zone behind it and the harbor behind that.',
  },
];

// ───────────────────────────── the lap-2 catastrophe ─────────────────────────────

/** The calving: everything that exists only after it carries `catastrophe: FROST_CATASTROPHE.id`. */
export const FROST_CATASTROPHE = {
  id: 'calving',
  name: 'Glacier Calving',
  kind: 'barge' as const,
  triggerLap: 2,
  /** The lap leader passes this main-line s (end of the third gorge bend) and the face lets go. */
  triggerS: 1120,
  impactDelay: 3.2,
  /** Splashdown point: the apex of the Glacier corner, on the outside (glacier) side. */
  splashS: 1390,
  splashU: 12,
} as const;

// ───────────────────────────── main-loop item positions ─────────────────────────────

export interface FrostRampSite {
  readonly id: string;
  readonly s: number;
  readonly u: number;
  readonly width: number;
  readonly length: number;
  readonly height: number;
  readonly kind: 'wood' | 'reef' | 'barge' | 'stone' | 'railcar' | 'baffle';
  /** Degrees the ramp points off the line of the course, + toward the right. */
  readonly yawDeg?: number;
  /** Stands only after this catastrophe. */
  readonly catastrophe?: string;
  readonly note: string;
}

/** The main-loop ramps in the order of layout.ramps (a route's ramp index is RAMP_COUNT + its index in the route items). */
export const FROST_RAMPS: readonly FrostRampSite[] = [
  { id: 'calvingSlab', s: 1465, u: 0, width: 14, length: 30, height: 3, kind: 'stone', yawDeg: -4, catastrophe: FROST_CATASTROPHE.id, note: 'The slab that the calving leaves in the middle of the exit of the corner, where the bank has run out (at s 1395 the banked water stood its left half out as a step and drowned its right half) and the flight comes down on the straight terrace. Gentle (slope 0.1); 1.8 m did not leave the water.' },
  { id: 'bowWave', s: 2205, u: 8, width: 18, length: 48, height: 4, kind: 'reef', note: "The icebreaker's bow wave, a 4 m swell on the open right-centre water." },
  { id: 'sternWake', s: 2380, u: -10.5, width: 15, length: 48, height: 3, kind: 'reef', note: "The icebreaker's stern wake: a lower swell (3 m) that lands in the soft zone 2415-2475, 30 m before the cave mouth. Its right flank stays 3 m left of the centre line: flat-out hulls off the bow wave come down on the water right of that, and rode on into the flank when the swell reached u +3." },
  { id: 'skerryHop', s: 3615, u: 0, width: 16, length: 30, height: 2, kind: 'wood', note: 'A small kicker in the bay between the skerries (a 36 m hop on a R200 arc).' },
  { id: 'floeJump', s: 4690, u: 0, width: 24, length: 36, height: 3, kind: 'stone', note: 'The ice-floe lip on the home straight; lands in the soft zone 4745-4858.' },
];

export interface FrostBoosterSite { readonly s0: number; readonly s1: number; readonly accel: number; readonly maxKt: number; readonly kind: 'jet' | 'vortex' | 'penstock'; readonly note: string }
export const FROST_BOOSTERS: readonly FrostBoosterSite[] = [
  { s0: 575, s1: 735, accel: 5, maxKt: 118, kind: 'jet', note: 'Shelf jets: assists the first climb.' },
  { s0: 2035, s1: 2175, accel: 6, maxKt: 125, kind: 'jet', note: 'Strait jets: the run-in to the icebreaker.' },
  { s0: 4150, s1: 4300, accel: 4, maxKt: 112, kind: 'penstock', note: 'Cascade current under the second hairpin.' },
];

/** No gate stands on the main loop: a timed gate across the one long straight would stack the AI. (The routes may use gates.) */
export const FROST_GATES: readonly never[] = [];

export interface FrostCurtainSite { readonly id: string; readonly s: number; readonly u: number; readonly width: number; readonly height: number; readonly style: 'jaws' | 'waterfall' | 'veil' | 'mirror'; readonly note: string }
export const FROST_CURTAINS: readonly FrostCurtainSite[] = [
  { id: 'gorgeDrip', s: 960, u: 0, width: 30, height: 22, style: 'waterfall', note: 'Meltwater drip curtain in the narrowest part of the gorge.' },
  { id: 'caveVeil', s: 2500, u: 0, width: 36, height: 24, style: 'veil', note: 'Icicle veil across the cave mouth.' },
  { id: 'caveExitVeil', s: 3085, u: 0, width: 36, height: 24, style: 'veil', note: 'Aurora veil as the cavern lets go.' },
  { id: 'cascadeFall', s: 4040, u: 0, width: 40, height: 24, style: 'waterfall', note: 'The waterfall on the 50 m between the two hairpins.' },
];

export interface FrostTunnelSite { readonly s0: number; readonly s1: number; readonly height: number; readonly kind: 'intake' | 'cave' | 'penstock' | 'vortex' }
/** The cavern: from the mouth straight to the end of the exit straight. */
export const FROST_TUNNELS: readonly FrostTunnelSite[] = [{ s0: 2481, s1: 3107, height: 13, kind: 'cave' }];

export interface FrostSmashSite {
  readonly id: string;
  readonly s: number;
  /** Lane fraction -1..1 across the free width (see items.ts frostLane); for a cache it is the wall side (+1 right). */
  readonly lane: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly kind: 'scaffold' | 'pier' | 'barricade' | 'raft' | 'masonry';
  /** A cache: a breakable strip on the wall with two crimson pods behind it. */
  readonly cache?: boolean;
  readonly note: string;
}
export const FROST_DESTRUCTIBLES: readonly FrostSmashSite[] = [
  { id: 'brashA', s: 400, lane: -0.4, width: 9, height: 1.4, depth: 7, kind: 'raft', note: 'Brash-ice slab in the harbor.' },
  { id: 'brashB', s: 440, lane: 0.5, width: 9, height: 1.4, depth: 7, kind: 'raft', note: 'Brash-ice slab in the harbor.' },
  { id: 'cacheGorge', s: 880, lane: 1, width: 6, height: 5, depth: 3, kind: 'masonry', cache: true, note: 'Cache in the gorge: an ice buttress on the outside rail, two crimson pods behind.' },
  { id: 'cacheGlacier', s: 1170, lane: -1, width: 6, height: 4.5, depth: 3, kind: 'barricade', cache: true, note: 'Cache on the inside rail before the glacier.' },
  { id: 'floeA', s: 2095, lane: -0.5, width: 10, height: 1.4, depth: 7, kind: 'raft', note: 'Brash-ice field before the icebreaker.' },
  { id: 'floeB', s: 2125, lane: 0.1, width: 10, height: 1.4, depth: 7, kind: 'raft', note: 'Brash-ice field before the icebreaker.' },
  { id: 'floeC', s: 2155, lane: 0.6, width: 10, height: 1.4, depth: 7, kind: 'raft', note: 'Brash-ice field before the icebreaker.' },
  { id: 'cacheCascade', s: 3940, lane: 1, width: 6, height: 4.5, depth: 3, kind: 'scaffold', cache: true, note: 'Cache on the outside rail of the first hairpin.' },
  { id: 'brashGlide', s: 4560, lane: 0.4, width: 9, height: 1.4, depth: 7, kind: 'raft', note: 'A last slab on the home straight.' },
];

/** Soft landing stretches: where a flight is meant to come down. */
export const FROST_LANDING_ZONES: readonly (readonly [s0: number, s1: number])[] = [[4745, 4858], [0, 170], [2415, 2475]];

/** Checkpoints (one at the line). Bonuses are set in items.ts against the clock-slack rule. */
export const FROST_CHECKPOINT_S: readonly number[] = [0, 690, 1380, 2050, 2760, 3450, 4150];

// ───────────────────────────── places for the hidden routes ─────────────────────────────

export interface FrostSecretSpot {
  readonly id: string;
  readonly name: string;
  /** Where a mouth (doorway) or a rejoin may go, as a range of main-line s. */
  readonly mouth: readonly [s0: number, s1: number];
  /** Where the route may come back (rejoin ranges). */
  readonly rejoin: readonly [s0: number, s1: number];
  readonly side: -1 | 1;
  readonly hosts: string;
  /** Why the range is safe: wide, level, free of ramps, obstacles and hazards. */
  readonly clear: string;
}

/**
 * Candidate places, NOT commitments: the secrets agent picks the exact numbers. Every range is wide and level, has no ramp,
 * obstacle or hazard of the main loop within 40 m, is on a hard or soft wall (never open), and lies outside the cavern spiral.
 * Sides: +1 is the right of travel, which is the OUTSIDE of every left corner of this lap.
 */
export const FROST_SECRET_SPOTS: readonly FrostSecretSpot[] = [
  {
    id: 'vault', name: 'Geothermal Ice-Bridge Vault', mouth: [3235, 3335], rejoin: [3690, 3762], side: -1,
    hosts: 'The biggest route: a vaulted channel under a natural ice bridge with steam vents, off the inside of the bay corner (y 2, flat, half width 32-34), crossing under the bay water\'s rise and back into the foot of the cascade (its hard wall starts at 3762).',
    clear: 'The bay corner is level and wide with nothing of the main loop in 3200-3400; the rejoin lies past skerryHop (ends 3630) and the last bay hazard (3480) and obstacle (3500), with nothing before the cascade.',
  },
  {
    id: 'crevasse', name: 'Crevasse', mouth: [1900, 1975], rejoin: [2250, 2330], side: 1,
    hosts: 'A crack in the glacier wall on the outside of the terrace exit that drops into a blue slot and comes out beside the icebreaker.',
    clear: 'The terrace exit and the strait start are the longest straight of the lap. The mouth is on the right wall before the strait jets (2035); the rejoin comes back on the RIGHT wall between the bow wave (ramp ends 2229) and the stern wake (starts 2341); the hull stands on the LEFT wall, so the right edge there is free.',
  },
  {
    id: 'veil', name: 'Meltwater Veil', mouth: [3790, 3860], rejoin: [4290, 4345], side: 1,
    hosts: 'A cave behind a waterfall on the outside of the first cascade hairpin that rejoins at the cascade foot.',
    clear: 'The cascade hard wall; the cache at 3940 and the cascadeFall curtain at 4040 are the only main-loop items inside, so keep the mouth before 3900.',
  },
  {
    id: 'flank', name: 'Calving Flank Channel', mouth: [1262, 1330], rejoin: [1440, 1491], side: 1,
    hosts: 'Opens only after the calving (BranchDef.catastrophe = FROST_CATASTROPHE.id): a channel through the broken glacier flank around the outside of the corner.',
    clear: 'The glacier corner hard wall on the outside; the five icebergs and the slab (s 1295-1480) stand on the inside and in the middle of the corner after the calving (u -23 to +8), so the route keeps to u over +12 on the outside.',
  },
  {
    id: 'harbor', name: 'Drydock Pocket', mouth: [150, 300], rejoin: [470, 519], side: -1,
    hosts: 'A fifth, easy find: an old drydock off the harbor mouth, entered from the inside of the first S-bend.',
    clear: 'The harbor is wide (half width 32-38), level (y 0) and its first hazard is at 300; the start grid keeps the hazards and obstacles out of 60-260.',
  },
];

// ───────────────────────────── world positions ─────────────────────────────

let mainSplineMemo: TrackSpline | null = null;
/** A spline of the main loop alone (never mutated). Built once. */
export function frostMainSpline(): TrackSpline {
  if (!mainSplineMemo) mainSplineMemo = new TrackSpline([buildFrostmawMain()]);
  return mainSplineMemo;
}

const scratch: TrackSample = createTrackSample();

/** World position (x, y, z) of main-loop distance s, lateral offset u (+ right) and height h above the local water. */
export function frostWorld(s: number, u = 0, h = 0): { x: number; y: number; z: number } {
  const q = frostMainSpline().sampleAt(0, s, u, scratch);
  return { x: q.cx + q.rx * u, y: q.y + h, z: q.cz + q.rz * u };
}

/** The splashdown point of the calving in world coordinates (used by items.ts for the catastrophe and by the scenery). */
export function frostSplashPoint(): { x: number; y: number; z: number } {
  return frostWorld(FROST_CATASTROPHE.splashS, FROST_CATASTROPHE.splashU, 0);
}
