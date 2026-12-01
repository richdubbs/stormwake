/**
 * Synesthesia Rapids terrain style: an impossible river over a psychedelic sea.
 *
 *  - Sea level 0, no land fill and no island backdrop (the water system draws the sea).
 *  - 'hard' rows get a low smooth parapet that starts exactly at the channel edge (the tall tie-dye canyon,
 *    nave and launch scenery stand outside it, built by the sector modules); raised channels settle onto the
 *    seabed on its outer face.
 *  - 'soft' / 'open' rows shelve away under the sea.
 *  - No floor, wall or skirt at all over SYNESTHESIA_OMIT_RANGES (the floating sky river, the Whale Throat and
 *    the light-waterfall climb): skyRibbon.ts builds their underside deck.
 *  - The Kaleidoscope Vortex asks for a `custom` shell: vortex.ts draws the R40 tube.
 */
import { smoothstep } from '../../../core/math';
import { SYNESTHESIA_OMIT_RANGES, SYNESTHESIA_SECTORS } from '../../layouts/synesthesia';
import type {
  FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec,
} from '../terrain/styleTypes';
import { makeSpec } from '../terrain/styleTypes';

export const SYN_SEABED_Y = -14;
/** Crest of the parapet on 'hard' rows above the water at that edge (m). */
export const SYN_PARAPET_M = 3.2;

export function isOmittedRow(branch: number, s: number): boolean {
  for (const r of SYNESTHESIA_OMIT_RANGES) {
    if (r.branch === branch && s >= r.s0 && s <= r.s1) return true;
  }
  return false;
}

function inCathedral(mainS: number): boolean {
  const c = SYNESTHESIA_SECTORS.kaleidoscopeCathedral;
  return mainS >= c.s0 + 140 && mainS < c.s1 + 30;
}

function parapet(q: WallQuery): WallSpec {
  const material = inCathedral(q.mainS) ? 'marble' : 'darkConcrete';
  return makeSpec({
    type: 'rise', material, H: q.yEdge - q.cy + SYN_PARAPET_M, lean: 0.03, ledge: 0.15, rough: 0.1, uneven: 0.1,
    plateau: 1.5, fall: 12, fallDrop: 20, hill: 0,
  });
}

/** Water this far over the sea gets a submerged sill instead of a wide shelf, which would surface as a flat wing. */
const RAISED_Y = 3;

function shelf(q: WallQuery): WallSpec {
  if (q.cy > RAISED_Y) {
    return makeSpec({ type: 'ramp', material: 'darkConcrete', reach: 14, rampTo: 4, plateau: 0, fall: 40, fallDrop: 40, hill: 0 });
  }
  return makeSpec({ type: 'shelf', material: 'darkConcrete', H: SYN_SEABED_Y - q.cy, hill: 0, rough: 0.6, plateau: 30 });
}

export const synesthesiaTerrainStyle: TerrainStyle = {
  seaLevel: 0,
  seaSurface: 0,
  fill: false,

  land(): number {
    return SYN_SEABED_Y;
  },

  wall(q: WallQuery, out: WallBlend): void {
    out.a = parapet(q);
    out.b = shelf(q);
    out.mix = smoothstep(0.1, 0.9, q.soft);
  },

  floor(q: FloorQuery): FloorSpec {
    return {
      material: inCathedral(q.mainS) ? 'marble' : 'darkConcrete',
      edge: q.wall === 'hard' ? 0.62 : 0.9,
      ripple: 0.15,
    };
  },

  omitRow(branch: number, s: number): boolean {
    return isOmittedRow(branch, s);
  },

  stationBreaks(branch: number): readonly number[] {
    const out: number[] = [];
    for (const r of SYNESTHESIA_OMIT_RANGES) {
      if (r.branch !== branch) continue;
      out.push(r.s0);
      if (Number.isFinite(r.s1)) out.push(r.s1);
    }
    return out;
  },

  skips(): SkipRange[] {
    return [];
  },

  tunnel(): TunnelStyle {
    return {
      material: 'darkConcrete', floorMaterial: 'darkConcrete', spring: 0.5, rough: 0, shape: 'round', exterior: false,
      custom: true,
    };
  },

  skylights(): SkylightSpec[] {
    return [];
  },

  backdrop: { kind: 'ring', material: 'darkConcrete', accent: 'marble', minH: 0, maxH: 0, near: 0, far: 0, count: 0 },
};
