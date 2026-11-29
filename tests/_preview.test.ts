import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { makeHarness, makeWorld, propsLayout } from './tracks-props.test';
import { buildRamps } from '../src/tracks/scenery/dynamic/ramps';
import { createRampPose } from '../src/tracks/ramps';
import { render, writePng } from './_previewRaster';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/prev';

it('preview ramps', () => {
  for (const id of ['solaris'] as const) {
    const layout = propsLayout(id);
    const h = makeHarness(layout);
    const st = h.run(buildRamps);
    console.log('ramps tris', st);
    const world = makeWorld(layout);
    world.catastrophes[0]!.phase = 2;
    h.update(1, world);
    layout.ramps.forEach((def, i) => {
      const pose = createRampPose(def, h.spline);
      const W = def.width, L = def.length, H = def.height;
      const c = new THREE.Vector3(pose.x, pose.y + H * 0.45, pose.z);
      const f = new THREE.Vector3(pose.fx, 0, pose.fz);
      const r = new THREE.Vector3(pose.rx, 0, pose.rz);
      const views: Array<[string, THREE.Vector3]> = [
        ['a', c.clone().addScaledVector(f, -L * 0.8).addScaledVector(r, W * 1.1).add(new THREE.Vector3(0, H * 1.2 + L * 0.45, 0))],
        ['b', c.clone().addScaledVector(r, W * 0.5 + L * 1.4).addScaledVector(f, -L * 0.1).add(new THREE.Vector3(0, H * 0.5 + 1, 0))],
        ['c', c.clone().addScaledVector(f, L * 1.1).addScaledVector(r, -W * 0.9).add(new THREE.Vector3(0, H * 0.9 + 2, 0))],
      ];
      for (const [tag, eye] of views) {
        const img = render([h.root], { eye: [eye.x, eye.y, eye.z], target: [c.x, c.y, c.z], fov: 42 }, 760, 480);
        writePng(`${OUT}/ramp_${id}_${i}_${def.kind}_${tag}.png`, 760, 480, img);
      }
    });
    h.dispose();
  }
});
