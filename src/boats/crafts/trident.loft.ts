/**
 * TRIDENT ZERO helper: asymmetric side-hull loft. The kit `fuselage` is symmetric about its own axis; a tunnel-cat
 * sponson is not (flat inner tunnel wall, flared outer wall, deep-V keel). Every ring is built from four superelliptic
 * quadrants (top / bottom x inner / outer) with their own exponents, then meshed with the kit's grid mesher so
 * normals, winding and caps follow the kit conventions (ring starts at the top, runs towards +X, then down and back).
 *
 * Local frame: the sponson axis is x = 0 (+X = OUTER side for the starboard hull, -X = inner tunnel wall).
 */
import type * as THREE from 'three/webgpu';
import { gridToGeometry } from '../kit/grid';
import { fnOf, type Knots } from '../kit/spline';

export interface SponsonStation {
  z: number;
  /** Centre height of the section: the widest point. */
  cy: number;
  /** Half-height above / below the centre. */
  ht: number;
  hb: number;
  /** Half-width towards the tunnel (-X) / towards the outside (+X). */
  wi: number;
  wo: number;
  /** Superellipse exponents: top-inner, top-outer, bottom-inner, bottom-outer. */
  nti?: number;
  nto?: number;
  nbi?: number;
  nbo?: number;
  /** Shift of the keel line towards the tunnel (-X), metres. */
  kx?: number;
  /** Outer wall flare: extra outward x at the top, metres. */
  flare?: number;
}

export interface SponsonOpts {
  stations: ReadonlyArray<SponsonStation>;
  around: number;
  subdivide: number;
  capEnd?: boolean;
}

/** Interpolators (PCHIP over the station index) shared by the mesher and the surface-point queries. */
export function sponsonFns(st: ReadonlyArray<SponsonStation>) {
  const k = (pick: (s: SponsonStation) => number) => fnOf(st.map((s, i) => [i, pick(s)] as const));
  return {
    z: k((s) => s.z), cy: k((s) => s.cy), ht: k((s) => s.ht), hb: k((s) => s.hb), wi: k((s) => s.wi), wo: k((s) => s.wo),
    nti: k((s) => s.nti ?? 3), nto: k((s) => s.nto ?? 3), nbi: k((s) => s.nbi ?? 1.7), nbo: k((s) => s.nbo ?? 1.7),
    kx: k((s) => s.kx ?? 0), flare: k((s) => s.flare ?? 0),
  };
}

const sgnPow = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v), e);

export function sponsonBody(o: SponsonOpts): THREE.BufferGeometry {
  const st = o.stations;
  const f = sponsonFns(st);
  const rows: number[] = [];
  for (let i = 0; i < st.length - 1; i++) for (let s = 0; s < 1 + o.subdivide; s++) rows.push(i + s / (1 + o.subdivide));
  rows.push(st.length - 1);
  const M = rows.length;
  const N = o.around;
  const P = new Float32Array(M * N * 3);
  for (let i = 0; i < M; i++) {
    const t = rows[i];
    const cy = f.cy(t), ht = f.ht(t), hb = f.hb(t), wi = f.wi(t), wo = f.wo(t);
    const kx = f.kx(t), fl = f.flare(t);
    for (let j = 0; j < N; j++) {
      const th = Math.PI / 2 - (2 * Math.PI * j) / N;
      const c = Math.cos(th), s = Math.sin(th);
      const top = s >= 0;
      const outer = c >= 0;
      const n = top ? (outer ? f.nto(t) : f.nti(t)) : (outer ? f.nbo(t) : f.nbi(t));
      const e = 2 / Math.max(0.8, n);
      const u = sgnPow(c, e);
      const v = sgnPow(s, e);
      let x = u * (outer ? wo : wi);
      const y = cy + v * (top ? ht : hb);
      if (top && outer) x += fl * v; // flared top edge
      if (!top) x -= kx * -v; // keel shifted towards the tunnel
      const o3 = (i * N + j) * 3;
      P[o3] = x; P[o3 + 1] = y; P[o3 + 2] = f.z(t);
    }
  }
  return gridToGeometry(P, M, N, { closedCols: true, capEnd: o.capEnd });
}

/** Local x of the sponson surface at height y (top half only; the widest point is at cy). side +1 outer, -1 inner. */
export function sponsonEdgeX(st: ReadonlyArray<SponsonStation>, t: number, y: number, side: 1 | -1): number {
  const f = sponsonFns(st);
  const cy = f.cy(t);
  const top = y >= cy;
  const h = top ? f.ht(t) : f.hb(t);
  const n = top ? (side > 0 ? f.nto(t) : f.nti(t)) : (side > 0 ? f.nbo(t) : f.nbi(t));
  const v = Math.min(1, Math.abs(y - cy) / h);
  const u = Math.pow(Math.max(0, 1 - Math.pow(v, n)), 1 / n);
  const w = side > 0 ? f.wo(t) : f.wi(t);
  let x = side * u * w;
  if (top && side > 0) x += f.flare(t) * v;
  return x;
}

