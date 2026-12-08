/**
 * Shared data types. Every module builds against this file.
 *
 * CONVENTIONS (do not deviate):
 *  - Three.js is always imported from 'three/webgpu' (never 'three').
 *  - World: right-handed, +Y up, metres, seconds, radians. Speeds are m/s internally; knots only for display/catalog.
 *  - Boat local frame: forward (bow) = -Z, starboard (right) = +X, up = +Y.
 *  - Boat orientation Euler order 'YXZ': yaw about +Y (positive turns LEFT), pitch about +X (positive = bow UP),
 *    roll about +Z (positive = starboard side UP; banking into a right-hand turn is NEGATIVE roll).
 *  - Track lateral coordinate u: positive = to the RIGHT of the direction of travel.
 *  - The player is always boat id 0.
 */
import type * as THREE from 'three/webgpu';
import type { LandingZone, TripSpec } from './trip';

/** Trip-course (Synesthesia Rapids) layout data. Defined once, in core/trip. */
export type { LandingZone, PortalDef, TripSpec, ZoneDef } from './trip';

export const KT = 0.514444; // metres per second in one knot
export const FIXED_DT = 1 / 120;
export const MAX_FRAME_TIME = 0.08;
export const GRAVITY = 9.81;
export const MAX_FUEL = 12;
export const MAX_BOATS = 12;

export type TrackId = 'solaris' | 'ironvale' | 'frostmaw' | 'kowloon' | 'caldera' | 'synesthesia';
/** Courses with a layout and scenery. TrackCatalogEntry.playable says which of them the menus offer. */
export type PlayableTrackId = 'solaris' | 'ironvale' | 'frostmaw' | 'kowloon' | 'caldera' | 'synesthesia';
export type BoatId =
  | 'valkyrie' | 'ironclad' | 'sunrunner' | 'barracuda' | 'trident'
  | 'corsair' | 'spectre' | 'kraken' | 'phantom' | 'manta';
export type BoatClass = 'novice' | 'pro' | 'expert';
export type GameMode = 'arcade' | 'slalom' | 'gauntlet' | 'championship';
/** A single event; 'championship' is a series of these. */
export type EventMode = Exclude<GameMode, 'championship'>;
/** 'extreme' is the HIGH QUALITY switch position and 'high' is HIGH PERFORMANCE (see core/quality). */
export type QualityPreset = 'extreme' | 'ultra' | 'high' | 'medium' | 'low';
export type Medal = 'gold' | 'silver' | 'bronze';

// ───────────────────────────── Input ─────────────────────────────

export interface BoatInput {
  throttle: number; // 0..1, already response-curved
  brake: number; // 0..1
  steer: number; // -1 left .. +1 right, curved and smoothed
  pitch: number; // -1 bow down .. +1 bow up (airborne trim)
  boost: boolean; // held
  jump: boolean; // held (Surge Vault)
  reset: boolean; // true while a reset request is pending; Simulation consumes it
}

export function createBoatInput(): BoatInput {
  return { throttle: 0, brake: 0, steer: 0, pitch: 0, boost: false, jump: false, reset: false };
}

// ───────────────────────────── Boats ─────────────────────────────

export type HullKind =
  | 'deepV' | 'cutter' | 'sportV' | 'canard' | 'tunnelCat'
  | 'jetCutter' | 'outrigger' | 'cyberCat' | 'hydrofoil';

export interface Livery {
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  glow: string;
  metalness: number;
  roughness: number;
  flake: number; // 0..1 metallic flake strength
  iridescence: number; // 0..1
}

export interface BoatSpec {
  id: BoatId;
  roster: number; // 1..10
  name: string;
  cls: BoatClass;
  hull: HullKind;
  baseKt: number;
  overdriveKt: number;
  accel: number; // 0..10
  handling: number; // 0..10
  armor: number; // 0..10
  boostEff: number; // 0..10
  length: number; // m
  beam: number; // m
  mass: number; // kg
  raceNumber: string;
  liveries: readonly [Livery, Livery, Livery];
  morph: string; // description of the Overdrive transformation
  blurb: string;
  waveDamping: number; // 0..1 fraction of chop disturbance removed
  landingToleranceDeg: number; // clean-skim window
  maxBankDeg: number;
  unlockable: boolean;
}

