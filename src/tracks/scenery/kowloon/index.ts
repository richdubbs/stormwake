/**
 * KOWLOON DELUGE scenery modules in build order, and the course's terrain style.
 *
 * The course's own modules (`mainModules`) come first, the hidden routes' modules (./secrets, owned by the secrets agent) last.
 * Gameplay-object visuals (gantry, checkpoints, ramps, boosters, pickups, obstacles) are the shared set in ../dynamic; the
 * terrain style is ./terrainStyle; the shared sky, water and weather are the app's.
 */
import type { SceneryModule } from '../kit/types';
import { buildKowloonEdges } from './edges';
import { buildKowloonBoulevard } from './boulevard';
import { buildKowloonConcourse } from './concourse';
import { buildKowloonEscalators } from './escalators';
import { buildKowloonCraneYard } from './craneYard';
import { buildKowloonHarbor } from './harbor';
import { buildKowloonMonorail } from './monorail';
import { buildKowloonSearchlights } from './searchlights';
import { buildKowloonMarket } from './market';
import { buildKowloonFacade } from './facade';
import { buildKowloonSkyline } from './skyline';
import { buildKowloonCurtainRigs } from './curtainRigs';
import { buildKowloonGround } from './ground';
import { buildKowloonFreighter } from './freighter';
import { buildKowloonViaduct } from './viaduct';
import { buildKowloonBasin } from './basin';
import { buildKowloonWaterfront } from './waterfront';
import { buildKowloonMouths } from './mouths';
import { buildKowloonCourt } from './court';
import { kowloonSecretModules } from './secrets';

const mainModules: SceneryModule[] = [buildKowloonEdges, buildKowloonFacade, buildKowloonSkyline, buildKowloonBoulevard, buildKowloonConcourse, buildKowloonEscalators, buildKowloonMarket, buildKowloonHarbor, buildKowloonCraneYard, buildKowloonMonorail, buildKowloonSearchlights, buildKowloonCurtainRigs, buildKowloonGround, buildKowloonFreighter, buildKowloonViaduct, buildKowloonBasin, buildKowloonWaterfront, buildKowloonMouths, buildKowloonCourt];

export const kowloonModules: SceneryModule[] = [...mainModules, ...kowloonSecretModules];

export { kowloonTerrainStyle } from './terrainStyle';
