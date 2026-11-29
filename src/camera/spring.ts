/**
 * Closed-form damped spring. Frame-rate independent and unconditionally stable: the update is the
 * exact solution of  x'' = -k (x - T(t)) - c x'  for a target that moves linearly during the step
 * (first-order hold), so it never integrates numerically and any dt gives the same trajectory
 * (up to how finely the caller samples the target path).
 *
 * Underdamped, critical and overdamped regimes are all handled, so the spec's stiffness 18 /
 * damping 7.6 (zeta = 0.896, "near critical") is just one configuration.
 */

/** Steps shorter than this are ignored entirely (dt = 0 means "no state change"). */
export const SPRING_MIN_DT = 1e-7;

export class SpringChannel {
  /** Position. */
  x = 0;
  /** Velocity. */
  v = 0;
  /** Target at the end of the previous step (start of the ramp for the next one). */
  private t0 = 0;
  private readonly omega: number;
  private readonly regime: 0 | 1 | 2; // 0 under, 1 critical, 2 over
  private readonly a: number; // zeta * omega
  private readonly wd: number; // damped / hyperbolic frequency
  private readonly cOverK: number;

  constructor(readonly stiffness: number, readonly damping: number, initial = 0) {
    this.omega = Math.sqrt(stiffness);
    const zeta = damping / (2 * this.omega);
    this.a = zeta * this.omega;
    this.cOverK = damping / stiffness;
    if (Math.abs(zeta - 1) < 1e-4) {
      this.regime = 1;
      this.wd = 0;
    } else if (zeta < 1) {
      this.regime = 0;
      this.wd = this.omega * Math.sqrt(1 - zeta * zeta);
    } else {
      this.regime = 2;
      this.wd = this.omega * Math.sqrt(zeta * zeta - 1);
    }
    this.snap(initial);
  }

  /** Teleport to value with zero velocity. */
  snap(value: number): void {
    this.x = value;
    this.v = 0;
    this.t0 = value;
  }

  /**
   * Advance dt seconds toward target (target is assumed to have moved linearly since the last step).
   * feedForward is the part of the target's velocity that the spring should track without lag
   * (x'' = -k (x - T) - c (x' - feedForward)); leave 0 for a plain spring.
   */
  step(target: number, dt: number, feedForward = 0): number {
    if (!(dt > SPRING_MIN_DT) || !Number.isFinite(target)) return this.x;
    const tv = (target - this.t0) / dt;
    const lag = this.cOverK * (tv - (Number.isFinite(feedForward) ? feedForward : 0));
    const h0 = this.x - this.t0 + lag;
    const hv0 = this.v - tv;
    const a = this.a;
    const e = Math.exp(-a * dt);
    let h: number;
    let hv: number;
    if (this.regime === 0) {
      const c = Math.cos(this.wd * dt);
      const s = Math.sin(this.wd * dt);
      h = e * (h0 * c + ((hv0 + a * h0) / this.wd) * s);
      hv = e * (hv0 * c - ((a * hv0 + this.stiffness * h0) / this.wd) * s);
    } else if (this.regime === 1) {
      const k = hv0 + this.omega * h0;
      h = e * (h0 + k * dt);
      hv = e * (hv0 - this.omega * k * dt);
    } else {
      const c = Math.cosh(this.wd * dt);
      const s = Math.sinh(this.wd * dt);
      h = e * (h0 * c + ((hv0 + a * h0) / this.wd) * s);
      hv = e * (hv0 * c - ((a * hv0 + this.stiffness * h0) / this.wd) * s);
    }
    this.x = target - lag + h;
    this.v = tv + hv;
    this.t0 = target;
    if (!(Math.abs(this.x) < 1e9) || !(Math.abs(this.v) < 1e9)) this.snap(target);
    return this.x;
  }
}
