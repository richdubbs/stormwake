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
import { FROST_ROUTE_BRANCH, frostRouteMarks } from '../../../layouts/frostmaw/routes';
import { VAULT_DECK_OVER_M } from './vault';

let vaultEnd = -1;

/** Route distance up to which the vault's rows are omitted: its mouth (where the centre crosses the wall) plus the deck's overhang. */
export function vaultOmitEnd(): number {
  if (vaultEnd < 0) {
    const mark = frostRouteMarks(buildFrostmawMain()).find((m) => m.key === 'vault');
    vaultEnd = (mark?.mouthS ?? 0) + VAULT_DECK_OVER_M;
  }
  return vaultEnd;
}

export function frostmawSecretOmit(branch: number, s: number): boolean {
  if (branch === FROST_ROUTE_BRANCH.flank) return true;
  if (branch === FROST_ROUTE_BRANCH.vault) return s <= vaultOmitEnd();
  return false;
}
