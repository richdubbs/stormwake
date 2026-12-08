/**
 * Per-craft livery design briefs consumed by liveryPainter.ts (spec section 5.1 "Visual Livery" column).
 *
 * How the painter interprets the optional knobs, per `kind` (all distances in metres, hull rest frame):
 *   racing : stripeWidth = bold flank / deck stripe width, stripeGap = gap between twin stripes and their pin
 *            lines, stripeAngleDeg = rake of the stripe tails and of the bow wedge cut.
 *   hazard : stripeWidth = width of ONE diagonal hazard bar, stripeAngleDeg = bar angle. An ODD `seed`
 *            switches the flank from "armour plate + chevrons" (Ironclad) to "maw teeth + gantry" (Kraken).
 *   swoosh : stripeWidth = peak thickness of the speed ribbons, stripeGap = gap between nested ribbons,
 *            stripeAngleDeg = rise of the ribbons from bow to stern.
 *   split  : stripeAngleDeg = angle of the diagonal colour split, stripeWidth = gold foil trim width.
 *   veins  : stripeWidth = glowing vein core width, stripeGap = facet cell size.
 *   chrome : stripeWidth = accent pin line width, stripeGap = spacing of the parallel pin lines.
 *   pearl  : stripeWidth = gold hair line width, stripeGap = spacing of the sweeping hair lines.
 *   scales : stripeWidth = scale diameter (m).
 * `vents` are [zFraction(0 bow..1 stern), y, slitCount, slitLength]; `numberAt.y` is the CENTRE of the number
 * and `size` the cap height; flank decals live in the topsides band y in about [-0.05, 0.66].
 */
import type { BoatId } from '../../core/types';
import type { LiveryStyle } from './liveryStyle';

