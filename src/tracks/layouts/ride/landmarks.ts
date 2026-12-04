/**
 * SYNESTHESIA RAPIDS (theme-park ride): named places on the main loop. Plain data, no imports, so scenery, items, routes
 * and the AI harness can all anchor on the same numbers instead of hard-coding distances (design change 10).
 *
 * Every `s` is REAL main-loop arc length in metres (spline arc length, not the planar turtle distance used by main.ts),
 * measured on the built 4866 m lap. `u` is lateral, + right of travel; `h` is height above the local water. `side` is the
 * wall a doorway or cache is on (+1 right, -1 left). Left of travel is east on the lap's north-heading start (heading 0 =
 * north = -Z), which is why the Organ Pipes (left) are "east of the nave".
 *
 * tests/ride-main.test.ts rebuilds the lap and fails when the ride boundaries, ramps, lip, crest, boosters, landing zones,
 * calm spots, stacks or arc centres drift more than 1.5 m from the geometry they name, so a change to the planar plan or
 * heights in main.ts (not to w / bank / waves, which never move s) must update this file. The doorway and rejoin ranges
 * are the design's appendix C numbers; routes.ts (Part 7) owns the route geometry that leaves from them.
 *
 * Values quoted in docs/tracks/synesthesia-ride-design.md sections 2 and 3 and appendices B and C are used as they stand.
 * Where the design left a position open the note says "proposed" and why.
 */

/** Real length of the lap (4865.64 m measured); the catalog and the net layer quote this. */
export const RIDE_LAP_M = 4866;
/** Front grid row. The first bend starts at s 150, so the grid has 50 m of run. */
export const RIDE_START_S = 100;

// ───────────────────────────── the 14 rides ─────────────────────────────

export interface RideRide {
  readonly id: string;
  readonly name: string;
  readonly s0: number;
  readonly s1: number;
  /** The beat of the ride's story (design section 2). */
  readonly beat: string;
}

/** The 14 rides in lap order; each starts where the last ends and the last ends at the lap length. */
export const RIDE_RIDES: readonly RideRide[] = [
  { id: 'splashdown', name: 'Splashdown Lagoon', s0: 0, s1: 150, beat: 'release' },
  { id: 'lotusLift', name: 'Lotus Lift', s0: 150, s1: 569, beat: 'anticipation' },
  { id: 'meltDrop', name: 'Melt Drop', s0: 569, s1: 661, beat: 'drop' },
  { id: 'halfPipe', name: 'Tie-Dye Half-Pipe', s0: 661, s1: 1000, beat: 'flow' },
  { id: 'corkscrew', name: 'Jellyfish Corkscrew', s0: 1000, s1: 1756, beat: 'long build' },
  { id: 'skyRibbon', name: 'Mobius Sky Ribbon', s0: 1756, s1: 2029, beat: 'vista' },
  { id: 'coaster', name: 'Skywhale Coaster', s0: 2029, s1: 2601, beat: 'anticipation' },
  { id: 'swallowed', name: 'Swallowed', s0: 2601, s1: 2841, beat: 'dread then reveal' },
  { id: 'roseWindow', name: 'Blowhole and Rose Window', s0: 2841, s1: 2877, beat: 'flight' },
  { id: 'organNave', name: 'Organ Nave', s0: 2877, s1: 3038, beat: 'spectacle' },
  { id: 'bellTower', name: 'Bell Tower Helix', s0: 3038, s1: 3529, beat: 'vertigo' },
  { id: 'crypt', name: 'Sunken Crypt and Tomb Corridor', s0: 3529, s1: 3789, beat: 'quiet' },
  { id: 'vortex', name: 'Kaleidoscope Vortex', s0: 3789, s1: 4188, beat: 'rising build' },
  { id: 'superjump', name: 'Ego-Death Superjump', s0: 4188, s1: 4866, beat: 'climax' },
];

// ───────────────────────────── plan values the items and the sim agree on ─────────────────────────────

