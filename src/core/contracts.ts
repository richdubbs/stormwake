/**
 * Public API of every module. docs/ARCHITECTURE.md says which file exports the factory for each
 * interface. Implementations may add members; they must not remove or change these.
 */
import type * as THREE from 'three/webgpu';
import type { MultiplayerUIActions } from '../net/uiTypes';
import type { TripUniforms } from '../rendering/trip/TripUniforms';
import type { WaterField } from '../water/AnalyticalWaves';
import type { TrackSpline } from '../tracks/TrackSpline';
import type { SettingsStore } from './SettingsStore';
import type { EventBus } from './EventBus';
import type { TripEffects } from './flashSafety';
import type { GpuCaps } from './quality';
import type {
  AnnouncerCue, AudioFrame, AudioMix, BoatId, BoatInput, BoatSpec, BoatState, ChampionshipView,
  EnvironmentSpec, EventMode, FrameActions, GameMode, HudModel, MistVolume, MusicState, PhotoParams,
  PlayableTrackId, QualityPreset, RaceConfig, RacePhase, RaceResults, RacerProgress, RenderStats,
  TrackId, TrackLayout, UINav, UISound, WaterOptics, WaterSampler, ZoneDef,
} from './types';

// ───────────────────────── Simulation  (src/physics) ─────────────────────────

export interface CatastropheRuntime {
  id: string;
  phase: 0 | 1 | 2; // 0 armed, 1 triggered (falling), 2 impacted (permanent aftermath)
  triggeredAt: number; // sim time, -1 before
  impactAt: number; // sim time, -1 before
}

/** Mutable course state. Physics writes it; scenery, AI and HUD read it. Arrays index into TrackLayout lists. */
export interface WorldState {
  time: number;
  mode: EventMode;
  leaderLap: number;
  leaderMainS: number;
  pickupReadyAt: Float64Array; // available when time >= value
  destroyed: Uint8Array;
  hazardReadyAt: Float64Array;
  gateOpen: Float32Array; // 0 closed .. 1 fully open
  catastrophes: CatastropheRuntime[];
}

export interface SimulationOptions {
  layout: TrackLayout;
  spline: TrackSpline;
  water: WaterField;
  bus: EventBus;
  mode: EventMode;
}

export interface ISimulation {
  readonly layout: TrackLayout;
  readonly spline: TrackSpline;
  readonly water: WaterField;
  readonly world: WorldState;
  readonly boats: readonly BoatState[];
  readonly time: number;
  addBoat(spec: BoatSpec, opts?: { pilot?: string; livery?: number; isPlayer?: boolean }): BoatState;
  /** Slot 0 is the front of the grid. The boat is left frozen. */
  placeOnGrid(boat: BoatState, slot: number, count: number): void;
  /** Teleport to the centreline facing forward at the given speed. */
  resetBoat(boat: BoatState, speedKt?: number): void;
  grantFuel(boat: BoatState, seconds: number): void;
  /** Instant forward hop and speed kick used by the Super Start. */
  launchStart(boat: BoatState, strength: number): void;
  /** Drives catastrophe triggering. */
  setLeaderProgress(lap: number, mainS: number): void;
  /**
   * Does branch `i` exist yet? False only for a route that a catastrophe opens (the Breakwater Leap, the Organ Pipes)
   * until that catastrophe has landed. The water layer hides such a route's water on it. Optional: a stand-in
   * simulation without hidden routes may leave it out, and then every route exists.
   */
  routeOpen?(i: number): boolean;
  /** One fixed tick. inputs[i] drives boats[i]. Consumes input.reset. */
  step(inputs: readonly BoatInput[], dt: number): void;
}

// ───────────────────────── Race  (src/game, src/ai) ─────────────────────────

export interface IRaceSession {
  readonly config: RaceConfig;
  readonly sim: ISimulation;
  readonly player: BoatState;
  readonly phase: RacePhase;
  readonly hud: HudModel;
  readonly progress: readonly RacerProgress[];
  /** Leave the grid and start the 3-2-1 countdown. */
  begin(): void;
  /** One 120 Hz tick: AI inputs, simulation, race rules, HUD model. */
  fixedStep(playerInput: BoatInput, dt: number): void;
  /** Used to hide rubber-banding: return true when the player can currently see this boat. */
  setVisibilityProbe(probe: (boat: BoatState) => boolean): void;
  results(): RaceResults | null;
  dispose(): void;
}

