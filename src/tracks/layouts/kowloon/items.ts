/**
 * KOWLOON DELUGE: the ITEMS of the main loop (pickups, rings, hazards, obstacles, smashables, ramps, boosters, curtains, tunnels,
 * checkpoints, landing zones, the lap-3 monorail collapse and the pars). Plain data in, plain data out; the layout assembled in
 * layouts/kowloon.ts is all the simulation reads.
 *
 * HOW THE NUMBERS ARE WRITTEN. Every table row is `[real s, lane fraction, ...]`. A lane fraction is -1..1 across the room the item
 * has: u = f * (half width at s - margin - footprint), so a row says "left of the middle by half the room" and stays inside the
 * channel whatever main.ts later does to the width. The `s` are REAL main-loop arc length, the same numbers as landmarks.ts. u + is
 * right of travel, h is metres over the local water.
 *
 * RULES THE TESTS HOLD (tests/kowloon-layout.test.ts, tests/tracks-layout.test.ts):
 *  - nothing of the main loop stands inside a SECRET_SPOT, none of the three kinds of hazard in the grid (s 60-260), none in a soft
 *    landing zone, none within 60 m of a ramp;
 *  - obstacles stand toward the WALLS (lane 0.7 and out) and leave the middle open: AI and people drive the middle, the wall rows
 *    are the dressing and the trap for a boat that drifts (the same lesson the Synesthesia ride learned).
 */
import type {
  BoosterDef, CatastropheDef, CheckpointDef, CurtainDef, DestructibleDef, HazardDef, LandingZone, ObstacleDef, PickupDef, RampDef,
  RingDef, TrackLayout, TunnelDef,
} from '../../../core/types';
import {
  BOOSTER_SPOTS, CATASTROPHE, CHECKPOINT_SPOTS, CURTAIN_SPOTS, kowloonMainSpline, kowloonWorldAt, LANDING_ZONE_SPOTS, RAMP_SPOTS,
  SMASH_SPOTS, TUNNEL_SPOTS,
} from './landmarks';
import { createTrackSample, type TrackSample } from '../../../core/types';

const MAIN = 0;
const scratch: TrackSample = createTrackSample();
/** Half width of the main water at real distance s. */
export function hwAt(s: number): number {
  return kowloonMainSpline().sampleAt(MAIN, s, 0, scratch).halfWidth;
}
const r1 = (x: number): number => Math.round(x * 10) / 10;
/**
 * Lateral offset for lane fraction f at s: f = +1 puts an item of the given footprint (m, half its width) just inside the right
 * wall, -1 just inside the left wall, 0 on the centre line. `margin` is what the tests ask the wall to keep free (0.4).
 */
export function kowloonLane(s: number, f: number, footprint = 0, margin = 0.6): number {
  const room = Math.max(0, hwAt(s) - margin - footprint);
  return r1(Math.max(-1, Math.min(1, f)) * room);
}

// ───────────────────────────── pickups ─────────────────────────────

type PodKind = 'B' | 'C' | 'G';
const POD_KIND = { B: 'blue', C: 'crimson', G: 'gold' } as const;

/** [s, lane, kind, h?]. */
const POD_TABLE: ReadonlyArray<readonly [s: number, f: number, kind: PodKind, h?: number]> = [
  [180, 0.3, 'B'], [420, 0.4, 'B'], [600, -0.4, 'B'], [790, 0.3, 'B'], [940, -0.4, 'B'], [1120, 0.4, 'B'], [1400, 0.3, 'B'],
  [1650, -0.4, 'B'], [1850, 0.2, 'B'], [2100, -0.3, 'B'], [2300, 0.3, 'B'], [2700, 0, 'B'], [3000, 0.3, 'B'], [3300, -0.4, 'B'],
  [3500, 0.4, 'B'], [3900, 0, 'B'], [4200, -0.3, 'B'], [4500, 0.3, 'B'], [4700, -0.3, 'B'], [4950, 0.2, 'B'],
];

export function buildPickups(): PickupDef[] {
  return POD_TABLE.map(([s, f, k, h]): PickupDef => {
    const def: PickupDef = { branch: MAIN, s, u: kowloonLane(s, f, 1.5, 0.5), kind: POD_KIND[k] };
    if (h !== undefined) def.h = h;
    return def;
  });
}

// ───────────────────────────── rings, hazards, obstacles ─────────────────────────────

