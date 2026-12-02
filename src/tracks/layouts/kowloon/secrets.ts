/**
 * The facts of every hidden route of Kowloon Deluge (see ../secretFacts.ts): what hides each one, how a boat gets in, on which
 * lap it opens and what a player can see of it from the main loop. The ids, names and branch numbers equal the branches built in
 * ./routes.ts (tests/kowloon-secrets.test.ts checks both ways); the clue props are built by scenery/kowloon/secrets and carry the
 * name prefix given here (`<prop>:...`).
 *
 *   branch 1  atrium-skylight  jump   a vault off a tilted off-ramp, through the shattering glass into the flooded mall
 *   branch 2  rain-culvert     curtain a veil of falling water over a storm-drain mouth in the station hall's left wall
 *   branch 3  market-alley     panel   a cracked stall front on the alley's left bank, smashed to reach the back lane
 *   branch 4  garage-shutter   timed   a roll-down shutter on the car deck, open five seconds of every nine
 *   branch 5  monorail-gap     event   the breach the monorail's fall tears in the canal wall (lap 3 only)
 */
import { KOWLOON_ROUTE_BRANCH } from './routes';
import type { SecretFacts } from '../secretFacts';

export const SECRET_FACTS: readonly SecretFacts[] = [
  {
    branch: KOWLOON_ROUTE_BRANCH.atrium,
    id: 'atrium-skylight',
    name: 'Shopping Atrium Skylight',
    hiding: 'jump',
    entry: 'jump',
    clue: {
      prop: 'kowloon-clue-skylight',
      description: 'A big lit glass skylight glows cyan on a roof deck just off the right of the highway, with a row of lamp posts running from a tilted off-ramp up to its edge.',
    },
  },
  {
    branch: KOWLOON_ROUTE_BRANCH.culvert,
    id: 'rain-culvert',
    name: 'Rain-Curtain Culvert',
    hiding: 'curtain',
    entry: 'level',
    clue: {
      prop: 'kowloon-clue-raincurtain',
      description: 'A bright arch with a drain grate over it stands in the tiled left wall of the station hall, a veil of falling water filling the opening.',
    },
  },
  {
    branch: KOWLOON_ROUTE_BRANCH.alley,
    id: 'market-alley',
    name: 'Market-Stall Alley',
    hiding: 'panel',
    entry: 'level',
    clue: {
      prop: 'kowloon-clue-stallseam',
      description: 'One stall front on the left bank of the market alley has a jagged amber crack lit through it and a cluster of green lanterns that no other stall has.',
    },
  },
  {
    branch: KOWLOON_ROUTE_BRANCH.garage,
    id: 'garage-shutter',
    name: 'Garage Shutter',
    hiding: 'timed',
    entry: 'level',
    clue: {
      prop: 'kowloon-clue-shutter',
      description: 'A tall lamp mast beside a lit loading bay in the car deck wall shows green while the shutter is up and amber while it is down.',
    },
  },
  {
    branch: KOWLOON_ROUTE_BRANCH.gap,
    id: 'monorail-gap',
    name: 'Monorail Collapse Gap',
    hiding: 'event',
    entry: 'level',
    lap: 3,
    clue: {
      prop: 'kowloon-clue-gapbreach',
      description: 'A sealed service bay in the left wall of the monorail canal is framed by amber lamps and torn cable ends, right under the monorail span that fails on the last lap.',
    },
  },
];
