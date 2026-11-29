/** How each MaterialKind is assembled from the baked texture sets. */
import type { MaterialKind } from '../../core/contracts';
import type { SetName } from './sets';

export type KindSpecial = 'none' | 'moss' | 'paint' | 'hazard' | 'brass';
export type ShadingModel = 'standard' | 'physical';

/** An albedo multiplier (linear RGB) and how strongly it is applied, 0..1. */
export type Stain = readonly [number, number, number, number];

/**
 * Large-scale, non-repeating weathering for terrain: what stops a 150 m wall from reading as a tiled
 * texture at a distance.
 */
export interface Weathering {
  /** Dark vertical run-off streaks on walls, metres wide and tens of metres long. */
  streak?: Stain;
  /** Pale vertical streaks and bleached fields (efflorescence, salt, sun). */
  pale?: Stain;
  /** Broad fields of a different colour, 5-20 m across. */
  field?: Stain;
  /** Poured-concrete tone change between 3 m pours, 0..1. */
  pours?: number;
  /** Spacing of vertical contraction joints, metres. */
  joints?: number;
  /** Fields where the baked pattern is washed toward one linear colour, hiding its repeat. */
  wash?: Stain;
}

/** The wall maps sampled again several times larger: ledges and gullies tens of metres across. */
export interface MacroRelief {
  /** Multiple of the set's tile. Keep it a non-integer. */
  scale: number;
  normal: number;
  albedo: number;
}

export interface KindDef {
  /** Texture set for vertical faces. null = untextured (constant colour with macro variation). */
  sides: SetName | null;
  /** Texture set for horizontal faces; defaults to `sides`. */
  top?: SetName;
  /** sRGB multiplier over the set albedo; for untextured kinds, the colour itself. */
  tint: number;
  /** Extra linear gain applied with the tint (lets neutral textures reach bright colours). */
  gain?: number;
  /** Tint for the top set when it differs from the sides. */
  topTint?: number;
  roughScale: number;
  metalScale: number;
  /** Constants for untextured kinds. */
  rough?: number;
  metal?: number;
  normalStrength: number;
  /** Texture repeat multiplier for props (surface()); terrain() always uses 1. */
  propScale: number;
  /** Low-frequency brightness/hue variation, hides tiling on large surfaces. */
  macro: number;
  /** Close-range stone grain on terrain. */
  detail: number;
  /**
   * Terrain only: metres by which wall courses undulate along a cliff, with broad non-repeating colour
   * beds, so a tall face does not show the tile repeating.
   */
  fold?: number;
  /** Terrain only. */
  weather?: Weathering;
  /** Terrain only. */
  relief?: MacroRelief;
  /** Terrain only: gives each ashlar block of the marble set its own tone, without repeating. */
  ashlar?: boolean;
  special: KindSpecial;
  model: ShadingModel;
  doubleSided?: boolean;
  slopeAlignedTop?: boolean;
  clearcoat?: number;
  clearcoatRoughness?: number;
  envIntensity?: number;
}

const base = {
  tint: 0xffffff, roughScale: 1, metalScale: 1, normalStrength: 1, propScale: 1, macro: 0.5, detail: 0,
  special: 'none' as KindSpecial, model: 'standard' as ShadingModel,
};

const concreteWeather: Weathering = {
  streak: [0.4, 0.41, 0.37, 0.88], pale: [1.34, 1.33, 1.26, 0.7], field: [0.66, 0.69, 0.66, 0.75], pours: 0.2,
  joints: 18,
};

