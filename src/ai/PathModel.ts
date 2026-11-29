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
import { DEG, clamp } from '../core/math';
import { GRAVITY, createTrackSample, type TrackSample } from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';

export const PATH_DS = 4; // m between samples

export interface LineStyle {
  /** Inside bias in a corner (0..1 of the usable half width). */
  aIn: number;
  /** Outside bias before and after a corner. */
  aOut: number;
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
  /** Smoothed signed curvature normalised by REF_R and clamped to [-1, 1]. */
  readonly kn: Float32Array;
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
    this.kn = new Float32Array(n);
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
    const tmp = new Float32Array(n);
    this.smooth(this.kc, tmp, 3);
    for (let i = 0; i < n; i++) this.kn[i] = clamp(tmp[i]! * REF_R, -1, 1);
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

/** Curvature radius at which the line fully commits to a corner (smaller radius = saturated). */
const REF_R = 420;

export function lineKey(branch: number, st: LineStyle): string {
  return `${branch}|${st.aIn.toFixed(2)}|${st.aOut.toFixed(2)}|${st.bias.toFixed(2)}|${st.margin.toFixed(1)}|${st.cap.toFixed(2)}`;
}

/** Build an out-in-out racing line for a branch. */
export function buildLine(geo: BranchGeometry, st: LineStyle): LineData {
  const n = geo.n;
  const ds = geo.ds;
  const u = new Float32Array(n);
  const k = new Float32Array(n);
  const ns = new Float32Array(n);
  geo.smooth(geo.kn, ns, Math.max(1, Math.round(14 / ds))); // +-14 m
  const pre = Math.max(1, Math.round(56 / ds)); // look-ahead for entry
  const post = Math.max(1, Math.round(36 / ds)); // look-behind for exit
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const here = ns[i]!;
    const ahead = ns[geo.idx(i + pre)]!;
    const behind = ns[geo.idx(i - post)]!;
    const ah = Math.abs(ahead);
    const bh = Math.abs(behind);
    const ch = Math.abs(here);
    const outA = ah > ch ? Math.sign(ahead) * (ah - ch) : 0;
    const outB = bh > ch ? Math.sign(behind) * (bh - ch) : 0;
    raw[i] = st.aIn * here - st.aOut * (outA + 0.8 * outB);
  }
  // Usable half width and end blending for open branches (they must start/finish on the centre-line).
  const endBlend = Math.max(1, Math.round(28 / ds));
  for (let i = 0; i < n; i++) {
    const hw = geo.hw[i]!;
    let lim = Math.max(0, Math.min(hw * st.cap, hw - st.margin));
    if (!geo.closed) {
      const e = Math.min(i, n - 1 - i);
      if (e < endBlend) lim *= e / endBlend;
    }
    u[i] = clamp((raw[i]! + st.bias) * lim, -lim, lim);
  }
  // Light smoothing so the line has no kinks.
  const tmp = new Float32Array(n);
  geo.smooth(u, tmp, Math.max(1, Math.round(10 / ds)));
  for (let i = 0; i < n; i++) {
    const hw = geo.hw[i]!;
    const lim = Math.max(0, Math.min(hw * st.cap, hw - st.margin));
    u[i] = clamp(tmp[i]!, -lim, lim);
  }
  if (!geo.closed) {
    u[0] = 0;
    u[n - 1] = 0;
  }
  // Curvature of the offset polyline (Menger curvature over +-2 samples).
  const m = 2;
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
  geo.smooth(k, tk, Math.max(1, Math.round(8 / ds)));
  for (let i = 0; i < n; i++) k[i] = tk[i]!;
  return { u, k };
}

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
  const passes = geo.closed ? 3 : 1;
  const total = passes * n;
  for (let step = 1; step <= total; step++) {
    const i = geo.closed ? (((n - step) % n) + n) % n : n - 1 - step;
    if (i < 0) break;
    const j = geo.closed ? (i + 1) % n : i + 1;
    if (j >= n) continue;
    // Descending slopes make the braking weaker: gravity helps the boat along.
    const descent = Math.max(0, -geo.grade[i]!);
    const a = Math.max(3.5, p.brake - GRAVITY * descent / Math.sqrt(1 + descent * descent));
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
      l = buildLine(this.geos[branch]!, st);
      this.lines.set(key, l);
    }
    return l;
  }
}

/** Degrees helper re-exported for the director. */
export const DEG_TO_RAD = DEG;
