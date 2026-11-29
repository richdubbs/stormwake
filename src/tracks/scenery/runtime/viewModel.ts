/**
 * Build-time model of what the chase camera draws: sample views along the main line (the budget measurement's own: 12 m
 * behind, 5 m above, 60 m ahead) and a distance + frustum test per item. Used to CHOOSE chunkings (StaticMerge, ChunkPlanner)
 * that draw least instead of guessing. Allocates; build-time only.
 */
import * as THREE from 'three/webgpu';
import type { TrackSpline } from '../../TrackSpline';
import { chaseCamera } from './budget';

export interface ViewSample { x: number; y: number; z: number; planes: Float64Array }

/** Chase cameras every `step` metres of the main line, as position + six frustum planes. */
export function viewSamples(spline: TrackSpline, step: number): ViewSample[] {
  const out: ViewSample[] = [];
  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  for (let s = 50; s < spline.mainLength - 20; s += step) {
    const cam = chaseCamera(spline, s);
    pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    const planes = new Float64Array(24);
    frustum.planes.forEach((pl, i) => { planes[i * 4] = pl.normal.x; planes[i * 4 + 1] = pl.normal.y; planes[i * 4 + 2] = pl.normal.z; planes[i * 4 + 3] = pl.constant; });
    out.push({ x: cam.position.x, y: cam.position.y, z: cam.position.z, planes });
  }
  return out;
}

/** A drawable: sphere (x, y, z, r), optional tight box (min xyz, max xyz) for the distance test, cull distance, triangles. */
export interface Item { x: number; y: number; z: number; r: number; cull: number; tris?: number; box?: readonly number[] | Float64Array }

/** Mean draws and triangles per sample view (distance to the box / sphere surface within `cull`, sphere inside the frustum). */
export function meanView(items: readonly Item[], views: readonly ViewSample[]): { draws: number; tris: number } {
  let n = 0;
  let tris = 0;
  for (const v of views) {
    for (const it of items) {
      let d: number;
      const b = it.box;
      if (b) {
        const dx = Math.max(b[0]! - v.x, 0, v.x - b[3]!), dy = Math.max(b[1]! - v.y, 0, v.y - b[4]!), dz = Math.max(b[2]! - v.z, 0, v.z - b[5]!);
        d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      } else {
        const dx = it.x - v.x, dy = it.y - v.y, dz = it.z - v.z;
        d = Math.sqrt(dx * dx + dy * dy + dz * dz) - it.r;
      }
      if (d > it.cull) continue;
      let inside = true;
      for (let k = 0; k < 24; k += 4) {
        if (v.planes[k]! * it.x + v.planes[k + 1]! * it.y + v.planes[k + 2]! * it.z + v.planes[k + 3]! < -it.r) { inside = false; break; }
      }
      if (inside) { n++; tris += it.tris ?? 0; }
    }
  }
  const m = Math.max(1, views.length);
  return { draws: n / m, tris: tris / m };
}
