/**
 * Valkyrie GT helper shapes (build-time only): a capped airfoil blade (the kit wing() has an open root, which
 * would show as a hole when the spoiler halves part) and surface patches that conform to an analytic surface
 * (vent recesses, panel inlays) so they hug the cowling / deck without gaps.
 */
import type * as THREE from 'three/webgpu';
import { gridToGeometry } from '../kit/grid';
import { fnOf, type V3 } from '../kit/spline';

export interface BladeOpts {
  /** Root-to-tip length along +X. */
  span: number;
  rootChord: number;
  tipChord: number;
  /** Tip leading edge shifted aft (+Z) by this much. */
  sweep: number;
  /** Tip raised by this much. */
  dihedral?: number;
  /** thickness / chord at the root and tip. */
  thickness: number;
  tipThickness?: number;
  camber?: number;
  /** Tip twist about the leading edge (rad). */
  twist?: number;
  stations: number;
  half: number;
  /** Close the root (and, when roundTip is false, the tip) with flat caps. */
  capRoot?: boolean;
  /** Thickness falls to zero at the tip (blade edge). Default true. */
  roundTip?: boolean;
  /** Leading-edge z of the root. */
  z0?: number;
  /** Planform: chord multiplier along the span (default linear taper). */
  chordShape?: (s: number) => number;
  /** Extra leading-edge z offset along the span (a swept / curved planform). */
  leShape?: (s: number) => number;
}

/** Swept, tapered NACA-style blade with a sharp trailing edge and a capped root. */
export function blade(o: BladeOpts): THREE.BufferGeometry {
  const M = o.stations;
  const half = o.half;
  const N = half * 2;
  const th0 = o.thickness;
  const th1 = o.tipThickness ?? th0 * 0.7;
  const camber = o.camber ?? 0;
  const twist = o.twist ?? 0;
  const dih = o.dihedral ?? 0;
  const z0 = o.z0 ?? 0;
  const roundTip = o.roundTip ?? true;
  const P = new Float32Array(M * N * 3);
  const breakCol: boolean[] = new Array<boolean>(N).fill(false);
  breakCol[0] = true;
  for (let i = 0; i < M; i++) {
    const s = i / (M - 1);
    const lin = o.rootChord + (o.tipChord - o.rootChord) * s;
    const chord = o.chordShape ? lin * o.chordShape(s) : lin;
    const le = z0 + o.sweep * s + (o.leShape ? o.leShape(s) : 0);
    let thick = (th0 + (th1 - th0) * s) * chord;
    if (roundTip) thick *= Math.sqrt(Math.max(0, 1 - Math.pow(s, 10)));
    const tw = twist * s;
    const ct = Math.cos(tw);
    const st = Math.sin(tw);
    for (let j = 0; j < N; j++) {
      const phi = (Math.PI * j) / half;
      const cc = (1 + Math.cos(phi)) / 2;
      const top = phi <= Math.PI;
      const yt = 5 * thick * (0.2969 * Math.sqrt(cc) - 0.126 * cc - 0.3516 * cc * cc + 0.2843 * cc * cc * cc - 0.1036 * cc * cc * cc * cc);
      const yc = camber * chord * 4 * cc * (1 - cc);
      const yy = yc + (top ? yt : -yt);
      const zz = cc * chord;
      const lz = zz * ct - yy * st;
      const ly = zz * st + yy * ct;
      const o3 = (i * N + j) * 3;
      P[o3] = o.span * s;
      P[o3 + 1] = dih * s + ly;
      P[o3 + 2] = le + lz;
    }
  }
  return gridToGeometry(P, M, N, { closedCols: true, breakCol, capStart: o.capRoot ?? true, capEnd: !roundTip });
}

/**
 * A grid patch that follows y = surf(x, z) + offset over x in [x0, x1], z in [z0, z1]. Normals come from the grid,
 * so it shades like the surface it sits on. Rows run along z (aft), columns along x (starboard): faces +Y.
 */
export function surfacePatch(
  x0: number, x1: number, z0: number, z1: number, nx: number, nz: number,
  surf: (x: number, z: number) => number, offset: number,
  xEdge?: (z: number) => [number, number],
): THREE.BufferGeometry {
  const P = new Float32Array(nz * nx * 3);
  for (let i = 0; i < nz; i++) {
    const z = z0 + ((z1 - z0) * i) / (nz - 1);
    const [a, b] = xEdge ? xEdge(z) : [x0, x1];
    for (let j = 0; j < nx; j++) {
      const x = a + ((b - a) * j) / (nx - 1);
      const o3 = (i * nx + j) * 3;
      P[o3] = x;
      P[o3 + 1] = surf(x, z) + offset;
      P[o3 + 2] = z;
    }
  }
  return gridToGeometry(P, nz, nx, {});
}

/** Rounded-rectangle (superellipse) loop in the local XY plane at z = 0 for lips / bezels. */
export function loopPath(rx: number, ry: number, n: number, segs: number): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const e = 2 / n;
    pts.push([rx * Math.sign(c) * Math.pow(Math.abs(c), e), ry * Math.sign(s) * Math.pow(Math.abs(s), e), 0]);
  }
  return pts;
}

export interface ShellStation {
  z: number;
  /** Outward half-thickness (local +x). */
  rx: number;
  /** Half-height above / below the centre. */
  rt: number;
  rb?: number;
}

