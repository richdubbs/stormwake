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
import type { BasePreset } from '../../../core/quality';
import type { TripUniforms } from '../../../rendering/trip/TripUniforms';
import type { GameMode, MistVolume, PlayableTrackId, QualityPreset, TrackLayout } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { TerrainApi } from '../terrain/api';
import type { FxLibrary } from './fx';
import type { SceneKit } from './SceneKit';

export interface QualityScale {
  quality: BasePreset;
  /** Count multiplier for decorative instances: ultra 1, high 0.75, medium 0.5, low 0.3. */
  density: number;
  /** Radial/segment multiplier for curved detail: ultra 1, high 0.85, medium 0.65, low 0.5. */
  detail: number;
  castShadow: boolean;
}

export function qualityScale(quality: QualityPreset): QualityScale {
  switch (quality) {
    case 'extreme': return { quality: 'ultra', density: 1, detail: 1, castShadow: true }; // scenery is Ultra's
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

/**
 * ADDITIVE (tracks/budget): where a part's visuals are, so the runtime can hide them by distance. World-space sphere
 * (`x y z radius`) that covers EVERYTHING in `objects` over its whole motion; `cullDist` is the distance from the sphere
 * surface beyond which the objects are hidden (default: chosen from the object size). Parts without bounds are covered
 * automatically from their meshes' own bounding spheres (instanced meshes: from the instance matrices).
 */
export interface PartBounds {
  x: number; y: number; z: number;
  radius: number;
  cullDist?: number;
  /** The meshes/groups the bounds apply to (hidden through their layer mask, never `visible`). */
  objects: readonly THREE.Object3D[];
}

/** Animated scenery registered by modules. update() must not allocate. */
export interface DynamicPart {
  update(dt: number, time: number, camera: THREE.Camera, world: WorldState | null): void;
  /** Rings / hazards / pickups visibility. */
  setMode?(mode: GameMode): void;
  dispose(): void;
  /** Optional explicit bounds (see PartBounds); read once after the build. */
  bounds?: PartBounds;
}

/** Cone of a spot emitter: unit-ish direction (the pool normalises it) and the cone HALF angle in radians. */
export interface LightSpot {
  dx: number; dy: number; dz: number;
  /** Cone half angle, radians (0.38-0.52 = 22-30 degrees reads as a floodlight; clamped to < pi/2). */
  angle: number;
  /** 0..1, fraction of the cone that is soft edge (default 0.35). */
  penumbra?: number;
}

export interface LightSource {
  x: number; y: number; z: number;
  color: string | number;
  /** Peak intensity in candela (PointLight / SpotLight, decay 2); the pool applies it as given. */
  intensity: number;
  distance: number;
  /** Optional animation: returns a 0..1+ multiplier for the current time (flicker, strobe, alarm pulse). */
  pulse?: (time: number) => number;
  /** The owner moves this emitter up and down (a floating canister): the pool re-reads `y` every frame. */
  moving?: boolean;
  /** Makes this emitter a SpotLight (competes for the pool's spot slots). Absent = omnidirectional point. */
  spot?: LightSpot;
  /**
   * Strength of the volumetric light shaft the render pipeline draws through rain mist for this emitter
   * (`light.userData.volumetric`). Default: 1 for spot sources, 0 (no beam) for point sources.
   * Use ~0.6 for rotating alarm beacons, ~1 for floodlights.
   */
  volumetric?: number;
}

/** Spot descriptor aiming from (x, y, z) at (tx, ty, tz): `{ ...at, spot: aimSpot(...) }`. Build-time only. */
export function aimSpot(
  x: number, y: number, z: number, tx: number, ty: number, tz: number, angle: number, penumbra?: number,
): LightSpot {
  const dx = tx - x;
  const dy = ty - y;
  const dz = tz - z;
  const l = Math.hypot(dx, dy, dz) || 1;
  return penumbra === undefined
    ? { dx: dx / l, dy: dy / l, dz: dz / l, angle }
    : { dx: dx / l, dy: dy / l, dz: dz / l, angle, penumbra };
}

/**
 * The scene may only have ~8 real lights (a fixed set of spot + point lights, see runtime/LightPool.ts).
 * Register ALL emitters (lamps, beacons, cores...) here; the pool lights the most relevant ones to the
 * camera each frame. Registration is build-time only.
 */
export interface LightPool {
  /** Total real lights the pool owns (spot + point slots), never more than 8. */
  readonly maxLights: number;
  add(source: LightSource): LightSource;
}

/** Static terrain model built by the generic terrain pass (available to modules that run after it). */
export interface GroundSampler {
  /** Height of the static terrain/cliff/seabed surface at world (x, z) near the course. -1000 when there is none. */
  heightAt(x: number, z: number): number;
}

/**
 * What floating props need from the course water (water/AnalyticalWaves WaterField satisfies it): the vertical wave
 * motion at an authored anchor. `scale` is swellScale() there, `mainS` the main-line distance or -1 on a side branch.
 */
export interface FloatingWater {
  floatOffset(x: number, y: number, z: number, t: number, scale: number, mainS: number): number;
  /** Non-null on a beat course (WaterField). */
  readonly beatSwellField?: object | null;
}

/** Drawn boats, indexed by boat id (IBoatVisual satisfies the entry: its root carries the interpolated pose). */
export type SceneryBoats = ArrayLike<
  { readonly root: { readonly position: THREE.Vector3; readonly quaternion: THREE.Quaternion } } | undefined
>;

/** Holder the runtime fills each frame (TrackRuntime.setBoats): the magnet grab flies canisters into these boats. */
export interface SceneryBoatSlot {
  list: SceneryBoats | null;
}

export interface BuildContext {
  readonly id: PlayableTrackId;
  readonly layout: TrackLayout;
  readonly spline: TrackSpline;
  readonly materials: MaterialLibrary;
  readonly quality: BasePreset;
  readonly q: QualityScale;
  readonly bus: EventBus;
  /** Music-reactive course: the App's trip uniforms (TrackRuntimeOptions.trip). */
  readonly trip?: TripUniforms;
  /** Course water for floating props; absent on bare contexts (props then stay at their authored height). */
  readonly water?: FloatingWater;
  /** Drawn boat poses for the magnet grab; empty until the app calls TrackRuntime.setBoats. */
  readonly boats?: SceneryBoatSlot;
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
