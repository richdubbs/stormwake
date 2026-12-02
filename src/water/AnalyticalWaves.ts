/**
 * Deterministic macro water surface, shared by 120 Hz physics (CPU) and the water vertex shader (GPU):
 *   Y = spline base + 8 Gerstner swells + per-boat Kelvin wakes + scripted wave events
 *       (+ on a beat course, core/beatClock's kick swell along the main branch).
 * The GPU side MUST mirror the formulas here (uniforms come from WaterField.waves / .events / .wakes / .beatSwellField).
 */
import { beatSwell, createBeatSwellField, type BeatSwellField, type BeatSwellSample } from '../core/beatClock';
import { DEG, clamp, createRng, saturate, smoothstep } from '../core/math';
import {
  GRAVITY, MAX_BOATS, createTrackCursor, createTrackSample,
  type TrackCursor, type WaterSample, type WaterSampler, type WaveEventSpec, type WaveSetSpec,
} from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';

export { junctionWeight, swellCoverage, type BeatSwellField, type SwellCoverage } from '../core/beatClock';

/**
 * The wave set's beat swell. `calmAt` lists further main-line distances to flatten exactly like a junction (a set piece
 * whose launch must not depend on the music, such as the superjump lip).
 */
export type BeatSwellSpec = NonNullable<WaveSetSpec['beatSwell']> & { calmAt?: readonly number[] };

/**
 * Main-line distance of every side-branch mouth (entry and exit): the beat swell is flat around each of them, because a
 * side route's own water carries no swell and the two surfaces must meet. A hidden route opts out
 * (BranchInfo.swellOptOut, the default for a secret): its way in is a doorway through a wall, and nine of them would
 * flatten most of the lap (the ride's swell is held to at least 60 % of the lap at full strength and at most 25 % flat,
 * beatClock.swellCoverage). The calm spots of WaveSetSpec.beatSwell.calmAt are not mouths of the spline: the
 * field adds them to these (WaterField). Every course with ordinary side routes keeps both joints of each.
 */
export function swellJoints(spline: TrackSpline): number[] {
  const joints: number[] = [];
  for (let b = 1; b < spline.branchCount; b++) {
    const info = spline.branchInfo(b);
    if (info.swellOptOut) continue;
    joints.push(info.entryMainS, info.exitMainS);
  }
  return joints;
}

export interface GerstnerWave {
  dirX: number;
  dirZ: number;
  amplitude: number;
  k: number; // wavenumber 2*pi/wavelength
  omega: number; // deep-water dispersion sqrt(g*k)
  steepness: number; // Q
  phase: number;
}

export const WAVE_COUNT = 8;
export const WAKE_NODES = 24;
export const MAX_WAVE_EVENTS = 12;
export const WAKE_INTERVAL = 0.08; // s between recorded nodes
export const KELVIN_TAN = Math.tan(19.47 * DEG);

export function buildWaveSet(spec: WaveSetSpec): GerstnerWave[] {
  const rng = createRng(spec.seed);
  const swellBase = clamp(spec.windSpeed * 4.2, 30, 85);
  const chopScale = Math.pow(spec.windSpeed / 16, 0.3);
  const lengths = [
    swellBase, swellBase * 0.68, swellBase * 0.47,
    17 * chopScale, 12.5 * chopScale, 8.8 * chopScale, 6.4 * chopScale, 4.6 * chopScale,
  ];
  const amps = [
    spec.swellAmp * 0.5, spec.swellAmp * 0.3, spec.swellAmp * 0.2,
    spec.chopAmp * 0.34, spec.chopAmp * 0.26, spec.chopAmp * 0.18, spec.chopAmp * 0.13, spec.chopAmp * 0.09,
  ];
  const spread = [0, 16, -23, 31, -11, 47, -42, 63];
  const totalQ = Math.min(0.85, spec.choppiness * 0.45);
  return lengths.map((wavelength, i) => {
    const angle = (spec.windDirDeg + spread[i]! + (rng() - 0.5) * 10) * DEG;
    const k = (2 * Math.PI) / wavelength;
    const amplitude = amps[i]!;
    return {
      dirX: -Math.sin(angle),
      dirZ: -Math.cos(angle),
      amplitude,
      k,
      omega: Math.sqrt(GRAVITY * k),
      steepness: Math.min(1, totalQ / Math.max(1e-4, k * amplitude * WAVE_COUNT)),
      phase: rng() * Math.PI * 2,
    };
  });
}

