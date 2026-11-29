import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { buildGameplayVisuals } from '../src/tracks/scenery/dynamic';
import { buildGorgeDetailed } from '../src/tracks/scenery/ironvale/gorge';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { QualityPreset } from '../src/core/types';

it('numbers', () => {
  const out: string[] = [];
  for (const q of ['ultra', 'high', 'medium', 'low'] as QualityPreset[]) {
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: q, bus: new EventBus() });
    let lights = 0;
    const orig = rt.lights.add.bind(rt.lights);
    rt.lights.add = (s) => { lights++; return orig(s); };
    buildChannelTerrain(rt.ctx);
    rt.kit.flush(new THREE.Group());
    const nBefore = rt.mist.length;
    const wfBefore = rt.waterfalls.length;
    const lBefore = lights;
    // obstacles' pylon legs
    const g0 = new THREE.Group();
    buildGameplayVisuals(rt.ctx);
    const base = rt.kit.flush(g0);
    const root0 = new Set<THREE.Object3D>();
    rt.root.traverse((o) => root0.add(o));
    const lights1 = lights;
    const t0 = Date.now();
    const h = buildGorgeDetailed(rt.ctx);
    const ms = Date.now() - t0;
    const k = rt.kit.flush(new THREE.Group());
    let dyn = 0; let nDyn = 0;
    rt.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !root0.has(o) && o.name.startsWith('gorge')) {
        nDyn++;
        const idx = m.geometry.getIndex();
        dyn += (idx ? idx.count / 3 : 0) * ((o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1);
      }
    });
    out.push(`${q}: kit ${k.triangles} tris/${k.meshes} meshes, dynamic ${Math.round(dyn)} tris/${nDyn} meshes, total ${k.triangles + Math.round(dyn)}; lights ${lights - lights1} (gameplay ${lights1 - lBefore}); mist ${rt.mist.length - nBefore}; waterfalls ${rt.waterfalls.length - wfBefore}; build ${ms} ms; outfalls ${h.walls.outfalls} drains ${h.walls.drains} platforms ${h.walls.platforms} ribs ${h.walls.ribs} towers ${h.towers.towers.length} barges ${h.barges.barges.length}; gameplay-kit ${base.triangles}`);
  }
  require('node:fs').writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/nums.txt', out.join('\n'));
}, 120000);
