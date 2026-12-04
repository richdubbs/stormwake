/**
 * CALDERA ABYSS: everything that stands on the MAIN loop (branch 0). The hidden routes' items are routes.ts's. Every position is
 * anchored on the plan (landmarks.ts calderaS) and every lateral offset is a lane fraction of the half width at that distance
 * (`lane`), so an edit to the widths in main.ts cannot push an item out of the channel.
 *
 * THE LAP IN ITEMS (course order; docs/tracks/caldera-layout.md has the table with the distances)
 *   Cape Sweep         inner-line blue chain, three rings, an obsidian slab on the inner lane, drums on the outside
 *   Geyser Bay         arches (pylon pairs) over the S-bends; the first mound (a small hop) and the Great Geyser (a hop, a
 *                      jet and the aerial chain of crimson cores and rings); mines and debris in the bends
 *   Magma Tube Cavern  `cave` tunnel; four magma curtains; rock stalagmites, a slab, drums, a gold core between two curtains
 *   Whirlpool          a vortex booster the whole way; the outer-rim gold and blue chain; mines on the inner lane; after the lap-2
 *                      rig collapse: the wreck, the fallen derrick and a plank ramp stand on the inner third of the rim
 *   Arch Gauntlet      four arch pairs, three arches' worth of rings, an arch hop on the first climb, a slab, mines
 *   Lava Falls Plateau two crimson cores to fill the tank, the huge stone ramp at the lip, two aerial rings and a gold core in the air
 *
 * NEVER in the sites of SECRET_SPOTS (landmarks.ts): no ramp, obstacle, hazard or destructible of the main line stands on the side
 * of a mouth or a rejoin that the route uses. tests/caldera-layout.test.ts checks it.
 */
import type {
  BoosterDef, CatastropheDef, CheckpointDef, CurtainDef, DestructibleDef, GateDef, HazardDef, ObstacleDef, PickupDef, RampDef,
  RingDef, TrackLayout, TunnelDef,
} from '../../../core/types';
import {
  CALDERA_LAP_M, CALDERA_LIP_S, CATASTROPHE, CATASTROPHE_ID, CAVERN_SHELL, CHECKPOINT_SITES, calderaS, calderaWorld,
} from './landmarks';

const MAIN = 0;
const r1 = (v: number): number => Math.round(v * 10) / 10;
const S = calderaS;

/** Lateral offset (+ right) for lane fraction f in -1..1 at s, keeping a footprint of `foot` metres inside the channel. */
export function lane(s: number, f: number, foot = 2): number {
  const room = calderaWorld(s).halfWidth - foot - 0.6;
  return r1(Math.max(-1, Math.min(1, f)) * room);
}

/** n values evenly spread over [a, b], both ends included (a single value sits in the middle). */
function spread(a: number, b: number, n: number): number[] {
  if (n === 1) return [r1((a + b) / 2)];
  return Array.from({ length: n }, (_, i) => r1(a + ((b - a) * i) / (n - 1)));
}

// ───────────────────────────── checkpoints ─────────────────────────────

/** Bonuses in seconds (12 to 18). The shared layout test drives three laps at 80 % of the slowest base speed against this clock. */
const CHECKPOINT_BONUS: readonly number[] = [14, 14, 14, 14, 14, 14, 14, 14, 14];

export function buildCalderaCheckpoints(): CheckpointDef[] {
  return CHECKPOINT_SITES.map((c, k): CheckpointDef => ({ s: c.s, bonus: CHECKPOINT_BONUS[k]!, name: c.name }));
}

/** Seconds on the arcade clock at GO (24 to 40). */
export const CALDERA_COUNTDOWN = 30;

// ───────────────────────────── medals ─────────────────────────────

/**
 * Race par (s) and the one-lap slalom and gauntlet medals [gold, silver, bronze], set the way the other courses were:
 *  - race: 0.77 of the AI field's median three-lap time (the shipped courses keep 170 s against 221 s). The 12-boat AI race on
 *    seeds 1, 2 and 3 gives medians of 252-254 s (bests 230-234 s), so 195 s.
 *  - solo medals: 0.88 / 0.99 / 1.11 of the median of the game AI's one-lap time with the ring penalties taken out. The AI
 *    ('apexCarver', solo, arcade physics) drives all nine hulls round one lap in 76.5-88.7 s (median 80.8 s) of slalom and
 *    80.5-94.7 s (median 89.3 s) of gauntlet, which gives 71 / 80 / 90 and 79 / 88 / 99.
 * No scripted keyboard player was run on this lap and nobody has raced it: check the solo pars in a playtest.
 */
