/**
 * Headless helpers for tests, benchmarks and dev tools: a flat-water drag strip, zero-wave water and a
 * ready-made simulation rig. Not used by the game itself.
 */
import { EventBus } from '../core/EventBus';
import type { ISimulation } from '../core/contracts';
import { BOAT_BY_ID } from '../boats/boatCatalog';
import {
  FIXED_DT, createBoatInput, type BoatId, type BoatInput, type BoatState, type EventMode, type SplinePoint,
  type TrackLayout, type WaveSetSpec,
} from '../core/types';
import { TrackSpline } from '../tracks/TrackSpline';
import { createTestLayout, TEST_WAVES } from '../tracks/testTrack';
import { WaterField } from '../water/AnalyticalWaves';
import { createSimulation } from './Simulation';

export const FLAT_WAVES: WaveSetSpec = {
  windDirDeg: 0, windSpeed: 8, swellAmp: 0, chopAmp: 0, choppiness: 0, seed: 1,
};

/** A long straight (heading -Z from the origin) closed by two wide turns. All features empty; `waves` is the swell multiplier (0 = glassy). */
export function createFlatLayout(lengthM = 9000, halfWidth = 70, waves = 0): TrackLayout {
  const pts: SplinePoint[] = [];
  const p = (x: number, z: number): number =>
    pts.push({ x, y: 0, z, w: halfWidth, waves, wall: 'hard' });
  const step = 250;
  for (let z = 0; z >= -lengthM; z -= step) p(0, z);
  const R = 500;
  for (let i = 1; i < 8; i++) {
    const a = (i / 8) * Math.PI;
    p(-R + R * Math.cos(a), -lengthM - R * Math.sin(a));
  }
  for (let z = -lengthM; z <= 0; z += step) p(-2 * R, z);
  for (let i = 1; i < 8; i++) {
    const a = (i / 8) * Math.PI;
    p(-R - R * Math.cos(a), R * Math.sin(a));
  }
  const base = createTestLayout();
  return {
    ...base,
    laps: 1,
    startS: 40,
    branches: [{ name: 'Strip', kind: 'main', closed: true, risk: 0, targetSpeedKt: 150, points: pts }],
    checkpoints: [], pickups: [], ramps: [], obstacles: [], destructibles: [], rings: [], hazards: [],
    boosters: [], gates: [], curtains: [], tunnels: [], catastrophes: [],
    par: { race: 100, slalom: [60, 70, 80], gauntlet: [60, 70, 80] },
  };
}

/**
 * A drag strip with a steep whitewater chute: flat for 600 m, then an S-shaped drop of ~74 m over ~300 m
 * (peak gradient ~26 degrees), then flat again. Closed by a long climb on the return leg. For robustness tests.
 */
export function createChuteLayout(halfWidth = 60): TrackLayout {
  const pts: SplinePoint[] = [];
  const p = (x: number, y: number, z: number, extra: Partial<SplinePoint> = {}): number =>
    pts.push({ x, y, z, w: halfWidth, waves: 0.4, wall: 'hard', ...extra });
  for (let z = 0; z >= -600; z -= 150) p(0, 0, z);
  const chute: [number, number][] = [[-650, -4], [-700, -18], [-750, -41], [-800, -62], [-850, -72], [-900, -74]];
  for (const [z, y] of chute) p(0, y, z, { slope: 0.8, waves: 0.2 });
  for (let z = -1050; z >= -3000; z -= 150) p(0, -74, z);
  // return leg climbs gently back to y = 0
  for (let i = 1; i < 8; i++) {
    const a = (i / 8) * Math.PI;
    p(-400 + 400 * Math.cos(a), -74, -3000 - 400 * Math.sin(a));
  }
  for (let z = -3000, y = -74; z <= 150; z += 150, y += 74 / 21) p(-800, Math.min(0, y), z);
  for (let i = 1; i < 8; i++) {
    const a = (i / 8) * Math.PI;
    p(-400 - 400 * Math.cos(a), 0, 150 + 400 * Math.sin(a));
  }
  const base = createTestLayout();
  return {
    ...base, laps: 1, startS: 40,
    branches: [{ name: 'Chute', kind: 'main', closed: true, risk: 0, targetSpeedKt: 150, points: pts }],
    checkpoints: [], pickups: [], ramps: [], obstacles: [], destructibles: [], rings: [], hazards: [],
    boosters: [], gates: [], curtains: [], tunnels: [], catastrophes: [],
  };
}

export interface Rig {
  sim: ISimulation;
  spline: TrackSpline;
  water: WaterField;
  bus: EventBus;
  layout: TrackLayout;
  inputs: BoatInput[];
  boats: readonly BoatState[];
  /** Run n fixed ticks. */
  run(ticks: number): void;
}

export interface RigOptions {
  layout?: TrackLayout;
  waves?: WaveSetSpec;
  boats?: readonly BoatId[];
  mode?: EventMode;
  seed?: number;
  unfreeze?: boolean;
}

export function createRig(opts: RigOptions = {}): Rig {
  const layout = opts.layout ?? createTestLayout();
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, opts.waves ?? TEST_WAVES);
  const bus = new EventBus();
  const sim = createSimulation({ layout, spline, water, bus, mode: opts.mode ?? 'arcade', seed: opts.seed });
  const ids = opts.boats ?? ['valkyrie'];
  const inputs: BoatInput[] = [];
  const count = ids.length;
  ids.forEach((id, i) => {
    const b = sim.addBoat(BOAT_BY_ID[id], { pilot: `P${i}`, isPlayer: i === 0 });
    sim.placeOnGrid(b, i, count);
    if (opts.unfreeze ?? true) b.frozen = false;
    inputs.push(createBoatInput());
  });
  return {
    sim, spline, water, bus, layout, inputs, boats: sim.boats,
    run(ticks: number) {
      for (let i = 0; i < ticks; i++) sim.step(inputs, FIXED_DT);
    },
  };
}

/**
 * A forced-GC function for allocation tests: uses --expose-gc when present, otherwise turns the V8 flag on at
 * runtime. Returns null where that is impossible (browsers).
 */
export async function obtainGc(): Promise<(() => void) | null> {
  const existing = (globalThis as { gc?: () => void }).gc;
  if (existing) return existing;
  try {
    const v8Name: string = 'node:v8';
    const vmName: string = 'node:vm';
    const v8 = (await import(/* @vite-ignore */ v8Name)) as { setFlagsFromString(f: string): void };
    const vm = (await import(/* @vite-ignore */ vmName)) as { runInNewContext(code: string): unknown };
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc');
    return typeof gc === 'function' ? (gc as () => void) : null;
  } catch {
    return null;
  }
}

/** Current JS heap size in bytes (Node), or -1. */
export function heapUsed(): number {
  const p = (globalThis as { process?: { memoryUsage?: () => { heapUsed: number } } }).process;
  return p?.memoryUsage ? p.memoryUsage().heapUsed : -1;
}
