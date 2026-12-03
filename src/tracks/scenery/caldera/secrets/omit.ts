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
import { buildCalderaMain } from '../../../layouts/caldera/main';
import { CALDERA_ROUTE_BRANCH, CALDERA_ROUTE_DEFS, calderaRouteDoorways, calderaRouteGeo } from '../../../layouts/caldera/routes';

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
 * the terrain's). Read from the built routes, so it follows a retune.
 */
export function calderaSecretMouths(): readonly { readonly key: string; readonly s0: number; readonly s1: number; readonly side: -1 | 1 }[] {
  const main = buildCalderaMain();
  const doors = calderaRouteDoorways(main);
  const out: { key: string; s0: number; s1: number; side: -1 | 1 }[] = [];
  for (const def of CALDERA_ROUTE_DEFS) {
    if (def.key === 'ledge') continue;
    // the route's doorway window IS the cut (layouts/secretMouth.ts): the physics and the drawn gap cannot drift apart
    const d = doors[def.key];
    out.push({ key: def.key, s0: d.s0, s1: d.s1, side: def.side });
  }
  return out;
}
