/**
 * Local sculpting helpers for the IRONCLAD MK-IV (armour panels, bolts, rolled rings).
 * Build-time only. Everything returns plain indexed geometries (position / normal / uv) that the craft
 * hands to CraftBuilder.add(). No Math.random, no per-frame code.
 */
import type * as THREE from 'three/webgpu';
import { gridToGeometry, makeGeometry, mergeSimple, type GridOpts } from '../kit/grid';
import type { HullLoftOpts } from '../kit/hull';
import { hullPath } from '../kit/hull';
import { fnOf, type Knots, type V3 } from '../kit/spline';

type Vec = [number, number, number];

const sub = (a: V3, b: V3): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addv = (a: V3, b: V3): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): Vec => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp3 = (a: V3, b: V3, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Build a knot list over t = (z - z0) / length from a function of z sampled every `step` metres. */
export function knotsFromFn(fn: (z: number) => number, z0: number, length: number, step = 0.3): Knots {
  const n = Math.max(2, Math.round(length / step));
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([t, fn(z0 + t * length)]);
  }
  return out;
}

/** Piecewise-monotone function of z from [z, value] pairs. */
export const zFn = (pts: ReadonlyArray<readonly [number, number]>): ((z: number) => number) => fnOf(pts);

/** Total winding normal of a geometry (area weighted). */
function windingSum(g: THREE.BufferGeometry): Vec {
  const p = g.getAttribute('position');
  const ix = g.getIndex();
  let sx = 0, sy = 0, sz = 0;
  const n = ix ? ix.count : p.count;
  for (let i = 0; i < n; i += 3) {
    const a = ix ? ix.getX(i) : i, b = ix ? ix.getX(i + 1) : i + 1, c = ix ? ix.getX(i + 2) : i + 2;
    const e1: Vec = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)];
    const e2: Vec = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)];
    const cr = cross(e1, e2);
    sx += cr[0]; sy += cr[1]; sz += cr[2];
  }
  return [sx, sy, sz];
}

/** gridToGeometry, flipped automatically when its winding disagrees with `hint`. */
export function orientedGrid(P: ArrayLike<number>, M: number, N: number, hint: V3, opts: GridOpts = {}): THREE.BufferGeometry {
  let g = gridToGeometry(P, M, N, opts);
  if (dot(windingSum(g), hint) < 0) {
    g.dispose();
    g = gridToGeometry(P, M, N, { ...opts, flip: !opts.flip });
  }
  return g;
}

/** A parametric surface patch: (u, v) in [0, 1]^2 -> point. */
export type Surface = (u: number, v: number) => V3;

export interface PanelOpts {
  u0: number; u1: number; v0: number; v1: number;
  /** Grid cells across the face (default 1 x 1). */
  nu?: number; nv?: number;
  /** Height of the plate face above the surface (m). */
  lift: number;
  /** Width of the rolled / chamfered edge (m). */
  bevel: number;
  /** Direction that is "outside" (decides the normal sign). */
  out: V3;
}

/**
 * A raised armour plate lying on a parametric surface: a flat (or gently curved) face lifted by `lift`
 * with a chamfered skirt all the way round (a bevelled panel break, never a box). 10..40 triangles.
 */
export function bevelPanel(surf: Surface, o: PanelOpts): THREE.BufferGeometry {
  const nu = o.nu ?? 1;
  const nv = o.nv ?? 1;
  const e = 1e-3;
  const cl = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
  const nrm = (u: number, v: number): Vec => {
    const du = sub(surf(cl(u + e), v), surf(cl(u - e), v));
    const dv = sub(surf(u, cl(v + e)), surf(u, cl(v - e)));
    const n = norm(cross(du, dv));
    return dot(n, o.out) < 0 ? mul(n, -1) : n;
  };
  const um = (o.u0 + o.u1) / 2, vm = (o.v0 + o.v1) / 2;
  const lenU = len(sub(surf(o.u1, vm), surf(o.u0, vm))) || 1;
  const lenV = len(sub(surf(um, o.v1), surf(um, o.v0))) || 1;
  const b = Math.min(o.bevel, 0.35 * Math.min(lenU, lenV));
  const du = (o.u1 - o.u0) * b / lenU;
  const dv = (o.v1 - o.v0) * b / lenV;
  const iu0 = o.u0 + du, iu1 = o.u1 - du, iv0 = o.v0 + dv, iv1 = o.v1 - dv;
  const at = (u: number, v: number, lift: number): Vec => addv(surf(u, v), mul(nrm(u, v), lift));
  const centreN = nrm(um, vm);
  const parts: THREE.BufferGeometry[] = [];

  // top face
  const P: number[] = [];
  for (let i = 0; i <= nu; i++) {
    for (let j = 0; j <= nv; j++) {
      const p = at(iu0 + (iu1 - iu0) * (i / nu), iv0 + (iv1 - iv0) * (j / nv), o.lift);
      P.push(p[0], p[1], p[2]);
    }
  }
  parts.push(orientedGrid(P, nu + 1, nv + 1, centreN));

  // skirt strips (outer edge on the surface, inner edge on the top face)
  const strip = (n: number, outer: (k: number) => Vec, inner: (k: number) => Vec, hintN: V3): void => {
    const S: number[] = [];
    for (let k = 0; k <= n; k++) {
      const a = outer(k), c = inner(k);
      S.push(a[0], a[1], a[2], c[0], c[1], c[2]);
    }
    parts.push(orientedGrid(S, n + 1, 2, hintN));
  };
  const f = (k: number, n: number): number => k / n;
  strip(nv, (k) => at(o.u0, o.v0 + (o.v1 - o.v0) * f(k, nv), 0), (k) => at(iu0, iv0 + (iv1 - iv0) * f(k, nv), o.lift), centreN);
  strip(nv, (k) => at(o.u1, o.v0 + (o.v1 - o.v0) * f(k, nv), 0), (k) => at(iu1, iv0 + (iv1 - iv0) * f(k, nv), o.lift), centreN);
  strip(nu, (k) => at(o.u0 + (o.u1 - o.u0) * f(k, nu), o.v0, 0), (k) => at(iu0 + (iu1 - iu0) * f(k, nu), iv0, o.lift), centreN);
  strip(nu, (k) => at(o.u0 + (o.u1 - o.u0) * f(k, nu), o.v1, 0), (k) => at(iu0 + (iu1 - iu0) * f(k, nu), iv1, o.lift), centreN);

  const out = mergeSimple(parts);
  for (const g of parts) g.dispose();
  return out;
}