export function calderaPars(): TrackLayout['par'] {
  return { race: 195, slalom: [71, 80, 90], gauntlet: [79, 88, 99] };
}

// ───────────────────────────── pickups ─────────────────────────────

const pk = (kind: PickupDef['kind'], s: number, f: number, h?: number, foot = 1.5): PickupDef => {
  const p: PickupDef = { branch: MAIN, s: r1(s), u: lane(s, f, foot), kind };
  if (h !== undefined) p.h = h;
  return p;
};

/** A chain of `n` cores of one kind from s0 to s1; the lane fraction runs from f0 to f1, or weaves around f0 with amplitude `weave`. */
function chain(kind: PickupDef['kind'], s0: number, s1: number, n: number, f0: number, f1 = f0, weave = 0): PickupDef[] {
  return spread(s0, s1, n).map((s, i) => pk(kind, s, f0 + ((f1 - f0) * i) / Math.max(1, n - 1) + (weave ? weave * (i % 2 === 0 ? 1 : -1) : 0)));
}

export function buildCalderaPickups(): PickupDef[] {
  return [
    // Cape Sweep: the inner line is the short line, so it pays
    ...chain('blue', S('sweep', 0.12), S('sweep', 0.9), 6, -0.5),
    // Geyser Bay: a weave through the arches, a landing reward after the first mound, a weave through the second S-bend
    ...chain('blue', S('bayA', 0.1), S('bayA', 0.9), 4, 0.4, 0.4, 0.4),
    ...chain('blue', S('mound', 0.55), S('mound', 0.95), 3, 0.15),
    ...chain('blue', S('bayB', 0.1), S('bayB', 0.9), 4, 0.4, 0.4, 0.4),
    // the aerial chain above the Great Geyser: crimson Overdrive cores 6 m up, over the line a boat flies after the mound
    pk('crimson', S('geyser', 0.15), -0.06, 6), pk('crimson', S('geyser', 0.21), -0.06, 7), pk('crimson', S('geyser', 0.27), -0.06, 7), pk('crimson', S('geyser', 0.33), -0.06, 6),
    ...chain('blue', S('geyser', 0.58), S('geyser', 0.95), 3, -0.2),
    // Magma Tube Cavern: down the middle between the curtains; the gold core sits at the deep end, between two magma curtains
    ...chain('blue', S('cavern', 0.08), S('cavern', 0.9), 5, 0),
    pk('gold', S('cavern', 0.47), 0),
    pk('crimson', S('cavern', 0.68), 0),
    // Whirlpool Slingshot: the outer rim carries the current, so the rim is rewarded; the inner rim has the gold on the wreck's side
    ...chain('blue', S('whirl', 0.1), S('whirl', 0.9), 5, 0.72),
    pk('gold', S('whirl', 0.5), 0.86),
    pk('crimson', S('whirl', 0.72), 0.7),
    ...chain('blue', S('rim', 0.2), S('rim', 0.85), 2, 0.2),
    // Basalt Arch Gauntlet
    ...chain('blue', S('gauntA', 0.12), S('gauntC', 0.85), 5, 0, 0, 0.3),
    pk('crimson', S('gauntB', 0.7), -0.3),
    // Magma Falls: two cores fill the tank before the lip; the gold core hangs in the air of the leap
    pk('crimson', S('plateau', 0.05), -0.3), pk('crimson', S('plateau', 0.12), 0.3),
    pk('gold', CALDERA_LIP_S + 120, 0, 35),
    ...chain('blue', CALDERA_LAP_M - 190, CALDERA_LAP_M - 40, 3, 0),
  ];
}

// ───────────────────────────── rings ─────────────────────────────

const ring = (s: number, f: number, h: number, radius = 5.5): RingDef => ({ branch: MAIN, s: r1(s), u: lane(s, f, radius), h, radius });