// ───────────────────────────── Track ─────────────────────────────

export type WallKind = 'hard' | 'soft' | 'open';

export interface SplinePoint {
  x: number;
  y: number; // base water elevation
  z: number;
  w: number; // channel HALF width, m
  bank?: number; // degrees; positive raises the right-hand side
  waves?: number; // swell multiplier (0 = glassy, 1 = track nominal, up to ~1.7)
  slope?: number; // 0..1 whitewater chute override; otherwise derived from gradient
  flow?: number; // current along the tangent, m/s
  depth?: number; // seabed depth below surface, m
  wall?: WallKind; // 'hard' cliff/concrete, 'soft' buoy line, 'open' sea
}

/**
 * A one-sided doorway: a window in the HARD or SOFT wall of the parent branch (`secret.parent`, the main loop when
 * absent) that lets a hull out of the channel, on `side` only, into the footprint of the branch that carries the
 * doorway (its half width + 2 m). Everywhere else the wall stays solid, and so does the opposite wall. An `open` wall
 * needs no doorway. `s0`..`s1` is the range of the PARENT branch's own distance `s` (the main-loop `s` for the main).
 * Written once, by the engine core (TrackSpline.doorwayOpen). Only the human's boat gets the hole: a rival (AI) hull
 * meets an ordinary wall, unless the route's secret says `ai: 'hunter'` (built, off). Nor does a route that a
 * catastrophe has still to open let anyone out.
 */
export interface DoorwayDef { s0: number; s1: number; side: -1 | 1 }

/** A hidden route. Its presence on a BranchDef is what makes the engine treat that branch as a secret. */
export interface SecretDef {
  id: string; name: string; petal: number; // stable id for saves; petal 0..9
  ai?: 'never' | 'hunter'; // default 'never'
  parent?: number; // branch index of the parent for a route off a route (default: the main loop, 0)
  feederRamps?: number[]; // indices into layout.ramps the AI must not plan on
  feederNeedsVault?: boolean; // only a Surge Vault off a feeder reaches the route (physics/FlightGuide.ts)
  swellOptOut?: boolean; // default true for secrets: the route does not flatten the beat swell on the main loop
  /**
   * A jump mouth: a hull in flight from the parent comes onto this route from above only. It is not taken while it is
   * under, or barely over, the floor and climbing faster than the floor does, and it is taken before anything else when it
   * is coming down onto it (tracks/TrackSpline.jumpCatch). Without this a ledge a few metres past its feeder ramp catches
   * the hull from underneath and the jump is over as it begins. A hull on the water, or already on the route, is unaffected.
   */
  catchFromAbove?: boolean;
}

export interface BranchDef {
  name: string;
  kind: 'main' | 'alt' | 'shortcut';
  points: SplinePoint[];
  closed: boolean; // true only for the main loop (branch 0)
  entryS?: number; // override: main-spline distance where this branch leaves the main line
  exitS?: number; // override: main-spline distance where it rejoins
  requiresBoost?: boolean;
  risk: number; // 0..1, used by AI
  targetSpeedKt: number; // suggested AI speed
  catastrophe?: string; // the route opens only once this catastrophe has landed; until then physics and AI ignore it
  /** Present on a hidden route (off the minimap until found, never taken by the AI). */
  secret?: SecretDef;
  /** The one-sided window in the parent's wall through which this route is entered. */
  doorway?: DoorwayDef;
  /**
   * The terrain style leaves some of this branch's rows out beside a bespoke structure (`TerrainStyle.omitRow`): the drawn
   * terrain also gets a station where the omission ends. Without it the generic floor and walls start only at the next
   * regular station, which can leave several metres of nothing under the water (the Frostmaw vault ledge).
   */
  sealOmitted?: boolean;
}

