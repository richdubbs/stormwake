/**
 * Budget tuning per track and quality: how the static scenery is partitioned and when parts of it are hidden by
 * distance. Everything is in metres. Tests and tools may mutate `budgetOverrides` before building a runtime.
 */
import { baseQuality, withExtremeKnobs } from '../../../core/quality';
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
  /** Chunk spans the planner tries per material group, and the triangles that cost as much as one draw (cost = draws + tris / trisPerDraw). */
  planSpans: readonly number[];
  trisPerDraw: number;
  /** Static layers (chunk labels) whose chunk span is fixed instead of planned (see COURSE_SPANS). */
  planSpanByLabel?: Readonly<Record<string, number>>;
  /** Static layers (chunk labels) with a cull distance of their own (see COURSE_DETAIL_CULL). */
  cullByLabel?: Readonly<Record<string, number>>;
  /** Use the planner (otherwise the minChunkTris / maxSpan / maxGap rules below). */
  planChunks: boolean;
  /** A static chunk is closed once it holds this many triangles (neighbouring cells of one material are packed). */
  minChunkTris: number;
  /** A material is cut into about this many chunks at most (heavy materials split, light ones stay whole). */
  maxChunksPerMaterial: number;
  /** A static chunk never spans more than this many metres of main line. */
  maxSpan: number;
  /** A gap larger than this between a material's cells starts a new chunk. */
  maxGap: number;
  /** Fold the minority shadow flag of a chunk into the majority when it holds at most this many triangles. */
  foldTriangles: number;
  /** Casting chunks smaller than this many triangles do not cast shadows (negligible shadow, real shadow-pass draws). */
  minCasterTris: number;
  /** Merge proven-static meshes of one material / fx family into per-window meshes (StaticMerge.ts). */
  merge: boolean;
  /** Debug: merge fx meshes under their ORIGINAL material (no palette variant): only valid for families without object-space inputs. */
  mergeNoVariant: boolean;
  /** Draw transparent double-sided materials in one pass (forceSinglePass). */
  singlePass: boolean;
  /** Debug: only these families merge ('waterfall', 'beam', 'flame', 'mist', 'rainbow', 'cloth', 'pulse', 'custom'); null = all. */
  mergeKinds: readonly string[] | null;
  /** Chunk spans (m of main line) the merge tries per group; it keeps the one that draws least over the chase views. */
  mergeSpans: readonly number[];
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
  /** Draw governor (Visibility.ts): at most this many governed (small / decorative) objects drawn at once; 0 = off. */
  governMax: number;
  /** Governed objects bigger than this many pixels are never dropped. */
  governPx: number;
  /** Casting chunks stop casting shadows when the nearest point of their AABB is farther than this. */
  shadowDist: number;
  /** Animated / placed objects: hidden when their apparent size drops below this many pixels (12 = 6 px radius at 1080p). */
  objectPixelFloor: number;
  /** Decorative effects (mist, spray, foam, glows, sparks, flames, wisps, motes): never drawn beyond this. */
  fxCull: number;
  /** Light shafts: never drawn beyond this. */
  beamCull: number;
  /** Gameplay objects (gates, gantry, pickups, rings, hazards, obstacles): never drawn beyond this, never hidden before gameplayMinCull. */
  gameplayCull: number;
  gameplayMinCull: number;
  /** Multiplier of the cull distances modules set by hand (PartBounds.cullDist, userData.cullDist); see handCull. */
  cullScale: number;
}

/**
 * A module's hand-set cull distance under `cfg`. cullScale 1 returns it unchanged. A longer view stretches it, but never
 * past the preset's static (fog) distance, and never makes it shorter than the module asked for.
 */
export function handCull(distance: number, cfg: BudgetConfig): number {
  if (cfg.cullScale === 1) return distance;
  return Math.max(distance, Math.min(distance * cfg.cullScale, cfg.staticCull));
}

/** HIGH QUALITY knob K3 (farView): small detail, decorative effects, shadows and gameplay objects stay drawn farther out. */
export function farViewPatch(fogFar: number): Partial<BudgetConfig> {
  return {
    pixelFloor: 0.6,
    objectPixelFloor: 14,
    minChunkCull: 700,
    emissiveCull: 1400,
    governMax: 14,
    fxCull: Math.min(1100, fogFar * 0.65),
    beamCull: Math.min(2200, fogFar * 0.85),
    gameplayCull: Math.min(1600, fogFar * 0.9),
    gameplayMinCull: 700,
    shadowDist: 450,
    minCasterTris: 2000,
    cullScale: 1.5,
  };
}

/** HIGH QUALITY knob K4 (farTexture): distant terrain keeps its textures instead of the flat vertex-coloured material. */
export const FAR_TEXTURE_PATCH: Readonly<Partial<BudgetConfig>> = { farPalette: false };

export const budgetOverrides: Partial<BudgetConfig> = {};

/**
 * ADDITIVE (budget), per course and tier (ultra, high, medium, low): fixed chunk spans (m of main line) for named static layers,
 * instead of the planner's choice. KOWLOON's two city layers are very heavy merged layers round a compact loop: cut into spans,
 * the frustum and the detail distance drop what is behind, beside and far from the boat, for a few more draws. The emissive layer
 * is left to the planner (at the heaviest views all of it is seen, so cutting it buys nothing there). Courses without a row, and
 * layers without an entry, keep the planner.
 */
