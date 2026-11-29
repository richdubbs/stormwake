/**
 * Cinematic menu flyover: a looping camera path along the MAIN line.
 *
 *  - Speed ~38 m/s along the course; the loop period is exactly mainLength / speed, so t = 0 and
 *    t = period give the same pose (everything is periodic in s with integer cycle counts).
 *  - Height 14..42 m above the local water, slow lateral drift (+-40% of the half width), looking 60..100 m
 *    ahead and slightly down.
 *  - Ahead of / inside tunnels it descends smoothly (70 m ramp) to a fraction of the roof height and keeps
 *    to the middle of the channel, so it stays inside the shell.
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

export class Flyover {
  readonly period: number;
  private readonly length: number;
  private readonly speed: number;
  private readonly tunnels: TunnelDef[];
  private readonly cyclesLateral: number;
  private readonly cyclesHeight: number;
  private readonly cyclesLead: number;
  private readonly sample: TrackSample = createTrackSample();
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

  /** Writes the camera position (`outPosition`) at path distance s plus the water height under it. */
  private place(s: number, cycles: number, phase: number, out: THREE.Vector3): number {
    const sp = this.spline;
    const sm = this.sample;
    sp.sampleAt(0, s, 0, sm);
    const tf = this.tunnelFactor(s);
    const openH = 28 + 14 * Math.sin((TAU * this.cyclesHeight * s) / this.length + phase * 0.7);
    const h = lerp(openH, this.tunnelHeight(s), tf);
    const drift = lerp(0.4, 0.16, tf);
    const u = Math.sin((TAU * cycles * s) / this.length + phase) * sm.halfWidth * drift;
    sp.sampleAt(0, s, u, sm);
    out.set(sm.cx + sm.rx * u, sm.y + h, sm.cz + sm.rz * u);
    return sm.y;
  }

  evaluate(t: number, outPosition: THREE.Vector3, outTarget: THREE.Vector3): void {
    const s = wrap(t, this.period) * this.speed;
    const waterY = this.place(s, this.cyclesLateral, 0.6, outPosition);
    if (this.ground) {
      const g = this.ground.heightBelow(outPosition.x, outPosition.z, outPosition.y + 1);
      if (g > -999 && outPosition.y < g + 3) {
        outPosition.y = g + 3;
        this.clamped++;
      }
    }
    const lead = 80 + 20 * Math.sin((TAU * this.cyclesLead * s) / this.length + 1.3);
    const sl = s + lead;
    const tf = this.tunnelFactor(sl);
    this.place(sl, this.cyclesLateral, 0.6, outTarget);
    // look slightly down: aim at ~35% of the camera height above the water ahead (less in a tunnel)
    const camH = outPosition.y - waterY;
    outTarget.y = this.sample.y + lerp(camH * 0.3, 1.2, tf);
  }
}
