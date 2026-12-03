/**
 * CALDERA ABYSS: where the long plain faces of rock are dressed with relief (art/relief.ts): the banked basin walls of the
 * whirlpool and its exit, and the far halves of the Geyser Ledge and the Toppled Rig route, whose cuts are the terrain's own and
 * read as smooth painted sheets without it. (The lava tube's walls are dressed with its own vault: secrets/tube.ts.)
 */
import { CALDERA_ROUTE_BRANCH } from '../../layouts/caldera/routes';
import type { SceneryModule } from '../kit/types';
import { LavaSet } from './art/lava';
import { wallRelief } from './art/relief';
import { inMouth } from './clear';
import { WHIRL_WALL } from './whirlWall';

/** [branch (0 or a route key), from, to, side, tallest buttress (m), share of bays with a fissure] */
const STRETCHES: ReadonlyArray<readonly [branch: 0 | 'ledge' | 'rig', s0: number, s1: number, side: -1 | 1, top: number, fissures: number]> = [
  [0, 3244, 3648, 1, 22, 0.34], [0, 3262, 3600, -1, 9, 0.3], [0, 3846, 3904, 1, 17, 0.4], [0, 3850, 3900, -1, 12, 0.4],
  ['ledge', 236, 352, -1, 12, 0.3], ['ledge', 240, 352, 1, 12, 0.3],
  ['rig', 196, 362, -1, 14, 0.34], ['rig', 206, 356, 1, 11, 0.3],
];

export const wallDressingModule: SceneryModule = (ctx) => {
  const lava = new LavaSet(ctx, 'wallDressing');
  STRETCHES.forEach(([where, s0, s1, side, top, fissures], i) => {
    const branch = where === 0 ? 0 : CALDERA_ROUTE_BRANCH[where];
    // (a stand-in layout without the hidden routes has nothing to dress on them)
    if (branch >= ctx.layout.branches.length) return;
    const taken = (s: number): boolean => branch === 0 && (
      inMouth(s, side, 14)
      || ctx.layout.boosters.some((b) => b.branch === 0 && (Math.abs(s - b.s0) < 14 || Math.abs(s - b.s1) < 14))
      || (side === 1 && WHIRL_WALL.some(([at, kind]) => Math.abs(s - at) < (kind === 'buttress' ? 17 : 13))));
    wallRelief(ctx, branch, s0, s1, side, ctx.rng(`relief:${i}`), { top, fissures, lava: lava.of('crack'), skip: taken });
  });
  lava.flush();
};