/** A planar quad surface from 4 corners (c00 -> c10 along u, c00 -> c01 along v). */
export function quadSurface(c00: V3, c10: V3, c01: V3, c11: V3): Surface {
  return (u, v) => {
    const a = lerp3(c00, c10, u);
    const b = lerp3(c01, c11, u);
    return lerp3(a, b, v);
  };
}

export interface BoltSite { p: V3; n: V3 }

/**
 * Hex bolt heads (flat shaded, one merged geometry): base radius r, standing `h` above the surface.
 */
export function bolts(sites: ReadonlyArray<BoltSite>, r: number, h: number, sides = 6): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const tri = (a: V3, b: V3, c: V3, hint: V3): void => {
    const g = cross(sub(b, a), sub(c, a));
    const nn = norm(dot(g, hint) < 0 ? mul(g, -1) : g);
    const base = pos.length / 3;
    const order = dot(g, hint) < 0 ? [a, c, b] : [a, b, c];
    for (const v of order) { pos.push(v[0], v[1], v[2]); nor.push(nn[0], nn[1], nn[2]); uv.push(0, 0); }
    idx.push(base, base + 1, base + 2);
  };
  for (const s of sites) {
    const n = norm(s.n);
    const ref: V3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const t1 = norm(cross(n, ref));
    const t2 = cross(n, t1);
    const ring = (rad: number, hh: number, i: number): Vec => {
      const a = (i / sides) * Math.PI * 2;
      return [
        s.p[0] + t1[0] * Math.cos(a) * rad + t2[0] * Math.sin(a) * rad + n[0] * hh,
        s.p[1] + t1[1] * Math.cos(a) * rad + t2[1] * Math.sin(a) * rad + n[1] * hh,
        s.p[2] + t1[2] * Math.cos(a) * rad + t2[2] * Math.sin(a) * rad + n[2] * hh,
      ];
    };
    const top: Vec = [s.p[0] + n[0] * h, s.p[1] + n[1] * h, s.p[2] + n[2] * h];
    for (let i = 0; i < sides; i++) {
      const a0 = ring(r, 0, i), a1 = ring(r, 0, i + 1);
      const b0 = ring(r * 0.72, h * 0.8, i), b1 = ring(r * 0.72, h * 0.8, i + 1);
      const mid = addv(addv(a0, a1), addv(b0, b1));
      const radial: Vec = sub([mid[0] / 4, mid[1] / 4, mid[2] / 4], s.p);
      tri(a0, a1, b1, radial);
      tri(a0, b1, b0, radial);
      tri(b0, b1, top, n);
    }
  }
  return makeGeometry(pos, nor, uv, idx);
}

/** `count` evenly spaced bolt sites along a surface line v = const, u from u0 to u1. */
export function boltLine(surf: Surface, out: V3, u0: number, u1: number, v: number, count: number, lift = 0): BoltSite[] {
  const sites: BoltSite[] = [];
  const e = 1e-3;
  const cl = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
  for (let i = 0; i < count; i++) {
    const u = count === 1 ? (u0 + u1) / 2 : u0 + ((u1 - u0) * i) / (count - 1);
    const n0 = norm(cross(sub(surf(cl(u + e), v), surf(cl(u - e), v)), sub(surf(u, cl(v + e)), surf(u, cl(v - e)))));
    const n = dot(n0, out) < 0 ? mul(n0, -1) : n0;
    sites.push({ p: addv(surf(u, v), mul(n, lift)), n });
  }
  return sites;
}

