/**
 * FROSTMAW FJORD scenery modules in build order: the course's own modules (`mainModules`) and then the modules of its hidden
 * routes (./secrets, owned by the secrets agent). Gameplay-object visuals (rocks, ramps, destructibles, curtains) come from the
 * shared set in ../dynamic; the terrain style is ./terrainStyle.
 *
 * Order matters in two places: the sky first (its lights are the course's dimmest), and the markers before the sectors so the
 * light pool's per-sector budget sees the lantern posts first.
 */
import type { SceneryModule } from '../kit/types';
import { frostmawSecretModules } from './secrets';
import { buildFrostmawCascade } from './cascade';
import { buildFrostmawCavern } from './cavern';
import { buildFrostmawFjord } from './fjord';
import { buildFrostmawGlacier } from './glacier';
import { buildFrostmawHarbor } from './harbor';
import { buildFrostmawMarkers } from './markers';
import { buildFrostmawSky } from './sky';
import { buildFrostmawStrait } from './strait';

const mainModules: SceneryModule[] = [buildFrostmawSky, buildFrostmawMarkers, buildFrostmawHarbor, buildFrostmawFjord, buildFrostmawStrait, buildFrostmawCavern, buildFrostmawGlacier, buildFrostmawCascade];

export const frostmawModules: SceneryModule[] = [...mainModules, ...frostmawSecretModules];

export { frostmawTerrainStyle } from './terrainStyle';
