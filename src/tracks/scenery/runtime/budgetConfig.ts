/**
 * Budget tuning per track and quality: how the static scenery is partitioned and when parts of it are hidden by
 * distance. Everything is in metres. Tests and tools may mutate `budgetOverrides` before building a runtime.
 */
import type { PlayableTrackId, QualityPreset } from '../../../core/types';
import { TRACK_BY_ID } from '../../trackCatalog';

export interface BudgetConfig {
  /** false = the pre-budget behaviour (kit chunks of 400 m per module anchor, no culling): before/after comparisons. */
  enabled: boolean;
  /** Cell length along the main line (mainS) static triangles are binned into. */
  cellLen: number;
  /** Static triangles farther than this from the main line go to angular far sectors. */
  nearR: number;
  /** Number of far sectors around the course centroid. */
  farSectors: number;
  /** A static chunk is closed once it holds this many triangles (neighbouring cells of one material are packed). */
  minChunkTris: number;
  /** A static chunk never spans more than this many metres of main line. */
  maxSpan: number;
  /** A gap larger than this between a material's cells starts a new chunk. */
  maxGap: number;
  /** Fold the minority shadow flag of a chunk into the majority when it holds at most this many triangles. */
  foldTriangles: number;
  /** Far-field triangles (see ChunkPartition) use one vertex-coloured LOD material (look change, off by default). */
  farPalette: boolean;
  /** Static chunks (kit meshes) are hidden when the nearest point of their AABB is farther than this from the camera. */
  staticCull: number;
  /** Pixels per radian of the reference camera (1080p, fov 62: 900). A triangle smaller than `pixelFloor` px is not worth drawing. */
  pixelsPerRadian: number;
  pixelFloor: number;
  /** Lower bound of a chunk's detail-based cull distance, and of an emissive chunk's. */
  minChunkCull: number;
  emissiveCull: number;
  /** Casting chunks stop casting shadows when the nearest point of their AABB is farther than this. */
  shadowDist: number;
  /** Animated / placed objects: hidden when their apparent size drops below this many pixels (12 = 6 px radius at 1080p). */
  objectPixelFloor: number;
  /** Decorative effects (mist, spray, foam, glows, sparks, flames, wisps, motes): never drawn beyond this. */
  fxCull: number;
  /** Light shafts: never drawn beyond this. */
  beamCull: number;
  /** Gameplay objects (gates, gantry, pickups, rings, hazards, obstacles): never drawn beyond this. */
  gameplayCull: number;
}

export const budgetOverrides: Partial<BudgetConfig> = {};

/** Page-level overrides for tools (`window.__tracksBudget = { enabled: false }` before a runtime is built). */
function globalOverrides(): Partial<BudgetConfig> {
  const g = globalThis as { __tracksBudget?: Partial<BudgetConfig> };
  return g.__tracksBudget ?? {};
}

export function budgetConfig(id: PlayableTrackId, quality: QualityPreset): BudgetConfig {
  const fogFar = TRACK_BY_ID[id].environment.fogFar;
  const scale = quality === 'ultra' ? 1 : quality === 'high' ? 0.97 : quality === 'medium' ? 0.9 : 0.8;
  const base: BudgetConfig = {
    enabled: true,
    cellLen: 250,
    nearR: 500,
    farSectors: 12,
    minChunkTris: 100000,
    maxSpan: 3000,
    maxGap: 1500,
    foldTriangles: 16000,
    farPalette: true,
    staticCull: fogFar * 1.08 * scale,
    pixelsPerRadian: 900,
    pixelFloor: 1.2 / (quality === 'ultra' ? 1 : quality === 'high' ? 1 : quality === 'medium' ? 0.8 : 0.6),
    minChunkCull: 450,
    emissiveCull: 800,
    shadowDist: 320,
    objectPixelFloor: 20,
    fxCull: Math.min(700, fogFar * 0.45),
    beamCull: Math.min(1500, fogFar * 0.8),
    gameplayCull: Math.min(1500, fogFar * 0.9),
  };
  return { ...base, ...globalOverrides(), ...budgetOverrides };
}

/**
 * Purely cosmetic animated families (mesh name patterns) that a preset drops entirely: they are still built by their
 * modules but never drawn, so draws and triangles fall as the preset drops. Names are the modules' own mesh names.
 */
export const COSMETIC_MEDIUM: readonly RegExp[] = [
  /^world:gulls$/, /^colonnade:fish$/, /:crowd$/, /:buoys$/, /:buoyLamps$/, /^world:wakes$/,
];
export const COSMETIC_LOW: readonly RegExp[] = [
  ...COSMETIC_MEDIUM, /^world:(sailboats|ferry|rotors|pennants)$/, /^colonnade:kelp$/, /:motes$/, /^ironvale:(gondolas|steam)$/,
  /^gorge:(sparks|blinkers)$/, /^intake:wisps$/,
];

export function cosmeticDrops(quality: QualityPreset): readonly RegExp[] {
  return quality === 'low' ? COSMETIC_LOW : quality === 'medium' ? COSMETIC_MEDIUM : [];
}
