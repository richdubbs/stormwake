/**
 * The race behind the menus. It is run forward silently before it is first shown, so a title screen never opens on a
 * stationary grid, and the pack is fed fuel so that some of it is always in Overdrive.
 */
import type { EventBus } from '../core/EventBus';
import { createBoatInput, FIXED_DT } from '../core/types';
import type { IRaceSession } from '../core/contracts';

/** Sim seconds run before the first visible frame: the 4 s countdown and about 10 s of racing. */
export const ATTRACT_PREROLL_S = 14;
/** It may run this much longer, until a boat is in Overdrive. */
const OVERDRIVE_WAIT_S = 8;
const FUEL_EVERY_S = 1.3;
/** During the pre-roll, from the start gun on, fuel is handed out faster so the first frame already has Overdrive. */
const PREROLL_FUEL_EVERY_S = 0.5;
const PREROLL_GUN_S = 4;
const FUEL_S = 5;

export interface AttractFuel {
  timer: number;
  next: number;
}

export function createAttractFuel(): AttractFuel {
  return { timer: 0, next: 0 };
}

/** Keeps the pack in Overdrive often enough to look like a title sequence: one boat at a time, in turn. */
export function feedAttract(fuel: AttractFuel, session: IRaceSession, dt: number, everyS = FUEL_EVERY_S): void {
  fuel.timer += dt;
  if (fuel.timer <= everyS) return;
  fuel.timer = 0;
  const boats = session.sim.boats;
  fuel.next = (fuel.next + 5) % boats.length;
  session.sim.grantFuel(boats[fuel.next]!, FUEL_S);
}

/**
 * Runs a begun attract session forward with its bus muted (no sound, spray, ripple or lens water comes of it), then a
 * little further if need be so that the first visible frame has a boat in Overdrive.
 */
export function preRollAttract(
  session: IRaceSession, bus: EventBus, fuel: AttractFuel, seconds = ATTRACT_PREROLL_S,
): void {
  const idle = createBoatInput();
  const muted = bus.muted;
  bus.muted = true;
  try {
    const steps = Math.round(seconds / FIXED_DT);
    const most = steps + Math.round(OVERDRIVE_WAIT_S / FIXED_DT);
    for (let i = 0; i < most && (i < steps || !session.sim.boats.some((b) => b.overdrive)); i++) {
      session.fixedStep(idle, FIXED_DT);
      if (i * FIXED_DT >= PREROLL_GUN_S) feedAttract(fuel, session, FIXED_DT, PREROLL_FUEL_EVERY_S);
    }
  } finally {
    bus.muted = muted;
  }
}
