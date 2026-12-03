/**
 * Terrain omit hook of the hidden routes of frostmaw (owned by the frostmaw secrets agent).
 *
 * The generic channel terrain asks `omitRow(branch, s)` for every row it would build (see TerrainStyle.omitRow in
 * ../../terrain/styleTypes.ts). True for a row of a branch where the secrets agent builds its own thin deck or shell, so the generic
 * floor, wall and skirt are not built there:
 *
 *  - THE VAULT's first rows (route distance 0 to the wall plus the deck's overhang): the ledge stands 18 m over the main's water, and
 *    a generic floor and wall under it would stand in the main's channel. vault.ts builds the ice-bridge deck there instead.
 *  - THE CALVING FLANK, every row: the route does not exist before the lap-2 calving, and a trench cut through the glacier would give
 *    it away; flank.ts builds the gorge (walls and floor) from its own meshes and shows them only once the ice has fallen.
 *
 * The scenery agent's ../terrainStyle.ts delegates to this function, so the two agents never edit each other's files.
 */
import { buildFrostmawMain } from '../../../layouts/frostmaw/main';
import { FROST_ROUTE_BRANCH, FROST_ROUTE_DEFS, frostRouteMarks, type FrostRouteMark } from '../../../layouts/frostmaw/routes';
import { VAULT_DECK_OVER_M } from './vault';

let marks: readonly FrostRouteMark[] | null = null;

/** The measured marks of the five routes (built once from the real main loop). */
function routeMarks(): readonly FrostRouteMark[] {
  return (marks ??= frostRouteMarks(buildFrostmawMain()));
}

let vaultEnd = -1;

/** Route distance up to which the vault's rows are omitted: its mouth (where the centre crosses the wall) plus the deck's overhang. */
export function vaultOmitEnd(): number {
  if (vaultEnd < 0) vaultEnd = (routeMarks().find((m) => m.key === 'vault')?.mouthS ?? 0) + VAULT_DECK_OVER_M;
  return vaultEnd;
}

export function frostmawSecretOmit(branch: number, s: number): boolean {
  if (branch === FROST_ROUTE_BRANCH.flank) return true;
  if (branch === FROST_ROUTE_BRANCH.vault) return s <= vaultOmitEnd();
  return false;
}

/**
 * Doorway mouths the generic terrain must leave open in the main's walls: the main-loop distance range and side of the mouth of
 * every LEVEL route (lock, flank, crevasse, veil: the Ice-Bridge Vault enters by a jump from a ramp, 18 m over the water, and has
 * no doorway to cut). The scenery agent's terrain style cuts its wall skips with these (a doorway is a window in the wall: the rock
 * round it is the terrain's). `s0..s1` IS the route's doorway window (layouts/secretMouth.ts: the physics window and the drawn gap are one range, 30 m either side of where the route's centre line crosses the wall). Read from the built routes, so it
 * follows a retune. The Calving Flank is listed too: its window exists for the physics whenever the ice has fallen, and the gorge
 * behind it is hidden until then (flank.ts), so a cut there shows nothing but the glacier's own ice before the calving.
 */
export function frostmawSecretMouths(): readonly { readonly key: string; readonly s0: number; readonly s1: number; readonly side: -1 | 1 }[] {
  const out: { key: string; s0: number; s1: number; side: -1 | 1 }[] = [];
  for (const def of FROST_ROUTE_DEFS) {
    if (def.entry !== 'level') continue;
    const mark = routeMarks().find((m) => m.key === def.key);
    if (!mark) continue;
    out.push({ key: def.key, s0: mark.doorway.s0, s1: mark.doorway.s1, side: def.side });
  }
  return out;
}