export const KINDS: Record<MaterialKind, KindDef> = {
  limestone: {
    ...base, sides: 'limestone', tint: 0xfff0d8, top: 'rock', topTint: 0xffeac6, propScale: 0.45, macro: 0.8,
    detail: 0.7, fold: 4.2, relief: { scale: 4.7, normal: 0.75, albedo: 0.55 },
    weather: { streak: [0.5, 0.45, 0.39, 0.85], pale: [1.18, 1.17, 1.13, 0.65], field: [1.12, 0.87, 0.62, 0.7] },
  },
  marble: {
    ...base, sides: 'marble', tint: 0xfff8ee, propScale: 0.8, macro: 0.35, detail: 0.12, ashlar: true,
    weather: { streak: [0.72, 0.68, 0.58, 0.55], field: [1.03, 0.93, 0.8, 0.5] },
  },
  mosaic: { ...base, sides: 'mosaic', macro: 0.3, detail: 0.15, weather: { field: [0.7, 0.8, 0.66, 0.4] } },
  sand: {
    ...base, sides: 'sand', macro: 0.6, detail: 0.1,
    weather: { pale: [1.12, 1.11, 1.07, 0.5], field: [0.66, 0.72, 0.56, 0.6] },
  },
  rock: {
    ...base, sides: 'rock', propScale: 0.5, macro: 0.8, detail: 0.8, fold: 2.0,
    relief: { scale: 4.3, normal: 0.9, albedo: 0.6 },
    weather: { streak: [0.48, 0.46, 0.43, 0.75], pale: [1.2, 1.18, 1.1, 0.65], field: [1.12, 0.88, 0.64, 0.65] },
  },
  mossRock: {
    ...base, sides: 'rock', tint: 0xd6d2c8, propScale: 0.5, macro: 0.7, detail: 0.7, fold: 2.0, special: 'moss',
    relief: { scale: 4.3, normal: 0.9, albedo: 0.55 },
    weather: { streak: [0.45, 0.48, 0.34, 0.7], field: [0.74, 0.84, 0.58, 0.55] },
  },
  concrete: { ...base, sides: 'concrete', propScale: 0.75, macro: 0.5, detail: 0.35, weather: concreteWeather },
  darkConcrete: {
    ...base, sides: 'concrete', tint: 0x565f69, roughScale: 0.86, propScale: 0.75, macro: 0.55, detail: 0.35,
    weather: { ...concreteWeather, pale: [1.7, 1.68, 1.56, 0.75] },
  },
  rustSteel: {
    ...base, sides: 'rustSteel', propScale: 0.75, macro: 0.35,
    weather: {
      streak: [0.5, 0.38, 0.3, 0.75], pale: [0.74, 0.86, 0.98, 0.6], field: [1.3, 0.86, 0.6, 0.7],
      wash: [0.17, 0.062, 0.028, 0.8],
    },
  },
  paintedSteel: {
    ...base, sides: 'rustSteel', tint: 0x4f626f, propScale: 0.75, macro: 0.35, special: 'paint',
    weather: { streak: [0.82, 0.58, 0.4, 0.6], field: [0.72, 0.72, 0.7, 0.55] },
  },
  hazard: {
    ...base, sides: 'rustSteel', tint: 0xe5a815, propScale: 0.75, macro: 0.2, normalStrength: 0.8, special: 'hazard',
    weather: { streak: [0.66, 0.5, 0.38, 0.45] },
  },
  timber: { ...base, sides: 'timber', macro: 0.45, weather: { field: [0.68, 0.72, 0.6, 0.6] } },
  plaster: {
    ...base, sides: 'plaster', macro: 0.35, detail: 0.15,
    weather: { streak: [0.8, 0.77, 0.68, 0.5], field: [1.0, 0.93, 0.82, 0.55] },
  },
  terracotta: {
    ...base, sides: 'terracotta', macro: 0.45, slopeAlignedTop: true, weather: { field: [0.72, 0.68, 0.6, 0.55] },
  },
  bronze: { ...base, sides: 'bronze', macro: 0.3, weather: { streak: [0.74, 0.9, 0.82, 0.5] } },
  brass: { ...base, sides: 'bronze', tint: 0xd2a94e, macro: 0.15, normalStrength: 0.6, special: 'brass' },
  foliage: { ...base, sides: 'foliage', macro: 0.55, doubleSided: true, weather: { field: [0.7, 0.8, 0.6, 0.7] } },
  canvasCyan: { ...base, sides: 'canvas', tint: 0x18c6e2, gain: 1.15, macro: 0.2, doubleSided: true },
  canvasGold: { ...base, sides: 'canvas', tint: 0xe9b523, gain: 1.15, macro: 0.2, doubleSided: true },
  yachtWhite: {
    ...base, sides: null, tint: 0xf1f3f4, rough: 0.3, metal: 0.0, macro: 0.08, model: 'physical',
    clearcoat: 1, clearcoatRoughness: 0.05,
  },
  carbon: { ...base, sides: 'carbon', macro: 0.0, model: 'physical', clearcoat: 1, clearcoatRoughness: 0.06 },
  titanium: { ...base, sides: 'titanium', macro: 0.15 },
  rubber: { ...base, sides: 'rubber', macro: 0.2 },
  glass: {
    ...base, sides: null, tint: 0x4a6b7c, rough: 0.035, metal: 0.72, macro: 0.05, model: 'physical',
    clearcoat: 1, clearcoatRoughness: 0.02, envIntensity: 1.25,
  },
};

export const MATERIAL_KINDS = Object.keys(KINDS) as MaterialKind[];
