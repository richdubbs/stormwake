/**
 * Lightning director: schedules sheet-lightning discharges every 8-16 s on lightning tracks and
 * produces the multi-stroke flash envelope that the pipeline feeds to the sky dome, the sun
 * rig (temporary shadow-casting direction), the fog and `IRendererPipeline.flash()`.
 *
 * Pure logic (no GPU): unit tested in tests/pipeline.test.ts. Zero allocations after construction.
 */
import * as THREE from 'three/webgpu';
import { createRng, DEG, wrapAngle } from '../core/math';
import { FLASH_ATTACK_S, FLASH_MIN_ONSET_SPACING_S, FLASH_RELEASE_S } from '../core/flashSafety';

const MAX_STROKES = 6;

export class LightningDirector {
  /** Unit vector from the scene TOWARD the current discharge (valid during and after a strike). */
  readonly direction = new THREE.Vector3(0.35, 0.6, -0.72).normalize();
  /** Peak strength of the current / last strike, 0.55..1. */
  strength = 0;
  /** Random seed for the forked bolt drawn by the sky dome. */
  boltSeed = 0.37;
  /** Whether this strike also shows a visible cloud-to-ground bolt. */
  boltVisible = false;
  /** Discharge azimuth, radians, three.js spherical theta (x = sin, z = cos). */
  azimuth = Math.PI;
  /** Camera heading used to bias strikes into view. Same convention as azimuth. */
  viewAzimuth = Math.PI;

  private readonly rng: () => number;
  private enabled = false;
  /** Flash-safe discharges: a soft attack, one or two strokes and every onset at least FLASH_MIN_ONSET_SPACING_S apart. */
  private safe = false;
  private timer = Infinity;
  private age = -1;
  private value = 0;
  private gain = 1;
  private strokeCount = 0;
  private lastStrokeAt = 0;
  private readonly strokeAt = new Float64Array(MAX_STROKES);
  private readonly strokeAmp = new Float64Array(MAX_STROKES);
  private readonly strokeTau = new Float64Array(MAX_STROKES);

  constructor(
    seed = 90210,
    private readonly minInterval = 8,
    private readonly maxInterval = 16,
  ) {
    this.rng = createRng(seed);
  }

  /** Current flash intensity, 0..1. */
  get envelope(): number { return this.value * this.gain; }
  get isEnabled(): boolean { return this.enabled; }
  /** Seconds until the next scheduled strike (Infinity when disabled). */
  get timeToNext(): number { return this.timer; }

  setSafe(on: boolean): void { this.safe = on; }

  /** How bright the flashes of this course are, 0..1 of a full discharge (1 by default); timing is unchanged. */
  setGain(gain: number): void { this.gain = Math.min(1, Math.max(0, gain)); }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      this.timer = 3 + this.rng() * 4; // the first strike arrives early so the storm reads at once
    } else {
      this.timer = Infinity;
      this.age = -1;
      this.value = 0;
    }
  }

  /** Start a discharge now (scripted beats, e.g. bursting out of the intake tunnel). */
  trigger(strength?: number, azimuth?: number): void {
    const rng = this.rng;
    this.strength = strength ?? 0.65 + rng() * 0.35;
    // 70% of strikes land inside the player's view cone so the show is actually seen.
    this.azimuth = azimuth ?? (rng() < 0.7
      ? this.viewAzimuth + (rng() - 0.5) * 110 * DEG
      : rng() * Math.PI * 2);
    this.azimuth = wrapAngle(this.azimuth);
    const elevation = (26 + rng() * 28) * DEG;
    const ce = Math.cos(elevation);
    this.direction.set(Math.sin(this.azimuth) * ce, Math.sin(elevation), Math.cos(this.azimuth) * ce);
    this.boltSeed = rng();
    this.boltVisible = this.strength > 0.8 || rng() < 0.45;

    // A real discharge is a leader stroke followed by a few return strokes. The flash-safe form is a leader and at most one
    // return stroke, the onsets more than the strobe spacing apart, each a soft swell and a slow fall.
    this.strokeCount = this.safe ? 1 + Math.floor(rng() * 2) : 2 + Math.floor(rng() * 3);
    let t = 0;
    for (let i = 0; i < this.strokeCount; i++) {
      this.strokeAt[i] = t;
      if (this.safe) {
        this.strokeAmp[i] = this.strength * (i === 0 ? 1 : 0.55 + rng() * 0.3);
        this.strokeTau[i] = FLASH_RELEASE_S * (0.9 + rng() * 0.3);
        this.lastStrokeAt = t;
        t += FLASH_MIN_ONSET_SPACING_S * 1.2 + rng() * 0.25;
        continue;
      }
      this.strokeAmp[i] = this.strength * (i === 1 ? 1 : 0.45 + rng() * 0.5);
      this.strokeTau[i] = 0.035 + rng() * 0.07 + (i === this.strokeCount - 1 ? 0.07 : 0);
      this.lastStrokeAt = t;
      t += 0.07 + rng() * 0.12;
    }
    this.age = 0;
    this.value = this.evaluate(0);
    if (this.enabled) this.timer = this.minInterval + rng() * (this.maxInterval - this.minInterval);
  }

  /** Advance time. Returns true on the update in which a scheduled strike begins. */
  update(dt: number): boolean {
    let started = false;
    if (this.age >= 0) {
      this.age += dt;
      this.value = this.evaluate(this.age);
      if (this.age > this.lastStrokeAt + 1.1) {
        this.age = -1;
        this.value = 0;
      }
    }
    if (this.enabled) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.trigger();
        started = true;
      }
    }
    return started;
  }

  private evaluate(age: number): number {
    let v = 0;
    for (let i = 0; i < this.strokeCount; i++) {
      const u = age - this.strokeAt[i]!;
      if (u < 0) continue;
      const rise = this.safe ? FLASH_ATTACK_S : 0.012;
      const x = u < rise ? u / rise : 1;
      const swell = this.safe ? x * x * (3 - 2 * x) : 0.55 + 0.45 * x;
      const s = this.strokeAmp[i]! * (u < rise ? swell : Math.exp(-(u - rise) / this.strokeTau[i]!));
      if (s > v) v = s;
    }
    // faint afterglow in the cloud deck (it swells with the stroke in the flash-safe form: no step at the onset)
    v += this.strength * 0.14 * Math.exp(-age / 0.32) * (this.safe ? Math.min(1, age / FLASH_ATTACK_S) : 1);
    return v > 1 ? 1 : v < 0.004 ? 0 : v;
  }
}