/** Which branch an entity is on and how far along it. Mutated by TrackSpline.project. */
export interface TrackCursor {
  branch: number; // -1 = unknown, search everything
  s: number;
  mainS: number;
}

export function createTrackCursor(): TrackCursor {
  return { branch: -1, s: 0, mainS: 0 };
}

export interface TrackSample {
  branch: number;
  s: number; // distance along this branch
  mainS: number; // equivalent distance along the main loop (race progress, minimap)
  u: number; // lateral offset, + right
  y: number; // base water elevation at (s,u), banking included
  cx: number; cy: number; cz: number; // centreline point
  tx: number; ty: number; tz: number; // unit tangent (direction of travel)
  rx: number; rz: number; // unit horizontal right vector
  halfWidth: number;
  bankTan: number; // tan(bank): rise per metre toward +u
  waves: number;
  slope: number;
  flowX: number;
  flowZ: number;
  depth: number;
  wall: WallKind;
}

export function createTrackSample(): TrackSample {
  return {
    branch: 0, s: 0, mainS: 0, u: 0, y: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 0, tz: -1, rx: 1, rz: 0,
    halfWidth: 30, bankTan: 0, waves: 1, slope: 0, flowX: 0, flowZ: 0, depth: 10, wall: 'open',
  };
}

/** Placement relative to a branch. h = height above the local base water level. */
export interface TrackPos {
  branch: number;
  s: number;
  u: number;
  h?: number;
}

export type PickupKind = 'blue' | 'crimson' | 'gold';
export interface PickupDef extends TrackPos { kind: PickupKind }
export interface RampDef extends TrackPos {
  width: number;
  length: number;
  height: number;
  kind: 'wood' | 'reef' | 'barge' | 'stone' | 'railcar' | 'baffle';
  yawDeg?: number; // rotation relative to the track tangent, + toward the right
  /** Ramp exists only once this catastrophe id has impacted. */
  catastrophe?: string;
  /**
   * Bass ramp: the deck climbs from `rest` (m) to `height` in steps on the beat, a pure function of sim time
   * (core/beatClock.beatRampHeight). `height` stays the peak. Never mutate the def: the live value is RampPose.height.
   */
  beat?: { rest: number; offsetBeats: number };
  /**
   * The arcade surface hug is off for a hull climbing this deck, until its next landing, so a hop is not pulled back down
   * onto the water as it leaves the lip. A 'planar' course (TrackLayout.rampLaunch) does this on every ramp; this
   * switches it on for single ramps of a course that keeps the legacy launch.
   */
  hugOff?: boolean;
  /**
   * Ceiling on the upward speed (m/s) of a flight off this deck, from the deck until the landing, Overdrive and the big
   * air included. For a deck steep enough to throw the fastest hulls out of the headroom the course has there; ordinary
   * racing speeds stay under it. Upward speed a hull already has is not taken away, and a vault ends the ceiling.
   */
  launchMaxVy?: number;
  /**
   * Set by `fitRampsToGrade` (tracks/ramps.ts) on the courses whose ramps follow the track's own slope: the foot of the
   * wedge sits `footDy` m above the water at the ramp's centre (the water at the foot), and `grade` m of `height` is the
   * rise of the track itself between the foot and the lip, so the lip stands `height - grade` above the water at the lip.
   * Both are undefined on a ramp that was authored flat (Solaris Cove, Ironvale Spillway, the test track).
   */
  footDy?: number;
  grade?: number;
  /**
   * Rivals take this ramp although their quick flight estimate (ai/Racer.assessRamps) says the flight would leave the channel.
   * The estimate is a straight line along the deck's axis; set this only where AI races measured that rivals land the ramp and
   * that bending their line round it costs them more than it saves.
   */
  aiTakes?: boolean;
}
/** Solid vertical cylinder. */
export interface ObstacleDef extends TrackPos {
  radius: number;
  height: number;
  kind: 'column' | 'pylon' | 'rock' | 'baffle' | 'barge' | 'wreck' | 'pier' | 'crane';
  catastrophe?: string;
}
/** Breakable box. Passing through in Overdrive shatters it cleanly; otherwise it costs speed. */
export interface DestructibleDef extends TrackPos {
  width: number;
  height: number;
  depth: number;
  kind: 'scaffold' | 'pier' | 'barricade' | 'raft' | 'masonry';
}
export interface RingDef extends TrackPos { h: number; radius: number }
export interface HazardDef extends TrackPos {
  kind: 'mine' | 'drum' | 'debris';
  /** Present in every mode (e.g. fuel drums in the Ironvale rapids). Otherwise Hazard Gauntlet only. */
  always?: boolean;
}
export interface CheckpointDef { s: number; bonus: number; name: string }
/** Region on a branch that pushes boats along (aqueduct jets, vortex lift, penstock). */
export interface BoosterDef {
  branch: number;
  s0: number;
  s1: number;
  accel: number; // m/s^2
  maxKt: number;
  kind: 'jet' | 'vortex' | 'penstock';
}
/** Timed gate that blocks a shortcut mouth while closed. */
export interface GateDef extends TrackPos {
  id: string;
  width: number;
  height: number;
  period: number; // s
  openFraction: number; // 0..1 of the period during which it is passable
  /**
   * Lock the cycle to the song: the gate opens when the song beat (core/beatClock.songBeatAt) passes `phaseBeats`
   * (modulo the period expressed in beats) and stays open for `openFraction` of the period. Absent: the phase is
   * derived from the gate's list index, as on every older course.
   */
  phaseBeats?: number;
  /** Art only (never read by the simulation). Absent: `floodgate`. */
  style?: 'floodgate' | 'iris' | 'jaws';
}
/** Waterfall curtain the boat can pass through (lens drench + reveal). */
export interface CurtainDef extends TrackPos {
  width: number;
  height: number;
  /** Art only. Absent: the course's theme default. */
  style?: 'jaws' | 'waterfall' | 'veil' | 'mirror';
}
export interface TunnelDef {
  branch: number;
  s0: number;
  s1: number;
  height: number;
  kind: 'intake' | 'cave' | 'penstock' | 'vortex';
}

