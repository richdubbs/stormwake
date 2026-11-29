import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { makeHarness } from './tracks-props.test';
import { getTrackLayout } from '../src/tracks/layouts';
import { buildBoosters } from '../src/tracks/scenery/dynamic/boosters';
import { buildCurtains } from '../src/tracks/scenery/dynamic/curtains';
import { buildGates } from '../src/tracks/scenery/dynamic/gates';
import { montage, render, writePng } from './_previewRaster';

const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/prev';

it('preview boosters real', () => {
  const layout = getTrackLayout('ironvale');
  const h = makeHarness(layout);
  h.runTerrain();
  console.log('shells', h.ctx.terrain.tunnels.length, h.ctx.terrain.tunnels.map((t) => `${t.def.kind}:${t.def.s0}-${t.def.s1}`).join(' '));
  const st = h.run(buildBoosters);
  const st2 = h.run(buildCurtains);
  const st3 = h.run(buildGates);
  console.log('boosters', JSON.stringify(st), 'curtains', JSON.stringify(st2), 'gates', JSON.stringify(st3));
  h.update(1, null);
  const tiles: Uint8Array[] = [];
  const view = (br: number, sc: number, back: number, up: number, ahead: number, side = 0, fov = 60): void => {
    const fr = h.ctx.frame(br, sc, 0, 0);
    const fwd = new THREE.Vector3(fr.tx, fr.ty, fr.tz);
    const right = new THREE.Vector3(fr.rx, 0, fr.rz);
    const eye = new THREE.Vector3(fr.x, fr.y + up, fr.z).addScaledVector(fwd, -back).addScaledVector(right, side);
    const tg = new THREE.Vector3(fr.x, fr.y + up * 0.8, fr.z).addScaledVector(fwd, ahead);
    tiles.push(render([h.root], { eye: [eye.x, eye.y, eye.z], target: [tg.x, tg.y, tg.z], fov }, 600, 420));
  };
  const vb = layout.boosters.find((b) => b.kind === 'vortex')!;
  const pb = layout.boosters.find((b) => b.kind === 'penstock')!;
  const vm = (vb.s0 + vb.s1) / 2;
  const pm = (pb.s0 + pb.s1) / 2;
  view(vb.branch, vm, 20, 3, 60);
  view(vb.branch, vm + 100, 30, 14, 80, 8);
  view(pb.branch, pm, 12, 2.5, 60);
  view(pb.branch, pm + 50, 25, 9, 60, 5);
  const g = layout.gates[0]!;
  view(g.branch, g.s, 40, 9, 5, 6, 50);
  const c = layout.curtains[0]!;
  view(c.branch, c.s, 40, 9, 5, 6, 50);
  const m = montage(tiles, 600, 420, 2);
  writePng(`${OUT}/boosters_real.png`, m.w, m.h, m.data);
  h.dispose();
});
