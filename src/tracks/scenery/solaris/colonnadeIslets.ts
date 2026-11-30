/**
 * Islets: the shoals, stylobate mounds and pier pads of the Sunken Colonnade. A star-shaped mound is lofted around a
 * centre; along every ray it stops at least `margin` metres short of any racing channel (the ChannelField), so the
 * decor standing on it can never intrude into the racing water. The rim sinks to the generic seabed (ground sampler)
 * so there are no gaps between the mound and the terrain pass.
 */
import type { MaterialKind } from '../../../core/contracts';
import { noise2, groundAt, type Shared, TAU, clamp, lerp } from './colonnadeKit';

export interface IsletSpec {
  x: number;
  z: number;
  /** Rotation about +Y (positive turns left, like xf). */
  yaw: number;
  /** Half extents across (local x) and along (local z), metres. */
  rx: number;
  rz: number;
  /** Absolute y of the flat top. */
  top: number;
  /** Local water height for the wet band / caustics. */
  water: number;
  seed: number;
  margin?: number;
  wobble?: number;
  topMat?: MaterialKind;
  slopeMat?: MaterialKind;
  /** Plateau fraction of the full radius (default 0.62). */
  plateau?: number;
  /** Angular resolution multiplier (default 1). */
  res?: number;
  /** Fewer rings (pier pads, tiny shoals). */
  small?: boolean;
}

export class Islet {
  /** Per-angle clip factor (1 = unclipped) and wobble. */
  constructor(
    readonly spec: IsletSpec, private readonly T: Float32Array, private readonly W: Float32Array,
    readonly plateauFrac: number,
  ) {}

  get n(): number { return this.T.length; }
  get top(): number { return this.spec.top; }

  /** Local ellipse coordinates (u = lx/rx, v = lz/rz) of a world point. */
  private local(x: number, z: number, out: [number, number]): void {
    const dx = x - this.spec.x;
    const dz = z - this.spec.z;
    const c = Math.cos(this.spec.yaw);
    const s = Math.sin(this.spec.yaw);
    // inverse of Ry(yaw): lx = dx c - dz s ; lz = dx s + dz c
    out[0] = (dx * c - dz * s) / this.spec.rx;
    out[1] = (dx * s + dz * c) / this.spec.rz;
  }

  private readonly tmp: [number, number] = [0, 0];

  /** Normalised radius of the point relative to the local plateau edge (< 1 means on the plateau). */
  plateauRatio(x: number, z: number): number {
    this.local(x, z, this.tmp);
    const a = Math.atan2(this.tmp[1], this.tmp[0]);
    const f = ((a / TAU) + 1) % 1 * this.n;
    const i0 = Math.floor(f) % this.n;
    const i1 = (i0 + 1) % this.n;
    const k = f - Math.floor(f);
    const lim = lerp(this.T[i0]! * this.W[i0]!, this.T[i1]! * this.W[i1]!, k) * this.plateauFrac;
    return Math.hypot(this.tmp[0], this.tmp[1]) / Math.max(0.05, lim);
  }

  /** True when (x, z) lies on the flat plateau with `inset` metres to spare. */
  inside(x: number, z: number, inset = 0): boolean {
    return this.plateauRatio(x, z) < 1 - inset / Math.min(this.spec.rx, this.spec.rz);
  }

  /** Random point on the plateau (inset in metres); null when none was found in 24 tries. */
  point(rnd: () => number, inset: number, out: { x: number; z: number }): boolean {
    const c = Math.cos(this.spec.yaw);
    const s = Math.sin(this.spec.yaw);
    for (let k = 0; k < 24; k++) {
      const a = rnd() * TAU;
      const d = Math.sqrt(rnd());
      const lx = Math.cos(a) * d * this.spec.rx;
      const lz = Math.sin(a) * d * this.spec.rz;
      const x = this.spec.x + lx * c + lz * s;
      const z = this.spec.z - lx * s + lz * c;
      if (this.inside(x, z, inset)) { out.x = x; out.z = z; return true; }
    }
    return false;
  }

  /** World position of a local plan point of the islet (before clipping). */
  world(lx: number, lz: number, out: { x: number; z: number }): void {
    const c = Math.cos(this.spec.yaw);
    const s = Math.sin(this.spec.yaw);
    out.x = this.spec.x + lx * c + lz * s;
    out.z = this.spec.z - lx * s + lz * c;
  }
}