/** Closed outline of a hull section at parameter t (deck centre -> starboard keel -> port -> back). */
export function sectionRing(o: HullLoftOpts, t: number, off: V3 = [0, 0, 0]): V3[] {
  const K = o.points.length;
  const pts: V3[] = [];
  for (let k = 0; k < K; k++) pts.push(hullPath(o, k, 1, [t], off)[0]);
  for (let k = K - 2; k >= 1; k--) pts.push(hullPath(o, k, -1, [t], off)[0]);
  pts.push(pts[0]);
  return pts;
}

/** Rounded rectangle path in the XZ plane (for coamings / frames). */
export function roundRectPath(cx: number, y: number, cz: number, hx: number, hz: number, r: number, perCorner = 4): V3[] {
  const pts: V3[] = [];
  const corners: [number, number, number][] = [
    [cx + hx - r, cz - hz + r, -Math.PI / 2], [cx + hx - r, cz + hz - r, 0],
    [cx - hx + r, cz + hz - r, Math.PI / 2], [cx - hx + r, cz - hz + r, Math.PI],
  ];
  for (const [px, pz, a0] of corners) {
    for (let i = 0; i <= perCorner; i++) {
      const a = a0 + (i / perCorner) * (Math.PI / 2);
      pts.push([px + Math.cos(a) * r, y, pz + Math.sin(a) * r]);
    }
  }
  pts.push(pts[0]);
  return pts;
}

// ───────────────────────────── creased hull loft (fixed variant of kit hullLoft) ─────────────────────────────
// The kit's hullLoft leaves an unmeshed strip in front of every `sharp` crease: the last sample of a run is never emitted, so a
// 1-span run produces no faces at all. This variant ends every run ON its crease point (the next run starts on the same point
// with a break), which gives the hard edge with correct one-sided normals. Same options as the kit's hullLoft.

export function loftCreased(o: HullLoftOpts): THREE.BufferGeometry {
  const K = o.points.length;
  if (K < 3) throw new Error('loftCreased needs at least 3 control points');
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

  const R = 2 * K - 2;
  const ringIdx: number[] = [];
  const ringSide: number[] = [];
  for (let k = 0; k < K; k++) { ringIdx.push(k); ringSide.push(1); }
  for (let k = K - 2; k >= 1; k--) { ringIdx.push(k); ringSide.push(-1); }
  const sharp = ringIdx.map((k) => sharpS[k]);
  const spanSeg = (k: number): number => {
    const s = o.spans ?? 2;
    const a = typeof s === 'number' ? s : (s[Math.min(k, s.length - 1)] ?? 2);
    return Math.max(1, Math.round(a));
  };
  const sharpAt = sharp.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  const periodic = sharpAt.length === 0;
  const start = periodic ? 0 : sharpAt[0];
  const order = Array.from({ length: R }, (_, i) => (start + i) % R);
  const runStarts: number[] = [];
  if (periodic) runStarts.push(0);
  else for (let i = 0; i < R; i++) if (sharp[order[i]]) runStarts.push(i);
  const spanOf = (rotI: number): number => {
    const ka = ringIdx[order[rotI]];
    const kb = ringIdx[order[(rotI + 1) % R]];
    return spanSeg(Math.min(ka, kb));
  };
  const colRunStart: boolean[] = [];
  const colSpec: { rot: number; frac: number }[] = [];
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
    if (!periodic) { colSpec.push({ rot: b - 1, frac: 1 }); colRunStart.push(false); } // the run ends ON its crease point
  }
  const N = colSpec.length;
  const P = new Float32Array(M * N * 3);
  const px = new Array<number>(R);
  const py = new Array<number>(R);
  const tmp: number[] = [0, 0];
  for (let i = 0; i < M; i++) {
    const t = ts[i];
    for (let r = 0; r < R; r++) {
      px[r] = fx[ringIdx[r]](t) * ringSide[r] * ws;
      py[r] = fy[ringIdx[r]](t);
    }
    for (let c = 0; c < N; c++) {
      const { rot, frac } = colSpec[c];
      sampleSpanFixed(order, rot, frac, px, py, sharp, R, periodic, tmp);
      const o3 = (i * N + c) * 3;
      P[o3] = tmp[0] + off[0];
      P[o3 + 1] = tmp[1] + off[1];
      P[o3 + 2] = z0 + t * o.length + off[2];
    }
  }
  // The ring is "closed" only through the deck run; with creases the last column is the first crease point again, so the
  // closing quad is zero width (skipped by the mesher) and the seam normal falls back to the first column's.
  return gridToGeometry(P, M, N, { breakCol: colRunStart, closedCols: true, capStart: o.capBow, capEnd: o.capStern, uvScale: o.uvScale });
}

function sampleSpanFixed(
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
  const startIsCrease = !periodic && sharp[i1];
  const endIsCrease = !periodic && sharp[i2];
  const ta: [number, number] = startIsCrease ? [dx / d, dy / d] : tan(rot);
  const tb: [number, number] = endIsCrease ? [dx / d, dy / d] : tan(rot + 1);
  const s = frac, s2 = s * s, s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  out[0] = h00 * ax + h10 * d * ta[0] + h01 * bx + h11 * d * tb[0];
  out[1] = h00 * ay + h10 * d * ta[1] + h01 * by + h11 * d * tb[1];
}
