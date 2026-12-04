/**
 * KOWLOON DELUGE (a theme-park ride): the named places on the main loop, and where everything the main agent stands on it
 * stands. Plain data (plus one helper), so the scenery, the items, the hidden routes and the AI harness all anchor on the same
 * numbers instead of hard-coding distances.
 *
 * EVERY `s` is REAL main-loop arc length in metres on the built 5149 m lap (spline arc length, NOT the planar turtle distance of
 * main.ts, the two differ by up to 7 m). `u` is lateral, + right of travel. `h` is metres over the local water. The loop runs
 * clockwise: heading 0 = north = -Z, boats start at the origin heading north, a + turn is a left.
 *
 * STABLE ON PURPOSE. The planar plan and the heights of main.ts are frozen once GEOMETRY READY is committed: the secrets agent
 * builds routes against these numbers. tests/kowloon-layout.test.ts rebuilds the lap and fails when a sector boundary, a stack
 * or the lap length drifts more than 2 m from what is written here, so a change to the plan has to update this file.
 *
 * WHAT IS HERE
 *   KOWLOON_RIDES      the 16 named stretches with their feel (lap order, each starts where the last ends)
 *   SET_PIECES         the three signature set pieces (the bar needs two) plus the lap-3 catastrophe, with why they are one
 *   SECRET_SPOTS       the five places the secrets agent builds a hidden route from (wide, level and CLEAR: the main agent puts no
 *                      ramp, obstacle, hazard or smashable inside any of them)
 *   KOWLOON_STACKS     the one place the lap passes over itself
 *   RAMP_SPOTS, BOOSTER_SPOTS, CURTAIN_SPOTS, TUNNEL_SPOTS, SMASH_SPOTS, LANDING_ZONE_SPOTS, CATASTROPHE   every main-loop device
 *   kowloonWorldAt()   (s, u, h) -> world x, y, z and heading, for scenery
 */
import { createTrackSample } from '../../../core/types';
import type { DestructibleDef, RampDef } from '../../../core/types';
import { TrackSpline } from '../../TrackSpline';
import { buildKowloonMain } from './main';

/** Real length of the lap (5149.4 m measured); the catalog shows 5150. */
export const KOWLOON_LAP_M = 5149;
/** Front grid row: 100 m of boulevard run behind it, the first bend (the bus-jam chicane) starts at s 360. */
export const KOWLOON_START_S = 100;

// ───────────────────────────── the 16 rides ─────────────────────────────

export interface KowloonRide {
  readonly id: string;
  readonly name: string;
  readonly s0: number;
  readonly s1: number;
  /** First and last turtle segment of main.ts the ride covers (tests pin s0 and s1 to the start and end of these). */
  readonly from: string;
  readonly to: string;
  /** One line of what it feels like to drive. */
  readonly feel: string;
}

