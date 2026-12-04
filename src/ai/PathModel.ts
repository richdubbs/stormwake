/**
 * Static path knowledge for the AI: dense per-branch geometry, racing lines and curvature-limited speed
 * profiles. Everything here is built once (addRacer / construction) and only READ per tick, so none of it
 * counts against the per-tick allocation budget.
 *
 *  - BranchGeometry : centreline samples every ~4 m (positions, right vectors, half widths, gradient, curvature).
 *  - LineData       : a racing line (signed lateral offset in metres per sample) and the signed curvature of the
 *                     offset polyline. The line is a smooth out-in-out shape derived from the centre-line curvature.
 *  - speed profile  : v(s) = min(corner speed from the curvature of the LINE, branch cap) followed by a backward pass
 *                     with the real braking deceleration, so "v(s) is the fastest speed from which the boat can still
 *                     make every later corner".
 */
import { clamp } from '../core/math';
import { GRAVITY, createTrackSample, type TrackSample } from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';

export const PATH_DS = 4; // m between samples
/** Vertical curvature below which a crest may launch a fast boat (1/m). */
export const CREST_KV = -1.2e-3;


export interface LineStyle {
  /** Share of the minimum-curvature line that is used (1 = full width arcs). */
  lambda: number;
  /** Extra shift towards the inside of corners, fraction of the usable half width. */
  inside: number;
  /** Constant lateral bias as a fraction of the usable half width (personality). */
  bias: number;
  /** Clearance kept to the walls, m (hull radius + margin). */
  margin: number;
  /** Hard cap of the offset as a fraction of the half width. */
  cap: number;
}

export interface LineData {
  /** Signed lateral offset (m, + right) per sample. */
  u: Float32Array;
  /** Signed curvature (1/m, + right) of the offset polyline per sample. */
  k: Float32Array;
}

export class BranchGeometry {
  readonly branch: number;
  readonly closed: boolean;
  readonly length: number;
  readonly n: number;
  readonly ds: number;
  readonly cx: Float32Array;
  readonly cy: Float32Array;
  readonly cz: Float32Array;
  readonly rx: Float32Array;
  readonly rz: Float32Array;
  readonly hw: Float32Array;
  /** dy per metre of horizontal travel along the path (+ climbing). */
  readonly grade: Float32Array;
  /** Signed curvature of the centre-line, 1/m, + right. */
  readonly kc: Float32Array;
  /** Vertical curvature d(grade)/ds, 1/m: strongly negative on a crest (boats leave the water there). */
  readonly kv: Float32Array;
  /** 1 where a fast boat may leave the surface (strong crest). */
  readonly takeoff: Uint8Array;
  private readonly tx: Float32Array;
  private readonly tz: Float32Array;

