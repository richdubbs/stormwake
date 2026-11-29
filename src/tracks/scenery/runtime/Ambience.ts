/**
 * Ambience probe: 0..1 "tunnel" and "waterfall" proximity for audio / effects at a world position.
 *
 * Tunnels: precomputed centre-line polylines of each layout.tunnels entry (+ 20 m beyond each portal).
 * A query finds the nearest polyline sample in 3D (stacked channels stay separate), projects the point on
 * its tangent for an UNCLAMPED distance along the branch, and multiplies three smooth factors:
 *   along   ~12 m fade centred on each portal,
 *   lateral 1 -> 0 over the 5 m outside the shell side walls,
 *   height  1 -> 0 over 4 m above the roof / 4 m under the seabed.
 * Waterfalls: max over ctx.waterfalls of 1 - smoothstep(0.4 r, r, distance).
 * `query` writes into ONE reused result object (no allocation). Callers must read it before the next call.
 */
import { smoothstep } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { TrackSample, TunnelDef } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { AmbienceSource } from '../kit/types';

interface TunnelProbe {
  def: TunnelDef;
  n: number;
  s: Float32Array;
  x: Float32Array; y: Float32Array; z: Float32Array;
  tx: Float32Array; ty: Float32Array; tz: Float32Array;
  rx: Float32Array; rz: Float32Array;
  hw: Float32Array;
  depth: Float32Array;
  minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
}

export interface AmbienceResult { tunnel: number; waterfall: number }

const STEP = 6;

export class AmbienceProbe {
  readonly result: AmbienceResult = { tunnel: 0, waterfall: 0 };
  private readonly probes: TunnelProbe[] = [];

  constructor(spline: TrackSpline, tunnels: readonly TunnelDef[], private readonly waterfalls: readonly AmbienceSource[]) {
    const tmp: TrackSample = createTrackSample();
    for (const def of tunnels) {
      if (def.branch >= spline.branchCount) continue;
      const len = spline.length(def.branch);
      const a = Math.max(0, def.s0 - 20);
      const b = Math.min(len, def.s1 + 20);
      const n = Math.max(2, Math.ceil((b - a) / STEP) + 1);
      const p: TunnelProbe = {
        def, n, s: new Float32Array(n), x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n),
        tx: new Float32Array(n), ty: new Float32Array(n), tz: new Float32Array(n),
        rx: new Float32Array(n), rz: new Float32Array(n), hw: new Float32Array(n), depth: new Float32Array(n),
        minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity,
      };
      for (let i = 0; i < n; i++) {
        const s = a + ((b - a) * i) / (n - 1);
        spline.sampleAt(def.branch, s, 0, tmp);
        p.s[i] = s; p.x[i] = tmp.cx; p.y[i] = tmp.cy; p.z[i] = tmp.cz;
        p.tx[i] = tmp.tx; p.ty[i] = tmp.ty; p.tz[i] = tmp.tz; p.rx[i] = tmp.rx; p.rz[i] = tmp.rz;
        p.hw[i] = tmp.halfWidth; p.depth[i] = tmp.depth;
        p.minX = Math.min(p.minX, tmp.cx - tmp.halfWidth); p.maxX = Math.max(p.maxX, tmp.cx + tmp.halfWidth);
        p.minZ = Math.min(p.minZ, tmp.cz - tmp.halfWidth); p.maxZ = Math.max(p.maxZ, tmp.cz + tmp.halfWidth);
        p.minY = Math.min(p.minY, tmp.cy - tmp.depth); p.maxY = Math.max(p.maxY, tmp.cy + def.height);
      }
      this.probes.push(p);
    }
  }

  query(x: number, y: number, z: number): AmbienceResult {
    let tunnel = 0;
    for (let k = 0; k < this.probes.length; k++) {
      const p = this.probes[k]!;
      const pad = 30;
      if (x < p.minX - pad || x > p.maxX + pad || z < p.minZ - pad || z > p.maxZ + pad) continue;
      if (y < p.minY - pad || y > p.maxY + pad) continue;
      let best = Infinity;
      let bi = 0;
      for (let i = 0; i < p.n; i++) {
        const dx = x - p.x[i]!;
        const dy = y - p.y[i]!;
        const dz = z - p.z[i]!;
        const d = dx * dx + dy * dy * 0.25 + dz * dz;
        if (d < best) { best = d; bi = i; }
      }
      const dx = x - p.x[bi]!;
      const dy = y - p.y[bi]!;
      const dz = z - p.z[bi]!;
      const s = p.s[bi]! + dx * p.tx[bi]! + dy * p.ty[bi]! + dz * p.tz[bi]!;
      const u = dx * p.rx[bi]! + dz * p.rz[bi]!;
      const hw = p.hw[bi]!;
      const def = p.def;
      const along = smoothstep(def.s0 - 6, def.s0 + 6, s) * (1 - smoothstep(def.s1 - 6, def.s1 + 6, s));
      if (along <= 0) continue;
      const lateral = 1 - smoothstep(hw, hw + 5, Math.abs(u));
      const above = 1 - smoothstep(def.height, def.height + 4, dy);
      const below = smoothstep(-p.depth[bi]! - 4, -p.depth[bi]!, dy);
      const v = along * lateral * above * below;
      if (v > tunnel) tunnel = v;
    }
    let waterfall = 0;
    const wf = this.waterfalls;
    for (let i = 0; i < wf.length; i++) {
      const w = wf[i]!;
      const dx = x - w.x;
      const dy = y - w.y;
      const dz = z - w.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const v = 1 - smoothstep(w.radius * 0.4, w.radius, d);
      if (v > waterfall) waterfall = v;
    }
    this.result.tunnel = tunnel;
    this.result.waterfall = waterfall;
    return this.result;
  }
}
