/**
 * Unified water coordinator: builds the geometry, owns the compute passes and materials, mirrors the
 * CPU WaterField to the GPU every frame and keeps draw calls low (one per visible branch plus the
 * horizon sheet).
 */
import * as THREE from 'three/webgpu';
import { createBeatSwellField } from '../core/beatClock';
import type { IWaterSystem, WaterSystemOptions } from '../core/contracts';
import { MAX_BOATS, createTrackSample, type BoatState, type QualityPreset } from '../core/types';
import { TripUniforms } from '../rendering/trip/TripUniforms';
import { MacroSurfaceData } from './MacroSurfaceData';
import { createMacroSurfaceNodes, type MacroSurfaceNodes } from './MacroSurfaceTSL';
import {
  createBoatCalmNode, createBoatSlots, createHorizonMaterial, createRibbonMaterial,
  createViewportNodes, createWaterUniforms, type HorizonUniforms, type WaterShaderResources,
  type WaterUniforms,
} from './MasterWaterShader';
import { OceanFFTCompute } from './OceanFFTCompute';
import { ToroidalSWECompute } from './ToroidalSWECompute';
import { TripWaterUniforms, buildTripAttribute, tripWaveBound } from './TripWaterStyle';
import {
  RibbonMesh, buildCoverageMask, buildRibbons, createCoverageTexture, createHorizonGeometry,
  createOpennessTexture, seaLevelOf, type CoverageMask, type RibbonData,
} from './WaterMeshBuilder';
import { WaterSunShadow, waterDetailReach, waterLodDistances, waterSunShadowEnabled } from './WaterSunShadow';
import { createDetailNormalTexture, createFallbackSkyTexture, createFoamTexture } from './WaterTextures';
import type { Node } from './tsl';

export interface WaterQualitySettings {
  cascades: 0 | 2 | 3;
  sweSize: 0 | 256 | 512;
  /** Camera distance limits for LOD 0, 1 and 2. */
  lodDistances: readonly [number, number, number];
}

export const WATER_QUALITY: Record<QualityPreset, WaterQualitySettings> = {
  extreme: { cascades: 3, sweSize: 512, lodDistances: [105, 240, 560] }, // = ultra
  ultra: { cascades: 3, sweSize: 512, lodDistances: [105, 240, 560] },
  high: { cascades: 3, sweSize: 512, lodDistances: [85, 200, 480] },
  medium: { cascades: 2, sweSize: 256, lodDistances: [55, 150, 380] },
  low: { cascades: 0, sweSize: 0, lodDistances: [0, 110, 300] },
};

export interface WaterFrameStats {
  quality: QualityPreset;
  ribbonDrawCalls: number;
  drawCalls: number;
  ribbonTriangles: number;
  horizonTriangles: number;
  visibleChunks: number;
  ribbonVertices: number;
  activeWakeTrails: number;
  activeWaveEvents: number;
  buildMs: number;
}

/**
 * The music-reactive course's extra water state, or null for the shipped water. The swell comes from the WaterField
 * physics floats boats on, so the two cannot drift apart; a field without one draws none.
 */
function createTripWater({ surfaceStyle, tripWater, spline, field }: WaterSystemOptions): TripWaterUniforms | null {
  if (surfaceStyle !== 'trip') return null;
  const lapLength = spline.mainLength;
  return new TripWaterUniforms({
    trip: tripWater?.uniforms ?? new TripUniforms(), // none given: a still, neutral surface
    zones: tripWater?.zones ?? [],
    blendM: tripWater?.blendM ?? 0,
    lapLength,
    swell: field.beatSwellField ?? createBeatSwellField(lapLength, [], { gain: 0, wavelength: 38.4 }),
  });
}

/**
 * What the water layer asks about hidden routes: does branch `i` exist yet? ISimulation satisfies it (routeOpen is false
 * only for a route that a catastrophe has still to open: the Organ Pipes before The Drop, the Lotus Crown before the
 * bloom). A source without the method, or none at all, leaves every route drawn.
 */
export interface RouteOpenSource {
  routeOpen?(branch: number): boolean;
}