/** Station-index parameter t for a given z (bisection on the monotone z(t)). */
export function sponsonT(st: ReadonlyArray<SponsonStation>, z: number): number {
  const fz = sponsonFns(st).z;
  let lo = 0, hi = st.length - 1;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (fz(mid) < z) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

// ───────────────────────────── creased ring loft ─────────────────────────────
// The kit's hullLoft leaves an unmeshed strip in front of every `sharp` crease (the last sample of a run is never joined to
// the crease point). This is a corrected variant: every run ends ON its crease point, runs are separated by duplicate
// vertices (so normals break cleanly), and the ring is an explicit closed list so asymmetric sections are possible.

export interface RingPoint {
  x: number | Knots;
  y: number | Knots;
  /** Hard crease at this control point. */
  sharp?: boolean;
}

export interface RingLoftOpts {
  z0: number;
  length: number;
  /** FULL closed ring: top centre, then towards +X, down round the keel, back up the -X side (not repeated). First point must be sharp or the ring is smooth. */
  ring: ReadonlyArray<RingPoint>;
  stations?: number;
  stationsT?: ReadonlyArray<number>;
  /** Samples per ring span (index = span start point): one number or an array. */
  spans?: number | ReadonlyArray<number>;
  capStart?: boolean;
  capEnd?: boolean;
}

const negK = (v: number | Knots): number | Knots => (typeof v === 'number' ? -v : v.map(([t, k]) => [t, -k] as const));

/** Build a full symmetric ring from a starboard half list (deck centre ... keel centre). */
export function mirrorRing(half: ReadonlyArray<RingPoint>): RingPoint[] {
  const out: RingPoint[] = half.map((p) => ({ ...p }));
  for (let k = half.length - 2; k >= 1; k--) out.push({ x: negK(half[k].x), y: half[k].y, sharp: half[k].sharp });
  return out;
}

export function ringLoft(o: RingLoftOpts): THREE.BufferGeometry {
  const K = o.ring.length;
  const fx = o.ring.map((p) => fnOf(p.x));
  const fy = o.ring.map((p) => fnOf(p.y));
  const sharp = o.ring.map((p) => !!p.sharp);
  const nSt = o.stations ?? 24;
  const ts: number[] = o.stationsT ? [...o.stationsT] : Array.from({ length: nSt }, (_, i) => i / (nSt - 1));
  const M = ts.length;
  const spanSeg = (k: number): number => {
    const s = o.spans ?? 2;
    const a = typeof s === 'number' ? s : (s[Math.min(k, s.length - 1)] ?? 2);
    return Math.max(1, Math.round(a));
  };
  const sharpAt = sharp.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  const periodic = sharpAt.length === 0;
  const cols: { k: number; frac: number }[] = [];
  const breakCol: boolean[] = [];
  if (periodic) {
    for (let k = 0; k < K; k++) for (let s = 0; s < spanSeg(k); s++) { cols.push({ k, frac: s / spanSeg(k) }); breakCol.push(false); }
  } else {
    for (let r = 0; r < sharpAt.length; r++) {
      const a = sharpAt[r];
      const b = r + 1 < sharpAt.length ? sharpAt[r + 1] : sharpAt[0] + K;
      for (let k = a; k < b; k++) {
        const seg = spanSeg(k % K);
        for (let s = 0; s < seg; s++) { cols.push({ k: k % K, frac: s / seg }); breakCol.push(k === a && s === 0); }
      }
      cols.push({ k: b % K, frac: 0 }); // the run ends ON its crease point
      breakCol.push(false);
    }
  }
  const N = cols.length;
  const P = new Float32Array(M * N * 3);
  const px = new Array<number>(K);
  const py = new Array<number>(K);
  const out: number[] = [0, 0];
  const z0 = o.z0;
  for (let i = 0; i < M; i++) {
    const t = ts[i];
    for (let k = 0; k < K; k++) { px[k] = fx[k](t); py[k] = fy[k](t); }
    for (let c = 0; c < N; c++) {
      sampleRingSpan(cols[c].k, cols[c].frac, px, py, sharp, K, periodic, out);
      const o3 = (i * N + c) * 3;
      P[o3] = out[0]; P[o3 + 1] = out[1]; P[o3 + 2] = z0 + t * o.length;
    }
  }
  return gridToGeometry(P, M, N, { breakCol, closedCols: periodic, capStart: o.capStart, capEnd: o.capEnd });
}

function sampleRingSpan(k: number, frac: number, px: number[], py: number[], sharp: boolean[], K: number, periodic: boolean, out: number[]): void {
  const i1 = k;
  const i2 = (k + 1) % K;
  const ax = px[i1], ay = py[i1], bx = px[i2], by = py[i2];
  const dx = bx - ax, dy = by - ay;
  const d = Math.hypot(dx, dy);
  if (d < 1e-12 || frac === 0) { out[0] = ax; out[1] = ay; return; }
  const tan = (ip: number, pm: number, pn: number): [number, number] => {
    const ux0 = px[ip] - px[pm], uy0 = py[ip] - py[pm];
    const ux1 = px[pn] - px[ip], uy1 = py[pn] - py[ip];
    const l0 = Math.hypot(ux0, uy0) || 1;
    const l1 = Math.hypot(ux1, uy1) || 1;
    const tx = ux0 / l0 + ux1 / l1;
    const ty = uy0 / l0 + uy1 / l1;
    const l = Math.hypot(tx, ty);
    return l < 1e-9 ? [ux1 / l1, uy1 / l1] : [tx / l, ty / l];
  };
  const chord: [number, number] = [dx / d, dy / d];
  const t1 = !periodic && sharp[i1] ? chord : tan(i1, (i1 - 1 + K) % K, i2);
  const t2 = !periodic && sharp[i2] ? chord : tan(i2, i1, (i2 + 1) % K);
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
