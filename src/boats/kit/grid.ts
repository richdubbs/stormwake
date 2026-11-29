/**
 * Grid-loft mesher: turns an M x N lattice of 3-D points (M rings along the loft, N points around/across)
 * into an indexed BufferGeometry with analytic-quality smooth normals, optional crease breaks (hard
 * edges: chines, nozzle lips) and optional flat end caps. All kit shapes are built on this.
 *
 * Orientation rule (so every shape is outward-facing without trial and error):
 *   normal = dI x dJ  where dI = d(point)/d(ring index) and dJ = d(point)/d(column index).
 * `flip: true` inverts normals AND triangle winding.
 */
import * as THREE from 'three/webgpu';
import type { V3 } from './spline';

export interface GridOpts {
  /** breakCol[j] = true: columns j-1 and j are NOT joined (hard crease / run start). Length N. */
  breakCol?: ReadonlyArray<boolean>;
  /** breakRow[i] = true: rows i-1 and i are NOT joined. Length M. */
  breakRow?: ReadonlyArray<boolean>;
  /** The last column wraps to the first (a closed ring). A duplicate seam column is emitted for UVs. */
  closedCols?: boolean;
  flip?: boolean;
  /** Flat fan caps on the first / last ring (only meaningful for closed rings). */
  capStart?: boolean;
  capEnd?: boolean;
  /** UV rescale (defaults 1,1). */
  uvScale?: readonly [number, number];
}

