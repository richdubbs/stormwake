/**
 * World-space poses of every static course feature, computed once from the layout. Struct-of-arrays so the
 * per-tick broad phases are a handful of subtractions per feature.
 */
import { createTrackSample, type RampDef, type TrackLayout, type TrackPos } from '../../core/types';
import { createRampPose } from '../../tracks/ramps';
import { swellScale } from '../../water/AnalyticalWaves';
import type { TrackSpline } from '../../tracks/TrackSpline';
import { PICKUP_DEFAULT_HEIGHT } from '../tuning';
import { BOAT_REACH } from './common';

export const GATE_THICKNESS = 1.6; // m along the track
/** Ramps at least this tall (the barge hulls) have solid sides; lower ones are open wedges. */
export const SOLID_RAMP_HEIGHT = 5; // m
/**
 * On a 'planar' course (TrackLayout.rampLaunch) wedges from this height up have solid sides too: the hull probes ignore a
 * deck 1.6 m or more above them, so a boat that came in over a taller flank went on underneath the ramp.
 */
export const PLANAR_SOLID_RAMP_HEIGHT = 1.6; // m

/** The ramps of a layout whose sides are solid, in layout order. */
export function solidRampDefs(layout: TrackLayout): RampDef[] {
  const min = layout.rampLaunch === 'planar' ? PLANAR_SOLID_RAMP_HEIGHT : SOLID_RAMP_HEIGHT;
  return layout.ramps.filter((r) => r.height >= min);
}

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

export interface PickupSet extends PointSet {
  kind: Uint8Array;
  /** The two inputs of WaterField.floatOffset(): the canisters ride the waves (y stays the authored anchor). */
  waveScale: Float64Array;
  mainS: Float64Array; // -1 on a side branch (no beat swell there)
}
export interface ObstacleSet extends PointSet {
  radius: Float64Array;
  height: Float64Array;
  reach: Float64Array;
  /** Index into layout.catastrophes; -1 = always present; -2 = names an unknown catastrophe (never present). */
  catastrophe: Int16Array;
}
/** Ramps with solid sides (solidRampDefs): x/y/z is the centre of the wedge at its base. */
export interface SolidRampSet extends PointSet {
  fx: Float64Array; fz: Float64Array; // unit horizontal direction up the ramp
  rx: Float64Array; rz: Float64Array; // unit horizontal right
  hLength: Float64Array;
  hWidth: Float64Array;
  height: Float64Array;
  reach: Float64Array;
  /** As ObstacleSet.catastrophe. */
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
  solidRamps: SolidRampSet;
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

function solidRampSet(layout: TrackLayout, spline: TrackSpline): SolidRampSet {
  const defs = solidRampDefs(layout);
  const n = defs.length;
  const set: SolidRampSet = {
    ...pointSet(n),
    fx: new Float64Array(n), fz: new Float64Array(n), rx: new Float64Array(n), rz: new Float64Array(n),
    hLength: new Float64Array(n), hWidth: new Float64Array(n), height: new Float64Array(n),
    reach: new Float64Array(n), catastrophe: new Int16Array(n).fill(-1),
  };
  defs.forEach((def, i) => {
    const r = createRampPose(def, spline);
    set.x[i] = r.x;
    set.y[i] = r.y;
    set.z[i] = r.z;
    set.fx[i] = r.fx;
    set.fz[i] = r.fz;
    set.rx[i] = r.rx;
    set.rz[i] = r.rz;
    set.hLength[i] = def.length / 2;
    set.hWidth[i] = def.width / 2;
    set.height[i] = def.height;
    set.reach[i] = Math.hypot(def.length / 2, def.width / 2) + BOAT_REACH;
    if (def.catastrophe !== undefined) {
      const c = layout.catastrophes.findIndex((k) => k.id === def.catastrophe);
      set.catastrophe[i] = c >= 0 ? c : -2;
    }
  });
  return set;
}

export function buildPoses(layout: TrackLayout, spline: TrackSpline): WorldPoses {
  const nPick = layout.pickups.length;
  const pickups: PickupSet = {
    ...pointSet(nPick), kind: new Uint8Array(nPick), waveScale: new Float64Array(nPick), mainS: new Float64Array(nPick),
  };
  const at = createTrackSample();
  layout.pickups.forEach((p, i) => {
    place(spline, pickups, i, { ...p, h: p.h ?? PICKUP_DEFAULT_HEIGHT });
    pickups.kind[i] = p.kind === 'blue' ? 0 : p.kind === 'crimson' ? 1 : 2;
    spline.sampleAt(p.branch, p.s, p.u, at);
    pickups.waveScale[i] = swellScale(at.waves, at.slope);
    pickups.mainS[i] = p.branch === 0 ? at.mainS : -1;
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

  return { pickups, gates, destructibles, obstacles, hazards, solidRamps: solidRampSet(layout, spline) };
}
