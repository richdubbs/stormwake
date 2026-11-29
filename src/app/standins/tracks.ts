/** TEMPORARY stand-in for the tracks package: the test course with two rows of marker posts. */
import * as THREE from 'three/webgpu';
import type { ITrackRuntime, TrackRuntimeOptions } from '../../core/contracts';
import type { PlayableTrackId, TrackLayout } from '../../core/types';
import { createTestLayout } from '../../tracks/testTrack';

export function getTrackLayout(id: PlayableTrackId): TrackLayout {
  return { ...createTestLayout(), id };
}

export function buildTrackRuntime(opts: TrackRuntimeOptions): ITrackRuntime {
  const { spline, materials } = opts;
  const group = new THREE.Group();
  const step = 40;
  const count = Math.floor(spline.mainLength / step) * 2;
  const geometry = new THREE.CylinderGeometry(1.2, 1.6, 12, 10);
  const posts = new THREE.InstancedMesh(geometry, materials.surface('marble'), count);
  const p = new THREE.Vector3();
  const m = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    spline.positionAt(0, Math.floor(i / 2) * step, (i % 2 ? 1 : -1) * 34, 2, p);
    posts.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z));
  }
  group.add(posts);
  return {
    id: opts.layout.id,
    group,
    mistVolumes: [],
    setMode() {},
    update() {},
    flyover(t, outPosition, outTarget) {
      const s = (t * 32) % spline.mainLength;
      spline.positionAt(0, s, 14, 17, outPosition);
      spline.positionAt(0, (s + 70) % spline.mainLength, 0, 2, outTarget);
    },
    ambience: () => ({ tunnel: 0, waterfall: 0 }),
    dispose() {
      geometry.dispose();
      posts.dispose();
      group.removeFromParent();
    },
  };
}
