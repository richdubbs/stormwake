/**
 * Masked asymmetric rubber banding (spec 7.3) and the distant-boat stability assist (spec 7.2).
 *
 *   dv_kt = clamp(K * (distance_player - distance_ai), -V_SLOW, +V_CATCH)      (smoothed over ~1.5 s)
 *
 * The result is written to boat.rubberBandKt (the hull solver adds it to the speed ceiling). While the boat is
 * visible to the player AND within MASK_RANGE metres of the player's boat, the value is damped towards 0 so the AI
 * can only gain on screen through genuine drafting, pickups and lines.
 */
import { DEG } from '../core/math';
import { MAX_BOATS, type BoatState, type PlayableTrackId } from '../core/types';
import { COURSE_PACE_ENTRY as CALDERA_PACE } from '../tracks/layouts/caldera/meta';
import { COURSE_PACE_ENTRY as FROSTMAW_PACE } from '../tracks/layouts/frostmaw/meta';
import { COURSE_PACE_ENTRY as KOWLOON_PACE } from '../tracks/layouts/kowloon/meta';

export const RB_K = 0.04; // kt per metre of race distance
export const RB_CATCH = 10; // kt, maximum catch-up
export const RB_SLOW = 6; // kt, maximum slow-down of a leading AI
export const RB_FINAL_LAP_CATCH = 1.4; // catch-up multiplier on the last lap (a crash gets a fighting chance)
export const RB_FINAL_LAP_K = 1.25;
export const RB_SMOOTH = 1.5; // s
export const MASK_RANGE = 90; // m
export const MASK_RATE_UP = 2; // 1/s
export const MASK_RATE_DOWN = 1;
export const VIS_INTERVAL = 6; // ticks between visibility probe calls per boat

export const STAB_FAR = 240; // m: becomes distant
export const STAB_NEAR = 200; // m: becomes near again
export const STAB_RATE = 4; // 1/s

/** Half angle of the "the player can see it" cone about the player's heading, rad. */
export const SIGHT_HALF_ANGLE = 55 * DEG;
const SIGHT_COS = Math.cos(SIGHT_HALF_ANGLE);

/**
 * The race session's visibility rule, from simulation state alone: is `boat` inside the cone ahead of `viewer`'s
 * heading (in plan view)? A camera test would make rival speed, and so the whole race, depend on frame rate, aspect
 * ratio, camera mode and look-back. Boats behind the player are never masked.
 */
export function inSightCone(viewer: Readonly<BoatState>, boat: Readonly<BoatState>): boolean {
  const dx = boat.position.x - viewer.position.x;
  const dz = boat.position.z - viewer.position.z;
  const ahead = -Math.sin(viewer.yaw) * dx - Math.cos(viewer.yaw) * dz;
  return ahead >= SIGHT_COS * Math.sqrt(dx * dx + dz * dz);
}

/** How a course paces the AI field, on top of the band's shape. */
export interface CoursePace {
  /** Signed offset on every rival's top speed, kt. Never masked: it is how fast the field is, not catch-up. */
  readonly trimKt: number;
  /** Share of the catch-up half of the band that applies, 0..1. It only reaches rivals behind the player. */
  readonly catchShare: number;
}

export const PLAIN_PACE: CoursePace = { trimKt: 0, catchShare: 1 };

/**
 * Courses that differ from PLAIN_PACE. Ironvale: v0.1.0 was raced against a field whose slower half kept jamming in the
 * wall pockets. With the pockets gone those rivals finished seconds sooner, so the field is held back on open water
 * instead, mostly at the back. Tuned on paired Arcade races against the v0.1.0 results.
 */
export const COURSE_PACE: Readonly<Partial<Record<PlayableTrackId, CoursePace>>> = {
  ironvale: { trimKt: -2, catchShare: 0.35 },
  // the more-tracks courses keep their own entry in layouts/<id>/meta.ts (the course's main agent tunes it)
  frostmaw: FROSTMAW_PACE, kowloon: KOWLOON_PACE, caldera: CALDERA_PACE,
};

