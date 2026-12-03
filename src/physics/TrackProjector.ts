/**
 * Allocation-free twin of TrackSpline.project() for the 120 Hz hot path (plus `hidden`, which the spline has not).
 *
 * TrackSpline.project() builds a closure on every call (a small per-call allocation that adds up to tens of
 * kilobytes per second with 12 boats). The spline file is a frozen foundation file, so the identical scoring
 * lives here, reading the spline's public node lists; the final TrackSample is produced by the spline's own
 * (allocation-free) sampleAt(). tests/sim.physics.test.ts asserts that both agree on thousands of random queries.
 * If TrackSpline's scoring constants or rules change, update this file with it. That includes the opt-in grid-trap
 * fix (spline.cursorAssist: courses with hidden routes also score the cursor's own branch near the cursor); a test in
 * tests/ride-engine-core.test.ts holds the two equal on such a course as well.
 */
import { clamp, lerp, wrap, wrapDelta } from '../core/math';
import type { TrackCursor, TrackSample } from '../core/types';
import {
  CURSOR_SCAN_NODES, JUMP_ALONG_SLACK_M, JUMP_TAKE_BONUS, jumpCatch, type AirVelocity, type RouteGuard, type SplineNode, type TrackSpline,
} from '../tracks/TrackSpline';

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
  private readonly cursorAssist: boolean;
  /** TrackSpline's route guard when the course has hidden routes (see RouteGuard), else null. */
  private readonly guard: RouteGuard | null;
  private rival = false;
  private air: AirVelocity = null;

  constructor(private readonly spline: TrackSpline) {
    this.mainLength = spline.mainLength;
    this.cursorAssist = spline.cursorAssist;
    this.guard = spline.routeGuard.active ? spline.routeGuard : null;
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

  /**
   * `rival`: the hull is an AI's, which never moves onto a hidden route; `air`: its velocity while it is in flight
   * (jump mouths, tracks/TrackSpline.jumpCatch). Both are for TrackSpline's RouteGuard.
   */
  project(
    x: number, y: number, z: number, cursor: TrackCursor | null, out: TrackSample, rival = false, air: AirVelocity = null,
  ): TrackSample {
    this.rival = rival;
    this.air = air;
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
    // The grid-trap fix, as in TrackSpline.project(): the cursor's own branch near the cursor is always scored.
    if (this.cursorAssist && cursor && cursor.branch >= 0 && cursor.branch < this.lists.length) {
      const cb = cursor.branch;
      const n = this.lists[cb]!.length;
      const closed = this.closed[cb]!;
      const i0 = this.spline.nodeIndexAt(cb, cursor.s);
      for (let k = -CURSOR_SCAN_NODES; k <= CURSOR_SCAN_NODES; k++) {
        const i = i0 + k;
        if (closed) this.consider(cb, wrap(i, n), x, y, z, cursor);
        else if (i >= 0 && i < n) this.consider(cb, i, x, y, z, cursor);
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
        if (this.guard && this.guard.refuses(branch, s, cursor.branch, this.rival)) return;
        const d = Math.abs(wrapDelta(this.spline.mainSAt(branch, s), cursor.mainS, this.mainLength));
        score += Math.max(0, d - 40) * 0.6 + 1.5;
        if (dy < -LIP_TOLERANCE) score += 1000; // cannot climb onto a higher channel from below
        const air = this.air;
        if (this.guard && air && this.guard.jumpMouth(branch, cursor.branch)) {
          const floorRate = len2 > 1e-9 ? ((b.y - a.y) * (air.x * abx + air.z * abz)) / len2 : 0;
          // off the width, or off this stretch of the route: `outside` would count the slant of a bend's cross-lines too
          const off = Math.max(0, Math.abs(u) - w) + Math.max(0, along - JUMP_ALONG_SLACK_M);
          const catches = jumpCatch(dy, air.y - floorRate, off);
          if (catches < 0) return;
          if (catches > 0) score -= JUMP_TAKE_BONUS;
        }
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
