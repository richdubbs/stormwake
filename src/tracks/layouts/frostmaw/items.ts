/**
 * FROSTMAW FJORD: the ITEMS of the main loop (pickups, rings, hazards, obstacles, destructibles, ramps, boosters, curtains, the
 * cavern tunnel, checkpoints, landing zones, the lap-2 calving and the pars). Plain data in, plain data out: the simulation
 * reads only what these functions return, through the layout assembled in layouts/frostmaw.ts. The hidden routes' own items
 * are routes.ts's.
 *
 * HOW THE NUMBERS ARE WRITTEN. Every table row is `[real s, lane fraction, ...]`. A lane fraction is -1..1 across the room the
 * item has: u = f * (half width at s - margin - footprint), so a row says "left of the middle by half the room" and stays
 * inside the channel whatever main.ts later does to the width. The `s` are REAL main-loop arc length, the same numbers as
 * landmarks.ts. u + is right of travel (the outside of the lap's left corners), h is metres over the local water.
 *
 * RULES THE TABLES KEEP (tests/frostmaw-layout.test.ts holds them):
 *  - no hazard or obstacle in the start grid (s 60-260), in a soft landing zone, inside the cavern tunnel or within 60 m of a
 *    ramp; none stands inside a doorway window on the doorway's own side;
 *  - nothing solid in the middle of the line in the cavern (the spiral is R90 at 100 kt; the AI crawls round anything there);
 *  - the aerial rings hang where a boat is: over the ramps' flights (peak 5 m) and over the terrace drops and the glacier
 *    apex (a 6.5 m ring of radius 8 is still caught from the water);
 *  - the main loop carries 28 rings; the routes may add up to 8 (the layout rule is 28-36 in all).
 */
import {
  createTrackSample,
  type BoosterDef, type CatastropheDef, type CheckpointDef, type CurtainDef, type DestructibleDef, type HazardDef,
  type LandingZone, type ObstacleDef, type PickupDef, type RampDef, type RingDef, type TrackLayout, type TrackSample, type TunnelDef,
} from '../../../core/types';
import {
  FROST_BOOSTERS, FROST_CATASTROPHE, FROST_CHECKPOINT_S, FROST_CURTAINS, FROST_DESTRUCTIBLES, FROST_LANDING_ZONES, FROST_RAMPS,
  FROST_TUNNELS, frostMainSpline, frostSplashPoint,
} from './landmarks';

const MAIN = 0;
const scratch: TrackSample = createTrackSample();

/** Half width of the main water at real distance s. */
function hwAt(s: number): number {
  return frostMainSpline().sampleAt(MAIN, s, 0, scratch).halfWidth;
}
const r1 = (x: number): number => Math.round(x * 10) / 10;

/**
 * Lateral offset for lane fraction f at s: f = +1 puts an item of the given footprint (m, half its width) just inside the
 * right wall, -1 just inside the left wall, 0 on the centre line. `margin` is what the tests ask the wall to keep free (0.4).
 */
export function frostLane(s: number, f: number, footprint = 0, margin = 0.6): number {
  const room = Math.max(0, hwAt(s) - margin - footprint);
  return r1(Math.max(-1, Math.min(1, f)) * room);
}

// ───────────────────────────── pickups ─────────────────────────────

type PodKind = 'B' | 'C' | 'G';
const POD_KIND = { B: 'blue', C: 'crimson', G: 'gold' } as const;

/**
 * [s, lane, kind, h?]. About one blue pod every 110 m, crimsons at the set pieces and the climbs. The three golds are the risk
 * lines of the ramps: each hangs at the apex of a flight (4-5 m over the water), so only a boat that takes the ramp has it.
 * The pods behind the brash-ice slabs at 400, 440, 2095, 2125 and 2155 reward smashing them (Overdrive) or slaloming.
 */
