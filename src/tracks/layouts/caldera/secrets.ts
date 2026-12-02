/**
 * The facts of every hidden route of Caldera (see ../secretFacts.ts): how each is hidden, how a boat gets in, the lap on which the
 * event route opens, and the fair clue that stands at its entrance. Ids, names and branch numbers come from routes.ts, so a fact can
 * never drift from its branch; the clue props are scenery objects of scenery/caldera/secrets (their names START with `clue.prop`,
 * followed by a colon, and each stands within 30 m of the route's mouth; tests/caldera-secrets.test.ts checks that).
 */
import type { SecretFacts } from '../secretFacts';
import { CALDERA_ROUTE_BRANCH, CALDERA_ROUTE_DEFS, RIG_OPENS_LAP, type CalderaRouteKey } from './routes';

/** The name prefix of the clue object of each route. */
export const CALDERA_CLUE_PROP: Readonly<Record<CalderaRouteKey, string>> = {
  tube: 'magma-curtain',
  vent: 'steam-vent',
  ledge: 'geyser-ledge',
  rig: 'creaking-rig',
  obsidian: 'obsidian-slab',
};

const CLUE_TEXT: Readonly<Record<CalderaRouteKey, string>> = {
  tube:
    'A sheet of magma pours over a basalt mouth in the left wall at the start of the Cape Sweep: it is the only lit, moving face on that wall ' +
    'and it shows from far down the straight before.',
  vent:
    'A steam vent in the left wall of the first Bay straight breathes in and out every eight seconds; the gate behind it is open a little more ' +
    'than half of each breath, and its plume is lit from below by a glowing lip.',
  ledge:
    'A lit ridge ledge stands about eleven metres above the right bank of the Great Geyser straight with a white steam plume rising under it, ' +
    'and a stone kicker waits on the right edge of the water just before it.',
  rig:
    'A geothermal rig on the inner rim of the Whirlpool groans and leans on lap one and two; once it has gone into the caldera on lap two its ' +
    'toppled derrick lies from the rim across the left bank like a pier, with a lit hole behind it.',
  obsidian:
    'A glossy black slab sits in the right wall of the second Gauntlet terrace under a basalt arch, with a thin hairline of fire along its seam ' +
    'that is brighter than the rock around it.',
};

const ENTRY_LAP: Readonly<Partial<Record<CalderaRouteKey, number>>> = { rig: RIG_OPENS_LAP };

export const SECRET_FACTS: readonly SecretFacts[] = CALDERA_ROUTE_DEFS.map((d): SecretFacts => {
  const lap = ENTRY_LAP[d.key];
  return {
    branch: CALDERA_ROUTE_BRANCH[d.key],
    id: d.secretId,
    name: d.name,
    hiding: d.hiding,
    entry: d.entry,
    ...(lap !== undefined ? { lap } : {}),
    clue: { prop: CALDERA_CLUE_PROP[d.key], description: CLUE_TEXT[d.key] },
  };
});