export interface WaveEventSpec {
  shape: 'ring' | 'bore';
  x: number;
  z: number;
  baseY: number; // only affects water within +-12 m of this elevation
  dirX: number; // bore travel direction (unit); ignored for rings
  dirZ: number;
  speed: number; // m/s
  amplitude: number; // m
  width: number; // gaussian crest half width, m
  halfSpan: number; // bore: half length of the front; ring: max radius
  duration: number; // s
  delay: number; // s after the triggering moment
}

export interface CatastropheDef {
  id: string;
  name: string;
  kind: 'barge' | 'bridge' | 'drop'; // 'drop': the impact waits for the next bar line (beatClock.nextBarTime)
  triggerLap: number; // arms when the race leader is on this lap...
  triggerS: number; // ...and passes this main-spline distance
  impactDelay: number; // s from trigger to splashdown
  x: number; y: number; z: number; // splashdown point
  dirX: number; dirZ: number;
  waves: WaveEventSpec[];
}

export interface WaveSetSpec {
  windDirDeg: number; // direction the waves travel, degrees about +Y, 0 = toward -Z
  windSpeed: number; // m/s
  swellAmp: number; // m
  chopAmp: number; // m
  choppiness: number; // lambda
  seed: number;
  /** Small kick-drum swell that travels along the main line, driven by sim time only (core/beatClock.beatSwell). */
  beatSwell?: {
    gain: number;
    wavelength: number;
    /**
     * Main-line distances (m) held calm exactly like a junction: no swell within 80 m, full strength again by 150 m. The
     * ride lists the three places that keep its superjump honest. Absent: none. Read where the swell's joints are
     * made (water/AnalyticalWaves.swellJoints).
     */
    calmAt?: readonly number[];
  };
}