export function makeGeometry(pos: number[], nor: number[], uv: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** P is a flat array [(i*N + j)*3 + k]. */
export function gridToGeometry(P: ArrayLike<number>, M: number, N: number, opts: GridOpts = {}): THREE.BufferGeometry {
  const { breakCol, breakRow, closedCols = false, flip = false, capStart = false, capEnd = false } = opts;
  const [us, vs] = opts.uvScale ?? [1, 1];
  const Nout = closedCols ? N + 1 : N;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const at = (i: number, j: number, k: number): number => P[(i * N + j) * 3 + k];
  const sgn = flip ? -1 : 1;

  // ---- normals on the unique lattice
  const normals = new Float32Array(M * N * 3);
  for (let i = 0; i < M; i++) {
    let i0 = i - 1;
    let i1 = i + 1;
    if (i0 < 0 || (breakRow && breakRow[i])) i0 = i;
    if (i1 >= M || (breakRow && breakRow[i1])) i1 = i;
    for (let j = 0; j < N; j++) {
      let j0 = j - 1;
      let j1 = j + 1;
      if (closedCols) {
        j0 = (j - 1 + N) % N;
        j1 = (j + 1) % N;
        if (breakCol && breakCol[j]) j0 = j;
        if (breakCol && breakCol[j1]) j1 = j;
      } else {
        if (j0 < 0 || (breakCol && breakCol[j])) j0 = j;
        if (j1 >= N || (breakCol && breakCol[j1])) j1 = j;
      }
      const ix = at(i1, j, 0) - at(i0, j, 0);
      const iy = at(i1, j, 1) - at(i0, j, 1);
      const iz = at(i1, j, 2) - at(i0, j, 2);
      const jx = at(i, j1, 0) - at(i, j0, 0);
      const jy = at(i, j1, 1) - at(i, j0, 1);
      const jz = at(i, j1, 2) - at(i, j0, 2);
      let nx = iy * jz - iz * jy;
      let ny = iz * jx - ix * jz;
      let nz = ix * jy - iy * jx;
      let len = Math.hypot(nx, ny, nz);
      const o = (i * N + j) * 3;
      if (len < 1e-14) {
        // Degenerate (a tip, or a collapsed ring). Point along the loft direction away from the body.
        const l2 = Math.hypot(ix, iy, iz);
        if (l2 > 1e-14) {
          const dirSign = i === 0 ? -1 : 1;
          nx = (ix / l2) * dirSign * sgn; ny = (iy / l2) * dirSign * sgn; nz = (iz / l2) * dirSign * sgn;
        } else { nx = 0; ny = 1; nz = 0; }
        len = 1;
        normals[o] = nx; normals[o + 1] = ny; normals[o + 2] = nz;
      } else {
        normals[o] = (nx / len) * sgn; normals[o + 1] = (ny / len) * sgn; normals[o + 2] = (nz / len) * sgn;
      }
    }
  }

  // Seam column with a crease: the duplicate vertex needs the one-sided normal from the far side.
  const seamNormals: Float32Array | null = closedCols && breakCol && breakCol[0] ? new Float32Array(M * 3) : null;
  if (seamNormals) {
    for (let i = 0; i < M; i++) {
      let i0 = i - 1;
      let i1 = i + 1;
      if (i0 < 0 || (breakRow && breakRow[i])) i0 = i;
      if (i1 >= M || (breakRow && breakRow[i1])) i1 = i;
      const ix = at(i1, 0, 0) - at(i0, 0, 0), iy = at(i1, 0, 1) - at(i0, 0, 1), iz = at(i1, 0, 2) - at(i0, 0, 2);
      const jx = at(i, 0, 0) - at(i, N - 1, 0), jy = at(i, 0, 1) - at(i, N - 1, 1), jz = at(i, 0, 2) - at(i, N - 1, 2);
      const nx = iy * jz - iz * jy, ny = iz * jx - ix * jz, nz = ix * jy - iy * jx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-14) { seamNormals[i * 3] = normals[i * N * 3]; seamNormals[i * 3 + 1] = normals[i * N * 3 + 1]; seamNormals[i * 3 + 2] = normals[i * N * 3 + 2]; }
      else { seamNormals[i * 3] = (nx / len) * sgn; seamNormals[i * 3 + 1] = (ny / len) * sgn; seamNormals[i * 3 + 2] = (nz / len) * sgn; }
    }
  }

  // ---- vertices
  for (let i = 0; i < M; i++) {
    for (let jj = 0; jj < Nout; jj++) {
      const j = jj === N ? 0 : jj;
      const o = (i * N + j) * 3;
      pos.push(P[o], P[o + 1], P[o + 2]);
      if (jj === N && seamNormals) nor.push(seamNormals[i * 3], seamNormals[i * 3 + 1], seamNormals[i * 3 + 2]);
      else nor.push(normals[o], normals[o + 1], normals[o + 2]);
      uv.push((M > 1 ? i / (M - 1) : 0) * us, (Nout > 1 ? jj / (Nout - 1) : 0) * vs);
    }
  }

  // ---- quads
  for (let i = 0; i < M - 1; i++) {
    if (breakRow && breakRow[i + 1]) continue;
    for (let j = 0; j < Nout - 1; j++) {
      if (breakCol && j + 1 < N && breakCol[j + 1]) continue;
      const a = i * Nout + j;
      const b = (i + 1) * Nout + j;
      const c = i * Nout + j + 1;
      const d = (i + 1) * Nout + j + 1;
      pushTri(pos, idx, a, b, c, flip);
      pushTri(pos, idx, c, b, d, flip);
    }
  }

  // ---- caps
  const addCap = (row: number, neighbour: number): void => {
    const centroid = (r: number, out: number[]): void => {
      let x = 0, y = 0, z = 0;
      for (let j = 0; j < N; j++) { x += at(r, j, 0); y += at(r, j, 1); z += at(r, j, 2); }
      out[0] = x / N; out[1] = y / N; out[2] = z / N;
    };
    const c = [0, 0, 0];
    const cn = [0, 0, 0];
    centroid(row, c);
    centroid(neighbour, cn);
    // flat normal from Newell's method, oriented away from the neighbouring ring (outward from the body)
    let nx = 0, ny = 0, nz = 0;
    for (let j = 0; j < N; j++) {
      const j2 = (j + 1) % N;
      const ax = at(row, j, 0) - c[0], ay = at(row, j, 1) - c[1], az = at(row, j, 2) - c[2];
      const bx = at(row, j2, 0) - c[0], by = at(row, j2, 1) - c[1], bz = at(row, j2, 2) - c[2];
      nx += ay * bz - az * by; ny += az * bx - ax * bz; nz += ax * by - ay * bx;
    }
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-14) return;
    nx /= l; ny /= l; nz /= l;
    const away = nx * (c[0] - cn[0]) + ny * (c[1] - cn[1]) + nz * (c[2] - cn[2]);
    const w = away >= 0 ? 1 : -1;
    const fn: [number, number, number] = [nx * w, ny * w, nz * w];
    const base = pos.length / 3;
    pos.push(c[0], c[1], c[2]); nor.push(fn[0], fn[1], fn[2]); uv.push(0.5, 0.5);
    for (let j = 0; j < N; j++) {
      pos.push(at(row, j, 0), at(row, j, 1), at(row, j, 2)); nor.push(fn[0], fn[1], fn[2]); uv.push(0.5, 0.5);
    }
    for (let j = 0; j < N; j++) {
      const j2 = (j + 1) % N;
      const pa = base, pb = base + 1 + j, pc = base + 1 + j2;
      const ax = pos[pb * 3] - pos[pa * 3], ay = pos[pb * 3 + 1] - pos[pa * 3 + 1], az = pos[pb * 3 + 2] - pos[pa * 3 + 2];
      const bx = pos[pc * 3] - pos[pa * 3], by = pos[pc * 3 + 1] - pos[pa * 3 + 1], bz = pos[pc * 3 + 2] - pos[pa * 3 + 2];
      const gx = ay * bz - az * by, gy = az * bx - ax * bz, gz = ax * by - ay * bx;
      if (Math.hypot(gx, gy, gz) < 1e-14) continue;
      if (gx * fn[0] + gy * fn[1] + gz * fn[2] >= 0) idx.push(pa, pb, pc); else idx.push(pa, pc, pb);
    }
  };
  if (capStart && M > 1) addCap(0, 1);
  if (capEnd && M > 1) addCap(M - 1, M - 2);

  return makeGeometry(pos, nor, uv, idx);
}

