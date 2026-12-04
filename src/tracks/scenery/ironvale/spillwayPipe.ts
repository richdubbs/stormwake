/**
 * Riveted steel exterior skin for a stretch of the penstock tunnel (the generic terrain pass only builds the inward-facing
 * shell): outward skin, down-facing underside, flange rings with bolt heads, rivet seams, pressure gauges and a blue
 * emergency strip along the crown. Used where the pipe overhangs the flume (sluice) and where it leaves the cliff (nozzle).
 */
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import { EMI, loft, strut, type Sw } from './spillwayKit';

export interface PipeSkinOptions {
  /** spline distance range on the penstock branch (must lie inside the tunnel shell) */
  s0: number;
  s1: number;
  /** row spacing (m) */
  step?: number;
  /** a flange ring every this many rows */
  flangeEvery?: number;
  /** pressure gauges every this many rows (0 = none) */
  gaugeEvery?: number;
  /** also build the underside plate (for stretches where the pipe floats over open ground) */
  underside?: boolean;
  /** big end flange at s0 (front) / s1 */
  endFlange?: 's0' | 's1' | 'both' | 'none';
}

export interface PipeSection {
  /** outward offset point on the skin: row r (0..rows-1), column c (0..cols-1) */
  at(r: number, c: number, off: number, out: number[]): void;
  rows: number;
  cols: number;
  N: number;
  sOf(r: number): number;
}