/** Raw (unsmoothed, unmasked) rubber band in knots. Exposed for tests. */
export function rubberBandTarget(distPlayer: number, distAi: number, finalLap: boolean): number {
  const k = finalLap ? RB_K * RB_FINAL_LAP_K : RB_K;
  const up = finalLap ? RB_CATCH * RB_FINAL_LAP_CATCH : RB_CATCH;
  const v = k * (distPlayer - distAi);
  return v > up ? up : v < -RB_SLOW ? -RB_SLOW : v;
}

export class RubberBandDirector {
  private readonly rb = new Float64Array(MAX_BOATS);
  private readonly mask = new Float64Array(MAX_BOATS);
  private readonly visible = new Uint8Array(MAX_BOATS);
  private readonly far = new Uint8Array(MAX_BOATS);
  private readonly assist = new Float64Array(MAX_BOATS);
  private readonly seeded = new Uint8Array(MAX_BOATS);
  private probe: ((boat: BoatState) => boolean) | null = null;
  private tick = 0;

  constructor(private readonly pace: CoursePace = PLAIN_PACE) {}

  setProbe(probe: ((boat: BoatState) => boolean) | null): void {
    this.probe = probe;
    this.visible.fill(0);
  }

  /** Advance the global tick counter (once per director update). */
  beginTick(): void {
    this.tick++;
  }

  /**
   * Update one AI boat.
   * @param player the camera boat (may equal `boat` in attract mode: then the distance term is 0)
   */
  update(
    boat: BoatState, player: BoatState | undefined, distPlayer: number, distAi: number,
    finalLap: boolean, dt: number,
  ): void {
    const id = boat.id;
    // Distance to the player's boat (3D).
    let dist = Infinity;
    if (player && player !== boat) {
      const dx = boat.position.x - player.position.x;
      const dy = boat.position.y - player.position.y;
      const dz = boat.position.z - player.position.z;
      dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    // ── Stability assist with hysteresis (200 / 240 m) ──
    if (!this.seeded[id]) {
      this.seeded[id] = 1;
      this.far[id] = dist > (STAB_FAR + STAB_NEAR) * 0.5 ? 1 : 0;
      this.assist[id] = this.far[id]!;
    }
    if (this.far[id]) {
      if (dist < STAB_NEAR) this.far[id] = 0;
    } else if (dist > STAB_FAR) this.far[id] = 1;
    this.assist[id] += (this.far[id]! - this.assist[id]!) * (1 - Math.exp(-STAB_RATE * dt));
    boat.stabilityAssist = this.assist[id]! < 0.001 ? 0 : this.assist[id]! > 0.999 ? 1 : this.assist[id]!;

    // ── Rubber band ──
    const rival = player !== undefined && player !== boat;
    let target = 0;
    if (rival && !boat.finished) target = rubberBandTarget(distPlayer, distAi, finalLap);
    if (target > 0) target *= this.pace.catchShare;
    const a = 1 - Math.exp(-dt / RB_SMOOTH);
    this.rb[id] += (target - this.rb[id]!) * a;

    // Masking: visible and close => damp towards 0.
    let masked = false;
    if (dist < MASK_RANGE) {
      if (this.probe) {
        if ((this.tick + id) % VIS_INTERVAL === 0) this.visible[id] = this.probe(boat) ? 1 : 0;
        masked = this.visible[id] === 1;
      } else masked = true; // no probe: treat boats as visible when within range
    } else if (this.probe) {
      this.visible[id] = 0;
    }
    const m = this.mask[id]!;
    const rate = masked ? MASK_RATE_UP : MASK_RATE_DOWN;
    this.mask[id] = m + ((masked ? 1 : 0) - m) * (1 - Math.exp(-rate * dt));
    const out = this.rb[id]! * (1 - this.mask[id]!) + (rival ? this.pace.trimKt : 0);
    boat.rubberBandKt = Math.abs(out) < 1e-4 ? 0 : out;
  }

  /** Forget a boat (used when a boat is reset out of the race). */
  release(boat: BoatState): void {
    boat.rubberBandKt = 0;
    boat.stabilityAssist = 0;
    this.rb[boat.id] = 0;
  }
}
