import { it } from 'vitest';
import * as fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createIronvaleLayout } from '../src/tracks/layouts/ironvale';

it('dump', () => {
  const layout = createIronvaleLayout();
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const ctx = rt.ctx;
  const nodes: { x: number; z: number; w: number }[] = [];
  for (let b = 0; b < spline.branchCount; b++) for (const n of spline.samples(b)) nodes.push({ x: n.x, z: n.z, w: n.w });
  const clear = (x: number, z: number): number => { let m = 1e9; for (const n of nodes) { const d = Math.hypot(n.x - x, n.z - z) - n.w; if (d < m) m = d; } return m; };
  const rows: string[] = [];
  const step = 40;
  rows.push('x from -700 to 1000 step 40; z from -800 to 1400 step 40; char = (height-90)/10 as digit/letter; ~ = channel (clear<10), - hole');
  for (let z = -800; z <= 1400; z += step) {
    let r = String(z).padStart(5) + ' ';
    for (let x = -700; x <= 1000; x += step) {
      const g = ctx.ground.heightAt(x, z);
      const c = clear(x, z);
      if (c < 10) { r += '~'; continue; }
      if (g < -900) { r += '-'; continue; }
      const k = Math.round((g - 100) / 10);
      r += k < 0 ? String.fromCharCode(97 + Math.min(25, -k - 1)) : k > 9 ? String.fromCharCode(65 + Math.min(25, k - 10)) : String(k);
    }
    rows.push(r);
  }
  fs.writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/map.txt', rows.join('\n'));
}, 120000);