  constructor(spline: TrackSpline, branch: number) {
    const info = spline.branchInfo(branch);
    this.branch = branch;
    this.closed = info.closed;
    this.length = info.length;
    const n = info.closed ? Math.max(16, Math.round(info.length / PATH_DS)) : Math.max(4, Math.ceil(info.length / PATH_DS) + 1);
    this.n = n;
    this.ds = info.closed ? info.length / n : info.length / (n - 1);
    this.cx = new Float32Array(n);
    this.cy = new Float32Array(n);
    this.cz = new Float32Array(n);
    this.rx = new Float32Array(n);
    this.rz = new Float32Array(n);
    this.hw = new Float32Array(n);
    this.grade = new Float32Array(n);
    this.kc = new Float32Array(n);
    this.kv = new Float32Array(n);
    this.takeoff = new Uint8Array(n);
    this.tx = new Float32Array(n);
    this.tz = new Float32Array(n);
    const q = createTrackSample();
    for (let i = 0; i < n; i++) {
      spline.sampleAt(branch, i * this.ds, 0, q);
      const h = Math.hypot(q.tx, q.tz) || 1;
      this.cx[i] = q.cx;
      this.cy[i] = q.cy;
      this.cz[i] = q.cz;
      this.rx[i] = q.rx;
      this.rz[i] = q.rz;
      this.hw[i] = q.halfWidth;
      this.grade[i] = q.ty / h;
      this.tx[i] = q.tx / h;
      this.tz[i] = q.tz / h;
    }
    // Signed centre-line curvature from the tangent turn over +-2 samples.
    const m = 2;
    for (let i = 0; i < n; i++) {
      const a = this.idx(i - m);
      const b = this.idx(i + m);
      const span = (this.closed ? ((b - a + n) % n || n) : Math.abs(b - a)) * this.ds;
      const cross = this.tx[a]! * this.tz[b]! - this.tz[a]! * this.tx[b]!;
      const dot = this.tx[a]! * this.tx[b]! + this.tz[a]! * this.tz[b]!;
      this.kc[i] = span > 0 ? Math.atan2(cross, dot) / span : 0;
    }
    // Vertical curvature over +-3 samples, smoothed.
    const gv = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = this.idx(i - 3);
      const b = this.idx(i + 3);
      const span = (this.closed ? ((b - a + n) % n || n) : Math.abs(b - a)) * this.ds;
      gv[i] = span > 0 ? (this.grade[b]! - this.grade[a]!) / span : 0;
    }
    this.smooth(gv, this.kv, 3);
    for (let i = 0; i < n; i++) this.takeoff[i] = this.kv[i]! < CREST_KV ? 1 : 0;
  }

  /**
   * Ballistic flight length (m) of a boat that leaves the surface at sample i at horizontal speed v (m/s);
   * 0 when it would not actually leave the water there.
   */
  flightFrom(i: number, v: number): number {
    if (this.takeoff[i] === 0) return 0;
    const n = this.n;
    const g0 = this.grade[i]!;
    const y0 = this.cy[i]!;
    let maxClear = 0;
    for (let k = 1; k <= 70; k++) {
      const t = k * 0.1;
      const x = v * t;
      const f = x / this.ds;
      const j0 = Math.floor(f);
      const fr = f - j0;
      const a = this.closed ? (i + j0) % n : Math.min(i + j0, n - 1);
      const b = this.closed ? (i + j0 + 1) % n : Math.min(i + j0 + 1, n - 1);
      const surf = this.cy[a]! * (1 - fr) + this.cy[b]! * fr;
      const clear = y0 + v * g0 * t - 0.5 * GRAVITY * t * t - surf;
      if (clear > maxClear) maxClear = clear;
      if (k > 2 && maxClear > 0.8 && clear < 0.2) return x;
      if (!this.closed && i + j0 >= n - 1) break;
    }
    return 0;
  }

  /** Clamp (open) or wrap (closed) a sample index. */
  idx(i: number): number {
    const n = this.n;
    if (this.closed) return ((i % n) + n) % n;
    return i < 0 ? 0 : i >= n ? n - 1 : i;
  }

  /** Box smooth `src` into `dst` with +-half samples. */
  smooth(src: Float32Array, dst: Float32Array, half: number): void {
    const n = this.n;
    const w = 2 * half + 1;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -half; k <= half; k++) sum += src[this.idx(i + k)]!;
      dst[i] = sum / w;
    }
  }

  /** Fractional sample index of a path distance (wrapped or clamped). */
  fidx(s: number): number {
    const f = s / this.ds;
    if (this.closed) {
      const n = this.n;
      return ((f % n) + n) % n;
    }
    return f < 0 ? 0 : f > this.n - 1 ? this.n - 1 : f;
  }

  /** Linear interpolation of a per-sample array at path distance s. */
  at(arr: Float32Array, s: number): number {
    const f = this.fidx(s);
    const i0 = Math.floor(f);
    const t = f - i0;
    const i1 = this.closed ? (i0 + 1) % this.n : Math.min(i0 + 1, this.n - 1);
    return arr[i0]! * (1 - t) + arr[i1]! * t;
  }
}