export interface IChampionship {
  view(): ChampionshipView;
  nextConfig(): RaceConfig | null;
  record(results: RaceResults): void;
  serialize(): string;
}

// ───────────────────────── Scenery  (src/tracks) ─────────────────────────

export type MaterialKind =
  | 'limestone' | 'marble' | 'mosaic' | 'sand' | 'rock' | 'mossRock' | 'concrete' | 'darkConcrete'
  | 'rustSteel' | 'paintedSteel' | 'hazard' | 'timber' | 'plaster' | 'terracotta' | 'bronze' | 'brass'
  | 'foliage' | 'canvasCyan' | 'canvasGold' | 'yachtWhite' | 'carbon' | 'titanium' | 'rubber' | 'glass';

export interface MaterialLibrary {
  readonly ready: Promise<void>;
  /** Shared PBR material for props. Safe on Mesh, InstancedMesh and BatchedMesh. Do not mutate or dispose. */
  surface(kind: MaterialKind): THREE.Material;
  /**
   * World-space triplanar material with the wet shoreline band and underwater caustics, for merged
   * static geometry (cliffs, dam walls, seabed, quays). Geometry MUST carry a float vertex attribute
   * `aWaterY`: the local water surface height below/above that vertex (-1000 = never near water).
   */
  terrain(kind: MaterialKind): THREE.Material;
  emissive(color: string, intensity: number): THREE.Material;
  update(time: number, sunDirection: THREE.Vector3): void;
  setCaustics(strength: number, maxDepth: number): void;
  dispose(): void;
}

export interface ITrackRuntime {
  readonly id: PlayableTrackId;
  readonly group: THREE.Group;
  readonly mistVolumes: readonly MistVolume[];
  setMode(mode: GameMode): void; // rings / hazards visibility
  /** Animate props, pickups, gates and set-pieces. world is null on menu backdrops. */
  update(dt: number, time: number, camera: THREE.Camera, world: WorldState | null): void;
  /** Cinematic menu flyover; t in seconds, loops. */
  flyover(t: number, outPosition: THREE.Vector3, outTarget: THREE.Vector3): void;
  /** 0..1 proximity values for audio and effects at a point. */
  ambience(position: THREE.Vector3): { tunnel: number; waterfall: number };
  dispose(): void;
}

export interface TrackRuntimeOptions {
  layout: TrackLayout;
  spline: TrackSpline;
  materials: MaterialLibrary;
  quality: QualityPreset;
  bus: EventBus;
  /** Music-reactive course: the App's one set of trip uniforms. Builders make their own neutral set when absent. */
  trip?: TripUniforms;
}

// ───────────────────────── Water rendering  (src/water) ─────────────────────────

export interface IWaterSystem {
  readonly group: THREE.Group; // add to the scene
  init(): Promise<void>;
  /** Runs FFT + wake compute and moves the horizon mesh. Call once per rendered frame, before render. */
  update(
    dt: number, time: number, camera: THREE.PerspectiveCamera, focus: THREE.Vector3,
    boats: readonly BoatState[],
  ): void;
  /** Splash ring pushed into the dynamic wave buffer. */
  addImpulse(x: number, z: number, radius: number, strength: number): void;
  setSun(direction: THREE.Vector3, color: THREE.Color, intensity: number): void;
  setEnvironmentMap(texture: THREE.Texture | null): void;
  setFlash(intensity: number): void; // lightning
  setQuality(quality: QualityPreset): void;
  dispose(): void;
  /** HIGH QUALITY sun shadows on the water. Call every rendered frame with IRendererPipeline.sunShadows(). */
  setSunShadows?(shadows: readonly THREE.DirectionalLightShadow[]): void;
}

/** Inputs of the music-reactive course water (water/TripWaterStyle). Build-time only. */
export interface TripWaterOptions {
  uniforms: TripUniforms;
  zones: ZoneDef[];
  blendM: number;
}

export interface WaterSystemOptions {
  renderer: THREE.WebGPURenderer;
  quality: QualityPreset;
  spline: TrackSpline;
  field: WaterField;
  optics: WaterOptics;
  environment: EnvironmentSpec;
  /** 'trip' builds the music-reactive course water from `tripWater`. Absent: the shipped shader, unchanged. */
  surfaceStyle?: 'trip';
  tripWater?: TripWaterOptions;
}

