/**
 * What the music-reactive course's WORLD shares once per frame. Plain numbers, no GPU objects:
 *
 *   app/TripDirector                  where the followed boat is, and the superjump's free flight (for the sky)
 *   RainbowWakes                      the followed boat's flight
 *   scenery/synesthesia/guide.ts      which way the road goes (so the sky's portal hangs over it) and the predicted
 *                                     touchdown after the superjump
 *   SkyNebula, water, scenery         read it
 *
 * Nothing here is drawn over the screen. Presentation only: nothing here may reach the simulation.
 */
export interface TripPlayerState {
  present: boolean;
  airborne: boolean;
  /** s in the current flight. */
  airTime: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  branch: number;
  s: number;
  mainS: number;
  /** Flat unit heading of the hull (x, z). */
  fx: number; fz: number;
  /** The course's base water height at the hull (no waves), and its rise per metre toward +x and +z. */
  baseY: number; gradX: number; gradZ: number;
  /** Counts the reports, so that a reader can tell a live boat from one left over from an earlier race. */
  seen: number;
}

export interface TripCourse {
  /** A music-reactive course is on screen and the director is running it. */
  active: boolean;
  /** 0..1 the superjump's free flight: the sky opens up. */
  immersion: number;
  /** The followed boat (or, behind a menu, the boat the course is shown around). */
  focusBranch: number;
  focusS: number;
  focusMainS: number;

  // ── written by RainbowWakes ──
  readonly player: TripPlayerState;

  // ── written by the course guide ──
  /** Predicted seconds until the followed boat touches water again; Infinity while wet or unknown. */
  impactIn: number;
  /** World direction down the course, for the sky. */
  axisX: number;
  axisY: number;
  axisZ: number;
}

export function createTripCourse(): TripCourse {
  return {
    active: false, immersion: 0, focusBranch: 0, focusS: 0, focusMainS: 0,
    player: {
      present: false, airborne: false, airTime: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, branch: 0, s: 0, mainS: 0,
      fx: 0, fz: -1, baseY: -1e6, gradX: 0, gradZ: 0, seen: 0,
    },
    impactIn: Infinity,
    axisX: 0, axisY: 0.2, axisZ: -1,
  };
}

/** Forget everything seen so far (a new race or course). Behind a loading screen only. */
export function resetTripCourse(course: TripCourse): void {
  course.active = false;
  course.immersion = 0;
  course.player.present = false;
  course.player.airborne = false;
  course.player.airTime = 0;
  course.impactIn = Infinity;
}
