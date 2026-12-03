/**
 * STORMWAKE render pipeline (spec 4.1, 4.4, 6, 11): WebGPURenderer with a WebGL2 fallback, the
 * sky / sun / shadow / fog / IBL environment of a track, the lightning director, and the MRT
 * post graph of PostEffectsTSL.ts.
 *
 * Call order each frame: update(dt, time, focus) then render().
 * Per track: applyEnvironment(scene, env), setView(scene, camera), await compile().
 *
 * HIGH QUALITY ('extreme') is the player's choice; activeQuality is what gets built (HIGH without core WebGPU).
 * A nebula-sky environment, or setTripMode(true), adds the music-reactive post steps. Their only inputs are the
 * governed values of setTripEffects.
 *
 * Sun angles follow three.js spherical coordinates: azimuth 0 = toward +Z, 90 = toward +X.
 */
import * as THREE from 'three/webgpu';
import type { GpuFailure, IRendererPipeline, RendererOptions } from '../core/contracts';
import type { EventBus } from '../core/EventBus';
import type { TripEffects } from '../core/flashSafety';
import type { EnvironmentSpec, PhotoParams, QualityPreset, RenderStats } from '../core/types';
import { clamp, damp, DEG, saturate, smoothstep } from '../core/math';
import { baseQuality, effectiveQuality, extremeKnob, type GpuCaps } from '../core/quality';
import { reportDrawScale } from './drawScale';
import {
  createPostGraph, featuresForQuality, PostUniforms, ScenePassCache, type PostFeatures, type PostGraph,
} from './PostEffectsTSL';
import { isNebulaSky } from './SkyNebula';
import { PostTripUniforms } from './trip/PostTrip';
import type { TripUniforms } from './trip/TripUniforms';
import { AtmosphereUniforms, createAtmosphereFogNode } from './WeatherFog';
import { LightningDirector } from './WeatherLightning';
import { LensDropletLayer } from './WeatherLensDroplets';
import { SkyRig } from './SkyRig';
import { SkySunRig } from './SkySunRig';
import { VolumetricBeams } from './WeatherBeams';

export interface RendererPipelineOptions extends RendererOptions {
  /** Skip WebGPU and use the WebGL2 backend (diagnostics). */
  forceWebGL?: boolean;
}

/** Highest device pixel ratio rendered at resolution scale 1. */
const MAX_BASE_PIXEL_RATIO = 1.5;
export const MIN_RESOLUTION_SCALE = 0.6;
export const MAX_RESOLUTION_SCALE = 2;
/** Scales up to this are never capped. */
const UNCAPPED_SCALE = 1.25;
/** Above UNCAPPED_SCALE the drawing buffer stays within a 4K frame's pixels and this many per side. */
export const MAX_BUFFER_PIXELS = 3840 * 2160;
export const MAX_BUFFER_SIDE = 8192;

export function clampResolutionScale(scale: number): number {
  return Number.isFinite(scale) && scale > 0 ? clamp(scale, MIN_RESOLUTION_SCALE, MAX_RESOLUTION_SCALE) : 1;
}

/**
 * Device pixel ratio to render a `width` x `height` CSS-pixel view at. Above UNCAPPED_SCALE it is limited by
 * MAX_BUFFER_PIXELS and MAX_BUFFER_SIDE, but is never lower than what UNCAPPED_SCALE itself gives.
 */
export function renderPixelRatio(devicePixelRatio: number, width: number, height: number, scale: number): number {
  const base = Math.min(devicePixelRatio > 0 ? devicePixelRatio : 1, MAX_BASE_PIXEL_RATIO);
  const asked = clampResolutionScale(scale);
  if (asked <= UNCAPPED_SCALE) return base * asked;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const cap = Math.min(Math.sqrt(MAX_BUFFER_PIXELS / (w * h)), MAX_BUFFER_SIDE / w, MAX_BUFFER_SIDE / h);
  return Math.max(base * UNCAPPED_SCALE, Math.min(base * asked, cap));
}

/** HIGH QUALITY knob 'supersample': the frame is drawn this much larger per side and filtered down to the screen. */
export const SUPERSAMPLE_FACTOR = 1.25;
/** Supersampling never takes the drawing buffer past this many pixels: 1080p at 1.25. */
export const SUPERSAMPLE_MAX_PIXELS = 2400 * 1350;

/**
 * `ratio` (from renderPixelRatio) raised by `factor` within SUPERSAMPLE_MAX_PIXELS. It is never lowered, so a
 * screen that already has more pixels than that is drawn as before.
 */