/** The rides in lap order. The lap ends where the Neon Boulevard starts again: the last 60 m (s 5089-5149) belong to it as well. */
export const KOWLOON_RIDES: readonly KowloonRide[] = [
  { id: 'neonBoulevard', name: 'Neon Boulevard', s0: 0, s1: 360, from: 'boulevard', to: 'boulevard',
    feel: 'flat out down eight lanes of neon with the gantries ticking past; the only straight, and a loud one' },
  { id: 'busJam', name: 'Bus Jam Chicane', s0: 360, s1: 779, from: 'busJam', to: 'busJam',
    feel: 'left, hard right, left at R150 between half-sunk buses and a tour-bus pile-up; the crowd leans over the rail' },
  { id: 'gantryRun', name: 'Gantry Run', s0: 779, s1: 863, from: 'gantry', to: 'gantry',
    feel: 'a loose S under the sign gantries; the last calm before the overpass' },
  { id: 'collapsedOverpass', name: 'Collapsed Overpass', s0: 863, s1: 1043, from: 'overpass', to: 'overpass',
    feel: 'a 90 degree right under a broken flyover; a slab of the road makes a ramp at the exit, aimed at the torrent' },
  { id: 'metroTorrent', name: 'Metro Torrent', s0: 1043, s1: 1346, from: 'torrent', to: 'torrent',
    feel: 'the street falls 28 m down a stairwell of white water through a right-left S, current at your back' },
  { id: 'floodedConcourse', name: 'Flooded Metro Concourse', s0: 1346, s1: 1723, from: 'station', to: 'station',
    feel: 'a roofed station hall, wide and flat and dim, a derailed train on the right, platform pillars on both walls; quiet after the fall' },
  { id: 'escalatorRise', name: 'Escalator Rise', s0: 1723, s1: 1914, from: 'stairs', to: 'stairs',
    feel: 'the water climbs 26 m up the dead escalators on jets, out of the hall into the sky' },
  { id: 'marketViaduct', name: 'Market Viaduct', s0: 1914, s1: 2015, from: 'viaduct', to: 'viaduct',
    feel: 'level, narrow and high over the night market, a short breath before the knot' },
  { id: 'spiralKnot', name: 'Spiral Knot', s0: 2015, s1: 2416, from: 'knot', to: 'knot',
    feel: 'a 270 degree left spiral that drops 22 m; the way out passes under the viaduct you just drove' },
  { id: 'underpass', name: 'Viaduct Underpass', s0: 2416, s1: 2542, from: 'exit', to: 'exit',
    feel: 'a loose S at the bottom of the knot, 20 m under the viaduct, in its shadow' },
  { id: 'nightMarket', name: 'Night Market Canals', s0: 2542, s1: 3266, from: 'marketW', to: 'marketOut',
    feel: 'narrow canals through the stalls: a west dogleg, a long alley, an east dogleg, awnings and bamboo scaffolds to smash' },
  { id: 'containerHarbor', name: 'Container Harbor', s0: 3266, s1: 3577, from: 'harbor', to: 'harbor',
    feel: 'the walls fall away into the container yard; a left sweep, a straight and a right sweep, climbing to the freighter' },
  { id: 'freighterDeck', name: 'Freighter Deck', s0: 3577, s1: 3697, from: 'freighter', to: 'freighter',
    feel: 'the capsized freighter: jets, a spray curtain and a barge ramp aimed at the sky' },
  { id: 'leapBasin', name: 'Freighter Leap and Landing Basin', s0: 3697, s1: 4151, from: 'leap', to: 'basin',
    feel: 'a 12 m drop of air, a soft landing in the open basin, then a wide right sweep on buoy lines' },
  { id: 'craneYard', name: 'Crane Yard', s0: 4151, s1: 4629, from: 'craneYard', to: 'craneYard',
    feel: 'S-bends under the swinging cranes; the climb back toward the street begins' },
  { id: 'harborCanal', name: 'Harbor Canal and Monorail', s0: 4629, s1: 4901, from: 'canal', to: 'canal',
    feel: 'a tight S under the monorail; on lap 3 the monorail falls into it' },
  { id: 'onRamp', name: 'Neon On-Ramp', s0: 4901, s1: 5089, from: 'onramp', to: 'onramp',
    feel: 'a right turn up an 18 m ramp back onto the boulevard; the finish line is 60 m past the top' },
];

/** The same rides keyed by id, for scenery that wants a sector. */
export const KOWLOON_SECTORS = Object.fromEntries(KOWLOON_RIDES.map((r) => [r.id, { s0: r.s0, s1: r.s1, feel: r.feel }])) as
  Readonly<Record<string, { s0: number; s1: number; feel: string }>>;

// ───────────────────────────── the set pieces ─────────────────────────────

export interface KowloonSetPiece {
  readonly name: string;
  /** Where it starts. For the Neon Boulevard it starts on the last 60 m of the lap (s0 5089) and wraps over the line. */
  readonly s: number;
  readonly s1: number;
  readonly wrapsLap?: true;
  /** What makes it a set piece (one a rider would tell a friend about). */
  readonly what: string;
}

/**
 * The signature set pieces. The ride bar needs at least two of NEON BOULEVARD, FLOODED METRO CONCOURSE and FREIGHTER DECK JUMP;
 * all three are here. The Atrium Skylight is a SECRET and belongs to the secrets agent (it is not listed here). The Metro Torrent,
 * the Spiral Knot and the Monorail Collapse are set pieces of the ride but not of the bar's list.
 */
