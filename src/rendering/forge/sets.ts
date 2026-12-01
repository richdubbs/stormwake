/**
 * Registry of the texture sets the forge bakes. Each set is two RGBA8 textures:
 *   albedo: rgb = base colour (sRGB), a = roughness
 *   packed: rg = tangent-space normal xy (+v up the surface), b = ambient occlusion, a = metalness
 * plus one array texture of linear utility layers (see UTILITY_LAYERS).
 */
import type { QualityPreset } from '../../core/types';
import { VOLUME_SIZE } from './volume';
import type { SurfaceRecipe } from './recipeKit';
import { limestone, marble, mosaic, rock, moss, sand } from './recipes/stone';
import { bronze, concrete, plaster, rustSteel, terracotta, timber } from './recipes/built';
import { canvas, carbon, foliage, rubber, titanium } from './recipes/fine';
import { causticsAndGrain, wetStreaks, type UtilityRecipe } from './recipes/utility';

export type SizeClass = 'hero' | 'standard' | 'small' | 'utility';

export interface SurfaceSetDef {
  size: SizeClass;
  tile: number; // metres covered by one repeat
  relief: number; // metres between height 0 and 1 (drives normal strength and AO)
  ao: number; // strength of the height-derived occlusion
  cavity: number; // how much occlusion also darkens the albedo
  recipe: SurfaceRecipe;
  /** Measured mean linear luminance of the baked albedo (dev/materials.html?luminance=1). */
  meanLuminance: number;
}

const surf = (
  size: SizeClass, tile: number, relief: number, ao: number, cavity: number, recipe: SurfaceRecipe,
  meanLuminance: number,
): SurfaceSetDef => ({ size, tile, relief, ao, cavity, recipe, meanLuminance });

export const SETS = {
  limestone: surf('hero', 14, 0.55, 1.0, 0.3, limestone, 0.496),
  rock: surf('hero', 10, 0.6, 1.0, 0.35, rock, 0.233),
  concrete: surf('hero', 6, 0.07, 0.9, 0.2, concrete, 0.248),
  rustSteel: surf('standard', 4, 0.03, 0.9, 0.2, rustSteel, 0.083),
  marble: surf('standard', 4, 0.035, 0.8, 0.2, marble, 0.616),
  mosaic: surf('standard', 4, 0.014, 0.8, 0.2, mosaic, 0.3),
  sand: surf('standard', 4, 0.09, 0.7, 0.2, sand, 0.513),
  timber: surf('standard', 3, 0.03, 1.0, 0.3, timber, 0.143),
  plaster: surf('standard', 3, 0.03, 0.8, 0.2, plaster, 0.754),
  terracotta: surf('standard', 2, 0.085, 1.0, 0.3, terracotta, 0.149),
  bronze: surf('standard', 2, 0.022, 0.9, 0.25, bronze, 0.197),
  foliage: surf('standard', 1.6, 0.12, 1.0, 0.35, foliage, 0.163),
  moss: surf('small', 3, 0.13, 1.0, 0.35, moss, 0.114),
  canvas: surf('small', 1, 0.009, 0.6, 0.15, canvas, 0.732),
  carbon: surf('small', 0.064, 0.0011, 0.6, 0.15, carbon, 0.017),
  titanium: surf('small', 0.6, 0.0006, 0.2, 0.0, titanium, 0.367),
  rubber: surf('small', 0.5, 0.004, 0.8, 0.2, rubber, 0.012),
} as const satisfies Record<string, SurfaceSetDef>;

export type SetName = keyof typeof SETS;
export const SET_NAMES = Object.keys(SETS) as SetName[];

/** Layers of the utility array texture. */
export const UTILITY_LAYERS = { wet: 0, caustics: 1, grain: 2 } as const;
export const UTILITY_LAYER_COUNT = 3;

export type UtilityPassName = 'wetPass' | 'causticPass';
export interface UtilityPassDef {
  recipe: UtilityRecipe;
  /** Array layers receiving the recipe's first and (optional) second payload. */
  a: number;
  b?: number;
}
export const UTILITY_PASSES: Record<UtilityPassName, UtilityPassDef> = {
  wetPass: { recipe: wetStreaks, a: UTILITY_LAYERS.wet },
  causticPass: { recipe: causticsAndGrain, a: UTILITY_LAYERS.caustics, b: UTILITY_LAYERS.grain },
};

/**
 * Order in which recipe pipelines are built: slowest to compile first, so the long ones overlap the
 * TSL node building of the quick ones. Measured with dev/materials.html?view=atlas&timing=1.
 */
export const COMPILE_ORDER: readonly (SetName | UtilityPassName)[] = [
  'rock', 'limestone', 'concrete', 'wetPass', 'causticPass', 'rustSteel', 'plaster', 'marble', 'sand', 'mosaic',
  'bronze', 'timber', 'terracotta', 'moss', 'foliage', 'titanium', 'carbon', 'rubber', 'canvas',
];

const SIZES: Record<QualityPreset, Record<SizeClass, number>> = {
  extreme: { hero: 2048, standard: 1024, small: 512, utility: 512 }, // = ultra
  ultra: { hero: 2048, standard: 1024, small: 512, utility: 512 },
  high: { hero: 1024, standard: 1024, small: 512, utility: 512 },
  medium: { hero: 1024, standard: 512, small: 256, utility: 512 },
  low: { hero: 512, standard: 256, small: 256, utility: 256 },
};

export const textureSizeFor = (name: SetName, quality: QualityPreset): number => SIZES[quality][SETS[name].size];

const ANISOTROPY: Record<QualityPreset, number> = { extreme: 16, ultra: 16, high: 8, medium: 4, low: 2 };
export const anisotropyFor = (quality: QualityPreset): number => ANISOTROPY[quality];

export const utilitySizeFor = (quality: QualityPreset): number => SIZES[quality].utility;

/** GPU bytes held by the finished library at a quality level: mip chains and the noise volume included. */
export function estimateTextureBytes(quality: QualityPreset): number {
  let total = 0;
  for (const name of SET_NAMES) {
    const s = textureSizeFor(name, quality);
    total += (s * s * 4 * 2 * 4) / 3;
  }
  const u = utilitySizeFor(quality);
  total += (u * u * 4 * UTILITY_LAYER_COUNT * 4) / 3;
  total += VOLUME_SIZE ** 3 * 4;
  return Math.round(total);
}
