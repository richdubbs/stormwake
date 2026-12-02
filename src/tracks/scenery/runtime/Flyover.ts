/**
 * Cinematic menu flyover: a looping camera path along the MAIN line.
 *
 *  - Speed ~38 m/s along the course; the loop period is exactly mainLength / speed, so t = 0 and
 *    t = period give the same pose (everything is periodic in s with integer cycle counts).
 *  - Height 14..42 m above the local water, slow lateral drift (+-40% of the half width), looking 60..100 m
 *    ahead and slightly down.
 *  - Ahead of / inside tunnels it descends smoothly (70 m ramp) to a fraction of the roof height and keeps
 *    to the middle of the channel, so it stays inside the shell.
 *  - The path is PRE-SOLVED against the terrain at construction (a periodic table every 3 m of `s`): wherever a surface
 *    (a stacked branch's pipe or roof, a spiral wall, a cliff) would come within 3 m of the camera, the lateral offset is
 *    biased to the free side first (a cost over three lateral probes and the overhead), the bias is dilated and blurred
 *    along `s` (>= 30 m ramps), and any height still missing is added as a dilated-then-blurred lift. So the camera is
 *    clear by construction and its motion stays smooth.
 *  - Safety net: the camera is never allowed below the highest terrain surface under it + 3 m
 *    (`ground.heightBelow`); in a healthy track this clamp never engages (tests check it).
 *  - `evaluate` is allocation-free.
 */
import type * as THREE from 'three/webgpu';
import { clamp, lerp, smoothstep, wrap, wrapDelta } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { TrackSample, TunnelDef } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { GroundIndex } from '../terrain/GroundIndex';

export const FLYOVER_SPEED = 38;
const TAU = Math.PI * 2;

/** Table spacing along the main line (m). */
const STEP = 3;
/** Extra lateral offsets tried when the base path would come within CLEAR of a surface (fractions of the half width). */
const BIAS = [0, -0.2, 0.2, -0.4, 0.4, -0.6, 0.6, -0.8, 0.8] as const;
/** Required clearance over any surface under the camera (m). */
const CLEAR = 3.5;
/** Lateral probe offsets around the camera (m): a pipe wall 5 m beside the lens is as good as under it. */
const PROBES = [-6, 0, 6] as const;
/** Dilate + blur window of the solved bias / lift, in table samples (30 m). */
const WIN = 10;
/**
 * Passing UNDER a surface that is stacked over the path (the floor of a raised channel, a bridge deck): looked for from this far
 * above the local water (m), and only done when at least UNDER_ROOM metres of air remain under the surface after the CLEAR margin;
 * the camera never goes lower than UNDER_MIN above the water for it.
 */
const UNDER_FROM = 4;
const UNDER_ROOM = 6;
const UNDER_MIN = 5;

export class Flyover {
  readonly period: number;
  private readonly length: number;
  private readonly speed: number;
  private readonly tunnels: TunnelDef[];
  private readonly cyclesLateral: number;
  private readonly cyclesHeight: number;
  private readonly cyclesLead: number;
  private readonly sample: TrackSample = createTrackSample();
  /** Number of table entries (the path is periodic in s with period `length`). */
  private readonly n: number;
  private readonly tx: Float64Array;
  private readonly ty: Float64Array;
  private readonly tz: Float64Array;
  /** Water height under the camera and the tunnel factor at every table entry. */
  private readonly tw: Float64Array;
  private readonly tf: Float64Array;
  /** Largest lift the solver had to add on top of the lateral bias (diagnostics / tests). */
  maxLift = 0;
  /** Number of evaluations where the terrain safety clamp had to lift the camera (diagnostics). */
  clamped = 0;

  constructor(private readonly spline: TrackSpline, tunnels: readonly TunnelDef[], private readonly ground: GroundIndex | null) {
    this.length = spline.mainLength;
    this.period = this.length / FLYOVER_SPEED;
    this.speed = FLYOVER_SPEED;
    this.tunnels = tunnels.filter((t) => t.branch === 0);
    this.cyclesLateral = Math.max(1, Math.round(this.length / 380));
    this.cyclesHeight = Math.max(1, Math.round(this.length / 640));
    this.cyclesLead = Math.max(1, Math.round(this.length / 900));
    this.n = Math.max(8, Math.round(this.length / STEP));
    this.tx = new Float64Array(this.n);
    this.ty = new Float64Array(this.n);
    this.tz = new Float64Array(this.n);
    this.tw = new Float64Array(this.n);
    this.tf = new Float64Array(this.n);
    this.solve();
  }

  /** 0 in open water .. 1 inside a main-line tunnel, with 60 m ramps before the portal and after the exit. */
  private tunnelFactor(s: number): number {
    let f = 0;
    for (const t of this.tunnels) {
      const a = wrapDelta(s, t.s0, this.length);
      const b = wrapDelta(s, t.s1, this.length);
      const v = smoothstep(-70, -10, a) * (1 - smoothstep(10, 70, b));
      if (v > f) f = v;
    }
    return f;
  }

