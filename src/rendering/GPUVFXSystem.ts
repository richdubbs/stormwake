/**
 * GPU particle and volumetric effects (spec 4.3, 8.2 world speed cues, set-piece splashes).
 *
 * All particle motion runs in compute shaders on storage buffers. The CPU only describes emitters
 * (a handful of commands per frame), so its cost does not grow with the particle count.
 *
 * Draw calls: spray (+ surface foam), mist/smoke/fire, mist volumes, glow, debris, weather.
 * Layers with nothing alive are hidden.
 */
import * as THREE from 'three/webgpu';
import { KT, type BoatState, type EnvironmentSpec, type MistVolume, type QualityPreset, type WaterSampler } from '../core/types';
import { damp, saturate, smoothstep } from '../core/math';
import type { IBoatVisual, IVFXSystem, VFXBurstKind } from '../core/contracts';
import type { EventBus } from '../core/EventBus';
import { BoatEmitters, type EmitSinks } from './vfx/boatEmitters';
import { BurstQueue, type BurstType } from './vfx/bursts';
import { EmitParams } from './vfx/commands';
import {
  budgetFor, COLOR_NEON, COLOR_PICKUP_CRIMSON, type PoolName, type QualityBudget,
} from './vfx/constants';
import { createDebrisLayer } from './vfx/debrisMaterial';
import { bindVFXEvents } from './vfx/events';
import { createGlowLayer } from './vfx/glowMaterial';
import { createSceneDepth, type VFXLayer } from './vfx/materialBase';
import { createMistLayer } from './vfx/mistMaterial';
import { createMistVolumeLayer, type MistVolumeLayer } from './vfx/mistVolumes';
import { createPool, FOAM_MAX_LIFE, type ParticlePool } from './vfx/pool';
import { createSprayLayer } from './vfx/sprayMaterial';
import { createSpriteAtlases, type SpriteAtlases } from './vfx/textures';
import { T, type Node } from './vfx/tsl';
import { CLOCK_PERIOD, createSharedUniforms, LightingState, type SharedUniforms } from './vfx/uniforms';
import { WaterProbe } from './vfx/waterPlane';
import { createWeatherLayer, type WeatherLayer } from './vfx/weather';

export type { BurstType } from './vfx/bursts';

export interface VFXStats {
  quality: QualityPreset;
  /** Simulated particle capacity (sum of the pools). */
  capacity: number;
  /** Particles spawned by the last update(). */
  spawned: number;
  commands: number;
  /** Commands or particles refused since creation because a per-frame limit was hit. */
  dropped: number;
  /** Draw calls the effects add this frame. */
  drawCalls: number;
}

/** The contract plus optional lighting and wiring hooks. */
export interface IStormVFXSystem extends IVFXSystem {
  burst(
    kind: BurstType, x: number, y: number, z: number, intensity: number,
    dirX?: number, dirY?: number, dirZ?: number,
  ): void;
  /** Same shape as IWaterSystem.setSun: direction points toward the sun. */
  setSun(direction: THREE.Vector3, color: THREE.Color, intensity: number): void;
  setAmbient(color: THREE.Color | string, intensity: number): void;
  setFog(color: THREE.Color | string, near: number, far: number): void;
  /**
   * Multiplier on the sun and sky light the particles receive (default 1, matched to the game's
   * pipeline). Only needed when a scene is lit noticeably brighter or dimmer than that.
   */
  setLightScale(scale: number): void;
  /** Lightning flash 0..1 (IRendererPipeline.flash()). */
  setFlash(intensity: number): void;
  /** Sun, ambient and fog in one go from a track's EnvironmentSpec. */
  setEnvironment(environment: EnvironmentSpec): void;
  /** Tint of aerated water, e.g. WaterOptics.foamColor. */
  setFoamTint(color: THREE.Color | string): void;
  /** Horizontal wind in m/s: slants the rain and drifts mist. */
  setWind(x: number, z: number): void;
  /** Override a boat's plume glow colour (e.g. the gold champion livery). */
  setBoatColor(boatId: number, color: THREE.Color | string | null): void;
  /**
   * Strength 0..1 of the see-through that keeps the player's boat readable when the camera follows
   * closely behind (default 1). Set 0 in photo mode, attract mode and cinematic cameras.
   */
  setChaseClearing(amount: number): void;
  /** Drive bursts from gameplay events. Returns an unsubscribe function. */
  bindEventBus(bus: EventBus): () => void;
  /** Music-reactive course neon spray: 0 (default) is the shipped white water, 1 is full neon. */
  setSpraySaturation(amount: number): void;
  /**
   * Music-reactive course effects: explosions without flame or red, and one low foam column for The Drop instead of
   * the geysers. `reduce` is Reduce Flashing. Off (default) leaves every effect as before. Not reset by clear().
   */
  setCourseSoftFx(on: boolean, reduce: boolean): void;
  /** Kill every live particle (track change, race restart). */
  clear(): void;
  stats(): VFXStats;
  /** Read a pool's storage buffers back from the GPU (tests and debugging only). */
  debugRead(pool: PoolName): Promise<{ posAge: Float32Array; velSeed: Float32Array; meta: Float32Array; floor: Float32Array }>;
}