export function buildRings(): RingDef[] { return []; }
export function buildHazards(): HazardDef[] { return []; }
export function buildObstacles(): ObstacleDef[] {
  const out: ObstacleDef[] = [];
  // the monorail's two piers at the channel edges: they stand before and after the collapse
  for (const side of [-1, 1] as const) {
    out.push({ branch: MAIN, s: CATASTROPHE.pierS, u: kowloonLane(CATASTROPHE.pierS, side, 2.8, 0.6), radius: 2.8, height: 34, kind: 'pylon' });
  }
  // the wreckage: right of the centre line, after the railcar ramp, from the impact on (the left half of the canal stays open)
  out.push(
    { branch: MAIN, s: 4760, u: 18, radius: 5, height: 9, kind: 'wreck', catastrophe: CATASTROPHE.id },
    { branch: MAIN, s: 4800, u: 14, radius: 4.5, height: 7, kind: 'wreck', catastrophe: CATASTROPHE.id },
  );
  return out;
}

// ───────────────────────────── smashables ─────────────────────────────

export function buildDestructibles(): DestructibleDef[] {
  return SMASH_SPOTS.map((d): DestructibleDef => ({
    branch: MAIN, s: d.s, u: kowloonLane(d.s, d.f, d.width / 2, 0.8), width: d.width, height: d.height, depth: d.depth, kind: d.kind,
  }));
}

// ───────────────────────────── ramps, boosters, curtains, tunnels ─────────────────────────────

/** The main-loop ramps in layout order. */
export function buildRamps(): RampDef[] {
  return RAMP_SPOTS.map((r): RampDef => {
    const def: RampDef = { branch: MAIN, s: r.s, u: r.u, width: r.width, length: r.length, height: r.height, kind: r.kind };
    if (r.yawDeg !== undefined) def.yawDeg = r.yawDeg;
    if (r.catastrophe !== undefined) def.catastrophe = r.catastrophe;
    return def;
  });
}

export function buildBoosters(): BoosterDef[] {
  return BOOSTER_SPOTS.map((b): BoosterDef => ({ branch: MAIN, s0: b.s0, s1: b.s1, accel: b.accel, maxKt: b.maxKt, kind: b.kind }));
}

export function buildCurtains(): CurtainDef[] {
  return CURTAIN_SPOTS.map((c): CurtainDef => ({ branch: MAIN, s: c.s, u: 0, width: c.width, height: c.height, style: c.style }));
}

export function buildTunnels(): TunnelDef[] {
  return TUNNEL_SPOTS.map((t): TunnelDef => ({ branch: MAIN, s0: t.s0, s1: t.s1, height: t.height, kind: t.kind }));
}

// ───────────────────────────── checkpoints, landing zones ─────────────────────────────

export function buildCheckpoints(): CheckpointDef[] {
  return CHECKPOINT_SPOTS.map((c): CheckpointDef => ({ ...c }));
}

export function buildLandingZones(): LandingZone[] {
  return LANDING_ZONE_SPOTS.map((z): LandingZone => ({
    branch: MAIN, s0: z.s0, s1: z.s1, heavyFall: z.heavyFall, toleranceBonusDeg: z.toleranceBonusDeg,
  }));
}

// ───────────────────────────── the lap-3 monorail collapse ─────────────────────────────

/**
 * Wired like Ironvale's rail bridge: a bore racing UP the canal against the travel direction and a splash ring that spreads over
 * the S-bend. The ramp and the wreck obstacles that carry `catastrophe` stand only after the impact.
 */
export function buildCatastrophes(): CatastropheDef[] {
  const spline = kowloonMainSpline();
  const q = spline.sampleAt(MAIN, CATASTROPHE.splashS, 0, createTrackSample());
  const x = r1(q.cx);
  const y = r1(q.cy);
  const z = r1(q.cz);
  const dirX = Math.round(q.tx * 1000) / 1000;
  const dirZ = Math.round(q.tz * 1000) / 1000;
  return [{
    id: CATASTROPHE.id, name: CATASTROPHE.name, kind: 'bridge', triggerLap: CATASTROPHE.triggerLap, triggerS: CATASTROPHE.triggerS,
    impactDelay: CATASTROPHE.impactDelay, x, y, z, dirX, dirZ,
    waves: [
      { shape: 'bore', x, z, baseY: y, dirX: -dirX, dirZ: -dirZ, speed: 24, amplitude: 5.5, width: 12, halfSpan: 40, duration: 12, delay: 0.1 },
      { shape: 'ring', x, z, baseY: y, dirX: 0, dirZ: 0, speed: 20, amplitude: 3.2, width: 9, halfSpan: 140, duration: 9, delay: 0 },
    ],
  }];
}

// ───────────────────────────── pars ─────────────────────────────

/** Placeholder pars until the scripted driver runs of Phase C set them (see docs/tracks/kowloon-layout.md). */
export function kowloonPars(): TrackLayout['par'] {
  return { race: 200, slalom: [75, 83, 92], gauntlet: [80, 90, 101] };
}

/** Landmark helper re-exported for the scenery. */
export { kowloonWorldAt };