const POD_TABLE: ReadonlyArray<readonly [s: number, f: number, kind: PodKind, h?: number]> = [
  [175, -0.5, 'B'], [245, 0.45, 'B'], [330, -0.3, 'B'], [415, -0.4, 'B'], [455, 0.5, 'B'], [560, 0.3, 'B'], [640, -0.4, 'B'],
  [700, 0.35, 'C', 1.2], [790, 0, 'B'], [850, -0.45, 'B'], [925, 0.4, 'B'], [1010, -0.3, 'B'], [1085, 0.35, 'B'], [1160, 0, 'B'],
  [1230, 0.3, 'C', 1.2], [1310, -0.4, 'B'], [1420, 0.4, 'B'], [1480, -0.3, 'B'], [1545, 0.3, 'B'], [1600, 0, 'B'],
  [1690, -0.45, 'B'], [1780, 0.35, 'C', 1.2], [1860, -0.2, 'B'], [1940, 0.4, 'B'], [2000, 0, 'B'], [2100, -0.5, 'B'],
  [2130, 0.1, 'B'], [2160, 0.6, 'B'], [2190, -0.5, 'B'],
  // the bow wave: gold at the apex of the flight (ramp ends 2229, peak about 25 m on)
  [2255, 0.3, 'G', 4.8],
  [2400, 0.5, 'B'],
  // the stern wake: gold at its apex (ramp ends 2404)
  [2423, -0.35, 'G', 3.6],
  [2560, -0.3, 'B'], [2650, 0.3, 'B'], [2740, 0, 'C', 1.2], [2830, -0.3, 'B'], [2920, 0.3, 'B'], [3010, 0, 'B'],
  [3150, 0.3, 'B'], [3250, -0.3, 'B'], [3340, 0.2, 'B'], [3430, 0.4, 'B'], [3520, -0.4, 'B'], [3650, 0.3, 'B'], [3790, -0.2, 'B'],
  [3830, 0.4, 'C', 1.2], [3990, -0.3, 'B'], [4090, 0.3, 'B'], [4190, -0.3, 'B'], [4270, 0.3, 'B'],
  [4380, -0.2, 'B'], [4470, 0.4, 'B'], [4560, -0.35, 'B'], [4630, 0.2, 'B'],
  // the floe jump: gold at its apex (ramp ends 4708)
  [4732, 0, 'G', 3.4],
  [4800, -0.35, 'B'], [4835, 0.3, 'B'],
];

export function buildFrostPickups(): PickupDef[] {
  return POD_TABLE.map(([s, f, k, h]): PickupDef => {
    const def: PickupDef = { branch: MAIN, s, u: frostLane(s, f, 1.5, 0.5), kind: POD_KIND[k] };
    if (h !== undefined) def.h = h;
    return def;
  });
}

/** Two crimson pods behind each cache strip: just past it, on the wall side so the free lanes cannot reach them. */
export function buildFrostCachePods(): PickupDef[] {
  const out: PickupDef[] = [];
  for (const c of FROST_DESTRUCTIBLES) {
    if (!c.cache) continue;
    for (const ds of [5, 10]) {
      out.push({ branch: MAIN, s: c.s + ds, u: r1(c.lane * (hwAt(c.s + ds) - 2.3)), kind: 'crimson', h: 1.2 });
    }
  }
  return out;
}

// ───────────────────────────── rings ─────────────────────────────

/** 24 ground rings every 195 m; the lanes alternate. */
const RING_LANES = [-0.5, 0.4, -0.3, 0.5, -0.45, 0.2, -0.55, 0.35, 0, -0.4, 0.5, -0.25, 0.3, -0.5, 0.45, -0.2, 0.4, -0.35, 0.25, -0.45, 0.35, 0, -0.3, 0.3];
export const FROST_RING_S: readonly number[] = RING_LANES.map((_, k) => 180 + k * 195);

/** The aerial rings (h 6 and up): [s, u, h, radius]. Over the bow wave and the stern wake, the glacier apex and the floe jump. */
const AERIAL_RINGS: ReadonlyArray<readonly [s: number, u: number, h: number, radius: number]> = [
  [1515, 3, 6.5, 8], [2255, 8, 7, 7.5], [2423, -10.5, 6.5, 7.5], [4732, 0, 6.5, 8],
];