interface Resources {
  budget: QualityBudget;
  pools: Record<PoolName, ParticlePool>;
  /** The spray layer in use: `plainSpray`, or `neonSpray` while the spray is saturated. */
  spray: VFXLayer;
  plainSpray: VFXLayer;
  /** Built on first use, over the same pool. */
  neonSpray: VFXLayer | null;
  mist: VFXLayer;
  glow: VFXLayer;
  debris: VFXLayer;
  volumes: MistVolumeLayer;
  weather: WeatherLayer;
  sinks: EmitSinks;
  kernels: Node[];
  dispatch: Node[];
}

/** Slot colours the soft course swaps in: its neon for the fire slot, magenta for the crimson pickup. */
const SOFT_SLOTS: ReadonlyArray<readonly [number, string, string]> = [
  // [slot, shipped colour, soft course colour]
  [COLOR_NEON, '#ff5a14', '#a85cff'],
  [COLOR_PICKUP_CRIMSON, '#ff2a4b', '#ff3ad8'],
];

/** Frames during which every layer stays visible so all pipelines are compiled up front. */
const WARM_FRAMES = 3;
const MAX_DT = 1 / 20;

class VFXSystem implements IStormVFXSystem {
  readonly group = new THREE.Group();

  private readonly uniforms: SharedUniforms = createSharedUniforms();
  private readonly lighting = new LightingState(this.uniforms);
  private readonly atlases: SpriteAtlases = createSpriteAtlases();
  private readonly sceneDepth = createSceneDepth();
  private readonly water = new WaterProbe(this.uniforms);
  private readonly emitters = new BoatEmitters();
  private readonly bursts = new BurstQueue();
  private res: Resources;
  private quality: QualityPreset;
  private disposed = false;

  private mistVolumes: readonly MistVolume[] = [];
  private rainTarget = 0;
  private rain = 0;
  private windOverride = false;
  private waterSource: WaterSampler | null = null;
  private soft = false;
  private spraySaturation = 0;
  private readonly uNeon: Node = T.uniform(0);
  private readonly boatColorOverride: (THREE.Color | null)[] = Array.from({ length: 12 }, () => null);

  private frame = 0;
  private time = 0;
  /**
   * Time the particles have actually been simulated: the sum of the clamped steps. Ages advance on
   * this clock, so pool lifetimes must too. On the render clock, a tab switch or a run of frames
   * slower than 20 fps would declare pools dead while their particles are still alive: they would
   * freeze, vanish, and reappear as ghosts when the pool next spawned.
   */
  private clock = 0;
  /** Set by clear(): dispatch every pool once so the wiped storage reaches the GPU. */
  private flush = false;
  private spawned = 0;
  private lastBoats: readonly BoatState[] = [];
  private readonly cameraPosition = new THREE.Vector3();
  private readonly previousCamera = new THREE.Vector3();
  private readonly cameraStep = new THREE.Vector3();
  private readonly cameraVelocity = new THREE.Vector3();
  private cameraPrimed = false;
  private travel = 0;
  private speedFactor = 0;
  private readonly unbinders: (() => void)[] = [];