  private tunnelHeight(s: number): number {
    let h = 14;
    let best = -1;
    for (const t of this.tunnels) {
      const a = wrapDelta(s, t.s0, this.length);
      const b = wrapDelta(s, t.s1, this.length);
      const v = smoothstep(-70, -10, a) * (1 - smoothstep(10, 70, b));
      if (v > best) { best = v; h = t.height * (t.kind === 'cave' ? 0.3 : 0.38); }
    }
    return clamp(h, 3.5, 12);
  }

  /** Base path (before the terrain solve): lateral offset u and height h above the water at s. */
  private base(s: number, cycles: number, phase: number, hw: number, tf: number): { u: number; h: number } {
    const openH = 28 + 14 * Math.sin((TAU * this.cyclesHeight * s) / this.length + phase * 0.7);
    const h = lerp(openH, this.tunnelHeight(s), tf);
    const drift = lerp(0.4, 0.16, tf);
    return { u: Math.sin((TAU * cycles * s) / this.length + phase) * hw * drift, h };
  }

  /** Lift (m) the terrain demands at camera position (x, y, z), plus a penalty for a surface just overhead. */
  private demand(x: number, y: number, z: number, rx: number, rz: number): number {
    const g = this.ground;
    if (!g) return 0;
    let need = 0;
    for (const o of PROBES) {
      const px = x + rx * o;
      const pz = z + rz * o;
      const below = g.heightBelow(px, pz, y + 1);
      if (below > -999 && below + CLEAR > y) need = Math.max(need, below + CLEAR - y);
    }
    return need;
  }

  private overhead(x: number, y: number, z: number, rx: number, rz: number): number {
    const g = this.ground;
    if (!g) return 0;
    let pen = 0;
    for (const o of PROBES) {
      const above = g.lowestAbove(x + rx * o, z + rz * o, y + 0.5);
      if (above > -999 && above < y + 14) pen = Math.max(pen, (14 - (above - y)) * 0.4);
    }
    return pen;
  }

  /**
   * Metres the base height `y` must come down to pass UNDER the lowest surface stacked over the camera (at its own x, z: the open
   * water of the channel, where a wall never stands), or 0 when nothing is over the path, when it is above the base height anyway,
   * or when there is not UNDER_ROOM of air under it. Inside tunnels (tf > 0.5) the path is already low and enclosed.
   */
  private underNeed(x: number, y: number, z: number, water: number, tf: number): number {
    const g = this.ground;
    if (!g || tf > 0.5) return 0;
    const roof = g.lowestAbove(x, z, water + UNDER_FROM);
    if (roof <= -999) return 0;
    const cap = roof - CLEAR;
    return cap >= water + UNDER_ROOM && y > cap ? y - cap : 0;
  }

