import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
it('dbg5', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = buildTrackRuntime({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  const by = new Map<string, { n: number; tris: number }>();
  rt.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const key = (m.name || '(unnamed)').replace(/:-?\d+,-?\d+$/, '') + (m.parent !== rt.group ? ' [nested]' : '');
    const e = by.get(key) ?? { n: 0, tris: 0 };
    e.n++; e.tris += (m.geometry.getIndex()?.count ?? 0) / 3; by.set(key, e);
  });
  console.log([...by.entries()].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `${k}: ${v.n} meshes ${Math.round(v.tris)} tris`).join('\n'));
});