  constructor(private readonly renderer: THREE.WebGPURenderer, quality: QualityPreset) {
    this.group.name = 'vfx';
    this.group.matrixAutoUpdate = false;
    this.quality = quality;
    this.res = this.build(quality);
  }

  private build(quality: QualityPreset): Resources {
    // Read at every build: the renderer has settled on its backend by the time it has been initialised.
    const backend = this.renderer.backend as unknown as { isWebGPUBackend?: boolean };
    const budget = budgetFor(quality, backend.isWebGPUBackend === true);
    const u = this.uniforms;
    const pools: Record<PoolName, ParticlePool> = {
      spray: createPool('spray', budget.spray, u),
      mist: createPool('mist', budget.mist, u),
      glow: createPool('glow', budget.glow, u),
      debris: createPool('debris', budget.debris, u),
    };
    const depth = budget.softDepth ? this.sceneDepth.node : null;
    const spray = createSprayLayer(pools.spray, u, this.atlases, depth);
    const mist = createMistLayer(pools.mist, u, this.atlases, depth);
    const glow = createGlowLayer(pools.glow, u, depth);
    const debris = createDebrisLayer(pools.debris, u);
    const volumes = createMistVolumeLayer(u, this.atlases, depth, budget.volumePuffs);
    const weather = createWeatherLayer(u, depth, budget.rain, budget.speedDrops, budget.rainAlpha);
    volumes.set(this.mistVolumes);
    this.group.add(debris.mesh, volumes.mesh, mist.mesh, spray.mesh, glow.mesh, weather.mesh);
    this.emitters.setBudget(budget);
    this.bursts.setBudget(budget);
    this.frame = 0;
    const res: Resources = {
      budget, pools, spray, plainSpray: spray, neonSpray: null, mist, glow, debris, volumes, weather,
      sinks: {
        spray: pools.spray.commands, mist: pools.mist.commands, glow: pools.glow.commands,
        debris: pools.debris.commands, params: new EmitParams(),
      },
      kernels: [pools.spray.kernel, pools.mist.kernel, pools.glow.kernel, pools.debris.kernel],
      dispatch: [],
    };
    this.selectSpray(res);
    return res;
  }

  /** Put the plain or the neon spray mesh in the group. Both draw the same pool; each is compiled once. */
  private selectSpray(res: Resources): void {
    const neon = this.spraySaturation > 0;
    if (neon && !res.neonSpray) {
      const depth = res.budget.softDepth ? this.sceneDepth.node : null;
      res.neonSpray = createSprayLayer(res.pools.spray, this.uniforms, this.atlases, depth, this.uNeon);
    }
    const next = neon ? res.neonSpray! : res.plainSpray;
    if (next === res.spray) return;
    this.group.remove(res.spray.mesh);
    next.mesh.visible = res.spray.mesh.visible;
    res.spray = next;
    this.group.add(next.mesh);
    // Compile it up front, like the layers built with the system.
    this.frame = 0;
  }

  private release(res: Resources): void {
    for (const layer of [res.plainSpray, res.neonSpray, res.mist, res.glow, res.debris, res.volumes, res.weather]) {
      if (!layer) continue;
      this.group.remove(layer.mesh);
      layer.dispose();
    }
    for (const pool of Object.values(res.pools)) pool.dispose();
  }

  async init(): Promise<void> {
    // Compile the compute pipelines now (an empty spawn window leaves every slot dead).
    for (const pool of Object.values(this.res.pools)) {
      pool.uTotal.value = 0;
      pool.uCommandCount.value = 0;
      pool.uStart.value = 0;
    }
    this.uniforms.dt.value = 0;
    await this.renderer.computeAsync(this.res.kernels);
  }

