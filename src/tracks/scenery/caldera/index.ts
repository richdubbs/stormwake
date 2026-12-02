/**
 * PLACEHOLDER: replaced by the caldera agent.
 *
 * Caldera scenery modules in build order: the course's own modules (`mainModules`, owned by the scenery agent) and then
 * the modules of its hidden routes (./secrets, owned by the secrets agent). Gameplay-object visuals come from the shared
 * set in ../dynamic (theme 'industrial'); the terrain style is ./terrainStyle.
 */
import type { SceneryModule } from '../kit/types';
import { calderaSecretModules } from './secrets';

const mainModules: SceneryModule[] = [];

export const calderaModules: SceneryModule[] = [...mainModules, ...calderaSecretModules];

export { calderaTerrainStyle } from './terrainStyle';
