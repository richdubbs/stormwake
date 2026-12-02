/**
 * CALDERA ABYSS: everything that stands on the MAIN loop (branch 0). The hidden routes' items are routes.ts's. Every position is
 * anchored on landmarks.ts; no distance is typed in twice.
 *
 * Phase A holds the start, the checkpoints, a few pickups, the cavern tunnel and the lap-2 catastrophe; the rest of the item set
 * follows (see docs/tracks/caldera-layout.md for the whole table).
 */
import type {
  BoosterDef, CatastropheDef, CheckpointDef, CurtainDef, DestructibleDef, GateDef, HazardDef, ObstacleDef, PickupDef, RampDef,
  RingDef, TrackLayout, TunnelDef,
} from '../../../core/types';
import {
  CATASTROPHE, CAVERN_SHELL, CHECKPOINT_SITES, calderaS, calderaWorld,
} from './landmarks';

const MAIN = 0;
const r1 = (v: number): number => Math.round(v * 10) / 10;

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
 * Race par (s) and the one-lap slalom and gauntlet medals [gold, silver, bronze]. PLACEHOLDERS until the scripted drivers have
 * run (docs/tracks/caldera-layout.md says how the final numbers are set).
 */
export function calderaPars(): TrackLayout['par'] {
  return { race: 270, slalom: [62, 70, 80], gauntlet: [66, 74, 84] };
}

// ───────────────────────────── pickups ─────────────────────────────

const pk = (kind: PickupDef['kind'], s: number, u: number): PickupDef => ({ branch: MAIN, s: r1(s), u, kind });

export function buildCalderaPickups(): PickupDef[] {
  const out: PickupDef[] = [];
  // a blue core every 150 m on a gentle weave, so the line is readable end to end
  for (let s = 180; s < calderaS('plateau', 0.9); s += 150) out.push(pk('blue', s, ((Math.round(s / 150) % 3) - 1) * 12));
  return out;
}

// ───────────────────────────── tunnels ─────────────────────────────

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

// ───────────────────────────── not yet placed (Phase B) ─────────────────────────────

export const buildCalderaRings = (): RingDef[] => [];
export const buildCalderaRamps = (): RampDef[] => [];
export const buildCalderaObstacles = (): ObstacleDef[] => [];
export const buildCalderaDestructibles = (): DestructibleDef[] => [];
export const buildCalderaHazards = (): HazardDef[] => [];
export const buildCalderaBoosters = (): BoosterDef[] => [];
export const buildCalderaGates = (): GateDef[] => [];
export const buildCalderaCurtains = (): CurtainDef[] => [];
