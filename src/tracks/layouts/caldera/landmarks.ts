/**
 * CALDERA ABYSS: named places on the main loop. Scenery, items, routes, the AI harness and the docs all anchor on these
 * numbers instead of hard-coding distances. The NAMES in this file are the contract and stay stable; the numbers are read off
 * the geometry of main.ts when the module loads, so a change to the plan moves them and nothing else has to be edited.
 *
 * Every `s` is REAL main-loop arc length in metres (spline arc length, not the planar turtle distance main.ts authors in).
 * `u` is lateral, + right of travel; `h` is height above the local water; `side` is -1 for the left of travel, +1 for the
 * right. Heading 0 is north (-Z) and a left turn is positive: the boats start at the origin heading north and the cape sweep
 * turns left, so the Geyser Bay runs south-west along the west side and the whirlpool lies at the south end.
 *
 * Nothing here reads scenery or physics; the module builds the main branch (data) and a TrackSpline of it, once.
 */
import type { LandingZone } from '../../../core/trip';
import { createTrackSample } from '../../../core/types';
import { TrackSpline } from '../../TrackSpline';
import { buildCalderaMain, calderaAt, calderaSOfD, HEIGHTS, LEAP, leapLipD, type CalderaSegmentName } from './main';

// ───────────────────────────── the spline and the world ─────────────────────────────

const MAIN_SPLINE = new TrackSpline([buildCalderaMain()]);
const D_TO_S = calderaSOfD(MAIN_SPLINE);
const r1 = (v: number): number => Math.round(v * 10) / 10;

/** Real s of the fraction `f` (0..1) along a segment of the plan (see CALDERA_SEGMENTS in main.ts). */
export function calderaS(segment: CalderaSegmentName, f = 0): number { return r1(D_TO_S(calderaAt(segment, f))); }

/** Real length of the lap in metres (the catalogue shows 5450). */
export const CALDERA_LAP_M: number = r1(MAIN_SPLINE.mainLength);

/** Where a main-loop position is in the world. `heading` is radians, 0 = north (-Z), + = left; (tx, tz) the unit tangent. */
export interface CalderaWorldPos {
  x: number; y: number; z: number; heading: number; halfWidth: number; tx: number; tz: number; rx: number; rz: number;
}

/**
 * World position of main-loop distance `s` at lateral offset `u` (+ right) and height `h` above the local water. `u` may be
 * beyond the half width (scenery and routes place things outside the channel). s wraps around the lap.
 */
export function calderaWorld(s: number, u = 0, h = 0): CalderaWorldPos {
  const q = MAIN_SPLINE.sampleAt(0, s, 0, createTrackSample());
  const bank = q.bankTan * u;
  return {
    x: q.cx + q.rx * u, y: q.cy + bank + h, z: q.cz + q.rz * u, heading: Math.atan2(-q.tx, -q.tz), halfWidth: q.halfWidth,
    tx: q.tx, tz: q.tz, rx: q.rx, rz: q.rz,
  };
}

// ───────────────────────────── the five stretches (sectors) ─────────────────────────────

export interface CalderaSector {
  readonly name: string;
  readonly s0: number;
  readonly s1: number;
  /** The one-line feel the scenery, the audio and the HUD read. */
  readonly feel: string;
}

const S = calderaS;
const LIP_S = r1(D_TO_S(leapLipD()));
/** Where the leap's fall face ends (its foot) and where the deck of the lava falls approach begins, real s. */
const FACE_FOOT_S = r1(D_TO_S(leapLipD() + LEAP.faceFoot));
const PLATEAU_S = S('plateau', 0);

/**
 * The lap in course order; each sector starts where the last one ends and the last ends at the lap length. The grid and the
 * landing of the leap share `startBasin` (the lap wraps), so the sectors tile 0..lap exactly.
 */