  burst(
    kind: VFXBurstKind | BurstType, x: number, y: number, z: number, intensity: number,
    dirX = 0, dirY = 0, dirZ = 0,
  ): void {
    this.bursts.push(this.soft ? softKind(kind) : kind, x, y, z, intensity, dirX, dirY, dirZ);
  }

  setSpraySaturation(amount: number): void {
    if (this.disposed) return;
    this.spraySaturation = Number.isFinite(amount) ? saturate(amount) : 0;
    this.uNeon.value = this.spraySaturation;
    this.lighting.setSpraySaturation(this.spraySaturation);
    this.selectSpray(this.res);
  }

  setCourseSoftFx(on: boolean, reduce: boolean): void {
    this.bursts.setReduceFlash(on && reduce);
    if (on === this.soft) return;
    this.soft = on;
    for (const [slot, shipped, soft] of SOFT_SLOTS) this.uniforms.boatColorData[slot]!.set(on ? soft : shipped);
  }

  bindEventBus(bus: EventBus): () => void {
    const system = this;
    const off = bindVFXEvents({
      get boats() {
        return system.lastBoats;
      },
      get soft() {
        return system.soft;
      },
      emit: (kind, x, y, z, intensity, dx, dy, dz, color) => {
        this.bursts.push(kind, x, y, z, intensity, dx, dy, dz, color ?? -1);
      },
      resetBoatHistory: (id) => this.emitters.resetBoat(id),
    }, bus);
    this.unbinders.push(off);
    return () => {
      const i = this.unbinders.indexOf(off);
      if (i >= 0) this.unbinders.splice(i, 1);
      off();
    };
  }

  setMistVolumes(volumes: readonly MistVolume[]): void {
    this.mistVolumes = volumes.slice();
    this.res.volumes.set(this.mistVolumes);
  }

  setRain(amount: number): void {
    this.rainTarget = saturate(amount);
  }

  setSun(direction: THREE.Vector3, color: THREE.Color, intensity: number): void {
    this.lighting.setSun(direction, color, intensity);
  }

  setAmbient(color: THREE.Color | string, intensity: number): void {
    this.lighting.setAmbient(color, intensity);
  }

  setFog(color: THREE.Color | string, near: number, far: number): void {
    this.lighting.setFog(color, near, far);
  }

  setLightScale(scale: number): void {
    this.lighting.setLightScale(scale);
  }

  setFlash(intensity: number): void {
    this.lighting.setFlash(intensity);
  }

  setEnvironment(environment: EnvironmentSpec): void {
    this.lighting.setEnvironment(environment);
    this.setRain(environment.rain);
    // A new track: jump straight to its weather.
    this.rain = this.rainTarget;
    if (!this.windOverride) {
      const strength = environment.storm ? 9 : 3.5;
      (this.uniforms.wind.value as THREE.Vector3).set(strength, 0, strength * 0.35);
    }
  }

  setFoamTint(color: THREE.Color | string): void {
    this.lighting.setFoamTint(color);
  }

  setWind(x: number, z: number): void {
    this.windOverride = true;
    (this.uniforms.wind.value as THREE.Vector3).set(x, 0, z);
  }

  setBoatColor(boatId: number, color: THREE.Color | string | null): void {
    if (boatId < 0 || boatId >= this.boatColorOverride.length) return;
    this.boatColorOverride[boatId] = color === null ? null : new THREE.Color(color);
    // Force the livery colour to be re-read.
    this.emitters.glowChanged(boatId, '');
    if (color !== null) this.uniforms.boatColorData[boatId]!.copy(this.boatColorOverride[boatId]!);
  }

  setChaseClearing(amount: number): void {
    this.uniforms.clearing.value = saturate(amount);
  }

  setQuality(quality: QualityPreset): void {
    if (quality === this.quality || this.disposed) return;
    this.quality = quality;
    this.release(this.res);
    this.res = this.build(quality);
    this.emitters.reset();
  }

