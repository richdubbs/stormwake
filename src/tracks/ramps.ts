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

/**
 * How deep (m) a 'planar' deck's plane is carried on under the water behind the foot (see TrackLayout.rampLaunch). A
 * wave trough in front of a ramp is at most about this deep, and where the plane is below the water it does nothing, so
 * a hull coming up to the ramp finds the deck at the water's own height whatever the wave phase.
 */
export const RAMP_FOOT_SINK = 1.6;
/** Longest run-on (m) behind the foot, for very gentle or fallen (beat) decks. */
export const RAMP_FOOT_MAX = 30;

/** Metres by which the plane of a 'planar' deck runs on behind its foot (0 when the lip height is not above 0). */
export function rampFootRunOn(pose: RampPose): number {
  const slope = pose.height / pose.def.length;
  return slope > 1e-3 ? Math.min(RAMP_FOOT_MAX, RAMP_FOOT_SINK / slope) : 0;
}

/**
 * World height of the ramp's top surface under (x,z), or -Infinity when outside its footprint. `runOn` carries the plane
 * of the deck on that many metres behind the foot, where it dips below the water (rampFootRunOn).
 */
export function rampSurfaceHeight(pose: RampPose, x: number, z: number, runOn = 0): number {
  const dx = x - pose.x;
  const dz = z - pose.z;
  const along = dx * pose.fx + dz * pose.fz;
  const across = dx * pose.rx + dz * pose.rz;
  const { length, width } = pose.def;
  if (along > length / 2 || along < -length / 2 - runOn || Math.abs(across) > width / 2) return -Infinity;
  return pose.y + pose.height * (along / length + 0.5);
}
