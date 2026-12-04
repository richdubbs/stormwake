/**
 * Every gameplay-feel number of the simulation in one place. Spec section numbers in brackets.
 * Units: metres, seconds, radians, newtons unless a name says otherwise (`Kt` = knots, `Deg` = degrees).
 */
import { DEG, KT } from './units';

export { DEG, KT };

// ───────────── Overdrive / fuel [2.3] ─────────────
export const OVERDRIVE_MIN_FUEL = 0.2; // s of fuel needed to ignite
export const MORPH_PEAK_TIME = 0.35; // s to first reach the target
export const MORPH_OVERSHOOT = 0.12; // peak = 1.12
/** Damping ratio and natural frequency giving exactly MORPH_OVERSHOOT at MORPH_PEAK_TIME. */
export const MORPH_ZETA = -Math.log(MORPH_OVERSHOOT) / Math.sqrt(Math.PI * Math.PI + Math.log(MORPH_OVERSHOOT) ** 2);
export const MORPH_OMEGA = Math.PI / (MORPH_PEAK_TIME * Math.sqrt(1 - MORPH_ZETA * MORPH_ZETA));
export const AEGIS_MASS_MUL = 2.8;
export const AEGIS_LOSS_REDUCTION = 0.8; // 80% less frontal speed loss
export const AEGIS_SMASH_REFUND = 0.6; // s of fuel
export const AEGIS_MORPH_MIN = 0.55; // morph needed before the hull counts as an armoured ram
export const OVERSPEED_DECAY_WATER_KT = 9; // kt/s [2.3]
export const OVERSPEED_DECAY_AIR_KT = 4;
export const OVERSPEED_DECAY_CHUTE_KEEP = 0.15; // fraction of the decay left on a 100% whitewater chute
export const OVERDRIVE_ACCEL_MUL = 1.5;
export const OVERFLOW_KICK_SECONDS = 1.5;
export const OVERFLOW_KICK_MUL = 1.12;
export const AIR_AFTERBURNER_THRUST = 0.65; // [3.4]
export const CAVITATION_RPM = 2400; // [3.4]
export const RPM_IDLE = 900;
export const RPM_MAX = 9500;

// ───────────── Pickups [2.3] ─────────────
export const PICKUP_FUEL: readonly [number, number, number] = [4, 9, 0]; // gold handled separately
export const PICKUP_RESPAWN: readonly [number, number, number] = [12, 18, 28]; // s
export const PICKUP_GRAB_LATERAL = 3.8;
export const PICKUP_GRAB_VERTICAL = 4.5;
export const PICKUP_DEFAULT_HEIGHT = 1.1; // m above the water when a PickupDef has no `h`
export const GOLD_HYPER_SURGE = 2.5;

// ───────────── Course props that come back (world/respawn.ts) ─────────────
export const PROP_RESPAWN_DELAY = 20; // s after it was used up, at the earliest
export const PROP_RESPAWN_CLEAR = 40; // m: no boat may be closer
export const PROP_RESPAWN_PASSED = 150; // m the player must be past it, along the course and in a straight line

// ───────────── Surge Vault [2.4] ─────────────
export const VAULT_COST = 0.8;
export const VAULT_MIN_FUEL = 0.5;
export const VAULT_ANTICIPATION = 0.08; // s stern dip before launch
export const VAULT_QUICK_RELEASE = 0.1; // < this hold => low skim hop
export const VAULT_FULL_HOLD = 0.25; // hold this long => apex vault
export const VAULT_LOW_APEX = 3;
export const VAULT_HIGH_APEX = 11.5; // flat water, boat loft multiplier 1
export const VAULT_EMERGENCY_APEX = 1.2;
export const VAULT_DIVE_APEX_BONUS = 1.18;
export const VAULT_DIVE_CARRY = 1.1;
export const VAULT_DIVE_WINDOW = 0.18; // brake tap -> boost
export const VAULT_COOLDOWN = 0.3;
export const VAULT_CHAIN_WINDOW = 0.22;
export const VAULT_CHAIN_MOMENTUM = 1.05;
export const VAULT_COYOTE = 0.1; // s after leaving the water in which a vault is still accepted
/**
 * s the player's jump press is held when the hull is off the water; it fires on the next contact. The same length as
 * the chain window, so a press just before a Clean Skim touchdown counts like one just after it (a Double Vault).
 */
export const VAULT_BUFFER = 0.22;
/** Class loft multiplier ("colossal jump loft" for Expert). */
export const VAULT_CLASS_LOFT = { novice: 0.92, pro: 1, expert: 1.14 } as const;