export class WaterSystem implements IWaterSystem {
  readonly group = new THREE.Group();
  /** Shader uniforms, exposed for tuning by the integrator and the dev page. */
  readonly uniforms: WaterUniforms;
  seaLevel: number;
  ribbonData: RibbonData[] = [];
  fft: OceanFFTCompute | null = null;
  swe: ToroidalSWECompute | null = null;
  readonly macroData = new MacroSurfaceData();
  /** Set on the music-reactive course only (WaterSystemOptions.surfaceStyle 'trip'). */
  readonly tripWater: TripWaterUniforms | null;
  /** HIGH QUALITY only: the sun's shadows on the water. Null builds the shipped shader. */
  sunShadow: WaterSunShadow | null = null;

  private quality: QualityPreset;
  private ribbons: RibbonMesh[] = [];
  private horizon: THREE.Mesh | null = null;
  private horizonUniforms: HorizonUniforms | null = null;
  private materials: THREE.Material[] = [];
  private macro: MacroSurfaceNodes | null = null;
  private mask: CoverageMask | null = null;
  private textures: Record<'foam' | 'detail' | 'coverage' | 'openness' | 'sky', THREE.Texture> | null = null;
  private envTexture: THREE.Texture | null = null;
  private envNodes: Node[] = [];
  private viewport: ReturnType<typeof createViewportNodes> | null = null;
  private readonly boatSlots = createBoatSlots();
  private boatNodes: Node | null = null;
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly cameraWorld = new THREE.Vector3();
  private readonly lastFocus = new THREE.Vector3();
  private routeSource: RouteOpenSource | null = null;
  private buildMs = 0;
  private initialised = false;
  private disposed = false;
  private forcedFog: boolean | null = null;
  private lods: WaterQualitySettings['lodDistances'] = WATER_QUALITY.low.lodDistances;

  constructor(private readonly opts: WaterSystemOptions) {
    this.quality = opts.quality;
    this.group.name = 'water';
    this.uniforms = createWaterUniforms(opts.optics, opts.environment);
    this.seaLevel = seaLevelOf(opts.spline);
    this.uniforms.seaLevel.value = this.seaLevel;
    this.uniforms.waveBound.value = opts.field.waves.reduce((sum, w) => sum + w.amplitude, 0);
    this.uniforms.windiness.value = Math.min(1, Math.max(0, (this.windSpeed() - 6) / 16));
    const lead = opts.field.waves[0];
    if (lead) this.uniforms.windDir.value.set(lead.dirX, lead.dirZ);
    this.tripWater = createTripWater(opts);
    // The kick swell's troughs go deeper than the Gerstner swells alone.
    if (this.tripWater) this.uniforms.waveBound.value += tripWaveBound(this.tripWater.field);
  }

  /** The CPU wave set does not keep its wind speed; recover a stand-in from the swell length. */
  private windSpeed(): number {
    const swell = this.opts.field.waves[0];
    return swell ? (2 * Math.PI) / swell.k / 4.2 : 11;
  }

  async init(): Promise<void> {
    if (this.initialised) return;
    const start = performance.now();
    const { spline, environment } = this.opts;
    const trip = this.tripWater;
    this.ribbonData = buildRibbons(spline, { recordOwners: trip !== null });
    if (trip) {
      const scratch = createTrackSample();
      for (const data of this.ribbonData) {
        data.trip = buildTripAttribute(spline, data, trip.field, scratch, (v) => data.owners!.get(v) ?? null);
      }
    }
    this.mask = buildCoverageMask(spline, this.seaLevel, undefined, this.opts.optics.sinkBankedSea === true, this.opts.optics.sheetFollowsBank === true);
    this.textures = {
      foam: createFoamTexture(),
      detail: createDetailNormalTexture(),
      coverage: createCoverageTexture(this.mask),
      openness: createOpennessTexture(this.mask),
      sky: createFallbackSkyTexture(environment),
    };
    this.buildMs = performance.now() - start;
    this.createGpuResources();
    this.initialised = true;
    // Part of loading the course: without this the first rendered frame builds the compute pipelines.
    await this.warmup();
  }

  /**
   * Compile the FFT and ripple compute pipelines without running them: foam, ripple state and the ping-pong order are
   * left as they were. init() awaits this. A live quality change makes new compute nodes, so a loader may await it
   * again before a race. Does nothing on LOW, on WebGL2 or before the renderer is initialised.
   */
  async warmup(): Promise<void> {
    const renderer = this.opts.renderer;
    if (this.disposed || renderer.initialized !== true) return;
    const nodes = [...(this.fft?.computeNodes ?? []), ...(this.swe?.computeNodes ?? [])];
    if (nodes.length === 0) return;
    try {
      await renderer.compileComputeAsync(nodes);
    } catch (error) {
      console.warn('[water] compute warm-up failed; the first frame will compile instead', error);
    }
  }