export function pipeSkin(sw: Sw, o: PipeSkinOptions): PipeSection | null {
  const { ctx } = sw;
  const ti = ctx.terrain.tunnels.findIndex((t) => t.def.kind === 'penstock');
  if (ti < 0) return null;
  const shell = ctx.terrain.tunnels[ti]!;
  const steel = (x: number, z: number): GeoBuilder => ctx.kit.surface('paintedSteel', x, z);
  const rust = (x: number, z: number): GeoBuilder => ctx.kit.surface('rustSteel', x, z);
  const dark = (x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', x, z, false);
  const hazard = (x: number, z: number): GeoBuilder => ctx.kit.surface('hazard', x, z, false);
  const emi = (c: readonly [string, number], x: number, z: number): GeoBuilder => ctx.kit.emissive(c[0], c[1], x, z);
  const N = Math.max(12, Math.round(20 * ctx.q.detail));
  const cols = N + 3;
  const step = o.step ?? 4;
  const rowsN = Math.max(3, Math.round((o.s1 - o.s0) / step) + 1);
  const outl = new Float32Array((N + 1) * 3);
  const f = ctx.frame(1, o.s0, 0, 0);
  const P = new Float32Array(rowsN * cols * 3);
  const Nn = new Float32Array(rowsN * cols * 3);
  const sOf = (r: number): number => o.s0 + (r * (o.s1 - o.s0)) / (rowsN - 1);
  for (let r = 0; r < rowsN; r++) {
    const s = sOf(r);
    shell.outline(s, N, outl);
    ctx.frame(1, s, 0, 0, f);
    const cx = f.x;
    const cy = f.y + 3.2;
    const cz = f.z;
    const put = (c: number, x: number, y: number, z: number): void => {
      const k = (r * cols + c) * 3;
      P[k] = x; P[k + 1] = y; P[k + 2] = z;
      let dx = x - cx;
      let dy = c === 0 || c === cols - 1 ? 0 : y - cy; // the floor feet push out sideways, never downward
      let dz = z - cz;
      const d = dx * f.tx + dy * f.ty + dz * f.tz;
      dx -= d * f.tx; dy -= d * f.ty; dz -= d * f.tz;
      const l = Math.hypot(dx, dy, dz) || 1;
      Nn[k] = dx / l; Nn[k + 1] = dy / l; Nn[k + 2] = dz / l;
    };
    put(0, outl[0]!, f.y - 3.2, outl[2]!);
    for (let i = 0; i <= N; i++) put(i + 1, outl[i * 3]!, outl[i * 3 + 1]!, outl[i * 3 + 2]!);
    put(N + 2, outl[N * 3]!, f.y - 3.2, outl[N * 3 + 2]!);
  }
  const at = (r: number, c: number, off: number, out: number[]): void => {
    const k = (r * cols + c) * 3;
    out[0] = P[k]! + Nn[k]! * off; out[1] = P[k + 1]! + Nn[k + 1]! * off; out[2] = P[k + 2]! + Nn[k + 2]! * off;
  };
  const midR = (rowsN - 1) >> 1;
  const mx = P[(midR * cols + (N >> 1)) * 3]!;
  const mz = P[(midR * cols + (N >> 1)) * 3 + 2]!;
  const crown = (N >> 1) + 1;

  loft(steel(mx, mz), rowsN, cols, (i, j, out) => at(i, j, 0.9, out), {});
  if (o.underside) {
    loft(dark(mx, mz), rowsN, 2, (i, j, out) => {
      at(i, j === 0 ? 0 : cols - 1, 0.9, out);
      out[1] -= 0.1;
    }, { flip: true });
    // the belly seen from the flume: two longitudinal girders, cross ribs at every few rows and a run of amber lamps
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    const belly = (r: number, k: number, drop: number): [number, number, number] => {
      at(r, 0, 0.9, a); at(r, cols - 1, 0.9, b);
      return [a[0]! + (b[0]! - a[0]!) * k, a[1]! + (b[1]! - a[1]!) * k - drop, a[2]! + (b[2]! - a[2]!) * k];
    };
    for (const k of [0.22, 0.78]) {
      for (let r = 0; r + 2 < rowsN; r += 2) {
        const p0 = belly(r, k, 0.28); const p1 = belly(r + 2, k, 0.28);
        strut(rust(p0[0], p0[2]), p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.55, 0.34);
      }
    }
    for (let r = 1; r < rowsN; r += 2) {
      const p0 = belly(r, 0.02, 0.2); const p1 = belly(r, 0.98, 0.2);
      strut(steel(p0[0], p0[2]), p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.36, 0.3);
      if (r % 4 === 1) {
        for (const k of [0.05, 0.95]) {
          const q = belly(r, k, 0.42);
          emi(EMI.amber, q[0], q[2]).boxAt(q[0], q[1], q[2], 0.5, 0.14, 1.1);
        }
      }
    }
  }
  // flange rings: raised band (two rows) with shoulders, bolt heads around the circumference
  const every = Math.max(1, (o.flangeEvery ?? 3) + (ctx.q.density >= 0.7 ? 0 : 1));
  for (let r = 1; r + 1 < rowsN; r += every) {
    loft(rust(mx, mz), 2, cols, (i, j, out) => at(r + i, j, 1.55, out), {});
    loft(rust(mx, mz), 2, cols, (i, j, out) => at(r, j, i === 0 ? 0.9 : 1.55, out), { flip: true });
    loft(rust(mx, mz), 2, cols, (i, j, out) => at(r + 1, j, i === 0 ? 1.55 : 0.9, out), {});
    const tmp = [0, 0, 0];
    const boltStep = ctx.q.density >= 0.7 ? 2 : 4;
    for (let j = 2; j < cols - 2; j += boltStep) {
      at(r, j, 1.62, tmp);
      steel(mx, mz).boxAt(tmp[0]!, tmp[1]!, tmp[2]!, 0.32, 0.32, 0.32);
    }
  }
  // riveted seams along the pipe
  for (let c = 3; c < cols - 2; c += 4) {
    loft(dark(mx, mz), rowsN, 2, (i, j, out) => at(i, c + (j === 0 ? 0 : 1), 0.96, out), {});
  }
  // pressure gauges on short stubs along the crown
  const ge = o.gaugeEvery ?? 6;
  if (ge > 0) {
    for (let r = 2; r < rowsN - 2; r += ge) {
      const p = [0, 0, 0];
      at(r, crown, 0.9, p);
      steel(p[0]!, p[2]!).cylAt(p[0]!, p[1]!, p[2]!, 0.18, 0.18, 1.4, 6, 'none');
      hazard(p[0]!, p[2]!).torus(xf(p[0]!, p[1]! + 1.5, p[2]!, 1, 1, 1, 0, Math.PI / 2, 0), 0.42, 0.07, 10, 5);
      emi(EMI.flood, p[0]!, p[2]!).cylAt(p[0]!, p[1]! + 1.4, p[2]!, 0.4, 0.4, 0.1, 10, 'top');
      hazard(p[0]!, p[2]!).boxAt(p[0]!, p[1]! + 0.5, p[2]!, 0.7, 0.18, 0.7);
    }
  }
  // emergency blue strip along the crown
  loft(emi(EMI.blue, mx, mz), rowsN, 2, (i, j, out) => at(i, crown + (j === 0 ? -1 : 1), 0.97, out), {});
  // end flanges
  const ef = o.endFlange ?? 's0';
  // (the two foot columns of an end flange stop a little short of the pipe floor so the ring stays above the boats' 6 m)
  const flange = (r: number, i: number, j: number, out: number[]): void => {
    at(r, j, i === 0 ? 0.9 : 2.1, out);
    if (j === 0 || j === cols - 1) out[1]! += 0.2;
  };
  if (ef === 's0' || ef === 'both') loft(rust(mx, mz), 2, cols, (i, j, out) => flange(0, i, j, out as number[]), { flip: true });
  if (ef === 's1' || ef === 'both') loft(rust(mx, mz), 2, cols, (i, j, out) => flange(rowsN - 1, i, j, out as number[]), {});
  return { at, rows: rowsN, cols, N, sOf };
}