export const SET_PIECES: readonly KowloonSetPiece[] = [
  { name: 'Neon Boulevard', s: 5089, s1: 360, wrapsLap: true,
    what: 'the ONE deliberate near-straight of the lap (410 m of eight-lane road across the start line, measured on the driven spline): gantries every 95 m with a ring under each, the start grid, a roaring crowd; everything else on the lap bends' },
  { name: 'Flooded Metro Concourse', s: 1346, s1: 1813,
    what: 'a 445 m roofed station hall at the foot of the Metro Torrent: 27 m half width and dead flat, a derailed train lying along the right wall, platform pillars, a sunken train car to hop, a rain curtain over a secret culvert; the quiet room in the middle of the ride' },
  { name: 'Freighter Deck Jump', s: 3577, s1: 3836,
    what: 'a 260 m run over the capsized freighter on jets, a 5.5 m barge ramp at the lip, and a 12 m fall of open water: the whole lap\'s big air, landing in a soft 200 m basin' },
  { name: 'Metro Torrent', s: 1043, s1: 1346,
    what: 'the street falls 28 m down a stairwell of white water at 9 degrees through an S; the current is 14 m/s' },
  { name: 'Monorail Collapse', s: 4629, s1: 4901,
    what: 'LAP 3 ONLY: the monorail beam over the harbor canal drops into it as the leader goes by (catastrophe monorailCollapse); wreckage and a fallen railcar ramp stand in the canal after it' },
];

// ───────────────────────────── the secret spots ─────────────────────────────

export interface KowloonSecretSpot {
  readonly id: string;
  readonly name: string;
  readonly s0: number;
  readonly s1: number;
  /** Half width of the main water along the spot, m (min..max). */
  readonly halfWidth: readonly [number, number];
  /** Water height over the harbor mean along the spot (min..max), m. */
  readonly y: readonly [number, number];
  /** What the spot can host. */
  readonly hosts: string;
}

/**
 * Five places kept WIDE, LEVEL and CLEAR for the secrets agent: no ramp, obstacle, hazard, smashable, curtain, booster or ring
 * of the main loop stands inside [s0, s1] (tests/kowloon-items.test pins it). Both walls of every spot are plain hard wall: a
 * hidden route starts at a doorway in it (BranchDef.doorway, one-sided) on the side the secrets agent chooses.
 */
export const SECRET_SPOTS: readonly KowloonSecretSpot[] = [
  { id: 'atriumSkylight', name: 'Atrium Skylight off-ramp', s0: 782, s1: 860, halfWidth: [28.4, 30.5], y: [30, 30],
    hosts: 'a feeder ramp on the street level, a route that climbs through the skylight of a shopping atrium and drops back onto the overpass corner; 78 m of flat road, 58 m wide' },
  { id: 'marketAlley', name: 'Market-stall alley', s0: 2689, s1: 2770, halfWidth: [17, 18], y: [6, 6],
    hosts: 'a doorway in either wall of the 100 m straight of the west canal (36 m wide here, widened from 30); a narrow stall-lined alley that rejoins in the east dogleg' },
  { id: 'rainCulvert', name: 'Rain-curtain culvert', s0: 1536, s1: 1622, halfWidth: [27, 27], y: [2, 2.6],
    hosts: 'a culvert mouth behind a rain curtain in either wall of the station hall; 86 m of flat straight, 54 m wide, under the hall roof (the concourse tunnel covers it)' },
  { id: 'garageShutter', name: 'Garage shutter', s0: 3395, s1: 3447, halfWidth: [28, 30], y: [10.5, 13.6],
    hosts: 'a roll-up shutter in either wall of the container-yard straight; the water climbs gently (about 3.4 degrees, 3 m over the spot) along it' },
  { id: 'monorailGap', name: 'Monorail-collapse gap', s0: 4690, s1: 4745, halfWidth: [26.5, 28], y: [7.9, 11],
    hosts: 'a route that exists only after the lap-3 collapse (BranchDef.catastrophe = "monorailCollapse"); leave the LEFT bank (the wreckage stands right of the centre line from s 4752)' },
];

// ───────────────────────────── stacks ─────────────────────────────

export interface KowloonStack {
  readonly id: string;
  /** The stretch of the main loop that passes above. */
  readonly upper: readonly [s0: number, s1: number];
  readonly lower: readonly [s0: number, s1: number];
  /** Smallest water-to-water gap, m (measured on the built lap, at least 18). */
  readonly gap: number;
}

/** The one place the lap crosses itself: the way out of the Spiral Knot passes 19.6 m under the viaduct. No hidden route may cross either. */
export const KOWLOON_STACKS: readonly KowloonStack[] = [
  { id: 'knotUnderViaduct', upper: [1914, 1965], lower: [2466, 2542], gap: 19.6 },
];

