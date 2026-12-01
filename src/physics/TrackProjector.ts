/**
 * Allocation-free twin of TrackSpline.project() for the 120 Hz hot path (plus `hidden`, which the spline has not).
 *
 * TrackSpline.project() builds a closure on every call (a small per-call allocation that adds up to tens of
 * kilobytes per second with 12 boats). The spline file is a frozen foundation file, so the identical scoring
 * lives here, reading the spline's public node lists; the final TrackSample is produced by the spline's own
 * (allocation-free) sampleAt(). tests/sim.physics.test.ts asserts that both agree on thousands of random queries.
 * If TrackSpline's scoring constants or rules change, update this file with it.
 */
import { clamp, lerp, wrapDelta } from '../core/math';
import type { TrackCursor, TrackSample } from '../core/types';
import type { SplineNode, TrackSpline } from '../tracks/TrackSpline';

// Mirrors the private constants of TrackSpline.ts.
const CELL = 32;
const MARGIN = 18;
const LIP_TOLERANCE = 2.5;
const cellKey = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

export class TrackProjector {
  private readonly lists: readonly (readonly Readonly<SplineNode>[])[];
  private readonly closed: boolean[] = [];
  private readonly length: number[] = [];
  private readonly grid = new Map<number, Int32Array>();
  private readonly mainLength: number;
  /** Per branch: 1 while the route does not exist yet, so nothing projects onto it. Maintained by the owner. */
  readonly hidden: Uint8Array;

  private bestScore = Infinity;
  private bestBranch = 0;
  private bestIndex = 0;
  private bestT = 0;
  private bestU = 0;

  constructor(private readonly spline: TrackSpline) {
    this.mainLength = spline.mainLength;
    this.hidden = new Uint8Array(spline.branchCount);
    const lists: (readonly Readonly<SplineNode>[])[] = [];
    const building = new Map<number, number[]>();
    for (let b = 0; b < spline.branchCount; b++) {
      const list = spline.samples(b);
      lists.push(list);
      this.closed.push(spline.branchInfo(b).closed);
      this.length.push(spline.length(b));
      for (let i = 0; i < list.length; i++) {
        const node = list[i]!;
        const r = node.w + MARGIN;
        const x0 = Math.floor((node.x - r) / CELL);
        const x1 = Math.floor((node.x + r) / CELL);
        const z0 = Math.floor((node.z - r) / CELL);
        const z1 = Math.floor((node.z + r) / CELL);
        for (let ix = x0; ix <= x1; ix++) {
          for (let iz = z0; iz <= z1; iz++) {
            const key = cellKey(ix, iz);
            let cell = building.get(key);
            if (!cell) building.set(key, (cell = []));
            cell.push((b << 20) | i);
          }
        }
      }
    }
    this.lists = lists;
    for (const [key, cell] of building) this.grid.set(key, Int32Array.from(cell));
  }

  project(x: number, y: number, z: number, cursor: TrackCursor | null, out: TrackSample): TrackSample {
    const cell = this.grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    this.bestScore = Infinity;
    this.bestBranch = 0;
    this.bestIndex = 0;
    this.bestT = 0;
    this.bestU = 0;
    if (cell) {
      for (let k = 0; k < cell.length; k++) {
        const ref = cell[k]!;
        this.consider(ref >>> 20, ref & 0xfffff, x, y, z, cursor);
      }
    }
    if (this.bestScore === Infinity) {
      for (let b = 0; b < this.lists.length; b++) {
        const n = this.lists[b]!.length;
        for (let i = 0; i < n; i++) this.consider(b, i, x, y, z, cursor);
      }
    }
    const list = this.lists[this.bestBranch]!;
    const a = list[this.bestIndex]!;
    const isLast = this.bestIndex === list.length - 1;
    const b = isLast ? list[0]! : list[this.bestIndex + 1]!;
    const s = lerp(a.s, isLast ? this.length[this.bestBranch]! : b.s, this.bestT);
    this.spline.sampleAt(this.bestBranch, s, this.bestU, out);
    if (cursor) {
      cursor.branch = out.branch;
      cursor.s = out.s;
      cursor.mainS = out.mainS;
    }
    return out;
  }

  private consider(
    branch: number, i: number, x: number, y: number, z: number, cursor: TrackCursor | null,
  ): void {
    if (this.hidden[branch] !== 0) return;
    const list = this.lists[branch]!;
    const closed = this.closed[branch]!;
    const a = list[i]!;
    const isLast = i === list.length - 1;
    if (isLast && !closed) return;
    const b = isLast ? list[0]! : list[i + 1]!;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const len2 = abx * abx + abz * abz;
    const t = len2 > 1e-9 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / len2, 0, 1) : 0;
    const dx = x - (a.x + abx * t);
    const dz = z - (a.z + abz * t);
    const rx = lerp(a.rx, b.rx, t);
    const rz = lerp(a.rz, b.rz, t);
    const w = lerp(a.w, b.w, t);
    const u = dx * rx + dz * rz;
    const along = Math.sqrt(Math.max(0, dx * dx + dz * dz - u * u));
    const outside = Math.max(0, Math.abs(u) - w) + along;
    const baseY = lerp(a.y, b.y, t) + clamp(u, -w, w) * lerp(a.bankTan, b.bankTan, t);
    const dy = y - baseY;
    let score = outside * 4 + (Math.abs(u) / (w || 1)) * 0.4;
    score += dy > 4 ? (dy - 4) * 0.35 : dy < -LIP_TOLERANCE ? (-dy - LIP_TOLERANCE) * 3 : 0;
    if (cursor && cursor.branch >= 0) {
      const len = this.length[branch]!;
      const s = isLast ? lerp(a.s, len, t) : lerp(a.s, b.s, t);
      if (cursor.branch === branch) {
        const d = Math.abs(closed ? wrapDelta(s, cursor.s, len) : s - cursor.s);
        score += Math.max(0, d - 20) * 0.6;
      } else {
        const d = Math.abs(wrapDelta(this.spline.mainSAt(branch, s), cursor.mainS, this.mainLength));
        score += Math.max(0, d - 40) * 0.6 + 1.5;
        if (dy < -LIP_TOLERANCE) score += 1000; // cannot climb onto a higher channel from below
      }
    }
    if (score < this.bestScore) {
      this.bestScore = score;
      this.bestBranch = branch;
      this.bestIndex = i;
      this.bestT = t;
      this.bestU = u;
    }
  }
}