  clear(): void {
    this.bursts.clear();
    this.emitters.reset();
    this.cameraPrimed = false;
    for (const pool of Object.values(this.res.pools)) {
      pool.commands.clear();
      // Zeroed storage means every slot is dead.
      pool.meta.value.array.fill(0);
      pool.meta.value.needsUpdate = true;
    }
    this.flush = true;
  }

  update(
    dt: number, time: number, camera: THREE.PerspectiveCamera,
    boats: readonly BoatState[], visuals: readonly (IBoatVisual | undefined)[], water: WaterSampler,
  ): void {
    if (this.disposed) return;
    const res = this.res;
    const u = this.uniforms;
    const step = Math.min(Math.max(dt, 0), MAX_DT);
    if (time < this.time - 1) this.emitters.reset(); // the clock restarted
    this.time = time;
    this.lastBoats = boats;
    if (water !== this.waterSource) {
      this.waterSource = water;
      this.emitters.reset();
    }
    this.water.bind(water, time);

    camera.updateWorldMatrix(true, false);
    this.cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    this.updateCameraMotion(step);

    u.time.value = time;
    u.dt.value = step;

    let player: BoatState | undefined;
    for (let i = 0; i < boats.length; i++) {
      const boat = boats[i]!;
      if (boat.isPlayer) player = boat;
      if (boat.id < 12 && !this.boatColorOverride[boat.id]) {
        const livery = boat.spec.liveries[boat.liveryIndex] ?? boat.spec.liveries[0];
        if (this.emitters.glowChanged(boat.id, livery.glow)) u.boatColorData[boat.id]!.set(livery.glow);
      }
    }
    if (player) {
      (u.playerPos.value as THREE.Vector3).copy(player.position);
      u.playerSlot.value = player.id;
    } else {
      // No player in the list (menu flyovers): park the see-through far away, or it would keep
      // thinning spray wherever the last player happened to be.
      (u.playerPos.value as THREE.Vector3).set(0, -1e5, 0);
      u.playerSlot.value = -1;
    }

    this.spawned = 0;
    if (step > 0) {
      this.frame++;
      this.clock += step;
      u.clock.value = this.clock % CLOCK_PERIOD;
      u.frame.value = this.frame >>> 0;
      const pools = res.pools;
      pools.spray.commands.begin();
      pools.mist.commands.begin();
      pools.glow.commands.begin();
      pools.debris.commands.begin();
      this.emitters.update(step, this.cameraPosition, boats, visuals, this.water, res.sinks, this.bursts);

      res.dispatch.length = 0;
      this.prepare(pools.spray, FOAM_MAX_LIFE, res.dispatch);
      this.prepare(pools.mist, 0, res.dispatch);
      this.prepare(pools.glow, 0, res.dispatch);
      this.prepare(pools.debris, 0, res.dispatch);
      if (res.dispatch.length > 0) this.renderer.compute(res.dispatch);
      this.flush = false;
    }

    // Visibility: hide layers with nothing alive (they would still cost a draw call).
    const warm = this.frame <= WARM_FRAMES;
    const clock = this.clock;
    res.spray.mesh.visible = warm || clock < res.pools.spray.commands.aliveUntil;
    res.mist.mesh.visible = warm || clock < res.pools.mist.commands.aliveUntil;
    res.glow.mesh.visible = warm || clock < res.pools.glow.commands.aliveUntil;
    res.debris.mesh.visible = warm || clock < res.pools.debris.commands.aliveUntil;

    const volumes = res.volumes.update(time, this.cameraPosition);
    res.volumes.mesh.visible = volumes > 0 || warm;
    if (warm && volumes === 0) (res.volumes.mesh as THREE.Mesh & { count: number }).count = 1;

    this.rain = damp(this.rain, this.rainTarget, 2.5, step);
    // Droplets whip past the frame above 150 kt, gated on the player so flyovers stay clean.
    const cameraKnots = this.cameraVelocity.length() / KT;
    const playerKnots = player ? player.speed / KT : 0;
    const target = smoothstep(148, 205, Math.min(cameraKnots, playerKnots * 1.12 + 6));
    this.speedFactor = damp(this.speedFactor, target, 6, step);
    const weather = res.weather.update(
      this.rain < 0.002 ? 0 : this.rain, this.speedFactor < 0.01 ? 0 : this.speedFactor, this.travel, time,
    );
    res.weather.mesh.visible = weather || warm;
    if (warm && !weather) (res.weather.mesh as THREE.Mesh & { count: number }).count = 1;
  }

