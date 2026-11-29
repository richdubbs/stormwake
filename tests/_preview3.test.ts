import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { makeHarness, makeWorld, propsLayout } from './tracks-props.test';
import { buildDestructibles } from '../src/tracks/scenery/dynamic/destructibles';
import { montage, render, writePng } from './_previewRaster';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/prev';

it('preview destructibles', () => {
  const tiles: Uint8Array[] = [];
  for (const id of ['solaris', 'ironvale'] as const) {
    const layout = propsLayout(id);
    const h = makeHarness(layout);
    h.run(buildDestructibles);
    const world = makeWorld(layout);
    h.update(1, world);
    layout.destructibles.forEach((def) => {
      const fr = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      const c = new THREE.Vector3(fr.x, fr.y + def.height * 0.45, fr.z);
      const dist = Math.max(def.width * 0.9, def.height * 2.2) + 3;
      const ang = Math.atan2(-fr.tx, -fr.tz) ;
      // view from front-left of the box (box faces forward -Z in local)
      const eye = new THREE.Vector3(fr.x + Math.sin(ang + 0.5) * -dist, fr.y + def.height * 0.9 + 1.5, fr.z + Math.cos(ang + 0.5) * -dist * -1);
      tiles.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [c.x, c.y, c.z], fov: 42 }, 380, 300));
    });
    // destroyed state of the first
    world.destroyed[0] = 1; world.destroyed[3] = 1; world.destroyed[4] = 1;
    h.update(2, world);
    for (const i of [0, 3, 4]) {
      const def = layout.destructibles[i]!;
      const fr = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      const c = new THREE.Vector3(fr.x, fr.y + 0.3, fr.z);
      tiles.push(render([h.root], { eye: [fr.x + 8, fr.y + 6, fr.z + 8], target: [c.x, c.y, c.z], fov: 42 }, 380, 300));
    }
    h.dispose();
  }
  const m = montage(tiles, 380, 300, 4);
  writePng(`${OUT}/destr.png`, m.w, m.h, m.data);
});
