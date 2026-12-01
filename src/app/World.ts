/** Everything that belongs to one course: layout, water field, scenery and water, in its own scene. */
import * as THREE from 'three/webgpu';
import type { WaterSystemOptions } from '../core/contracts';
import type { EventBus } from '../core/EventBus';
import type { PlayableTrackId, QualityPreset, TrackLayout } from '../core/types';
import type { TripSpec } from '../core/trip';
import type { ForgeMaterialLibrary } from '../rendering/ProceduralPBRForge';
import { RainbowWakes } from '../rendering/trip/RainbowWakes';
import type { TripUniforms } from '../rendering/trip/TripUniforms';
import type { TrackRuntime } from '../tracks/scenery/runtime/TrackRuntime';
import { TrackSpline } from '../tracks/TrackSpline';
import { TRACK_BY_ID, type TrackCatalogEntry } from '../tracks/trackCatalog';
import { WaterField } from '../water/AnalyticalWaves';
import { createWaterSystem, type WaterSystem } from '../water/WaterSystem';
import { buildTrackRuntime, getTrackLayout } from './modules';

export interface WorldDeps {
  renderer: THREE.WebGPURenderer;
  /** The forged library for a preset's texture size, ready to build with (MaterialPool.get). */
  materials: (quality: QualityPreset) => Promise<ForgeMaterialLibrary>;
  bus: EventBus;
  /** The EFFECTIVE preset (RendererPipeline.activeQuality). Graphics only. */
  quality: () => QualityPreset;
  /** The App's one set of music-reactive uniforms, shared by sky, water, scenery and wakes. */
  trip: TripUniforms;
}

/** The trip block of a course drawn in the music-reactive style; null on every other course. */
export function tripSpecOf(entry: TrackCatalogEntry, layout: TrackLayout): TripSpec | null {
  return entry.waterStyle === 'trip' ? layout.trip ?? null : null;
}

/** The extra water options of a trip course; every other course gets the shipped water, unchanged. */
export function tripWaterOptions(
  trip: TripSpec | null, uniforms: TripUniforms,
): Pick<WaterSystemOptions, 'surfaceStyle' | 'tripWater'> {
  return trip ? { surfaceStyle: 'trip', tripWater: { uniforms, zones: trip.zones, blendM: trip.blendM } } : {};
}

export class World {
  readonly entry: TrackCatalogEntry;
  readonly layout;
  readonly spline: TrackSpline;
  readonly field: WaterField;
  readonly scene = new THREE.Scene();
  /** Set on the music-reactive course only. */
  readonly trip: TripSpec | null;
  /** The rainbow wake ribbons of the music-reactive course. */
  wakes: RainbowWakes | null = null;
  /** The library this course's surfaces were built with. */
  materials!: ForgeMaterialLibrary;
  runtime!: TrackRuntime;
  water!: WaterSystem;

  private constructor(readonly id: PlayableTrackId) {
    this.entry = TRACK_BY_ID[id];
    this.layout = getTrackLayout(id);
    this.spline = new TrackSpline(this.layout.branches);
    this.field = new WaterField(this.spline, this.entry.waves);
    this.trip = tripSpecOf(this.entry, this.layout);
    this.scene.name = id;
  }

  static async create(id: PlayableTrackId, deps: WorldDeps): Promise<World> {
    const world = new World(id);
    const quality = deps.quality();
    world.materials = await deps.materials(quality);
    const started = performance.now();
    world.runtime = buildTrackRuntime({
      layout: world.layout, spline: world.spline, materials: world.materials, quality, bus: deps.bus,
      // floating props ride the same water the race simulates
      water: world.field,
      ...(world.trip ? { trip: deps.trip } : {}),
    });
    const sceneryMs = performance.now() - started;
    world.water = createWaterSystem({
      renderer: deps.renderer, quality, spline: world.spline, field: world.field,
      optics: world.entry.optics, environment: world.entry.environment,
      ...tripWaterOptions(world.trip, deps.trip),
    });
    await world.water.init();
    world.scene.add(world.runtime.group, world.water.group);
    if (world.trip) {
      world.wakes = new RainbowWakes({ trip: deps.trip });
      world.scene.add(world.wakes.mesh);
    }
    console.info(`[world] ${id} (${quality}): scenery ${sceneryMs.toFixed(0)} ms, `
      + `total ${(performance.now() - started).toFixed(0)} ms`);
    return world;
  }

  /** Forget wakes and wave events before a new race on this course. */
  reset(): void {
    this.field.clear();
    this.water.reset();
    this.wakes?.reset();
  }

  dispose(): void {
    this.wakes?.mesh.removeFromParent();
    this.wakes?.dispose();
    this.wakes = null;
    this.runtime.dispose();
    this.water.dispose();
    this.scene.clear();
  }
}

/** What the cache needs of a built course. */
export interface CachedWorld {
  dispose(): void;
}

interface Entry<W> {
  /** The preset the build was started with. */
  quality: QualityPreset;
  promise: Promise<W>;
}

/**
 * Builds each course once and keeps it. Scenery detail, culling distances, shadow casting and textures are fixed when
 * a course is built, so after a quality change a cached course is stale. A stale course still serves as a menu
 * backdrop (nothing is rebuilt while the player is looking at it); the App evict()s it behind the loading screen of
 * its next race and builds it again.
 */
export class WorldCache<W extends CachedWorld = World> {
  private readonly entries = new Map<PlayableTrackId, Entry<W>>();
  private readonly built = new Map<PlayableTrackId, W>();

  constructor(
    private readonly deps: Pick<WorldDeps, 'quality'>,
    private readonly build: (id: PlayableTrackId) => Promise<W>,
  ) {}

  peek(id: PlayableTrackId): W | null {
    return this.built.get(id) ?? null;
  }

  get(id: PlayableTrackId): Promise<W> {
    let entry = this.entries.get(id);
    if (!entry) {
      const quality = this.deps.quality();
      const promise = this.build(id).then((w) => {
        this.built.set(id, w);
        return w;
      });
      entry = { quality, promise };
      this.entries.set(id, entry);
      promise.catch(() => this.entries.delete(id)); // a failed build may be retried
    }
    return entry.promise;
  }

  /** True when the course (or, with no id, any course) was built for another preset than the current one. */
  stale(id?: PlayableTrackId): boolean {
    const now = this.deps.quality();
    for (const [key, entry] of this.entries) {
      if ((id === undefined || key === id) && entry.quality !== now) return true;
    }
    return false;
  }

  forEach(fn: (w: W) => void): void {
    for (const w of this.built.values()) fn(w);
  }

  /** Disposes one course, waiting for a build in flight. The caller must have taken it off the screen first. */
  async evict(id: PlayableTrackId): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    await entry.promise.catch(() => {});
    this.built.get(id)?.dispose();
    this.built.delete(id);
    this.entries.delete(id);
  }
}