// ───────────────────────── Boats  (src/boats) ─────────────────────────

export interface BoatVisualFrame {
  dt: number;
  time: number;
  morph: number; // 0..~1.12
  overdrive: boolean;
  fuel01: number;
  wetness: number;
  steer: number;
  throttle: number;
  airborne: boolean;
  speed01: number; // speed / overdrive ceiling
}

export interface IBoatVisual {
  /** Origin = BoatState.position (design waterline, amidships); bow toward -Z. */
  readonly root: THREE.Group;
  readonly spec: BoatSpec;
  readonly nozzles: readonly THREE.Object3D[]; // exhaust anchors
  readonly sternAnchor: THREE.Object3D; // rooster tail origin
  readonly chineLeft: THREE.Object3D;
  readonly chineRight: THREE.Object3D;
  readonly cockpitAnchor: THREE.Object3D; // bow camera mount
  update(frame: BoatVisualFrame): void;
  setLivery(index: number, gold?: boolean): void;
  dispose(): void;
}

export interface BoatVisualOptions {
  livery: number;
  gold?: boolean;
  detail: 'hero' | 'rival';
  /** Trim shadow casting and heat haze. Default: detail === 'hero'. False for hero-detail rivals. */
  playerExtras?: boolean;
}

// ───────────────────────── Rendering + VFX  (src/rendering) ─────────────────────────