export function buildCalderaRings(): RingDef[] {
  return [
    ring(S('sweep', 0.25), -0.3, 2.6), ring(S('sweep', 0.55), -0.3, 2.6), ring(S('sweep', 0.85), -0.3, 2.6),
    ring(S('bayA', 0.35), 0.35, 2.6), ring(S('bayA', 0.8), -0.35, 2.6),
    ring(S('mound', 0.5), 0.15, 6.5),
    ring(S('bayB', 0.3), 0.35, 2.6), ring(S('bayB', 0.75), -0.35, 2.6),
    // above the Great Geyser, the same arc as the crimson chain
    ring(S('geyser', 0.18), -0.06, 6.5, 6.5), ring(S('geyser', 0.3), -0.06, 7.5, 6.5), ring(S('geyser', 0.62), 0, 2.6),
    ring(S('bayC', 0.5), 0, 2.6),
    ring(S('cavern', 0.12), 0, 2.6), ring(S('cavern', 0.3), 0, 2.6), ring(S('cavern', 0.52), 0, 2.6), ring(S('cavern', 0.7), 0, 2.6), ring(S('cavern', 0.9), 0, 2.6),
    ring(S('whirl', 0.15), 0.5, 2.6, 6), ring(S('whirl', 0.4), 0.5, 2.6, 6), ring(S('whirl', 0.65), 0.5, 2.6, 6), ring(S('whirl', 0.88), 0.5, 2.6, 6),
    ring(S('rim', 0.5), 0.2, 2.6),
    ring(S('gauntA', 0.3), 0, 2.6), ring(S('gauntA', 0.8), 0, 2.6), ring(S('gauntB', 0.65), 0, 2.6), ring(S('gauntC', 0.75), 0, 2.6),
    ring(S('plateau', 0.09), 0, 2.6),
    // the leap: two rings on the arc of the flight and one on the landing
    ring(CALDERA_LIP_S + 40, 0, 15, 7), ring(CALDERA_LIP_S + 105, 0, 33, 8),
    ring(CALDERA_LAP_M - 120, 0, 2.6, 6),
  ];
}

// ───────────────────────────── ramps ─────────────────────────────

/** The Magma Falls Leap ramp: a 34 m stone wedge whose lip is the lip of the fall (the ramp is centred 17 m before it). */
export const LEAP_RAMP = { width: 60, length: 34, height: 2.0 } as const;

/**
 * Index of each ramp in `layout.ramps` (the main loop's ramps come first; a route ramp is `rampBase + its index`). Kept as a
 * constant so a test can read it.
 */
export const RAMP_INDEX = { moundI: 0, greatGeyser: 1, archHop: 2, leap: 3, rigPlank: 4 } as const;

export function buildCalderaRamps(): RampDef[] {
  const ramp = (s: number, f: number, width: number, length: number, height: number, kind: RampDef['kind'], extra: Partial<RampDef> = {}): RampDef => ({
    branch: MAIN, s: r1(s), u: lane(s, f, width / 2), width, length, height, kind, ...extra,
  });
  const list: RampDef[] = [];
  // a basalt mound on the right of the first Bay straight: a hop (2.2 m over 22 m, slope 0.1: 1 m over 22 m did not leave the water; no jet: the straight is only 185 m)
  list[RAMP_INDEX.moundI] = ramp(S('mound', 0.05), 0.55, 20, 22, 2.2, 'reef');
  // the Great Geyser: a wider mound at the start of the long straight, in the middle of the channel and turned a little left: its
  // flights come down short of and beside the Geyser Ledge's kicker, which stands on the right (farther right or downstream they
  // landed on it and were thrown again)
  list[RAMP_INDEX.greatGeyser] = ramp(S('geyser', 0.05) - 8, 0, 22, 26, 2.4, 'reef', { u: -0.5, yawDeg: -4 });
  // an arch hop on the first climb of the gauntlet, in the right half of the lane, turned a little toward the middle: its flights
  // at 120 kt and more come down before the first S bends away (32 m farther on, a fifth of the flights ran into the right wall).
  // 2 m, no more: the flight guide keeps an Overdrive flight off that wall, and from 2.15 m it then lasted longer than a hop (2.7 s)
  list[RAMP_INDEX.archHop] = ramp(S('gauntA', 0.55) - 32, -0.4, 18, 20, 2.0, 'stone', { yawDeg: -4 });
  // the leap: the whole middle of the channel, its lip exactly the lip of the fall
  list[RAMP_INDEX.leap] = {
    branch: MAIN, s: r1(CALDERA_LIP_S - LEAP_RAMP.length / 2), u: 0, width: LEAP_RAMP.width, length: LEAP_RAMP.length, height: LEAP_RAMP.height, kind: 'stone',
  };
  // after the rig collapse: a fallen plank of the derrick on the inner third of the rim
  list[RAMP_INDEX.rigPlank] = ramp(S('whirl', 0.47), -0.3, 12, 26, 2.6, 'railcar', { catastrophe: CATASTROPHE_ID, yawDeg: 5 });
  return list;
}