  /** Solve the periodic camera table: lateral bias first, then a smooth height lift for whatever is left. */
  private solve(): void {
    const n = this.n;
    const sp = this.spline;
    const sm = this.sample;
    const ds = this.length / n;
    const bias = new Float64Array(n);
    const hw = new Float64Array(n);
    const u0 = new Float64Array(n);
    const h0 = new Float64Array(n);
    // 1. per entry: pick the lateral bias with the lowest cost
    for (let i = 0; i < n; i++) {
      const s = i * ds;
      sp.sampleAt(0, s, 0, sm);
      const w = sm.halfWidth;
      const tf = this.tunnelFactor(s);
      const b = this.base(s, this.cyclesLateral, 0.6, w, tf);
      hw[i] = w; u0[i] = b.u; h0[i] = b.h; this.tf[i] = tf;
      if (!this.ground || tf > 0.5) continue;
      let bestCost = Infinity;
      let bestB = 0;
      for (let k = 0; k < BIAS.length; k++) {
        const bb = BIAS[k]!;
        const u = clamp(b.u + bb * w, -0.8 * w, 0.8 * w);
        sp.sampleAt(0, s, u, sm);
        const x = sm.cx + sm.rx * u;
        const z = sm.cz + sm.rz * u;
        const y = sm.y + b.h;
        const cost = this.demand(x, y, z, sm.rx, sm.rz) + this.overhead(x, y, z, sm.rx, sm.rz) + 0.6 * Math.abs(bb);
        if (cost < bestCost - 1e-6) { bestCost = cost; bestB = u - b.u; }
        if (cost <= 0.001) break;
      }
      bias[i] = bestB;
    }
    // 2. dilate (largest magnitude in the window) and blur the lateral bias along s so it ramps in and out gently
    const smoothBias = this.blur(this.dilateAbs(bias), 2);
    // 3. positions with the final bias; remaining demand becomes a dilated + blurred lift
    const lift = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * ds;
      const u = clamp(u0[i]! + smoothBias[i]!, -0.85 * hw[i]!, 0.85 * hw[i]!);
      sp.sampleAt(0, s, u, sm);
      const x = sm.cx + sm.rx * u;
      const z = sm.cz + sm.rz * u;
      this.tx[i] = x; this.tz[i] = z; this.tw[i] = sm.y;
      this.ty[i] = sm.y + h0[i]!;
      lift[i] = this.demand(x, this.ty[i]!, z, sm.rx, sm.rz);
    }
    const smoothLift = this.blur(this.dilateMax(lift), 2);
    for (let i = 0; i < n; i++) {
      this.ty[i] = this.ty[i]! + smoothLift[i]!;
      if (smoothLift[i]! > this.maxLift) this.maxLift = smoothLift[i]!;
    }
    // 4. a surface stacked over the path (a raised channel's floor crossing the canal) is passed UNDER: wherever the height would be
    //    at or over it, it comes down to just below it. Dilated by twice the blur window, so the blur cannot leave the dive shallower
    //    than the surface demands at its own sample, and the dive ramps in and out smoothly.
    const under = new Float64Array(n);
    for (let i = 0; i < n; i++) under[i] = this.underNeed(this.tx[i]!, this.ty[i]!, this.tz[i]!, this.tw[i]!, this.tf[i]!);
    const smoothUnder = this.blur(this.dilateMax(under, 2 * WIN), 2);
    for (let i = 0; i < n; i++) {
      if (smoothUnder[i]! <= 0) continue;
      // fades out as the path enters a tunnel (its height there is the tunnel's own)
      const fade = 1 - smoothstep(0.6, 0.95, this.tf[i]!);
      this.ty[i] = Math.min(this.ty[i]!, Math.max(this.tw[i]! + UNDER_MIN, this.ty[i]! - smoothUnder[i]! * fade));
    }
  }

  private dilateAbs(a: Float64Array): Float64Array {
    const n = a.length;
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let k = -WIN; k <= WIN; k++) {
        const v = a[(i + k + n * 4) % n]!;
        if (Math.abs(v) > Math.abs(best)) best = v;
      }
      out[i] = best;
    }
    return out;
  }

  private dilateMax(a: Float64Array, win = WIN): Float64Array {
    const n = a.length;
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let k = -win; k <= win; k++) best = Math.max(best, a[(i + k + n * 4) % n]!);
      out[i] = best;
    }
    return out;
  }

  /** Periodic box blur of half window WIN, `passes` times (never lower than the dilated minimum it was built from). */
  private blur(a: Float64Array, passes: number): Float64Array {
    const n = a.length;
    let cur = a;
    const w = 2 * WIN + 1;
    for (let p = 0; p < passes; p++) {
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let k = -WIN; k <= WIN; k++) sum += cur[(i + k + n * 4) % n]!;
        out[i] = sum / w;
      }
      cur = out;
    }
    return cur;
  }

  /** Writes the table pose at path distance s (linear between entries); returns the water height under it. */
  private at(s: number, out: THREE.Vector3): number {
    const f = (wrap(s, this.length) / this.length) * this.n;
    const i0 = Math.floor(f) % this.n;
    const i1 = (i0 + 1) % this.n;
    const t = f - Math.floor(f);
    out.set(
      this.tx[i0]! + (this.tx[i1]! - this.tx[i0]!) * t,
      this.ty[i0]! + (this.ty[i1]! - this.ty[i0]!) * t,
      this.tz[i0]! + (this.tz[i1]! - this.tz[i0]!) * t,
    );
    this.lastTf = this.tf[i0]! + (this.tf[i1]! - this.tf[i0]!) * t;
    return this.tw[i0]! + (this.tw[i1]! - this.tw[i0]!) * t;
  }

  private lastTf = 0;

  evaluate(t: number, outPosition: THREE.Vector3, outTarget: THREE.Vector3): void {
    const s = wrap(t, this.period) * this.speed;
    const waterY = this.at(s, outPosition);
    if (this.ground) {
      const g = this.ground.heightBelow(outPosition.x, outPosition.z, outPosition.y + 1);
      if (g > -999 && outPosition.y < g + 3) {
        outPosition.y = g + 3;
        this.clamped++;
      }
    }
    const lead = 80 + 20 * Math.sin((TAU * this.cyclesLead * s) / this.length + 1.3);
    const waterT = this.at(s + lead, outTarget);
    const tf = this.lastTf;
    // look slightly down: aim at ~35% of the camera height above the water ahead (less in a tunnel)
    const camH = outPosition.y - waterY;
    outTarget.y = waterT + lerp(camH * 0.3, 1.2, tf);
  }
}
