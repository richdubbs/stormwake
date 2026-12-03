/**
 * KOWLOON DELUGE: the ITEMS of the main loop (pickups, rings, hazards, obstacles, smashables, ramps, boosters, curtains, tunnels,
 * checkpoints, landing zones, the lap-3 monorail collapse and the pars). Plain data in, plain data out; the layout assembled in
 * layouts/kowloon.ts is all the simulation reads. The devices (ramps, boosters, curtains, tunnels, smashables, zones, checkpoints)
 * are tabled in landmarks.ts so the scenery and the hidden routes read the same numbers; the rest is tabled here.
 *
 * HOW THE NUMBERS ARE WRITTEN. Every table row is `[real s, lane fraction, ...]`. A lane fraction is -1..1 across the room the item
 * has: u = f * (half width at s - margin - footprint), so a row says "left of the middle by half the room" and stays inside the
 * channel whatever main.ts later does to the width. The `s` are REAL main-loop arc length, the same numbers as landmarks.ts. u + is
 * right of travel, h is metres over the local water.
 *
 * RULES THE TESTS HOLD (tests/kowloon-layout.test.ts, tests/tracks-layout.test.ts):
 *  - nothing of the main loop stands inside a SECRET_SPOT; no hazard in the grid (s 60-260), none in a soft landing zone, none
 *    within 60 m of a ramp;
 *  - obstacles stand toward the WALLS (lane 0.7 and out) and leave the middle open: AI and people drive the middle, the wall rows
 *    are the dressing and the trap for a boat that drifts (the lesson the Synesthesia ride learned the hard way).
 */
import {
  createTrackSample,
  type BoosterDef, type CatastropheDef, type CheckpointDef, type CurtainDef, type DestructibleDef, type HazardDef, type LandingZone,
  type ObstacleDef, type PickupDef, type RampDef, type RingDef, type TrackLayout, type TrackSample, type TunnelDef,
} from '../../../core/types';
import {
  BOOSTER_SPOTS, CATASTROPHE, CHECKPOINT_SPOTS, CURTAIN_SPOTS, kowloonMainSpline, kowloonWorldAt, LANDING_ZONE_SPOTS, RAMP_SPOTS,
  SMASH_SPOTS, TUNNEL_SPOTS,
} from './landmarks';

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

/**
 * [s, lane, kind, h?]. About one blue cell every 120 m on the racing line (the inside of a bend, the middle of a straight); the
 * crimsons and golds are the risk lines, one per stretch where the ride offers one:
 *   crimson  tucked in a bus-jam pocket, over the sunken train car, on the knot's inner wall, behind the market stalls, in the
 *            freighter's wake, on the crane yard's far side;
 *   gold     over the slab's flight into the torrent (h 7), the knot's inner apex (hard against the inside wall), the freighter leap
 *            (in the air), the on-ramp's outside line, and over the fallen railcar of the monorail after the lap-3 collapse (h 4:
 *            on laps 1 and 2 it hangs over open water and nobody reaches it).
 * No cell stands inside a SECRET_SPOT, so the hidden routes' own pods read as theirs.
 */
const POD_TABLE: ReadonlyArray<readonly [s: number, f: number, kind: PodKind, h?: number]> = [
  // Neon Boulevard, bus jam, gantry run, overpass
  [300, 0.3, 'B'], [420, -0.35, 'B'], [520, 0.4, 'B'], [640, -0.35, 'B'], [740, 0.35, 'B'], [905, 0.3, 'B'],
  [960, -0.88, 'C', 1.2],
  // Metro Torrent
  [1062, -0.33, 'G', 4], [1130, 0.3, 'B'], [1200, -0.3, 'B'], [1290, 0.2, 'B'],
  // Flooded Metro Concourse
  [1395, -0.3, 'B'], [1468, -0.24, 'C', 3.5], [1505, 0.3, 'B'], [1660, -0.3, 'B'], [1740, 0.3, 'B'],
  // Escalator Rise, Market Viaduct
  [1850, 0.25, 'B'], [1925, 0, 'B'], [1990, -0.4, 'B'],
  // Spiral Knot (inside = left)
  [2060, -0.5, 'B'], [2130, -0.45, 'B'], [2200, -0.5, 'B'], [2270, -0.45, 'B'], [2340, -0.92, 'G'], [2395, -0.6, 'C', 1.2],
  // Underpass, Night Market Canals
  [2445, 0.3, 'B'], [2575, 0.3, 'B'], [2640, -0.3, 'B'], [2805, 0.3, 'B'], [2870, -0.3, 'B'], [2960, 0.3, 'B'],
  [3030, -0.3, 'B'], [3100, 0, 'B'], [3165, 0.85, 'C', 1.2], [3215, -0.3, 'B'],
  // Container Harbor
  [3300, 0.3, 'B'], [3480, -0.3, 'B'], [3545, 0.55, 'C', 1.2],
  // Freighter Deck, Leap and Basin
  [3625, 0.15, 'B'], [3725, 0.5, 'C', 9], [3792, 0.49, 'G', 18], [3910, 0, 'B'], [4000, 0.4, 'B'], [4095, -0.4, 'B'],
  // Crane Yard
  [4200, -0.3, 'B'], [4290, 0.3, 'B'], [4385, 0, 'B'], [4470, -0.3, 'B'], [4560, 0.3, 'B'], [4425, -0.9, 'C', 1.2],
  // Harbor Canal, On-Ramp
  [4655, 0.2, 'B'], [4798, 0.08, 'G', 5], [4815, -0.4, 'B'], [4860, -0.3, 'B'], [4955, 0.3, 'B'], [5030, -0.3, 'B'], [5115, 0.2, 'B'],
];

