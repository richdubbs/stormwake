/** Everything that belongs to one course: layout, water field, scenery and water, in its own scene. */
import * as THREE from 'three/webgpu';
import type { ITrackRuntime, MaterialLibrary } from '../core/contracts';
import type { EventBus } from '../core/EventBus';
import type { PlayableTrackId, QualityPreset } from '../core/types';
import { TrackSpline } from '../tracks/TrackSpline';
import { TRACK_BY_ID, type TrackCatalogEntry } from '../tracks/trackCatalog';
import { WaterField } from '../water/AnalyticalWaves';
import { createWaterSystem, type WaterSystem } from '../water/WaterSystem';
import { buildTrackRuntime, getTrackLayout } from './modules';

export interface WorldDeps {
  renderer: THREE.WebGPURenderer;
  materials: MaterialLibrary;
  bus: EventBus;
  quality: () => QualityPreset;
}

export class World {
  readonly entry: TrackCatalogEntry;
  readonly layout;
  readonly spline: TrackSpline;
  readonly field: WaterField;
  readonly scene = new THREE.Scene();
  runtime!: ITrackRuntime;
  water!: WaterSystem;

  private constructor(readonly id: PlayableTrackId) {
    this.entry = TRACK_BY_ID[id];
    this.layout = getTrackLayout(id);
    this.spline = new TrackSpline(this.layout.branches);
    this.field = new WaterField(this.spline, this.entry.waves);
    this.scene.name = id;
  }

  static async create(id: PlayableTrackId, deps: WorldDeps): Promise<World> {
    const started = performance.now();
    const world = new World(id);
    const quality = deps.quality();
    world.runtime = buildTrackRuntime({
      layout: world.layout, spline: world.spline, materials: deps.materials, quality, bus: deps.bus,
    });
    const sceneryMs = performance.now() - started;
    world.water = createWaterSystem({
      renderer: deps.renderer, quality, spline: world.spline, field: world.field,
      optics: world.entry.optics, environment: world.entry.environment,
    });
    await world.water.init();
    world.scene.add(world.runtime.group, world.water.group);
    console.info(`[world] ${id}: scenery ${sceneryMs.toFixed(0)} ms, total ${(performance.now() - started).toFixed(0)} ms`);
    return world;
  }

  /** Forget wakes and wave events before a new race on this course. */
  reset(): void {
    this.field.clear();
    this.water.reset();
  }

  dispose(): void {
    this.runtime.dispose();
    this.water.dispose();
    this.scene.clear();
  }
}

/** Builds each course once and keeps it: there are only two playable courses. */
export class WorldCache {
  private readonly pending = new Map<PlayableTrackId, Promise<World>>();
  private readonly built = new Map<PlayableTrackId, World>();

  constructor(private readonly deps: WorldDeps) {}

  peek(id: PlayableTrackId): World | null {
    return this.built.get(id) ?? null;
  }

  get(id: PlayableTrackId): Promise<World> {
    let p = this.pending.get(id);
    if (!p) {
      p = World.create(id, this.deps).then((w) => {
        this.built.set(id, w);
        return w;
      });
      p.catch(() => this.pending.delete(id)); // a failed build may be retried
      this.pending.set(id, p);
    }
    return p;
  }

  forEach(fn: (w: World) => void): void {
    for (const w of this.built.values()) fn(w);
  }

  dispose(): void {
    this.forEach((w) => w.dispose());
    this.built.clear();
    this.pending.clear();
  }
}
