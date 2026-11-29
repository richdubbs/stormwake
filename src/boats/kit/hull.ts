/**
 * Parametric hull lofting. A hull is a stack of cross-sections along Z (bow -Z .. stern +Z). Each
 * section is described by K named control points listed from the DECK CENTRELINE (index 0, x = 0) down
 * the STARBOARD side to the KEEL CENTRELINE (index K-1, x = 0). Every control point's x and y are
 * knots over t in [0,1] (0 = bow, 1 = stern) interpolated with monotone cubics, so steps, hollows,
 * flares and chine lines are all just knot lists. The port side is mirrored automatically.
 *
 * Points flagged `sharp` become hard creases (chines, keel, gunwale); everything between two creases is
 * a smooth run (straight if it has only two control points). The ring is closed and outward-facing.
 */
import type * as THREE from 'three/webgpu';
import { gridToGeometry } from './grid';
import { fnOf, type Knots } from './spline';

export interface HullPoint {
  x: number | Knots;
  y: number | Knots;
  /** Hard crease at this control point. */
  sharp?: boolean;
}

export interface HullLoftOpts {
  length: number;
  /** z of t = 0 (the bow). Default -length / 2. */
  z0?: number;
  points: ReadonlyArray<HullPoint>;
  /** Explicit station parameters in [0,1]; default `stations` evenly spaced over tRange. */
  stationsT?: ReadonlyArray<number>;
  stations?: number;
  /** Only build this slice of the hull (knots are still read over the full 0..1). Default [0,1]. */
  tRange?: readonly [number, number];
  /** Samples per span between control points: one number for all spans, or an array of K-1 (starboard order). */
  spans?: number | ReadonlyArray<number>;
  capBow?: boolean;
  capStern?: boolean;
  /** Offset applied to every point (e.g. to place a catamaran side hull). */
  offset?: readonly [number, number, number];
  /** Scale the half-breadth (x) of every point (width tuning). */
  widthScale?: number;
  uvScale?: readonly [number, number];
}

export function hullLoft(o: HullLoftOpts): THREE.BufferGeometry {
  const K = o.points.length;
  if (K < 3) throw new Error('hullLoft needs at least 3 control points');
  const fx = o.points.map((p) => fnOf(p.x));
  const fy = o.points.map((p) => fnOf(p.y));
  const sharpS = o.points.map((p) => !!p.sharp);

  const [t0, t1] = o.tRange ?? [0, 1];
  const nSt = o.stations ?? 24;
  const ts: number[] = o.stationsT ? [...o.stationsT] : Array.from({ length: nSt }, (_, i) => t0 + ((t1 - t0) * i) / (nSt - 1));
  const M = ts.length;
  const z0 = o.z0 ?? -o.length / 2;
  const off = o.offset ?? [0, 0, 0];
  const ws = o.widthScale ?? 1;

  // Full control ring: starboard 0..K-1 (deck centre -> keel), then port K-2..1.
  const R = 2 * K - 2;
  const ringIdx: number[] = []; // index into starboard controls
  const ringSide: number[] = []; // +1 starboard, -1 port
  for (let k = 0; k < K; k++) { ringIdx.push(k); ringSide.push(1); }
  for (let k = K - 2; k >= 1; k--) { ringIdx.push(k); ringSide.push(-1); }
  const sharp = ringIdx.map((k) => sharpS[k]);

  const spanSeg = (k: number): number => {
    const s = o.spans ?? 2;
    const a = typeof s === 'number' ? s : (s[Math.min(k, s.length - 1)] ?? 2);
    return Math.max(1, Math.round(a));
  };

  // Rotate the ring so it starts at a sharp point (so every run is an open polyline); remember the order.
  const sharpAt = sharp.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  const start = sharpAt.length ? sharpAt[0] : 0;
  const order = Array.from({ length: R }, (_, i) => (start + i) % R);
  // run boundaries in rotated order
  const runStarts: number[] = [];
  if (sharpAt.length === 0) runStarts.push(0);
  else for (let i = 0; i < R; i++) if (sharp[order[i]]) runStarts.push(i);

  // Count output columns and flag run starts.
  const spanOf = (rotI: number): number => { // segments of the span that starts at rotated ring index rotI
    const a = order[rotI];
    const b = order[(rotI + 1) % R];
    const ka = ringIdx[a];
    const kb = ringIdx[b];
    return spanSeg(Math.min(ka, kb));
  };
  const colRunStart: boolean[] = [];
  const colSpec: { rot: number; frac: number }[] = [];
  const periodic = sharpAt.length === 0;
  for (let r = 0; r < runStarts.length; r++) {
    const a = runStarts[r];
    const b = periodic ? R : runStarts[r + 1] ?? R;
    for (let i = a; i < b; i++) {
      const segs = spanOf(i);
      for (let s = 0; s < segs; s++) {
        colSpec.push({ rot: i, frac: s / segs });
        colRunStart.push(i === a && s === 0 && !periodic);
      }
    }
    // Close the run on the crease point that ends it (a duplicate of the next run's first column, with its own
    // one-sided normal) so there is no unjoined strip along the crease.
    if (!periodic) { colSpec.push({ rot: b - 1, frac: 1 }); colRunStart.push(false); }
  }
  const N = colSpec.length;

  const P = new Float32Array(M * N * 3);
  const px = new Array<number>(R);
  const py = new Array<number>(R);
  const tmp: number[] = [0, 0];
  for (let i = 0; i < M; i++) {
    const t = ts[i];
    for (let r = 0; r < R; r++) {
      const k = ringIdx[r];
      px[r] = fx[k](t) * ringSide[r] * ws;
      py[r] = fy[k](t);
    }
    // sample columns
    for (let c = 0; c < N; c++) {
      const { rot, frac } = colSpec[c];
      // gather the run that contains `rot`
      sampleSpan(order, rot, frac, px, py, sharp, R, periodic, tmp);
      const o3 = (i * N + c) * 3;
      P[o3] = tmp[0] + off[0];
      P[o3 + 1] = tmp[1] + off[1];
      P[o3 + 2] = z0 + t * o.length + off[2];
    }
  }

  return gridToGeometry(P, M, N, {
    breakCol: colRunStart,
    // with creases every run is explicitly closed (the last column coincides with the first); only a crease-free
    // ring needs the wrap-around seam
    closedCols: periodic,
    capStart: o.capBow,
    capEnd: o.capStern,
    uvScale: o.uvScale,
  });
}

