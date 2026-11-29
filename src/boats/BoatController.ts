/**
 * Binds a simulation BoatState to its visual: interpolates the 120 Hz physics state to the render
 * time (prevPosition -> position by alpha) and feeds IBoatVisual.update. Zero allocations per frame.
 */
import * as THREE from 'three/webgpu';
import type { BoatVisualFrame, IBoatVisual } from '../core/contracts';
import { KT, MAX_FUEL, type BoatState } from '../core/types';

export class BoatController {
  /** Interpolated render transform (also applied to visual.root). */
  readonly renderPosition = new THREE.Vector3();
  readonly renderQuaternion = new THREE.Quaternion();
  private readonly frame: BoatVisualFrame = {
    dt: 0, time: 0, morph: 0, overdrive: false, fuel01: 1, wetness: 0, steer: 0, throttle: 0,
    airborne: false, speed01: 0,
  };
  private readonly invOverdriveSpeed: number;

  constructor(readonly state: BoatState, readonly visual: IBoatVisual) {
    this.invOverdriveSpeed = 1 / Math.max(1e-3, state.spec.overdriveKt * KT);
    this.renderPosition.copy(state.position);
    this.renderQuaternion.copy(state.quaternion);
    this.apply();
  }

  /** alpha = fraction of the fixed step elapsed since the last physics tick; dt = frame time; time = clock. */
  sync(alpha: number, dt: number, time: number): void {
    const s = this.state;
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    this.renderPosition.lerpVectors(s.prevPosition, s.position, a);
    this.renderQuaternion.slerpQuaternions(s.prevQuaternion, s.quaternion, a);
    this.apply();
    const f = this.frame;
    f.dt = dt;
    f.time = time;
    f.morph = s.morph;
    f.overdrive = s.overdrive;
    f.fuel01 = s.fuel / MAX_FUEL;
    f.wetness = s.wetness;
    f.steer = s.steer;
    f.throttle = s.throttle;
    f.airborne = s.airborne;
    f.speed01 = Math.min(1, Math.max(0, s.speed * this.invOverdriveSpeed));
    this.visual.update(f);
  }

  private apply(): void {
    const r = this.visual.root;
    r.position.copy(this.renderPosition);
    r.quaternion.copy(this.renderQuaternion);
  }
}