// ───────────────────────────── main-loop devices ─────────────────────────────

/** Ramps of the main loop IN LAYOUT ORDER (their index is their layout index; a route's ramps follow from `rampBase`). */
export interface RampSpot extends Pick<RampDef, 's' | 'u' | 'width' | 'length' | 'height' | 'kind'> {
  readonly id: string;
  readonly yawDeg?: number;
  readonly catastrophe?: string;
  /** RampDef.aiTakes. */
  readonly aiTakes?: boolean;
  readonly note: string;
}

export const CATASTROPHE = {
  id: 'monorailCollapse',
  name: 'Monorail Collapse',
  triggerLap: 3,
  /** The leader passing this s on lap 3 arms the collapse. */
  triggerS: 4440,
  impactDelay: 2.7,
  /** Splashdown point on the main line: the middle of the harbor canal S, where the beam crosses. */
  splashS: 4755,
  /** The monorail's two piers stand at the channel edges here; they stay after the span has gone. */
  pierS: 4755,
  note: 'wired like the Ironvale rail bridge: waves (a bore and a ring), a railcar ramp and wreck obstacles that exist only after the impact',
} as const;

export const RAMP_SPOTS: readonly RampSpot[] = [
  { id: 'slab', s: 1024, u: -5, width: 16, length: 20, height: 2.4, kind: 'stone', yawDeg: -3,
    note: 'the fallen flyover slab at the exit of the overpass corner, left of centre, wide and square to the line out of the corner: the flight carries out over the torrent crest' },
  { id: 'railcarHop', s: 1435, u: -6, width: 14, length: 28, height: 2.4, kind: 'railcar', yawDeg: -2, aiTakes: true,
    note: 'a sunken metro car in the station hall: hop it or go round' },
  { id: 'containerLid', s: 3365, u: 3, width: 14, length: 18, height: 2.4, kind: 'wood', yawDeg: -3,
    note: 'a floating container lid in the yard, right of centre: the way to the garage shutter on the left stays clear' },
  { id: 'freighterDeck', s: 3678, u: 14, width: 18, length: 36, height: 5.5, kind: 'barge',
    note: 'THE FREIGHTER DECK RAMP: lip at s 3696, the water falls 12 m from s 3727; the barge ramps of 5 m or more are exempt from the small-ramp catapult test' },
  { id: 'monorailSpan', s: 4772, u: 0, width: 14, length: 30, height: 3.5, kind: 'railcar', yawDeg: 10, catastrophe: CATASTROPHE.id,
    note: 'the fallen monorail car in the canal; stands only after the collapse' },
];

export interface BoosterSpot { readonly id: string; readonly s0: number; readonly s1: number; readonly accel: number; readonly maxKt: number; readonly kind: 'jet' | 'vortex' | 'penstock' }
export const BOOSTER_SPOTS: readonly BoosterSpot[] = [
  { id: 'torrentRun', s0: 1075, s1: 1190, accel: 6, maxKt: 150, kind: 'penstock' },
  { id: 'escalatorJets', s0: 1795, s1: 1900, accel: 7, maxKt: 135, kind: 'jet' },
  { id: 'freighterJets', s0: 3595, s1: 3672, accel: 6, maxKt: 145, kind: 'jet' },
];

export interface CurtainSpot { readonly id: string; readonly s: number; readonly width: number; readonly height: number; readonly style: 'jaws' | 'waterfall' | 'veil' | 'mirror' }
export const CURTAIN_SPOTS: readonly CurtainSpot[] = [
  { id: 'concourseFalls', s: 1352, width: 40, height: 22, style: 'waterfall' },
  { id: 'awningsWest', s: 2575, width: 24, height: 14, style: 'veil' },
  { id: 'awningsEast', s: 3090, width: 24, height: 14, style: 'veil' },
  { id: 'freighterSpray', s: 3588, width: 56, height: 20, style: 'waterfall' },
];

/** The main loop has NO gate: every gate of the course is on a hidden route (the secrets agent's). */
export const GATE_SPOTS: readonly never[] = [];

export interface TunnelSpot { readonly id: string; readonly s0: number; readonly s1: number; readonly height: number; readonly kind: 'intake' | 'cave' | 'penstock' | 'vortex' }
export const TUNNEL_SPOTS: readonly TunnelSpot[] = [
  { id: 'concourseHall', s0: 1356, s1: 1715, height: 24, kind: 'intake' },
  { id: 'marketArcade', s0: 2548, s1: 2672, height: 16, kind: 'cave' },
];

