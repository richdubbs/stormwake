/**
 * Terrain hooks of the hidden routes of kowloon (owned by the kowloon secrets agent).
 *
 * The generic channel terrain asks `omitRow(branch, s)` for every row it would build (see TerrainStyle.omitRow in
 * ../../terrain/styleTypes.ts); true leaves the generic floor, wall and skirt out of that row. The scenery agent's ../terrainStyle.ts
 * delegates to the functions here, so the two agents never edit each other's files.
 *
 * `kowloonSecretOmit`: false everywhere. The four level routes lie beside the main channel and the atrium's deck is an ordinary
 * channel whose rows the generic terrain builds, so no row of any route is left out.
 *
 * `kowloonSecretMouths`: the places where a route's water crosses the main loop's wall. The doorway is a physics window in that wall,
 * so the terrain style must cut its wall skip there too, or the route would open into solid rock.
 */
import { buildKowloonMain } from '../../../layouts/kowloon/main';
import { MOUTH_REACH_M as MOUTH_REACH } from '../../../layouts/secretMouth';
import { KOWLOON_ROUTE_DEFS, kowloonRouteMarks } from '../../../layouts/kowloon/routes';

export function kowloonSecretOmit(_branch: number, _s: number): boolean {
  return false;
}

/** Half length of the stretch of the main loop's wall a mouth cuts, m on either side of where the route's centre line crosses it. */
export const MOUTH_REACH_M = MOUTH_REACH;

export interface SecretMouth {
  readonly key: string;
  /** Main-loop distance range of the wall the terrain leaves open (the mouth plus and minus MOUTH_REACH_M). */
  readonly s0: number;
  readonly s1: number;
  /** Side of the main loop the wall is on: -1 left, +1 right. */
  readonly side: -1 | 1;
}

let cached: readonly SecretMouth[] | null = null;

/**
 * The doorway mouths of every level route, in the main loop's distance and side. The atrium (a jump route: its way in is a ramp
 * and a deck over the main loop, not a hole in the wall) has none. Read from the built routes, so it follows a retune.
 */
export function kowloonSecretMouths(): readonly SecretMouth[] {
  if (cached) return cached;
  const main = buildKowloonMain();
  const out: SecretMouth[] = [];
  for (const mark of kowloonRouteMarks(main)) {
    const def = KOWLOON_ROUTE_DEFS.find((d) => d.key === mark.key)!;
    if (def.mouth === 'jump') continue;
    // the route's doorway window IS the cut (layouts/secretMouth.ts): the physics and the drawn gap cannot drift apart
    out.push({ key: mark.key, s0: mark.doorway.s0, s1: mark.doorway.s1, side: def.side });
  }
  cached = out;
  return out;
}
