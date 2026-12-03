/**
 * The numbers every hidden-route scenery file of Kowloon shares: the BRIGHTNESS FLOOR of the interiors, the budget, the
 * registered repeating patterns and the one time-varying lamp. Tests read these constants, so the stated floor and the built
 * scenery cannot drift apart.
 *
 * THE RULES OF THE OWNER, kept here in one place:
 *  - Every route is bright: lit rails on both edges of the channel (cyan left, hot pink right, as on the main loop), lamp
 *    standards with real lights every LIGHT_SPACING_M, so no point of a route is farther than LIGHT_REACH_M from a lamp.
 *  - The boat stays readable: nothing stands in a channel (everything sits at the water edge or outside it, rails are
 *    RAIL_HEIGHT_M low), and no light is dimmer than FLOOR.lightCandela.
 *  - No overlay, no filter, no text: every thing here is world geometry or a light.
 *  - Nothing flashes: repeating things are registered with core/flashSafety (below); the only time-varying thing is the
 *    garage shutter lamp, which changes colour with its gate: twice per 9 s, far under LAMP_MAX_HZ.
 */
import { PATTERN_TRAVEL_MPS, registerPattern } from '../../../../core/flashSafety';

/**
 * Triangle budget of everything this folder builds, at every quality. It was 60 000 (30 percent of the course's first scenery
 * share). Raised to 75 000 by the art overhaul, which the owner asked for ("everything in these courses reviewed and
 * improved"): the inside of every hidden route was rebuilt from plain slabs into modelled places (the atrium's glazed roof
 * with its ribs and trusses, the dragon, shop fronts behind the glass, deck beams in the culvert and under the rails).
 * Raised to 80 000 by the art director's second review, which asked for modelled objects where flat shapes still read as
 * placeholders: the dragon's rounded fangs, brows, whiskers and snout, a real marquee over the mall's doors and a loading dock
 * (piers, fenders, a torn shutter) for the sealed bay at the monorail gap. Today ultra uses about 77 600 and low about 52 800;
 * the rest is headroom, not room to grow into. (The whole course stays inside its own budgets: tests/tracks-budget.)
 */
export const SECRET_TRIANGLE_BUDGET = 80000;
/** Draw budget: kit meshes (one per material chunk) plus the named props (a few meshes each). */
export const SECRET_PROP_MESH_BUDGET = 60;

/** The stated brightness floor. Emissive intensities are the kit's (1 = a plain lit surface, 3 = a bright neon tube). */
export const FLOOR = {
  /** The rails along both water edges of every route. */
  railIntensity: 2.4,
  /** Heads of lamp standards and the clue props. */
  lampIntensity: 2.8,
  /** Every real light a route registers is at least this bright (candela) and reaches at least LIGHT_REACH_M. */
  lightCandela: 340,
} as const;

/** A lamp standard (post, lit head and a real light) stands every this many metres along a route, alternating sides. */
export const LIGHT_SPACING_M = 40;
/** No point of a route is farther than this from one of its lights (the lights reach at least this far). */
export const LIGHT_REACH_M = 46;
/** Height of the real lights over the water, m, and how far in from the edge post they hang. */
export const LIGHT_HEIGHT_M = 6.5;
/** Rails: a lit line this high over the water at the channel's edge, m. */
export const RAIL_HEIGHT_M = 0.85;
/** Posts of the rails: spacing along the edge, m, and height, m. */
export const POST_SPACING_M = 12;
export const POST_HEIGHT_M = 1.9;

/**
 * Time rates in Hz. The shutter lamp follows the garage gate (period 9 s, so it changes twice per 9 s: 0.22 Hz); nothing else here
 * changes with time (the seal of the gap is drawn until the catastrophe has landed, once). Far under core/flashSafety LAMP_MAX_HZ (2.5).
 */
export const SECRET_RATES = {
  shutterLampHz: 2 / 9,
} as const;

