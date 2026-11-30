/**
 * GroundIndex: a column-query spatial hash over the terrain quads the terrain pass emits. It answers
 * "what is the terrain surface height at world (x, z)" from the SAME triangles that are rendered
 * (quad (i,j),(i,j+1),(i+1,j),(i+1,j+1) is split along the (i,j+1)-(i+1,j) diagonal exactly like
 * GeoBuilder.grid), so props placed with it sit on the real mesh.
 *
 * Several surfaces can stack over one (x, z) (seabed under a cliff overhang, a tunnel roof over its floor);
 * `heightAt` returns the highest one, `heightBelow` the highest one at or under a given y, and
 * `lowestAbove` the lowest one at or over a given y. Build-time/tests only; queries are allocation-free.
 */
import type { GroundSampler } from '../kit/types';

const NONE = -1000;
const BIG_CELLS = 96;

export class GroundIndex implements GroundSampler {
  private readonly cell: number;
  private q = new Float32Array(12 * 1024);
  private n = 0;
  private readonly map = new Map<number, number[]>();
  private readonly big: number[] = [];

  constructor(cell = 16) { this.cell = cell; }

  get quadCount(): number { return this.n; }

  clear(): void {
    this.n = 0;
    this.map.clear();
    this.big.length = 0;
  }

  /** Register a rows x cols grid of xyz triples (same layout as GeoBuilder.grid). */
  addGrid(rows: number, cols: number, pts: ArrayLike<number>): void {
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = (i * cols + j) * 3;
        const b = a + 3;
        const c = ((i + 1) * cols + j) * 3;
        const d = c + 3;
        this.addQuad(
          pts[a]!, pts[a + 1]!, pts[a + 2]!, pts[b]!, pts[b + 1]!, pts[b + 2]!,
          pts[c]!, pts[c + 1]!, pts[c + 2]!, pts[d]!, pts[d + 1]!, pts[d + 2]!,
        );
      }
    }
  }

  addQuad(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
  ): void {
    if (this.n * 12 + 12 > this.q.length) {
      const next = new Float32Array(this.q.length * 2);
      next.set(this.q);
      this.q = next;
    }
    const id = this.n++;
    const o = id * 12;
    const q = this.q;
    q[o] = ax; q[o + 1] = ay; q[o + 2] = az; q[o + 3] = bx; q[o + 4] = by; q[o + 5] = bz;
    q[o + 6] = cx; q[o + 7] = cy; q[o + 8] = cz; q[o + 9] = dx; q[o + 10] = dy; q[o + 11] = dz;
    const minX = Math.min(ax, bx, cx, dx);
    const maxX = Math.max(ax, bx, cx, dx);
    const minZ = Math.min(az, bz, cz, dz);
    const maxZ = Math.max(az, bz, cz, dz);
    const inv = 1 / this.cell;
    const x0 = Math.floor(minX * inv);
    const x1 = Math.floor(maxX * inv);
    const z0 = Math.floor(minZ * inv);
    const z1 = Math.floor(maxZ * inv);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > BIG_CELLS) {
      this.big.push(id);
      return;
    }
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const key = (ix + 32768) * 65536 + (iz + 32768);
        let list = this.map.get(key);
        if (!list) this.map.set(key, (list = []));
        list.push(id);
      }
    }
  }

  /** Height of the highest surface at (x, z); -1000 when there is none. */
  heightAt(x: number, z: number): number {
    return this.query(x, z, 1e9, 0);
  }

  /** Highest surface at or below yMax (+0.01); -1000 when none. */
  heightBelow(x: number, z: number, yMax: number): number {
    return this.query(x, z, yMax, 0);
  }

  /** Lowest surface at or above yMin (-0.01); -1000 when none. */
  lowestAbove(x: number, z: number, yMin: number): number {
    return this.query(x, z, yMin, 1);
  }

  private query(x: number, z: number, y: number, mode: 0 | 1): number {
    let best = mode === 0 ? NONE : 1e9;
    const key = (Math.floor(x / this.cell) + 32768) * 65536 + (Math.floor(z / this.cell) + 32768);
    const list = this.map.get(key);
    if (list) for (let k = 0; k < list.length; k++) best = this.test(list[k]!, x, z, y, mode, best);
    for (let k = 0; k < this.big.length; k++) best = this.test(this.big[k]!, x, z, y, mode, best);
    return mode === 1 && best === 1e9 ? NONE : best;
  }

  private test(id: number, x: number, z: number, y: number, mode: 0 | 1, best: number): number {
    const q = this.q;
    const o = id * 12;
    // triangle (a, b, c) then (b, d, c)
    let h = tri(q[o]!, q[o + 1]!, q[o + 2]!, q[o + 3]!, q[o + 4]!, q[o + 5]!, q[o + 6]!, q[o + 7]!, q[o + 8]!, x, z);
    if (h !== NONE) best = pick(h, y, mode, best);
    h = tri(q[o + 3]!, q[o + 4]!, q[o + 5]!, q[o + 9]!, q[o + 10]!, q[o + 11]!, q[o + 6]!, q[o + 7]!, q[o + 8]!, x, z);
    if (h !== NONE) best = pick(h, y, mode, best);
    return best;
  }
}

function pick(h: number, y: number, mode: 0 | 1, best: number): number {
  if (mode === 0) return h <= y + 0.01 && h > best ? h : best;
  return h >= y - 0.01 && h < best ? h : best;
}

/** Interpolated height of triangle (a,b,c) at (x,z), or NONE when (x,z) is outside / the triangle is vertical. */
function tri(
  ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number, x: number, z: number,
): number {
  const v0x = bx - ax; const v0z = bz - az;
  const v1x = cx - ax; const v1z = cz - az;
  const det = v0x * v1z - v1x * v0z;
  if (det > -1e-9 && det < 1e-9) return NONE;
  const px = x - ax; const pz = z - az;
  const u = (px * v1z - v1x * pz) / det;
  const v = (v0x * pz - px * v0z) / det;
  const e = 1e-5;
  if (u < -e || v < -e || u + v > 1 + e) return NONE;
  return ay + (by - ay) * u + (cy - ay) * v;
}