export interface IRendererPipeline {
  readonly renderer: THREE.WebGPURenderer;
  readonly isWebGPU: boolean;
  readonly sunDirection: THREE.Vector3;
  readonly sunColor: THREE.Color;
  /** Sky, sun, shadows (CSM), fog, ambient, PMREM environment map, exposure, grading, lightning schedule. */
  applyEnvironment(scene: THREE.Scene, environment: EnvironmentSpec): void;
  environmentMap(): THREE.Texture | null;
  /** Build (or rebuild) the post-processing graph for a scene and camera. */
  setView(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  setSpeedEffects(speed01: number, boost: number): void; // radial blur + chromatic fringe
  addLensWater(amount: number): void; // 0..1 wetness impulse on the lens droplets
  clearLensWater(): void;
  /** Current lightning flash 0..1 (0 on calm tracks). */
  flash(): number;
  setPhoto(params: PhotoParams | null): void;
  update(dt: number, time: number, focus: THREE.Vector3): void;
  render(): void;
  compile(): Promise<void>;
  setQuality(quality: QualityPreset): void;
  setResolutionScale(scale: number): void;
  resize(width: number, height: number): void;
  stats(): RenderStats;
  /** PNG data URL of the next rendered frame (photo mode). */
  capture(): Promise<string>;
  dispose(): void;

  // HIGH QUALITY hooks. Optional so that fakes and partial implementations stay valid.
  /** The sun's cascade shadows: a cached array, empty until they exist, no per-frame allocation. */
  sunShadows?(): readonly THREE.DirectionalLightShadow[];
  gpuCaps?(): GpuCaps;
  /** Device loss or an uncaptured GPU error. Returns an unsubscribe function. */
  onGpuFailure?(cb: (failure: GpuFailure) => void): () => void;
  /** GPU frame time, ms; null unless RendererOptions.trackTimestamp is on and the backend supports it. */
  gpuTimeMs?(): number | null;

  // Music-reactive course hooks.
  /** Adds or removes the trip post-processing steps (rebuilds the graph). */
  setTripMode?(on: boolean): void;
  /** Governed values from FlashGovernor.out, with FlashGovernor.reduce. null releases to neutral without a snap. */
  setTripEffects?(effects: TripEffects | null, reduce?: boolean): void;
  /** Snap the trip post values to neutral. Behind a loading screen only. */
  resetTripEffects?(): void;
  /** Live trip uniforms for the nebula sky (SkyRig.setTrip). */
  setTrip?(trip: TripUniforms | null): void;
}

export interface GpuFailure {
  kind: 'lost' | 'error';
  message: string;
}

export interface RendererOptions {
  quality: QualityPreset;
  resolutionScale: number;
  bus: EventBus;
  /** GPU timestamp queries for measurement. Off by default. */
  trackTimestamp?: boolean;
}

export type VFXBurstKind =
  | 'splash' | 'crown' | 'spray' | 'sparks' | 'explosion' | 'debris' | 'mist' | 'embers' | 'wood';

export interface IVFXSystem {
  readonly group: THREE.Group;
  init(): Promise<void>;
  /** visuals[i] belongs to boats[i]; either may be missing for culled boats. */
  update(
    dt: number, time: number, camera: THREE.PerspectiveCamera,
    boats: readonly BoatState[], visuals: readonly (IBoatVisual | undefined)[],
    water: WaterSampler,
  ): void;
  burst(kind: VFXBurstKind, x: number, y: number, z: number, intensity: number, dirX?: number, dirY?: number, dirZ?: number): void;
  setMistVolumes(volumes: readonly MistVolume[]): void;
  setRain(amount: number): void;
  setQuality(quality: QualityPreset): void;
  dispose(): void;
  /** Music-reactive course neon spray. 0 (default) keeps the shipped colour clamp. */
  setSpraySaturation?(amount: number): void;
  /** Softer, non-red explosions and one foam column for The Drop. Off (default) leaves every effect as before. */
  setCourseSoftFx?(on: boolean, reduce: boolean): void;
}

// ───────────────────────── Camera + input  (src/camera, src/core/InputManager) ─────────────────────────

export interface IChaseCameraRig {
  readonly mode: number; // 0 dynamic chase, 1 close action, 2 bow waterline
  setMode(mode: number): void;
  cycle(): void;
  setLookBack(on: boolean): void;
  /** position/quaternion are the interpolated render transform of the boat. */
  update(
    dt: number, time: number, boat: BoatState, position: THREE.Vector3, quaternion: THREE.Quaternion,
    spline: TrackSpline, water: WaterSampler,
  ): void;
  snap(): void;
  startOrbit(target: THREE.Vector3): void; // photo mode and podium
  orbit(deltaYaw: number, deltaPitch: number, deltaZoom: number): void;
  updateOrbit(dt: number, target: THREE.Vector3, autoSpin: number): void;
  endOrbit(): void;
  dispose(): void;
  /** Music-reactive course: extra FOV on boost and a smoothed roll. null: no effect. */
  setTripView?(view: TripView | null): void;
  /** Pose and projection without the trip offsets. The AI visibility probe must use this, never the shown camera. */
  writeProbeView?(out: THREE.PerspectiveCamera): void;
}

export interface TripView {
  fovBoostDeg: number;
  rollDeg: number;
}

export interface IInputManager {
  /** Smoothed and curved driving input, refreshed by poll(). */
  readonly boat: BoatInput;
  readonly actions: FrameActions;
  readonly gamepadConnected: boolean;
  /** Call once per rendered frame. airborne switches W/S (or stick Y) to pitch control. */
  poll(dt: number, airborne: boolean): void;
  /** Clear one-shot flags after the frame's fixed steps have run. */
  endFrame(): void;
  /** 'drive' captures driving keys; 'menu' emits UI nav edges only. */
  setContext(context: 'drive' | 'menu' | 'photo'): void;
  rumble(strong: number, weak: number, ms: number): void;
  /** Continuous water-texture haptics. */
  updateHaptics(dt: number, boat: BoatState | null): void;
  setRumbleEnabled(on: boolean): void;
  dispose(): void;
}

// ───────────────────────── Audio  (src/audio) ─────────────────────────

export interface IAudioSystem {
  readonly ready: boolean;
  /** Must be called from a user gesture. Safe to call repeatedly. */
  unlock(): Promise<void>;
  update(dt: number, frame: AudioFrame): void;
  setMusic(state: MusicState): void;
  announce(cue: AnnouncerCue): void;
  uiSound(kind: UISound): void;
  setVolumes(mix: AudioMix): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

// ───────────────────────── UI  (src/ui) ─────────────────────────

export interface UIActions {
  start(): void; // first gesture on the title screen
  hoverTrack(id: TrackId): void; // switches the live 3D backdrop (playable tracks only)
  confirmTrack(id: PlayableTrackId, mode: GameMode): void;
  hoverBoat(id: BoatId, livery: number, gold: boolean): void;
  previewMorph(on: boolean): void;
  confirmBoat(id: BoatId, livery: number, gold: boolean): void;
  back(): void;
  resume(): void;
  restart(): void;
  quitToMenu(): void;
  raceAgain(): void;
  nextTrack(): void;
  changeCraft(): void;
  continueChampionship(): void;
  abandonChampionship(): void;
  enterPhotoMode(): void;
  exitPhotoMode(): void;
  setPhoto(params: PhotoParams): void;
  orbitPhoto(deltaYaw: number, deltaPitch: number, deltaZoom: number): void;
  capturePhoto(): void;
  uiSound(kind: UISound): void;

