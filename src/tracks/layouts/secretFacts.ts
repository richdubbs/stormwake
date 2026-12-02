/**
 * The facts of one hidden route, in a form the tests can read without building a layout, and that the shared bar
 * checks (tests/support/rideBar.ts) count: how many kinds of hiding a course uses, which routes are entered how, and
 * what clue stands at each entrance.
 *
 * Each of the three more-tracks courses (frostmaw, kowloon, caldera) keeps one list of these in
 * `layouts/<id>/secrets.ts` (`SECRET_FACTS`, empty in the placeholder). The secrets agent of the course owns it.
 *
 * Pure types: no imports, no data.
 */

/**
 * How a route is hidden (the ride branch's vocabulary, see docs/tracks/more-tracks/BRIEF.md section 4):
 *  - 'panel'   a breakable false wall in front of the doorway
 *  - 'curtain' a waterfall veil over the mouth
 *  - 'timed'   a gate that opens and closes on a period
 *  - 'edge'    a drop-off at the side of the channel
 *  - 'jump'    a ledge that needs a vault or a ramp to reach
 *  - 'event'   opens only after a catastrophe (lap 2 or 3)
 *  - 'nested'  a route that leaves another hidden route
 * ('beat' belongs to the music course only and is not offered here.)
 */
export type HidingKind = 'panel' | 'curtain' | 'timed' | 'edge' | 'jump' | 'event' | 'nested';

/** How a boat gets in: along the water, over a lip, falling in from above, or from inside another route. */
export type SecretEntry = 'level' | 'jump' | 'drop' | 'child';

export interface SecretFacts {
  /** Index of the route in `layout.branches` (0 is the main loop, so this is 1 or more). */
  branch: number;
  /** The stable id the save keeps for this find (`secrets.<track>`), equal to the branch's `secret.id`. */
  id: string;
  /** The name shown in the discovery callout, equal to the branch's `secret.name`. */
  name: string;
  hiding: HidingKind;
  entry: SecretEntry;
  /** 1-based lap on which the route opens, for hiding 'event' (the catastrophe's `triggerLap`). Absent: every lap. */
  lap?: number;
  /**
   * The fair clue at the entrance: a visible, named piece of scenery or paint the player can learn to read.
   * `prop` is the NAME PREFIX of the scenery object that shows the clue (the tests find the object whose name starts
   * with it among the course's scenery and check it stands within reach of the entrance); `description` says what the
   * player sees, in a plain sentence.
   */
  clue: { prop: string; description: string };
}