/** Apex height (m, flat water, loft 1) for a hold time. Shared with the AI. */
export function vaultApexFor(hold: number): number {
  const t = Math.min(1, Math.max(0, (hold - VAULT_QUICK_RELEASE) / (VAULT_FULL_HOLD - VAULT_QUICK_RELEASE)));
  const e = t * t * (3 - 2 * t);
  return VAULT_LOW_APEX + (VAULT_HIGH_APEX - VAULT_LOW_APEX) * e;
}

// ───────────── Air control [2.4] ─────────────
export const AIR_YAW_RATE = 22 * DEG; // rad/s
export const AIR_ROLL_MAX = 24 * DEG;
export const AIR_PITCH_MIN = -28 * DEG;
export const AIR_PITCH_MAX = 32 * DEG;
export const AIR_PITCH_AUTHORITY = 7; // 1/s pitch controller rate
export const AIR_PATH_FOLLOW = 0.8; // neutral pitch tracks this share of the flight-path angle
/**
 * 'planar' ramps (TrackLayout.rampLaunch) throw a hull far enough to fall more than 30 m (the Magma Falls Leap). On such a fall
 * the flight path points more than 35 degrees down and a neutral stick followed it to AIR_PITCH_MIN, 2 degrees past the
 * nose-dive limit (LAND_HEAVY_DEG): a pilot who touched nothing at 70 kt came down bow first. On those courses the neutral stick
 * follows the path no further down than this. Pushing the bow down still reaches AIR_PITCH_MIN.
 */
export const AIR_PLANAR_FOLLOW_MIN = -21 * DEG;
/** The pitch a neutral stick holds in the air on a flight path of angle `path` (rad, + climbing). */
export function airFollowPitch(path: number, planar: boolean): number {
  const p = path * AIR_PATH_FOLLOW;
  return planar && p < AIR_PLANAR_FOLLOW_MIN ? AIR_PLANAR_FOLLOW_MIN : p;
}

// ───────────── Landing [2.4] ─────────────
export const LAND_MIN_AIRTIME = 0.6;
export const LAND_HEAVY_DEG = 26;
export const LAND_HEAVY_FALL = 24; // m/s (spec: 18; raised so 20-35 m ramp jumps can still land clean)
export const LAND_MIN_CLEARANCE = 1.5; // m the hull must have risen above the surface for a flight to be graded
export const VAULT_MAX_VY = 26.2; // m/s: caps vault + ramp launches at ~35 m apex
/**
 * Launch ceiling while any hull probe rests on a ramp: the hull forces may not push the vertical speed past the larger
 * of RAMP_VY_MARGIN x the rate the ramp face rises under the boat and RAMP_VY_KICK. Without a ceiling the
 * anti-penetration spring fires a hull that met the wedge low in a wave trough 20-35 m into the air, off the course.
 * Speed the hull already had (a vault, a wave, a wake jump) is kept, and flights under the ceiling are untouched.
 * RAMP_VY_KICK (about 8.5 m of free rise) is what keeps the low reef ramp working as the way into the Grotto, 5 m up
 * at the cave mouth: with the margin alone most wave phases fall short even at 185 kt. At 13.5 and above, Solaris
 * floating ramp A starts to throw boats off the course again. The solver also keeps a climb from decaying before the
 * lip (vertical speed stays at least min(current, face rise rate)), so the speed a hull leaves with is repeatable.
 */
export const RAMP_VY_MARGIN = 1.15;
export const RAMP_VY_KICK = 13; // m/s
/**
 * The player's big air: v0.1.0's jumps, for a fast, deliberate run. The ceiling above lifts toward RAMP_BIG_AIR_VY_MAX
 * when all of these hold: the player's own hull (rivals keep the ceiling), not tumbling, Overdrive or at least
 * RAMP_BIG_AIR_THROTTLE, bow and travel within RAMP_BIG_AIR_ALIGN_COS of the ramp axis, hull centre within the ramp's
 * width, and a predicted flight that comes down on the course. The extra fades in with speed along the ramp between
 * _SPEED_LO and _SPEED_HI: none at 124 kt or less, so the wave-trough catapult stays gone (every hull cruises at 132 kt
 * or more). Beat courses never get it: their ramps and superjump were tuned under the ceiling.
 */
