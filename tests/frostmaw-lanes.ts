/**
 * Lane clearance probe shared by the Frostmaw scenery tests: does any solid triangle of the given meshes stand in the water lane
 * of ANY branch? Segments run along and across every channel at boat heights over the local water and are tested against the
 * triangles near them (a small 2D grid keeps it fast), so a wall, prism or massif of one channel crossing another is found.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../src/core/types';
import type { TrackSpline } from '../src/tracks/TrackSpline';

export interface LaneHit { branch: number; s: number; u: number; h: number; mesh: string; x: number; y: number; z: number }

export interface LaneOptions {
  /** Share of the half width that counts as the lane (default 0.82: the lit edge markers stand outside it). */
  lane?: number;
  /** Heights over the local water that are probed, m. */
  heights?: readonly number[];
  /** Distance between probe stations, m. */
  step?: number;
  /** Probe only these branches (default all). */
  branches?: readonly number[];
}

const CELL = 8;

interface Tri { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; mesh: string }

const key = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

export function scanLanes(spline: TrackSpline, meshes: readonly THREE.Mesh[], opt: LaneOptions = {}): LaneHit[] {
  const lane = opt.lane ?? 0.82;
  const heights = opt.heights ?? [0.7, 1.8, 3.2];
  const step = opt.step ?? 2.5;
  const q = createTrackSample();
  const branches = opt.branches ?? Array.from({ length: spline.branchCount }, (_, i) => i);
  // the cells a probe can visit
  const wanted = new Set<number>();
  for (const b of branches) {
    const L = spline.length(b);
    for (let s = 0; s <= L; s += step) {
      spline.sampleAt(b, s, 0, q);
      const r = q.halfWidth + step + 1;
      for (let ix = Math.floor((q.cx - r) / CELL); ix <= Math.floor((q.cx + r) / CELL); ix++) {
        for (let iz = Math.floor((q.cz - r) / CELL); iz <= Math.floor((q.cz + r) / CELL); iz++) wanted.add(key(ix, iz));
      }
    }
  }
  const grid = new Map<number, Tri[]>();
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const pos = g.getAttribute('position');
    if (!pos) continue;
    const idx = g.getIndex();
    const n = idx ? idx.count : pos.count;
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i + 2 < n; i += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      const b = new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(mesh.matrixWorld);
      const c = new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(mesh.matrixWorld);
      const x0 = Math.floor(Math.min(a.x, b.x, c.x) / CELL); const x1 = Math.floor(Math.max(a.x, b.x, c.x) / CELL);
      const z0 = Math.floor(Math.min(a.z, b.z, c.z) / CELL); const z1 = Math.floor(Math.max(a.z, b.z, c.z) / CELL);
      let t: Tri | null = null;
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const k = key(ix, iz);
          if (!wanted.has(k)) continue;
          t ??= { a, b, c, mesh: mesh.name };
          const list = grid.get(k);
          if (list) list.push(t); else grid.set(k, [t]);
        }
      }
    }
  }
  const ray = new THREE.Ray();
  const hit = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const crosses = (p: THREE.Vector3, r: THREE.Vector3): Tri | null => {
    dir.subVectors(r, p);
    const len = dir.length();
    if (len < 1e-4) return null;
    ray.origin.copy(p);
    ray.direction.copy(dir.multiplyScalar(1 / len));
    const x0 = Math.floor(Math.min(p.x, r.x) / CELL); const x1 = Math.floor(Math.max(p.x, r.x) / CELL);
    const z0 = Math.floor(Math.min(p.z, r.z) / CELL); const z1 = Math.floor(Math.max(p.z, r.z) / CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        for (const t of grid.get(key(ix, iz)) ?? []) {
          if (ray.intersectTriangle(t.a, t.b, t.c, false, hit) && hit.distanceTo(p) <= len) return t;
        }
      }
    }
    return null;
  };
  const at = (b: number, s: number, f: number, h: number): THREE.Vector3 => {
    spline.sampleAt(b, s, 0, q);
    const u = f * q.halfWidth;
    spline.sampleAt(b, s, u, q);
    return new THREE.Vector3(q.cx + q.rx * u, q.y + h, q.cz + q.rz * u);
  };
  const shares = [-lane, -lane / 2, 0, lane / 2, lane];
  const out: LaneHit[] = [];
  for (const b of branches) {
    const L = spline.length(b);
    for (let s = 0; s <= L - 0.01; s += step) {
      const next = Math.min(L, s + step);
      const seen = new Set<string>();
      const probe = (p: THREE.Vector3, r: THREE.Vector3, f: number, h: number): void => {
        const t = crosses(p, r);
        if (t && !seen.has(t.mesh)) {
          seen.add(t.mesh);
          spline.sampleAt(b, s, 0, q);
          out.push({ branch: b, s, u: f * q.halfWidth, h, mesh: t.mesh, x: hit.x, y: hit.y, z: hit.z });
        }
      };
      for (const h of heights) {
        for (const f of shares) probe(at(b, s, f, h), at(b, next, f, h), f, h);
        probe(at(b, s, -lane, h), at(b, s, 0, h), -lane / 2, h);
        probe(at(b, s, 0, h), at(b, s, lane, h), lane / 2, h);
      }
    }
  }
  return out;
}