const COURSE_SPANS: Partial<Record<PlayableTrackId, ReadonlyArray<Readonly<Record<string, number>> | undefined>>> = {
  kowloon: [
    { 'customTerrain:kowloon:city': 400, 'customTerrain:kowloon:cityDetail': 700 },
    { 'customTerrain:kowloon:city': 400, 'customTerrain:kowloon:cityDetail': 400 },
    // medium: two windows to a chunk. Left to the planner this layer flips to single windows on a few hundred triangles, ten
    // more meshes for nothing that can be seen
    { 'customTerrain:kowloon:city': 700 },
  ],
};
/**
 * ADDITIVE (budget), per course and tier: how far a named static layer is drawn, m. KOWLOON's city detail layer holds only parts
 * under 1 m and members under 0.4 m thick: beyond 330 m they are about a pixel wide in the rain, and dropping them there pays for
 * the detail near the boat. Courses without a row keep the derived distance.
 */
const COURSE_DETAIL_CULL: Partial<Record<PlayableTrackId, ReadonlyArray<Readonly<Record<string, number>> | undefined>>> = {
  kowloon: [{ 'customTerrain:kowloon:cityDetail': 330 }, { 'customTerrain:kowloon:cityDetail': 330 }],
};
/** ADDITIVE (budget): the planner's price of a draw on medium and low, where a course needs another (triangles per draw). */
const COURSE_TRIS_PER_DRAW: Partial<Record<PlayableTrackId, ReadonlyArray<number | undefined>>> = { kowloon: [undefined, undefined, 5500, 5500] };

/** Page-level overrides for tools (`window.__tracksBudget = { enabled: false }` before a runtime is built). */
function globalOverrides(): Partial<BudgetConfig> {
  const g = globalThis as { __tracksBudget?: Partial<BudgetConfig> };
  return g.__tracksBudget ?? {};
}

/**
 * Per-quality tuning. Everything scales with the preset: the lower it is, the sooner decorative effects and small
 * detail leave the frame, the nearer the textured field ends (the far palette starts closer), the fewer shadows.
 * Pass the REAL preset: 'extreme' is Ultra's row plus the farView / farTexture knobs that are on.
 */
export function budgetConfig(id: PlayableTrackId, quality: QualityPreset): BudgetConfig {
  const fogFar = TRACK_BY_ID[id].environment.fogFar;
  const preset = baseQuality(quality);
  const tier = preset === 'ultra' ? 0 : preset === 'high' ? 1 : preset === 'medium' ? 2 : 3;
  const fogScale = [1, 0.97, 0.9, 0.8][tier]!;
  const fx = [1, 1, 0.5, 0.3][tier]!;
  const base: BudgetConfig = {
    enabled: true,
    cellLen: 250,
    nearR: [500, 500, 350, 250][tier]!,
    farSectors: 12,
    planSpans: [250, 400, 700, 1100, 1800, 3000, 1e9],
    trisPerDraw: COURSE_TRIS_PER_DRAW[id]?.[tier] ?? [60000, 40000, 3800, 5000][tier]!,
    planSpanByLabel: COURSE_SPANS[id]?.[tier],
    cullByLabel: COURSE_DETAIL_CULL[id]?.[tier],
    planChunks: true,
    minChunkTris: [100000, 100000, 60000, 60000][tier]!,
    maxChunksPerMaterial: [0, 0, 3, 3][tier]!,
    maxSpan: 3000,
    maxGap: 1500,
    foldTriangles: 16000,
    merge: true,
    mergeKinds: null,
    singlePass: true,
    mergeNoVariant: false,
    mergeSpans: [250, 400, 700, 1100, 1800, 3000, 1e9],
    minCasterTris: [2500, 2500, 6000, 0][tier]!,
    farPalette: true,
    staticCull: fogFar * 1.08 * fogScale,
    pixelsPerRadian: 900,
    pixelFloor: [1.2, 1.2, 9, 10][tier]!,
    minChunkCull: [450, 450, 250, 250][tier]!,
    emissiveCull: [800, 800, 350, 350][tier]!,
    governMax: [9, 9, 6, 5][tier]!,
    governPx: 80,
    shadowDist: [320, 320, 260, 0][tier]!,
    objectPixelFloor: [28, 28, 45, 60][tier]!,
    fxCull: Math.min(700, fogFar * 0.45) * fx,
    beamCull: Math.min(1500, fogFar * 0.8) * (tier >= 2 ? 0.7 : 1),
    gameplayCull: Math.min(1100, fogFar * 0.9),
    gameplayMinCull: [450, 450, 450, 350][tier]!,
    cullScale: 1,
  };
  const tuned = withExtremeKnobs<BudgetConfig>(quality, base, {
    farView: farViewPatch(fogFar),
    farTexture: FAR_TEXTURE_PATCH,
  });
  return { ...tuned, ...globalOverrides(), ...budgetOverrides };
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