export const SECTORS = {
  startBasin: {
    name: 'Ash Basin', s0: 0, s1: S('sweep', 0),
    feel: 'Flat black water under a low ember sky: the grid, the finish line and the soft landing of the Magma Falls Leap; calm before the first sweep.',
  },
  emberSweep: {
    name: 'Cape Sweep', s0: S('sweep', 0), s1: S('bayA', 0),
    feel: 'One long 180 degree left sweep round a smoking cape: wide open water, the whole field fanned out, the glow of the bay ahead.',
  },
  geyserBay: {
    name: 'Geyser Bay', s0: S('bayA', 0), s1: S('cavern', 0),
    feel: 'Jagged basalt sea arches and S-bends; geysers erupt on the straights and throw boats at the sky.',
  },
  magmaTubeCavern: {
    name: 'Magma Tube Cavern', s0: S('cavern', 0), s1: S('whirl', 0),
    feel: 'A narrow winding sea cave: fissures glow under the water, magma curtains hang from the roof, tight turns and a long drop.',
  },
  whirlpoolSlingshot: {
    name: 'Whirlpool Slingshot', s0: S('whirl', 0), s1: S('gauntA', 0),
    feel: 'A big sweeping 270 degree basin turn with a current that carries the outer rim; the lap-2 rig collapse turns it into a maelstrom.',
  },
  basaltArchGauntlet: {
    name: 'Basalt Arch Gauntlet', s0: S('gauntA', 0), s1: PLATEAU_S,
    feel: 'Climbing, twisting channel between basalt arches: two long climbs of 29 m with a flat terrace between them, lane changes and wiggles.',
  },
  lavaFallsApproach: {
    name: 'Lava Falls Approach', s0: PLATEAU_S, s1: r1(LIP_S - 20),
    feel: 'The high plateau: a flat run-up, the roar of the falls ahead, the whole caldera below. Last place to find top speed.',
  },
  magmaFallsLeap: {
    name: 'Magma Falls Leap', s0: r1(LIP_S - 20), s1: CALDERA_LAP_M,
    feel: 'The lip, a 36 m leap over the river of fire and the ocean landing that runs through the finish gate.',
  },
} as const satisfies Record<string, CalderaSector>;

export type CalderaSectorId = keyof typeof SECTORS;

/** Named stretches inside the sectors that items and routes anchor on. */
export const STRETCHES = {
  /** The first of the two Bay straights: flat water at sea level, a modest mound launches here. */
  moundStraight: { s0: S('mound', 0), s1: S('mound', 1) },
  /** The Great Geyser straight: the long straight of the bay, on the lava shelf at +10 m. */
  greatGeyserStraight: { s0: S('geyser', 0), s1: S('geyser', 1) },
  /** The climb onto the lava shelf across the second S-bend. */
  shelfClimb: { s0: S('bayB', 0), s1: S('bayB', 1) },
  /** The cavern: the first drop (10 to -4 m), the level step between the drops, the deep drop (-4 to -19 m). The six turns run through all three. */
  cavernMouthDrop: { s0: S('cavern', 0.02), s1: S('cavern', 0.33) },
  cavernWinding: { s0: S('cavern', 0.33), s1: S('cavern', 0.42) },
  cavernDeepDrop: { s0: S('cavern', 0.42), s1: S('cavern', 0.8) },
  /** The slingshot: the entry, the 270 degree turn proper and the right turn out of it. */
  whirlEntry: { s0: S('approach', 0), s1: S('whirl', 0.1) },
  whirlTurn: { s0: S('whirl', 0), s1: S('whirl', 1) },
  whirlRim: { s0: S('rim', 0), s1: S('rim', 1) },
  /** The two long climbs out of the caldera and the flat terrace between them (real s, from the first lane change to the plateau). */
  terraces: { s0: S('gauntA', 0), s1: PLATEAU_S },
  /** The flat run-up on the plateau, the lip, the fall face and the foot where the water is level again. */
  leapRunUp: { s0: PLATEAU_S, s1: LIP_S },
  leapFace: { s0: LIP_S, s1: FACE_FOOT_S },
  leapLanding: { s0: FACE_FOOT_S, s1: CALDERA_LAP_M },
} as const satisfies Record<string, { s0: number; s1: number }>;