export function buildPickups(): PickupDef[] {
  return POD_TABLE.map(([s, f, k, h]): PickupDef => {
    const def: PickupDef = { branch: MAIN, s, u: kowloonLane(s, f, 1.5, 0.5), kind: POD_KIND[k] };
    if (h !== undefined) def.h = h;
    return def;
  });
}

// ───────────────────────────── rings ─────────────────────────────

/**
 * [s, lane, h, radius]. 29 rings in course order, 25 on the water and 4 aerial (h of 6 or more): one over the flight off the overpass slab, three
 * on the freighter leap. The hidden routes add at most 7 (one on each route that skips rings): 36 is the layout's limit. The
 * boulevard's gantries stand over the first and fourth ring (their legs are pylons at the edges).
 */
const RING_TABLE: ReadonlyArray<readonly [s: number, f: number, h: number, radius: number]> = [
  [190, -0.3, 2.4, 5.5], [330, 0.35, 2.4, 5.5], [480, -0.3, 2.3, 5.5], [640, 0.3, 2.3, 5.5], [880, 0.3, 2.3, 5.5],
  [1050, -0.3, 6, 6], [1260, 0.3, 2.3, 5.5], [1430, 0.3, 2.3, 5.5], [1650, -0.3, 2.3, 5.5], [1780, 0.3, 2.3, 5.5],
  [1960, 0, 2.3, 5], [2150, -0.4, 2.3, 5], [2310, -0.4, 2.3, 5], [2610, 0.3, 2.3, 5], [2800, -0.3, 2.3, 5], [3010, 0.3, 2.3, 5],
  [3190, -0.3, 2.3, 5], [3520, -0.3, 2.3, 5.5], [3640, 0, 2.4, 6],
  [3740, 0.58, 11, 6.5], [3785, 0.49, 17.5, 6.5], [3830, 0.51, 17.5, 6.5],
  [3980, 0, 2.3, 6], [4240, -0.3, 2.3, 6], [4440, 0.3, 2.3, 6], [4660, 0.2, 2.3, 5.5], [4860, -0.3, 2.3, 5.5], [5010, 0.3, 2.3, 5.5],
  [5120, 0, 2.4, 6],
];

export function buildRings(): RingDef[] {
  return RING_TABLE.map(([s, f, h, radius]): RingDef => ({ branch: MAIN, s, u: kowloonLane(s, f, radius, 0.6), h, radius }));
}

// ───────────────────────────── hazards ─────────────────────────────

/**
 * 23 hazards (8 mines, 8 drums, 7 debris), none `always`: the Hazard Gauntlet only. None in the grid, a soft landing zone, a secret
 * spot or within 60 m of a ramp.
 */
const HAZARD_TABLE: ReadonlyArray<readonly [s: number, f: number, kind: HazardDef['kind']]> = [
  [330, 0.55, 'mine'], [405, -0.4, 'drum'], [560, 0.4, 'debris'], [700, -0.4, 'mine'], [900, 0.4, 'drum'], [1160, 0.3, 'debris'],
  [1380, 0.3, 'mine'], [1700, -0.35, 'debris'], [1880, 0.3, 'drum'], [2160, -0.5, 'mine'], [2300, 0.45, 'debris'], [2610, -0.4, 'drum'],
  [2840, 0.4, 'mine'], [2960, -0.35, 'debris'], [3160, 0.3, 'drum'], [3300, -0.3, 'mine'], [3520, 0.35, 'debris'], [3590, 0.4, 'drum'],
  [4260, -0.4, 'mine'], [4480, 0.4, 'drum'], [4580, -0.35, 'debris'], [4850, 0.3, 'mine'], [4960, -0.3, 'drum'],
];

export function buildHazards(): HazardDef[] {
  return HAZARD_TABLE.map(([s, f, kind]): HazardDef => ({ branch: MAIN, s, u: kowloonLane(s, f, 1.5, 0.5), kind }));
}

// ───────────────────────────── obstacles ─────────────────────────────

/** Gantries over the Neon Boulevard: the legs are pylons at the channel edges, the rings under them are RING_TABLE's. */
export const KOWLOON_GANTRIES: readonly number[] = [190, 330, 5120];

/**
 * [s, lane, radius, height, kind]: wall rows. Half-sunk buses in the bus jam (the outside of each bend), broken pillars of the
 * overpass, metro columns in the torrent, the derailed train (right wall) and the platform pillars of the concourse, the viaduct's
 * piers where the knot's exit passes under it, mooring posts and sampans in the market, container barges in the harbor, the capsized
 * freighter's hull beside its deck, the cranes of the yard and the pillars of the on-ramp. Nothing in a secret spot or a landing zone.
 */
