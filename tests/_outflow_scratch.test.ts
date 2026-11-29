import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildOutflow } from '../src/tracks/scenery/ironvale/outflow';
import { createTrackSample } from '../src/core/types';

it('probe', { timeout: 60000 }, () => {

  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(parts.ctx);
  parts.kit.flush(new THREE.Group());
  buildOutflow(parts.ctx);
  const g = new THREE.Group();
  parts.kit.flush(g);
  const sample = createTrackSample();
  const hits = new Map<string, number>();
  const ex: string[] = [];
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const pos = m.geometry.getAttribute('position');
    const mat = (m.material as THREE.Material);
    const key = mat.type + ':' + ((mat as any).color ? (mat as any).color.getHexString() : '') + ':' + ((mat as any).emissive ? (mat as any).emissive.getHexString() : '');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (x < -300 || x > -70 || z < 120 || z > 470) continue;
      spline.project(x, y, z, null, sample);
      if (sample.branch !== 0 || sample.mainS < 3520 || sample.mainS > 3866) continue;
      const rel = y - sample.y;
      if (rel < -0.5 || rel > 6) continue;
      const inside = sample.halfWidth - Math.abs(sample.u);
      if (inside > 0.12 && !(inside < 1.3 && rel < 1.0)) { hits.set(key, (hits.get(key) ?? 0) + 1); const bin = key + ' s' + (Math.floor(sample.mainS / 20) * 20); hits.set(bin, (hits.get(bin) ?? 0) + 1); if (ex.length < 30 && sample.mainS > 3800) ex.push(`${key} s=${sample.mainS.toFixed(1)} u=${sample.u.toFixed(2)} hw=${sample.halfWidth.toFixed(1)} y+${rel.toFixed(1)} xyz=${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`); }
    }
  });
  console.log([...hits.entries()].map(([k, v]) => `${k}=${v}`).join('\n'));
  console.log(ex.join('\n'));
});
