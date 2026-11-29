/**
 * Trauma-driven camera shake ("Perlin camera trauma", spec 8.2).
 *
 *  - trauma 0..1 decays linearly at ~1.4/s; shake amplitude = trauma^2.
 *  - six independent layered-noise channels: translation (camera-local, up to ~8 cm) and rotation
 *    (up to ~1.5 deg).
 *  - punch: very fast decaying (45 ms) amplitude burst used by Aegis impacts.
 *  - kick: decaying offsets (world-space for impacts, camera-local for landing dips).
 *
 * Plain numbers only, no allocations. The outputs are written to fields; the rig adds them to the
 * final pose after its springs, so the shake can never feed back into the camera motion.
 */
import { fbm3 } from './noise';
import { CAMERA } from './tuning';

const S = CAMERA.shake;
const ROT_MAX = (S.rotationMaxDeg * Math.PI) / 180;

export class TraumaShake {
  trauma = 0;
  punch = 0;

  /** Camera-local translation, metres (noise). */
  tx = 0; ty = 0; tz = 0;
  /** Camera-local rotation: pitch, yaw, roll in radians (noise). */
  rx = 0; ry = 0; rz = 0;
  /** World-space kick offset, metres (decays with kickTau). */
  kickX = 0; kickY = 0; kickZ = 0;
  /** Camera-local dip, metres (decays with kickLocalTau). */
  dipX = 0; dipY = 0; dipZ = 0;

  private clock = 0;

  addTrauma(amount: number): void {
    if (amount > 0 && Number.isFinite(amount)) this.trauma = Math.min(1, this.trauma + amount);
  }

  addPunch(amount: number): void {
    if (amount > 0 && Number.isFinite(amount)) this.punch = Math.min(1, this.punch + amount);
  }

  addKickWorld(x: number, y: number, z: number): void {
    if (Number.isFinite(x + y + z)) {
      this.kickX += x;
      this.kickY += y;
      this.kickZ += z;
    }
  }

  addKickLocal(x: number, y: number, z: number): void {
    if (Number.isFinite(x + y + z)) {
      this.dipX += x;
      this.dipY += y;
      this.dipZ += z;
    }
  }

  /** Advance by dt (<= 0 changes nothing). gain scales the amplitude per camera mode. */
  update(dt: number, gain: number): void {
    if (!(dt > 0)) return;
    this.clock += dt;
    this.trauma = Math.max(0, this.trauma - S.traumaDecay * dt);
    this.punch *= Math.exp(-dt / S.punchTau);
    if (this.punch < 1e-4) this.punch = 0;
    const kd = Math.exp(-dt / S.kickTau);
    this.kickX *= kd; this.kickY *= kd; this.kickZ *= kd;
    const dd = Math.exp(-dt / S.kickLocalTau);
    this.dipX *= dd; this.dipY *= dd; this.dipZ *= dd;

    const amp = Math.min(1, this.trauma * this.trauma + this.punch) * gain;
    if (amp <= 1e-6) {
      this.tx = this.ty = this.tz = this.rx = this.ry = this.rz = 0;
      return;
    }
    const tf = this.clock * S.translationFreq;
    const rf = this.clock * S.rotationFreq;
    const tm = amp * S.translationMax;
    const rm = amp * ROT_MAX;
    this.tx = tm * fbm3(tf, 1);
    this.ty = tm * fbm3(tf, 2);
    this.tz = tm * 0.5 * fbm3(tf, 3);
    this.rx = rm * fbm3(rf, 4);
    this.ry = rm * fbm3(rf, 5);
    this.rz = rm * 0.7 * fbm3(rf, 6);
  }

  reset(): void {
    this.trauma = 0;
    this.punch = 0;
    this.tx = this.ty = this.tz = this.rx = this.ry = this.rz = 0;
    this.kickX = this.kickY = this.kickZ = 0;
    this.dipX = this.dipY = this.dipZ = 0;
  }
}