/** Build one islet; null when its centre is already inside a channel. */
export function buildIslet(sh: Shared, spec: IsletSpec): Islet | null {
  const { ctx, out, field } = sh;
  const margin = spec.margin ?? 1.2;
  const c = Math.cos(spec.yaw);
  const s = Math.sin(spec.yaw);
  const N = Math.max(14, Math.round(36 * sh.detail * (spec.res ?? 1)));
  const wob = spec.wobble ?? 0.14;
  const T = new Float32Array(N);
  const W = new Float32Array(N);
  const place = (lx: number, lz: number, o: [number, number]): void => {
    o[0] = spec.x + lx * c + lz * s;
    o[1] = spec.z - lx * s + lz * c;
  };
  const p: [number, number] = [0, 0];
  place(0, 0, p);
  if (field.clearance(p[0], p[1]) < margin) return null;
  for (let k = 0; k < N; k++) {
    const a = (k / N) * TAU;
    const w = 1 + wob * (noise2(Math.cos(a) * 3, Math.sin(a) * 3, spec.seed, 1, 2) - 0.5) * 2;
    W[k] = w;
    let t = 0;
    for (let tt = 0.04; tt <= 1.2 + 1e-6; tt += 0.03) {
      place(Math.cos(a) * spec.rx * w * tt, Math.sin(a) * spec.rz * w * tt, p);
      if (field.clearance(p[0], p[1]) < margin) break;
      t = tt;
    }
    T[k] = Math.max(0.0, t);
  }
  // smooth the clip so a single narrow ray does not pinch the whole mound
  const T2 = new Float32Array(N);
  for (let k = 0; k < N; k++) T2[k] = Math.min(T[k]!, 0.5 * T[k]! + 0.25 * (T[(k + N - 1) % N]! + T[(k + 1) % N]!) + 0.06);
  let avg = 0;
  for (let k = 0; k < N; k++) avg += T2[k]!;
  if (avg / N < 0.3) return null;
  for (let k = 0; k < N; k++) T[k] = T2[k]!;
  const islet = new Islet(spec, T, W, spec.plateau ?? 0.62);

  // rings (fractions of each ray's reach) and heights
  const fr = spec.small ? [0, islet.plateauFrac, 0.9, 1.0] : [0, islet.plateauFrac, 0.72, 0.84, 0.95, 1.0];
  const beach = Math.min(spec.top - 0.6, spec.water + 0.12);
  const ease = spec.small ? [0, 0, 0.4, 1.0] : [0, 0, 0.12, 0.3, 0.62, 1.0];
  const rows = fr.length;
  const cols = N + 1;
  const pts = new Float32Array(rows * cols * 3);
  const wys = new Float32Array(rows * cols);
  const pw: [number, number] = [0, 0];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = i % N;
      const a = (k / N) * TAU;
      const t = fr[j]! * T[k]!;
      place(Math.cos(a) * spec.rx * W[k]! * t, Math.sin(a) * spec.rz * W[k]! * t, pw);
      let y = lerp(spec.top, beach, ease[j]!);
      if (j >= 1 && j <= rows - 2) y += (noise2(pw[0], pw[1], spec.seed + 5, 0.25, 2) - 0.5) * 0.3 * (j === 1 ? 0 : 1);
      const idx = (j * cols + i) * 3;
      pts[idx] = pw[0];
      pts[idx + 1] = y;
      pts[idx + 2] = pw[1];
      wys[j * cols + i] = spec.water;
    }
  }
  const topMat = spec.topMat ?? 'limestone';
  const slopeMat = spec.slopeMat ?? 'sand';
  const gt = out.terr(topMat, spec.water);
  gt.grid(2, cols, pts.subarray(0, 2 * cols * 3), { closeCols: true }, undefined);
  const gs = out.terr(slopeMat, spec.water);
  gs.grid(rows - 1, cols, pts.subarray(cols * 3), { closeCols: true, waterYs: wys.subarray(cols) }, undefined);
  // skirt: from the beach ring down to the generic seabed (below it everywhere)
  const sk = new Float32Array(2 * cols * 3);
  for (let i = 0; i < cols; i++) {
    const idx = ((rows - 1) * cols + i) * 3;
    const x = pts[idx]!;
    const z = pts[idx + 2]!;
    const by = pts[idx + 1]!;
    const gnd = groundAt(ctx, x, z, spec.water - 6);
    sk[i * 3] = x; sk[i * 3 + 1] = by; sk[i * 3 + 2] = z;
    sk[(cols + i) * 3] = x; sk[(cols + i) * 3 + 1] = Math.min(by - 0.5, gnd - 0.9); sk[(cols + i) * 3 + 2] = z;
  }
  const gk = out.terr(slopeMat, spec.water);
  gk.grid(2, cols, sk, { closeCols: true }, undefined);
  return islet;
}

/** Convenience: clamp a number into [lo, hi] (re-exported for the temple builders). */
export const clampTo = clamp;
