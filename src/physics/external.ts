/**
 * The tick of a boat that another machine owns (multiplayer). Its ExternalDriver writes pose, velocity, replicated
 * state, track sample, basis and water height in place of the input, hull and world hooks; after the contacts, this
 * derives the same things finalizeBoat derives, but never touches what the owner replicates (rpm, wetness, slam).
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../core/math';
import type { BoatDyn, SimContext } from './internal';

const euler = new THREE.Euler();

export function finalizeExternal(ctx: SimContext, d: BoatDyn, dt: number): void {
  const s = d.state;
  d.refreshBasis();
  euler.setFromQuaternion(s.quaternion, 'YXZ');
  s.yaw = euler.y;
  s.pitch = euler.x;
  s.roll = euler.z;
  const v = s.velocity;
  s.speed = Math.sqrt(v.x * v.x + v.z * v.z);
  s.forwardSpeed = v.x * d.fx + v.y * d.fy + v.z * d.fz;
  s.overspeed = s.speed > d.hull.baseSpeed * 1.01;
  if (s.wallContact > 0) s.wallContact = Math.max(0, s.wallContact - dt);

  // The same Kelvin wake stamp as BoatPhysics.finalizeBoat: keep the two alike.
  if (!d.ghost && !s.airborne && s.speed > 6 && !s.frozen) {
    const hl = Math.sqrt(d.fx * d.fx + d.fz * d.fz) || 1;
    const strength = clamp(d.hull.mass / 2300, 0.7, 1.45) * (s.overdrive ? 1.15 : 1);
    ctx.water.recordWake(
      d.id, s.position.x, d.waterY, s.position.z, d.fx / hl, d.fz / hl, s.speed, d.spec.beam, strength, ctx.time,
    );
  }
}