/** The drawn cave shell of the Magma Tube Cavern (a `tunnels` entry): from just inside the mouth to just before the basin. */
export const CAVERN_SHELL = { s0: S('cavern', 0.03), s1: S('cavern', 0.97) } as const;

// ───────────────────────────── set pieces ─────────────────────────────

export interface CalderaSetPiece {
  readonly id: 'geyserBay' | 'magmaTubeCavern' | 'whirlpoolSlingshot' | 'magmaFallsLeap';
  readonly name: string;
  /** The signature moment (main loop, real s). */
  readonly s: number;
  readonly s0: number;
  readonly s1: number;
  /** What makes it a set piece (read by the bar test and the docs). */
  readonly what: string;
}

/**
 * The four signature set pieces of the course (the bar needs two; Caldera has all four). The same list is exported from
 * ../caldera.ts as SET_PIECES.
 */
export const SET_PIECES: readonly CalderaSetPiece[] = [
  {
    id: 'geyserBay', name: 'Geyser Bay', s: S('geyser', 0.15), s0: SECTORS.geyserBay.s0, s1: SECTORS.geyserBay.s1,
    what: 'Five S-bends between basalt arches; a small hop on the first straight, the Great Geyser hop with its jet booster on the second, and an aerial chain of Crimson Overdrive Cores above the Great Geyser.',
  },
  {
    id: 'magmaTubeCavern', name: 'Magma Tube Cavern', s: S('cavern', 0.5), s0: SECTORS.magmaTubeCavern.s0, s1: SECTORS.magmaTubeCavern.s1,
    what: 'An enclosed `cave` tunnel (a drawn shell round a flat channel): six turns at R 125 m in water 46 to 52 m wide with 25 m between them, magma curtains from the roof and two drops of 14 m and 15 m, each eased over 250 m or more.',
  },
  {
    id: 'whirlpoolSlingshot', name: 'Whirlpool Slingshot', s: S('whirl', 0.5), s0: SECTORS.whirlpoolSlingshot.s0, s1: SECTORS.whirlpoolSlingshot.s1,
    what: 'A 270 degree turn at R 250 m, 88 m wide, with a 9 m/s current and a vortex booster that carry a boat round the outer rim; on lap 2 a geothermal rig topples in and the basin becomes a maelstrom.',
  },
  {
    id: 'magmaFallsLeap', name: 'Magma Falls Leap', s: LIP_S, s0: SECTORS.lavaFallsApproach.s0, s1: CALDERA_LAP_M,
    what: 'The one deliberate near-straight of the lap (the plateau and the finish straight, about 660 m): a huge ramp at the lip, a 36 m leap over the river of fire and a landing zone that runs through the finish gate.',
  },
];

// ───────────────────────────── the lap-2 catastrophe ─────────────────────────────

/** The id the items, the obstacles that stand only after it, the routes and the scenery cross-reference. */
export const CATASTROPHE_ID = 'rigCollapse';

const SPLASH_S = S('whirl', 0.3);
const SPLASH_U = -30;
const splashAt = calderaWorld(SPLASH_S, SPLASH_U, 0);

/**
 * The geothermal rig that topples into the caldera on lap 2 (kind 'bridge': a structure falls across the water). It arms when
 * the leader passes `triggerS` on lap 2; the splash lands `impactDelay` seconds later on the inner half of the whirlpool, and the
 * wreck and the fallen derrick stand there for the rest of the race.
 */
