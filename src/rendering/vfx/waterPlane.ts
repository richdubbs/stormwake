/**
 * Local water surface for the GPU: a base plane (spline elevation and banking) plus, when the
 * sampler exposes its Gerstner set (WaterField does), the same swell evaluated per particle.
 */
import type { WaveEventSpec, WaterSampler, WaterSample, TrackCursor, TrackSample } from '../../core/types';
import { createTrackSample, createWaterSample } from '../../core/types';
import { swellScale, type GerstnerWave } from '../../water/AnalyticalWaves';
import type { EmitParams } from './commands';
import { GPU_WAVES, type SharedUniforms } from './uniforms';

export interface WaterPlane {
  /** Surface height at the probe point. */
  height: number;
  a: number;
  gx: number;
  gz: number;
  scale: number;
}

export const createWaterPlane = (): WaterPlane => ({ height: 0, a: -1e5, gx: 0, gz: 0, scale: 0 });

const SLOPE_STEP = 4;
/** Steeper than any water on either track (the 26 degree spillway is 0.49). */
const MAX_SLOPE = 0.65;

export function applyPlane(plane: WaterPlane, params: EmitParams): void {
  params.floorA = plane.a;
  params.floorGx = plane.gx;
  params.floorGz = plane.gz;
  params.floorScale = plane.scale;
}

interface MaybeWaterField {
  waves?: readonly GerstnerWave[];
  /** WaterField exposes its spline, which knows the exact slope, banking and swell under a point. */
  spline?: { project(x: number, y: number, z: number, cursor: TrackCursor | null, out: TrackSample): TrackSample };
  events?: readonly (WaveEventSpec & { active: boolean })[];
}

export class WaterProbe {
  private source: WaterSampler | null = null;
  private waves: readonly GerstnerWave[] | null = null;
  private spline: MaybeWaterField['spline'] | null = null;
  private readonly track: TrackSample = createTrackSample();
  private readonly sampleOut: WaterSample = createWaterSample();
  private time = 0;

  constructor(private readonly u: SharedUniforms) {}

  /** Upload the swell set whenever the water source changes (a new track). */
  bind(water: WaterSampler, time: number): void {
    this.time = time;
    if (water === this.source) return;
    this.source = water;
    const waves = (water as WaterSampler & MaybeWaterField).waves;
    this.waves = waves && waves.length > 0 ? waves : null;
    this.spline = (water as WaterSampler & MaybeWaterField).spline ?? null;
    for (let i = 0; i < GPU_WAVES; i++) {
      const w = this.waves?.[i];
      this.u.waveData.a[i]!.set(w ? w.dirX : 1, w ? w.dirZ : 0, w ? w.k : 0.1, w ? w.omega : 1);
      this.u.waveData.b[i]!.set(w ? w.amplitude : 0, w ? w.steepness : 0, w ? w.phase : 0, 0);
    }
  }

  /** Same approximation as the compute kernel (one horizontal inversion step). */
  swell(x: number, z: number, scale: number): number {
    const waves = this.waves;
    if (!waves) return 0;
    const n = Math.min(GPU_WAVES, waves.length);
    let dx = 0;
    let dz = 0;
    for (let i = 0; i < n; i++) {
      const w = waves[i]!;
      const push = w.steepness * w.amplitude * scale *
        Math.sin(w.k * (w.dirX * x + w.dirZ * z) - w.omega * this.time + w.phase);
      dx -= push * w.dirX;
      dz -= push * w.dirZ;
    }
    let y = 0;
    for (let i = 0; i < n; i++) {
      const w = waves[i]!;
      y += w.amplitude * scale *
        Math.cos(w.k * (w.dirX * (x - dx) + w.dirZ * (z - dz)) - w.omega * this.time + w.phase);
    }
    return y;
  }

  /**
   * Plane under a one-shot effect, which has no boat to take a track sample from. With a WaterField
   * the spline gives the slope, banking and swell scale exactly. For any other sampler the base slope
   * is measured a few metres either side of the point, with the swell and any wake removed so that
   * only the underlying surface tilts the plane. A big step (channel edge, waterfall lip) is not a
   * slope and leaves that axis flat.
   */
  probeBurst(x: number, y: number, z: number, out: WaterPlane): WaterPlane {
    if (this.spline) {
      const q = this.spline.project(x, y, z, null, this.track);
      const run = Math.hypot(q.tx, q.tz) || 1;
      const grade = q.ty / run;
      return this.probe(
        x, y, z, null, -1,
        (q.tx / run) * grade + q.rx * q.bankTan, (q.tz / run) * grade + q.rz * q.bankTan, q.waves, q.slope, out,
      );
    }
    this.probe(x, y, z, null, -1, 0, 0, 1, 0, out);
    // Query at the surface, so stacked channels resolve to the one under the effect.
    const level = out.height;
    const scale = out.scale;
    const gx = this.gradient(x, level, z, SLOPE_STEP, 0, scale);
    const gz = this.gradient(x, level, z, 0, SLOPE_STEP, scale);
    out.gx = gx;
    out.gz = gz;
    out.a = level - (scale > 0 ? this.swell(x, z, scale) : 0) - gx * x - gz * z;
    return out;
  }

  private gradient(x: number, y: number, z: number, dx: number, dz: number, scale: number): number {
    const run = 2 * (dx + dz);
    const rise = this.base(x + dx, y + (dx + dz) * 0.5, z + dz, scale) -
      this.base(x - dx, y - (dx + dz) * 0.5, z - dz, scale);
    const slope = rise / run;
    return Math.abs(slope) <= MAX_SLOPE ? slope : 0;
  }

  private base(x: number, y: number, z: number, scale: number): number {
    const s = this.source!.sample(x, y, z, this.time, null, this.sampleOut, -1);
    return s.height - s.wake - (scale > 0 ? this.swell(x, z, scale) : 0);
  }

  /**
   * Fill `out` for a point. `gx`/`gz` are the base surface gradient (from the track sample),
   * `waves`/`slope` its swell multipliers.
   */
  probe(
    x: number, y: number, z: number, cursor: TrackCursor | null, ignoreBoat: number,
    gx: number, gz: number, waves: number, slope: number, out: WaterPlane,
  ): WaterPlane {
    const water = this.source!;
    const s = water.sample(x, y, z, this.time, cursor, this.sampleOut, ignoreBoat);
    const scale = this.waves ? swellScale(waves, slope) : 0;
    const swell = scale > 0 ? this.swell(x, z, scale) : 0;
    out.height = s.height;
    out.scale = scale;
    out.gx = gx;
    out.gz = gz;
    out.a = s.height - swell - gx * x - gz * z;
    return out;
  }
}