export function supersampledPixelRatio(ratio: number, width: number, height: number, factor: number): number {
  if (!(factor > 1)) return ratio;
  const cap = Math.sqrt(SUPERSAMPLE_MAX_PIXELS / (Math.max(1, width) * Math.max(1, height)));
  return Math.max(ratio, Math.min(ratio * factor, cap));
}

/** Image-based lighting strength under the nebula, and the sky luminance that starts to bloom there. */
const NEBULA_ENVIRONMENT_INTENSITY = 1;
const NEBULA_SKY_BLOOM_FLOOR = 0.9;

const NO_SHADOWS: readonly THREE.DirectionalLightShadow[] = Object.freeze([]);

/** What three hands its device-lost and uncaptured-error callbacks. */
interface GpuFailureInfo {
  api?: string;
  type?: string;
  reason?: string | null;
  message?: string;
}

export async function createRendererPipeline(
  container: HTMLElement, opts: RendererPipelineOptions,
): Promise<RendererPipeline> {
  const forceWebGL = opts.forceWebGL === true || !(await hasWebGPUAdapter());
  const renderer = new THREE.WebGPURenderer({
    antialias: false, powerPreference: 'high-performance', forceWebGL, trackTimestamp: opts.trackTimestamp === true,
  });
  await renderer.init();
  return new RendererPipeline(renderer, container, opts);
}