const OBSTACLE_TABLE: ReadonlyArray<readonly [s: number, f: number, radius: number, height: number, kind: ObstacleDef['kind']]> = [
  // bus jam
  [410, 0.88, 3.2, 3.4, 'wreck'], [520, -0.88, 3.2, 3.4, 'wreck'], [610, -0.88, 3.2, 3.4, 'wreck'], [730, 0.88, 3.2, 3.4, 'wreck'],
  // collapsed overpass
  [915, -0.9, 2.4, 16, 'pier'], [985, -0.9, 2.4, 16, 'pier'],
  // metro torrent
  [1100, 0.9, 1.8, 12, 'column'], [1180, -0.9, 1.8, 12, 'column'],
  // flooded concourse: the derailed train on the right wall, then the platform pillars
  [1380, 1, 4, 5, 'wreck'], [1405, 1, 4, 5, 'wreck'], [1430, 1, 4, 5, 'wreck'],
  [1500, -0.92, 1.7, 22, 'column'], [1520, 0.92, 1.7, 22, 'column'],
  [1640, 0.92, 1.7, 22, 'column'], [1665, -0.92, 1.7, 22, 'column'], [1690, 0.92, 1.7, 22, 'column'], [1715, -0.92, 1.7, 22, 'column'],
  // viaduct piers over the way out of the knot
  [2481, -0.93, 2.8, 28, 'pier'], [2481, 0.93, 2.8, 28, 'pier'],
  // night market: mooring posts and sampan hulls at the walls
  [2600, 0.92, 1.4, 6, 'pier'], [2860, -0.92, 1.4, 6, 'pier'], [2880, 0.92, 1.4, 6, 'pier'],
  [2990, 0.85, 2.2, 1.6, 'wreck'], [3070, -0.85, 2.2, 1.6, 'wreck'], [3200, 0.85, 2.2, 1.6, 'wreck'],
  // container harbor, freighter hull
  [3300, -0.85, 8, 5, 'barge'], [3500, 0.85, 8, 5, 'barge'],
  [3645, -0.8, 9, 6, 'barge'], [3645, 1, 3, 6, 'barge'],
  // crane yard
  [4200, 0.93, 3.5, 70, 'crane'], [4330, -0.93, 3.5, 70, 'crane'], [4450, 0.93, 3.5, 70, 'crane'], [4560, -0.93, 3.5, 70, 'crane'],
  // on-ramp
  [4960, 0.9, 1.8, 14, 'column'], [5030, -0.9, 1.8, 14, 'column'],
];

export function buildObstacles(): ObstacleDef[] {
  const out: ObstacleDef[] = [];
  for (const s of KOWLOON_GANTRIES) {
    for (const side of [-1, 1] as const) {
      out.push({ branch: MAIN, s, u: kowloonLane(s, side, 1.6, 0.6), radius: 1.6, height: 26, kind: 'pylon' });
    }
  }
  for (const [s, f, radius, height, kind] of OBSTACLE_TABLE) {
    out.push({ branch: MAIN, s, u: kowloonLane(s, f, radius, 0.6), radius, height, kind });
  }
  // the monorail's two piers at the channel edges: they stand before and after the collapse
  for (const side of [-1, 1] as const) {
    out.push({ branch: MAIN, s: CATASTROPHE.pierS, u: kowloonLane(CATASTROPHE.pierS, side, 2.8, 0.6), radius: 2.8, height: 34, kind: 'pylon' });
  }
  // the wreckage: right of the centre line, past the railcar ramp, from the impact on (the left half of the canal stays open)
  out.push(
    { branch: MAIN, s: 4776, u: 21.4, radius: 4, height: 9, kind: 'wreck', catastrophe: CATASTROPHE.id },
    { branch: MAIN, s: 4800, u: 20.9, radius: 4.5, height: 7, kind: 'wreck', catastrophe: CATASTROPHE.id },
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
    if (r.aiTakes) def.aiTakes = true;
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

/**
 * Medal times (s), set the way the ride's were (docs/tracks/kowloon-layout.md, "Pars"). Race: 0.77 of the field's 3-lap median
 * (the shipped ratio; the 12-boat AI race gives 277, 271 and 266 s on seeds 1 to 3, so 209 s; the silver and bronze times are
 * the session's 1.06 and 1.14 of it). Slalom and gauntlet, [gold, silver, bronze]: 0.88, 0.99 and 1.11 of the game AI's one-lap
 * median over all nine craft on seed 101, 88.6 s of slalom (ring penalties left out) and 96.8 s of gauntlet. No scripted
 * keyboard player ran this lap and no person has raced it: check the solo pars in a playtest.
 */
export function kowloonPars(): TrackLayout['par'] {
  return { race: 209, slalom: [78, 88, 98], gauntlet: [85, 96, 107] };
}

/** Landmark helper re-exported for the scenery. */
export { kowloonWorldAt };
