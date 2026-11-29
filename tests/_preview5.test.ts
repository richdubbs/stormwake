import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { makeHarness, makeWorld, propsLayout } from './tracks-props.test';
import { buildBoosters } from '../src/tracks/scenery/dynamic/boosters';
import { buildCurtains } from '../src/tracks/scenery/dynamic/curtains';
import { montage, render, writePng } from './_previewRaster';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/prev';

it('preview boosters + curtains', () => {
  const layout = propsLayout('solaris');
  const h = makeHarness(layout);
  const a = h.run(buildBoosters);
  const b = h.run(buildCurtains);
  console.log('boosters', JSON.stringify(a), 'curtains', JSON.stringify(b), 'mist', h.mist.length, 'wf', h.waterfalls.length);
  h.update(1, null);
  const tiles: Uint8Array[] = [];
  const view = (sc: number, br: number, back: number, up: number, ahead: number, side = 0): void => {
    const fr = h.ctx.frame(br, sc, 0, 0);
    const fwd = new THREE.Vector3(fr.tx, fr.ty, fr.tz);
    const right = new THREE.Vector3(fr.rx, 0, fr.rz);
    const eye = new THREE.Vector3(fr.x, fr.y + up, fr.z).addScaledVector(fwd, -back).addScaledVector(right, side);
    const tg = new THREE.Vector3(fr.x, fr.y + up * 0.6, fr.z).addScaledVector(fwd, ahead);
    tiles.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [tg.x, tg.y, tg.z], fov: 60 }, 600, 420));
  };
  view(60, 0, 25, 10, 30);          // jets
  view(90, 0, 18, 6, 20, 10);       // jets side
  view(600, 0, 15, 5, 40);          // vortex interior
  view(650, 0, 40, 18, 40, 6);      // vortex from above
  view(1020, 0, 12, 4, 40);         // penstock
  view(1040, 0, 25, 12, 30, 5);
  const m = montage(tiles, 600, 420, 2);
  writePng(`${OUT}/boosters.png`, m.w, m.h, m.data);
  const t2: Uint8Array[] = [];
  for (const [br, sc] of [[1, 12], [0, 1450]] as const) {
    const fr = h.ctx.frame(br, sc, 0, 0);
    const d = layout.curtains.find((c) => c.branch === br)!;
    const fwd = new THREE.Vector3(fr.tx, 0, fr.tz);
    const right = new THREE.Vector3(fr.rx, 0, fr.rz);
    const eye = new THREE.Vector3(fr.x, fr.y + 6, fr.z).addScaledVector(fwd, -30).addScaledVector(right, 8);
    t2.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [fr.x, fr.y + d.height * 0.5, fr.z], fov: 55 }, 600, 420));
  }
  const m2 = montage(t2, 600, 420, 2);
  writePng(`${OUT}/curtains.png`, m2.w, m2.h, m2.data);
  h.dispose();
});
