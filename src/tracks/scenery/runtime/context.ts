/**
 * Builds the BuildContext handed to every scenery module (see kit/types.ts) plus the owner-side handles the
 * runtime needs (kit, lights, dynamic parts, terrain model).
 */
import * as THREE from 'three/webgpu';
import { createRng } from '../../../core/math';
import { baseQuality } from '../../../core/quality';
import type { TrackRuntimeOptions } from '../../../core/contracts';
import type { MistVolume } from '../../../core/types';
import { createTrackSample } from '../../../core/types';
import { WaterField } from '../../../water/AnalyticalWaves';
import { TRACK_BY_ID } from '../../trackCatalog';
import { createFxLibrary } from '../kit/fxImpl';
import type { FxLibrary } from '../kit/fx';
import { SceneKit } from '../kit/SceneKit';
import type { AmbienceSource, BuildContext, DynamicPart, FloatingWater, SceneryBoatSlot, TrackFrame } from '../kit/types';
import { qualityScale } from '../kit/types';
import { TerrainModel } from '../terrain/model';
import { budgetConfig, type BudgetConfig } from './budgetConfig';
import { SplinePartition } from './ChunkPartition';
import { createChunkPlanner } from './ChunkPlanner';
import { lightPoolConfig, RuntimeLightPool } from './LightPool'; // sector:lights

/** TrackRuntimeOptions plus what the scenery can use beyond the contract. Everything added here is optional. */
export interface SceneryOptions extends TrackRuntimeOptions {
  /**
   * The course's water field. Pass the SAME object the race simulates (World.field) so floating props also ride its
   * scripted wave events. Absent: the builder makes its own from the catalog's wave set (swell and beat swell only).
   */
  water?: FloatingWater;
}

export interface RuntimeParts {
  /** Drawn boats for the magnet grab (see TrackRuntime.setBoats). */
  boats: SceneryBoatSlot;
  ctx: BuildContext;
  kit: SceneKit;
  fx: FxLibrary;
  lights: RuntimeLightPool;
  terrain: TerrainModel;
  dynamics: DynamicPart[];
  mist: MistVolume[];
  waterfalls: AmbienceSource[];
  root: THREE.Group;
  /** Tuning for this track and quality (partition, culling distances). */
  budget: BudgetConfig;
  partition: SplinePartition;
  /** Geometries of meshes the budget pass merged away: their modules still own them, the runtime frees what is left on dispose. */
  leftovers: THREE.BufferGeometry[];
}

/** Switch the kit to the budget layout: triangles binned along the main line and packed into per-material chunks (see SceneKit). */
export function installBudgetPartition(parts: RuntimeParts): void {
  const b = parts.budget;
  if (!b.enabled) return;
  parts.kit.setPartition(parts.partition, {
    minChunkTris: b.minChunkTris, maxChunksPerMaterial: b.maxChunksPerMaterial, maxSpan: b.maxSpan, maxGap: b.maxGap,
    foldTriangles: b.foldTriangles, minCasterTris: b.minCasterTris, farPalette: b.farPalette, emissivePalette: true,
    ...(b.planChunks ? { plan: createChunkPlanner(parts.ctx.spline, b) } : {}),
  });
  if (parts.fx.pulsePalette) parts.kit.setPulsePalette(parts.fx.pulsePalette());
}

/** FNV-1a over a string: stable seed from `${layoutId}:${salt}`. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function createBuildContext(opts: SceneryOptions): RuntimeParts {
  const { layout, spline, materials, bus } = opts;
  // Scenery knows four tiers: HIGH QUALITY ('extreme') builds exactly what 'ultra' builds.
  const quality = baseQuality(opts.quality);
  const q = qualityScale(quality);
  const root = new THREE.Group();
  root.name = `track:${layout.id}`;
  const budget = budgetConfig(layout.id, opts.quality); // the REAL preset: its view-distance knobs live in the budget
  const partition = new SplinePartition(spline, { cellLen: budget.cellLen, nearR: budget.nearR, farSectors: budget.farSectors });
  // The kit starts in its legacy mode (one mesh per material and 400 m XZ cell): sector tests build modules on a bare context and
  // flush it themselves. `installBudgetPartition` (called by buildTrackRuntime before the flush) switches it to the budget layout.
  const kit = new SceneKit(materials, { chunk: 400, castShadow: q.castShadow });
  const fx = createFxLibrary(q);
  const lights = new RuntimeLightPool(root, lightPoolConfig(quality)); // sector:lights: spot + point slots per quality
  const terrain = new TerrainModel();
  const dynamics: DynamicPart[] = [];
  const mist: MistVolume[] = [];
  const waterfalls: AmbienceSource[] = [];
  const scratch = createTrackSample();
  const boats: SceneryBoatSlot = { list: null };
  // the swell is a pure function of the catalog's wave set, so a private field matches the simulation's
  const water: FloatingWater = opts.water ?? new WaterField(spline, TRACK_BY_ID[layout.id].waves);

  const frame = (branch: number, s: number, u = 0, h = 0, out?: TrackFrame): TrackFrame => {
    const f = out ?? ({} as TrackFrame);
    spline.sampleAt(branch, s, u, scratch);
    f.cx = scratch.cx; f.cy = scratch.cy; f.cz = scratch.cz;
    f.tx = scratch.tx; f.ty = scratch.ty; f.tz = scratch.tz;
    f.rx = scratch.rx; f.rz = scratch.rz;
    f.x = scratch.cx + scratch.rx * u;
    f.z = scratch.cz + scratch.rz * u;
    f.y = scratch.y + h;
    f.yaw = Math.atan2(-scratch.tx, -scratch.tz);
    f.halfWidth = scratch.halfWidth;
    f.branch = branch;
    f.s = scratch.s;
    f.u = u;
    return f;
  };

  const ctx: BuildContext = {
    id: layout.id,
    layout,
    spline,
    materials,
    quality,
    q,
    bus,
    trip: opts.trip,
    water,
    boats,
    kit,
    root,
    lights,
    ground: terrain.ground,
    terrain,
    fx,
    mist,
    waterfalls,
    rng: (salt) => createRng(hashSeed(`${layout.id}:${salt}`)),
    frame,
    addDynamic: (part) => { dynamics.push(part); },
  };
  return { ctx, kit, fx, lights, terrain, dynamics, mist, waterfalls, root, budget, partition, leftovers: [], boats };
}
