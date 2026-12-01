/**
 * Wave-riding for floating gameplay props (mines, drums, hazard debris, raft barriers, wreckage, boost canisters).
 *
 * The offset is the one the simulation uses (WaterField.floatOffset: swell, scripted wave events and a beat course's
 * kick swell, added to the AUTHORED height, so aerial items keep their altitude), so a prop is drawn where its pickup
 * grab test or hitbox is. Solid props use the hitbox's clamp (physics surfaceOffset: +-3 m).
 *
 * Inputs per prop are precomputed at build time; offset() does no track projection and allocates nothing.
 */
import { clamp } from '../../../core/math';
import { createTrackSample, type TrackPos } from '../../../core/types';
import { swellScale } from '../../../water/AnalyticalWaves';
import type { BuildContext, FloatingWater } from '../kit/types';

export const FLOAT_CLAMP_M = 3;
/** Canisters authored at most this high above the water sit on it; higher ones are aerial. */
export const SURFACE_PICKUP_MAX_H = 2.5;

/**
 * Surface canisters float. Aerial cores (crane hook, plunge, flight lines) stay where they were authored, except on a
 * beat course, whose grab test floats every canister (physics/world/pickups.ts): the drawing must follow it.
 */
export function pickupRides(water: FloatingWater | undefined, h: number): boolean {
  return h <= SURFACE_PICKUP_MAX_H || (water?.beatSwellField ?? null) !== null;
}

export class FloatSet {
  private readonly x: Float64Array;
  private readonly y: Float64Array;
  private readonly z: Float64Array;
  private readonly scale: Float64Array;
  private readonly mainS: Float64Array;
  /** null on a bare build context (tools, unit tests): props then stay at their authored height. */
  private readonly water: FloatingWater | null;
  private readonly sample = createTrackSample();

  constructor(private readonly ctx: BuildContext, count: number) {
    this.water = ctx.water ?? null;
    this.x = new Float64Array(count);
    this.y = new Float64Array(count);
    this.z = new Float64Array(count);
    this.scale = new Float64Array(count);
    this.mainS = new Float64Array(count);
  }

  /** Anchor prop `i`: its track position and its authored world position (build time only). */
  set(i: number, at: TrackPos, x: number, y: number, z: number): void {
    const q = this.ctx.spline.sampleAt(at.branch, at.s, at.u, this.sample);
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.scale[i] = swellScale(q.waves, q.slope);
    this.mainS[i] = at.branch === 0 ? q.mainS : -1;
  }

  /** Metres to add to prop i's authored height at water time t (boost canisters: unclamped, like the grab test). */
  offset(i: number, t: number): number {
    const w = this.water;
    return w === null ? 0 : w.floatOffset(this.x[i]!, this.y[i]!, this.z[i]!, t, this.scale[i]!, this.mainS[i]!);
  }

  /** offset() limited like the hitboxes of solid floating props. */
  clamped(i: number, t: number): number {
    return clamp(this.offset(i, t), -FLOAT_CLAMP_M, FLOAT_CLAMP_M);
  }
}
