/**
 * Ramp geometry shared by physics (solid surface) and scenery (visual mesh).
 * A ramp is a wedge: it starts at water level at its approach end and rises linearly to `height`
 * at its lip. Pose: centre at (branch, s, u); TrackPos.h lifts the whole wedge.
 */
import { DEG } from '../core/math';
import { createTrackSample, type RampDef } from '../core/types';
import type { TrackSpline } from './TrackSpline';

export interface RampPose {
  def: RampDef;
  x: number; y: number; z: number; // centre, y = base of the wedge
  fx: number; fz: number; // unit horizontal direction up the ramp
  rx: number; rz: number; // unit horizontal right
  /**
   * Live lip height, m. Starts at def.height; the simulation rewrites it each tick for bass ramps (def.beat).
   * Each simulation owns its poses, and the shared def is never mutated.
   */
  height: number;
}

export function createRampPose(def: RampDef, spline: TrackSpline): RampPose {
  const q = spline.sampleAt(def.branch, def.s, def.u, createTrackSample());
  const h = Math.hypot(q.tx, q.tz) || 1;
  const a = -(def.yawDeg ?? 0) * DEG; // positive yawDeg turns toward the right
  const bx = q.tx / h;
  const bz = q.tz / h;
  const fx = bx * Math.cos(a) + bz * Math.sin(a);
  const fz = -bx * Math.sin(a) + bz * Math.cos(a);
  return {
    def, x: q.cx + q.rx * def.u, y: q.y + (def.h ?? 0), z: q.cz + q.rz * def.u,
    fx, fz, rx: -fz, rz: fx,
    height: def.height,
  };
}

/** World height of the ramp's top surface under (x,z), or -Infinity when outside its footprint. */
export function rampSurfaceHeight(pose: RampPose, x: number, z: number): number {
  const dx = x - pose.x;
  const dz = z - pose.z;
  const along = dx * pose.fx + dz * pose.fz;
  const across = dx * pose.rx + dz * pose.rz;
  const { length, width } = pose.def;
  if (Math.abs(along) > length / 2 || Math.abs(across) > width / 2) return -Infinity;
  return pose.y + pose.height * (along / length + 0.5);
}
