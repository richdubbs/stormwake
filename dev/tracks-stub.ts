/**
 * Debug stand-in for buildTrackRuntime, used ONLY while src/tracks/buildTrackRuntime.ts does not exist yet
 * (or cannot be imported). Draws flat markers for the layout's gameplay objects so camera views, banking and
 * the stand-in water can be checked without the real scenery. Never part of the game.
 */
import * as THREE from 'three/webgpu';
import type { ITrackRuntime, TrackRuntimeOptions } from '../src/core/contracts';

export function buildStubRuntime(opts: TrackRuntimeOptions): ITrackRuntime {
  const { layout, spline, materials } = opts;
  const group = new THREE.Group();
  group.name = 'stub-runtime';
  const v = new THREE.Vector3();
  const owned: { dispose(): void }[] = [];
  const mark = (geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(v);
    group.add(m);
    return m;
  };
  // Tolerant: WIP layouts may reference branches that do not exist yet.
  let skipped = 0;
  const place = (branch: number, s: number, u: number, h: number): boolean => {
    if (!(branch >= 0 && branch < spline.branchCount)) { skipped++; return false; }
    spline.positionAt(branch, s, u, h, v);
    return true;
  };

  const ringGeo = new THREE.TorusGeometry(1, 0.08, 6, 24);
  const colGeo = new THREE.CylinderGeometry(1, 1, 1, 12);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const ballGeo = new THREE.SphereGeometry(0.7, 8, 6);
  owned.push(ringGeo, colGeo, boxGeo, ballGeo);

  for (const r of layout.rings) {
    if (place(r.branch, r.s, r.u, r.h)) mark(ringGeo, materials.emissive('#18e0ff', 2)).scale.setScalar(r.radius);
  }
  for (const o of layout.obstacles) {
    if (place(o.branch, o.s, o.u, o.height / 2)) mark(colGeo, materials.surface('marble')).scale.set(o.radius, o.height, o.radius);
  }
  for (const d of layout.destructibles) {
    if (place(d.branch, d.s, d.u, d.height / 2)) mark(boxGeo, materials.surface('hazard')).scale.set(d.width, d.height, d.depth);
  }
  for (const r of layout.ramps) {
    if (place(r.branch, r.s, r.u, r.height / 2)) mark(boxGeo, materials.surface('timber')).scale.set(r.width, r.height, r.length);
  }
  for (const p of layout.pickups) {
    if (place(p.branch, p.s, p.u, (p.h ?? 0) + 1)) {
      mark(ballGeo, materials.emissive(p.kind === 'gold' ? '#ffcc33' : p.kind === 'crimson' ? '#ff3355' : '#33aaff', 2));
    }
  }
  for (const h of layout.hazards) {
    if (place(h.branch, h.s, h.u, 0.6)) mark(ballGeo, materials.surface('rustSteel'));
  }

  if (skipped > 0) console.warn(`[tracks] stub runtime skipped ${skipped} layout objects on missing branches`);

  return {
    id: layout.id,
    group,
    mistVolumes: [],
    setMode(): void { /* stub */ },
    update(): void { /* stub */ },
    flyover(t: number, outPosition: THREE.Vector3, outTarget: THREE.Vector3): void {
      const L = spline.mainLength;
      const s = (((t * 30) % L) + L) % L;
      spline.positionAt(0, s - 60, 0, 40, outPosition);
      spline.positionAt(0, s + 60, 0, 2, outTarget);
    },
    ambience(): { tunnel: number; waterfall: number } { return { tunnel: 0, waterfall: 0 }; },
    dispose(): void {
      for (const o of owned) o.dispose();
      group.clear();
    },
  };
}