export const RAMP_BIG_AIR_SPEED_LO = 124; // kt
export const RAMP_BIG_AIR_SPEED_HI = 136; // kt
export const RAMP_BIG_AIR_VY_MAX = 27; // m/s: about 37 m of free rise; v0.1.0's reef ramp peaked at 25 to 27
export const RAMP_BIG_AIR_THROTTLE = 0.5;
export const RAMP_BIG_AIR_ALIGN_COS = 0.9; // about 26 degrees
/**
 * "On the course": both where the arc comes down and where the hull would be RAMP_BIG_AIR_RUNOUT later, still going
 * straight (room to turn, and cover for a landing in a wave trough), are within RAMP_BIG_AIR_EDGE of the channel. When
 * the full launch would not be, the largest one found in RAMP_BIG_AIR_SEARCH_STEPS bisections that would is allowed.
 * A shorter run-out gives more air on Solaris floating ramp A, whose big arcs end at the outside of a bend, but throws
 * more straight, unsteered flights off the course there (at 0.5 s: 38 of 576 against 15).
 */
export const RAMP_BIG_AIR_EDGE = 6; // m beyond the channel's half width
export const RAMP_BIG_AIR_RUNOUT = 0.8; // s
export const RAMP_BIG_AIR_SEARCH_STEPS = 3;
/**
 * 'planar' ramps (TrackLayout.rampLaunch): the surface hug is off while the hull climbs a deck faster than
 * RAMP_HUG_OFF_RISE (m/s) and stays off until the next landing, or this long (s) after the last contact when the hull
 * never leaves the water.
 */
export const RAMP_HUG_OFF_RISE = 1;
export const RAMP_HUG_OFF_HOLD = 0.8;
/**
 * The launch ceiling of a 'planar' ramp: while a probe rests on the deck the vertical speed may not pass
 * RAMP_PLANAR_MARGIN x the rate the deck rises under the hull + RAMP_PLANAR_SLACK (m/s), nor the speed the hull already
 * had. The deck is continuous with the water at its foot, so this only catches the anti-penetration spring when a fast
 * hull digs its bow into a steep face: the same ramp then throws every boat of every pilot as high as its slope and
 * speed say (a hull at 134 kt on a 0.19 face left at 24 m/s in one run and 17 in the next before). It is proportional,
 * so a low hop is never lifted to a fixed kick and a steep one is never held under its own face.
 */
export const RAMP_PLANAR_MARGIN = 1.2;
export const RAMP_PLANAR_SLACK = 2.5;
/**
 * The flight guide of a 'planar' course (physics/FlightGuide.ts): the path ahead is read at FLIGHT_GUIDE_HORIZONS seconds,
 * to FLIGHT_GUIDE_RUNOUT after it meets the water; a point closer to a wall than FLIGHT_GUIDE_MARGIN (m), or a path that
 * passes closer to an obstacle than its radius plus FLIGHT_GUIDE_CLEAR (m), turns the hull away, no harder than
 * FLIGHT_GUIDE_ACCEL (m/s^2 across the path), or FLIGHT_GUIDE_ACCEL_OVERDRIVE under Overdrive. Below
 * FLIGHT_GUIDE_MIN_SPEED (m/s) a hull does not fly far enough to need it.
 */
export const FLIGHT_GUIDE_HORIZONS: readonly number[] = [0.2, 0.4, 0.65, 0.95, 1.3, 1.75, 2.3, 2.9, 3.6, 4.4];
export const FLIGHT_GUIDE_RUNOUT = 2.2;
export const FLIGHT_GUIDE_MARGIN = 7;
export const FLIGHT_GUIDE_CLEAR = 3.5;
export const FLIGHT_GUIDE_ACCEL = 35;
export const FLIGHT_GUIDE_ACCEL_OVERDRIVE = 55;
export const FLIGHT_GUIDE_MIN_SPEED = 20;
/** Seconds a hull has to stay down before its ramp jump is over: the skip off the edge of a roof deck or a ledge (up to 0.3 s) is not the end of it. */
export const FLIGHT_GUIDE_TOUCH = 0.35;
export const LAND_CLEAN_KEEP = 0.97;
export const LAND_HEAVY_KEEP = 0.82;
export const LAND_NOSE_KEEP = 0.62;
export const LAND_CLEAN_FUEL = 0.5;
export const MEGA_AIR_DISTANCE = 75; // m flown
export const MEGA_AIR_TIME = 1.4;

// ───────────── Hydrodynamics [3.3] ─────────────
export const PLANE_SPEED_LO = 16; // m/s: planing lift ramps in
export const PLANE_SPEED_HI = 42;
export const SLAM_THRESHOLD = 3.5; // m/s downward normal speed
export const SLAM_K = 30; // N s per (m^2 (m/s)^1.6) at 2300 kg
export const SLAM_EVENT_MIN = 0.12;
export const SLAM_EVENT_GAP = 0.16; // s between 'slam' events per boat
export const LIFT_SATURATE_H = 0.1; // m of immersion at which a probe delivers full lift
export const HEAVE_ZETA = 0.5;
export const WAVE_FILTER_TAU = 0.12; // s, low-pass used for wave damping
export const HMAX_FACTOR = 3.2; // buoyancy saturates at this multiple of the design draft

