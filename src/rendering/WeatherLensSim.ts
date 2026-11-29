/**
 * Camera-lens water: a small CPU droplet simulation. Impacts bead onto the glass, heavy drops
 * stick-and-slip down under gravity leaving a thinning film and a chain of tiny beads, sliders
 * absorb the beads they run over, and everything evaporates over about 2.2 s. A big drench
 * additionally raises a draining full-screen water `sheet`.
 *
 * Positions are in "screen-height units": y 0 (top) .. 1 (bottom), x 0 .. aspect.
 * Pure logic (no GPU), zero allocations after construction. WeatherLensDroplets.ts draws it.
 */
import { createRng, clamp, saturate, smoothstep } from '../core/math';

export const LensKind = { Free: 0, Bead: 1, Slider: 2, TrailBead: 3, Streak: 4 } as const;

/** Longest life any droplet can have, s. Spec: lens water evaporates over about 2.2 s. */
export const LENS_MAX_LIFE = 2.45;

const MAX_SLIDERS = 26;
const MAX_RADIUS = 0.04;

export class LensDropletSim {
  readonly capacity: number;
  /** Full-screen drench film, 0..1; drains in about a second. */
  sheet = 0;
  /** Seconds since the last drench started; drives the draining pattern. */
  sheetAge = 0;
  aspect = 16 / 9;

  private readonly rng: () => number;
  readonly kind: Uint8Array;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly radius: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  private readonly seed: Float32Array;
  private readonly stretch: Float32Array;
  private readonly angle: Float32Array;
  private readonly lastX: Float32Array;
  private readonly lastY: Float32Array;
  private readonly stick: Float32Array;

  private count = 0;
  private sliders = 0;
  private cursor = 0;
  private beadBudget = 0;
  private sliderBudget = 0;

  constructor(capacity = 640, seed = 4242) {
    this.capacity = capacity;
    this.rng = createRng(seed);
    const f = () => new Float32Array(capacity);
    this.kind = new Uint8Array(capacity);
    this.x = f(); this.y = f(); this.vx = f(); this.vy = f();
    this.radius = f(); this.age = f(); this.life = f();
    this.seed = f(); this.stretch = f(); this.angle = f();
    this.lastX = f(); this.lastY = f(); this.stick = f();
  }

  get activeCount(): number { return this.count; }
  get sliderCount(): number { return this.sliders; }
  get isDry(): boolean { return this.count === 0 && this.sheet === 0; }

  clear(): void {
    this.kind.fill(0);
    this.count = 0;
    this.sliders = 0;
    this.sheet = 0;
    this.sheetAge = 0;
    this.beadBudget = 0;
    this.sliderBudget = 0;
  }

  /**
   * Wetness impulse 0..1. A tap (0.1) sprinkles a few beads, a slam (0.5) throws a burst with
   * several runners, a waterfall curtain (1.0) drenches the glass. Small per-frame values
   * accumulate, so continuous spray can simply call this every frame.
   */
  addWater(amount: number): void {
    const a = saturate(amount);
    if (!(a > 0)) return;
    this.beadBudget = Math.min(170, this.beadBudget + a * 95);
    this.sliderBudget = Math.min(16, this.sliderBudget + a * 4 + a * a * 9);
    if (a >= 0.55) {
      const s = saturate((a - 0.4) / 0.6);
      if (s > this.sheet) {
        this.sheet = s;
        this.sheetAge = 0;
      }
    }
    this.flushBudgets();
  }

  /** Steady rain on the glass: sparse beads and the occasional runner. */
  addRain(dt: number, intensity: number): void {
    if (!(intensity > 0)) return;
    this.beadBudget = Math.min(170, this.beadBudget + dt * intensity * 16);
    this.sliderBudget = Math.min(16, this.sliderBudget + dt * intensity * 1.5);
    this.flushBudgets();
  }