/** 28 rings on the main loop, in course order. */
export function buildFrostRings(): RingDef[] {
  const out: RingDef[] = FROST_RING_S.map((s, k): RingDef => ({
    branch: MAIN, s, u: frostLane(s, RING_LANES[k]!, 5.5, 0.6), h: 2.4, radius: 5.5,
  }));
  for (const [s, u, h, radius] of AERIAL_RINGS) out.push({ branch: MAIN, s, u, h, radius });
  return out.sort((a, b) => a.s - b.s);
}

// ───────────────────────────── hazards ─────────────────────────────

/**
 * 24 hazards (8 mines, 7 drums, 9 debris of brash ice), none `always` (Hazard Gauntlet only). On the wide water only: none in
 * the start grid, a landing zone, the cavern or within 60 m of a ramp.
 */
const HAZARD_TABLE: ReadonlyArray<readonly [s: number, f: number, kind: HazardDef['kind']]> = [
  [300, 0.5, 'mine'], [360, -0.45, 'drum'], [480, 0.3, 'debris'], [610, -0.3, 'drum'], [790, 0.45, 'debris'],
  [860, -0.4, 'mine'], [1040, 0.4, 'mine'], [1110, -0.35, 'debris'], [1300, 0.3, 'drum'],
  // the mine of the first terrace stands past the water the calving slab's flight comes down on (to about s 1590)
  [1570, 0.4, 'debris'], [1600, -0.44, 'mine'], [1790, -0.4, 'mine'], [1830, 0.35, 'drum'], [2060, -0.3, 'debris'], [3420, 0.4, 'drum'],
  [3480, -0.4, 'mine'], [3830, 0.3, 'mine'], [4120, -0.3, 'debris'],
  [4260, 0.3, 'drum'], [4440, 0.4, 'mine'], [4570, -0.3, 'debris'], [4000, 0.35, 'debris'], [4500, -0.35, 'drum'],
];

export function buildFrostHazards(): HazardDef[] {
  return HAZARD_TABLE.map(([s, f, kind]): HazardDef => ({ branch: MAIN, s, u: frostLane(s, f, 1.5, 0.5), kind }))
    .sort((a, b) => a.s - b.s);
}

// ───────────────────────────── obstacles ─────────────────────────────

/** The icebreaker's hull: six barge segments along the LEFT wall of the strait, 15 m apart (radius 6 overlaps them into a hull). */
const HULL_S: readonly number[] = [2255, 2270, 2285, 2300, 2315, 2330];
const HULL = { lane: -0.8, radius: 6, height: 10 } as const;

/**
 * [s, lane, radius, height, kind]: ice pillars against the walls of the gorge, the harbor and bay skerries. They stand toward the
 * walls and leave the middle open.
 */
const OBSTACLE_TABLE: ReadonlyArray<readonly [s: number, f: number, radius: number, height: number, kind: ObstacleDef['kind']]> = [
  // the gorge's ice pillars, then the terraces' and the cascade's (the left wall of the cascade: the veil route is on the right)
  [830, 0.9, 2.2, 5, 'rock'], [905, -0.9, 2.2, 5, 'rock'], [985, 0.9, 2.2, 5, 'rock'], [1085, -0.9, 2.2, 5, 'rock'],
  [1160, 0.9, 2.2, 5, 'rock'],
  [1540, -0.92, 2.2, 5, 'rock'], [1700, 0.92, 2.2, 5, 'rock'], [1850, -0.92, 2.2, 5, 'rock'],
  [3890, -0.92, 2.2, 5, 'rock'], [4180, -0.92, 2.2, 5, 'rock'],
  // harbor floes on the LEFT wall, between the reserved places (the checks in frostmaw-layout.test.ts keep 30 m off 120-330 and 440-549
  // there): the Lock Cut runs beside the RIGHT wall from 176 to 480, and a cylinder that squeezes the wall carries a deflector wedge up
  // to 4 m past it, which stopped boats dead inside the route (tests/review-frostmaw-foreign-props.test.ts). The skerries of the bay follow.
  [350, -0.92, 3.5, 4, 'rock'], [425, -0.92, 3.5, 4, 'rock'],
  [3450, 0.92, 5, 5, 'rock'], [3500, -0.92, 5, 5, 'rock'],
];

