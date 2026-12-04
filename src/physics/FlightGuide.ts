/**
 * The flight guide of a 'planar' course (TrackLayout.rampLaunch). Those ramps have no launch ceiling, so a boat at 100 to
 * 170 kt flies 60 to 300 m, farther than most of their channels run straight: it met a wall or a pier in mid-air, or came
 * down pointing at one with no water left to turn in. While a hull is in a flight that started on a ramp, and its path,
 * carried on from here (with a run-out after the touchdown), would meet a wall or a standing obstacle, the whole hull
 * (velocity, heading and spin) is turned about the vertical away from it, no harder than FLIGHT_GUIDE_ACCEL across the
 * path (more under Overdrive, whose aero morph is out). Speed and height are untouched, and a flight whose path stays clear
 * is not touched at all. Smashable props, mines, gates, other boats and an open doorway are not walls to it.
 *
 * The same for the player and for rivals. The jump goes on through a brief touch (the edge of a roof deck, a skip on a
 * crest): only FLIGHT_GUIDE_TOUCH seconds on the water end it. A jump off a hidden route's feeder ramp is bound for that
 * route (flying out of the channel it starts in is the point of it): until the hull is on the route, only that route's
 * walls count and no obstacle does. Where only a Surge Vault reaches the route (SecretDef.feederNeedsVault), a flight
 * without one is guided like any other.
 *
 * Allocation free.
 */
import { GRAVITY, createTrackSample, type TrackCursor, type TrackLayout } from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';
import type { BoatDyn, SimContext } from './internal';
import {
  FLIGHT_GUIDE_ACCEL, FLIGHT_GUIDE_ACCEL_OVERDRIVE, FLIGHT_GUIDE_CLEAR, FLIGHT_GUIDE_HORIZONS, FLIGHT_GUIDE_MARGIN,
  FLIGHT_GUIDE_MIN_SPEED, FLIGHT_GUIDE_RUNOUT,
} from './tuning';

/** What the guide needs to know about a course, worked out once. */
export interface FlightGuideData {
  /** Per ramp: the branch of the hidden route it feeds, -1 none. */
  readonly feeds: Int8Array;
  /** Per ramp: 1 when only a Surge Vault off it reaches that route. */
  readonly vaultFeed: Uint8Array;
  /** The obstacles: centre, base height, radius, height and catastrophe index (-1 always there, -2 never). */
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  readonly radius: Float64Array;
  readonly height: Float64Array;
  readonly catastrophe: Int16Array;
  /** Unit vector from an obstacle that stands against a wall to the open water beside it; (0, 0) for a free-standing one. */
  readonly openX: Float64Array;
  readonly openZ: Float64Array;
}

const ahead = createTrackSample();
const cursor: TrackCursor = { branch: 0, s: 0, mainS: 0 };

export function createFlightGuide(layout: TrackLayout, spline: TrackSpline): FlightGuideData {
  const feeds = new Int8Array(layout.ramps.length).fill(-1);
  const vaultFeed = new Uint8Array(layout.ramps.length);
  layout.branches.forEach((b, i) => {
    for (const ramp of b.secret?.feederRamps ?? []) {
      feeds[ramp] = i;
      vaultFeed[ramp] = b.secret?.feederNeedsVault ? 1 : 0;
    }
  });
  const list = layout.rampLaunch === 'planar' ? layout.obstacles : [];
  const n = list.length;
  const data: FlightGuideData = {
    feeds, vaultFeed, x: new Float64Array(n), z: new Float64Array(n), y: new Float64Array(n), radius: new Float64Array(n),
    height: new Float64Array(n), catastrophe: new Int16Array(n).fill(-1), openX: new Float64Array(n), openZ: new Float64Array(n),
  };
  const q = createTrackSample();
  list.forEach((o, i) => {
    spline.sampleAt(o.branch, o.s, o.u, q);
    data.x[i] = q.cx + q.rx * o.u;
    data.z[i] = q.cz + q.rz * o.u;
    data.y[i] = q.y + (o.h ?? 0);
    data.radius[i] = o.radius;
    data.height[i] = o.height;
    // no room for a hull between it and the wall: it is passed on the channel side
    if (q.halfWidth - Math.abs(o.u) - o.radius < 2 * FLIGHT_GUIDE_CLEAR) {
      data.openX[i] = o.u > 0 ? -q.rx : q.rx;
      data.openZ[i] = o.u > 0 ? -q.rz : q.rz;
    }
    if (o.catastrophe) {
      const c = layout.catastrophes.findIndex((x) => x.id === o.catastrophe);
      data.catastrophe[i] = c < 0 ? -2 : c;
    }
  });
  return data;
}