/** Four zones, the same keys and names as v0.2.0; the water shader has four slots. `ego` is the middle of the vortex. */
export const RIDE_ZONE_S = { melt: 0, mobius: 1000, cathedral: 2860, ego: 4030 } as const;
/** Beat swell is flat here (keeps the superjump honest: v0.2.0 flew only 89 of 144 flights without calm spots). */
export const RIDE_CALM_S: readonly number[] = [4112, 4242, 4412];
/** Proposed checkpoints (design section 2); bonuses 13-14 s, initialCountdown 28. The clock slack test must be rerun. */
export const RIDE_CHECKPOINT_S: readonly number[] = [0, 700, 1450, 2250, 2900, 3640, 4190];
/** The two booster runs: Lotus Lift jets (accel 6, 118 kt) and the Corkscrew updraft (accel 6, 125 kt). */
export const RIDE_BOOSTER_S: readonly (readonly [s0: number, s1: number])[] = [[207, 540], [1061, 1529]];
/** Soft landing zones: the splashdown and basin, the start straight, the Melt Drop foot, the whale-to-nave fall. */
export const RIDE_LANDING_ZONE_S: readonly (readonly [s0: number, s1: number])[] = [[4500, 4866], [0, 160], [589, 751], [2808, 2910]];

// ───────────────────────────── over and under ─────────────────────────────

export interface RideStack {
  readonly id: string;
  /** The stretch of the main loop that passes above. */
  readonly upper: readonly [s0: number, s1: number];
  readonly lower: readonly [s0: number, s1: number];
  /** Smallest water-to-water height gap, m (measured). */
  readonly gap: number;
}

/** The three places the lap passes over or under itself. No other main-over-main pair is under 18 m. */
export const RIDE_STACKS: readonly RideStack[] = [
  { id: 'skyOverLagoon', upper: [2177, 2292], lower: [95, 208], gap: 50.9 },
  { id: 'corkscrewOverHalfPipe', upper: [1384, 1838], lower: [879, 1333], gap: 21.1 },
  { id: 'naveOverTowerFoot', upper: [2941, 3110], lower: [3445, 3603], gap: 22.6 },
];

/** Centres (world x, z) of the long arcs, for set pieces that fill a turn's core. Plan radius is the Turtle's. */
export const RIDE_ARC_CENTRES = {
  liftA: { x: -145, z: -150, radius: 145 },
  liftB: { x: -145, z: -175, radius: 120 },
  corkscrew: { x: -213.9, z: 239.0, radius: 80 },
  bellTower: { x: 364.8, z: 406.7, radius: 78 },
  vortex: { x: 127.1, z: 659.9, radius: 127.1 },
} as const;

// ───────────────────────────── named places ─────────────────────────────

/** What counts as an "event" for the density rule (AC-06). Pickups, rings, hazards and look-only set pieces never do. */
export type RideEventKind = 'ramp' | 'booster' | 'fork' | 'rejoin' | 'enclosed' | 'curtain' | 'smashable';

export interface RideLandmark {
  readonly branch: 0;
  readonly s: number;
  /** End of a range (a doorway, a booster, a stretch). */
  readonly s1?: number;
  readonly u?: number;
  readonly h?: number;
  readonly side?: -1 | 1;
  /** Set when the thing is an AC-06 event on the main loop. */
  readonly event?: RideEventKind;
  readonly note: string;
}