  /** Spectrum parameters for the FFT: the track's wave spec, recovered from the CPU wave set. */
  private spectrumSpec() {
    const waves = this.opts.field.waves;
    const wind = this.windSpeed();
    // buildWaveSet gives the three swells 0.5/0.3/0.2 of swellAmp and the first chop 0.34 of chopAmp.
    const swellAmp = (waves[0]?.amplitude ?? 0.4) / 0.5;
    const chopAmp = (waves[3]?.amplitude ?? 0.13) / 0.34;
    const dirX = waves[0]?.dirX ?? 0;
    const dirZ = waves[0]?.dirZ ?? -1;
    const windDirDeg = (Math.atan2(-dirX, -dirZ) * 180) / Math.PI;
    let qSum = 0;
    for (const w of waves) qSum = Math.max(qSum, w.steepness * w.k * w.amplitude * 8);
    const choppiness = Math.min(1.6, Math.max(0.8, qSum / 0.45));
    return { windDirDeg, windSpeed: wind, swellAmp, chopAmp, choppiness, seed: 977 + Math.round(wind * 31) };
  }

  private isWebGPU(): boolean {
    return (this.opts.renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  }

  /** The preset actually built: the WebGL2 fallback cannot run the compute passes. */
  private settings(): WaterQualitySettings {
    return this.isWebGPU() ? WATER_QUALITY[this.quality] : WATER_QUALITY.low;
  }

  private createGpuResources(): void {
    const settings = this.settings();
    const renderer = this.opts.renderer;
    const textures = this.textures!;
    this.macro = createMacroSurfaceNodes(this.macroData);
    this.fft = settings.cascades > 0
      ? new OceanFFTCompute(this.spectrumSpec(), settings.cascades as 2 | 3)
      : null;
    this.swe = settings.sweSize > 0 ? new ToroidalSWECompute(settings.sweSize as 256 | 512) : null;
    const reversedDepth = (renderer as unknown as { reversedDepthBuffer?: boolean }).reversedDepthBuffer === true;
    this.viewport = createViewportNodes(reversedDepth);
    // HIGH QUALITY knobs (core/quality). Both are off on every other preset and on WebGL2.
    this.sunShadow = waterSunShadowEnabled(this.quality, this.isWebGPU(), this.opts.environment.storm)
      ? new WaterSunShadow({ reversedDepth })
      : null;
    this.lods = waterLodDistances(this.quality, this.isWebGPU(), settings.lodDistances);
    this.boatNodes = createBoatCalmNode(this.boatSlots);
    this.envNodes = [];
    const resources: WaterShaderResources = {
      macro: this.macro,
      u: this.uniforms,
      boats: this.boatSlots,
      foam: textures.foam,
      detail: textures.detail,
      coverage: textures.coverage,
      openness: textures.openness,
      mask: this.mask!,
      envPlaceholder: this.envTexture ?? textures.sky,
      fft: this.fft,
      swe: this.swe,
      logarithmicDepth:
        (renderer as unknown as { logarithmicDepthBuffer?: boolean }).logarithmicDepthBuffer === true,
      sceneColor: this.viewport.color,
      sceneDepth: this.viewport.depth,
      envNodes: this.envNodes,
      boatNodes: this.boatNodes,
      sunShadow: this.sunShadow,
      detailReach: waterDetailReach(this.quality, this.isWebGPU()),
      trip: this.tripWater,
    };
    const ribbonMaterial = createRibbonMaterial(resources);
    const horizonMaterial = createHorizonMaterial(resources);
    this.horizonUniforms = horizonMaterial.uniforms;
    this.materials = [ribbonMaterial, horizonMaterial.material];

    if (this.ribbons.length === 0) {
      this.ribbons = this.ribbonData.map((data) => new RibbonMesh(data, ribbonMaterial));
      const horizon = new THREE.Mesh(createHorizonGeometry(), horizonMaterial.material);
      horizon.name = 'water.horizon';
      horizon.frustumCulled = false;
      horizon.matrixAutoUpdate = false;
      this.horizon = horizon;
      for (const r of this.ribbons) this.group.add(r.mesh);
      this.group.add(horizon);
    } else {
      for (const r of this.ribbons) r.mesh.material = ribbonMaterial;
      this.horizon!.material = horizonMaterial.material;
    }
    // Drawn first among transparent objects so spray and glass sort on top of the water.
    for (const r of this.ribbons) {
      r.mesh.renderOrder = -20;
      r.mesh.castShadow = false;
      r.mesh.receiveShadow = false;
    }
    this.horizon!.renderOrder = -19;
    // Everything selected until the first update, so renderer.compileAsync sees the meshes.
    for (const r of this.ribbons) r.update(null, this.cameraWorld, this.lods);
    if (this.envTexture) this.applyEnvironmentTexture();
  }

  private disposeGpuResources(): void {
    for (const m of this.materials) m.dispose();
    this.materials = [];
    this.fft?.dispose();
    this.swe?.dispose();
    this.fft = null;
    this.swe = null;
    this.viewport?.dispose();
    this.viewport = null;
    this.sunShadow?.dispose();
    this.sunShadow = null;
    for (const node of this.envNodes) node.dispose();
    this.envNodes = [];
  }

  update(
    dt: number, time: number, camera: THREE.PerspectiveCamera, focus: THREE.Vector3,
    boats: readonly BoatState[],
  ): void {
    if (!this.initialised || this.disposed) return;
    // One NaN from outside (a blown-up hull, an unset clock) would reach every vertex, and the
    // foam buffers would keep it for ever. Bad values are dropped here instead.
    if (!Number.isFinite(time)) return;
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    if (Number.isFinite(focus.x) && Number.isFinite(focus.z)) this.lastFocus.copy(focus);
    const u = this.uniforms;
    const renderer = this.opts.renderer;
    u.time.value = time % 3600;
    this.macroData.pack(this.opts.field, time);
    this.macro!.sync();
    this.tripWater?.update(time); // the unwrapped time, as physics uses it

    let calm = 0;
    for (let i = 0; i < boats.length && calm < MAX_BOATS; i++) {
      const { position, spec } = boats[i]!;
      if (!Number.isFinite(position.x + position.y + position.z)) continue;
      this.boatSlots[calm]!.set(position.x, position.z, position.y, Math.max(2, spec.length * 0.52));
      calm++;
    }
    u.boatCount.value = calm;

    this.fft?.update(renderer, time, step);
    if (this.swe) {
      this.swe.update(renderer, time, step, this.lastFocus, boats);
      u.sweCenter.value.copy(this.swe.center);
    }
    u.ownFog.value = this.forcedFog !== null ? (this.forcedFog ? 1 : 0) : this.sceneHasFog() ? 0 : 1;

    camera.updateMatrixWorld();
    this.cameraWorld.setFromMatrixPosition(camera.matrixWorld);
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix, camera.coordinateSystem, camera.reversedDepth);
    this.applyRouteState();
    for (let i = 0; i < this.ribbons.length; i++) this.ribbons[i]!.update(this.frustum, this.cameraWorld, this.lods);

    // Snapping the polar grid stops its coarse far vertices from swimming.
    const anchor = this.horizonUniforms!.anchor.value as THREE.Vector2;
    anchor.set(Math.round(this.cameraWorld.x / 4) * 4, Math.round(this.cameraWorld.z / 4) * 4);
  }

