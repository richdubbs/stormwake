/**
 * The mouth of a LEVEL hidden route: the stretch of the main loop's wall that is one thing in three places.
 *
 *  - the PHYSICS window: `BranchDef.doorway` lets a hull out through the main's hard or soft wall only inside it (TrackSpline.doorwayOpen);
 *  - the DRAWN gap: the terrain style leaves the generic wall out over the same range (`TerrainStyle.skips`), and the courses' own rock,
 *    arches, lit rims and edge markers are laid out against it;
 *  - the TESTS (tests/review-<course>-doorways.test.ts): the wall may be passed where it is drawn open and nowhere else.
 *
 * It used to be three numbers. The window was measured from where the route's footprint first leaves the channel (90 m on Frostmaw, 79 m
 * on Kowloon, 90 to 121 m on Caldera) while the cut was 61 m about where the route's centre line crosses the wall, so a boat could scrape
 * through rock that looked solid, 10 to 30 m from the visible gap. Now the window IS the cut: MOUTH_REACH_M either side of the main
 * distance where the route's centre line crosses the wall, and every consumer reads it from the route's `doorway`. A route that is entered
 * by a jump (Frostmaw's Vault, Kowloon's Atrium, Caldera's Ledge) has no hole in the wall and keeps its own, much older window.
 *
 * Pure data and one pure function: no imports but a type.
 */
import type { DoorwayDef } from '../../core/types';

/** Metres of the main's wall on either side of where a level route's centre line crosses it that the doorway opens and the terrain cuts. */
export const MOUTH_REACH_M = 30;

/** The doorway window (and the wall cut) of a level route whose centre line crosses the main's wall at main distance `mouthMainS`. */
export function mouthDoorway(mouthMainS: number, side: 1 | -1, mainLength: number): DoorwayDef {
  return {
    s0: Math.max(0, Math.floor(mouthMainS - MOUTH_REACH_M)),
    s1: Math.min(mainLength, Math.ceil(mouthMainS + MOUTH_REACH_M)),
    side,
  };
}