// ───────────────────────────── obstacles ─────────────────────────────

export function buildCalderaObstacles(): ObstacleDef[] {
  const out: ObstacleDef[] = [];
  const obs = (kind: ObstacleDef['kind'], s: number, f: number, radius: number, height: number, catastrophe?: string): void => {
    const o: ObstacleDef = { branch: MAIN, s: r1(s), u: lane(s, f, radius), radius, height, kind };
    if (catastrophe) o.catastrophe = catastrophe;
    out.push(o);
  };
  /** An arch: two basalt legs at the channel edges; the water between them is clear. */
  const arch = (s: number, radius = 3.2, height = 30): void => { obs('pylon', s, -1, radius, height); obs('pylon', s, 1, radius, height); };

  // Geyser Bay: arches over the three S-bends, stacks on the inner corners
  arch(S('bayA', 0.5)); arch(S('bayB', 0.5)); arch(S('mound', 0.97));
  // the stack of the second S-bend stands close to the wall: farther in, rivals cutting that corner at 150 kt were thrown 20 to 40 m up
  obs('rock', S('bayA', 0.22), -0.7, 4, 7); obs('rock', S('bayB', 0.2), 0.92, 4, 7); obs('rock', S('bayB', 0.9), -0.7, 4, 7);
  // Magma Tube Cavern: stalagmites hugging the walls on the inside of four turns
  obs('rock', S('cavern', 0.2), -0.8, 3, 6); obs('rock', S('cavern', 0.4), 0.8, 3, 6); obs('rock', S('cavern', 0.62), -0.8, 3, 6); obs('rock', S('cavern', 0.8), 0.8, 3, 6);
  // Basalt Arch Gauntlet: five arches climbing out of the caldera, never in the obsidian wall's mouth or rejoin ranges
  arch(S('gauntA', 0.3), 3, 28); arch(S('gauntA', 0.75), 3, 28); arch(S('gauntB', 0.6), 3, 28); arch(S('gauntB', 0.88), 3, 28); arch(S('gauntC', 0.88), 3, 28);
  // after the lap-2 rig collapse: the platform, the fallen derrick and a heap, all on the inner third of the rim
  obs('wreck', S('whirl', 0.43), -0.62, 6.5, 7, CATASTROPHE_ID);
  obs('crane', S('whirl', 0.5), -0.7, 3.5, 22, CATASTROPHE_ID);
  obs('wreck', S('whirl', 0.55), -0.5, 4, 4, CATASTROPHE_ID);
  return out;
}

// ───────────────────────────── destructibles ─────────────────────────────

export function buildCalderaDestructibles(): DestructibleDef[] {
  const slab = (s: number, f: number, width = 8): DestructibleDef => ({
    branch: MAIN, s: r1(s), u: lane(s, f, width / 2), width, height: 5, depth: 3, kind: 'masonry',
  });
  return [
    slab(S('sweep', 0.7), -0.6),
    slab(S('bayC', 0.5), -0.5),
    slab(S('cavern', 0.62), 0.3, 7),
    slab(S('gauntC', 0.4), -0.5),
  ];
}

// ───────────────────────────── hazards ─────────────────────────────