// ───────────── Drive and handling [3.4] ─────────────
export const ACCEL_BASE = 8; // A = ACCEL_BASE + ACCEL_PER_POINT * spec.accel (m/s^2)
export const ACCEL_PER_POINT = 1.1;
export const ACCEL_LOW_SPEED_FLOOR = 0.78; // thrust share available at 0 m/s ("weighty" launch)
export const THROTTLE_RISE = 5;
export const THROTTLE_FALL = 8;
export const STEER_RATE = 9;
export const BRAKE_DECEL = 17; // m/s^2 at full brake
export const REVERSE_MAX = 7; // m/s
export const REVERSE_SWITCH = 2.6; // m/s: below this the brake becomes reverse thrust
export const YAW_RATE_LOW = 1.55; // rad/s cap at low speed
export const YAW_MIN_SPEED = 9;
export const BANK_SPEED_LO = 8;
export const BANK_SPEED_HI = 50;
export const BANK_AUTHORITY = 9; // 1/s
export const THRUST_DEFLECT = 0.1; // rad of vectored thrust at full lock
export const ANG_DAMP_PITCH = 1.4;
export const ANG_DAMP_ROLL = 2.2;
export const ANG_DAMP_YAW = 0.9;
export const ATTITUDE_KP = 52; // 1/s^2 pitch/roll alignment spring
export const ATTITUDE_KD = 9.5; // 1/s
export const TRIM_FADE_LO = 12; // m/s planing trim fades in (full by ~55 kt)
export const TRIM_FADE_HI = 28;
export const TRIM_GAIN = 1.5; // commanded trim / settled trim (drag and thrust moments eat part of it)
export const LOW_SPEED_DRAG = 0.12; // 1/s viscous drag that fades out by ~22 m/s (displacement-mode weight)
export const PITCH_LIMIT_UP = 42 * DEG; // soft limits [3.4]
export const PITCH_LIMIT_DOWN = -34 * DEG;
export const ROLL_LIMIT = 52 * DEG;
export const LIMIT_SPRING = 70; // 1/s^2 per rad past a limit
export const RIGHTING_TIME = 1.4;
export const HUG_MAX_G = 8; // cap on the hug acceleration, multiples of g
export const HUG_RIDE = 0.2; // m above the water at which the hug pull starts
export const HUG_SPEED_LO = 25; // m/s
export const HUG_SPEED_HI = 55;
export const SLIP_FUEL_RATE = 0.35;
export const SLIP_MIN = 12;
export const SLIP_MAX = 48;
export const SLIP_DRAG_CUT = 0.18;
export const SLIP_PULL = 10 * KT;
export const WAKE_JUMP_LIFT = 3.5; // m/s
export const WAKE_JUMP_MIN_DEG = 20;
export const WAKE_JUMP_MAX_DEG = 50;
export const WAKE_JUMP_COOLDOWN = 1.5;
export const WAKE_JUMP_FUEL = 0.4;
export const AIR_DRAG = 0.00042; // m/s^2 per (m/s)^2 when not touching water
export const WALL_SCRUB = 0.12; // [3.4]
export const RESET_SPEED_KT = 25; // [2.6]

// ───────────── Class feel [5.2] ─────────────
export interface ClassFeel {
  grip: number; // lateral grip rate, 1/s
  gripCap: number; // lateral accel capacity relative to the yaw-rate accel target
  yawAuthority: number; // 1/s
  wobble: number; // extra chop-induced attitude noise multiplier on the PD
  hug: number; // arcade surface-hugging spring, 1/s^2, pulls a hull that rises above its ride height back to the water
}
export const CLASS_FEEL: Record<'novice' | 'pro' | 'expert', ClassFeel> = {
  novice: { grip: 6.2, gripCap: 1.18, yawAuthority: 8.5, wobble: 0.6, hug: 520 },
  pro: { grip: 5.0, gripCap: 0.96, yawAuthority: 10.5, wobble: 1, hug: 300 },
  expert: { grip: 3.8, gripCap: 0.84, yawAuthority: 13, wobble: 1.5, hug: 170 },
};
/** Lateral acceleration target of the yaw-rate controller (m/s^2) from the handling rating. */
/** Faster craft are built for more lateral load, so Expert hulls are not out-cornered by Novices at their own speed. */
export const aLatFor = (handling: number, baseKt = 136): number => 20 + 1.8 * handling + 0.28 * (baseKt - 136);