  /** @param wind 0..1 airflow over the lens at speed; pushes water outward from the centre. */
  update(dt: number, wind = 0): void {
    if (dt <= 0) return;
    const h = Math.min(dt, 1 / 20);
    if (this.sheet > 0) {
      this.sheetAge += h;
      this.sheet *= Math.exp(-h / 0.42);
      if (this.sheet < 0.012) this.sheet = 0;
    }
    if (this.count === 0) return;
    const cx = this.aspect * 0.5;
    const rng = this.rng;

    for (let i = 0; i < this.capacity; i++) {
      const k = this.kind[i]!;
      if (k === LensKind.Free) continue;
      const age = this.age[i]! + h;
      this.age[i] = age;
      if (age >= this.life[i]!) {
        this.release(i);
        continue;
      }
      if (k === LensKind.Streak || k === LensKind.TrailBead) continue;

      let dx = this.x[i]! - cx;
      let dy = this.y[i]! - 0.5;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const r = this.radius[i]!;

      if (k === LensKind.Bead) {
        if (wind > 0) {
          const push = wind * wind * h * 0.055 * saturate((r - 0.004) / 0.012);
          this.x[i] = this.x[i]! + dx * push;
          this.y[i] = this.y[i]! + dy * push;
        }
        continue;
      }

      // Slider: stick-and-slip gravity with a little lateral meander.
      let vx = this.vx[i]!;
      let vy = this.vy[i]!;
      const mass = r / 0.022;
      if (this.stick[i]! > 0) {
        this.stick[i] = this.stick[i]! - h;
        vy *= Math.exp(-h * 16);
        vx *= Math.exp(-h * 16);
      } else {
        vy += (0.85 * mass + 0.1) * h;
        vy = Math.min(vy, 0.2 + 0.36 * mass);
        vx += (rng() - 0.5) * h * 1.1;
        vx *= Math.exp(-h * 6);
        if (rng() < h * (3.1 - mass)) {
          this.stick[i] = 0.03 + rng() * 0.16;
          vy *= 0.3;
          vx = (rng() - 0.5) * 0.09;
        }
      }
      if (wind > 0) {
        vx += dx * wind * wind * h * 0.7;
        vy += dy * wind * wind * h * 0.7;
      }
      this.vx[i] = vx;
      this.vy[i] = vy;
      const nx = this.x[i]! + vx * h;
      const ny = this.y[i]! + vy * h;
      this.x[i] = nx;
      this.y[i] = ny;

      const speed = Math.hypot(vx, vy);
      this.stretch[i] = 1.08 + Math.min(0.55, speed * 1.5);
      if (speed > 0.02) this.angle[i] = clamp(Math.atan2(-vx, vy), -2.6, 2.6);

      if (ny - r > 1.05 || nx < -r || nx > this.aspect + r || ny < -0.1) {
        this.release(i);
        continue;
      }

      const tx = nx - this.lastX[i]!;
      const ty = ny - this.lastY[i]!;
      const travelled = Math.hypot(tx, ty);
      // a runner that is already evaporating stops laying down fresh water
      if (travelled > r * 1.25 && age < this.life[i]! * 0.72) {
        this.emitTrail(i, tx, ty, travelled);
        this.lastX[i] = nx;
        this.lastY[i] = ny;
      }
      this.absorbBeads(i);
    }
  }

  /**
   * Pack live droplets for instanced drawing, films first and runners last (painter's order).
   * a: x, y, radius, stretch.  b: angle, alpha, seed, kind.
   * @returns number of instances written
   */
  writeInstances(a: Float32Array, b: Float32Array): number {
    if (this.count === 0) return 0;
    const max = Math.min(a.length, b.length) >> 2;
    let n = 0;
    for (let layer = 0; layer < 3 && n < max; layer++) {
      for (let i = 0; i < this.capacity && n < max; i++) {
        const k = this.kind[i]!;
        if (k === LensKind.Free) continue;
        const l = k === LensKind.Streak ? 0 : k === LensKind.Slider ? 2 : 1;
        if (l !== layer) continue;
        const u = this.age[i]! / this.life[i]!;
        const splat = k === LensKind.Bead ? 1 + 0.35 * Math.max(0, 1 - this.age[i]! / 0.07) : 1;
        const shrink = 1 - 0.3 * u * u;
        const o = n * 4;
        a[o] = this.x[i]!;
        a[o + 1] = this.y[i]!;
        a[o + 2] = this.radius[i]! * shrink * splat;
        a[o + 3] = this.stretch[i]!;
        b[o] = this.angle[i]!;
        b[o + 1] = 1 - smoothstep(0.55, 1, u);
        b[o + 2] = this.seed[i]!;
        b[o + 3] = k;
        n++;
      }
    }
    return n;
  }

  private flushBudgets(): void {
    const rng = this.rng;
    while (this.beadBudget >= 1) {
      this.beadBudget -= 1;
      const i = this.acquire(true);
      if (i < 0) { this.beadBudget = 0; break; }
      const t = rng();
      this.init(i, LensKind.Bead, rng() * this.aspect, rng() * 1.02 - 0.01,
        0.0038 + t * t * t * 0.015, 1.25 + rng() * 1.05);
      this.stretch[i] = 1 + rng() * 0.22;
      this.angle[i] = (rng() - 0.5) * 1.4;
    }
    while (this.sliderBudget >= 1 && this.sliders < MAX_SLIDERS) {
      this.sliderBudget -= 1;
      const i = this.acquire(true);
      if (i < 0) { this.sliderBudget = 0; break; }
      this.init(i, LensKind.Slider, (0.03 + rng() * 0.94) * this.aspect, rng() * 0.68,
        0.0155 + rng() * rng() * 0.018, 1.95 + rng() * 0.5);
      this.vy[i] = rng() * 0.08;
      this.stretch[i] = 1.12;
      this.stick[i] = rng() * 0.22;
      this.sliders++;
    }
  }

