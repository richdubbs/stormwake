/**
 * KRAKEN-9 helper: asymmetric closed-ring section loft.
 *
 * The kit's hullLoft mirrors one side of every section, which is right for a monohull but not for a catamaran
 * sidehull (flat armoured tunnel wall inboard, flared bulging flank outboard). `ringLoft` takes the FULL closed
 * ring of control lines (each a number or [t, v] knots, t = 0 bow .. 1 stern) with per-point crease flags and
 * lofts it with the same Hermite span sampling as hullLoft, through the kit's grid mesher.
 *
 * Ring order must run deck crown -> outboard (+X) side down -> keel -> inboard side back up, which gives
 * outward-facing normals for a hull whose outboard side is +X (mirror the geometry for the port hull).
 */
import type * as THREE from 'three/webgpu';
import { gridToGeometry } from '../kit/grid';
import { fnOf, type Knots } from '../kit/spline';

export interface RingPoint {
  x: number | Knots;
  y: number | Knots;
  /** Hard crease at this control point. */
  sharp?: boolean;
}

export interface RingLoftOpts {
  /** z of the bow (t = 0) and of the stern (t = 1). */
  z0: number;
  z1: number;
  points: ReadonlyArray<RingPoint>;
  stations: number;
  /** Samples per span (number, or one per ring segment). */
  spans?: number | ReadonlyArray<number>;
  capBow?: boolean;
  capStern?: boolean;
  /** Explicit station parameters (overrides `stations`). */
  stationsT?: ReadonlyArray<number>;
}

export function ringLoft(o: RingLoftOpts): THREE.BufferGeometry {
  const K = o.points.length;
  const fx = o.points.map((p) => fnOf(p.x));
  const fy = o.points.map((p) => fnOf(p.y));
  const sharp = o.points.map((p) => !!p.sharp);
  const first = sharp.findIndex((s) => s);
  if (first < 0) throw new Error('ringLoft needs at least one sharp point');
  const order = Array.from({ length: K }, (_, i) => (first + i) % K);

  const spanSeg = (k: number): number => {
    const s = o.spans ?? 2;
    const a = typeof s === 'number' ? s : (s[Math.min(k, s.length - 1)] ?? 2);
    return Math.max(1, Math.round(a));
  };
  const colRot: number[] = [];
  const colFrac: number[] = [];
  const colRunStart: boolean[] = [];
  // Every run (sharp point .. next sharp point) ends with a duplicate column AT the next sharp point, so the surface is
  // closed right up to the crease (the kit's hullLoft stops one sub-span short and leaves a slit). The next run's first column
  // sits at the same position with its own one-sided normal: a hard edge.
  for (let r = 0; r < K; r++) {
    const segs = spanSeg(order[r]);
    for (let s = 0; s < segs; s++) {
      colRot.push(r);
      colFrac.push(s / segs);
      colRunStart.push(s === 0 && sharp[order[r]]);
    }
    if (sharp[order[(r + 1) % K]]) {
      colRot.push(r);
      colFrac.push(1);
      colRunStart.push(false);
    }
  }
  const N = colRot.length;
  const ts: number[] = o.stationsT ? [...o.stationsT] : Array.from({ length: o.stations }, (_, i) => i / (o.stations - 1));
  const M = ts.length;
  const P = new Float32Array(M * N * 3);
  const px = new Array<number>(K);
  const py = new Array<number>(K);
  const tmp: [number, number] = [0, 0];
  for (let i = 0; i < M; i++) {
    const t = ts[i];
    for (let k = 0; k < K; k++) { px[k] = fx[k](t); py[k] = fy[k](t); }
    for (let c = 0; c < N; c++) {
      sample(order, colRot[c], colFrac[c], px, py, sharp, K, tmp);
      const o3 = (i * N + c) * 3;
      P[o3] = tmp[0];
      P[o3 + 1] = tmp[1];
      P[o3 + 2] = o.z0 + (o.z1 - o.z0) * t;
    }
  }
  return gridToGeometry(P, M, N, { breakCol: colRunStart, closedCols: true, capStart: o.capBow, capEnd: o.capStern });
}

/** Points along one control line (for rails / conduits). */
export function ringPath(
  o: RingLoftOpts, k: number, ts: ReadonlyArray<number>, off: readonly [number, number, number] = [0, 0, 0],
): [number, number, number][] {
  const fx = fnOf(o.points[k].x);
  const fy = fnOf(o.points[k].y);
  return ts.map((t) => [fx(t) + off[0], fy(t) + off[1], o.z0 + (o.z1 - o.z0) * t + off[2]] as [number, number, number]);
}

/** Hermite sample of the span that starts at rotated ring index `rot` (same scheme as hull.ts). */
function sample(
  order: number[], rot: number, frac: number, px: number[], py: number[], sharp: boolean[], K: number, out: [number, number],
): void {
  const idx = (r: number): number => order[((r % K) + K) % K];
  const i1 = idx(rot);
  const i2 = idx(rot + 1);
  const ax = px[i1], ay = py[i1], bx = px[i2], by = py[i2];
  const dx = bx - ax, dy = by - ay;
  const d = Math.hypot(dx, dy);
  if (d < 1e-12) { out[0] = ax; out[1] = ay; return; }
  const tan = (r: number): [number, number] => {
    const ip = idx(r);
    const pm = idx(r - 1);
    const pn = idx(r + 1);
    const ux0 = px[ip] - px[pm], uy0 = py[ip] - py[pm];
    const ux1 = px[pn] - px[ip], uy1 = py[pn] - py[ip];
    const l0 = Math.hypot(ux0, uy0) || 1;
    const l1 = Math.hypot(ux1, uy1) || 1;
    const tx = ux0 / l0 + ux1 / l1;
    const ty = uy0 / l0 + uy1 / l1;
    const l = Math.hypot(tx, ty);
    return l < 1e-9 ? [ux1 / l1, uy1 / l1] : [tx / l, ty / l];
  };
  const t1: [number, number] = sharp[i1] ? [dx / d, dy / d] : tan(rot);
  const t2: [number, number] = sharp[i2] ? [dx / d, dy / d] : tan(rot + 1);
  const s = frac;
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  out[0] = h00 * ax + h10 * d * t1[0] + h01 * bx + h11 * d * t2[0];
  out[1] = h00 * ay + h10 * d * t1[1] + h01 * by + h11 * d * t2[1];
}
