/**
 * CALDERA ABYSS scenery modules in build order: the course's own modules (`mainModules`, the caldera-scenery agent's) and then
 * the modules of its hidden routes (./secrets, the secrets agent's). Gameplay-object visuals come from the shared set in ../dynamic
 * (theme 'industrial'); the terrain style is ./terrainStyle.
 */
import type { SceneryModule } from '../kit/types';
import { markersModule } from './markers';
import { cavernModule } from './cavern';
import { geyserBayModule } from './geyserBay';
import { worldModule } from './world';
import { calderaSecretModules } from './secrets';

const mainModules: SceneryModule[] = [worldModule, markersModule, geyserBayModule, cavernModule];

export const calderaModules: SceneryModule[] = [...mainModules, ...calderaSecretModules];

export { calderaTerrainStyle } from './terrainStyle';