export interface TrackLayout {
  id: PlayableTrackId;
  laps: number;
  branches: BranchDef[]; // [0] is the closed main loop; the start line is at mainS = 0
  startS: number; // main-spline distance of the front grid row (usually a little after 0)
  initialCountdown: number; // arcade checkpoint clock at GO, s
  checkpoints: CheckpointDef[];
  pickups: PickupDef[];
  ramps: RampDef[];
  obstacles: ObstacleDef[];
  destructibles: DestructibleDef[];
  rings: RingDef[]; // 28..36, listed in course order
  hazards: HazardDef[];
  boosters: BoosterDef[];
  gates: GateDef[];
  curtains: CurtainDef[];
  tunnels: TunnelDef[];
  catastrophes: CatastropheDef[];
  par: { race: number; slalom: [number, number, number]; gauntlet: [number, number, number] }; // s; [gold, silver, bronze]
  /** Present only on the music-reactive course. Zones, mirror portals and MPH speed units. */
  trip?: TripSpec;
  /** Soft-landing stretches with their own clean-skim limits. */
  landingZones?: LandingZone[];
  /**
   * How ramps launch a hull on this course. Absent or 'legacy': the v0.2.0 rule (launch ceiling, the player's big air,
   * the surface hug still pulling a ramp hop back down). 'planar': the deck is one continuous plane that runs on, below
   * the water, behind the foot so that no wave phase puts a step in front of the hull, no ceiling, and no hug during a
   * ramp flight: the speed and slope alone decide the launch, for the player and for rivals alike. On such a course a
   * neutral stick in the air also follows a steep fall no further down than AIR_PLANAR_FOLLOW_MIN. A ramp flight whose
   * path would meet a wall or a standing obstacle is turned away from it (physics/FlightGuide.ts). Frostmaw, Kowloon
   * and Caldera set it; Solaris, Ironvale, Synesthesia and the test track keep 'legacy'.
   */
  rampLaunch?: 'legacy' | 'planar';
  /**
   * Version of this course's geometry, for the record key (`<track>@<n>:<mode>`). Absent: the key stays
   * `<track>:<mode>`, so older courses keep their saved records.
   */
  recordVersion?: number;
  /** How many hidden finds the course has (the petals on its counter): its hidden routes plus `airSecret`. Absent: none. */
  secretCount?: number;
  /**
   * A find that is not a route: a pickup that counts as a discovery (the air-only gold core above the superjump arc).
   * `id` is the stable id the save keeps, `petal` 0..9 lights the counter, `pickup` is the index into `pickups` of the
   * gold core. Absent: every find of the course is a hidden route.
   */
  airSecret?: { id: string; name: string; petal: number; pickup: number };
}

export interface WaterOptics {
  extinction: [number, number, number]; // Beer-Lambert K_t per metre
  inscatter: [number, number, number];
  sssColor: string;
  sssIntensity: number;
  shallowColor: string;
  deepColor: string;
  foamColor: string;
  /** Opt-in: multiplier on how much of the water the foam covers (default 1). */
  foamAmount?: number;
  /** Opt-in: how bright the lit foam is (default 1.9 under a storm, else 1). */
  foamBrightness?: number;
  /** Opt-in 0..1 (default 0): foam drawn out into streaks along the current instead of lying in round patches. */
  foamStreaks?: number;
  causticStrength: number;
  causticDepth: number; // m
  /**
   * Opt-in: where a banked channel's low edge dips under sea level, the horizon sheet is taken down under it too. Without
   * this the sheet stays at sea level and covers the low side of the corner (route edge, buoys and a boat driving there).
   */
  sinkBankedSea?: boolean;
  /** 0..1: breaks the surf where the water meets rock and shallows into drifting patches with gaps. Absent or 0: the plain surf. */
  shorePatchiness?: number;
  /** The white water of a plunge pool boils on a plain drift, where the flow-mapped foam would stretch into bars across the channel. */
  boilingPools?: boolean;
  /**
   * The horizon sheet goes down with the low side of a banked bend. At the centre line's height it showed above that side,
   * on a channel at or under sea level, as a thin pale shelf along the wall.
   */
  sheetFollowsBank?: boolean;
  /**
   * 0..1: a broad cascade falls as separate tongues of heaped white water with ribs of clear green water between them,
   * instead of one even sheet of fine streaks (which from a low side angle averages to a pale wall). Absent or 0: the plain fall.
   */
  fallTongues?: number;
}

