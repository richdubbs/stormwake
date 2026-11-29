import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { makeHarness, makeWorld, propsLayout } from './tracks-props.test';
import { buildObstacles } from '../src/tracks/scenery/dynamic/obstacles';
import { montage, render, writePng } from './_previewRaster';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/prev';

it('preview obstacles', () => {
  for (const id of ['solaris', 'ironvale'] as const) {
    const layout = propsLayout(id);
    const h = makeHarness(layout);
    h.run(buildObstacles);
    const world = makeWorld(layout);
    world.catastrophes[0]!.phase = 2;
    h.update(1, world);
    const tiles: Uint8Array[] = [];
    layout.obstacles.forEach((def) => {
      const fr = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      const R = def.radius, H = def.height;
      const c = new THREE.Vector3(fr.x, fr.y + H * 0.42, fr.z);
      const dist = Math.max(R * 3.0, H * 1.6);
      const ang = 0.6;
      const eye = new THREE.Vector3(fr.x + Math.cos(ang) * dist, fr.y + H * 0.5 + 1, fr.z + Math.sin(ang) * dist);
      tiles.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [c.x, c.y, c.z], fov: 40 }, 380, 350));
    });
    const m = montage(tiles, 380, 350, 4);
    writePng(`${OUT}/obs_${id}.png`, m.w, m.h, m.data);
    h.dispose();
  }
});
