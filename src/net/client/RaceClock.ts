/**
 * Turns the shared server clock into fixed steps for a net race, in place of GameLoop.advance. Tick 0 is at server
 * time t0. A fractional cursor follows that target smoothly: small errors are taken out by running up to 2 % fast or
 * slow, a cursor far behind jumps forward, and a cursor far ahead waits. The caller runs `steps` ticks (at most
 * maxSteps per call, so a long gap is caught up over several calls) and renders at `alpha`. Nothing here allocates.
 */

export interface FramePlan { steps: number; alpha: number }

export const CLOCK_JUMP_TICKS = 12;
export const CLOCK_MAX_TRIM = 0.02;
const DEADBAND_TICKS = 1;
const TRIM_PER_TICK = 0.005;
const TICK_RATE = 120;

export class RaceClock {
  private running = false;
  private t0 = 0;
  private cursor = 0;
  private plannedAt = NaN; // time base of the previous plan, ms; NaN before the first

  start(t0: number): void {
    this.running = true;
    this.t0 = t0;
    this.cursor = 0;
    this.plannedAt = NaN;
  }

  stop(): void {
    this.running = false;
  }

  /**
   * `done` is the number of ticks already simulated. Writes 0 steps and alpha 0 before t0 and while stopped.
   * `localNowMs` is the steady clock the cursor runs on, so that a change in the estimate of the server's clock shows
   * up as an error to be smoothed out. Without it the server estimate is the time base too, and such a change is
   * followed at once.
   */
  plan(serverNowMs: number, done: number, maxSteps: number, out: FramePlan, localNowMs: number = serverNowMs): void {
    out.steps = 0;
    out.alpha = 0;
    if (!this.running) return;
    const target = ((serverNowMs - this.t0) * TICK_RATE) / 1000;
    if (!(target > 0)) return;

    if (Number.isNaN(this.plannedAt)) {
      this.cursor = target;
    } else if (target - this.cursor >= -CLOCK_JUMP_TICKS) { // otherwise far ahead: hold until the target arrives
      const nominal = (Math.max(0, localNowMs - this.plannedAt) * TICK_RATE) / 1000;
      const error = target - (this.cursor + nominal);
      if (error > CLOCK_JUMP_TICKS) {
        this.cursor = target;
      } else {
        const beyond = Math.abs(error) - DEADBAND_TICKS;
        const trim = beyond > 0 ? Math.sign(error) * Math.min(CLOCK_MAX_TRIM, beyond * TRIM_PER_TICK) : 0;
        this.cursor += nominal * (1 + trim);
      }
    }
    this.plannedAt = localNowMs;

    const steps = Math.max(0, Math.min(maxSteps, Math.floor(this.cursor) - done));
    out.steps = steps;
    out.alpha = Math.max(0, Math.min(1, this.cursor - done - steps));
  }
}
