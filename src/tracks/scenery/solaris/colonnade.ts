/**
 * SECTOR 1 - THE SUNKEN COLONNADE (s 420 - 1280, water 0 -> +8 -> 0): ruins of a classical temple rising out of
 * shallow turquoise water. See the sub-builders `colonnade*.ts`.
 *
 * Physics-vs-visual rule: no decor has a collider. Everything above water stays out of the channels (main channel and
 * Inner Temple Run) except the layout obstacles, anything inside a channel sits >= 1.5 m under the water and arches
 * keep >= 10 m of clearance overhead (checked in tests/tracks-solaris-colonnade.test.ts).
 */
import type * as THREE from 'three/webgpu';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { buildArch, type ArchSpec } from './colonnadeArches';
import { ChannelField, Occupancy, Out, type Shared } from './colonnadeKit';
import { buildSeaLife } from './colonnadeFlora';
import { buildInnerRun } from './colonnadeInner';
import { releaseMarble } from './colonnadeMarble';
import { buildQuayDecor, buildQuayShape } from './colonnadeQuay';
import { buildReach } from './colonnadeReach';
import { buildSeabed } from './colonnadeSeabed';
import { buildCliffTemple, buildRightShore } from './colonnadeTemple';

/** The eight archways over the banked S (landmark templeArches: grand arches at s 480, 600, 720). */
export const COLONNADE_ARCHES: readonly ArchSpec[] = [
  { s: 480, spring: 15, rise: 13, depth: 5.4, ring: 2.8, pier: 3.2, variant: 'intact', columns: true, ivy: false, statues: ['warrior', 'robed'], statueH: 6.2 },
  { s: 540, spring: 12, rise: 9, depth: 4.2, ring: 2.2, pier: 2.4, variant: 'crown', gap: 0.42, columns: false, ivy: true, statues: ['broken', 'robed'] },
  { s: 600, spring: 17, rise: 15, depth: 6.0, ring: 3.2, pier: 3.4, variant: 'intact', columns: true, ivy: false, statues: ['robed', 'victory'], statueH: 7 },
  { s: 660, spring: 13, rise: 10, depth: 4.4, ring: 2.4, pier: 2.6, variant: 'oneSide', keep: 1, gap: 0.5, columns: false, ivy: true, statues: ['warrior'] },
  { s: 720, spring: 15.5, rise: 12.5, depth: 5.2, ring: 2.6, pier: 3.0, variant: 'intact', columns: true, ivy: true, statues: ['victory', 'broken'], statueH: 6.2 },
  { s: 785, spring: 12, rise: 9, depth: 4.0, ring: 2.1, pier: 2.2, variant: 'stubs', columns: false, ivy: true, statues: ['robed'] },
  { s: 855, spring: 13, rise: 10, depth: 4.2, ring: 2.3, pier: 2.4, variant: 'oneSide', keep: 1, gap: 0.62, columns: false, ivy: true, statues: ['warrior'] },
  { s: 925, spring: 12, rise: 8, depth: 4.0, ring: 2.0, pier: 2.2, variant: 'arm', keep: 1, gap: 0.45, columns: false, ivy: true, statues: ['broken'] },
];

/** The shared toolbox of one build (exported for the tests). */
export function createShared(ctx: BuildContext): Shared {
  const field = new ChannelField(ctx.spline, [[0, 380, 1330], [1, 0, ctx.spline.branchInfo(1).length]], 3);
  return {
    ctx, out: new Out(ctx), field, occ: new Occupancy(), detail: ctx.q.detail, density: ctx.q.density, lite: ctx.q.density < 0.75,
    disposers: [], updaters: [], stats: { flames: 0, lights: 0 },
  };
}

export const buildColonnade: SceneryModule = (ctx) => {
  const sh = createShared(ctx);

  COLONNADE_ARCHES.forEach((spec, i) => {
    const lean = sh.lite && i % 2 === 1;
    buildArch(sh, lean ? { ...spec, statues: null, ivy: false, columns: false } : sh.lite ? { ...spec, columns: false } : spec, ctx.rng(`colonnade:arch:${i}`), 100 + i * 13);
  });
  const quays: Array<[1 | -1, number, number]> = [[-1, 492, 770], [1, 484, 806]];
  quays.forEach(([side, s0, s1], qi) => {
    const quay = buildQuayShape(sh, side, s0, s1, 20 + qi);
    buildQuayDecor(sh, quay, { spacing: 32, R: 1.45, H: 12.5, seed: 30 + qi });
  });
  buildCliffTemple(sh);
  buildRightShore(sh);
  buildInnerRun(sh);
  buildReach(sh);
  buildSeabed(sh);
  buildSeaLife(sh);
  sh.disposers.push(() => releaseMarble(ctx));

  const part: DynamicPart = {
    update(dt: number, time: number, camera: THREE.Camera): void {
      for (let i = 0; i < sh.updaters.length; i++) sh.updaters[i]!(dt, time, camera);
    },
    dispose(): void {
      for (const d of sh.disposers) d();
      sh.disposers.length = 0;
      sh.updaters.length = 0;
    },
  };
  ctx.addDynamic(part);
};