/**
 * Hermite sample of the span starting at rotated ring index `rot`. Tangents are chord-weighted unit
 * directions of the neighbouring points, except across a crease (sharp) where the span is straight at
 * that end. This gives loop-free, overshoot-free, arc-length-ish curves without any global solve.
 */
function sampleSpan(
  order: number[], rot: number, frac: number, px: number[], py: number[], sharp: boolean[],
  R: number, periodic: boolean, out: number[],
): void {
  const idx = (r: number): number => order[((r % R) + R) % R];
  const i1 = idx(rot);
  const i2 = idx(rot + 1);
  const ax = px[i1], ay = py[i1], bx = px[i2], by = py[i2];
  const dx = bx - ax, dy = by - ay;
  const d = Math.hypot(dx, dy);
  if (d < 1e-12) { out[0] = ax; out[1] = ay; return; }
  const tan = (r: number, towards: number): [number, number] => {
    // r = rotated index of the point; `towards` is its span-neighbour used when this end is a crease.
    const ip = idx(r);
    if (!periodic && sharp[ip]) {
      const q = idx(towards);
      const ux = px[q] - px[ip], uy = py[q] - py[ip];
      const l = Math.hypot(ux, uy) || 1;
      return [ux / l, uy / l];
    }
    const pm = idx(r - 1);
    const pn = idx(r + 1);
    const ux0 = px[ip] - px[pm], uy0 = py[ip] - py[pm];
    const ux1 = px[pn] - px[ip], uy1 = py[pn] - py[ip];
    const l0 = Math.hypot(ux0, uy0) || 1;
    const l1 = Math.hypot(ux1, uy1) || 1;
    const tx = ux0 / l0 + ux1 / l1;
    const ty = uy0 / l0 + uy1 / l1;
    const l = Math.hypot(tx, ty);
    // A folded ring (the bow stem: the section collapses onto a line) has no defined tangent; a zero tangent is
    // symmetric, so starboard and port samples coincide exactly and the stem stays closed.
    return l < 1e-9 ? [0, 0] : [tx / l, ty / l];
  };
  // At a crease the OUTER neighbour belongs to the next run, so interior tangents at run ends are clamped
  // to the span itself: ends of runs that are creases use the span chord direction on that side.
  const startIsCrease = !periodic && sharp[i1];
  const endIsCrease = !periodic && sharp[i2];
  const t1 = startIsCrease ? ([dx / d, dy / d] as [number, number]) : tan(rot, rot + 1);
  const t2 = endIsCrease ? ([dx / d, dy / d] as [number, number]) : tan(rot + 1, rot);
  // If a run has only two points the interior tangent is the chord, so the span is a straight line.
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

/** Points along one control line of a hull (e.g. the sheer or chine) for rails, conduits and decals. */
export function hullPath(
  o: HullLoftOpts, k: number, side: 1 | -1, ts: ReadonlyArray<number>, off: readonly [number, number, number] = [0, 0, 0],
): [number, number, number][] {
  const fx = fnOf(o.points[k].x);
  const fy = fnOf(o.points[k].y);
  const z0 = o.z0 ?? -o.length / 2;
  const ws = o.widthScale ?? 1;
  return ts.map((t) => [side * fx(t) * ws + off[0] * side, fy(t) + off[1], z0 + t * o.length + off[2]] as [number, number, number]);
}