export interface SmashSpot { readonly id: string; readonly s: number; readonly f: number; readonly width: number; readonly height: number; readonly depth: number; readonly kind: DestructibleDef['kind'] }
/** f is the lane fraction (-1 left wall .. +1 right wall) of the box's centre; items.ts turns it into u. */
export const SMASH_SPOTS: readonly SmashSpot[] = [
  { id: 'roadblock', s: 548, f: 0.55, width: 8, height: 4, depth: 3, kind: 'barricade' },
  { id: 'platformScaffold', s: 1500, f: 0.6, width: 7, height: 6, depth: 3, kind: 'scaffold' },
  { id: 'stallsWest', s: 2562, f: -0.55, width: 6, height: 4, depth: 3, kind: 'barricade' },
  { id: 'bambooWest', s: 2640, f: 0.5, width: 6, height: 7, depth: 3, kind: 'scaffold' },
  { id: 'bambooEast', s: 3020, f: -0.5, width: 6, height: 7, depth: 3, kind: 'scaffold' },
  { id: 'stallsEast', s: 3125, f: 0.55, width: 6, height: 4, depth: 3, kind: 'barricade' },
  { id: 'containerRafts', s: 3478, f: -0.75, width: 12, height: 1.4, depth: 4, kind: 'raft' },
  { id: 'craneFooting', s: 4450, f: 0.5, width: 8, height: 4, depth: 3, kind: 'masonry' },
  { id: 'canalBarrier', s: 4640, f: -0.55, width: 7, height: 4, depth: 3, kind: 'barricade' },
];

export interface LandingZoneSpot { readonly id: string; readonly s0: number; readonly s1: number; readonly heavyFall: number; readonly toleranceBonusDeg: number }
/** Soft landings: the foot of the Metro Torrent (a flight off the slab), the basin below the freighter leap. No hazard or obstacle inside. */
export const LANDING_ZONE_SPOTS: readonly LandingZoneSpot[] = [
  { id: 'torrentFoot', s0: 1250, s1: 1345, heavyFall: 36, toleranceBonusDeg: 8 },
  { id: 'leapBasin', s0: 3790, s1: 3990, heavyFall: 38, toleranceBonusDeg: 8 },
];

/** Checkpoints: s, bonus (s) and name. Eight, the clock starts at 28 s. */
export const CHECKPOINT_SPOTS: ReadonlyArray<{ s: number; bonus: number; name: string }> = [
  { s: 0, bonus: 14, name: 'Neon Boulevard Finish Gantry' },
  { s: 779, bonus: 14, name: 'Gantry Run Arch' },
  { s: 1346, bonus: 14, name: 'Metro Concourse Gate' },
  { s: 1914, bonus: 14, name: 'Viaduct Gate' },
  { s: 2542, bonus: 14, name: 'Market Canal Gate' },
  { s: 3266, bonus: 14, name: 'Container Harbor Gate' },
  { s: 3836, bonus: 14, name: 'Landing Basin Buoy' },
  { s: 4629, bonus: 14, name: 'Monorail Canal Gate' },
];

// ───────────────────────────── world positions ─────────────────────────────

let splineMemo: TrackSpline | null = null;
/** A spline of the main loop alone (never mutated). Built once. */
export function kowloonMainSpline(): TrackSpline {
  if (!splineMemo) splineMemo = new TrackSpline([buildKowloonMain()]);
  return splineMemo;
}

export interface KowloonWorldPos {
  x: number; y: number; z: number;
  /** Heading of travel at s, degrees, 0 = north (-Z), + toward the left (west). */
  headingDeg: number;
  halfWidth: number;
}

const scratch = createTrackSample();
/** World position of main-loop (s, u, h): u + right of travel, h over the local water. s may exceed the lap (it wraps). */
export function kowloonWorldAt(s: number, u = 0, h = 0): KowloonWorldPos {
  const spline = kowloonMainSpline();
  const q = spline.sampleAt(0, spline.wrapS(0, s), u, scratch);
  return {
    x: q.cx + q.rx * u, y: q.cy + q.bankTan * u + h, z: q.cz + q.rz * u,
    headingDeg: (Math.atan2(-q.tx, -q.tz) * 180) / Math.PI, halfWidth: q.halfWidth,
  };
}
