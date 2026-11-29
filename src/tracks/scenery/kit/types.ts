/**
 * Contracts shared by every scenery module (sector builders, terrain, dynamic props).
 *
 * A scenery MODULE is just a function `(ctx: BuildContext) => void`: it adds STATIC geometry to
 * `ctx.kit` (merged into a few draw calls) and registers anything animated with `ctx.addDynamic`.
 * Modules run once at load, so they may allocate; DynamicPart.update runs every frame and must not.
 */
import type * as THREE from 'three/webgpu';
import type { MaterialLibrary, WorldState } from '../../../core/contracts';
import type { EventBus } from '../../../core/EventBus';
import type { GameMode, MistVolume, PlayableTrackId, QualityPreset, TrackLayout } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { TerrainApi } from '../terrain/api';
import type { FxLibrary } from './fx';
import type { SceneKit } from './SceneKit';

export interface QualityScale {
  quality: QualityPreset;
  /** Count multiplier for decorative instances: ultra 1, high 0.75, medium 0.5, low 0.3. */
  density: number;
  /** Radial/segment multiplier for curved detail: ultra 1, high 0.85, medium 0.65, low 0.5. */
  detail: number;
  castShadow: boolean;
}

export function qualityScale(quality: QualityPreset): QualityScale {
  switch (quality) {
    case 'ultra': return { quality, density: 1, detail: 1, castShadow: true };
    case 'high': return { quality, density: 0.75, detail: 0.85, castShadow: true };
    case 'medium': return { quality, density: 0.5, detail: 0.65, castShadow: true };
    default: return { quality, density: 0.3, detail: 0.5, castShadow: false };
  }
}

/** World position + orientation of a point on the course. `yaw` makes a local -Z object face forward. */
export interface TrackFrame {
  x: number; y: number; z: number; // surface point at (s, u) lifted by h
  cx: number; cy: number; cz: number; // centreline point
  tx: number; ty: number; tz: number; // unit tangent
  rx: number; rz: number; // unit horizontal right
  yaw: number; // rotation about +Y so that local -Z points along the horizontal tangent
  halfWidth: number;
  branch: number; s: number; u: number;
}

export interface AmbienceSource {
  x: number; y: number; z: number;
  radius: number; // metres: full strength inside radius * 0.4, fades to zero at radius
  kind: 'waterfall';
}

/** Animated scenery registered by modules. update() must not allocate. */
export interface DynamicPart {
  update(dt: number, time: number, camera: THREE.Camera, world: WorldState | null): void;
  /** Rings / hazards / pickups visibility. */
  setMode?(mode: GameMode): void;
  dispose(): void;
}

export interface LightSource {
  x: number; y: number; z: number;
  color: string | number;
  /** Peak intensity in candela-like units for a PointLight (decay 2); the pool applies it as given. */
  intensity: number;
  distance: number;
  /** Optional animation: returns a 0..1+ multiplier for the current time (flicker, strobe, alarm pulse). */
  pulse?: (time: number) => number;
}

/**
 * The scene may only have ~8 real lights. Register ALL emitters (lamps, beacons, cores...) here; the pool
 * lights the nearest ones to the camera each frame. Registration is build-time only.
 */
export interface LightPool {
  readonly maxLights: number;
  add(source: LightSource): LightSource;
}

/** Static terrain model built by the generic terrain pass (available to modules that run after it). */
export interface GroundSampler {
  /** Height of the static terrain/cliff/seabed surface at world (x, z) near the course. -1000 when there is none. */
  heightAt(x: number, z: number): number;
}

export interface BuildContext {
  readonly id: PlayableTrackId;
  readonly layout: TrackLayout;
  readonly spline: TrackSpline;
  readonly materials: MaterialLibrary;
  readonly quality: QualityPreset;
  readonly q: QualityScale;
  readonly bus: EventBus;
  /** Static, merged geometry. */
  readonly kit: SceneKit;
  /** Parent of every animated object. */
  readonly root: THREE.Group;
  readonly lights: LightPool;
  /** Terrain heights for placing props on cliffs (filled in by the terrain pass before modules run). */
  readonly ground: GroundSampler;
  /** Tunnel shells, skylights and sea level exposed by the generic terrain pass (ADDITIVE, tracks/runtime package). */
  readonly terrain: TerrainApi;
  /** Shared TSL effect factories (waterfalls, beams, flames, cloth...). */
  readonly fx: FxLibrary;
  /** Push MistVolume entries for the VFX package (waterfall bases, plunge basins, cave mouths). */
  readonly mist: MistVolume[];
  /** Register waterfalls/curtains so ambience() can report proximity. */
  readonly waterfalls: AmbienceSource[];
  /** Seeded generator; same salt, same sequence. Never use Math.random. */
  rng(salt: string | number): () => number;
  /** Frame at (branch, s, u) lifted by h. Pass `out` to avoid allocation. */
  frame(branch: number, s: number, u?: number, h?: number, out?: TrackFrame): TrackFrame;
  /** Register an animated part (updated and disposed by the runtime). */
  addDynamic(part: DynamicPart): void;
}

export type SceneryModule = (ctx: BuildContext) => void;