/** Swell multiplier for a track sample. Steep chutes flatten the swell. */
export const swellScale = (waves: number, slope: number): number => waves * (1 - 0.7 * saturate(slope));

export interface WakeNode {
  x: number; y: number; z: number;
  dirX: number; dirZ: number;
  speed: number;
  beam: number;
  strength: number; // 0..1.5, scales with hull mass
  t: number;
}

export interface WakeTrail {
  nodes: WakeNode[]; // ring buffer
  head: number; // index of the newest node
  count: number;
}

export interface WaveEvent extends WaveEventSpec {
  active: boolean;
  t0: number;
}

export class WaterField implements WaterSampler {
  readonly waves: GerstnerWave[];
  readonly wakes: WakeTrail[] = Array.from({ length: MAX_BOATS }, () => ({
    nodes: Array.from({ length: WAKE_NODES }, () => ({
      x: 0, y: 0, z: 0, dirX: 0, dirZ: -1, speed: 0, beam: 2.6, strength: 1, t: -1e9,
    })),
    head: 0,
    count: 0,
  }));
  readonly events: WaveEvent[] = Array.from({ length: MAX_WAVE_EVENTS }, () => ({
    active: false, t0: 0, shape: 'ring' as const, x: 0, z: 0, baseY: 0, dirX: 0, dirZ: -1,
    speed: 0, amplitude: 0, width: 1, halfSpan: 0, duration: 0, delay: 0,
  }));

  /**
   * Constants of the beat course's travelling swell (wavelength = lambda, joints = side-branch mouths, gain), or null
   * on every other course. The water mesh builder and shader must use this same object.
   */
  readonly beatSwellField: BeatSwellField | null;

  private readonly cursor = createTrackCursor();
  private readonly track = createTrackSample();
  private readonly disp = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
  private readonly beat: BeatSwellSample = { h: 0, dhds: 0 };

  constructor(readonly spline: TrackSpline, spec: WaveSetSpec) {
    this.waves = buildWaveSet(spec);
    const beat: BeatSwellSpec | undefined = spec.beatSwell;
    this.beatSwellField = beat
      ? createBeatSwellField(spline.mainLength, [...swellJoints(spline), ...(beat.calmAt ?? [])], beat)
      : null;
  }

  /**
   * The beat swell at main-line distance mainS: height h and dh/dmainS. Callers pass main-branch positions only (side
   * branches carry no swell). Returns a shared object; zeros on a course without a beat swell.
   */
  beatSwellAt(mainS: number, t: number): Readonly<BeatSwellSample> {
    const out = this.beat;
    if (this.beatSwellField) return beatSwell(mainS, t, this.beatSwellField, out);
    out.h = 0;
    out.dhds = 0;
    return out;
  }

  /**
   * Vertical wave motion of a floating course item anchored at (x, y, z): the Gerstner swell, scripted wave events and,
   * on the main branch of a beat course, the beat swell. No boat wakes. `scale` is swellScale() of the track sample at
   * the anchor; `mainS` is its main-line distance, or -1 on a side branch. Add the result to the authored height, so
   * aerial items keep their altitude. The pickup grab test and the pickup visuals must both use this.
   */
  floatOffset(x: number, y: number, z: number, t: number, scale: number, mainS: number): number {
    let h = this.swellAt(x, z, t, scale).y + this.eventHeight(x, y, z, t);
    if (this.beatSwellField && mainS >= 0) h += this.beatSwellAt(mainS, t).h;
    return h;
  }

