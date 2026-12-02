/**
 * The facts of every hidden route of Frostmaw (see ../secretFacts.ts): one per route of routes.ts, five in all, four kinds of hiding
 * (timed, event, panel, jump, curtain). The test bar (tests/support/rideBar.ts) counts them; the discovery callout shows `name`; the
 * save keeps `id`; `clue.prop` is the name prefix of the scenery object that shows the clue (src/tracks/scenery/frostmaw/secrets).
 *
 * Pure data: the branch, id and name come from routes.ts (FROST_ROUTE_DEFS, FROST_ROUTE_BRANCH), so they cannot drift from the layout.
 */
import type { SecretFacts } from '../secretFacts';
import { FROST_ROUTE_BRANCH, FROST_ROUTE_DEFS, type FrostRouteKey } from './routes';

/** What a player sees at each entrance, by route. */
const CLUES: Readonly<Record<FrostRouteKey, { prop: string; description: string }>> = {
  lock: {
    prop: 'frost:lock:lamps',
    description: 'Two tall amber lock lamps stand on the harbor mole either side of a cut in the right bank, with a stone floodgate between them that swings open and shut.',
  },
  flank: {
    prop: 'frost:flank:crack',
    description: 'A thin blue crack glows up the face of the glacier beside the right bank, with steam rising out of it; after the lap-2 calving a bright ice channel lies open there.',
  },
  crevasse: {
    prop: 'frost:crevasse:seam',
    description: 'The ice wall on the right bank after the icebreaker is webbed with glowing blue cracks and lit from behind: a false wall that any hull breaks.',
  },
  vault: {
    prop: 'frost:vault:plume',
    description: 'A tall plume of steam rises over the left wall of the bay, high above the water, where a lit ledge hangs 18 m up: reach it with the ramp and a Surge Vault.',
  },
  veil: {
    prop: 'frost:veil:frame',
    description: 'An arch of pale ice frames a sheet of meltwater falling over a cave on the right bank, with white spray at its foot and a cyan glow behind it.',
  },
};

export const SECRET_FACTS: readonly SecretFacts[] = FROST_ROUTE_DEFS.map((def): SecretFacts => ({
  branch: FROST_ROUTE_BRANCH[def.key],
  id: def.secretId,
  name: def.name,
  hiding: def.hiding,
  entry: def.entry,
  ...(def.key === 'flank' ? { lap: 2 } : {}),
  clue: CLUES[def.key],
}));