  private sceneHasFog(): boolean {
    let node: THREE.Object3D | null = this.group.parent;
    while (node) {
      const scene = node as THREE.Scene & { fogNode?: unknown };
      if (scene.isScene) return Boolean(scene.fog) || Boolean(scene.fogNode);
      node = node.parent;
    }
    return false;
  }

  /** Override the automatic choice between the water's own fog and the scene's. null = automatic. */
  setOwnFog(enabled: boolean | null): void {
    this.forcedFog = enabled;
  }

  /**
   * Design change 5: the water of a hidden route is drawn only once the route exists. `source` is the running simulation
   * (ISimulation.routeOpen): a route that a catastrophe opens (the Organ Pipes after The Drop, the Lotus Crown after the
   * bloom) has no water on screen until that catastrophe has landed, so nothing hangs in the air to give it away. Routes
   * that always exist, and every route of the other courses (only a hidden route, BranchDef.secret, is ever held back),
   * are drawn as before. Pass the live simulation every frame, or whenever it changes: a restarted race has a new one.
   * null (menus) draws every route.
   */
  setRouteSource(source: RouteOpenSource | null): void {
    this.routeSource = source;
    this.applyRouteState();
  }

  /** Is branch `branch`'s water on screen right now? False only while a hidden route is held back. */
  routeDrawn(branch: number): boolean {
    const ribbon = this.ribbons.find((r) => r.data.branch === branch);
    return ribbon ? !ribbon.hidden : true;
  }

