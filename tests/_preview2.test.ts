import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { makeHarness, makeWorld } from './tracks-props.test';
import { getTrackLayout } from '../src/tracks/layouts';
import { buildObstacles } from '../src/tracks/scenery/dynamic/obstacles';
import { montage, render, writePng } from './_previewRaster';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/prev';

it('preview obstacles', () => {
  for (const id of ['solaris', 'ironvale'] as const) {
    const layout = getTrackLayout(id);
    // one of each kind (first occurrence), plus the interesting duplicates
    const seen = new Set<string>();
    const picks: number[] = [];
    layout.obstacles.forEach((o, i) => { const k = `${o.kind}${o.catastrophe ? 'c' : ''}${o.height > 30 ? 'T' : ''}`; if (!seen.has(k)) { seen.add(k); picks.push(i); } });
    const h = makeHarness(layout);
    h.run(buildObstacles);
    const world = makeWorld(layout);
    for (const c of world.catastrophes) c.phase = 2;
    h.update(1, world);
    const tiles: Uint8Array[] = [];
    for (const i of picks) {
      const def = layout.obstacles[i]!;
      const fr = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      const R = def.radius, H = def.height;
      const c = new THREE.Vector3(fr.x, fr.y + H * 0.42, fr.z);
      const dist = Math.max(R * 3.0, H * 1.7);
      const ang = 0.6;
      const eye = new THREE.Vector3(fr.x + Math.cos(ang) * dist, fr.y + H * 0.5 + 1, fr.z + Math.sin(ang) * dist);
      tiles.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [c.x, c.y, c.z], fov: 40 }, 380, 350));
      console.log(id, i, def.kind, R, H, def.catastrophe ?? '');
    }
    const m = montage(tiles, 380, 350, 4);
    writePng(`${OUT}/obs_${id}.png`, m.w, m.h, m.data);
    h.dispose();
  }
});