/**
 * The five icebergs that stand after the calving: [s, lane]. They stand on the inside of the corner, weaving in and out, and
 * leave the middle and the outside free for the calving flank channel and for the slab (u -7 to +7, s 1450-1480). None reaches
 * into the slab's lane within the 150 m before its foot or behind its lip (tests/ramps-launch.test.ts): a boat has to be able to
 * line up on the slab, and a hull that has flown off it can hardly steer.
 */
const BERG_TABLE: ReadonlyArray<readonly [s: number, f: number]> = [[1295, -0.55], [1335, -0.46], [1385, -0.6], [1430, -0.59], [1450, -0.69]];
const BERG = { radius: 4.5, height: 9 } as const;

export function buildFrostObstacles(): ObstacleDef[] {
  const out: ObstacleDef[] = [];
  for (const s of HULL_S) {
    out.push({ branch: MAIN, s, u: frostLane(s, HULL.lane, HULL.radius, 0.6), radius: HULL.radius, height: HULL.height, kind: 'barge' });
  }
  for (const [s, f, radius, height, kind] of OBSTACLE_TABLE) {
    out.push({ branch: MAIN, s, u: frostLane(s, f, radius, 0.6), radius, height, kind });
  }
  for (const [s, f] of BERG_TABLE) {
    out.push({
      branch: MAIN, s, u: frostLane(s, f, BERG.radius, 0.6), radius: BERG.radius, height: BERG.height, kind: 'rock',
      catastrophe: FROST_CATASTROPHE.id,
    });
  }
  return out.sort((a, b) => a.s - b.s);
}

// ───────────────────────────── destructibles ─────────────────────────────

export function buildFrostDestructibles(): DestructibleDef[] {
  return FROST_DESTRUCTIBLES.map((c): DestructibleDef => ({
    branch: MAIN, s: c.s, width: c.width, height: c.height, depth: c.depth, kind: c.kind,
    // a cache strip hugs the rail (its outer edge 0.8 m inside the wall); a slab sits in a lane
    u: c.cache ? r1(c.lane * (hwAt(c.s) - 0.8 - c.width / 2)) : frostLane(c.s, c.lane, c.width / 2, 0.8),
  }));
}

// ───────────────────────────── ramps, boosters, curtains, tunnel ─────────────────────────────

/** The main-loop ramps in the order of FROST_RAMPS (a route's ramp index is FROST_RAMPS.length + its own). */
export function buildFrostRamps(): RampDef[] {
  return FROST_RAMPS.map((r): RampDef => {
    const def: RampDef = { branch: MAIN, s: r.s, u: r.u, width: r.width, length: r.length, height: r.height, kind: r.kind };
    if (r.yawDeg) def.yawDeg = r.yawDeg;
    if (r.catastrophe) def.catastrophe = r.catastrophe;
    return def;
  });
}

export function buildFrostBoosters(): BoosterDef[] {
  return FROST_BOOSTERS.map((b): BoosterDef => ({ branch: MAIN, s0: b.s0, s1: b.s1, accel: b.accel, maxKt: b.maxKt, kind: b.kind }));
}

export function buildFrostCurtains(): CurtainDef[] {
  return FROST_CURTAINS.map((c): CurtainDef => ({
    branch: MAIN, s: c.s, u: frostLane(c.s, c.u, c.width / 2, 0.6), width: c.width, height: c.height, style: c.style,
  }));
}

export function buildFrostTunnels(): TunnelDef[] {
  return FROST_TUNNELS.map((t): TunnelDef => ({ branch: MAIN, s0: t.s0, s1: t.s1, height: t.height, kind: t.kind }));
}

