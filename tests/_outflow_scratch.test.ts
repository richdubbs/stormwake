import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

it('probe', () => {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(parts.ctx);
  const g = new THREE.Group();
  parts.kit.flush(g);
  const gh = parts.terrain.ground;
  for (const s of [3530, 3580, 3640, 3700, 3760, 3820]) {
    for (const side of [-1, 1]) {
      let line = `s=${s} side=${side}: `;
      const f0 = parts.ctx.frame(0, s, 0, 0);
      line += `hw=${f0.halfWidth.toFixed(1)} `;
      for (let u = 26; u <= 90; u += 3) { const ff = parts.ctx.frame(0, s, side * u, 0); line += `${u}:${gh.heightAt(ff.x, ff.z).toFixed(0)} `; }
      console.log(line);
    }
  }
});