export function buildCalderaHazards(): HazardDef[] {
  const hz = (kind: HazardDef['kind'], s: number, f: number): HazardDef => ({ branch: MAIN, s: r1(s), u: lane(s, f, 1.5), kind });
  return [
    hz('drum', S('sweep', 0.4), 0.7), hz('drum', S('sweep', 0.62), 0.55), hz('mine', S('sweep', 0.76), -0.2),
    hz('mine', S('bayA', 0.3), 0.1), hz('mine', S('bayA', 0.7), -0.1), hz('debris', S('bayA', 0.9), 0.5),
    hz('debris', S('mound', 0.8), 0.5), hz('mine', S('bayB', 0.45), 0.1), hz('drum', S('bayB', 0.85), 0.4),
    hz('debris', S('geyser', 0.5), -0.4), hz('drum', S('geyser', 0.85), -0.3),
    hz('mine', S('cavern', 0.28), 0.2), hz('debris', S('cavern', 0.5), -0.4), hz('drum', S('cavern', 0.72), 0.2), hz('mine', S('cavern', 0.9), -0.3),
    hz('mine', S('whirl', 0.3), 0.3), hz('debris', S('whirl', 0.62), 0.3), hz('mine', S('whirl', 0.82), 0.3),
    hz('drum', S('gauntA', 0.45), 0.4), hz('mine', S('gauntB', 0.45), -0.2), hz('debris', S('gauntC', 0.25), -0.3),
    hz('drum', S('plateau', 0.08), 0.55),
  ];
}

// ───────────────────────────── boosters ─────────────────────────────

export function buildCalderaBoosters(): BoosterDef[] {
  return [
    // the Great Geyser's jet: a short, hard push at the crest of the hop (the first mound has none: its straight is only 185 m)
    { branch: MAIN, s0: S('geyser', 0.07), s1: S('geyser', 0.07) + 26, accel: 14, maxKt: 170, kind: 'jet' },
    // the whirlpool's current lifts a boat along the rim from the entry to the exit
    { branch: MAIN, s0: S('whirl', 0.1), s1: S('whirl', 0.95), accel: 5, maxKt: 165, kind: 'vortex' },
  ];
}

// ───────────────────────────── gates, curtains, tunnels ─────────────────────────────

/** The main loop has no gate: the timed gate of the course is the steam vent of the sulfur-cavern route (routes.ts). */
export const buildCalderaGates = (): GateDef[] => [];

export function buildCalderaCurtains(): CurtainDef[] {
  const cur = (s: number, width: number, height: number, style: NonNullable<CurtainDef['style']>): CurtainDef => ({
    branch: MAIN, s: r1(s), u: 0, width, height, style,
  });
  return [
    cur(S('cavern', 0.16), 22, 24, 'waterfall'), cur(S('cavern', 0.36), 22, 24, 'waterfall'),
    cur(S('cavern', 0.56), 22, 24, 'waterfall'), cur(S('cavern', 0.84), 22, 24, 'waterfall'),
    cur(S('gauntB', 0.8), 26, 26, 'veil'),
  ];
}

/** The Magma Tube Cavern is a drawn `cave` shell round the flat channel (no ceiling in the physics). */
export function buildCalderaTunnels(): TunnelDef[] {
  return [{ branch: MAIN, s0: CAVERN_SHELL.s0, s1: CAVERN_SHELL.s1, height: 34, kind: 'cave' }];
}

// ───────────────────────────── the catastrophe ─────────────────────────────

export function buildCalderaCatastrophes(): CatastropheDef[] {
  const c = CATASTROPHE;
  const mid = calderaWorld(c.splash.s, 0, 0);
  return [{
    id: c.id, name: c.name, kind: 'bridge', triggerLap: c.triggerLap, triggerS: c.triggerS, impactDelay: c.impactDelay,
    x: c.splash.x, y: c.splash.y, z: c.splash.z, dirX: c.dir.x, dirZ: c.dir.z,
    waves: [
      // the splash: a tall ring that crosses the whole basin
      { shape: 'ring', x: c.splash.x, z: c.splash.z, baseY: c.splash.y, dirX: 0, dirZ: 0, speed: 20, amplitude: 3.4, width: 9, halfSpan: 230, duration: 11, delay: 0 },
      // the maelstrom: a second, slower ring that rebounds off the caldera wall
      { shape: 'ring', x: c.splash.x, z: c.splash.z, baseY: c.splash.y, dirX: 0, dirZ: 0, speed: 13, amplitude: 2.6, width: 12, halfSpan: 230, duration: 14, delay: 3.2 },
      // a bore along the rim against the travel direction through the pack
      { shape: 'bore', x: mid.x, z: mid.z, baseY: c.splash.y, dirX: -mid.tx, dirZ: -mid.tz, speed: 24, amplitude: 3.2, width: 12, halfSpan: 44, duration: 12, delay: 0.4 },
    ],
  }];
}