export const LIVERY_STYLES: Readonly<Record<BoatId, LiveryStyle>> = {
  // 01 Pearl white, royal cobalt racing stripes, gold carbon trim. Clean, planted, "grand tourer" art.
  valkyrie: {
    kind: 'racing',
    numberAt: { z: 0.33, y: 0.3, size: 0.46 },
    deckNumber: { z: 0.25, size: 0.74 },
    vents: [[0.5, 0.3, 5, 0.62], [0.82, 0.44, 3, 0.36]],
    stencils: ['NO STEP', 'DANGER JET INTAKE', 'KEEP CLEAR', 'TOW EYE'],
    insignia: 'wing',
    stripeWidth: 0.2,
    stripeGap: 0.05,
    stripeAngleDeg: 24,
    waterlineY: -0.05,
    seed: 11,
  },
  // 02 Brushed gunmetal titanium plate, hazard safety-orange chevrons. Industrial, stencil-heavy.
  ironclad: {
    kind: 'hazard',
    numberAt: { z: 0.36, y: 0.32, size: 0.5 },
    deckNumber: { z: 0.27, size: 0.8 },
    vents: [[0.56, 0.34, 4, 0.5], [0.86, 0.3, 3, 0.4]],
    stencils: ['NO STEP', 'DANGER JET INTAKE', 'ARMOURED HULL', 'AEGIS RAM LOCK', 'HOT EXHAUST'],
    insignia: 'shield',
    stripeWidth: 0.16,
    stripeAngleDeg: 45,
    waterlineY: -0.05,
    seed: 20,
  },
  // 03 Sunset tangerine, pearl cream, matte carbon. Big sweeping speed ribbons.
  sunrunner: {
    kind: 'swoosh',
    numberAt: { z: 0.4, y: 0.27, size: 0.44 },
    deckNumber: { z: 0.22, size: 0.7 },
    vents: [[0.6, 0.38, 4, 0.5]],
    stencils: ['NO STEP', 'LIGHTWEIGHT CRAFT', 'AMBER CORE HOT', 'KEEP HANDS CLEAR'],
    insignia: 'wave',
    stripeWidth: 0.3,
    stripeGap: 0.04,
    stripeAngleDeg: 12,
    waterlineY: -0.04,
    seed: 33,
  },
  // 04 Electric emerald, raw weave carbon, neon-lime. Layered fish scales, gill slits at the bow.
  barracuda: {
    kind: 'scales',
    numberAt: { z: 0.3, y: 0.28, size: 0.46 },
    deckNumber: { z: 0.22, size: 0.76 },
    vents: [[0.42, 0.3, 5, 0.46], [0.74, 0.4, 3, 0.4]],
    stencils: ['NO STEP', 'DANGER RAMJET', 'CANARD HINGE', 'CARBON - DO NOT SAND'],
    insignia: 'bolt',
    stripeWidth: 0.17,
    waterlineY: -0.05,
    seed: 44,
  },
  // 05 Gloss crimson, liquid silver, gold foil heat-shields. Sharp diagonal split with foil panels.
  trident: {
    kind: 'split',
    numberAt: { z: 0.34, y: 0.3, size: 0.5 },
    deckNumber: { z: 0.24, size: 0.82 },
    vents: [[0.6, 0.38, 4, 0.5], [0.12, 0.3, 3, 0.4]],
    stencils: ['NO STEP', 'HEAT SHIELD - DO NOT TOUCH', 'TUNNEL INTAKE', 'PLASMA NOZZLE'],
    insignia: 'trident',
    stripeWidth: 0.07,
    stripeAngleDeg: 17,
    waterlineY: -0.06,
    seed: 55,
  },
  // 06 Matte stealth obsidian, glowing volcanic veins. Faceted radar panels, hex badge.
  corsair: {
    kind: 'veins',
    numberAt: { z: 0.36, y: 0.3, size: 0.46 },
    deckNumber: { z: 0.26, size: 0.74 },
    vents: [[0.52, 0.34, 6, 0.6], [0.84, 0.36, 4, 0.44]],
    stencils: ['NO STEP', 'RADAR ABSORBENT', 'DANGER THRUST VECTOR', 'STEALTH SKIN'],
    insignia: 'skull',
    stripeWidth: 0.026,
    stripeGap: 0.62,
    waterlineY: -0.05,
    seed: 66,
  },
  // 07 Liquid mirror chrome, cyan plasma conduits. Almost clear, hairline accents, tiny decals.
  spectre: {
    kind: 'chrome',
    numberAt: { z: 0.4, y: 0.28, size: 0.36 },
    deckNumber: { z: 0.3, size: 0.62 },
    vents: [[0.58, 0.33, 4, 0.5]],
    stencils: ['NO STEP', 'UNLIMITED CLASS', 'DANGER JET IRIS', 'PISTON STABILISER'],
    insignia: 'wing',
    stripeWidth: 0.018,
    stripeGap: 0.07,
    waterlineY: -0.04,
    seed: 77,
  },
  // 08 Iridescent violet-black, industrial hazard yellow. Maw teeth, nacelle gantry warnings.
  kraken: {
    kind: 'hazard',
    numberAt: { z: 0.34, y: 0.34, size: 0.52 },
    deckNumber: { z: 0.26, size: 0.84 },
    vents: [[0.5, 0.36, 5, 0.66], [0.8, 0.3, 4, 0.5]],
    stencils: ['NO STEP', 'DANGER TURBINE INTAKE', 'NACELLE GANTRY', 'AFTERBURNER ZONE', 'HEAVY LIFT POINT'],
    insignia: 'serpent',
    stripeWidth: 0.2,
    stripeAngleDeg: 60,
    waterlineY: -0.05,
    seed: 89,
  },
  // 09 Pearlescent white ceramic armour, radiant championship gold. Soft pearl panels, gold hair lines.
  phantom: {
    kind: 'pearl',
    numberAt: { z: 0.36, y: 0.3, size: 0.46 },
    deckNumber: { z: 0.26, size: 0.74 },
    vents: [[0.56, 0.32, 4, 0.52]],
    stencils: ['NO STEP', 'EXPERIMENTAL PROTOTYPE', 'FOIL RETRACT ZONE', 'CHAMPIONS ONLY'],
    insignia: 'crown',
    stripeWidth: 0.012,
    stripeGap: 0.05,
    waterlineY: -0.05,
    seed: 90,
  },
  // 10 Deep-water colours in long flowing ribbons that follow the wing, rows of gill slits, a manta-ray badge.
  manta: {
    kind: 'swoosh',
    numberAt: { z: 0.4, y: 0.24, size: 0.42 },
    deckNumber: { z: 0.2, size: 0.68 },
    vents: [[0.48, 0.24, 5, 0.42], [0.8, 0.3, 3, 0.34]],
    stencils: ['NO STEP', 'WINGTIP FOLD ZONE', 'DANGER JET INTAKE', 'LIFTING BODY'],
    insignia: 'manta',
    stripeWidth: 0.24,
    stripeGap: 0.07,
    stripeAngleDeg: 17,
    waterlineY: -0.05,
    seed: 101,
  },
};