/**
 * The angle (rad about +Y) to turn the hull by in this tick, 0 when its path needs no help. (vx, vy, vz) is the velocity
 * the tick has arrived at.
 */
export function flightGuideTurn(ctx: SimContext, d: BoatDyn, vx: number, vy: number, vz: number, dt: number): number {
  const g = ctx.guide;
  const s = d.state;
  const ramp = d.rampFrom;
  // on the way from a feeder ramp to its hidden route (-1: an ordinary flight, or the route reached)
  const target = g.feeds[ramp] ?? -1;
  const bound = target >= 0 && s.sample.branch !== target && (g.vaultFeed[ramp] === 0 || d.vaultFlight) ? target : -1;
  const speed = Math.hypot(vx, vz);
  if (speed < FLIGHT_GUIDE_MIN_SPEED) return 0;
  const p = s.position;
  const rival = !s.isPlayer || s.aiDriven === true;
  cursor.branch = s.cursor.branch;
  cursor.s = s.cursor.s;
  cursor.mainS = s.cursor.mainS;

  // The hardest pull anything on the path ahead asks for (m/s^2), signed: + turns the velocity toward (vz, -vx).
  let pull = 0;
  let down = Infinity; // when the path ahead first meets the water, s
  let last = 0; // how far ahead (s) the path was read
  let surface = s.sample.y;
  for (let i = 0; i < FLIGHT_GUIDE_HORIZONS.length; i++) {
    const t = FLIGHT_GUIDE_HORIZONS[i]!;
    if (t > down + FLIGHT_GUIDE_RUNOUT) break;
    last = t;
    const x = p.x + vx * t;
    const z = p.z + vz * t;
    const y = p.y + vy * t - 0.5 * GRAVITY * t * t;
    const high = y > surface ? y : surface;
    const q = ctx.projector.project(x, high, z, cursor, ahead, rival);
    surface = q.y;
    if (down === Infinity && y <= q.y + 0.3) down = t;
    if (q.wall === 'open' || (bound >= 0 && q.branch !== bound)) continue;
    const u = (x - q.cx) * q.rx + (z - q.cz) * q.rz;
    const over = Math.abs(u) - (q.halfWidth - Math.min(FLIGHT_GUIDE_MARGIN, 0.3 * q.halfWidth));
    if (over <= 0) continue;
    const need = (2 * over) / (t * t);
    if (need <= Math.abs(pull)) continue;
    const side = u > 0 ? 1 : -1;
    // the way out of an open doorway is not a wall
    if (ctx.spline.hasDoorways && ctx.spline.doorwayOpen(q.branch, q.s, side, x, high, z, ctx.projector.hidden, rival)) continue;
    // away from that wall: inward is -side * (rx, rz)
    pull = -side * (vz * q.rx - vx * q.rz) >= 0 ? need : -need;
  }

  // Standing obstacles: the path over the water is a straight line, so each one's closest approach is exact.
  const world = ctx.world;
  for (let i = 0; i < g.radius.length && bound < 0; i++) {
    const ox = g.x[i]! - p.x;
    const oz = g.z[i]! - p.z;
    const t = (ox * vx + oz * vz) / (speed * speed);
    if (t <= 0 || t > last) continue;
    const beside = (ox * vz - oz * vx) / speed; // + the obstacle lies toward (vz, -vx)
    const clear = g.radius[i]! + FLIGHT_GUIDE_CLEAR;
    if (beside >= clear || beside <= -clear) continue;
    const c = g.catastrophe[i]!;
    if (c !== -1 && (c < 0 || world.catastrophes[c]!.phase !== 2)) continue;
    const at = p.y + vy * t - 0.5 * GRAVITY * t * t;
    if (at > g.y[i]! + g.height[i]! + 1) continue; // the flight passes over it
    // the way round: the open side of an obstacle against a wall, else the side the path is already nearer to
    const open = (g.openX[i]! * vz - g.openZ[i]! * vx) / speed;
    const way = open > 0 ? 1 : open < 0 ? -1 : beside >= 0 ? -1 : 1;
    const shift = beside + way * clear; // how far the path has to move toward (vz, -vx)
    const need = (2 * shift) / Math.max(t * t, 0.04);
    if (Math.abs(need) > Math.abs(pull)) pull = need;
  }

  if (pull === 0) return 0;
  const limit = s.overdrive ? FLIGHT_GUIDE_ACCEL_OVERDRIVE : FLIGHT_GUIDE_ACCEL;
  return (Math.max(-limit, Math.min(limit, pull)) * dt) / speed;
}
