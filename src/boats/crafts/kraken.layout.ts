/**
 * KRAKEN-9 shared layout constants (rest pose, starboard side; the port side is mirrored). Metres.
 * Bow = -Z, +X starboard, +Y up. Everything that the nacelle, gantry, brace and rig agree on lives here.
 */
import type { V3 } from '../kit/spline';

export const Z_BOW = -4.9;
export const Z_STERN = 4.9;

/** Nacelle axis (x, y) and its axial stations. */
export const NX = 1.1;
export const NY = 1.42;
export const Z_LIP = -1.35;
export const Z_EXIT = 3.7;
export const Z_FAN = -0.95;
/** Radius of the intake mouth / fan duct. */
export const R_MOUTH = 0.52;

/** Gantry: vertical hinge column on the hull deck (x, z used) and the hinge block on the nacelle flank. */
export const HS: V3 = [1.74, 0.86, -0.95];
export const PM: V3 = [1.58, 1.28, 1.2];
/** Swing angle of the arm (rad): the nacelle, fixed to the arm's hinge block, yaws by the same angle. */
export const GANTRY_ANGLE = 0.5;
export const GANTRY_LIFT = 0.18;
export const GANTRY_SLIDE_X = 0.22;
/** The nacelle also telescopes aft through its saddle on rails (m). */
export const NAC_SLIDE_Z = 0.4;

/** Hull centreline x of the sidehull amidships. */
export const HULL_CX = 1.44;
