import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createShared, COLONNADE_ARCHES } from '../src/tracks/scenery/solaris/colonnade';
import { buildArch } from '../src/tracks/scenery/solaris/colonnadeArches';
import { buildQuayDecor, buildQuayShape } from '../src/tracks/scenery/solaris/colonnadeQuay';
import { buildCliffTemple, buildRightShore } from '../src/tracks/scenery/solaris/colonnadeTemple';
import { buildInnerRun } from '../src/tracks/scenery/solaris/colonnadeInner';
import { buildSeabed } from '../src/tracks/scenery/solaris/colonnadeSeabed';

it('find', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const sh = createShared(rt.ctx);
  const out: string[] = [];
  const check = (name: string, fn: () => void): void => {
    fn();
    const g = new THREE.Group();
    rt.kit.flush(g);
    g.children.forEach((c) => {
      const m = c as THREE.Mesh;
      const pos = m.geometry.getAttribute('position');
      let n = 0;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        if (Math.hypot(x - 35, z + 591.6) < 2.5 && Math.abs(y - 1.14) < 0.02) n++;
      }
      if (n) out.push(`${name}: ${(m.material as THREE.MeshStandardMaterial).color?.getHexString()} ${n}`);
    });
  };
  COLONNADE_ARCHES.forEach((spec, i) => buildArch(sh, spec, rt.ctx.rng('a' + i), 100 + i * 13));
  check('arches', () => undefined);
  check('quays', () => { for (const [side, s0, s1] of [[-1, 492, 770], [1, 484, 806]] as const) { const q = buildQuayShape(sh, side, s0, s1, 20); buildQuayDecor(sh, q, { spacing: 32, R: 1.45, H: 12.5, seed: 30 }); } });
  check('cliff', () => buildCliffTemple(sh));
  check('shore', () => buildRightShore(sh));
  check('inner', () => buildInnerRun(sh));
  check('seabed', () => buildSeabed(sh));
  console.log('found\n' + out.join('\n'));
});
