/**
 * Terrain omit hook of the hidden routes of Caldera (owned by the caldera secrets agent).
 *
 * The generic channel terrain asks `omitRow(branch, s)` for every row it would build (see TerrainStyle.omitRow in
 * ../../terrain/styleTypes.ts); true leaves the generic floor, wall and skirt out of that row. The scenery agent's ../terrainStyle.ts
 * delegates to this function, so the two agents never edit each other's files.
 *
 * Only the Geyser Ledge stacks over another channel: for its first rows (route distance 0 to `ledgeShelfEnd`, where its strip lies
 * over the main's own water, 11 m up) the secrets scenery builds a thin shelf with an underside and two lips (ledge.ts), so the generic
 * walls and skirt, which would reach down through the main's water, are left out there. Every other route lies beside the main
 * channel with no stack, and the generic terrain builds it all.
 */
import { createTrackSample } from '../../../../core/types';
import { buildCalderaMain } from '../../../layouts/caldera/main';
import { TrackSpline } from '../../../TrackSpline';
import { buildRoutes, CALDERA_ROUTE_BRANCH, CALDERA_ROUTE_DEFS, calderaRouteGeo } from '../../../layouts/caldera/routes';

let shelfEnd = -1;

/** Route distance up to which the Geyser Ledge's rows are the secrets scenery's own (measured on the built routes, once). */
export function ledgeShelfEnd(): number {
  if (shelfEnd < 0) shelfEnd = Math.max(30, calderaRouteGeo(buildCalderaMain()).ledge.clearS0);
  return shelfEnd;
}

export function calderaSecretOmit(branch: number, s: number): boolean {
  return branch === CALDERA_ROUTE_BRANCH.ledge && s < ledgeShelfEnd();
}

/**
 * Doorway mouths the generic terrain must leave open in the main's walls: the main-loop distance range and side of each level route's
 * mouth, for the scenery agent's terrain style to cut its wall skips with (the doorway is a window in the wall: the rock round it is
 * the terrain's). Read from the built routes, so it follows a retune. `core0..core1` is the 60 m the opening itself stands in; the cut
 * (`s0..s1`) starts earlier where the route's water already cuts into the wall before that, or a hole is left beside the doorway.
 */
export function calderaSecretMouths(): readonly Mouth[] {
  return (mouths ??= measureMouths());
}

type Mouth = { readonly key: string; readonly s0: number; readonly s1: number; readonly side: -1 | 1; readonly core0: number; readonly core1: number };
let mouths: readonly Mouth[] | null = null;

/** Behind the opening a route runs on close beside the wall, and the terrain leaves the wall out there too: how far, up to 30 m on. */
function stillBeside(spline: TrackSpline, route: number, from: number): number {
  const p = createTrackSample();
  const q = createTrackSample();
  const along: Array<[number, number, number]> = [];
  for (let r = 0; r < Math.min(220, spline.length(route)); r += 2) {
    spline.sampleAt(route, r, 0, q);
    along.push([q.cx, q.cz, q.halfWidth]);
  }
  let reach = from;
  for (let s = from; s <= from + 30; s += 2) {
    spline.sampleAt(0, s, 0, p);
    for (const [x, z, w] of along) {
      if (Math.abs((x - p.cx) * p.tx + (z - p.cz) * p.tz) > 2) continue;
      if (Math.abs((x - p.cx) * p.rx + (z - p.cz) * p.rz) - p.halfWidth - w < 14) { reach = Math.min(from + 30, s + 6); break; }
    }
  }
  return reach;
}

function measureMouths(): readonly Mouth[] {
  const main = buildCalderaMain();
  const geo = calderaRouteGeo(main);
  const { branches } = buildRoutes({ main, rampBase: 0, catastropheIds: [] });
  const spline = new TrackSpline([main, ...branches]);
  const out: Mouth[] = [];
  for (const def of CALDERA_ROUTE_DEFS) {
    if (def.key === 'ledge') continue;
    const g = geo[def.key];
    const core0 = Math.floor(g.mouthMainS - 30);
    const core1 = Math.ceil(g.mouthMainS + 30);
    // the layout's doorway window opens 30 m before the route's footprint first meets the wall: the terrain culls it from there
    const meets = branches[CALDERA_ROUTE_BRANCH[def.key] - 1]!.doorway!.s0 + 25;
    // past the rig's opening the wall stays breached: the leaning derrick that gives that route away stands in the breach (./rig.ts)
    const s1 = def.key === 'rig' ? core1 - 4 : stillBeside(spline, CALDERA_ROUTE_BRANCH[def.key], core1);
    out.push({ key: def.key, s0: Math.min(core0, meets), s1, side: def.side, core0, core1 });
  }
  return out;
}