export interface SightHit { mesh: string; distance: number; x: number; y: number; z: number }

/**
 * A ray probe over `meshes` for sight lines: the first solid triangle along `dir` (unit) within `far` metres of `from`. The same
 * 2D grid as the lane probe, filled over every triangle; a ray visits the cells under it, near ones first.
 */
export function sightProbe(meshes: readonly THREE.Mesh[]): (from: THREE.Vector3, dir: THREE.Vector3, far: number) => SightHit | null {
  const grid = new Map<number, Tri[]>();
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const pos = g.getAttribute('position');
    if (!pos) continue;
    const idx = g.getIndex();
    const n = idx ? idx.count : pos.count;
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i + 2 < n; i += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      const b = new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(mesh.matrixWorld);
      const c = new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(mesh.matrixWorld);
      const x0 = Math.floor(Math.min(a.x, b.x, c.x) / CELL); const x1 = Math.floor(Math.max(a.x, b.x, c.x) / CELL);
      const z0 = Math.floor(Math.min(a.z, b.z, c.z) / CELL); const z1 = Math.floor(Math.max(a.z, b.z, c.z) / CELL);
      // the far field's triangles are wider than any sight line here is long
      if ((x1 - x0) * (z1 - z0) > 400) continue;
      const t: Tri = { a, b, c, mesh: mesh.name };
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const k = key(ix, iz);
          const list = grid.get(k);
          if (list) list.push(t); else grid.set(k, [t]);
        }
      }
    }
  }
  const ray = new THREE.Ray();
  const hit = new THREE.Vector3();
  return (from, dir, far) => {
    ray.origin.copy(from);
    ray.direction.copy(dir);
    const seen = new Set<Tri>();
    const cells = new Set<number>();
    let best: SightHit | null = null;
    for (let d = 0; d <= far + CELL / 4; d += CELL / 4) {
      // nothing in a farther cell can beat a hit already behind this station
      if (best && best.distance < d - CELL * 1.5) break;
      const ix = Math.floor((from.x + dir.x * d) / CELL); const iz = Math.floor((from.z + dir.z * d) / CELL);
      for (let ax = ix - 1; ax <= ix + 1; ax++) {
        for (let az = iz - 1; az <= iz + 1; az++) {
          const k = key(ax, az);
          if (cells.has(k)) continue;
          cells.add(k);
          for (const t of grid.get(k) ?? []) {
            if (seen.has(t)) continue;
            seen.add(t);
            if (!ray.intersectTriangle(t.a, t.b, t.c, false, hit)) continue;
            const distance = hit.distanceTo(from);
            if (distance <= far && (!best || distance < best.distance)) best = { mesh: t.mesh, distance, x: hit.x, y: hit.y, z: hit.z };
          }
        }
      }
    }
    return best;
  };
}
