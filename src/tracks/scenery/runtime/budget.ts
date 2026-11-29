/**
 * Headless budget probe (tests/tracks-budget.test.ts, tools): counts what a renderer WOULD draw for a camera, with the
 * same rules Three's renderer applies: ancestors' `visible`, `frustumCulled` against the world bounding sphere (an
 * InstancedMesh's own `boundingSphere` when it has one), and r187's two passes (back faces, then front faces) for a
 * transparent DoubleSide material that is not `forceSinglePass`. Not used at runtime.
 */
import * as THREE from 'three/webgpu';
import type { TrackSpline } from '../../TrackSpline';

export interface ViewCount {
  draws: number;
  triangles: number;
  /** Draws / triangles of meshes with castShadow in view (each also costs a draw per shadow cascade it touches). */
  casterDraws: number;
  casterTriangles: number;
  /** Visible meshes in the frustum (a double-pass material counts once here, twice in `draws`). */
  meshes: number;
}

const _frustum = new THREE.Frustum();
const _pv = new THREE.Matrix4();
const _sphere = new THREE.Sphere();

export interface ChaseOptions {
  back?: number; up?: number; look?: number; lookUp?: number; fov?: number; aspect?: number; near?: number; far?: number;
}

/** The harness / game chase camera on the main line at distance `mainS` (dev/tracks-views.ts: s:<mainS>&back=12&up=5&look=60). */
export function chaseCamera(spline: TrackSpline, mainS: number, o: ChaseOptions = {}, out?: THREE.PerspectiveCamera): THREE.PerspectiveCamera {
  const cam = out ?? new THREE.PerspectiveCamera(o.fov ?? 62, o.aspect ?? 16 / 9, o.near ?? 0.5, o.far ?? 9000);
  const p = new THREE.Vector3();
  const t = new THREE.Vector3();
  spline.positionAt(0, mainS - (o.back ?? 12), 0, 0, p);
  p.y += o.up ?? 5;
  spline.positionAt(0, mainS + (o.look ?? 60), 0, 0, t);
  t.y += o.lookUp ?? 1.5;
  cam.position.copy(p);
  cam.lookAt(t);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

function triangleCount(g: THREE.BufferGeometry): number {
  const idx = g.getIndex();
  return (idx ? idx.count : g.getAttribute('position')?.count ?? 0) / 3;
}

function passes(mat: THREE.Material | THREE.Material[]): number {
  const list = Array.isArray(mat) ? mat : [mat];
  let n = 0;
  for (const m of list) n += m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass ? 2 : 1;
  return n;
}

/** Count draws and triangles of everything under `root` visible from `camera` (the camera's world matrices must be current). */
export function countView(root: THREE.Object3D, camera: THREE.Camera, filter?: (o: THREE.Object3D) => boolean): ViewCount {
  _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_pv);
  const out: ViewCount = { draws: 0, triangles: 0, casterDraws: 0, casterTriangles: 0, meshes: 0 };
  const visit = (o: THREE.Object3D): void => {
    if (!o.visible) return;
    const m = o as THREE.Mesh;
    if (m.isMesh && o.layers.test(camera.layers) && (!filter || filter(o))) {
      let inside = true;
      if (m.frustumCulled) {
        const im = m as THREE.InstancedMesh;
        if (im.isInstancedMesh && im.boundingSphere) _sphere.copy(im.boundingSphere).applyMatrix4(m.matrixWorld);
        else {
          if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
          _sphere.copy(m.geometry.boundingSphere!).applyMatrix4(m.matrixWorld);
        }
        inside = _frustum.intersectsSphere(_sphere);
      }
      if (inside) {
        const p = passes(m.material);
        const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
        const tris = triangleCount(m.geometry) * inst * p;
        out.draws += p;
        out.triangles += tris;
        out.meshes++;
        if (m.castShadow) { out.casterDraws += p; out.casterTriangles += tris; }
      }
    }
    for (let i = 0; i < o.children.length; i++) visit(o.children[i]!);
  };
  visit(root);
  return out;
}

/** Plain-number summary of a list: median, 95th percentile, max, mean. */
export function summarize(values: readonly number[]): { median: number; p95: number; max: number; mean: number } {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return { median: 0, p95: 0, max: 0, mean: 0 };
  const at = (p: number): number => s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]!;
  return { median: at(0.5), p95: at(0.95), max: s[s.length - 1]!, mean: s.reduce((a, b) => a + b, 0) / s.length };
}

export interface MergeCandidate {
  /** Shared material (identity), geometry attribute layout and whether the transforms are static. */
  material: string;
  layout: string;
  count: number;
  triangles: number;
  names: string[];
}

/**
 * Meshes of the runtime that could be merged into one draw: same material INSTANCE, same geometry attribute layout and
 * index type, not instanced, `matrixAutoUpdate` false or never moved (identity-parented), same shadow flags. Reports groups
 * of two or more, largest first. Diagnostic: merging is only safe when the shader does not depend on object space.
 */
export function findMergeCandidates(root: THREE.Object3D, skip?: (o: THREE.Object3D) => boolean): MergeCandidate[] {
  const groups = new Map<string, MergeCandidate>();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material) || (skip && skip(o))) return;
    const g = m.geometry;
    const layout = Object.keys(g.attributes).sort().map((k) => `${k}:${g.attributes[k]!.itemSize}`).join(',') + `|${g.index ? g.index.array.constructor.name : 'none'}`;
    const key = `${m.material.uuid}|${layout}|${m.castShadow ? 1 : 0}${m.receiveShadow ? 1 : 0}`;
    let c = groups.get(key);
    if (!c) {
      c = { material: m.material.name || m.material.type, layout, count: 0, triangles: 0, names: [] };
      groups.set(key, c);
    }
    c.count++;
    c.triangles += triangleCount(g);
    if (c.names.length < 6) c.names.push(o.name || '(unnamed)');
  });
  return [...groups.values()].filter((c) => c.count > 1).sort((a, b) => b.count - a.count);
}