export const RIDE_LANDMARKS = {
  // 1 Splashdown Lagoon
  startLine: { branch: 0, s: 0, u: 0, h: 0, note: 'Start/finish line. The splashdown basin runs through it: 4500-4866 and 0-160 are soft landing zones.' },
  startGantry: { branch: 0, s: 0, u: 0, h: 0, note: 'Calm neon start gantry over the lagoon, no strobes.' },
  startGrid: { branch: 0, s: 100, u: 0, h: 0, note: 'Front grid row (startS). 50 m of straight before the first bend; a person on a standing start is untested.' },
  lotusArchA: { branch: 0, s: 60, u: 0, h: 26, note: 'First lotus arch, over the grid. Legs at the channel edge (obstacles, Part 8).' },
  lagoonLotus: { branch: 0, s: 120, u: -48, h: 0, note: 'Proposed anchor of the giant counter lotus on the left of the lagoon (ten petals; the lift circles it). Secret I\'s petal ramp (s 70 u -18) and ledge (s 104 u -22) are at its foot.' },
  skyRiverOverhead: { branch: 0, s: 150, u: 0, h: 51, note: 'The coaster passes 50.9 m over s 95-208 (stack skyOverLagoon): the whole ride announces itself at GO.' },

  // 2 Lotus Lift
  liftJets: { branch: 0, s: 207, s1: 540, event: 'booster', note: 'Lift jets (vortex booster accel 6, max 118 kt). Petals close overhead above 24 m.' },
  cacheLift: { branch: 0, s: 250, side: -1, event: 'smashable', note: 'Cache (section 3, one of three): barricade on the inner (left) rail, two crimson pods behind.' },
  lotusArchB: { branch: 0, s: 330, u: 0, h: 26, note: 'Second lotus arch, mid-lift. At s 300 its left leg stood within the reach of a prop deflector from the Lotus Crown.' },
  mouthRabbit: { branch: 0, s: 440, s1: 505, side: 1, event: 'fork', note: 'Secret A, The Rabbit Hole: doorway on the outer (right) wall at the top of the lift; cracked parapet panel with a spiral pocket watch (a breakable barricade across the doorway).' },
  liftCrest: { branch: 0, s: 560, u: 0, note: 'Top of the lift: the water is 36 m up and starts the Melt Drop.' },

  // 3 Melt Drop
  exitBloom: { branch: 0, s: 574, s1: 624, side: -1, event: 'rejoin', note: 'Secret I, The Lotus Crown, lands on the lip of the Melt Drop (claims s 104-624).' },
  fallsMelt: { branch: 0, s: 650, u: 0, note: 'Foot of the Melt Drop: tie-dye falls, the third lotus arch (lotusArchC).' },
  lotusArchC: { branch: 0, s: 660, u: 0, h: 26, note: 'Third lotus arch at the foot of the Melt Drop.' },

  // 4 Tie-Dye Half-Pipe
  canyonWalls: { branch: 0, s: 600, s1: 1000, note: 'Tie-dye canyon walls reshaped into the half-pipe silhouette; skirts curl over above 24 m, the water stays flat.' },
  mouthGrotto: { branch: 0, s: 648, s1: 712, side: -1, event: 'fork', note: 'Secret B, The Lava Lamp Grotto: doorway on the left at the half-pipe\'s first bend, behind a curtain of painted falls. Do not turn.' },
  fallsGrotto: { branch: 0, s: 680, side: -1, event: 'curtain', note: 'Waterfall curtain over secret B; one strip runs upward.' },
  exitRabbit: { branch: 0, s: 786, s1: 866, side: 1, event: 'rejoin', note: 'Secret A comes back into the half-pipe.' },
  exitGrotto: { branch: 0, s: 896, s1: 972, side: -1, event: 'rejoin', note: 'Secret B bursts through the canyon wall, then an 80 m parallel run-out.' },

  // 5 Jellyfish Corkscrew
  corkscrewJets: { branch: 0, s: 1061, s1: 1529, event: 'booster', note: 'Updraft jets (vortex booster accel 6, max 125 kt).' },
  jellyfishCore: { branch: 0, s: 1380, u: -80, note: 'The giant jellyfish fills the 55 m core: world centre RIDE_ARC_CENTRES.corkscrew, y 12 to 54+. u -80 is the arc centre for every s of the ride.' },
  veilJellyA: { branch: 0, s: 1250, u: 0, event: 'curtain', note: 'Tentacle veil to drive through (curtain style veil).' },
  cacheCorkscrew: { branch: 0, s: 1380, side: 1, event: 'smashable', note: 'Corkscrew cache (section 4): barricade on the outer (right) wall; a pod trail leaps toward the upper turn.' },
  veilJellyB: { branch: 0, s: 1500, u: 0, event: 'curtain', note: 'Second tentacle veil.' },

  // 6 Mobius Sky Ribbon
  mobiusTwist: { branch: 0, s: 1756, s1: 2029, note: 'Twist rails and veil over the whole ribbon; the park spreads out below. A mirrored copy hangs over secret D.' },
  mouthUnderside: { branch: 0, s: 1824, s1: 1880, side: 1, event: 'fork', note: 'Secret D, The Mobius Underside: the right rail twists under and a light stream follows it. The draft doorway tested 3/6 at 55 m: keep it readable from 70 m or more.' },
  exitUnderside: { branch: 0, s: 2118, s1: 2190, side: -1, event: 'rejoin', note: 'Secret D climbs back up on a light geyser and merges.' },

  // 7 Skywhale Coaster
  whaleFlyby: { branch: 0, s: 2029, s1: 2601, note: 'Whales cross the coaster (four whales); a huge whale turns and waits at the end.' },
  mouthThirdEye: { branch: 0, s: 2250, s1: 2345, side: 1, event: 'fork', note: 'Secret C, The Third Eye: doorway on the inner (right) side of the east leg; closed jellyfish iris on a beat-locked gate (period 6.4 s, open 0.5).' },
  cacheCoaster: { branch: 0, s: 2300, side: -1, event: 'smashable', note: 'Cache (section 3, two of three): barricade on the coaster apex outside edge, two crimson pods behind.' },
  exitThirdEye: { branch: 0, s: 2650, s1: 2730, side: 1, event: 'rejoin', note: 'Secret C merges with an 80 m parallel run-out into the end of the second 90 degree turn.' },
  dropTrigger: { branch: 0, s: 2650, note: 'Proposed trigger of The Drop (lap 2) so the impact lands while the leader is in the nave.' },

  // 8 Swallowed
  whaleJaws: { branch: 0, s: 2605, u: 0, event: 'curtain', note: 'Jaws curtain on the main line, then a ribbed gullet. Hard walls from here to 80 m past the lip.' },
  bellyOpens: { branch: 0, s: 2690, s1: 2800, note: 'The belly: 76 m wide (half width 38), ribcage dome 30 m up, a heart on the right wall that pumps the ramp.' },
  heartRamp: { branch: 0, s: 2708.5, u: 24.5, h: 0, event: 'ramp', note: 'Bass ramp 24 wide x 26 long, rest 3.7 m, peak 4.7 m, beat offset 0, turned 13.4 degrees out toward the heart; its foot is past where a boat off the belly drop comes back to the water. Needs about 200 m of nearly straight water after it. AI must not plan on it.' },
  mouthHeart: { branch: 0, s: 2735, s1: 2790, side: 1, event: 'fork', note: 'Secrets E (Heart Chamber) and F (Pearl, nested inside E): doorway behind a rib.' },
  heartLedge: { branch: 0, s: 2744.5, u: 29, h: 2.5, note: 'Ledge from 36 m past the ramp centre, on the line of the ramp, 2.5 m up and climbing to about 8 m; open on every beat, its lamps counting beats 5-8 of the 16-beat phrase.' },

  // 9 Blowhole and Rose Window
  blowhole: { branch: 0, s: 2841, u: 0, event: 'enclosed', note: 'Out of the whale: slide out of the blowhole.' },
  roseWindow: { branch: 0, s: 2860, u: 0, h: 15, note: 'Fly through a 72 m rose window, rim about 31 m up.' },
  cacheRose: { branch: 0, s: 2860, side: -1, event: 'smashable', note: 'Cache (section 3, three of three): barricade on the Rose Window slide\'s left wall, two crimson pods behind.' },

  // 10 Organ Nave
  organRamp: { branch: 0, s: 2897, u: 7, h: 0, event: 'ramp', note: 'Bass ramp 20 wide x 30 long, rest 2.4 m, peak 4.2 m, right of centre so that it shares no water with the fallen pipe, aimed 4 deg left into the Bell Tower bend. Needs about 200 m of gentle water after it.' },
  monoliths: { branch: 0, s: 2877, s1: 3200, note: 'Live-FFT equalizer monoliths, the nave and on outside the tower to about s 3200.' },
  rampOrgan: { branch: 0, s: 2917.4, u: -17.8, h: 0, event: 'ramp', note: 'Secret H, The Organ Pipes: fallen-pipe ramp, exists only after The Drop (lap 2 and 3).' },
  mouthOrgan: { branch: 0, s: 2950, s1: 3000, side: -1, event: 'fork', note: 'Secret H doorway on the left (east); the route does not exist on lap 1. Ledge from s 2956, u -18, 4 m up.' },
  dropSpeakers: { branch: 0, s: 2960, u: -44, h: 0, note: 'Proposed anchor of the speaker cones and The Drop splash: east (left) side of the nave.' },
  mouthMirror: { branch: 0, s: 2996, s1: 3062, side: 1, event: 'fork', note: 'Secret G, The Mirror World: a tall mirror on the right at the Bell Tower\'s first bend; drive straight into your reflection.' },

  // 11 Bell Tower Helix
  veilTowerA: { branch: 0, s: 3200, u: 0, event: 'curtain', note: 'Stained-glass veil.' },
  cacheTower: { branch: 0, s: 3300, side: 1, event: 'smashable', note: 'Bell Tower cache (section 4): barricade near s 3300.' },
  veilTowerB: { branch: 0, s: 3380, u: 0, event: 'curtain', note: 'Second stained-glass veil.' },
  towerFoot: { branch: 0, s: 3445, u: 0, note: 'Passes 22.6 m under its own entry (stack naveOverTowerFoot).' },

  // 12 Sunken Crypt and Tomb Corridor
  corridorStart: { branch: 0, s: 3639, u: 0, note: 'The 150 m tomb corridor: straight, column slalom, where secrets G and H come back out.' },
  exitOrgan: { branch: 0, s: 3660, s1: 3724, side: -1, event: 'rejoin', note: 'Secret H plunges down a pipe into the corridor.' },
  exitMirror: { branch: 0, s: 3700, s1: 3760, side: 1, event: 'rejoin', note: 'Secret G leaves through a second mirror and merges into the corridor.' },

  // 13 Kaleidoscope Vortex
  tubeEntry: { branch: 0, s: 3789, u: 0, event: 'enclosed', note: 'Tube shell (radius 40, axis +8 m). A pilot who never brakes hits a wall in this R127 hairpin (156 of 216 sweep flights); widen to half width 28 or raise the radius if a playtest says it is rough.' },
  tubeExit: { branch: 0, s: 4188, u: 0, event: 'enclosed', note: 'Out of the tube into the light waterfall.' },

  // 14 Ego-Death Superjump
  lightfall: { branch: 0, s: 4182, s1: 4412, note: 'Light-waterfall ribbons and launch fins: the 12 degree climb from y 15 to the lip, about 230 m of run-up.' },
  lip: { branch: 0, s: 4412, u: 0, h: 0, event: 'ramp', note: 'Ego Lip: stone ramp 40 wide x 32 long x 2.4 m. Do not change: lips of 0.5-1.0 m split the jump into two flight lengths.' },
  crest: { branch: 0, s: 4430, u: 0, note: 'Crest of the superjump, water at y 52. 35 degree fall face follows.' },
  egoThirdEye: { branch: 0, s: 4568, u: 2.5, h: 82, note: 'Secret J, air-only gold core, fitted by the AC-12 sweep (RIDE_EYE in items.ts): 156 m past the lip, 2.5 m right of the centre line, 82 m over the water, in the upper half of the third mandala hoop. A pilot that steers straight collects it on 46 of 48 vaulted flights and on none of the un-vaulted ones.' },
  splashdown: { branch: 0, s: 4600, u: 0, h: 0, note: 'Soft neon splashdown; landing zone 4500-4866. Flights land 157-412 m past the lip (no vault) and up to 485 m (vault).' },
  splashdownSmash: { branch: 0, s: 4700, side: 1, event: 'smashable', note: 'PROPOSED by Part 2: the design lists no event between the fall face (s 4446) and the lap-3 petal ramp (s 74), a gap of 494 m against the 450 m limit (AC-06). One of the three main-line smashables, or any booster start or curtain in s 4490-4866, closes it.' },
} as const satisfies Record<string, RideLandmark>;

export type RideLandmarkName = keyof typeof RIDE_LANDMARKS;

/** A landmark flagged as an AC-06 event, in lap order. */
export interface RidePlannedEvent { readonly name: RideLandmarkName; readonly s: number; readonly kind: RideEventKind }

/** Everything the design plans on the main loop that counts as an event, sorted by s. */
export const RIDE_PLANNED_EVENTS: readonly RidePlannedEvent[] = (Object.keys(RIDE_LANDMARKS) as RideLandmarkName[])
  .flatMap((name): RidePlannedEvent[] => {
    const l: RideLandmark = RIDE_LANDMARKS[name];
    return l.event ? [{ name, s: l.s, kind: l.event }] : [];
  })
  .sort((a, b) => a.s - b.s);
