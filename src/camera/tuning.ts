/**
 * Every tweakable number of the camera rig in one place (spec sections 8.1 / 8.2).
 * Angles are stored in degrees here (suffix Deg) and converted where used.
 */
import { saturate } from '../core/math';

export interface ChaseModeTuning {
  name: string;
  /** Metres aft of the stern. */
  aft: number;
  /** Metres above the stern. */
  height: number;
  /**
   * Extra metres aft at base-max speed. Default 0: the arms are exactly 8.2 / 2.9 and 6.0 / 2.1 at every
   * speed (spec 8.1); the sense of speed comes from FOV, shake and effects. Kept as a knob.
   */
  stretch: number;
  /** Look-at point distance ahead of the boat origin at idle / at base-max speed. */
  lookAhead0: number;
  lookAhead1: number;
  /** Height of the look-at point above the boat origin. */
  lookHeight: number;
  /** Fraction of the boat's pitch / roll that rotates the camera arm (waves must not whip the view). */
  pitchGain: number;
  rollGain: number;
  /**
   * Multiplier on the +2.8 m jump / chute pull-back. The spec states +2.8 m for the chase camera; the close
   * camera keeps its own, smaller value (0.7 -> +1.96 m) so it stays "lower, tighter".
   */
  pullBackScale: number;
  /** Multiplier on trauma shake. */
  shakeGain: number;
}

