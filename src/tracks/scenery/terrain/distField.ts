/**
 * DistanceField: coarse Euclidean-ish distance (m) from any point to the nearest channel centre-line of any
 * branch, on a regular grid (chamfer transform, about 5% error) with bilinear lookup. Used by the styles' land
 * functions (mountains rise with distance from the course) and by the far-field passes.
 */
import type { BranchStations } from './stations';

export class DistanceField {
  readonly x0: number;
  readonly z0: number;
  readonly cell: number;
  readonly nx: number;
  readonly nz: number;
  private readonly d: Float32Array;
  /** 1 inside the closed main loop (the infield), 0 outside, on the same grid. */
  private readonly inner: Uint8Array;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;

  constructor(stations: readonly BranchStations[], margin: number, cell = 48, excludeTunnels = true) {
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (const bs of stations) {
      for (const r of bs.rows) {
        minX = Math.min(minX, r.cx - r.hw); maxX = Math.max(maxX, r.cx + r.hw);
        minZ = Math.min(minZ, r.cz - r.hw); maxZ = Math.max(maxZ, r.cz + r.hw);
      }
    }
    this.minX = minX; this.maxX = maxX; this.minZ = minZ; this.maxZ = maxZ;
    this.cell = cell;
    this.x0 = minX - margin;
    this.z0 = minZ - margin;
    this.nx = Math.ceil((maxX - minX + 2 * margin) / cell) + 1;
    this.nz = Math.ceil((maxZ - minZ + 2 * margin) / cell) + 1;
    const d = new Float32Array(this.nx * this.nz).fill(1e9);
    this.d = d;
    // seed: every station marks the grid points within its half width + one cell by their exact distance
    for (const bs of stations) {
      for (let i = 0; i < bs.rows.length; i++) {
        const r = bs.rows[i]!;
        // tunnels run INSIDE the land: they are not open channels for the land functions (an island above a cave is
        // still an island), and fill cells above them are meshed (the roof is covered)
        if (excludeTunnels && r.tunnel >= 0) continue;
        const reach = r.hw + cell * 1.5;
        const i0 = Math.max(0, Math.floor((r.cx - reach - this.x0) / cell));
        const i1 = Math.min(this.nx - 1, Math.ceil((r.cx + reach - this.x0) / cell));
        const j0 = Math.max(0, Math.floor((r.cz - reach - this.z0) / cell));
        const j1 = Math.min(this.nz - 1, Math.ceil((r.cz + reach - this.z0) / cell));
        for (let j = j0; j <= j1; j++) {
          for (let k = i0; k <= i1; k++) {
            const dist = Math.hypot(this.x0 + k * cell - r.cx, this.z0 + j * cell - r.cz) - r.hw;
            const v = dist < 0 ? 0 : dist;
            if (v < d[j * this.nx + k]!) d[j * this.nx + k] = v;
          }
        }
      }
    }
    // infield mask: even-odd test of every grid point against the closed main centre-line
    this.inner = new Uint8Array(this.nx * this.nz);
    const main = stations[0];
    if (main && main.closed) {
      const px = main.rows.map((r) => r.cx);
      const pz = main.rows.map((r) => r.cz);
      const n = px.length;
      for (let j = 0; j < this.nz; j++) {
        const z = this.z0 + j * cell;
        for (let k = 0; k < this.nx; k++) {
          const x = this.x0 + k * cell;
          let inside = false;
          for (let a = 0, b = n - 1; a < n; b = a++) {
            if ((pz[a]! > z) !== (pz[b]! > z) && x < ((px[b]! - px[a]!) * (z - pz[a]!)) / (pz[b]! - pz[a]!) + px[a]!) inside = !inside;
          }
          this.inner[j * this.nx + k] = inside ? 1 : 0;
        }
      }
    }
    const diag = cell * Math.SQRT2;
    const nx = this.nx;
    const nz = this.nz;
    for (let j = 0; j < nz; j++) {
      for (let k = 0; k < nx; k++) {
        let v = d[j * nx + k]!;
        if (k > 0) v = Math.min(v, d[j * nx + k - 1]! + cell);
        if (j > 0) {
          v = Math.min(v, d[(j - 1) * nx + k]! + cell);
          if (k > 0) v = Math.min(v, d[(j - 1) * nx + k - 1]! + diag);
          if (k < nx - 1) v = Math.min(v, d[(j - 1) * nx + k + 1]! + diag);
        }
        d[j * nx + k] = v;
      }
    }
    for (let j = nz - 1; j >= 0; j--) {
      for (let k = nx - 1; k >= 0; k--) {
        let v = d[j * nx + k]!;
        if (k < nx - 1) v = Math.min(v, d[j * nx + k + 1]! + cell);
        if (j < nz - 1) {
          v = Math.min(v, d[(j + 1) * nx + k]! + cell);
          if (k < nx - 1) v = Math.min(v, d[(j + 1) * nx + k + 1]! + diag);
          if (k > 0) v = Math.min(v, d[(j + 1) * nx + k - 1]! + diag);
        }
        d[j * nx + k] = v;
      }
    }
  }

  /** Smooth 0..1 "inside the main loop" (bilinear on the grid; 0 outside the field). */
  inside(x: number, z: number): number {
    const fx = (x - this.x0) / this.cell;
    const fz = (z - this.z0) / this.cell;
    if (fx < 0 || fz < 0 || fx > this.nx - 1 || fz > this.nz - 1) return 0;
    const i = Math.min(this.nx - 2, Math.floor(fx));
    const j = Math.min(this.nz - 2, Math.floor(fz));
    const tx = fx - i;
    const tz = fz - j;
    const a = this.inner[j * this.nx + i]!;
    const b = this.inner[j * this.nx + i + 1]!;
    const c = this.inner[(j + 1) * this.nx + i]!;
    const e = this.inner[(j + 1) * this.nx + i + 1]!;
    return (a + (b - a) * tx) * (1 - tz) + (c + (e - c) * tx) * tz;
  }

  /** Distance from (x, z) to the nearest channel edge (0 inside a channel; large outside the field). */
  at(x: number, z: number): number {
    const fx = (x - this.x0) / this.cell;
    const fz = (z - this.z0) / this.cell;
    if (fx < 0 || fz < 0 || fx > this.nx - 1 || fz > this.nz - 1) {
      const cx = Math.min(this.nx - 1, Math.max(0, fx));
      const cz = Math.min(this.nz - 1, Math.max(0, fz));
      return this.sample(cx, cz) + Math.hypot((fx - cx) * this.cell, (fz - cz) * this.cell);
    }
    return this.sample(fx, fz);
  }

  private sample(fx: number, fz: number): number {
    const i = Math.min(this.nx - 2, Math.floor(fx));
    const j = Math.min(this.nz - 2, Math.floor(fz));
    const tx = fx - i;
    const tz = fz - j;
    const a = this.d[j * this.nx + i]!;
    const b = this.d[j * this.nx + i + 1]!;
    const c = this.d[(j + 1) * this.nx + i]!;
    const e = this.d[(j + 1) * this.nx + i + 1]!;
    return (a + (b - a) * tx) * (1 - tz) + (c + (e - c) * tx) * tz;
  }
}
