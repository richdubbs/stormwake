/**
 * Ring Slalom bookkeeping (spec 2.7): which ring is next, whether the boat threaded it, and when it was missed.
 * Pure and allocation free per tick. The session applies the consequences (fuel, penalty, events).
 *
 * A ring is PASSED when the boat crosses the ring's plane (normal = track tangent at the ring) at a 3D distance
 * from the ring centre of at most radius + RING_TOLERANCE (the crossing point is interpolated between ticks).
 * It is MISSED when the plane is crossed outside that radius, or when the boat's race distance is more than
 * RING_GRACE past the ring without a crossing (a shortcut, a wrong line), or when the finish line is reached.
 * Multi-lap slalom repeats the ring list every lap.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample, type TrackLayout } from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';

export const RING_TOLERANCE = 1.2;
export const RING_GRACE = 10;
/** A plane crossing further than this beyond the radius is some other part of the track, not an attempt. */
export const RING_ATTEMPT_BAND = 40;

export const RING_PASS = 1;
export const RING_MISS = 2;
export const RING_SKIP = 3;

const MAX_PER_TICK = 8;

export class RingTracker {
  /** Rings per lap. */
  readonly perLap: number;
  /** Rings the player is expected to clear in the whole event. */
  total: number;
  /** Global index of the next unresolved ring (lap * perLap + index in the layout list). */
  next = 0;
  passed = 0;
  missed = 0;
  combo = 0;

  // Results of the last update(): up to MAX_PER_TICK resolved rings (all of them on the finish tick).
  resolved = 0;
  readonly kind: Uint8Array;
  readonly ringIndex: Int32Array; // index into layout.rings
  readonly comboAfter: Int32Array; // combo right after this ring resolved
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly pz: Float64Array;
  /** Capacity of the result arrays: every ring of the event, so the finish tick can settle all of them. */
  private readonly cap: number;

  private readonly laps: number;
  private readonly length: number;
  private readonly cx: Float64Array;
  private readonly cy: Float64Array;
  private readonly cz: Float64Array;
  private readonly nx: Float64Array;
  private readonly ny: Float64Array;
  private readonly nz: Float64Array;
  private readonly mainS: Float64Array;
  private readonly radius: Float64Array;
  private readonly branch: Int32Array;
  /** Another-branch ring covers the same stretch: skipping this one silently is legitimate. */
  private readonly hasAlternate: Uint8Array;

