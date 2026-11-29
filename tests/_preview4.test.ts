import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { makeHarness, makeWorld, propsLayout } from './tracks-props.test';
import { buildGates } from '../src/tracks/scenery/dynamic/gates';
import { montage, render, writePng } from './_previewRaster';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/prev';

it('preview gates', () => {
  const layout = propsLayout('ironvale');
  const h = makeHarness(layout);
  const st = h.run(buildGates);
  console.log('gates tris', JSON.stringify(st), 'lights', h.lights.length);
  const world = makeWorld(layout);
  const tiles: Uint8Array[] = [];
  const def = layout.gates[0]!;
  const fr = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
  const c = new THREE.Vector3(fr.x, fr.y + def.height * 0.8, fr.z);
  const fwd = new THREE.Vector3(fr.tx, 0, fr.tz).normalize();
  const right = new THREE.Vector3(fr.rx, 0, fr.rz);
  for (const open of [0, 0.5, 1]) {
    world.gateOpen[0] = open;
    h.update(1, world);
    for (const [tag, back, side] of [['a', 26, 9], ['b', 16, -22]] as const) {
      const eye = c.clone().addScaledVector(fwd, -back).addScaledVector(right, side).add(new THREE.Vector3(0, 8, 0));
      tiles.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [c.x, c.y, c.z], fov: 50 }, 500, 400));
      void tag;
    }
  }
  const m = montage(tiles, 500, 400, 2);
  writePng(`${OUT}/gate.png`, m.w, m.h, m.data);
  h.dispose();
});