export function lineKey(branch: number, st: LineStyle): string {
  return `${branch}|${st.lambda.toFixed(2)}|${st.inside.toFixed(2)}|${st.bias.toFixed(2)}|${st.margin.toFixed(1)}|${st.cap.toFixed(2)}`;
}

/** Usable lateral limit per sample for a given clearance. Open branches are pinned to the centre at both ends. */
function limits(geo: BranchGeometry, margin: number, cap: number): Float32Array {
  const n = geo.n;
  const lim = new Float32Array(n);
  const endBlend = Math.max(1, Math.round(30 / geo.ds));
  for (let i = 0; i < n; i++) {
    const hw = geo.hw[i]!;
    let l = Math.max(0, Math.min(hw * cap, hw - margin));
    if (!geo.closed) {
      const e = Math.min(i, n - 1 - i);
      if (e < endBlend) l *= e / endBlend;
    }
    lim[i] = l;
  }
  return lim;
}

/**
 * Minimum-curvature line: minimise the sum of squared second differences of the offset polyline inside the usable
 * corridor. Coarse-to-fine projected Gauss-Seidel on the 4th difference (every level couples samples K apart).
 */
export function minCurvatureLine(geo: BranchGeometry, margin = 4.2, cap = 0.82): Float32Array {
  const n = geo.n;
  const u = new Float32Array(n);
  const lim = limits(geo, margin, cap);
  const levels = [16, 8, 4, 2];
  const sweepsAt = [500, 300, 200, 100];
  const px = new Float64Array(n);
  const pz = new Float64Array(n);
  for (let li = 0; li < levels.length; li++) {
    const K = Math.max(1, Math.round(levels[li]! * 4 / geo.ds / 4));
    for (let sw = 0; sw < sweepsAt[li]!; sw++) {
      for (let i = 0; i < n; i++) {
        px[i] = geo.cx[i]! + geo.rx[i]! * u[i]!;
        pz[i] = geo.cz[i]! + geo.rz[i]! * u[i]!;
      }
      // Jacobi-style sweep on the frozen positions is too slow; do true Gauss-Seidel on the stencil instead.
      const fwd = (sw & 1) === 0;
      for (let c = 0; c < n; c++) {
        const i = fwd ? c : n - 1 - c;
        const a2 = geo.idx(i - 2 * K);
        const a1 = geo.idx(i - K);
        const b1 = geo.idx(i + K);
        const b2 = geo.idx(i + 2 * K);
        const cxi = geo.cx[i]! + geo.rx[i]! * u[i]!;
        const czi = geo.cz[i]! + geo.rz[i]! * u[i]!;
        const ax = px[a2]! - 4 * px[a1]! + 6 * cxi - 4 * px[b1]! + px[b2]!;
        const az = pz[a2]! - 4 * pz[a1]! + 6 * czi - 4 * pz[b1]! + pz[b2]!;
        const g = ax * geo.rx[i]! + az * geo.rz[i]!;
        const nu = clamp(u[i]! - g / 6, -lim[i]!, lim[i]!);
        u[i] = nu;
        px[i] = geo.cx[i]! + geo.rx[i]! * nu;
        pz[i] = geo.cz[i]! + geo.rz[i]! * nu;
      }
    }
  }
  return u;
}

/** Racing line of one style derived from the shared minimum-curvature line. */
export function buildLine(geo: BranchGeometry, umc: Float32Array, st: LineStyle): LineData {
  const n = geo.n;
  const u = new Float32Array(n);
  const k = new Float32Array(n);
  const lim = limits(geo, st.margin, st.cap);
  const kcs = new Float32Array(n);
  geo.smooth(geo.kc, kcs, Math.max(1, Math.round(16 / geo.ds)));
  for (let i = 0; i < n; i++) {
    const l = lim[i]!;
    const inside = st.inside * l * clamp(kcs[i]! * INSIDE_REF_R, -1, 1);
    u[i] = clamp(st.lambda * umc[i]! + inside + st.bias * l, -l, l);
  }
  if (!geo.closed) {
    u[0] = 0;
    u[n - 1] = 0;
  }
  lineCurvature(geo, u, k);
  return { u, k };
}