async function hasWebGPUAdapter(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu) return false;
    return (await navigator.gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

export class RendererPipeline implements IRendererPipeline {
  readonly renderer: THREE.WebGPURenderer;
  readonly isWebGPU: boolean;
  /** Unit vector toward the sun of the applied environment. */
  readonly sunDirection = new THREE.Vector3(0.3, 0.6, -0.74).normalize();
  readonly sunColor = new THREE.Color(1, 1, 1);

  private readonly bus: EventBus;
  private readonly uniforms = new PostUniforms();
  private readonly passes = new ScenePassCache();
  private readonly atmosphere = new AtmosphereUniforms();
  private readonly fogNode: THREE.Node;
  private readonly sky: SkyRig;
  private readonly lens = new LensDropletLayer();
  private readonly lightning = new LightningDirector();
  private readonly beams = new VolumetricBeams();
  private readonly postTrip = new PostTripUniforms();
  private readonly caps: Readonly<GpuCaps>;
  private readonly failureListeners = new Set<(failure: GpuFailure) => void>();
  private readonly timestamps: boolean;
  private gpuTime: number | null = null;
  private gpuTimePending = false;
  private tripRequested = false;
  private tripSsr = true;
  /** The trip setup the post graph was last built for. */
  private tripBuilt: 'off' | 'on' | 'noSsr' = 'off';
  private rainExposure = 1;

  private qualityPreset: QualityPreset;
  private resolutionScale = 1;
  private width = 1;
  private height = 1;

  private rig: SkySunRig | null = null;
  private environment: EnvironmentSpec | null = null;
  private environmentScene: THREE.Scene | null = null;
  private envTexture: THREE.Texture | null = null;
  private viewScene: THREE.Scene | null = null;
  private viewCamera: THREE.PerspectiveCamera | null = null;
  private graph: PostGraph | null = null;

  private photo: PhotoParams | null = null;
  private readonly photoValue: PhotoParams = {
    fov: 60, roll: 0, depthOfField: false, focusDistance: 12, aperture: 0.5, exposure: 1,
  };
  private speedTarget = 0;
  private chromaTarget = 0;
  private speed = 0;
  private chroma = 0;
  private boost = 0;
  private ignition = 0;
  private wind = 0;
  private godrayBase = 0;

  private readonly focus = new THREE.Vector3();
  private readonly cameraPositionWorld = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private readonly savedQuaternion = new THREE.Quaternion();
  private readonly bufferSize = new THREE.Vector2();

  private lastRenderAt = 0;
  private frameMs = 16.7;
  private cpuSimMs = 0;
  private readonly statsValue: RenderStats;
  private captures: { resolve: (url: string) => void; reject: (e: unknown) => void }[] = [];
  private disposed = false;

  constructor(renderer: THREE.WebGPURenderer, container: HTMLElement, opts: RendererPipelineOptions) {
    this.renderer = renderer;
    this.bus = opts.bus;
    this.qualityPreset = opts.quality;
    this.resolutionScale = clampResolutionScale(opts.resolutionScale);
    const backend = renderer.backend as unknown as {
      isWebGPUBackend?: boolean; compatibilityMode?: boolean | null; trackTimestamp?: boolean;
    };
    this.isWebGPU = backend.isWebGPUBackend === true;
    this.caps = Object.freeze({ isWebGPU: this.isWebGPU, compatibilityMode: backend.compatibilityMode === true });
    // the backend switches the flag off by itself when the adapter has no timestamp queries
    this.timestamps = opts.trackTimestamp === true && backend.trackTimestamp === true;
    this.hookGpuFailures();
    this.statsValue = {
      fps: 60, frameMs: 16.7, cpuSimMs: 0, drawCalls: 0, triangles: 0, backend: this.isWebGPU ? 'webgpu' : 'webgl2',
    };

    renderer.shadowMap.enabled = true;
    // r187 removed PCFSoftShadowMap; PCFShadowMap is its soft (Vogel disk + radius) successor.
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.info.autoReset = false;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    container.appendChild(canvas);
    this.width = Math.max(1, container.clientWidth || window.innerWidth);
    this.height = Math.max(1, container.clientHeight || window.innerHeight);
    this.applySize();

    this.fogNode = createAtmosphereFogNode(this.atmosphere) as unknown as THREE.Node;
    this.sky = new SkyRig(this.atmosphere);
  }

  // ───────────────────────── read-only extras ─────────────────────────

  get quality(): QualityPreset { return this.qualityPreset; }
  /** The preset actually built: HIGH QUALITY runs as HIGH where the GPU cannot do it. */
  get activeQuality(): QualityPreset { return effectiveQuality(this.qualityPreset, this.caps).quality; }
  /** Whether the music-reactive post steps are in the graph. */
  get tripMode(): boolean {
    return this.tripRequested || (this.environment !== null && isNebulaSky(this.environment));
  }
  /** The trip values the post steps are showing (for diagnostics). */
  get tripValues(): Readonly<TripEffects> { return this.postTrip.values; }
  /** Active post features (for diagnostics). */
  get features(): Readonly<PostFeatures> | null { return this.graph?.features ?? null; }
  /** Droplets currently on the lens (for diagnostics). */
  get lensDroplets(): number { return this.lens.sim.activeCount; }
  /** Direction toward the current lightning discharge. */
  get flashDirection(): Readonly<THREE.Vector3> { return this.lightning.direction; }
  /** Floodlight beams lit this frame / flagged in the view scene (diagnostics). */
  get volumetricLights(): { active: number; registered: number } {
    return { active: this.beams.activeCount, registered: this.beams.registeredCount };
  }

  // ───────────────────────── GPU hooks ─────────────────────────

  /** The sun's cascade shadows: the same array every call, empty until the cascades exist. */
  sunShadows(): readonly THREE.DirectionalLightShadow[] {
    return this.rig?.cascadeShadows() ?? NO_SHADOWS;
  }

  gpuCaps(): GpuCaps {
    return this.caps;
  }

  /** Device loss or an uncaptured GPU error. Returns an unsubscribe function. */
  onGpuFailure(cb: (failure: GpuFailure) => void): () => void {
    this.failureListeners.add(cb);
    return () => { this.failureListeners.delete(cb); };
  }

  /** GPU time of a recent frame, ms; null without RendererOptions.trackTimestamp and timestamp queries. */
  gpuTimeMs(): number | null {
    return this.gpuTime;
  }

  /** Chain onto three's two failure callbacks. The originals still run, with the renderer as `this`. */
  private hookGpuFailures(): void {
    type Callback = (info: GpuFailureInfo) => void;
    const target = this.renderer as unknown as { onDeviceLost?: Callback; onError?: Callback };
    const lost = target.onDeviceLost;
    const error = target.onError;
    target.onDeviceLost = (info) => {
      lost?.call(this.renderer, info);
      this.reportGpuFailure('lost', info);
    };
    target.onError = (info) => {
      error?.call(this.renderer, info);
      this.reportGpuFailure('error', info);
    };
  }

  private reportGpuFailure(kind: GpuFailure['kind'], info: GpuFailureInfo | undefined): void {
    if (this.disposed) return;
    const message = [info?.api, info?.type ?? info?.reason, info?.message].filter(Boolean).join(': ')
      || 'unknown GPU failure';
    for (const listener of this.failureListeners) {
      try {
        listener({ kind, message });
      } catch (e) {
        console.error(e);
      }
    }
  }

  /** Read back the timestamp queries, one request at a time. */
  private pollGpuTime(): void {
    if (this.gpuTimePending) return;
    this.gpuTimePending = true;
    const renderer = this.renderer as unknown as {
      resolveTimestampsAsync(type: 'render' | 'compute'): Promise<number | undefined>;
    };
    Promise.all([renderer.resolveTimestampsAsync('render'), renderer.resolveTimestampsAsync('compute')])
      .then(([render, compute]) => {
        const total = (render ?? 0) + (compute ?? 0);
        if (Number.isFinite(total) && total > 0) this.gpuTime = total;
      })
      .catch(() => { /* measurement only */ })
      .finally(() => { this.gpuTimePending = false; });
  }

  // ───────────────────────── music-reactive course ─────────────────────────

  /**
   * Add or remove the trip post steps. A nebula-sky environment always has them (they hold the red clamp and
   * the flash ceilings), and loading any other environment drops an earlier request, so the other courses
   * never keep them. `ssr: false` is that course's performance fallback.
   */
  setTripMode(on: boolean, options: { ssr?: boolean } = {}): void {
    if (this.disposed) return;
    this.tripRequested = on;
    if (options.ssr !== undefined) this.tripSsr = options.ssr;
    this.syncTripGraph();
  }

  /** Governed values (FlashGovernor.out). Clamped again and ramped; null releases to neutral without a snap. */
  setTripEffects(effects: TripEffects | null, reduce?: boolean): void {
    this.postTrip.setEffects(effects, reduce);
  }

  /** Snap the trip values to neutral. Behind a loading screen only. */
  resetTripEffects(): void {
    this.postTrip.hardReset();
  }

  /** Live trip uniforms for the nebula sky. Write them before update() each frame. */
  setTrip(trip: TripUniforms | null): void {
    this.sky.setTrip(trip);
  }

  private syncTripGraph(): void {
    const wanted = !this.tripMode ? 'off' : this.tripSsr ? 'on' : 'noSsr';
    if (wanted === this.tripBuilt) return;
    this.tripBuilt = wanted;
    // leaving the course: the steps leave the graph, behind its loading screen
    if (wanted === 'off') this.postTrip.hardReset();
    if (this.graph) this.buildGraph();
  }

  // ───────────────────────── environment ─────────────────────────

  applyEnvironment(scene: THREE.Scene, environment: EnvironmentSpec): void {
    if (this.disposed) return;
    if (this.environmentScene && this.environmentScene !== scene) this.releaseEnvironment();
    const nebula = isNebulaSky(environment);
    if (!nebula && environment !== this.environment) this.tripRequested = false;
    this.environmentScene = scene;
    this.environment = environment;
    this.rainExposure = 1;

    this.sunDirection.setFromSphericalCoords(
      1, (90 - environment.sunElevationDeg) * DEG, environment.sunAzimuthDeg * DEG);
    this.sunColor.set(environment.sunColor);

    this.atmosphere.configure(environment, this.sunDirection);
    this.atmosphere.flash.value = 0;
    const base = baseQuality(this.activeQuality);
    this.sky.configure(environment, this.sunDirection, base === 'high' || base === 'ultra');
    this.sky.setFlash(0, this.lightning.direction, 0, false);
    this.sky.attach(scene);

    this.rig ??= new SkySunRig(this.activeQuality);
    this.rig.configure(environment, this.sunDirection);
    this.rig.attach(scene);
    this.rig.update(this.focus, this.viewCamera, 0, this.lightning.direction);

    scene.fog = null;
    scene.fogNode = this.fogNode;
    scene.background = null;

    this.envTexture = this.sky.captureEnvironment(this.renderer, environmentKey(environment));
    scene.environment = this.envTexture;
    scene.environmentIntensity = nebula ? NEBULA_ENVIRONMENT_INTENSITY : environment.storm ? 1.5 : 0.78;

    const u = this.uniforms;
    u.saturation.value = 1.16 * environment.grade.saturation;
    u.contrast.value = 1.13 * environment.grade.contrast;
    const tint = new THREE.Color(environment.grade.tint).convertLinearToSRGB();
    u.tint.value.set(tint.r, tint.g, tint.b);
    u.vignette.value = environment.storm ? 0.34 : 0.24;
    u.fogNear.value = environment.fogNear;
    u.fogFar.value = environment.fogFar;
    this.applyBloom();
    this.applyExposure();

    // the shafts are contrast-shaped and path-weighted in the composite, hence the gain here
    this.godrayBase = environment.godRays * (environment.storm ? 0.6 : 1.45);
    u.godrayColor.value.copy(this.sunColor).multiply(
      new THREE.Color(environment.storm ? '#b9a48c' : '#ffd9a0'));

    // lightning would bypass the flash governor, so the music-reactive sky never has it
    this.lightning.setSafe(environment.lightningSafe === true);
    this.lightning.setGain(environment.lightningGain ?? 1);
    this.lightning.setEnabled(environment.lightning && !nebula);
    this.beams.configure(environment);
    this.lens.clear();
    this.syncTripGraph();
  }

  environmentMap(): THREE.Texture | null {
    return this.envTexture;
  }

  private releaseEnvironment(): void {
    const scene = this.environmentScene;
    if (!scene) return;
    if (scene.fogNode === this.fogNode) scene.fogNode = null;
    if (scene.environment === this.envTexture) scene.environment = null;
    this.sky.detach();
    this.rig?.detach();
    this.environmentScene = null;
  }

  /** Replace the rig (new shadow resolution). The old maps are released first. */
  private rebuildRig(): void {
    this.rig?.dispose();
    this.rig = null;
    const scene = this.environmentScene;
    const env = this.environment;
    if (!scene || !env) return;
    this.rig = new SkySunRig(this.activeQuality);
    this.rig.configure(env, this.sunDirection);
    this.rig.attach(scene);
    this.rig.update(this.focus, this.viewCamera, this.lightning.envelope, this.lightning.direction);
  }

  private applyBloom(): void {
    const env = this.environment;
    if (!env) return;
    const light = this.activeQuality === 'low';
    // Spec 6 gives the artistic values. The strength is scaled because this soft-knee, five-mip
    // bloom is more energetic than the nominal number suggests; in daylight the threshold is
    // lifted so sunlit stone does not halate.
    this.uniforms.bloomStrength.value = env.bloom.strength * (env.storm ? 0.8 : 0.5) * (light ? 0.75 : 1);
    this.uniforms.bloomRadius.value = env.bloom.radius;
    this.uniforms.bloomThreshold.value = env.bloom.threshold * (env.storm ? 1 : 1.6);
    this.uniforms.skyBloomFloor.value = isNebulaSky(env) ? NEBULA_SKY_BLOOM_FLOOR : env.storm ? 1.4 : 3.6;
  }

  private applyExposure(): void {
    const base = this.environment?.exposure ?? 1;
    const exposure = base * (this.photo?.exposure ?? 1);
    this.uniforms.exposure.value = exposure;
    this.renderer.toneMappingExposure = exposure;
  }

  // ───────────────────────── view + graph ─────────────────────────

  setView(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    if (this.disposed) return;
    const sceneChanged = this.viewScene !== scene;
    const cameraChanged = this.viewCamera !== camera;
    this.viewScene = scene;
    this.viewCamera = camera;
    this.rig?.bindCamera(camera);
    if (!this.graph || cameraChanged) {
      this.buildGraph();
    } else if (sceneChanged) {
      // same camera: only the scene pass changes, so no post pipeline is rebuilt
      this.passes.retarget(scene);
      this.graph.retarget(scene);
    }
    if (sceneChanged) this.beams.collect(scene);
  }

  /**
   * Re-scan the view scene for lights flagged with `userData.volumetric` (setView and compile do
   * this already; call it after adding lights later). Returns how many are registered.
   */
  refreshVolumetricLights(): number {
    return this.viewScene ? this.beams.collect(this.viewScene) : 0;
  }

  private buildGraph(): void {
    this.graph?.dispose();
    this.graph = null;
    if (!this.viewScene || !this.viewCamera) return;
    const features = featuresForQuality(this.activeQuality, this.isWebGPU, this.photo?.depthOfField === true);
    if (this.tripMode) {
      features.trip = true;
      if (!this.tripSsr) features.ssr = false;
    }
    this.graph = createPostGraph({
      renderer: this.renderer,
      passes: this.passes,
      scene: this.viewScene,
      camera: this.viewCamera,
      features,
      uniforms: this.uniforms,
      lensTexture: this.lens.target.texture,
      noiseTexture: this.sky.noise,
      beams: this.beams,
      trip: this.postTrip,
    });
  }

  setQuality(quality: QualityPreset): void {
    if (this.disposed || quality === this.qualityPreset) return;
    const before = this.activeQuality;
    this.qualityPreset = quality;
    const active = this.activeQuality;
    // Without core WebGPU, HIGH and HIGH QUALITY build the same thing: that switch must not rebuild (and stall).
    if (active === before) return;
    if (this.rig?.needsRebuildFor(active)) this.rebuildRig();
    else this.rig?.setReach(active);
    this.applyBloom();
    if (this.supersample(active) !== this.supersample(before)) this.applySize();
    if (this.graph) this.buildGraph();
  }

  /** How much larger than asked the frame is drawn under `quality`: 1 except HIGH QUALITY on core WebGPU. */
  private supersample(quality: QualityPreset): number {
    return extremeKnob(quality, 'supersample') ? SUPERSAMPLE_FACTOR : 1;
  }

  setResolutionScale(scale: number): void {
    const next = clampResolutionScale(scale);
    if (next === this.resolutionScale) return;
    this.resolutionScale = next;
    this.applySize();
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.applySize();
    const camera = this.viewCamera;
    if (camera) {
      camera.aspect = this.width / this.height;
      camera.updateProjectionMatrix();
    }
  }

  private applySize(): void {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const ratio = renderPixelRatio(dpr, this.width, this.height, this.resolutionScale);
    const drawn = supersampledPixelRatio(ratio, this.width, this.height, this.supersample(this.activeQuality));
    this.renderer.setPixelRatio(drawn);
    this.renderer.setSize(this.width, this.height);
    this.renderer.getDrawingBufferSize(this.bufferSize);
    this.lens.setSize(this.bufferSize.x * 0.5, this.bufferSize.y * 0.5);
    this.uniforms.aspect.value = this.bufferSize.x / Math.max(1, this.bufferSize.y);
    reportDrawScale(drawn / ratio);
  }

  // ───────────────────────── effects ─────────────────────────

  setSpeedEffects(speed01: number, boost: number): void {
    const s = saturate(speed01);
    const b = saturate(boost);
    if (b >= 0.5 && this.boost < 0.5) this.ignition = 1;
    this.boost = b;
    // speed01 is speed over the overdrive ceiling, so 150 kt sits around 0.68.
    const ramp = smoothstep(0.64, 1, s);
    this.speedTarget = Math.min(1, ramp * 0.6 + b * 0.35);
    const active = Math.max(ramp, b);
    this.chromaTarget = 0.002 * smoothstep(0, 0.12, active) + 0.0027 * ramp + 0.0008 * b;
    this.wind = s;
  }

  /** The radial blur and fringe punch of an Overdrive ignition, for a Super Start. It decays by itself. */
  kickRadialBlur(): void {
    this.ignition = 1;
  }

  /** How much of the course's rain reaches the lens, 0..1 (0 inside a tunnel). A new environment resets it. */
  setRainExposure(exposure: number): void {
    this.rainExposure = Number.isFinite(exposure) ? saturate(exposure) : 1;
  }

  addLensWater(amount: number): void {
    this.lens.sim.addWater(amount);
  }

  clearLensWater(): void {
    this.lens.clear();
  }

  flash(): number {
    return this.lightning.envelope;
  }

  /** Force a discharge now (scripted beats). Emits the bus 'lightning' event. */
  triggerLightning(strength?: number, azimuth?: number): void {
    if (this.tripMode) return;
    this.lightning.trigger(strength, azimuth);
    this.bus.emit('lightning', -1, this.lightning.strength);
  }

  setPhoto(params: PhotoParams | null): void {
    const hadDof = this.photo?.depthOfField === true;
    // copied into one object: photo UIs call this every frame while a slider moves
    this.photo = params ? Object.assign(this.photoValue, params) : null;
    this.applyExposure();
    if (this.photo) {
      const aperture = saturate(this.photo.aperture);
      this.uniforms.focusDistance.value = Math.max(0.5, this.photo.focusDistance);
      // wider aperture: shallower in-focus band and larger bokeh
      this.uniforms.focalLength.value = Math.max(1, this.photo.focusDistance * (1.6 - 1.35 * aperture));
      this.uniforms.bokehScale.value = 0.6 + aperture * 3.4;
    }
    const wantsDof = this.photo?.depthOfField === true;
    if (hadDof !== wantsDof && this.graph) this.buildGraph();
  }

  /** Integrators report their simulation cost here so stats() can show it. */
  setCpuSimMs(ms: number): void {
    this.cpuSimMs = ms;
  }

  // ───────────────────────── frame ─────────────────────────

  update(dt: number, time: number, focus: THREE.Vector3): void {
    if (this.disposed) return;
    const step = clamp(dt, 0, 0.1);
    this.focus.copy(focus);

    const camera = this.viewCamera;
    if (camera) {
      camera.getWorldDirection(this.scratch);
      this.lightning.viewAzimuth = Math.atan2(this.scratch.x, this.scratch.z);
    }
    if (this.lightning.update(step)) this.bus.emit('lightning', -1, this.lightning.strength);

    const flash = this.lightning.envelope;
    this.atmosphere.flash.value = flash;
    this.sky.setFlash(flash, this.lightning.direction, this.lightning.boltSeed, this.lightning.boltVisible);
    this.sky.update(time);
    this.rig?.update(this.focus, camera, flash, this.lightning.direction, step);

    this.speed = damp(this.speed, this.speedTarget, 7, step);
    this.chroma = damp(this.chroma, this.chromaTarget, 9, step);
    this.ignition = damp(this.ignition, 0, 4.2, step);
    const paused = this.photo !== null;
    this.uniforms.speedBlur.value = paused ? 0 : Math.min(1, this.speed + this.ignition * 0.45);
    this.uniforms.chroma.value = paused ? 0 : Math.min(0.007, this.chroma + this.ignition * 0.0028);
    // in every state, photo mode included: the trip values only ever move over their ramps
    this.postTrip.update(step);

    if (!paused) {
      const rain = (this.environment?.rain ?? 0) * this.rainExposure;
      if (rain > 0) this.lens.sim.addRain(step, rain * 0.8);
      this.lens.sim.update(step, smoothstep(0.55, 1, this.wind));
    }
    this.uniforms.sheet.value = this.lens.sim.sheet;
    this.uniforms.sheetAge.value = this.lens.sim.sheetAge;
  }

  render(): void {
    if (this.disposed) return;
    const graph = this.graph;
    const camera = this.viewCamera;
    if (!graph || !camera) return;

    const now = performance.now();
    if (this.lastRenderAt > 0) {
      const delta = Math.min(250, now - this.lastRenderAt);
      this.frameMs += (delta - this.frameMs) * 0.06;
    }
    this.lastRenderAt = now;

    // photo mode: apply lens roll / FOV for this frame only, so the camera rig stays authoritative
    const photo = this.photo;
    const savedFov = camera.fov;
    if (photo) {
      this.savedQuaternion.copy(camera.quaternion);
      camera.fov = clamp(photo.fov, 15, 120);
      camera.rotateZ(photo.roll);
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();

    this.rig?.bindCamera(camera);
    this.rig?.syncCascades(camera);

    camera.getWorldPosition(this.cameraPositionWorld);
    this.sky.follow(this.cameraPositionWorld);
    this.updateSunScreen(camera);
    this.beams.update(camera);
    // a lightning stroke outshines the floodlit mist, so the flash stays electric blue-white
    this.uniforms.beamStrength.value = this.beams.activeCount > 0 ? 1 - 0.8 * this.lightning.envelope : 0;

    const renderer = this.renderer;
    renderer.info.reset();
    this.lens.render(renderer);
    graph.prepare();
    graph.pipeline.render();
    if (this.timestamps) this.pollGpuTime();

    if (photo) {
      camera.fov = savedFov;
      camera.quaternion.copy(this.savedQuaternion);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }

    if (this.captures.length > 0) {
      const pending = this.captures;
      this.captures = [];
      try {
        // must happen in the same task as the render: the canvas texture expires afterwards
        const url = renderer.domElement.toDataURL('image/png');
        for (const c of pending) c.resolve(url);
      } catch (e) {
        for (const c of pending) c.reject(e);
      }
    }
  }

  private updateSunScreen(camera: THREE.PerspectiveCamera): void {
    // view-space sun direction: -z is in front of the camera
    const v = this.scratch.copy(this.sunDirection).transformDirection(camera.matrixWorldInverse);
    let visibility = smoothstep(0.05, 0.35, -v.z);
    if (visibility > 0) {
      const p = this.scratch.copy(this.sunDirection).multiplyScalar(1000).add(this.cameraPositionWorld).project(camera);
      const sx = p.x * 0.5 + 0.5;
      const sy = 0.5 - p.y * 0.5;
      this.uniforms.sunScreen.value.set(sx, sy);
      const off = Math.hypot((sx - 0.5) * camera.aspect, sy - 0.5);
      visibility *= 1 - smoothstep(0.85, 1.7, off);
    }
    this.uniforms.godrayAmount.value = this.godrayBase * visibility;
  }

  async compile(): Promise<void> {
    if (this.disposed || !this.graph || !this.viewCamera || !this.viewScene) return;
    const camera = this.viewCamera;
    this.beams.collect(this.viewScene);
    camera.updateMatrixWorld();
    camera.getWorldPosition(this.cameraPositionWorld);
    this.sky.follow(this.cameraPositionWorld);
    // compileAsync (and the shadow passes) frustum-cull, so without this everything off screen
    // at load time would compile on first sight, mid-race.
    const restore = exposeForWarmup(this.viewScene);
    const restoreCopies = skipFramebufferCopiesDuringPrecompile(this.renderer);
    try {
      const scenePass = this.graph.scenePass as { compileAsync(r: THREE.WebGPURenderer): Promise<void> };
      await scenePass.compileAsync(this.renderer);
      if (this.disposed) return;
      // One real frame warms the shadow, lens and post pipelines that a scene compile cannot reach.
      await nextFrame();
      if (this.disposed) return;
      this.lens.render(this.renderer, true);
      this.render();
    } finally {
      restoreCopies();
      restore();
    }
    this.lastRenderAt = 0;
  }

  stats(): RenderStats {
    const s = this.statsValue;
    s.frameMs = this.frameMs;
    s.fps = 1000 / Math.max(0.1, this.frameMs);
    s.cpuSimMs = this.cpuSimMs;
    s.drawCalls = this.renderer.info.render.drawCalls;
    s.triangles = Math.round(this.renderer.info.render.triangles);
    return s;
  }

  capture(): Promise<string> {
    if (this.disposed) return Promise.reject(new Error('RendererPipeline disposed'));
    return new Promise((resolve, reject) => this.captures.push({ resolve, reject }));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.failureListeners.clear();
    for (const c of this.captures) c.reject(new Error('RendererPipeline disposed'));
    this.captures = [];
    this.graph?.dispose();
    this.graph = null;
    this.passes.dispose();
    this.releaseEnvironment();
    this.beams.clear();
    this.rig?.dispose();
    this.rig = null;
    this.sky.dispose();
    this.lens.dispose();
    this.envTexture = null;
    this.viewScene = null;
    this.viewCamera = null;
    this.renderer.domElement.remove();
    this.renderer.dispose();
  }
}

/** Next animation frame, with a timer fallback: hidden tabs never fire requestAnimationFrame. */
function nextFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 120);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * Temporarily draw everything: no frustum culling and hidden meshes shown, so that every material
 * (destructibles waiting to break, set pieces behind the start line) builds its pipelines now.
 * Hidden subtrees that contain a light stay hidden: revealing one would change the light setup
 * every lit material is compiled for. Returns the undo.
 */
export function exposeForWarmup(root: THREE.Object3D): () => void {
  const lit = new Set<THREE.Object3D>();
  root.traverse((o) => {
    if ((o as THREE.Light).isLight !== true) return;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) lit.add(p);
  });
  const culled: THREE.Object3D[] = [];
  const hidden: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.frustumCulled) {
      o.frustumCulled = false;
      culled.push(o);
    }
    if (!o.visible && !lit.has(o)) {
      o.visible = true;
      hidden.push(o);
    }
  });
  return () => {
    for (const o of culled) o.frustumCulled = true;
    for (const o of hidden) o.visible = false;
  };
}