/**
 * A half-body: the outer (x >= 0) half of a superelliptic loft closed by a flat back face at x = 0, with hard creases
 * between the skin and the back. Used for flank panels that sit on the hull with their flat side toward it, so the
 * back face stays presentable when the part slides away.
 */
export function halfShell(
  stations: ReadonlyArray<ShellStation>, n: number, dome: number, subdivide: number, capStart: boolean, capEnd: boolean,
): THREE.BufferGeometry {
  const idx = stations.map((_, i) => i);
  const fz = fnOf(stations.map((s, i) => [i, s.z] as const));
  const frx = fnOf(stations.map((s, i) => [i, s.rx] as const));
  const frt = fnOf(stations.map((s, i) => [i, s.rt] as const));
  const frb = fnOf(stations.map((s, i) => [i, s.rb ?? s.rt] as const));
  const rows: number[] = [];
  for (let i = 0; i < idx.length - 1; i++) for (let s = 0; s < 1 + subdivide; s++) rows.push(i + s / (1 + subdivide));
  rows.push(idx.length - 1);
  const M = rows.length;
  const N = dome + 1 + 3; // dome points + three back points (corner, mid, corner)
  const e = 2 / n;
  const P = new Float32Array(M * N * 3);
  for (let i = 0; i < M; i++) {
    const t = rows[i];
    const z = fz(t);
    const rx = frx(t);
    const rt = frt(t);
    const rb = frb(t);
    for (let j = 0; j <= dome; j++) {
      const th = Math.PI / 2 - (Math.PI * j) / dome;
      const c = Math.cos(th);
      const s = Math.sin(th);
      const o3 = (i * N + j) * 3;
      P[o3] = rx * Math.pow(Math.abs(c), e);
      P[o3 + 1] = (s >= 0 ? rt : rb) * Math.sign(s) * Math.pow(Math.abs(s), e);
      P[o3 + 2] = z;
    }
    const back: [number, number][] = [[0, -rb], [0, (rt - rb) / 2], [0, rt]];
    for (let k = 0; k < 3; k++) {
      const o3 = (i * N + dome + 1 + k) * 3;
      P[o3] = back[k][0];
      P[o3 + 1] = back[k][1];
      P[o3 + 2] = z;
    }
  }
  const breakCol: boolean[] = new Array<boolean>(N).fill(false);
  breakCol[0] = true;
  breakCol[dome + 1] = true;
  return gridToGeometry(P, M, N, { closedCols: true, breakCol, capStart, capEnd });
}

// ───────────────────────────── creased hull loft ─────────────────────────────
// Local copy of kit/hull.ts hullLoft with one fix: the kit samples every run (the stretch between two sharp points)
// at frac = s / segs for s < segs, so the END point of each run is never emitted as a column of that run and the
// quad between the last sample and the crease is skipped (single-span runs vanish completely, longer runs lose their
// last 1 / spans). Here each run also emits its end point as a final column, so creases close up.

import type { HullLoftOpts } from '../kit/hull';

export function creasedHull(o: HullLoftOpts): THREE.BufferGeometry {
  const K = o.points.length;
  const fx = o.points.map((p) => fnOf(p.x));
  const fy = o.points.map((p) => fnOf(p.y));
  const sharpS = o.points.map((p) => !!p.sharp);
  const [t0, t1] = o.tRange ?? [0, 1];
  const nSt = o.stations ?? 24;
  const ts: number[] = o.stationsT ? [...o.stationsT] : Array.from({ length: nSt }, (_, i) => t0 + ((t1 - t0) * i) / (nSt - 1));
  const M = ts.length;
  const z0 = o.z0 ?? -o.length / 2;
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
  const start = sharpAt.length ? sharpAt[0] : 0;
  const order = Array.from({ length: R }, (_, i) => (start + i) % R);
  const runStarts: number[] = [];
  if (sharpAt.length === 0) runStarts.push(0);
  else for (let i = 0; i < R; i++) if (sharp[order[i]]) runStarts.push(i);
  const spanOf = (rotI: number): number => {
    const ka = ringIdx[order[rotI]];
    const kb = ringIdx[order[(rotI + 1) % R]];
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
    if (!periodic && r < runStarts.length - 1) {
      // the run's end point (the next crease) as its own column
      colSpec.push({ rot: b - 1, frac: 1 });
      colRunStart.push(false);
    }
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
      px[r] = fx[k](t) * ringSide[r];
      py[r] = fy[k](t);
    }
    for (let c = 0; c < N; c++) {
      const { rot, frac } = colSpec[c];
      sampleSpanLocal(order, rot, frac, px, py, sharp, R, periodic, tmp);
      const o3 = (i * N + c) * 3;
      P[o3] = tmp[0];
      P[o3 + 1] = tmp[1];
      P[o3 + 2] = z0 + t * o.length;
    }
  }
  return gridToGeometry(P, M, N, { breakCol: colRunStart, closedCols: true, capStart: o.capBow, capEnd: o.capStern });
}

function sampleSpanLocal(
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
    return l < 1e-9 ? [ux1 / l1, uy1 / l1] : [tx / l, ty / l];
  };
  const startIsCrease = !periodic && sharp[i1];
  const endIsCrease = !periodic && sharp[i2];
  const t1 = startIsCrease ? ([dx / d, dy / d] as [number, number]) : tan(rot, rot + 1);
  const t2 = endIsCrease ? ([dx / d, dy / d] as [number, number]) : tan(rot + 1, rot);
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
