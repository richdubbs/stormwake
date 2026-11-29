import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { EventBus } from '../src/core/EventBus';

describe('skeleton', () => {
  it('builds', () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const rt = buildTrackRuntime({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    expect(rt.id).toBe('solaris');
    const p = new THREE.Vector3(); const t = new THREE.Vector3();
    rt.flyover(3, p, t);
    expect(Number.isFinite(p.x)).toBe(true);
    rt.dispose();
  });
});
