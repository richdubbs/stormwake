/** Owns the one camera and wires the active World into the pipeline, materials and particles. */
import * as THREE from 'three/webgpu';
import type { BoatState } from '../core/types';
import type { IBoatVisual, WorldState } from '../core/contracts';
import type { IStormVFXSystem } from '../rendering/GPUVFXSystem';
import type { RendererPipeline } from '../rendering/RendererPipeline';
import type { World } from './World';

/**
 * Neon strength of the spray on the music-reactive course (0 keeps the shipped colour clamp; anything above it also
 * selects the course's own spray material, which TRIP_SPRAY_OPACITY relies on). Nearly nothing on purpose: the neon
 * share is light ADDED to the spray, and it tinted every plume into a lavender cloud over the route.
 */
export const TRIP_SPRAY_SATURATION = 0.03;
/**
 * Share of the sun and sky light the particles get on that course. Its water is dark, so spray lit as on the other
 * courses stood out as pale clouds that hid the route.
 */
export const TRIP_SPRAY_LIGHT = 0.11;
/**
 * How much of what is behind it that course's spray covers, as a share of the shipped spray. On a dark course the
 * full cover read as haze over large parts of the view; thinned, the route and the rivals show through it.
 */
export const TRIP_SPRAY_OPACITY = 0.4;
/** The material name of the spray's neon variant (rendering/vfx/sprayMaterial), which no other course draws with. */
const TRIP_SPRAY_MATERIAL = 'vfx.spray.neon';

export interface StageFrame {
  dt: number; // 0 while paused: effects hold still
  time: number; // the water clock (sim time during a race)
  focus: THREE.Vector3;
  boats: readonly BoatState[];
  visuals: readonly (IBoatVisual | undefined)[];
  world: WorldState | null;
}

export class Stage {
  /** One camera for menus and races: a new camera object would rebuild the whole post graph. */
  readonly camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.4, 14000);
  active: World | null = null;
  ambience: { tunnel: number; waterfall: number } = { tunnel: 0, waterfall: 0 };
  /** Resolved Reduce Flashing: it softens the music-reactive course's explosions. */
  private reduceFlashing = false;

  constructor(
    readonly pipeline: RendererPipeline,
    readonly vfx: IStormVFXSystem,
  ) {
    this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.camera.updateProjectionMatrix();
  }

  /** Switch the rendered course. Returns true when it changed (the caller should then compile()). */
  activate(world: World): boolean {
    if (this.active === world) return false;
    this.active = world;
    const env = world.entry.environment;
    const optics = world.entry.optics;
    const { pipeline, vfx } = this;
    world.scene.add(vfx.group);
    pipeline.applyEnvironment(world.scene, env);
    pipeline.setView(world.scene, this.camera);
    pipeline.clearLensWater();
    vfx.clear();
    vfx.setEnvironment(env);
    vfx.setFoamTint(optics.foamColor);
    vfx.setMistVolumes(world.runtime.mistVolumes);
    vfx.setSun(pipeline.sunDirection, pipeline.sunColor, env.sunIntensity);
    this.applyCourseFx();
    world.materials.setCaustics(optics.causticStrength, optics.causticDepth);
    world.water.setSun(pipeline.sunDirection, pipeline.sunColor, env.sunIntensity);
    world.water.setEnvironmentMap(pipeline.environmentMap());
    return true;
  }

  /** Lets go of the active course, so that it can be disposed. Nothing renders until activate() is called again. */
  release(): void {
    if (!this.active) return;
    this.vfx.clear();
    this.vfx.setMistVolumes([]);
    this.vfx.group.removeFromParent();
    this.active = null;
  }

  setReduceFlashing(reduce: boolean): void {
    if (reduce === this.reduceFlashing) return;
    this.reduceFlashing = reduce;
    this.applyCourseFx();
  }

  /** vfx.clear() resets neither of these, so every course (and every menu backdrop) sets both. */
  private applyCourseFx(): void {
    const trip = !!this.active?.trip;
    this.vfx.setSpraySaturation(trip ? TRIP_SPRAY_SATURATION : 0);
    this.vfx.setLightScale(trip ? TRIP_SPRAY_LIGHT : 1);
    this.vfx.setCourseSoftFx(trip, trip && this.reduceFlashing);
  }

  /**
   * Thin the course's spray. Asked every frame because a change of quality builds new particle materials. Only the
   * neon variant is touched, so the other courses' spray is exactly the shipped one.
   */
  private thinTripSpray(): void {
    const layers = this.vfx.group?.children;
    if (!layers) return;
    for (let i = 0; i < layers.length; i++) {
      const material = (layers[i] as THREE.Mesh).material as THREE.Material | undefined;
      if (material?.name === TRIP_SPRAY_MATERIAL) material.opacity = TRIP_SPRAY_OPACITY;
    }
  }

  /** Clear transient effects (race restart or a cut to another backdrop). */
  resetEffects(): void {
    this.vfx.clear();
    this.pipeline.clearLensWater();
    this.pipeline.setSpeedEffects(0, 0);
  }

  frame(f: StageFrame): void {
    const world = this.active;
    if (!world) return;
    const { pipeline, vfx, camera } = this;
    camera.updateMatrixWorld();
    world.runtime.setBoats(f.visuals); // visuals[i] is boat i: a collected canister flies into its collector
    world.runtime.update(f.dt, f.time, camera, f.world);
    world.materials.update(f.time, pipeline.sunDirection);
    const flash = pipeline.flash();
    world.water.setFlash(flash);
    vfx.setFlash(flash);
    world.water.update(f.dt, f.time, camera, f.focus, f.boats);
    const amb = world.runtime.ambience(camera.position);
    this.ambience = amb;
    vfx.setRain(world.entry.environment.rain * (1 - amb.tunnel));
    vfx.update(f.dt, f.time, camera, f.boats, f.visuals, world.field);
    if (world.trip) this.thinTripSpray();
    pipeline.setRainExposure(1 - amb.tunnel); // no new rain on the lens under a roof
    pipeline.update(f.dt, f.time, f.focus);
    world.water.setSunShadows(pipeline.sunShadows()); // read only by the HIGH QUALITY water
    pipeline.render();
  }
}
