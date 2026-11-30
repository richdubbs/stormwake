/**
 * Corsair helper: flat-shaded planar-facet geometry. hullLoft smooths normals across stations and (for
 * sharp points) leaves a one-sample gap along every crease, so the faceted stealth skin is built here from
 * explicit convex polygons instead. Everything is build-time only.
 */
import type * as THREE from 'three/webgpu';
import { makeGeometry } from '../kit/grid';

export type P3 = readonly [number, number, number];

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const mirrorPts = (pts: ReadonlyArray<P3>): P3[] => pts.map((p) => [-p[0], p[1], p[2]] as P3);
export const centroid = (pts: ReadonlyArray<P3>): P3 => {
  let x = 0, y = 0, z = 0;
  for (const p of pts) { x += p[0]; y += p[1]; z += p[2]; }
  const n = pts.length || 1;
  return [x / n, y / n, z / n];
};
export const lerp3 = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export class Facets {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];

  get triangles(): number { return this.idx.length / 3; }

  /** Convex polygon, flat shaded, wound so the face looks away from `inside`. */
  poly(pts: ReadonlyArray<P3>, inside: P3): void {
    const n = pts.length;
    if (n < 3) return;
    const c = centroid(pts);
    const away = sub(c, inside);
    for (let i = 1; i < n - 1; i++) {
      let a = pts[0], b = pts[i], d = pts[i + 1];
      let nrm = cross(sub(b, a), sub(d, a));
      const len = Math.hypot(nrm[0], nrm[1], nrm[2]);
      if (len < 1e-9) continue;
      nrm = [nrm[0] / len, nrm[1] / len, nrm[2] / len];
      if (dot(nrm, away) < 0) { const t = b; b = d; d = t; nrm = [-nrm[0], -nrm[1], -nrm[2]]; }
      const base = this.pos.length / 3;
      for (const p of [a, b, d]) {
        this.pos.push(p[0], p[1], p[2]);
        this.nor.push(nrm[0], nrm[1], nrm[2]);
        this.uv.push(p[2] * 0.25, p[0] * 0.25);
      }
      this.idx.push(base, base + 1, base + 2);
    }
  }

  /** Convex solid between two same-length polygons (sides + optional caps). */
  solid(bottom: ReadonlyArray<P3>, top: ReadonlyArray<P3>, capBottom = true, capTop = true): void {
    const inside = centroid([...bottom, ...top]);
    const n = bottom.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.poly([bottom[i], bottom[j], top[j], top[i]], inside);
    }
    if (capBottom) this.poly(bottom, inside);
    if (capTop) this.poly(top, inside);
  }

  geometry(): THREE.BufferGeometry {
    return makeGeometry(this.pos, this.nor, this.uv, this.idx);
  }
}

/** Ray from the origin in direction (c, s) against a convex polygon (in 2-D); returns the hit distance. */
export function rayPoly(poly: ReadonlyArray<readonly [number, number]>, c: number, s: number): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const ex = x2 - x1, ey = y2 - y1;
    const den = c * ey - s * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = (x1 * ey - y1 * ex) / den;
    const u = (x1 * s - y1 * c) / den;
    if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9 && t < best) best = t;
  }
  return best;
}

/** Regular-ish chamfered square (apothem `a`, corner chamfer `ch`) as 2-D points, counter-clockwise from +x. */
export function chamferSquare(a: number, ch: number): [number, number][] {
  const e = a - ch;
  return [[a, -e], [a, e], [e, a], [-e, a], [-a, e], [-a, -e], [-e, -a], [e, -a]];
}

/** Flat-shaded square bar between two points (cage members, faceted rather than tubular). */
export function bar(f: Facets, a: P3, b: P3, w: number, h: number): void {
  const d: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  if (l < 1e-6) return;
  const n: P3 = [d[0] / l, d[1] / l, d[2] / l];
  // side = n x up (falls back to x when the bar is vertical)
  let sx = n[1] * 0 - n[2] * 1, sy = n[2] * 0 - n[0] * 0, sz = n[0] * 1 - n[1] * 0;
  let sl = Math.hypot(sx, sy, sz);
  if (sl < 1e-4) { sx = 1; sy = 0; sz = 0; sl = 1; }
  sx /= sl; sy /= sl; sz /= sl;
  const ux = n[1] * sz - n[2] * sy, uy = n[2] * sx - n[0] * sz, uz = n[0] * sy - n[1] * sx;
  const cap = (p: P3): P3[] => [
    [p[0] - sx * w - ux * h, p[1] - sy * w - uy * h, p[2] - sz * w - uz * h],
    [p[0] + sx * w - ux * h, p[1] + sy * w - uy * h, p[2] + sz * w - uz * h],
    [p[0] + sx * w + ux * h, p[1] + sy * w + uy * h, p[2] + sz * w + uz * h],
    [p[0] - sx * w + ux * h, p[1] - sy * w + uy * h, p[2] - sz * w + uz * h],
  ];
  f.solid(cap(a), cap(b), true, true);
}