  private prepare(pool: ParticlePool, extraLife: number, dispatch: Node[]): void {
    const commands = pool.commands;
    commands.end(this.clock, extraLife);
    pool.uStart.value = commands.start >>> 0;
    pool.uTotal.value = commands.total >>> 0;
    pool.uCommandCount.value = commands.count;
    this.spawned += commands.total;
    // A pool with nothing alive and nothing to spawn does not need its dispatch.
    if (commands.total > 0 || this.clock < commands.aliveUntil || this.frame <= 1 || this.flush) dispatch.push(pool.kernel);
  }

  private updateCameraMotion(dt: number): void {
    const velocity = this.uniforms.camVel.value as THREE.Vector3;
    if (!this.cameraPrimed) {
      this.cameraPrimed = true;
      this.previousCamera.copy(this.cameraPosition);
      this.cameraVelocity.set(0, 0, 0);
    } else if (dt > 0) {
      this.cameraStep.copy(this.cameraPosition).sub(this.previousCamera);
      this.previousCamera.copy(this.cameraPosition);
      // A jump faster than 200 m/s is a camera cut, not motion.
      if (this.cameraStep.lengthSq() > (200 * dt) ** 2 + 1) {
        this.cameraVelocity.set(0, 0, 0);
      } else {
        this.travel += this.cameraStep.length();
        this.cameraStep.divideScalar(dt);
        const blend = 1 - Math.exp(-14 * dt);
        this.cameraVelocity.lerp(this.cameraStep, blend);
      }
    }
    velocity.copy(this.cameraVelocity);
  }

  stats(): VFXStats {
    const pools = Object.values(this.res.pools);
    const layers = [this.res.spray, this.res.mist, this.res.glow, this.res.debris, this.res.volumes, this.res.weather];
    let drawCalls = 0;
    for (const layer of layers) {
      if (layer.mesh.visible && (layer.mesh as THREE.Mesh & { count: number }).count > 0) drawCalls++;
    }
    return {
      quality: this.quality,
      capacity: pools.reduce((sum, p) => sum + p.count, 0),
      spawned: this.spawned,
      commands: pools.reduce((sum, p) => sum + p.commands.count, 0),
      dropped: pools.reduce((sum, p) => sum + p.commands.dropped, 0),
      drawCalls,
    };
  }

  async debugRead(name: PoolName): Promise<{ posAge: Float32Array; velSeed: Float32Array; meta: Float32Array; floor: Float32Array }> {
    const pool = this.res.pools[name];
    const read = async (node: Node): Promise<Float32Array> =>
      new Float32Array((await this.renderer.getArrayBufferAsync(node.value)) as ArrayBuffer);
    return {
      posAge: await read(pool.posAge),
      velSeed: await read(pool.velSeed),
      meta: await read(pool.meta),
      floor: await read(pool.floorBuf),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.unbinders) off();
    this.unbinders.length = 0;
    this.release(this.res);
    this.atlases.water.dispose();
    this.atlases.puff.dispose();
    this.sceneDepth.dispose();
    this.group.removeFromParent();
    this.lastBoats = [];
  }
}

/** Direct burst() calls on the soft course get the same replacements as the events. */
function softKind(kind: VFXBurstKind | BurstType): VFXBurstKind | BurstType {
  return kind === 'explosion' ? 'softExplosion' : kind === 'geyser' ? 'foamColumn' : kind;
}

export function createVFXSystem(renderer: THREE.WebGPURenderer, quality: QualityPreset): IStormVFXSystem {
  return new VFXSystem(renderer, quality);
}