export const CATASTROPHE = {
  id: CATASTROPHE_ID,
  name: 'Geothermal Rig Collapse',
  triggerLap: 2,
  /** The leader leaves the cavern: the whole pack sees the rig go. */
  triggerS: S('approach', 0.5),
  impactDelay: 3,
  /** Splash point: the inner half of the whirlpool, 30 m left of the centreline, a third of the way round the turn. */
  splash: { s: SPLASH_S, u: SPLASH_U, x: splashAt.x, y: splashAt.y, z: splashAt.z },
  /** The way the rig falls: across the channel, from the inside of the turn toward the outer rim. */
  dir: { x: splashAt.rx, z: splashAt.rz },
} as const;

// ───────────────────────────── the start ─────────────────────────────

/** Front grid row (startS). The first bend starts at s 120, so the grid has 60 m of run. */
export const CALDERA_START_S = 60;

// ───────────────────────────── hidden-route sites ─────────────────────────────

export type SecretSpotKind = 'curtain' | 'jump' | 'panel' | 'event' | 'timed';

export interface SecretSpot {
  readonly id: 'lavaTubeSkip' | 'geyserLedge' | 'obsidianWall' | 'toppledRigSpur' | 'steamVentGate';
  readonly kind: SecretSpotKind;
  readonly name: string;
  /** Where a route may leave the main loop (real s range), and on which side. Wide, level and clear of ramps and obstacles. */
  readonly mouth: { readonly s0: number; readonly s1: number; readonly side: -1 | 1 };
  /** Where it may rejoin (or merge back); the same guarantees. */
  readonly rejoin: { readonly s0: number; readonly s1: number; readonly side: -1 | 1 };
  /** What each end can host, in words the secrets agent reads. */
  readonly hosts: string;
}

/**
 * The five sites of the hidden routes (the routes themselves are routes.ts's). The main-loop items of items.ts keep clear of every
 * range below (tests/caldera-layout.test.ts checks that no ramp, obstacle, destructible, gate, curtain or booster stands in one
 * and that the water there is level and at least 26 m half wide).
 */
export const SECRET_SPOTS: readonly SecretSpot[] = [
  {
    id: 'lavaTubeSkip', kind: 'curtain', name: 'Lava-tube skip behind a magma curtain',
    mouth: { s0: S('sweep', 0.3), s1: S('sweep', 0.55), side: -1 },
    rejoin: { s0: S('sweep', 0.8), s1: S('bayA', 0.1), side: -1 },
    hosts: 'The cape sweep turns left round a smoking cape, so a lava tube can cut across its chord (about 350 m against the 550 m arc). ' +
      'The mouth is a doorway in the left wall of the sweep behind a magma curtain that is the route\'s own: level water at sea level, 36 to 40 m half wide. ' +
      'It comes back out on the left at the foot of the sweep, level, at the first S-bend. Only pickups of the main line stand in these ranges.',
  },
  {
    id: 'geyserLedge', kind: 'jump', name: 'Geyser-launched ledge',
    mouth: { s0: S('geyser', 0.4), s1: S('geyser', 0.8), side: 1 },
    rejoin: { s0: S('geyser', 0.92), s1: S('bayC', 1), side: 1 },
    hosts: 'The Great Geyser straight is flat on the +10 m lava shelf, 34 to 36 m half wide. The main geyser ramp and its jet stand at the START of the straight, ' +
      'so a boat thrown by it is in the air over the mouth range: the ledge (a ridge shelf 10 to 16 m above the water, on the right) is the jump-only entrance. ' +
      'The ridge route comes back where the straight ends, at the cavern mouth. No obstacle, hazard or main-line pickup stands on the right half of the mouth range.',
  },
  {
    id: 'obsidianWall', kind: 'panel', name: 'Obsidian wall under a basalt arch',
    mouth: { s0: S('gauntB', 0.02), s1: S('gauntB', 0.4), side: 1 },
    rejoin: { s0: S('gauntC', 0.1), s1: S('gauntC', 0.7), side: 1 },
    hosts: 'The mouth lies on the flat terrace between the two climbs of the Basalt Arch Gauntlet (+7 m) and the foot of the second climb; the rejoin on the top third of that climb (+27 to +36 m, at most 6.5 degrees of grade). A breakable obsidian slab can stand in the right wall under one of the arches ' +
      '(the slab is the route\'s own, never a main-line destructible). The spur runs in the rock beside the channel and comes out on the second climb.',
  },
  {
    id: 'toppledRigSpur', kind: 'event', name: 'Toppled-rig spur into the caldera',
    mouth: { s0: S('whirl', 0.22), s1: S('whirl', 0.4), side: -1 },
    rejoin: { s0: S('whirl', 0.62), s1: S('whirl', 0.85), side: -1 },
    hosts: 'The inner (left) half of the whirlpool: level water at -22 m, 44 m half wide. After the lap-2 rig collapse the toppled derrick forms a spur that runs from the rim ' +
      'into the caldera island and comes back out on the rim about 400 m later. It is closed until the catastrophe. The main loop keeps its wreck obstacles on the inner third of the rim ' +
      'and clear of the outer two thirds of the mouth range; the rejoin range stays clear.',
  },
  {
    id: 'steamVentGate', kind: 'timed', name: 'Steam-vent gate to a sulfur cavern',
    mouth: { s0: S('mound', 0.1), s1: S('mound', 0.9), side: -1 },
    rejoin: { s0: S('geyser', 0), s1: S('geyser', 0.3), side: -1 },
    hosts: 'The first Bay straight (sea level, 32 m half wide, 185 m of straight water) carries the gate: a steam vent in the left wall that opens and shuts on a timer (a GateDef of the route). ' +
      'It leads to a sulfur cavern that runs behind the second S-bend and merges back on the left of the Great Geyser straight, where the shelf is level at +10 m. ' +
      'The geyser ramp at the start of that straight stands about the centreline, well inside the water the cavern comes back on.',
  },
];

