/**
 * Layout authoring helpers (data-time only; physics and scenery never import this).
 *
 * A course is authored as a planar "turtle" path plus attribute envelopes keyed by planar distance:
 *
 *   const t = new Turtle(0, 0, 0);                 // x, z, heading in degrees (0 = toward -Z)
 *   t.straight(420).arc(150, 90).straight(300);    // +angle turns LEFT, -angle turns RIGHT
 *   const pts = toPoints(t.stations, { y: [[0, 0], [900, 8]], w: [[0, 45]], wall: [[0, 'hard']] });
 *
 * Planar distance is NOT identical to TrackSpline arc length (the spline adds the vertical component,
 * which matters on chutes). Build, then read the real distances with `controlDistances()` and nudge.
 */
import { DEG, lerp, smoothstep } from '../core/math';
import type { BranchDef, SplinePoint, WallKind } from '../core/types';
import { TrackSpline } from './TrackSpline';

/** [planar distance, value] pairs, sorted by distance. */
export type Keys = ReadonlyArray<readonly [number, number]>;

/** Eased (smoothstep) or linear interpolation between keys; holds the end values outside the range. */
export function ramp(keys: Keys, d: number, smooth = true): number {
  if (keys.length === 0) return 0;
  if (d <= keys[0]![0]) return keys[0]![1];
  const last = keys[keys.length - 1]!;
  if (d >= last[0]) return last[1];
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1]![0] <= d) i++;
  const a = keys[i]!;
  const b = keys[i + 1]!;
  const t = (d - a[0]) / (b[0] - a[0]);
  return lerp(a[1], b[1], smooth ? smoothstep(0, 1, t) : t);
}

export interface Station {
  d: number; // planar distance from the start of the path
  x: number;
  z: number;
  heading: number; // radians, 0 = -Z, positive = left
}

export class Turtle {
  x: number;
  z: number;
  heading: number; // radians
  distance = 0;
  readonly stations: Station[] = [];

  constructor(x: number, z: number, headingDeg: number) {
    this.x = x;
    this.z = z;
    this.heading = headingDeg * DEG;
    this.stations.push({ d: 0, x, z, heading: this.heading });
  }

  private push(): void {
    this.stations.push({ d: this.distance, x: this.x, z: this.z, heading: this.heading });
  }

  /** Straight run, sampled every ~step metres (the last station lands exactly at the end). */
  straight(len: number, step = 40): this {
    const n = Math.max(1, Math.round(len / step));
    const dl = len / n;
    for (let i = 0; i < n; i++) {
      this.x += -Math.sin(this.heading) * dl;
      this.z += -Math.cos(this.heading) * dl;
      this.distance += dl;
      this.push();
    }
    return this;
  }

  /** Circular arc. turnDeg > 0 turns left, < 0 turns right. Sampled finely enough for Catmull-Rom. */
  arc(radius: number, turnDeg: number, maxStep = 45): this {
    const total = Math.abs(turnDeg) * DEG;
    const length = radius * total;
    const n = Math.max(2, Math.ceil(length / Math.min(maxStep, radius * 0.4)));
    const dTheta = (Math.sign(turnDeg) * total) / n;
    const dl = length / n;
    for (let i = 0; i < n; i++) {
      // Advance along the chord at the mid-heading: exact for a circular arc.
      const mid = this.heading + dTheta / 2;
      const chord = 2 * radius * Math.sin(Math.abs(dTheta) / 2);
      this.x += -Math.sin(mid) * chord;
      this.z += -Math.cos(mid) * chord;
      this.heading += dTheta;
      this.distance += dl;
      this.push();
    }
    return this;
  }

  /** Offset of the current pose from the first station, in metres and degrees (0 = closed cleanly). */
  closureError(): { dx: number; dz: number; dHeadingDeg: number } {
    const a = this.stations[0]!;
    let dh = (this.heading - a.heading) / DEG;
    dh = ((((dh + 180) % 360) + 360) % 360) - 180;
    return { dx: this.x - a.x, dz: this.z - a.z, dHeadingDeg: dh };
  }
}

/** Pose along a station list at planar distance d (linear interpolation, heading unwrapped). */
export function poseAt(stations: readonly Station[], d: number): { x: number; z: number; heading: number } {
  const first = stations[0]!;
  const last = stations[stations.length - 1]!;
  if (d <= first.d) return { x: first.x, z: first.z, heading: first.heading };
  if (d >= last.d) return { x: last.x, z: last.z, heading: last.heading };
  let i = 0;
  while (i < stations.length - 2 && stations[i + 1]!.d <= d) i++;
  const a = stations[i]!;
  const b = stations[i + 1]!;
  const t = (d - a.d) / (b.d - a.d);
  return { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), heading: lerp(a.heading, b.heading, t) };
}

/** Right-hand unit vector for a heading. */
export const rightOf = (heading: number): { x: number; z: number } => ({
  x: Math.cos(heading), z: -Math.sin(heading),
});

export interface Envelope {
  y?: Keys; // base water elevation
  w?: Keys; // half width
  bank?: Keys; // degrees
  waves?: Keys;
  slope?: Keys;
  flow?: Keys;
  depth?: Keys;
  /** Step function: the wall kind holds from its key distance onward. */
  wall?: ReadonlyArray<readonly [number, WallKind]>;
  /** Interpolate keys linearly instead of with smoothstep easing. */
  linear?: boolean;
}

function wallAt(keys: Envelope['wall'], d: number): WallKind {
  let kind: WallKind = 'open';
  if (!keys) return kind;
  for (const [at, k] of keys) {
    if (at <= d) kind = k;
    else break;
  }
  return kind;
}

/**
 * Sample the envelopes at every station. For a closed loop pass closed=true: the final station (which
 * coincides with the first) is dropped so the spline wraps cleanly.
 */
export function toPoints(
  stations: readonly Station[], env: Envelope, opts: { closed?: boolean } = {},
): SplinePoint[] {
  const out: SplinePoint[] = [];
  const count = opts.closed ? stations.length - 1 : stations.length;
  const smooth = !env.linear;
  for (let i = 0; i < count; i++) {
    const st = stations[i]!;
    const p: SplinePoint = {
      x: Math.round(st.x * 100) / 100,
      y: Math.round(ramp(env.y ?? [[0, 0]], st.d, smooth) * 100) / 100,
      z: Math.round(st.z * 100) / 100,
      w: Math.round(ramp(env.w ?? [[0, 40]], st.d, smooth) * 100) / 100,
    };
    if (env.bank) p.bank = Math.round(ramp(env.bank, st.d, smooth) * 10) / 10;
    if (env.waves) p.waves = Math.round(ramp(env.waves, st.d, smooth) * 100) / 100;
    if (env.slope) p.slope = Math.round(ramp(env.slope, st.d, smooth) * 100) / 100;
    if (env.flow) p.flow = Math.round(ramp(env.flow, st.d, smooth) * 10) / 10;
    if (env.depth) p.depth = Math.round(ramp(env.depth, st.d, smooth) * 10) / 10;
    if (env.wall) p.wall = wallAt(env.wall, st.d);
    out.push(p);
  }
  return out;
}

/** Real spline distance of every control point of every branch, for calibrating sector boundaries. */
export function controlDistances(branches: readonly BranchDef[]): number[][] {
  const spline = new TrackSpline(branches);
  return branches.map((b, bi) => b.points.map((_, i) => spline.sAtControlPoint(bi, i)));
}
