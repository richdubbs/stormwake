/**
 * "Sitting in a rival's rooster tail" wets the lens (spec 4.4 item 6). The plumes exist only on the GPU, so this
 * decides it from the boats: is the player close behind a fast rival, inside the fan its water falls through?
 * Pure and allocation free. Presentation only: it reads boat state and changes none of it.
 */
import { lerp, saturate, smoothstep } from '../../core/math';
import type { BoatState } from '../../core/types';

export const ROOSTER_TAIL = {
  /** Metres behind the rival, along its heading. */
  near: 4,
  far: 30,
  /** Half width of the fan at `near` and at `far`, m. */
  halfWidthNear: 2.2,
  halfWidthFar: 5.5,
  /** Boats further apart in height than this are on different water (stacked branches, a high jump), m. */
  vertical: 7,
  /** A rival slower than `minSpeed` throws no tail worth the name; at `fullSpeed` it is at full height, m/s. */
  minSpeed: 20,
  fullSpeed: 55,
  /** Seconds between dabs of water, and how much each adds. All far below 0.55, where the whole screen sheets. */
  interval: 0.34,
  minAmount: 0.05,
  maxAmount: 0.12,
} as const;

/** What the test needs of a boat. BoatState satisfies it. */
export type TailBoat = Pick<BoatState, 'id' | 'position' | 'quaternion' | 'speed' | 'airborne'>;

/** 0 outside the rival's tail; up to 1 close behind the middle of a fast one. */
export function tailExposure(player: TailBoat, rival: TailBoat): number {
  const t = ROOSTER_TAIL;
  if (rival.id === player.id || rival.airborne || !(rival.speed > t.minSpeed)) return 0;
  const dy = player.position.y - rival.position.y;
  if (!(Math.abs(dy) <= t.vertical)) return 0;
  // The rival's heading on the water: local -Z turned by its quaternion, flattened.
  const q = rival.quaternion;
  let fx = -2 * (q.x * q.z + q.w * q.y);
  let fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
  const flat = Math.hypot(fx, fz);
  if (!(flat > 1e-4)) return 0;
  fx /= flat;
  fz /= flat;
  const dx = player.position.x - rival.position.x;
  const dz = player.position.z - rival.position.z;
  const behind = -(dx * fx + dz * fz);
  if (!(behind >= t.near && behind <= t.far)) return 0;
  const along = (behind - t.near) / (t.far - t.near);
  const half = lerp(t.halfWidthNear, t.halfWidthFar, along);
  const across = Math.abs(dx * -fz + dz * fx) / half;
  if (!(across <= 1)) return 0;
  const speed = smoothstep(t.minSpeed, t.fullSpeed, rival.speed);
  return saturate(lerp(1, 0.35, along) * (1 - 0.6 * across * across) * speed);
}

/** Keeps its own timer, apart from the bow camera's spray. One per race; reset() between races. */
export class RoosterTailLens {
  private timer = 0;

  reset(): void {
    this.timer = 0;
  }

  /** Once per rendered racing frame. Returns the water to add to the lens now, usually 0. */
  update(dt: number, player: TailBoat, boats: readonly TailBoat[]): number {
    if (!(dt > 0)) return 0;
    let exposure = 0;
    for (let i = 0; i < boats.length; i++) {
      const e = tailExposure(player, boats[i]!);
      if (e > exposure) exposure = e;
    }
    if (exposure <= 0) {
      this.timer = 0;
      return 0;
    }
    this.timer += dt;
    if (this.timer < ROOSTER_TAIL.interval) return 0;
    this.timer = 0;
    return lerp(ROOSTER_TAIL.minAmount, ROOSTER_TAIL.maxAmount, exposure);
  }
}