// ───────────────────────────── landing zones ─────────────────────────────

/**
 * Soft landing stretches: the leap's landing through the finish gate and the start basin (the lap wraps; the grid is level
 * water, too). `heavyFall` is the vertical speed (m/s) that still counts as a clean skim.
 */
export const LANDING_ZONE_S: readonly (readonly [s0: number, s1: number])[] = [
  [FACE_FOOT_S, CALDERA_LAP_M],
  [0, CALDERA_START_S + 60],
];

export function buildCalderaLandingZones(): LandingZone[] {
  return LANDING_ZONE_S.map(([s0, s1], k): LandingZone => ({
    branch: 0, s0, s1, heavyFall: k === 0 ? 46 : 38, toleranceBonusDeg: 10,
  }));
}

// ───────────────────────────── checkpoints ─────────────────────────────

/** Eight checkpoints and the line (9 in all); the clock is tuned in items.ts and checked by the shared layout test. */
export const CHECKPOINT_SITES: readonly { readonly s: number; readonly name: string }[] = [
  { s: 0, name: 'Start / Finish' },
  { s: calderaS('bayA', 0.1), name: 'Geyser Bay' },
  { s: calderaS('geyser', 0.1), name: 'Great Geyser' },
  { s: calderaS('cavern', 0.5), name: 'Magma Tube Cavern' },
  { s: calderaS('whirl', 0.25), name: 'Whirlpool Slingshot' },
  { s: calderaS('whirl', 0.82), name: 'Maelstrom Rim' },
  { s: calderaS('gauntA', 0.8), name: 'Basalt Arch Gauntlet' },
  { s: calderaS('gauntC', 0.45), name: 'Lava Falls Climb' },
  { s: calderaS('plateau', 0.15), name: 'Magma Falls Plateau' },
];

// ───────────────────────────── heights ─────────────────────────────

export { HEIGHTS, LEAP };
export const CALDERA_LIP_S = LIP_S;
export const CALDERA_FACE_FOOT_S = FACE_FOOT_S;