export interface EnvironmentSpec {
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunColor: string;
  sunIntensity: number;
  sky: { turbidity: number; rayleigh: number; mieCoefficient: number; mieDirectionalG: number };
  storm: boolean;
  skyTint: string; // storm cloud / ambient sky colour
  ambientColor: string;
  ambientIntensity: number;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  fogHeightDensity: number;
  exposure: number;
  bloom: { threshold: number; strength: number; radius: number };
  grade: { saturation: number; contrast: number; tint: string };
  rain: number; // 0..1
  lightning: boolean;
  /** Flash-safe discharges (src/core/flashSafety.ts): one or two strokes at least FLASH_MIN_ONSET_SPACING_S apart, soft attack. */
  lightningSafe?: boolean;
  /** Scales how bright a discharge flashes (default 1), for a course whose spray and walls a full stroke turns white. */
  lightningGain?: number;
  /**
   * The colours the water's spray and wake particles are lit with, where the course's own sun and ambient would stain white
   * water (a deep orange sun over a red-lit volcano turns spray to mud). Absent: the sun and ambient colours.
   */
  particleLight?: { sun: string; ambient: string };
  /**
   * How thick the airborne water of boats and splashes is drawn, as factors on the opacity and the size of the spray and mist
   * sprites (foam lying on the water is untouched): for a course whose dark sky makes white water blot out the way ahead.
   * Absent: 1 and 1. The optional parts keep it off the lens and out of the way ahead:
   *   nearM     metres from the lens within which airborne water fades out (absent: only each kind's own lens fade)
   *   cap       the widest a spray sprite may be drawn, as a share of its distance from the lens (absent: 0.13)
   *   stretch   the longest its motion stretch may be, as a share of its distance (absent: 0.075)
   *   corridor  0..1, how far airborne water over the middle of the screen is thinned ahead of a chasing camera (absent: 0)
   */
  sprayVeil?: { opacity: number; size: number; nearM?: number; cap?: number; stretch?: number; corridor?: number };
  godRays: number; // 0..1
  /** Replaces the sunny / storm dome with the nebula sky. */
  skyStyle?: 'nebula';
  /**
   * Opt-in, for a dark course whose route a pack's water would hide (all default to the shipped spray): `cover` scales how much
   * of what is behind it the spray and the hanging mist cover, `light` the sun and sky light they receive, and `clearing` is
   * the share of the spray removed over the course ahead of the boat in the chase view (shipped 0.62).
   */
  spray?: { cover?: number; light?: number; clearing?: number };
}

export interface MistVolume {
  x: number; y: number; z: number;
  radius: number;
  height: number;
  density: number; // 0..1
}

// ───────────────────────────── Water sampling ─────────────────────────────

export interface WaterSample {
  height: number; // world Y of the surface
  nx: number; ny: number; nz: number;
  flowX: number;
  flowZ: number;
  slope: number;
  wake: number; // contribution of rival wakes to height, m
}

export function createWaterSample(): WaterSample {
  return { height: 0, nx: 0, ny: 1, nz: 0, flowX: 0, flowZ: 0, slope: 0, wake: 0 };
}

export interface WaterSampler {
  /** cursor disambiguates stacked channels; it is NOT mutated. ignoreBoat skips that boat's own wake. */
  sample(
    x: number, y: number, z: number, t: number,
    cursor: TrackCursor | null, out: WaterSample, ignoreBoat?: number,
  ): WaterSample;
}