export const CAMERA = {
  /** Spec 8.1: critically damped spring arm, stiffness 18, damping 7.6 (zeta ~0.9). */
  spring: { stiffness: 18, damping: 7.6 },

  modes: [
    { name: 'Dynamic Arcade Chase', aft: 8.2, height: 2.9, stretch: 0, lookAhead0: 12, lookAhead1: 30, lookHeight: 1.0,
      pitchGain: 0.3, rollGain: 0.2, pullBackScale: 1, shakeGain: 1 },
    { name: 'Close Action Chase', aft: 6.0, height: 2.1, stretch: 0, lookAhead0: 10, lookAhead1: 24, lookHeight: 0.9,
      pitchGain: 0.35, rollGain: 0.25, pullBackScale: 0.7, shakeGain: 1.15 },
  ] as readonly ChaseModeTuning[],

  bow: {
    /** Metres above the boat origin: 0.9 m above the foredeck, deck assumed ~0.3 m above the design waterline. */
    height: 0.9 + 0.3,
    /** Forward position as a fraction of half the hull length (1 = bow tip; just ahead of the canopy). */
    zFraction: 0.8,
    /** "Follow the full interpolated boat pitch/roll with gain ~1.2". */
    pitchGain: 1.2,
    rollGain: 1.2,
    /** Constant pitch trim (degrees) so a planing bow-up hull does not stare at the sky. */
    pitchBiasDeg: -3,
    /** Share of the jump / chute pitch-down applied (no pull-back, the mount is rigid). */
    framingPitchScale: 0.5,
    shakeGain: 1.3,
  },

  /** 1 = chase arms are measured from the stern (spec 8.1: "8.2 m aft ... of the stern"); 0 = from the boat origin. */
  armFromStern: 1,

  /** Heave rejection: fraction of the boat's vertical motion replaced by the spring-filtered height. */
  heaveReject: 0.65,
  /** Share of the track's own climb / descent rate that the heave filter tracks without lag (ramps, chutes). */
  slopeFeed: 0.7,
  /** Camera arm yaw follows the boat heading rigidly up to this rate (rad/s); only tumbles exceed it. */
  maxYawRate: 3.4,
  /** Share of boat roll added to the camera banking (total still limited to carve.bankDeg). */
  rollFollow: 0.1,

  carve: {
    lateral: 1.4, // m, camera swings outward
    bankDeg: 6, // camera roll into the turn
    steerWeight: 0.55,
    yawWeight: 0.45,
    yawRateRef: 0.9, // rad/s counting as a full carve
    speedLo: 0.3, // speed01 where the swing starts
    speedHi: 0.8, // speed01 where it is full
  },

  framing: {
    airStart: 0.4, // s: framing starts once airtime exceeds this
    airFull: 0.5, // s: ... and is at full strength here (the spring below then closes the gap in ~0.3 s)
    omega: 10, // rad/s, critically damped spring of pull-back / pitch-down / framing weight
    pullBack: 2.8, // m
    pitchMinDeg: 8,
    pitchMaxDeg: 14,
  },

  /**
   * FOV is a function of SPEED, not of the Overdrive flag: 66 idle -> 76 at spec.baseKt -> 89 at
   * spec.overdriveKt (and beyond). Overdrive at low speed therefore does not widen the view by itself;
   * the ignition punch (elastic +6.5 deg, ~160 ms) carries the "Overdrive" feel at any speed.
   */
  fov: {
    idle: 66,
    base: 76,
    overdrive: 89,
    min: 30,
    max: 120,
    followOmega: 5.5, // rad/s, critically damped follow of the speed target
    punchDeg: 6.5, // peak overshoot of the Overdrive snap-punch
    punchOmega: 22, // rad/s: first zero crossing at ~160 ms, settled in ~0.5 s
    punchZeta: 0.45,
    punchCooldown: 0.25, // s: further Overdrive ignitions inside this window do not punch again (no stacking)
    lookBackReleaseRate: 8, // 1/s: FOV eases from the fixed look-back FOV back to the speed FOV on release
    apply: 0.01, // degrees: minimum change before camera.fov / projection are rewritten
    lookBack: 72,
    orbit: 50,
  },

  lookBack: {
    height: 2.3, // m above the origin
    aftOfStern: 1.8, // m behind the stern
    lookAft: 40, // m behind the stern the camera looks at
    lookHeight: 1.0,
    pitchGain: 0.2,
    rollGain: 0.2,
  },

  /** Never below water, never through hard channel walls, never inside the boat. */
  clearance: {
    water: 0.45,
    wallMargin: 1.2,
    wallBlendMs: 80,
    minBoatDist: 1.5,
    /** Smallest fraction of the boat->camera segment kept when pulling in from a wall. */
    minSegment: 0.35,
    /** Walls are ignored while the boat is further than this outside the channel edge. */
    wallBoatSlack: 2,
    /** Largest sideways slide applied to the camera by the wall clamp. */
    maxWallShift: 15,
    liftAttackRate: 20, // 1/s
    liftReleaseRate: 3, // 1/s
  },

  /**
   * Clearance from the other boats (the music-reactive course only: the rig is given their hulls by the App, and nowhere
   * else). The lens keeps this far from every rival's surface, so that a rival overtaking THROUGH the chase camera never
   * puts a wing under the lens (see camera/rivalHulls). It moves the lens, never the boat: nothing pops in or out.
   */
  rivals: {
    /** Least distance from the lens to a rival's surface, m: over the near plane's corner reach (0.6 m) with room to spare. */
    margin: 1.0,
    /** Hulls whose origin is further than this from the lens are not measured, m. */
    reach: 14,
    /** The lens steps out at this rate and comes back at the slower one, 1/s. */
    attackRate: 36,
    releaseRate: 7,
  },

  /** PERFECT SUPER START (spec 2.2): the camera is thrown back and snaps in again, with an FOV punch and blur. */
  superStart: {
    aftImpulse: 22, // m/s into the arm spring: about 2 m of pull-back, back within about half a second
    trauma: 0.22,
    blurS: 0.6, // s: launchBlur falls from 1 to 0 over this
  },

  /** Results podium (spec 10.2): a short, raised orbit round the winner, whatever the chase camera was doing. */
  podium: {
    distance: 13.5, // m
    pitchDeg: 15,
    lookHeight: 1.0, // m above the winner's origin
    yawFromHeadingDeg: 140, // starts off the front quarter, with the wake behind the boat
    /** Where a wall pulls the camera in closer than this (m, in 3D), it rises instead, up to maxRise. */
    minDistance: 7.5,
    maxRise: 6.5, // m above the winner, low enough for the tunnels and arches
    pullSpeed: 12, // m/s: the fastest the walls may move the camera off its orbit (the orbit itself runs at about 3)
  },

  /**
   * Extra water clearance of the music-reactive course. It applies only where the water sampler has a beat swell
   * (WaterField.beatSwellField), which no other course has.
   *
   * Why it exists: on that course the hull is carried up to 2.7 m under the surface for a moment (the Ascension climb,
   * the foot of The Fall, the Lotus Slipstream), and its water is close to opaque. A camera that follows the hull down
   * ends up half a metre over the water, or under the main channel's sheet when the boat is on the side route below.
   */
  beatCourse: {
    /** The camera's least height over every water sheet at its own position, m (applied at once). */
    hardAbove: 0.9,
    /** The height it settles to over that water, m. */
    above: 1.6,
    /**
     * While the hull is under the surface, the camera also stays this far above the SURFACE at the boat, m: in full
     * once the surface is underFull over the hull's origin, not at all up to underFrom (an ordinary ride).
     */
    aboveBoatWater: 2.5,
    underFrom: 0.2,
    underFull: 1.1,
    /** Height of the point on the boat the camera must see: over its origin, and never under the surface above it. */
    targetUp: 1.0,
    targetOverWater: 0.35,
    /** The line from the lens to that point clears the water by this much, m ... */
    lineMargin: 0.6,
    /** ... at these shares of the way. Nearer the boat than hullRadius the drawn water opens round the hull. */
    lineAt: [0.18, 0.34, 0.5, 0.66] as readonly number[],
    hullRadius: 4.5,
    maxLift: 7,
    /** Share of the hull's depth under the surface that the look-at point rises by. */
    aimFollow: 0.75,
    liftAttackRate: 9, // 1/s
    liftReleaseRate: 1.8, // 1/s
    /**
     * The main channel is also asked directly while the boat or the lens is beside a side route: the route can lie
     * metres under the main sheet and its skirt. Searched from `searchBack` m behind the boat to `searchAhead` m ahead
     * of it, as far outside the channel as its water is drawn, and ignored where that sheet is more than `overhead` m
     * above both the boat and the lens.
     */
    searchBack: 48,
    searchAhead: 24,
    overhead: 7,
  },

  /** Music-reactive course view offsets (setTripView). They never reach writeProbeView. */
  trip: {
    fovMaxDeg: 4,
    rollMaxDeg: 15,
    fovRate: 8, // 1/s
    rollRate: 3, // 1/s
    rollMaxDegPerS: 24,
  },

  /** A boat jump larger than this between frames is a reset/teleport: snap. */
  teleportDistance: 60,
  /** dt is clamped to this inside the rig (hitch protection). */
  maxDt: 0.1,

  shake: {
    traumaDecay: 1.4, // 1/s
    translationMax: 0.08, // m at trauma 1
    rotationMaxDeg: 1.5,
    translationFreq: 7, // Hz of the first octave
    rotationFreq: 5,
    punchTau: 0.045, // s, aegis sharp punch
    kickTau: 0.045, // s, aegis directional kick
    kickLocalTau: 0.12, // s, landing dip
  },

  orbit: {
    minPitchDeg: -5,
    maxPitchDeg: 85,
    minDist: 3,
    maxDist: 60,
    omega: 9, // rad/s critically damped
  },
} as const;

/** FOV target (degrees) for a total speed in m/s: 66 idle -> 76 at base max -> 89 at the Overdrive ceiling. */
export function fovForSpeed(speed: number, baseSpeed: number, overdriveSpeed: number): number {
  const base = Math.max(1e-3, baseSpeed);
  const od = Math.max(base + 1e-3, overdriveSpeed);
  const f = CAMERA.fov;
  return f.idle + (f.base - f.idle) * saturate(speed / base) + (f.overdrive - f.base) * saturate((speed - base) / (od - base));
}