/**
 * r187 bug: compileAsync() runs node `updateBefore` hooks on a render context that never gets its
 * render target, so `viewportSharedTexture` / `viewportDepthTexture` (the water) try to copy from
 * the canvas and log a format-mismatch error whenever compile() runs after a frame was drawn,
 * i.e. on every track load but the first. The copy is meaningless while precompiling, so it is
 * skipped exactly then; real frames rendered in between are untouched. Returns the undo.
 *
 * The destination is still created here, for the pass being compiled, as the real copy would create it. Left to
 * the binding step it takes the screen's format (r187), and once the frame has changed size (HIGH QUALITY
 * supersampling, a window resize) every later copy into it fails.
 */
export function skipFramebufferCopiesDuringPrecompile(renderer: THREE.WebGPURenderer): () => void {
  const internals = renderer as unknown as {
    _precompilationState?: unknown;
    _textures?: {
      updateRenderTarget(target: unknown): void;
      updateTexture(texture: unknown, options: { renderTarget: unknown }): void;
    };
    getRenderTarget?: () => unknown;
    copyFramebufferToTexture: (...args: unknown[]) => unknown;
  };
  const own = Object.prototype.hasOwnProperty.call(internals, 'copyFramebufferToTexture');
  const original = internals.copyFramebufferToTexture;
  internals.copyFramebufferToTexture = (...args: unknown[]) => {
    if (!internals._precompilationState) return original.apply(renderer, args);
    const texture = args[0] as { isFramebufferTexture?: boolean } | undefined;
    const target = internals.getRenderTarget?.() ?? null;
    if (texture?.isFramebufferTexture === true && target !== null && internals._textures) {
      internals._textures.updateRenderTarget(target);
      internals._textures.updateTexture(texture, { renderTarget: target });
    }
    return undefined;
  };
  return () => {
    if (own) internals.copyFramebufferToTexture = original;
    else delete (internals as unknown as Record<string, unknown>)['copyFramebufferToTexture'];
  };
}

/** Everything that changes how the sky looks, so the PMREM is only recaptured when needed. */
function environmentKey(e: EnvironmentSpec): string {
  return [
    e.skyStyle ?? '', e.storm, e.sunElevationDeg, e.sunAzimuthDeg, e.sunColor, e.skyTint, e.ambientColor,
    e.fogColor, e.sky.turbidity, e.sky.rayleigh, e.sky.mieCoefficient, e.sky.mieDirectionalG,
  ].join('|');
}