/** Signed curvature of the offset polyline (Menger curvature over +-3 samples, then smoothed) into `k`. */
export function lineCurvature(geo: BranchGeometry, u: Float32Array, k: Float32Array): void {
  const n = geo.n;
  const m = 3;
  for (let i = 0; i < n; i++) {
    const a = geo.idx(i - m);
    const b = geo.idx(i + m);
    const px = geo.cx[i]! + geo.rx[i]! * u[i]!;
    const pz = geo.cz[i]! + geo.rz[i]! * u[i]!;
    const ax = geo.cx[a]! + geo.rx[a]! * u[a]!;
    const az = geo.cz[a]! + geo.rz[a]! * u[a]!;
    const bx = geo.cx[b]! + geo.rx[b]! * u[b]!;
    const bz = geo.cz[b]! + geo.rz[b]! * u[b]!;
    const v1x = px - ax, v1z = pz - az;
    const v2x = bx - px, v2z = bz - pz;
    const v3x = bx - ax, v3z = bz - az;
    const cross = v1x * v2z - v1z * v2x;
    const d = Math.hypot(v1x, v1z) * Math.hypot(v2x, v2z) * Math.hypot(v3x, v3z);
    k[i] = d > 1e-6 ? (2 * cross) / d : 0;
  }
  const tk = new Float32Array(n);
  geo.smooth(k, tk, Math.max(1, Math.round(12 / geo.ds)));
  for (let i = 0; i < n; i++) k[i] = tk[i]!;
}

/**
 * A static thing the line must keep clear of: path distance, lateral position and the clearance radius needed. `env` shapes the
 * bump along the path (m): it is held from `before` m ahead of `s` to `after` m past it, rises over `lead` before that and falls
 * over `tail` after it. Without `env` it is 25 / 55 / 10 / 25, which suits a buoy.
 */
export interface LineItem { s: number; u: number; r: number; env?: BumpEnvelope }
export interface BumpEnvelope { before: number; lead: number; after: number; tail: number }
const POINT_BUMP: BumpEnvelope = { before: 25, lead: 55, after: 10, tail: 25 };

/**
 * Copy of `base` with smooth bumps that clear every item (to the side that costs less lateral movement and fits the
 * corridor). Items are processed in the order given; later ones see the earlier bumps.
 */
export function shapeLine(geo: BranchGeometry, base: LineData, items: readonly LineItem[], st: LineStyle): LineData {
  const n = geo.n;
  const u = Float32Array.from(base.u);
  const lim = limits(geo, st.margin, st.cap);
  for (const it of items) {
    const uAt = geo.at(u, it.s);
    if (Math.abs(uAt - it.u) >= it.r) continue;
    const lAt = geo.at(lim, it.s);
    const candL = it.u - it.r;
    const candR = it.u + it.r;
    const okL = candL >= -lAt;
    const okR = candR <= lAt;
    let target: number;
    if (okL && okR) target = Math.abs(candL - uAt) <= Math.abs(candR - uAt) ? candL : candR;
    else if (okL) target = candL;
    else if (okR) target = candR;
    else target = clamp(uAt >= it.u ? candR : candL, -lAt, lAt); // no room: squeeze past, the probes will brake
    const delta = target - uAt;
    const f0 = geo.fidx(it.s);
    const e = it.env ?? POINT_BUMP;
    const reach = e.before + e.lead;
    const span = Math.ceil(Math.max(100, reach, e.after + e.tail) / geo.ds);
    for (let k = -span; k <= span; k++) {
      const a = k * geo.ds; // + after the item
      let w: number;
      if (a < 0) w = smooth01((a + reach) / e.lead);
      else w = 1 - smooth01((a - e.after) / e.tail);
      if (w <= 0) continue;
      const idx = geo.closed ? (((Math.round(f0) + k) % n) + n) % n : Math.round(f0) + k;
      if (idx < 0 || idx >= n) continue;
      u[idx] = clamp(u[idx]! + delta * w, -lim[idx]!, lim[idx]!);
    }
  }
  if (!geo.closed) {
    u[0] = 0;
    u[n - 1] = 0;
  }
  const k = new Float32Array(n);
  lineCurvature(geo, u, k);
  return { u, k };
}