  constructor(layout: TrackLayout, spline: TrackSpline, laps: number) {
    const rings = layout.rings;
    const n = rings.length;
    this.perLap = n;
    this.laps = Math.max(1, laps);
    this.cap = Math.max(MAX_PER_TICK, n * this.laps);
    this.kind = new Uint8Array(this.cap);
    this.ringIndex = new Int32Array(this.cap);
    this.comboAfter = new Int32Array(this.cap);
    this.px = new Float64Array(this.cap);
    this.py = new Float64Array(this.cap);
    this.pz = new Float64Array(this.cap);
    this.length = spline.mainLength;
    this.cx = new Float64Array(n);
    this.cy = new Float64Array(n);
    this.cz = new Float64Array(n);
    this.nx = new Float64Array(n);
    this.ny = new Float64Array(n);
    this.nz = new Float64Array(n);
    this.mainS = new Float64Array(n);
    this.radius = new Float64Array(n);
    this.branch = new Int32Array(n);
    this.hasAlternate = new Uint8Array(n);
    const v = new THREE.Vector3();
    const q = createTrackSample();
    for (let i = 0; i < n; i++) {
      const r = rings[i]!;
      spline.positionAt(r.branch, r.s, r.u, r.h, v);
      this.cx[i] = v.x;
      this.cy[i] = v.y;
      this.cz[i] = v.z;
      spline.sampleAt(r.branch, r.s, r.u, q);
      const l = Math.hypot(q.tx, q.ty, q.tz) || 1;
      this.nx[i] = q.tx / l;
      this.ny[i] = q.ty / l;
      this.nz[i] = q.tz / l;
      this.mainS[i] = spline.mainSAt(r.branch, r.s);
      this.radius[i] = r.radius;
      this.branch[i] = r.branch;
    }
    // A ring on branch b and a main-line ring inside branch b's span are alternatives for each other.
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j || this.branch[i] === this.branch[j]) continue;
        const bi = this.branch[i]!;
        const bj = this.branch[j]!;
        if (bi !== 0 && bj === 0 && this.inSpan(spline, bi, this.mainS[j]!)) this.hasAlternate[i] = 1;
        if (bi === 0 && bj !== 0 && this.inSpan(spline, bj, this.mainS[i]!)) this.hasAlternate[i] = 1;
      }
    }
    // The ring total counts what a main-line run must clear: every ring that has no alternate on another branch
    // or lies on the main line.
    let required = 0;
    for (let i = 0; i < n; i++) if (this.branch[i] === 0 || !this.hasAlternate[i]) required++;
    this.total = required * this.laps;
  }

  private inSpan(spline: TrackSpline, branch: number, mainS: number): boolean {
    const info = spline.branchInfo(branch);
    const len = this.length;
    const a = info.entryMainS;
    const span = (((info.exitMainS - a) % len) + len) % len;
    const d = (((mainS - a) % len) + len) % len;
    return d <= span;
  }

  /** Race distance of ring `g` (global index). */
  private distanceOf(g: number): number {
    const i = g % this.perLap;
    return Math.floor(g / this.perLap) * this.length + this.mainS[i]!;
  }

  /** Call once at GO with the player's starting distance: rings already behind the grid never count. */
  begin(distance: number): void {
    this.next = 0;
    this.passed = 0;
    this.missed = 0;
    this.combo = 0;
    this.resolved = 0;
    const all = this.perLap * this.laps;
    while (this.next < all && this.distanceOf(this.next) < distance - RING_GRACE) {
      if (this.isRequired(this.next % this.perLap)) this.total = Math.max(0, this.total - 1);
      this.next++;
    }
  }

  private isRequired(i: number): boolean {
    return this.branch[i] === 0 || this.hasAlternate[i] === 0;
  }

  get done(): boolean { return this.next >= this.perLap * this.laps; }

  /**
   * Advance with the boat's motion from (px,py,pz) to (x,y,z) during the last tick.
   * onBranch = the branch the boat is on; distance = its race distance; finishing = the finish line was just crossed
   * (everything unresolved counts as missed). Fills kind/ringIndex/p* for `resolved` entries.
   */
  update(
    ox: number, oy: number, oz: number, x: number, y: number, z: number,
    onBranch: number, distance: number, finishing: boolean,
  ): void {
    this.resolved = 0;
    const all = this.perLap * this.laps;
    const limit = finishing ? this.cap : MAX_PER_TICK;
    while (this.next < all && this.resolved < limit) {
      const i = this.next % this.perLap;
      const d0 = (ox - this.cx[i]!) * this.nx[i]! + (oy - this.cy[i]!) * this.ny[i]! + (oz - this.cz[i]!) * this.nz[i]!;
      const d1 = (x - this.cx[i]!) * this.nx[i]! + (y - this.cy[i]!) * this.ny[i]! + (z - this.cz[i]!) * this.nz[i]!;
      let kind = 0;
      let hx = x;
      let hy = y;
      let hz = z;
      if (this.hasAlternate[i] && !this.onPath(i, onBranch) && distance >= this.distanceOf(this.next) - RING_GRACE) {
        kind = RING_SKIP; // the boat took the other route: this ring's twin is the one that counts
      } else if (d0 < 0 && d1 >= 0) {
        const t = d0 / (d0 - d1);
        hx = ox + (x - ox) * t;
        hy = oy + (y - oy) * t;
        hz = oz + (z - oz) * t;
        const dist = Math.hypot(hx - this.cx[i]!, hy - this.cy[i]!, hz - this.cz[i]!);
        const r = this.radius[i]!;
        if (dist <= r + RING_TOLERANCE) kind = this.onPath(i, onBranch) ? RING_PASS : this.offPath(i);
        else if (dist <= r + RING_ATTEMPT_BAND) kind = this.onPath(i, onBranch) ? RING_MISS : this.offPath(i);
      }
      if (kind === 0 && distance > this.distanceOf(this.next) + RING_GRACE) kind = this.offPathOrMiss(i, onBranch);
      if (kind === 0 && finishing) kind = this.offPathOrMiss(i, onBranch);
      if (kind === 0) break;
      const k = this.resolved++;
      this.kind[k] = kind;
      this.ringIndex[k] = i;
      this.px[k] = hx;
      this.py[k] = hy;
      this.pz[k] = hz;
      if (kind === RING_PASS) {
        this.passed++;
        this.combo++;
      } else if (kind === RING_MISS) {
        this.missed++;
        this.combo = 0;
      }
      this.comboAfter[k] = this.combo;
      this.next++;
    }
  }

  /** The ring belongs to the path the boat is on. */
  private onPath(i: number, onBranch: number): boolean {
    return this.branch[i] === onBranch;
  }

  /** The boat is on another branch: a ring with an alternate on the path it took is skipped silently. */
  private offPath(i: number): number {
    return this.hasAlternate[i] ? RING_SKIP : RING_MISS;
  }

  private offPathOrMiss(i: number, onBranch: number): number {
    return this.onPath(i, onBranch) ? RING_MISS : this.offPath(i);
  }
}
