/**
 * Grotto Vault: the MAIN channel footprint as a query, so facade rock never stands in water a boat can drive on.
 *
 * Everything is derived at build time from the layout (main branch frames every 2 m around the mouth and the chute), so a
 * retuned reef ramp or a shifted branch only changes the answers, never this file. A point is "in the main water" when
 * its lateral offset from the nearest main station is within that station's half width.
 *
 * RULE enforced by grottoMouth / grottoChute (and by tests/tracks-solaris-grotto.test.ts): inside the main footprint
 * nothing solid of this module rises more than `FLOOR_MAX` above the water, except where it hovers at least `HOVER_MIN`
 * above it (an overhang boats pass under). The generic cave shell, the 25 m curtain and the reef ramp are not ours.
 */
import { createTrackSample } from '../../../core/types';
import type { BuildContext } from '../kit/types';

/** Highest a solid may rise above the main water inside the footprint (m). */
export const FLOOR_MAX = 0.25;
/** Lowest an overhanging solid may hang above the main water inside the footprint (m): the brief's 6 m boat clearance. */
export const HOVER_MIN = 6.0;

export interface MainSpot {
  /** Lateral offset from the nearest main station (+ right of travel), half width there, water height, distance (m). */
  u: number;
  hw: number;
  water: number;
  dist: number;
}

export interface MainField {
  /** Nearest main station within 70 m, else null. */
  at(x: number, z: number, out?: MainSpot): MainSpot | null;
  /** Metres by which (x, z) is OUTSIDE the main water (negative = inside by that much); +Infinity when far from the main line. */
  beyond(x: number, z: number): number;
  /** True when a footprint of radius r around (x, z) is entirely outside the main water (+ margin). */
  clear(x: number, z: number, r: number, margin?: number): boolean;
}

const _s = createTrackSample();

/** Main stations over the listed main-distance windows, 2 m apart. */
export function createMainField(ctx: BuildContext, windows: ReadonlyArray<readonly [number, number]>): MainField {
  const cx: number[] = [];
  const cz: number[] = [];
  const rx: number[] = [];
  const rz: number[] = [];
  const hw: number[] = [];
  const wy: number[] = [];
  for (const [a, b] of windows) {
    for (let s = a; s <= b; s += 2) {
      ctx.spline.sampleAt(0, s, 0, _s);
      cx.push(_s.cx); cz.push(_s.cz); rx.push(_s.rx); rz.push(_s.rz); hw.push(_s.halfWidth); wy.push(_s.y);
    }
  }
  const n = cx.length;
  const spot: MainSpot = { u: 0, hw: 0, water: 0, dist: 0 };
  const at = (x: number, z: number, out: MainSpot = spot): MainSpot | null => {
    let bi = -1;
    let bd = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = x - cx[i]!;
      const dz = z - cz[i]!;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; bi = i; }
    }
    if (bi < 0 || bd > 70 * 70) return null;
    out.u = (x - cx[bi]!) * rx[bi]! + (z - cz[bi]!) * rz[bi]!;
    out.hw = hw[bi]!;
    out.water = wy[bi]!;
    out.dist = Math.sqrt(bd);
    return out;
  };
  return {
    at,
    beyond(x, z) {
      const m = at(x, z);
      return m ? Math.abs(m.u) - m.hw : Infinity;
    },
    clear(x, z, r, margin = 0.4) {
      const m = at(x, z);
      return !m || Math.abs(m.u) - m.hw > r + margin;
    },
  };
}
