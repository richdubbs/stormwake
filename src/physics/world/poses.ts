/**
 * World-space poses of every static course feature, computed once from the layout. Struct-of-arrays so the
 * per-tick broad phases are a handful of subtractions per feature.
 */
import { createTrackSample, type TrackLayout, type TrackPos } from '../../core/types';
import type { TrackSpline } from '../../tracks/TrackSpline';
import { PICKUP_DEFAULT_HEIGHT } from '../tuning';
import { BOAT_REACH } from './common';

export const GATE_THICKNESS = 1.6; // m along the track

export interface PointSet {
  n: number;
  x: Float64Array;
  z: Float64Array;
  /** Base water surface at the feature (banking included) plus TrackPos.h. */
  y: Float64Array;
}

/** Oriented boxes (gates, destructibles): vertical prisms aligned with the track tangent. */
export interface BoxSet extends PointSet {
  tx: Float64Array; tz: Float64Array; // horizontal unit tangent (along the track)
  rx: Float64Array; rz: Float64Array; // horizontal unit right (across)
  hAlong: Float64Array;
  hAcross: Float64Array;
  height: Float64Array;
  reach: Float64Array; // broad-phase radius against any hull
}

export interface PickupSet extends PointSet { kind: Uint8Array }
export interface ObstacleSet extends PointSet {
  radius: Float64Array;
  height: Float64Array;
  reach: Float64Array;
  /** Index into layout.catastrophes; -1 = always present; -2 = names an unknown catastrophe (never present). */
  catastrophe: Int16Array;
}
export interface HazardSet extends PointSet {
  kind: Uint8Array; // 0 mine, 1 drum, 2 debris
  lift: Float64Array; // TrackPos.h
  always: Uint8Array;
}

export interface WorldPoses {
  pickups: PickupSet;
  gates: BoxSet;
  destructibles: BoxSet;
  obstacles: ObstacleSet;
  hazards: HazardSet;
}

const pointSet = (n: number): PointSet => ({
  n, x: new Float64Array(n), z: new Float64Array(n), y: new Float64Array(n),
});

function place(spline: TrackSpline, set: PointSet, i: number, pos: TrackPos): void {
  const q = spline.sampleAt(pos.branch, pos.s, pos.u, createTrackSample());
  set.x[i] = q.cx + q.rx * pos.u;
  set.z[i] = q.cz + q.rz * pos.u;
  set.y[i] = q.y + (pos.h ?? 0);
}

function boxSet(
  spline: TrackSpline, items: readonly (TrackPos & { across: number; along: number; height: number })[],
): BoxSet {
  const n = items.length;
  const set: BoxSet = {
    ...pointSet(n),
    tx: new Float64Array(n), tz: new Float64Array(n), rx: new Float64Array(n), rz: new Float64Array(n),
    hAlong: new Float64Array(n), hAcross: new Float64Array(n), height: new Float64Array(n),
    reach: new Float64Array(n),
  };
  const q = createTrackSample();
  for (let i = 0; i < n; i++) {
    const it = items[i]!;
    place(spline, set, i, it);
    spline.sampleAt(it.branch, it.s, it.u, q);
    const h = Math.hypot(q.tx, q.tz) || 1;
    set.tx[i] = q.tx / h;
    set.tz[i] = q.tz / h;
    set.rx[i] = q.rx;
    set.rz[i] = q.rz;
    set.hAlong[i] = it.along / 2;
    set.hAcross[i] = it.across / 2;
    set.height[i] = it.height;
    set.reach[i] = Math.hypot(it.along / 2, it.across / 2) + BOAT_REACH;
  }
  return set;
}

export function buildPoses(layout: TrackLayout, spline: TrackSpline): WorldPoses {
  const pickups: PickupSet = { ...pointSet(layout.pickups.length), kind: new Uint8Array(layout.pickups.length) };
  layout.pickups.forEach((p, i) => {
    place(spline, pickups, i, { ...p, h: p.h ?? PICKUP_DEFAULT_HEIGHT });
    pickups.kind[i] = p.kind === 'blue' ? 0 : p.kind === 'crimson' ? 1 : 2;
  });

  const gates = boxSet(spline, layout.gates.map((g) => ({ ...g, across: g.width, along: GATE_THICKNESS })));
  const destructibles = boxSet(
    spline, layout.destructibles.map((d) => ({ ...d, across: d.width, along: d.depth })),
  );

  const nObs = layout.obstacles.length;
  const obstacles: ObstacleSet = {
    ...pointSet(nObs),
    radius: new Float64Array(nObs), height: new Float64Array(nObs), reach: new Float64Array(nObs),
    catastrophe: new Int16Array(nObs).fill(-1),
  };
  layout.obstacles.forEach((o, i) => {
    place(spline, obstacles, i, o);
    obstacles.radius[i] = o.radius;
    obstacles.height[i] = o.height;
    obstacles.reach[i] = o.radius + BOAT_REACH;
    if (o.catastrophe !== undefined) {
      const c = layout.catastrophes.findIndex((k) => k.id === o.catastrophe);
      obstacles.catastrophe[i] = c >= 0 ? c : -2;
    }
  });

  const nHaz = layout.hazards.length;
  const hazards: HazardSet = {
    ...pointSet(nHaz), kind: new Uint8Array(nHaz), lift: new Float64Array(nHaz), always: new Uint8Array(nHaz),
  };
  layout.hazards.forEach((h, i) => {
    place(spline, hazards, i, h);
    hazards.kind[i] = h.kind === 'mine' ? 0 : h.kind === 'drum' ? 1 : 2;
    hazards.lift[i] = h.h ?? 0;
    hazards.always[i] = h.always ? 1 : 0;
  });

  return { pickups, gates, destructibles, obstacles, hazards };
}