// ───────────────────────────── Boat simulation state ─────────────────────────────

export interface BoatState {
  readonly id: number;
  readonly spec: BoatSpec;
  liveryIndex: number;
  pilot: string;
  isPlayer: boolean;
  /**
   * An AI flies this boat although it is the player's slot (the title-screen backdrop, the test rigs): hidden routes
   * treat it as a rival, so it gets no doorway and its cursor never moves onto a secret. Absent or false: the
   * boat is whatever isPlayer says.
   */
  aiDriven?: boolean;

  position: THREE.Vector3; // hull reference point at the design waterline, amidships
  quaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3; // world rad/s
  prevPosition: THREE.Vector3;
  prevQuaternion: THREE.Quaternion;

  yaw: number;
  pitch: number;
  roll: number;
  speed: number; // horizontal m/s
  forwardSpeed: number; // m/s along the bow
  steer: number; // applied, -1..1
  throttle: number; // applied, 0..1

  airborne: boolean;
  airTime: number; // s in the current flight (0 when wet)
  immersion: number; // 0..1 fraction of hull probes submerged

  fuel: number; // 0..MAX_FUEL seconds
  overdrive: boolean;
  hyperSurge: number; // s of free surge remaining (gold core)
  morph: number; // 0 stowed .. 1 deployed (spring may overshoot to ~1.12)
  morphVelocity: number;
  aegis: boolean;
  overspeed: boolean;
  accelKick: number; // s remaining of the +12% overflow kick

  rpm: number; // engine rpm, ~900..9500
  wetness: number; // 0..1 spray on the hull
  slamEnergy: number; // 0..1, most recent slam, decays
  slipstream: number; // 0..1
  chainWindow: number; // s remaining of the chain-vault window
  vaultCharge: number; // s the jump input has been held in the current vault
  tumble: number; // s remaining of an explosion tumble
  wallContact: number; // s remaining of recent wall scrape
  rubberBandKt: number; // AI only: signed top-speed offset set by RubberBandDirector
  stabilityAssist: number; // 0..1 extra self-righting for distant AI

  cursor: TrackCursor;
  sample: TrackSample; // refreshed every physics tick
  frozen: boolean; // held on the grid: floats and idles but does not drive forward
  finished: boolean;
}

// ───────────────────────────── Race ─────────────────────────────

export type RacePhase = 'grid' | 'countdown' | 'racing' | 'finished' | 'failed';
export type StartRating = 'none' | 'good' | 'super';

export interface RaceConfig {
  trackId: PlayableTrackId;
  mode: EventMode;
  playerBoat: BoatId;
  playerLivery: number;
  goldLivery: boolean;
  laps: number;
  checkpointTimer: boolean;
  opponents: number; // 0..11; forced to 0 for slalom and gauntlet
  attract: boolean; // player boat is AI driven (title screen backdrop)
  seed: number;
}

export interface RacerProgress {
  boat: number;
  lap: number; // 1-based
  distance: number; // metres of race progress since the start line (monotone in normal driving)
  lapTime: number;
  lapTimes: number[];
  bestLap: number; // 0 = none yet
  totalTime: number;
  position: number; // 1-based
  finished: boolean;
  finishTime: number;
  nextCheckpoint: number;
}

export interface StandingRow {
  boat: number;
  pilot: string;
  boatName: string;
  position: number;
  totalTime: number; // 0 = did not finish (gap is estimated)
  gap: number; // s behind the winner
  bestLap: number;
  color: string;
  isPlayer: boolean;
}

export interface RaceResults {
  config: RaceConfig;
  failed: boolean; // checkpoint clock expired
  position: number;
  totalTime: number; // includes penalties
  bestLap: number;
  medal: Medal | null;
  standings: StandingRow[];
  penaltyTime: number;
  ringsPassed: number;
  ringsTotal: number;
  photoFinish: boolean;
}

