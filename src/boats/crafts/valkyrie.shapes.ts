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