const smooth01 = (x: number): number => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};

const INSIDE_REF_R = 200;


export interface ProfileParams {
  /** Usable lateral acceleration, m/s^2 (already includes the skill factor squared). */
  aLat: number;
  /** Braking deceleration the boat can count on, m/s^2. */
  brake: number;
  /** Hard cap (branch target speed), m/s. */
  cap: number;
  /** Lowest corner speed, m/s. */
  floor: number;
  /** Yaw rate cap at low speed, rad/s. */
  yawLow: number;
  /** Top speed used to size crest flights (the boat cannot brake while airborne), m/s. */
  flightSpeed: number;
}

/** Fastest-safe speed per sample, with the braking envelope applied. */
export function buildProfile(geo: BranchGeometry, line: LineData, p: ProfileParams): Float32Array {
  const n = geo.n;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const kk = Math.max(Math.abs(line.k[i]!), 1e-4);
    const vc = Math.sqrt(p.aLat / kk);
    const vy = p.yawLow / kk;
    v[i] = clamp(Math.min(vc, vy, p.cap), p.floor, p.cap);
  }
  // Crests: the hull leaves the water there and cannot brake for a while, so the envelope must be met before them.
  const noBrake = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = geo.flightFrom(i, p.flightSpeed);
    if (f > 0) {
      const zone = Math.ceil(f / geo.ds) + 2;
      for (let k = 0; k <= zone; k++) noBrake[geo.idx(i + k)] = 1;
    }
  }
  const passes = geo.closed ? 3 : 1;
  const total = passes * n;
  for (let step = 1; step <= total; step++) {
    const i = geo.closed ? (((n - step) % n) + n) % n : n - 1 - step;
    if (i < 0) break;
    const j = geo.closed ? (i + 1) % n : i + 1;
    if (j >= n) continue;
    // Descending slopes make the braking weaker: gravity helps the boat along.
    const descent = Math.max(0, -geo.grade[i]!);
    const a = noBrake[i] ? 0.5 : Math.max(3.5, p.brake - GRAVITY * descent / Math.sqrt(1 + descent * descent));
    const lim = Math.sqrt(v[j]! * v[j]! + 2 * a * geo.ds);
    if (lim < v[i]!) v[i] = lim;
  }
  return v;
}

/**
 * Library of geometry / lines / profiles for one spline. Lines are shared between racers with the same style.
 */
export class PathLibrary {
  private readonly geos: BranchGeometry[] = [];
  private readonly lines = new Map<string, LineData>();
  private readonly mc: (Float32Array | undefined)[] = [];
  readonly sample: TrackSample = createTrackSample();

  constructor(readonly spline: TrackSpline) {
    for (let b = 0; b < spline.branchCount; b++) this.geos.push(new BranchGeometry(spline, b));
  }

  get branchCount(): number { return this.geos.length; }
  geo(branch: number): BranchGeometry { return this.geos[branch]!; }

  line(branch: number, st: LineStyle): LineData {
    const key = lineKey(branch, st);
    let l = this.lines.get(key);
    if (!l) {
      let umc = this.mc[branch];
      if (!umc) umc = this.mc[branch] = minCurvatureLine(this.geos[branch]!);
      l = buildLine(this.geos[branch]!, umc, st);
      this.lines.set(key, l);
    }
    return l;
  }
}
