/**
 * Terrain omit hook of the hidden routes of frostmaw (owned by the frostmaw secrets agent; STUB until it replaces this file).
 *
 * The generic channel terrain asks `omitRow(branch, s)` for every row it would build (see TerrainStyle.omitRow in
 * ../../terrain/styleTypes.ts). Return true for a row of a branch where the secrets agent builds its own thin decks or shells
 * (a route stacked over or under another channel) so the generic floor, wall and skirt are not built there. The scenery agent's
 * ../terrainStyle.ts delegates to this function, so the two agents never edit each other's files.
 */
export function frostmawSecretOmit(_branch: number, _s: number): boolean {
  return false;
}
