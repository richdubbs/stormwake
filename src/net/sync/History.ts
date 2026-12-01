/**
 * Where an owned boat was over the last few seconds, to check where another machine says a contact happened.
 * Fixed memory, no allocation after construction.
 */
export const HISTORY_TICKS = 450;
/** A report may run this far ahead of this machine's clock: it is compared with the newest position held. */
export const FUTURE_TICKS = 60;

export class BoatHistory {
  private readonly xyz = new Float64Array(HISTORY_TICKS * 3);
  private readonly ticks = new Int32Array(HISTORY_TICKS).fill(-1);
  private newest = -1;

  record(tick: number, x: number, y: number, z: number): void {
    const i = tick % HISTORY_TICKS;
    this.ticks[i] = tick;
    this.xyz[i * 3] = x;
    this.xyz[i * 3 + 1] = y;
    this.xyz[i * 3 + 2] = z;
    this.newest = tick;
  }

  /** Distance from the point to where the boat was at `tick`; Infinity when that tick is not held. */
  distanceAt(tick: number, x: number, y: number, z: number): number {
    if (this.newest < 0 || tick < 0 || tick > this.newest + FUTURE_TICKS) return Infinity;
    const at = Math.min(tick, this.newest);
    const i = at % HISTORY_TICKS;
    if (this.ticks[i] !== at) return Infinity;
    return Math.hypot(this.xyz[i * 3]! - x, this.xyz[i * 3 + 1]! - y, this.xyz[i * 3 + 2]! - z);
  }
}
