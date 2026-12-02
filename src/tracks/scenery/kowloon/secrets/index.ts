/**
 * Scenery modules of the hidden routes of Kowloon Deluge (the clues at the entrances and the rooms behind them). Owned by the
 * secrets agent; ../index.ts appends them to the course's modules.
 *
 *   rails.ts    lit rails, posts and lamp standards with real lights on every route (the brightness floor, patterns.ts FLOOR)
 *   atrium.ts   the skylight clue, the flooded mall and its neon dragon, the foyer frame
 *   culvert.ts  the rain arch clue, the penstock pipes
 *   alley.ts    the lit crack and green lanterns clue, the back lane's lantern strings and awnings
 *   garage.ts   the signal mast clue that follows the shutter, the bay frame, the car deck pillars
 *   gap.ts      the sealed service bay clue, the broken viaduct girders
 *
 * Every module builds nothing when its route is not in the layout (a stand-in layout without the routes stays valid). No overlay,
 * no filter, no text; everything is world geometry or a light; nothing flashes (patterns.ts registers every repeating thing).
 */
import type { SceneryModule } from '../../kit/types';
import { buildAlley } from './alley';
import { buildAtrium } from './atrium';
import { buildCulvert } from './culvert';
import { buildGap } from './gap';
import { buildGarage } from './garage';
import { buildSecretRails } from './rails';

export const kowloonSecretModules: SceneryModule[] = [buildSecretRails, buildAtrium, buildCulvert, buildAlley, buildGarage, buildGap];

export { SECRET_PATTERNS, SECRET_RATES, SECRET_TRIANGLE_BUDGET, FLOOR as SECRET_BRIGHTNESS_FLOOR } from './patterns';
