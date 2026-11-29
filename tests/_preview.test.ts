import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { makeHarness, makeWorld } from './tracks-props.test';
import { getTrackLayout } from '../src/tracks/layouts';
import { buildRamps } from '../src/tracks/scenery/dynamic/ramps';
import { buildDestructibles } from '../src/tracks/scenery/dynamic/destructibles';
import { createRampPose } from '../src/tracks/ramps';
import { montage, render, writePng } from './_previewRaster';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/prev';

it('preview ramps', () => {
  for (const id of ['solaris', 'ironvale'] as const) {
    const layout = getTrackLayout(id);
    const h = makeHarness(layout);
    h.run(buildRamps);
    const world = makeWorld(layout);
    for (const c of world.catastrophes) c.phase = 2;
    h.update(1, world);
    // force-show hidden groups (the real solaris layout has no catastrophes yet)
    h.root.children.forEach((c) => { if (c.name.startsWith('ramp:')) c.visible = true; });
    const tiles: Uint8Array[] = [];
    layout.ramps.forEach((def) => {
      const pose = createRampPose(def, h.spline);
      const W = def.width, L = def.length, H = def.height;
      const c = new THREE.Vector3(pose.x, pose.y + H * 0.45, pose.z);
      const f = new THREE.Vector3(pose.fx, 0, pose.fz);
      const r = new THREE.Vector3(pose.rx, 0, pose.rz);
      const eye = c.clone().addScaledVector(f, -L * 0.8).addScaledVector(r, W * 1.1).add(new THREE.Vector3(0, H * 1.2 + L * 0.45, 0));
      tiles.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [c.x, c.y, c.z], fov: 42 }, 380, 300));
      const eye2 = c.clone().addScaledVector(f, L * 1.1).addScaledVector(r, -W * 0.9).add(new THREE.Vector3(0, H * 0.9 + 2, 0));
      tiles.push(render([h.root], { eye: [eye2.x, eye2.y, eye2.z], target: [c.x, c.y, c.z], fov: 42 }, 380, 300));
    });
    const m = montage(tiles, 380, 300, 4);
    writePng(`${OUT}/ramps_${id}.png`, m.w, m.h, m.data);
    h.dispose();
  }
});

it('preview destructibles', () => {
  for (const id of ['solaris', 'ironvale'] as const) {
    const layout = getTrackLayout(id);
    const h = makeHarness(layout);
    h.run(buildDestructibles);
    h.update(1, makeWorld(layout));
    const tiles: Uint8Array[] = [];
    layout.destructibles.forEach((def) => {
      const fr = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      const c = new THREE.Vector3(fr.x, fr.y + def.height * 0.45, fr.z);
      const dist = Math.max(Math.max(def.width, def.depth) * 0.9, def.height * 2.2) + 3;
      const ang = Math.atan2(-fr.tx, -fr.tz);
      const eye = new THREE.Vector3(fr.x + Math.sin(ang + 0.5) * -dist, fr.y + def.height * 0.9 + 1.5, fr.z + Math.cos(ang + 0.5) * dist);
      tiles.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [c.x, c.y, c.z], fov: 42 }, 380, 300));
    });
    const m = montage(tiles, 380, 300, 4);
    writePng(`${OUT}/destr_${id}.png`, m.w, m.h, m.data);
    h.dispose();
  }
});
