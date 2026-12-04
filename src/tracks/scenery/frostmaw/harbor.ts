/**
 * Polar research harbor (Harbor Mouth, s 0-519, and the harbor opening again at the end of Home Glide): a working stone quay and
 * the station behind it (./quay: fenders, bollards, ladders, lamp posts, huts and sheds, tanks and containers, portal cranes,
 * steam outlets, lights inland) and the docked orange-and-black research icebreaker in her berth.
 */
import type { SceneryModule } from '../kit/types';
import { Owned, mainFrame } from './kit';
import { buildOutcrops, buildQuay } from './quay';
import { buildShip } from './ship';

/** Stretches of the loop this module dresses: the harbor mouth and the home glide into it. */
export const HARBOR_RANGES: ReadonlyArray<readonly [number, number]> = [[20, 505], [4560, 4850]];

export const buildFrostmawHarbor: SceneryModule = (ctx) => {
  const owned = new Owned();
  const rnd = ctx.rng('harbor');
  buildQuay(ctx, owned, rnd, HARBOR_RANGES);
  buildOutcrops(ctx, [...HARBOR_RANGES, [3770, 4345]]);

  // the docked research icebreaker (right bank, beside the start run, outside the lane). Where and how she lies keeps her stem
  // clear in the water instead of up on the quay, her side clear of the lantern posts, and her whole length short of the lock
  // gate and the Lock Cut's way in.
  const f0 = mainFrame(ctx, 140, 0, 0);
  buildShip(ctx, {
    s: 140, u: f0.halfWidth + 7.2, trim: 0.026, length: 54, beam: 10.8, deck: 5.4, draft: 3.2, heading: 1, nuclear: false, salt: 'harbor:ship',
    name: 'SKADI',
  });

  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); } });
};