/**
 * Registered patterns (core/flashSafety.registerPattern): a pattern is safe when its elements are tiny (area <= 0.02), faint
 * (contrast <= 0.095) or slow (125 m/s over its period <= 2.5 Hz). Rails are continuous lines (no alternation) and the posts
 * on them are tiny; the lamp standards are 40 m apart (3.1 Hz of passage) but tiny; the big theme pieces are 56 m or more apart.
 */
export const SECRET_PATTERNS = {
  railPosts: registerPattern({ name: 'kowloon:secret:railPosts', periodM: POST_SPACING_M, scrollMps: 0, contrast: 0.9, area: 0.004 }),
  lampStandards: registerPattern({ name: 'kowloon:secret:lampStandards', periodM: LIGHT_SPACING_M, scrollMps: 0, contrast: 0.9, area: 0.008 }),
  /** The mall's shop blocks (atrium.ts): one lit block per wall every 56 m, so 2.2 Hz of passage at the top speed. */
  frontage: registerPattern({ name: 'kowloon:secret:frontage', periodM: 56, scrollMps: 0, contrast: 0.9, area: 0.02 }),
  /** Lanterns strung over the alley and the culvert's neighbours: tiny, 14 m apart. */
  lanterns: registerPattern({ name: 'kowloon:secret:lanterns', periodM: 14, scrollMps: 0, contrast: 0.9, area: 0.004 }),
  /** Alley awnings: thin lit slabs 4.6 m long every 20 m, seen edge-on from the water. */
  awnings: registerPattern({ name: 'kowloon:secret:awnings', periodM: 20, scrollMps: 0, contrast: 0.9, area: 0.01 }),
  /** The lit scale rings of the dragon (atrium.ts): thin bands every 4 m along its body, tiny. */
  dragon: registerPattern({ name: 'kowloon:secret:dragon', periodM: 4, scrollMps: 0, contrast: 0.9, area: 0.006 }),
  /** Valves on the culvert's pipes: tiny, 18 m apart. */
  valves: registerPattern({ name: 'kowloon:secret:valves', periodM: 18, scrollMps: 0, contrast: 0.9, area: 0.006 }),
  /** Pillar bands of the car deck: a 0.22 m lit band on a pillar every 24 m. */
  deckPillars: registerPattern({ name: 'kowloon:secret:deckPillars', periodM: 24, scrollMps: 0, contrast: 0.9, area: 0.006 }),
  /** The shutter lamp pair, tiny; a TIME rate written as the distance a boat covers in one change (125 m/s over its rate). */
  shutterLamp: registerPattern({ name: 'kowloon:secret:shutterLamp', periodM: PATTERN_TRAVEL_MPS / SECRET_RATES.shutterLampHz, scrollMps: 0, contrast: 1, area: 0.01 }),
  /** The five amber lamps along the breach's header (gap.ts): tiny, 4.4 m apart. */
  breachLamps: registerPattern({ name: 'kowloon:secret:breachLamps', periodM: 4.4, scrollMps: 0, contrast: 0.9, area: 0.004 }),
  /** The amber lamps on the broken viaduct's girders: tiny, 30 m apart. */
  girders: registerPattern({ name: 'kowloon:secret:girders', periodM: 30, scrollMps: 0, contrast: 0.9, area: 0.004 }),
} as const;

/** Colours of the secrets: the same neon as the course (cyan left edge, hot pink right edge). */
export const PAL = {
  cyan: '#19e6ff',
  pink: '#ff2d95',
  amber: '#ffb23a',
  sodium: '#ffd38a',
  lantern: '#ff5a2a',
  green: '#47ff9e',
  violet: '#9b6bff',
  ice: '#d8f1ff',
  gold: '#ffd23a',
  blue: '#3a7bff',
} as const;

/** The colour of a route's edge: -1 left (cyan), +1 right (pink). */
export const sideColor = (side: -1 | 1): string => (side < 0 ? PAL.cyan : PAL.pink);
