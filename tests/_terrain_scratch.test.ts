import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { PlayableTrackId, QualityPreset } from '../src/core/types';

for (const id of ['solaris', 'ironvale'] as PlayableTrackId[]) {
  for (const quality of ['ultra', 'medium'] as QualityPreset[]) {
    describe(`${id} ${quality}`, () => {
      it('builds', () => {
        const layout = getTrackLayout(id);
        const spline = new TrackSpline(layout.branches);
        const t0 = performance.now();
        const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
        const info = buildChannelTerrain(parts.ctx);
        const t1 = performance.now();
        const g = new THREE.Group();
        const stats = parts.kit.flush(g);
        console.log(id, quality, 'len', spline.mainLength.toFixed(0), JSON.stringify(info), JSON.stringify(stats), 'ms', (t1 - t0).toFixed(0), 'ground quads', parts.terrain.ground.quadCount);
        expect(stats.triangles).toBeGreaterThan(1000);
      });
    });
  }
}