  // Music-reactive course. Optional: the UI calls them with ?.
  setTripIntensity?(value01: number): void;
  setReduceFlashing?(on: boolean): void;
  selectBuiltinAudio?(): void;
  useMicrophone?(): void;
  loadAudioFile?(file: Blob): void;
  toggleMusicMute?(): void;
  /** Called right before a file or microphone dialog; the app pauses a solo race. */
  prepareAudioDialog?(): void;
  /** The DROP IN press. The app must call audio.unlock() first, then start loading. */
  dropIn?(): void;
}

export type UIScreen =
  | 'title' | 'trackSelect' | 'boatSelect' | 'loading' | 'hud' | 'pause' | 'results' | 'photo' | 'none'
  | 'dropIn' | 'multiplayer' | 'lobby' | 'netMenu';

export interface IUI {
  readonly screen: UIScreen;
  showTitle(): void;
  showTrackSelect(mode: GameMode): void;
  /** courseLabel: what the header says in place of the name of `trackId`, for a course not yet drawn. */
  showBoatSelect(context: {
    mode: GameMode; trackId: PlayableTrackId; boat: BoatId; livery: number; courseLabel?: string;
  }): void;
  showLoading(progress01: number, label: string): void;
  showHUD(layout: TrackLayout, spline: TrackSpline, mode: EventMode): void;
  /** Call every frame while racing. */
  updateHUD(model: HudModel, dt: number): void;
  showPause(): void;
  showResults(results: RaceResults, championship: ChampionshipView | null, records: { newLap: boolean; newTotal: boolean }): void;
  showPhotoMode(): void;
  hideAll(): void;
  /** Non-blocking notice, e.g. the WebGL2 fallback banner. */
  showNotice(text: string): void;
  setTelemetry(stats: RenderStats | null): void;
  /** Gamepad / keyboard menu navigation. Returns true when consumed. */
  navigate(nav: UINav): boolean;
  dispose(): void;
  /** The DROP IN screen of the music-reactive course. */
  showDropIn?(): void;
}

export type TripAudioSource = 'builtin' | 'file' | 'mic';

export interface TripAudioStatus {
  source: TripAudioSource;
  muted: boolean;
  /** True until the browser lets audio play (no mouse or keyboard gesture yet). */
  locked?: boolean;
  /** Why the microphone cannot be used; empty or missing when it can. */
  micBlocked?: string;
}

/** What the trip HUD reads every frame. Created by the app. */
export interface TripHudSource {
  /** 32 log bands, 0..1. The same array every frame, updated in place. */
  readonly bands: ArrayLike<number>;
  /** Polled every frame: return a stable object mutated in place, do not allocate. */
  status(): Readonly<TripAudioStatus>;
  /** Flash governor for full-screen HUD washes: governor.request('hud', strength). */
  requestHudFlash(strength: number): boolean;
}

/**
 * The UI's view of the touch layer (src/ui/touch): whether the touch UI is on, and the few things a screen may ask of
 * it. Absent means a build without touch support: every screen then behaves as it always did.
 */
export interface TouchUiOptions {
  /** The touch UI is on right now (a phone, a tablet, `?touch=1`, or a touch seen on a laptop). */
  readonly active: boolean;
  readonly deviceClass: 'desktop' | 'tablet' | 'phone';
  /** Fires when `active` changes. Returns an unsubscribe. */
  onChange(fn: (on: boolean) => void): () => void;
  /** Ask for the motion sensor. Call it from inside the tap that switches tilt steering on (iOS needs that). */
  requestTilt(): Promise<'granted' | 'denied' | 'unsupported'>;
  tiltSupported(): boolean;
  fullscreen: { available(): boolean; active(): boolean; toggle(): Promise<void> };
  /** Safe-area insets (notch, home bar) in CSS px. All zero on a screen without them. */
  insets(): { top: number; right: number; bottom: number; left: number };
}

export interface UIOptions {
  root: HTMLElement;
  bus: EventBus;
  actions: UIActions;
  settings: SettingsStore;
  trip?: TripHudSource;
  /** Present when online play is available; its absence hides every multiplayer entry point. */
  multiplayer?: MultiplayerUIActions;
  touch?: TouchUiOptions;
}
