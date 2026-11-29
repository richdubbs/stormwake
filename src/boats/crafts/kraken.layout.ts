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
export const Z_FAN = -0.72;
/** Radius of the intake mouth / fan duct. */
export const R_MOUTH = 0.52;

/** Gantry: vertical hinge column on the hull deck (x, z used) and the hinge block on the nacelle flank. */
export const HS: V3 = [1.8, 0.86, -0.95];
export const PM: V3 = [1.58, 1.28, 1.2];
/** Swing angle of the arm (rad) and the extra relative nacelle yaw; net deployed yaw = GANTRY_ANGLE + NAC_REL. */
export const GANTRY_ANGLE = 0.62;
export const NAC_REL = -0.08;
export const GANTRY_LIFT = 0.18;
export const GANTRY_SLIDE_X = 0.2;
/** Aft collar lug on the nacelle that the brace link grabs (rest). */
export const B0: V3 = [NX + 0.45, 1.2, 2.55];

/** Hull centreline x of the sidehull amidships. */
export const HULL_CX = 1.44;
