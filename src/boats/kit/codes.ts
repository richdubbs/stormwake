/**
 * Per-vertex material sub-codes (`aCode` attribute). The shader in materials/boatMaterials.ts switches
 * on these, which is how a whole craft stays at 5 draw calls (one merged mesh per material group).
 */

/** Material groups = draw calls. */
export type MatGroup = 'paint' | 'trim' | 'glass' | 'emissive' | 'plume';
export const MAT_GROUPS: readonly MatGroup[] = ['paint', 'trim', 'glass', 'emissive', 'plume'];

/** paint group: clearcoat body paint. */
export const PaintCode = {
  /** Livery decal atlas (stripes, numbers, vents, stencils, insignia) over the primary colour. */
  LIVERY: 0,
  PRIMARY: 1,
  SECONDARY: 2,
  ACCENT: 3,
  /** Flat glow-colour painted panel (no emission); for tinted trim pieces. */
  GLOW: 4,
} as const;

/** trim group: technical materials. */
export const TrimCode = {
  CARBON: 0,        // twill carbon weave under lacquer
  TITANIUM: 1,      // brushed titanium
  CHROME: 2,        // mirror chrome
  MATTE: 3,         // matte black rubber / anodised
  GOLD: 4,          // gold foil / brass
  SUIT: 5,          // pilot race suit (fabric)
  HELMET: 6,        // pilot helmet gloss (livery accent colour)
  HAZARD: 7,        // yellow / black hazard chevrons
  GUNMETAL: 8,      // dark gunmetal painted steel
  VISOR: 9,         // pilot visor: black mirror
  WARM_STEEL: 10,   // burnt / heat-tinted steel for nozzles and exhaust
} as const;

/** emissive group. `aAux` = (idle, peak) HDR levels for RAMP, (segmentIndex, 0) for LED. */
export const EmissiveCode = {
  /** Energy conduit / glowing intake: ramps idle -> peak with the morph. Default idle 0.2, peak 4.5. */
  RAMP: 0,
  /** One of the 12 transom boost-bar LED segments; aux.x = segment index 0..11. */
  LED: 1,
  /** Dashboard screens (always on, soft). */
  DASH: 2,
  /** White-hot core (nozzle throat); brightens with throttle. */
  HOT: 3,
  /** Always-on accent light (position lights, canopy edge strip). aux.x = level. */
  STEADY: 4,
} as const;

/** plume group layers. */
export const PlumeCode = { CORE: 0, MID: 1, OUTER: 2, RING: 3 } as const;

export const LED_SEGMENTS = 12;
export const CONDUIT_IDLE = 0.2;
export const CONDUIT_PEAK = 4.5;
