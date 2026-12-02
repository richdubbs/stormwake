/**
 * Scenery modules of the hidden routes of Caldera (the clues at the entrances and the rooms behind them). Owned by the secrets agent;
 * ../index.ts appends them to the course's modules.
 *
 * ONE module reads the routes out of the layout by their secret ids (plan.ts), then each route's builder dresses its own: the clue at
 * the entrance (a named object `<prop>:<what>` in the scene root, the prop names of layouts/caldera/secrets.ts) and the lit interior (edge
 * posts on both water edges, magma lamps). Everything is world geometry or a light: no screen overlay, no filter, no text, and nothing
 * that flashes (kit.ts states the rules and the brightness floor). A layout without the routes (a stand-in) gets nothing.
 */
import type { SceneryModule } from '../../kit/types';
import { buildLedge } from './ledge';
import { buildObsidian } from './obsidian';
import { secretSites, type SecretSite } from './plan';
import { buildRig } from './rig';
import { buildTube } from './tube';
import { buildVent } from './vent';

const BUILDERS: Readonly<Record<SecretSite['key'], (ctx: Parameters<SceneryModule>[0], site: SecretSite) => void>> = {
  tube: buildTube,
  vent: buildVent,
  ledge: buildLedge,
  rig: buildRig,
  obsidian: buildObsidian,
};

export const buildCalderaSecrets: SceneryModule = (ctx) => {
  for (const site of secretSites(ctx.layout, ctx.spline)) BUILDERS[site.key](ctx, site);
};

export const calderaSecretModules: SceneryModule[] = [buildCalderaSecrets];

export { calderaSecretOmit } from './omit';