  /** Forward Gerstner: displacement and normal of the surface particle whose rest position is (x0,z0). */
  displacement(x0: number, z0: number, t: number, scale: number): Readonly<WaterField['disp']> {
    let dx = 0;
    let dy = 0;
    let dz = 0;
    let nx = 0;
    let ny = 1;
    let nz = 0;
    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i]!;
      const theta = w.k * (w.dirX * x0 + w.dirZ * z0) - w.omega * t + w.phase;
      const s = Math.sin(theta);
      const c = Math.cos(theta);
      const a = w.amplitude * scale;
      dx -= w.steepness * a * w.dirX * s;
      dz -= w.steepness * a * w.dirZ * s;
      dy += a * c;
      nx += w.k * a * w.dirX * s;
      nz += w.k * a * w.dirZ * s;
      ny -= w.steepness * w.k * a * c;
    }
    const d = this.disp;
    d.x = dx;
    d.y = dy;
    d.z = dz;
    const l = Math.hypot(nx, ny, nz) || 1;
    d.nx = nx / l;
    d.ny = ny / l;
    d.nz = nz / l;
    return d;
  }

  /** Swell at a world XZ position (inverts the horizontal Gerstner motion by fixed-point iteration). */
  private swellAt(x: number, z: number, t: number, scale: number): Readonly<WaterField['disp']> {
    let x0 = x;
    let z0 = z;
    for (let i = 0; i < 2; i++) {
      const d = this.displacement(x0, z0, t, scale);
      x0 = x - d.x;
      z0 = z - d.z;
    }
    return this.displacement(x0, z0, t, scale);
  }

  recordWake(
    boat: number, x: number, y: number, z: number, dirX: number, dirZ: number,
    speed: number, beam: number, strength: number, t: number,
  ): void {
    const trail = this.wakes[boat];
    if (!trail) return;
    if (trail.count > 0 && t - trail.nodes[trail.head]!.t < WAKE_INTERVAL) return;
    trail.head = (trail.head + 1) % WAKE_NODES;
    trail.count = Math.min(WAKE_NODES, trail.count + 1);
    const n = trail.nodes[trail.head]!;
    n.x = x; n.y = y; n.z = z; n.dirX = dirX; n.dirZ = dirZ;
    n.speed = speed; n.beam = beam; n.strength = strength; n.t = t;
  }

  clearWake(boat: number): void {
    const trail = this.wakes[boat];
    if (trail) trail.count = 0;
  }

  /** Height contributed by Kelvin wakes: raised arms at ~19.47 deg and a flattened centre trough. */
  wakeHeight(x: number, y: number, z: number, t: number, ignoreBoat = -1): number {
    let total = 0;
    for (let b = 0; b < this.wakes.length; b++) {
      const trail = this.wakes[b]!;
      if (b === ignoreBoat || trail.count < 2) continue;
      const newest = trail.nodes[trail.head]!;
      if (Math.abs(x - newest.x) > 230 || Math.abs(z - newest.z) > 230) continue;
      let travelled = 0;
      let bestD2 = 45 * 45;
      let bestAlong = 0;
      let bestLateral = 0;
      let bestNode: WakeNode | null = null;
      let prev = newest;
      for (let k = 1; k < trail.count; k++) {
        const node = trail.nodes[(trail.head - k + WAKE_NODES) % WAKE_NODES]!;
        const ax = node.x - prev.x;
        const az = node.z - prev.z;
        const len = Math.hypot(ax, az);
        if (len > 40) break; // teleport (reset): stop the trail here
        if (len > 1e-3) {
          const u = clamp(((x - prev.x) * ax + (z - prev.z) * az) / (len * len), 0, 1);
          const px = x - (prev.x + ax * u);
          const pz = z - (prev.z + az * u);
          const d2 = px * px + pz * pz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestAlong = travelled + len * u;
            bestLateral = Math.sqrt(d2);
            bestNode = node;
          }
          travelled += len;
        }
        prev = node;
      }
      if (!bestNode || Math.abs(y - bestNode.y) > 6) continue;
      // Faded rather than cut, so a steep spillway shows no step where a wake runs out of height reach.
      const level = 1 - smoothstep(4.5, 6, Math.abs(y - bestNode.y));
      const age = t - bestNode.t;
      if (age > 4) continue;
      const amp = 0.6 * Math.min(1.3, bestNode.speed / 55) * bestNode.strength *
        Math.exp(-bestAlong / 70) * smoothstep(1, 8, bestAlong) * (1 - smoothstep(2.4, 4, age)) * level;
      if (amp < 0.005) continue;
      const arm = Math.min(22, bestNode.beam * 0.5 + KELVIN_TAN * bestAlong);
      const ridge = (bestLateral - arm) / 1.5;
      total += amp * Math.exp(-ridge * ridge);
      const core = arm * 0.62;
      if (bestLateral < core) {
        const q = bestLateral / core;
        total -= amp * 0.28 * (1 - q * q);
      }
    }
    return clamp(total, -0.8, 1.6);
  }

  addEvent(spec: WaveEventSpec, now: number): void {
    let slot = this.events.find((e) => !e.active || now > e.t0 + e.duration);
    if (!slot) slot = this.events.reduce((a, b) => (a.t0 < b.t0 ? a : b));
    Object.assign(slot, spec, { active: true, t0: now + spec.delay });
  }

  eventHeight(x: number, y: number, z: number, t: number): number {
    let total = 0;
    for (let i = 0; i < this.events.length; i++) {
      const e = this.events[i]!;
      if (!e.active) continue;
      const age = t - e.t0;
      if (age < 0 || age > e.duration || Math.abs(y - e.baseY) > 12) continue;
      const envelope = smoothstep(0, 0.35, age) * (1 - smoothstep(e.duration * 0.65, e.duration, age)) *
        (1 - smoothstep(9, 12, Math.abs(y - e.baseY)));
      const front = e.speed * age;
      const dx = x - e.x;
      const dz = z - e.z;
      if (e.shape === 'ring') {
        const d = Math.hypot(dx, dz);
        if (d > e.halfSpan) continue;
        const a = (d - front) / e.width;
        const b = (d - front + 2.2 * e.width) / e.width;
        const spread = 1 / (1 + front / 70);
        const edge = 1 - smoothstep(e.halfSpan * 0.75, e.halfSpan, d);
        total += e.amplitude * envelope * spread * edge * (Math.exp(-a * a) - 0.35 * Math.exp(-b * b));
      } else {
        const along = dx * e.dirX + dz * e.dirZ;
        const across = Math.abs(dx * -e.dirZ + dz * e.dirX);
        if (across > e.halfSpan) continue;
        const a = (along - front) / e.width;
        const b = (along - front + 2.6 * e.width) / (e.width * 1.4);
        const edge = 1 - smoothstep(e.halfSpan * 0.8, e.halfSpan, across);
        total += e.amplitude * envelope * edge * (Math.exp(-a * a) + 0.3 * Math.exp(-b * b));
      }
    }
    return total;
  }

  sample(
    x: number, y: number, z: number, t: number,
    cursor: TrackCursor | null, out: WaterSample, ignoreBoat = -1,
  ): WaterSample {
    const c = this.cursor;
    if (cursor) {
      c.branch = cursor.branch;
      c.s = cursor.s;
      c.mainS = cursor.mainS;
    } else {
      c.branch = -1;
    }
    const q = this.spline.project(x, y, z, c, this.track);
    const swell = this.swellAt(x, z, t, swellScale(q.waves, q.slope));
    let nx = swell.nx / swell.ny;
    let nz = swell.nz / swell.ny;
    const swellY = swell.y;

    // Gradient of the spline base surface.
    const h = Math.hypot(q.tx, q.tz) || 1;
    const alongGrad = q.ty / h;
    nx -= (q.tx / h) * alongGrad + q.rx * q.bankTan;
    nz -= (q.tz / h) * alongGrad + q.rz * q.bankTan;

    // Beat swell (main branch only): part of the base surface. dh/ds is per metre of arc; h converts to horizontal.
    let kick = 0;
    if (this.beatSwellField && q.branch === 0) {
      const swellBeat = this.beatSwellAt(q.mainS, t);
      kick = swellBeat.h;
      const grad = swellBeat.dhds / h;
      nx -= (q.tx / h) * grad;
      nz -= (q.tz / h) * grad;
    }

    const wake = this.wakeHeight(x, y, z, t, ignoreBoat);
    const event = this.eventHeight(x, y, z, t);
    if (wake !== 0 || event !== 0) {
      const E = 0.6;
      const here = wake + event;
      const dxh = this.wakeHeight(x + E, y, z, t, ignoreBoat) + this.eventHeight(x + E, y, z, t);
      const dzh = this.wakeHeight(x, y, z + E, t, ignoreBoat) + this.eventHeight(x, y, z + E, t);
      nx -= (dxh - here) / E;
      nz -= (dzh - here) / E;
    }
    const l = Math.hypot(nx, 1, nz);
    out.height = q.y + kick + swellY + wake + event;
    out.nx = nx / l;
    out.ny = 1 / l;
    out.nz = nz / l;
    out.flowX = q.flowX;
    out.flowZ = q.flowZ;
    out.slope = q.slope;
    out.wake = wake;
    return out;
  }

  clear(): void {
    for (const trail of this.wakes) trail.count = 0;
    for (const e of this.events) e.active = false;
  }
}