  private init(i: number, kind: number, x: number, y: number, radius: number, life: number): void {
    this.kind[i] = kind;
    this.x[i] = x;
    this.y[i] = y;
    this.lastX[i] = x;
    this.lastY[i] = y;
    this.vx[i] = 0;
    this.vy[i] = 0;
    this.radius[i] = radius;
    this.age[i] = 0;
    this.life[i] = Math.min(LENS_MAX_LIFE, life);
    this.seed[i] = this.rng();
    this.stretch[i] = 1;
    this.angle[i] = 0;
    this.stick[i] = 0;
  }

  /** Free slot index; when full, optionally recycles a trail element. -1 if none. */
  private acquire(steal: boolean): number {
    if (this.count < this.capacity) {
      for (let n = 0; n < this.capacity; n++) {
        const i = this.cursor;
        this.cursor = (this.cursor + 1) % this.capacity;
        if (this.kind[i] === LensKind.Free) {
          this.count++;
          return i;
        }
      }
    }
    if (!steal) return -1;
    for (let n = 0; n < this.capacity; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      const k = this.kind[i]!;
      if (k === LensKind.Streak || k === LensKind.TrailBead) return i;
    }
    return -1;
  }

  private release(i: number): void {
    if (this.kind[i] === LensKind.Slider) this.sliders--;
    this.kind[i] = LensKind.Free;
    this.count--;
  }

  private emitTrail(i: number, tx: number, ty: number, travelled: number): void {
    const rng = this.rng;
    const r = this.radius[i]!;
    // no trail outlives its runner by more than a moment, so the glass dries on schedule
    const limit = this.life[i]! - this.age[i]! + 0.35;
    const s = this.acquire(false);
    if (s >= 0) {
      const width = r * (0.46 + rng() * 0.14);
      this.init(s, LensKind.Streak, this.lastX[i]! + tx * 0.5, this.lastY[i]! + ty * 0.5, width,
        Math.min(limit, 0.55 + rng() * 0.55));
      this.stretch[s] = (travelled * 0.62 + width) / width;
      this.angle[s] = Math.atan2(-tx, ty);
    }
    if (rng() < 0.78) {
      const t = this.acquire(false);
      if (t >= 0) {
        const side = (rng() - 0.5) * r * 0.8;
        this.init(t, LensKind.TrailBead, this.lastX[i]! + side, this.lastY[i]! + (rng() - 0.5) * r,
          r * (0.17 + rng() * 0.24), Math.min(limit, 0.65 + rng() * 1.1));
        this.stretch[t] = 1 + rng() * 0.35;
        this.angle[t] = Math.atan2(-tx, ty);
      }
    }
    // The runner leaves water behind and eventually parks as an ordinary bead.
    const next = r * 0.982;
    this.radius[i] = next;
    if (next < 0.0095) {
      this.kind[i] = LensKind.Bead;
      this.sliders--;
      this.vx[i] = 0;
      this.vy[i] = 0;
      this.stretch[i] = 1.1;
    }
  }

  private absorbBeads(s: number): void {
    if (this.kind[s] !== LensKind.Slider) return;
    const sx = this.x[s]!;
    const sy = this.y[s]!;
    let r = this.radius[s]!;
    for (let i = 0; i < this.capacity; i++) {
      const k = this.kind[i]!;
      if (k !== LensKind.Bead && !(k === LensKind.TrailBead && this.age[i]! > 0.35)) continue;
      const rb = this.radius[i]!;
      const reach = r * 0.85 + rb * 0.6;
      const dx = this.x[i]! - sx;
      if (dx > reach || dx < -reach) continue;
      // only swallow water below or beside the runner, never its own fresh trail above
      const dy = this.y[i]! - sy;
      if (dy > reach || dy < -r * 0.35 || dx * dx + dy * dy > reach * reach) continue;
      r = Math.min(MAX_RADIUS, Math.sqrt(r * r + rb * rb * 0.65));
      this.radius[s] = r;
      this.vy[s] = this.vy[s]! + 0.025;
      this.stick[s] = 0;
      this.release(i);
    }
  }
}