function pushTri(pos: number[], idx: number[], a: number, b: number, c: number, flip: boolean): void {
  const ax = pos[b * 3] - pos[a * 3], ay = pos[b * 3 + 1] - pos[a * 3 + 1], az = pos[b * 3 + 2] - pos[a * 3 + 2];
  const bx = pos[c * 3] - pos[a * 3], by = pos[c * 3 + 1] - pos[a * 3 + 1], bz = pos[c * 3 + 2] - pos[a * 3 + 2];
  const gx = ay * bz - az * by, gy = az * bx - ax * bz, gz = ax * by - ay * bx;
  if (gx * gx + gy * gy + gz * gz < 1e-18) return; // zero-area sliver at a collapsed ring
  if (flip) idx.push(a, c, b); else idx.push(a, b, c);
}

// ───────────────────────────── transforms ─────────────────────────────

export interface Xf {
  pos?: V3;
  /** Euler XYZ radians. */
  rot?: V3;
  /** Axis-angle (applied after rot). */
  axisAngle?: readonly [V3, number];
  scale?: V3 | number;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _ax = new THREE.Vector3();

export function xfMatrix(t: Xf, out: THREE.Matrix4 = _m): THREE.Matrix4 {
  if (t.rot) _e.set(t.rot[0], t.rot[1], t.rot[2], 'XYZ'); else _e.set(0, 0, 0);
  _q.setFromEuler(_e);
  if (t.axisAngle) {
    _ax.set(t.axisAngle[0][0], t.axisAngle[0][1], t.axisAngle[0][2]).normalize();
    _qa.setFromAxisAngle(_ax, t.axisAngle[1]);
    _q.premultiply(_qa);
  }
  const sc = t.scale ?? 1;
  if (typeof sc === 'number') _s.set(sc, sc, sc); else _s.set(sc[0], sc[1], sc[2]);
  _p.set(t.pos?.[0] ?? 0, t.pos?.[1] ?? 0, t.pos?.[2] ?? 0);
  return out.compose(_p, _q, _s);
}

/** Transform a geometry IN PLACE (positions and normals) and return it. */
export function xf(g: THREE.BufferGeometry, t: Xf): THREE.BufferGeometry {
  g.applyMatrix4(xfMatrix(t, new THREE.Matrix4()));
  return g;
}

/** Mirror across the YZ plane (x -> -x) into a NEW geometry, with correct normals and winding. */
export function mirrorX(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.clone();
  const p = out.getAttribute('position') as THREE.BufferAttribute;
  const n = out.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    p.setX(i, -p.getX(i));
    n.setX(i, -n.getX(i));
  }
  const ix = out.getIndex();
  if (ix) {
    for (let i = 0; i < ix.count; i += 3) {
      const b = ix.getX(i + 1);
      ix.setX(i + 1, ix.getX(i + 2));
      ix.setX(i + 2, b);
    }
    ix.needsUpdate = true;
  }
  p.needsUpdate = true;
  n.needsUpdate = true;
  return out;
}

/** Merge indexed geometries that carry position / normal / uv into one (inputs are NOT disposed). */
export function mergeSimple(geos: ReadonlyArray<THREE.BufferGeometry>): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const g of geos) {
    const base = pos.length / 3;
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    const t = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
    }
    const ix = g.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i));
    else for (let i = 0; i < p.count; i++) idx.push(base + i);
  }
  return makeGeometry(pos, nor, uv, idx);
}

export function triCount(g: THREE.BufferGeometry): number {
  const ix = g.getIndex();
  return ix ? ix.count / 3 : (g.getAttribute('position') as THREE.BufferAttribute).count / 3;
}