export interface ChampionshipView {
  title: string;
  round: number; // 1-based index of the round just finished or about to start
  rounds: number;
  table: { pilot: string; points: number; isPlayer: boolean }[];
  complete: boolean;
  playerWon: boolean;
  unlockedPhantom: boolean;
}

export interface HudRival {
  x: number; z: number; color: string; position: number; active: boolean;
  human?: boolean; // multiplayer: another player's boat
}

export interface HudModel {
  mode: EventMode;
  phase: RacePhase;
  position: number;
  racerCount: number;
  lap: number;
  lapCount: number;
  lapTime: number;
  totalTime: number;
  bestLap: number;
  checkpointTime: number; // < 0 when the clock is disabled
  speedKt: number;
  baseKt: number;
  overdriveKt: number;
  overspeed: boolean;
  fuel: number;
  overdrive: boolean;
  hyperSurge: number;
  rpm01: number;
  airborne: boolean;
  airTime: number;
  slipstream: number;
  countdown: number; // 3,2,1, 0 = GO; -1 = not counting
  countdownT: number; // 0..1 through the current beat
  startExpect: 'brake' | 'throttle' | 'none'; // what the rhythm gauge asks for now
  startRating: StartRating;
  ringsPassed: number;
  ringsTotal: number;
  ringCombo: number;
  penaltyTime: number;
  parGold: number;
  parSilver: number;
  parBronze: number;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  mainS: number;
  rivals: HudRival[]; // preallocated, MAX_BOATS - 1 entries
  // For the minimap: hazard i of the layout is used up while simTime < hazardReadyAt[i]. A drum that comes back sends
  // no event. The array is the sim's own (WorldState), not a copy; null until a race supplies it.
  simTime: number; // s
  hazardReadyAt: Float64Array | null;
}

// ───────────────────────────── Audio ─────────────────────────────

export type AnnouncerCue =
  | 'stormwake' | 'chooseCraft' | 'outOfMind' | 'three' | 'two' | 'one' | 'go' | 'superStart'
  | 'overdrive' | 'checkpoint' | 'megaAir' | 'secretShortcut' | 'aegisSmash' | 'finalLap'
  | 'firstPlace' | 'photoFinish' | 'newRecord' | 'raceOver';

export type MusicState = 'off' | 'title' | 'race' | 'intense' | 'final' | 'results';
export type UISound = 'move' | 'select' | 'back' | 'lock' | 'tick';

export interface AudioMix {
  master: number;
  sfx: number;
  engine: number;
  music: number;
  announcer: number;
}

export interface AudioVoiceFrame {
  active: boolean;
  id: number;
  cls: BoatClass;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rpm: number;
  throttle: number;
  overdrive: boolean;
  airborne: boolean;
}

export interface AudioFrame {
  listener: {
    x: number; y: number; z: number;
    fx: number; fy: number; fz: number;
    ux: number; uy: number; uz: number;
    vx: number; vy: number; vz: number;
  };
  player: (AudioVoiceFrame & { speed01: number; steer: number; immersion: number; fuel: number }) | null;
  rivals: AudioVoiceFrame[]; // preallocated; the audio system picks the nearest 6 active
  inTunnel: number; // 0..1
  rain: number; // 0..1
  waterfall: number; // 0..1 proximity
}

// ───────────────────────────── UI / camera ─────────────────────────────

export type UINav =
  | 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back' | 'start' | 'tabLeft' | 'tabRight' | 'morph';

export interface FrameActions {
  cameraToggle: boolean;
  pause: boolean;
  lookBack: boolean; // held
  anyPressed: boolean;
  nav: UINav[]; // edges this frame
}

export interface PhotoParams {
  fov: number;
  roll: number;
  depthOfField: boolean;
  focusDistance: number;
  aperture: number; // 0..1
  exposure: number; // multiplier
}

export interface RenderStats {
  fps: number;
  frameMs: number;
  cpuSimMs: number;
  drawCalls: number;
  triangles: number;
  backend: 'webgpu' | 'webgl2';
}
