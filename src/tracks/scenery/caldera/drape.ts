/**
 * CALDERA ABYSS: ribbons draped over the ground (lava runnels, lava falls on slopes). A ribbon follows a polyline in plan, `cols`
 * points across it, and every vertex stands `lift` metres over the terrain under it, so a flow runs down a slope the way lava would
 * and never floats or sinks. Build time only.
 */
import type { GeoBuilder } from '../kit/GeoBuilder';

export interface DrapeOptions {
  /** Half width at fraction t of the path (m). */
  halfWidth: (t: number) => number;
  /** Metres over the ground. */
  lift: number;
  /** Points across the ribbon (>= 3). */
  cols?: number;
  /** Extra metres of lift at the ribbon's edges: the flow is a bit of a bulge (default 0). */
  crown?: number;
  /** Rows to emit (default: the path length in plan / 6 m, at least the path's own points). */
  rows?: number;
}

export interface PathPoint { x: number; z: number }

/** Resample a polyline to `n` points evenly in plan. */
export function resample(path: readonly PathPoint[], n: number): PathPoint[] {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.z - path[i - 1]!.z));
  const total = cum[cum.length - 1]!;
  const out: PathPoint[] = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    const d = (total * i) / Math.max(1, n - 1);
    while (k < path.length - 2 && cum[k + 1]! < d) k++;
    const span = cum[k + 1]! - cum[k]! || 1;
    const t = Math.min(1, Math.max(0, (d - cum[k]!) / span));
    out.push({ x: path[k]!.x + (path[k + 1]!.x - path[k]!.x) * t, z: path[k]!.z + (path[k + 1]!.z - path[k]!.z) * t });
  }
  return out;
}

/** Plan length of a polyline (m). */
export function pathLength(path: readonly PathPoint[]): number {
  let l = 0;
  for (let i = 1; i < path.length; i++) l += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.z - path[i - 1]!.z);
  return l;
}

/** Loft a ribbon over the ground along `path` into `g`. */
export function drapeRibbon(g: GeoBuilder, path: readonly PathPoint[], groundAt: (x: number, z: number) => number, o: DrapeOptions): void {
  const cols = Math.max(3, o.cols ?? 5);
  const rows = Math.max(path.length, o.rows ?? Math.ceil(pathLength(path) / 6));
  const pts = resample(path, rows);
  const data = new Float32Array(rows * cols * 3);
  for (let i = 0; i < rows; i++) {
    const a = pts[Math.max(0, i - 1)]!;
    const b = pts[Math.min(rows - 1, i + 1)]!;
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const nx = tz;
    const nz = -tx;
    const t = i / Math.max(1, rows - 1);
    const hw = o.halfWidth(t);
    for (let j = 0; j < cols; j++) {
      const c = (j / (cols - 1)) * 2 - 1;
      const x = pts[i]!.x + nx * hw * c;
      const z = pts[i]!.z + nz * hw * c;
      const k = (i * cols + j) * 3;
      data[k] = x;
      data[k + 1] = groundAt(x, z) + o.lift + (o.crown ?? 0) * Math.abs(c);
      data[k + 2] = z;
    }
  }
  g.grid(rows, cols, data, { flip: false });
}
