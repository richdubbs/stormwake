/**
 * PLACEHOLDER: replaced by the kowloon agent.
 *
 * Kowloon scenery modules in build order: the course's own modules (`mainModules`, owned by the scenery agent) and then
 * the modules of its hidden routes (./secrets, owned by the secrets agent). Gameplay-object visuals come from the shared
 * set in ../dynamic (theme 'industrial'); the terrain style is ./terrainStyle.
 */
import type { SceneryModule } from '../kit/types';
import { kowloonSecretModules } from './secrets';

const mainModules: SceneryModule[] = [];

export const kowloonModules: SceneryModule[] = [...mainModules, ...kowloonSecretModules];

export { kowloonTerrainStyle } from './terrainStyle';
