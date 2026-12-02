/**
 * Synesthesia Rapids terrain style: an impossible river over a psychedelic sea.
 *
 *  - Sea level 0, no land fill and no island backdrop (the water system draws the sea).
 *  - 'hard' rows get a low smooth parapet that starts exactly at the channel edge (the tall tie-dye canyon,
 *    nave and launch scenery stand outside it, built by the sector modules); raised channels settle onto the
 *    seabed on its outer face.
 *  - 'soft' / 'open' rows shelve away under the sea.
 *  - No floor, wall or skirt at all over SYNESTHESIA_OMIT_RANGES (the climbing and floating stretches of the lap and the
 *    airborne hidden routes): skyRibbon.ts builds their underside deck, a thin slab under the water. That includes the
 *    upper channel of the two places where the lap passes over itself 21 and 23 m above its own half-pipe and tower foot:
 *    a generic floor 12 m under such water would hang 9 m over the channel below. Those stretches are checked against the
 *    omit ranges (stackDeckRows).
 *  - The ranges of a hidden route are KEYED BY ROUTE, not by branch number: each carries the key of its route
 *    (SynesthesiaOmitRange.route), and the branch is found by that route's secret id in the layout the terrain is built
 *    for (prepare), so reordering or inserting a branch moves the omit with its route instead of onto a stranger.
 *  - The Kaleidoscope Vortex asks for a `custom` shell: vortex.ts draws the R40 tube.
 */
import { smoothstep } from '../../../core/math';
import type { TrackLayout } from '../../../core/types';
import { RIDE_STACKS } from '../../layouts/ride/landmarks';
import { RIDE_ROUTE_BRANCH, RIDE_ROUTE_DEFS, type RideRouteKey } from '../../layouts/ride/routes';
import { SYNESTHESIA_OMIT_RANGES, SYNESTHESIA_SECTORS, type SynesthesiaOmitRange } from '../../layouts/synesthesia';
import type { TrackSpline } from '../../TrackSpline';
import type {
  FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec,
} from '../terrain/styleTypes';
import { makeSpec } from '../terrain/styleTypes';

export const SYN_SEABED_Y = -14;
/** Crest of the parapet on 'hard' rows above the water at that edge (m). */
export const SYN_PARAPET_M = 3.2;

// ───────────────────────────── omit ranges, keyed by route ─────────────────────────────

/** One stretch where nothing of the generic terrain is built, on a resolved branch index. */
export interface OmitStretch { readonly branch: number; readonly s0: number; readonly s1: number; readonly route?: RideRouteKey }

const SECRET_ID_OF: Readonly<Record<string, string>> = Object.fromEntries(RIDE_ROUTE_DEFS.map((d) => [d.key, d.secretId]));

/**
 * The omit ranges of `layout` with every route range on the branch that carries that route: found by its secret id in
 * `layout.branches`, so it follows the route wherever the layout put it. Without a layout (a bare call from a module or a
 * test before the terrain was built) the route table of the ride is used (RIDE_ROUTE_BRANCH), which the assembler builds
 * the layout from. A range whose route the layout does not have is dropped: there is nothing there to leave open.
 */
export function resolveOmitRanges(
  layout?: Pick<TrackLayout, 'branches'>, ranges: readonly SynesthesiaOmitRange[] = SYNESTHESIA_OMIT_RANGES,
): OmitStretch[] {
  const out: OmitStretch[] = [];
  for (const r of ranges) {
    if (r.route === undefined) {
      out.push({ branch: r.branch, s0: r.s0, s1: r.s1 });
      continue;
    }
    const key = r.route as RideRouteKey;
    const branch = layout
      ? layout.branches.findIndex((b) => b.secret?.id === SECRET_ID_OF[key])
      : RIDE_ROUTE_BRANCH[key] ?? -1;
    if (branch >= 0) out.push({ branch, s0: r.s0, s1: r.s1, route: key });
  }
  return out;
}

let omitted: readonly OmitStretch[] = resolveOmitRanges();

/** True where the generic terrain builds nothing: row `s` of branch `branch` (the layout's branch numbers). */
export function isOmittedRow(branch: number, s: number): boolean {
  for (const r of omitted) {
    if (r.branch === branch && s >= r.s0 && s <= r.s1) return true;
  }
  return false;
}

/** The branch the omit ranges of route `key` sit on right now (-1 when the layout has none of it). */
export function omittedBranchOf(key: RideRouteKey): number {
  return omitted.find((r) => r.route === key)?.branch ?? -1;
}

/**
 * The stretches of the lap that pass over another stretch of it close enough (under CLEAR_H + 2 m) that the water of the
 * upper one needs a thin deck, not a generic floor: the corkscrew over the half-pipe (21.1 m) and the nave over the foot of
 * the Bell Tower (22.6 m). The skyOverLagoon crossing is 51 m up and keeps no excuse.
 */
export function stackDeckRanges(): ReadonlyArray<{ id: string; s0: number; s1: number; gap: number }> {
  return RIDE_STACKS.filter((k) => k.gap < 26).map((k) => ({ id: k.id, s0: k.upper[0], s1: k.upper[1], gap: k.gap }));
}

/** Rows (every `step` m) of those upper stretches that the terrain would still build over: empty when the omit covers them all. */
export function stackDeckRows(step = 10): number[] {
  const open: number[] = [];
  for (const k of stackDeckRanges()) {
    for (let s = k.s0; s <= k.s1; s += step) if (!isOmittedRow(0, s)) open.push(s);
  }
  return open;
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

  /** Once per terrain build: put every route's omit ranges on the branch that carries that route in THIS layout. */
  prepare(layout: TrackLayout, _spline: TrackSpline): void {
    omitted = resolveOmitRanges(layout);
  },

  omitRow(branch: number, s: number): boolean {
    return isOmittedRow(branch, s);
  },

  stationBreaks(branch: number): readonly number[] {
    const out: number[] = [];
    for (const r of omitted) {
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
