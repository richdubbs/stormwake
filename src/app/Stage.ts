/** Owns the one camera and wires the active World into the pipeline, materials and particles. */
import * as THREE from 'three/webgpu';
import type { BoatState } from '../core/types';
import type { IBoatVisual, WorldState } from '../core/contracts';
import type { ForgeMaterialLibrary } from '../rendering/ProceduralPBRForge';
import type { IStormVFXSystem } from '../rendering/GPUVFXSystem';
import type { RendererPipeline } from '../rendering/RendererPipeline';
import type { World } from './World';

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

  constructor(
    readonly pipeline: RendererPipeline,
    readonly materials: ForgeMaterialLibrary,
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
    this.materials.setCaustics(optics.causticStrength, optics.causticDepth);
    world.water.setSun(pipeline.sunDirection, pipeline.sunColor, env.sunIntensity);
    world.water.setEnvironmentMap(pipeline.environmentMap());
    return true;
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
    world.runtime.update(f.dt, f.time, camera, f.world);
    this.materials.update(f.time, pipeline.sunDirection);
    const flash = pipeline.flash();
    world.water.setFlash(flash);
    vfx.setFlash(flash);
    world.water.update(f.dt, f.time, camera, f.focus, f.boats);
    const amb = world.runtime.ambience(camera.position);
    this.ambience = amb;
    vfx.setRain(world.entry.environment.rain * (1 - amb.tunnel));
    vfx.update(f.dt, f.time, camera, f.boats, f.visuals, world.field);
    pipeline.update(f.dt, f.time, f.focus);
    pipeline.render();
  }
}
