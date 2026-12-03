/**
 * The facades of the flooded city along the upper boulevard, the torrent, the escalator rise and the on-ramp: separate tower
 * blocks standing in the water on both banks (./blocks). The right bank on the way to and beside the atrium off-ramp (s 668 to
 * 892) is a low arcade, so the lit skylight and beacon of the hidden route show over it from the highway.
 */
import { createTrackSample } from '../../../core/types';
import type { BuildContext, SceneryModule } from '../kit/types';
import { buildBlocks, type BlockKind } from './blocks';
import { crestAt } from './kit';

/** Main-loop ranges the generic facade covers: the on-ramp, boulevard, bus jam, overpass, torrent; the escalator rise. */
export const FACADE_RANGES: ReadonlyArray<readonly [number, number]> = [[4580, 5149], [0, 1346], [1723, 1914]];

/** The stretch of the right bank kept low for the skylight court. */
export const SKYLIGHT_COURT = { s0: 668, s1: 892, side: 1 as const, roof: 6 };

const MIX: ReadonlyArray<readonly [BlockKind, number]> = [['tenement', 0.36], ['tiled', 0.27], ['glass', 0.19], ['shophouse', 0.18]];

const sample = createTrackSample();
/** Roof height of the blocks over the local water: up to the terrain's crest and a little over it. */
export function roofOverWater(ctx: BuildContext, s: number): number {
  ctx.spline.sampleAt(0, ((s % 5149) + 5149) % 5149, 0, sample);
  return Math.max(12, crestAt(s) - sample.cy + 2.5);
}

export const buildKowloonFacade: SceneryModule = (ctx) => {
  const court = (s: number, side: -1 | 1): boolean => side === SKYLIGHT_COURT.side && s > SKYLIGHT_COURT.s0 && s < SKYLIGHT_COURT.s1;
  const base = { roof: (s: number) => roofOverWater(ctx, s), kinds: MIX, shops: true, skip: court };
  buildBlocks(ctx, { ...base, salt: 'kowloon:facade', ranges: [[4580, 5070], [120, 1043]], vary: 24, slots: 0.26, relief: 1, signs: 0.5 });
  // the torrent and the rise: station stairwells, their ground floor built by ./concourse
  buildBlocks(ctx, { ...base, shops: 'open' as const, salt: 'kowloon:facade:stairs', ranges: [[1043, 1346]], vary: 22, slots: 0.2, relief: 0.8, signs: 0.5 });
  // the rise: the towers stand back flush, and their lower floors are left bare for the escalator banks (./escalators)
  buildBlocks(ctx, { ...base, shops: 'open' as const, salt: 'kowloon:facade:rise', ranges: [[1723, 1914]], vary: 22, slots: 0.16, relief: 0.8, signs: 0.4, flush: -0.2 });
  // the start and finish straight: fewer signs, so the finish gantry reads alone
  buildBlocks(ctx, { ...base, salt: 'kowloon:facade:finish', ranges: [[5070, 5149], [0, 120]], vary: 16, slots: 0.2, relief: 0.8, signs: 0.12 });
  // the skylight court: a low arcade of shophouse roofs
  buildBlocks(ctx, {
    salt: 'kowloon:facade:court', ranges: [[SKYLIGHT_COURT.s0, SKYLIGHT_COURT.s1]], kinds: [['shophouse', 1]], roof: () => SKYLIGHT_COURT.roof, vary: 0,
    slots: 0, shops: true, relief: 0.2, signs: 0, skip: (_s, side) => side !== SKYLIGHT_COURT.side,
  });
};