// ───────────────────────────── checkpoints, landing zones, catastrophe, pars ─────────────────────────────

const CHECKPOINT_NAMES = [
  'Harbor Line', 'Fjord Climb Gate', 'Glacier Gate', 'Strait Gate', 'Cavern Gate', 'Skerry Bay Gate', 'Cascade Gate',
] as const;
const CHECKPOINT_BONUS = [16, 16, 16, 16, 16, 16, 16] as const;

/**
 * Seven checkpoints (landmarks FROST_CHECKPOINT_S), bonuses 16 s: the lap is technical, so a person averages well under the 80 percent
 * of top speed the shared clock rule drives at (12.7 s a segment): at 45 m/s a segment costs 15.5 s and the clock still holds.
 */
export function buildFrostCheckpoints(): CheckpointDef[] {
  return FROST_CHECKPOINT_S.map((s, k): CheckpointDef => ({ s, bonus: CHECKPOINT_BONUS[k]!, name: CHECKPOINT_NAMES[k]! }));
}

/** Soft landing zones: the lap seam and the floe jump's landing, and the stern wake's landing. */
export function buildFrostLandingZones(): LandingZone[] {
  return FROST_LANDING_ZONES.map(([s0, s1]): LandingZone => ({ branch: MAIN, s0, s1, heavyFall: 38, toleranceBonusDeg: 8 }));
}

/**
 * The lap-2 calving: the glacier face lets go as the leader passes s 1120, a slab lands at the apex of the glacier corner 3.2 s
 * later and two rings of waves run down the fjord. Five icebergs and a slab ramp stand from then on (laps 2 and 3).
 */
export function buildFrostCatastrophes(): CatastropheDef[] {
  const p = frostSplashPoint();
  const q = frostMainSpline().sampleAt(MAIN, FROST_CATASTROPHE.splashS, FROST_CATASTROPHE.splashU, scratch);
  // the slab falls from the glacier (outside, + right) toward the channel: against the right vector
  const dirX = -q.rx;
  const dirZ = -q.rz;
  const ring = (speed: number, amplitude: number, width: number, halfSpan: number, duration: number, delay: number) => ({
    shape: 'ring' as const, x: p.x, z: p.z, baseY: p.y, dirX: 0, dirZ: 0, speed, amplitude, width, halfSpan, duration, delay,
  });
  return [{
    id: FROST_CATASTROPHE.id, name: FROST_CATASTROPHE.name, kind: FROST_CATASTROPHE.kind,
    triggerLap: FROST_CATASTROPHE.triggerLap, triggerS: FROST_CATASTROPHE.triggerS, impactDelay: FROST_CATASTROPHE.impactDelay,
    x: p.x, y: p.y, z: p.z, dirX, dirZ,
    waves: [ring(22, 4.2, 14, 260, 12, 0), ring(14, 2.4, 22, 180, 10, 1)],
  }];
}

/**
 * Race pars (s): the 3-lap race (3:13 in the catalogue) and the one-lap slalom and gauntlet medals [gold, silver, bronze].
 * Set by the rule the shipped courses use. The race par is 0.77 of the field's three-lap median (four 12-boat AI races, bare
 * loop and three full seeds, had medians of 245, 250, 253 and 246 s: about 250 s, so 193 s). The solo medals are 0.88 gold, 0.99 silver and 1.11 bronze of the game AI's
 * one-lap time on the main line: the AI drives all nine craft round one lap in 79.6-89.8 s (median 84.5) of gauntlet and
 * 79.1-88.3 s (median 82.4) of slalom with its ring penalties left out, which gives 74/84/94 and 73/82/91. No person has
 * raced this lap: check the solo pars in a playtest (docs/tracks/frostmaw-layout.md).
 * After the ramp review the slalom laps run 76.9-91.3 s (median 82.3), so its bronze is 92; the gauntlet pars stand.
 */
export function frostPars(): TrackLayout['par'] {
  return { race: 193, slalom: [73, 82, 92], gauntlet: [74, 84, 94] };
}
