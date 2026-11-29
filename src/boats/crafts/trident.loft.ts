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
import { fnOf } from '../kit/spline';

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