  private applyRouteState(): void {
    const source = this.routeSource;
    for (let i = 0; i < this.ribbons.length; i++) {
      const ribbon = this.ribbons[i]!;
      if (!ribbon.data.secret) continue;
      ribbon.setHidden(source?.routeOpen ? !source.routeOpen(ribbon.data.branch) : false);
    }
  }

  /**
   * The sun's cascade shadows, nearest first (IRendererPipeline.sunShadows). Call once per frame before rendering.
   * Only the HIGH QUALITY water reads them; until all three have a map it stays fully lit.
   */
  setSunShadows(shadows: readonly THREE.DirectionalLightShadow[]): void {
    this.sunShadow?.update(shadows);
  }

  addImpulse(x: number, z: number, radius: number, strength: number): void {
    this.swe?.addImpulse(x, z, radius, strength);
  }

  setSun(direction: THREE.Vector3, color: THREE.Color, intensity: number): void {
    this.uniforms.sunDirection.value.copy(direction).normalize();
    this.uniforms.sunColor.value.copy(color);
    this.uniforms.sunIntensity.value = intensity;
  }

  setEnvironmentMap(texture: THREE.Texture | null): void {
    this.envTexture = texture;
    this.applyEnvironmentTexture();
  }

  private applyEnvironmentTexture(): void {
    const texture = this.envTexture ?? this.textures?.sky;
    if (!texture) return;
    for (const node of this.envNodes) {
      if (node.value !== texture) node.value = texture;
    }
  }

  setFlash(intensity: number): void {
    this.uniforms.flash.value = Number.isFinite(intensity) ? Math.max(0, intensity) : 0;
  }

  /** Clear dynamic wave state (race restart). The caller clears the WaterField itself. */
  reset(): void {
    this.swe?.reset();
  }

  setQuality(quality: QualityPreset): void {
    if (quality === this.quality) return;
    this.quality = quality;
    if (!this.initialised) return;
    this.disposeGpuResources();
    this.createGpuResources();
  }

  stats(): WaterFrameStats {
    let draws = 0;
    let indices = 0;
    let chunks = 0;
    let vertices = 0;
    for (const r of this.ribbons) {
      if (r.mesh.visible) draws++;
      indices += r.indexCount;
      chunks += r.visibleChunks;
      vertices += r.data.position.length / 3;
    }
    const horizonIndex = this.horizon?.geometry.index?.count ?? 0;
    return {
      quality: this.quality,
      ribbonDrawCalls: draws,
      drawCalls: draws + (this.horizon?.visible ? 1 : 0),
      ribbonTriangles: indices / 3,
      horizonTriangles: horizonIndex / 3,
      visibleChunks: chunks,
      ribbonVertices: vertices,
      activeWakeTrails: this.macroData.trailCount,
      activeWaveEvents: this.macroData.eventCount,
      buildMs: Math.round(this.buildMs),
    };
  }

  /** The macro-surface node set (used by WaterDiagnostics to verify exactly what is drawn). */
  macroNodes(): MacroSurfaceNodes {
    if (!this.macro) throw new Error('WaterSystem: init() has not run');
    return this.macro;
  }

  get coverageMask(): CoverageMask | null {
    return this.mask;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeGpuResources();
    for (const r of this.ribbons) r.dispose();
    this.ribbons = [];
    this.horizon?.geometry.dispose();
    this.horizon?.removeFromParent();
    this.horizon = null;
    if (this.textures) for (const t of Object.values(this.textures)) t.dispose();
    this.textures = null;
    this.group.removeFromParent();
  }
}

export function createWaterSystem(opts: WaterSystemOptions): WaterSystem {
  return new WaterSystem(opts);
}
