/**
 * The game shell: boot, the menu-to-podium state machine, the frame loop, and the UIActions the
 * screens call. Modules never call each other directly; everything meets here.
 *
 * Online play is MatchController's (the connection, the lobby, the match lifecycle). Here it only builds and runs an
 * online race: every such branch keys on race.net or on the match, so single player does not pass through any of it.
 */
import * as THREE from 'three/webgpu';
import type { GpuFailure, IChampionship, TripView, UIActions } from '../core/contracts';
import { EventBus } from '../core/EventBus';
import { GameLoop } from '../core/GameLoop';
import { createInputManager, type InputManager } from '../core/InputManager';
import { clamp } from '../core/math';
import { effectiveQuality, extremeKnob, qualityClampNotice, SAFE_SETTINGS } from '../core/quality';
import { resolveReduceFlashing, SettingsStore } from '../core/SettingsStore';
import {
  createBoatInput, FIXED_DT, KT, type BoatId, type GameMode, type PhotoParams, type MusicState, type PlayableTrackId,
  type QualityPreset, type RaceConfig, type TrackId, type UISound, type BoatInput,
} from '../core/types';
import { BOAT_BY_ID } from '../boats/boatCatalog';
import { createChaseCameraRig, type ChaseCameraRig } from '../camera/ChaseCameraRig';
import { isTourFromOlderList, loadChampionship, startChampionship, type Championship } from '../game/Championship';
import { defaultRaceConfig, hashSeed } from '../game/config';
import { createRaceSession, type RaceSession } from '../game/RaceSession';
import { createVFXSystem } from '../rendering/GPUVFXSystem';
import { createForgeMaterialLibrary, type ForgeMaterialLibrary } from '../rendering/ProceduralPBRForge';
import type { RaceSetup } from '../net/protocol/messages';
import { SLOTS } from '../net/protocol/constants';
import { PeerRace } from '../net/sync/PeerRace';
import { createRendererPipeline } from '../rendering/RendererPipeline';
import { RoosterTailLens } from '../rendering/vfx/roosterTail';
import { RIDE_LANDMARKS } from '../tracks/layouts/ride/landmarks';
import { isPlayable, TRACK_BY_ID, TRACKS } from '../tracks/trackCatalog';
import { createUI, type UI } from '../ui/UIRoot';
import { createTouchSystem, type TouchSystem } from '../ui/touch';
import { phoneDefaultsPatch } from '../ui/touch/defaults';
import { bindSecretDiscovery } from '../ui/hud/partsALogic';
import { RANDOM_COURSE } from '../ui/art/boatSelectLogic';
import { createAttractFuel, feedAttract, preRollAttract, type AttractFuel } from './attract';
import { AttractDirector } from './AttractDirector';
import { AudioFrameBuilder } from './AudioFrameBuilder';
import { Autopilot } from './Autopilot';
import { BoatSet } from './BoatSet';
import { DryDock } from './DryDock';
import { installAudioDropGuard, nextCourse } from './courses';
import { MaterialPool } from './MaterialPool';
import { bindEffects, type LensRules } from './EffectsBridge';
import { gpuSettled, type FenceContext } from './gpuSettled';
import { MatchController, type CraftPick, type MatchHost } from './MatchController';
import { createAudioSystem, type AudioSystem } from './modules';
import { NetRace } from './NetRace';
import { LOAD_WAITING } from './netViews';
import { Stage } from './Stage';
import { TRIP_BOOST_FOV_DEG, TripDirector, tubeRollDeg, type TripTick } from './TripDirector';
import { World, WorldCache } from './World';

export type AppState =
  | 'boot' | 'title' | 'trackSelect' | 'boatSelect' | 'dropIn' | 'loading' | 'race' | 'paused' | 'photo' | 'results'
  | 'multiplayer' | 'lobby';

interface Backdrop {
  kind: 'none' | 'tour' | 'dock';
  track: PlayableTrackId;
}

export interface ActiveRace {
  readonly session: RaceSession;
  readonly world: World;
  readonly config: RaceConfig;
  readonly championshipRound: boolean;
  autopilot: Autopilot | null;
  /** Real seconds since the player's event ended; -1 while it is still running. */
  endedFor: number;
  resultsShown: boolean;
  /** Seconds the pack-battle music layer has disagreed with the player's position. */
  musicHold: number;
  prevS: number;
  prevBranch: number;
  lensTimer: number;
  /** An online race: its ticks come from the shared clock, it never pauses and it records nothing. */
  readonly net?: NetRace;
}

export interface AppOptions {
  container: HTMLElement;
  uiRoot: HTMLElement;
  forceWebGL?: boolean;
  /** ?safe=1: start from the safe graphics settings, whatever was saved. */
  safe?: boolean;
  /** GPU timestamp queries for measurement (RendererPipeline.gpuTimeMs). */
  trackTimestamp?: boolean;
}

const GOLD = '#ffd000';
/** One ceiling for every craft, so speed blur starts near 150 kt (spec 8.2) whatever boat is driven. */
const SPEED_EFFECT_CEILING_KT = 234;
const NO_AMBIENCE = { tunnel: 0, waterfall: 0 };
/**
 * The DROP IN orbit: a slow circle over the trip course's start basin, the Splashdown Lagoon. It is centred on the grid
 * 20 m ahead (the ride's startGrid landmark, so it follows the grid) and 8 m right of the middle: the giant counter lotus
 * stands left of the lagoon (RIDE_LANDMARKS.lagoonLotus, u -48) and the circle keeps 26 m or more from its middle. The
 * first lotus arch (s 60) is 30 m behind the nearest point of the circle, and the coaster's deck passes 50 m overhead.
 */
const DROP_ORBIT = {
  s: RIDE_LANDMARKS.startGrid.s + 20, u: 8, targetLift: 2, radius: 30, height: 14, radPerS: 0.1,
} as const;
/** Field of view of the menu flyover and the DROP IN orbit. */
const MENU_FOV = 58;
/** Holds the beat-locked song at the start line while its race loads. */
const SONG_HELD = { renderSimTime: 0, running: false, lock: false } as const;
/** Main-line s of the Ironvale blast doors (IRONVALE_LANDMARKS.blastDoors): the exit into the reservoir flashes lightning. */
const IRONVALE_BLAST_DOOR_S = 480;
/**
 * Real frames the music-reactive course draws behind its loading screen AFTER compile()'s own: the post graph builds more
 * of its pipelines on its next frames (the screen-space reflections, the bloom passes, the render-to-texture quads), and
 * without these they were first made 0.1 s into the race (a stall of about 0.45 s, measured with a fresh browser profile).
 * Three more were enough: after them nothing is compiled again during the race.
 */
const TRIP_SETTLE_FRAMES = 3;
/** Resolves after the browser has had a chance to paint (with a timer fallback for hidden tabs). */
const yieldFrame = (): Promise<void> => new Promise((resolve) => {
  const timer = setTimeout(resolve, 60);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(timer); resolve(); }, 0));
});

export class App implements UIActions {
  readonly settings = new SettingsStore();
  readonly bus = new EventBus();
  /** The title-screen race runs on its own bus so it never reaches the HUD, announcer or haptics. */
  private readonly attractBus = new EventBus();
  readonly input: InputManager;
  /** The phone layer: on-screen driving controls, tilt, vibration, wake lock. Inert on a desktop. */
  readonly touch: TouchSystem;
  readonly audio: AudioSystem;
  readonly ui: UI;
  /** Online play. Idle, and out of the way, until the player opens it. */
  readonly match: MatchController;
  /** An online race has been asked for and is not on screen yet. */
  private netPending = false;
  /** Keeps an online race running in a hidden tab when nothing arrives to drive it. */
  private netTimer = 0;
  /** The tab was hidden: snap the camera once the race has caught up. */
  private netSnap = false;
  private readonly netStep = (): void => this.fixedStep(FIXED_DT);
  /** The interface's size in CSS px, for the online name tags. */
  private readonly uiSize = { width: 0, height: 0 };
  stage!: Stage;
  rig!: ChaseCameraRig;
  worlds!: WorldCache;
  materials!: MaterialPool<ForgeMaterialLibrary>;
  state: AppState = 'boot';
  race: ActiveRace | null = null;
  compiling = false;
  /** Debug and verification: the AI drives the next races. */
  useAutopilot = false;

  private readonly loop = new GameLoop((dt) => this.fixedStep(dt), (alpha, dt) => this.render(alpha, dt));
  private readonly boats = new BoatSet();
  private readonly attractBoats = new BoatSet();
  private attract: { session: RaceSession; world: World; fuel: AttractFuel } | null = null;
  private dock = new DryDock();
  private readonly director = new AttractDirector();
  private readonly audioFrame = new AudioFrameBuilder();
  private readonly idleInput = createBoatInput();
  private wanted: Backdrop = { kind: 'none', track: 'solaris' };
  private applied: Backdrop | null = null;
  private job: Promise<void> = Promise.resolve();
  /** Courses whose shaders have been compiled. */
  private readonly compiled = new WeakSet<World>();
  private hoverTimer = 0;
  private loadToken = 0;
  private championship: IChampionship | null = null;
  /** Craft the player has confirmed once although it would replace a saved tour. */
  private replaceTourWith: BoatId | null = null;
  private music: MusicState = 'off';
  private snapCamera = false;
  /** Debug: set by debugDrive; the race then advances only through it, never with the clock on the wall. */
  private debugHeld = false;
  private soundHintShown = false;
  private attempt = 0;
  private stepsRun = 0;
  private lastFrameAt = 0;
  private menuTime = 0;
  private simMs = 0;
  private simMsSmoothed = 0;
  private telemetryTimer = 0;
  /** The player's choice (settings.quality). The pipeline takes it and limits itself. */
  private requestedQuality: QualityPreset;
  /** What the GPU can really build (pipeline.activeQuality): water, particles, scenery and boats get this one. */
  private graphics: QualityPreset;
  private gpuFailureReported = false;
  /** The music-reactive course's conductor; it stays neutral everywhere else. */
  readonly trip: TripDirector;
  private reduceFlashing = false;
  private reducedMotion: MediaQueryList | null = null;
  private readonly tailLens = new RoosterTailLens();
  private readonly tripTick: TripTick = { time: 0, running: false, boosting: false, focus: null, dropAt: -1 };
  private readonly tripView: TripView = { fovBoostDeg: 0, rollDeg: 0 };
  private readonly songSync = { renderSimTime: 0, running: false, lock: false };
  private readonly lensRules: LensRules = { trip: false, reduce: false };
  private dropAngle = 0;
  private readonly sel = {
    mode: 'arcade' as GameMode, trackId: 'solaris' as PlayableTrackId, boat: 'valkyrie' as BoatId,
    livery: 0, gold: false,
  };

  private readonly focus = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  /** The drawn boats' roots, handed to the camera rig every frame on the music-reactive course (ChaseCameraRig.setRivals). */
  private readonly rivalRoots: (THREE.Object3D | undefined)[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();
  /** The camera without the trip course's FOV and roll: what the AI's visibility probe is built from. */
  private readonly probe = new THREE.PerspectiveCamera();

  private constructor(private readonly options: AppOptions) {
    // Before the quality is read: a phone's first launch starts lighter (once; the player's own choices are kept).
    this.touch = createTouchSystem({ win: window, doc: document, host: options.uiRoot, settings: this.settings, bus: this.bus });
    const phone = phoneDefaultsPatch(this.settings.settings, this.touch.env);
    if (phone) this.settings.update(phone);
    if (options.safe) this.settings.update({ ...SAFE_SETTINGS });
    this.requestedQuality = this.settings.settings.quality;
    this.graphics = this.requestedQuality;
    this.input = createInputManager(this.bus, window);
    this.input.setTouchSource(this.touch.source);
    this.audio = createAudioSystem(this.bus, this.settings.settings.volumes);
    this.trip = new TripDirector(this.audio);
    // Passing UIOptions.multiplayer is what shows the multiplayer entry points.
    this.match = new MatchController(this.matchHost(), undefined, undefined, () => this.settings.multiplayer);
    this.ui = createUI({
      root: options.uiRoot, bus: this.bus, actions: this, settings: this.settings, trip: this.trip.hudSource,
      multiplayer: this.match, touch: this.touch.ui,
    });
  }

  static async boot(options: AppOptions): Promise<App> {
    const app = new App(options);
    await app.init();
    return app;
  }

  private async init(): Promise<void> {
    const started = performance.now();
    const mark = (label: string): void => console.info(`[boot] ${label} @ ${(performance.now() - started).toFixed(0)} ms`);
    const { ui, bus, settings } = this;
    ui.showLoading(0.03, 'Starting renderer');
    await yieldFrame();
    const pipeline = await createRendererPipeline(this.options.container, {
      quality: this.requestedQuality, resolutionScale: settings.settings.resolutionScale, bus,
      forceWebGL: this.options.forceWebGL, trackTimestamp: this.options.trackTimestamp,
    });
    this.graphics = pipeline.activeQuality;
    pipeline.setTrip(this.trip.uniforms);
    pipeline.onGpuFailure((failure) => this.onGpuFailure(failure));
    // Registered this early so a resize during the rest of the boot is not lost.
    const resize = (): void => {
      pipeline.resize(window.innerWidth, window.innerHeight);
      if (this.stage) {
        this.stage.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
        this.stage.camera.updateProjectionMatrix();
      }
    };
    window.addEventListener('resize', resize);
    resize();
    mark(`renderer (${pipeline.isWebGPU ? 'WebGPU' : 'WebGL2'})`);

    ui.showLoading(0.15, 'Forging materials');
    await yieldFrame();
    this.materials = new MaterialPool((quality) => createForgeMaterialLibrary(pipeline.renderer, quality));
    await this.materials.get(this.graphics);
    mark('materials');

    ui.showLoading(0.42, 'Priming particles');
    const vfx = createVFXSystem(pipeline.renderer, this.graphics);
    await vfx.init();
    vfx.bindEventBus(bus);
    vfx.bindEventBus(this.attractBus);
    mark('particles');

    this.stage = new Stage(pipeline, vfx);
    this.rig = createChaseCameraRig(this.stage.camera, bus);
    this.rig.setMode(settings.settings.cameraMode);
    const rules = (): LensRules => {
      this.lensRules.trip = !!this.stage.active?.trip;
      this.lensRules.reduce = this.reduceFlashing;
      return this.lensRules;
    };
    bindEffects(bus, this.stage, () => this.state === 'race', rules);
    bindEffects(this.attractBus, this.stage, () => false, rules);
    // A find on a hidden route (or the air-only gold core) is saved and announced once per profile. The bus lives as long
    // as the app, so the unsubscribe function is not kept.
    bindSecretDiscovery(bus, settings, () => this.race?.world.layout ?? null);
    bus.on('reset', (e) => {
      if (e.boat === 0) this.snapCamera = true;
    });
    bus.on('overdrive:on', (e) => {
      if (e.boat === 0 && this.state === 'race') this.trip.ignite();
    });
    for (const source of [bus, this.attractBus]) {
      source.on('catastrophe', (e) => {
        if (e.value === 1 && e.text === 'The Drop') this.trip.drop();
      });
    }
    this.worlds = new WorldCache({ quality: () => this.graphics }, (id) => World.create(id, {
      renderer: pipeline.renderer, materials: (quality) => this.materials.get(quality), bus,
      quality: () => this.graphics, trip: this.trip.uniforms,
    }));
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
    this.applyAccessibility();

    ui.showLoading(0.52, 'Building Solaris Cove');
    await yieldFrame();
    await this.worlds.get('solaris');
    mark('Solaris Cove');

    // On WebGPU the title screen sweeps over both courses, so the second one is built and compiled here, behind the
    // loading bar. On WebGL2 compiling it can take most of a minute: it waits for its first race's loading screen,
    // and the menus stay on Solaris until then (tourCourse).
    if (pipeline.isWebGPU) {
      ui.showLoading(0.68, 'Building Ironvale Spillway');
      await yieldFrame();
      await this.warmCourse('ironvale');
      mark('Ironvale Spillway');
    }

    ui.showLoading(0.84, 'Compiling shaders');
    await yieldFrame();
    this.input.setRumbleEnabled(settings.settings.rumble);
    this.listen();
    await this.setBackdrop('tour', 'solaris');
    mark('ready');

    if (!pipeline.isWebGPU) ui.showNotice('WebGPU unavailable: running in WebGL2 compatibility mode');
    this.noticeQualityClamp();
    this.state = 'title';
    ui.showTitle();
    this.input.setContext('menu');
    this.lastFrameAt = performance.now();
    requestAnimationFrame(this.tick);
  }

  private listen(): void {
    document.addEventListener('visibilitychange', () => {
      this.match.setAway(document.hidden);
      if (this.race?.net) this.netVisibility(this.race.net, document.hidden); // an online race never pauses
      else if (document.hidden && this.state === 'race') this.pause();
    });
    window.addEventListener('pagehide', () => this.match.pageGone());
    const measure = (): void => {
      this.uiSize.width = this.options.uiRoot.clientWidth || window.innerWidth;
      this.uiSize.height = this.options.uiRoot.clientHeight || window.innerHeight;
    };
    window.addEventListener('resize', measure);
    measure();
    // Browsers only start audio from a real gesture. Ask from inside every one until it is really running
    // (a resolved unlock() is not proof of that), and again if the browser ever suspends it.
    const unlock = (): void => {
      if (this.audio.stats.contextState !== 'running') void this.audio.unlock();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    // iOS Safari only counts the end of a touch (touchend, click, pointerup) as the gesture that starts audio.
    window.addEventListener('pointerup', unlock);
    window.addEventListener('touchend', unlock);
    window.addEventListener('click', unlock);
    // A rotation reports the old size at the event on iOS: settle, then let every resize listener measure again.
    window.addEventListener('orientationchange', () => { window.setTimeout(() => window.dispatchEvent(new Event('resize')), 300); });
    this.settings.onChange(() => this.applySettings());
    this.reducedMotion?.addEventListener?.('change', () => this.applyAccessibility());
    installAudioDropGuard(window);
  }

  private onGpuFailure(failure: GpuFailure): void {
    console.error(`[gpu] ${failure.kind}: ${failure.message}`);
    if (this.gpuFailureReported) return;
    if (failure.kind === 'lost') {
      this.gpuFailureReported = true;
      this.ui.showNotice('The graphics device was lost. Reload the page to carry on.');
    } else if (this.settings.settings.quality === 'extreme') {
      this.gpuFailureReported = true;
      this.ui.showNotice('A graphics error occurred: switching to HIGH PERFORMANCE.');
      // later, not from inside the renderer's own error callback
      window.setTimeout(() => this.settings.update({ quality: SAFE_SETTINGS.quality }), 0);
    }
  }

  private applySettings(): void {
    const s = this.settings.settings;
    if (s.quality !== this.requestedQuality) {
      this.requestedQuality = s.quality;
      this.applyQuality();
    }
    this.stage.pipeline.setResolutionScale(s.resolutionScale);
    this.audio.setVolumes(s.volumes);
    this.input.setRumbleEnabled(s.rumble && this.state !== 'results');
    if (this.rig.mode !== s.cameraMode) this.rig.setMode(s.cameraMode);
    this.applyAccessibility();
  }

  /** Trip Intensity and Reduce Flashing, also re-read when the system's reduced-motion preference flips. */
  private applyAccessibility(): void {
    const s = this.settings.settings;
    this.reduceFlashing = resolveReduceFlashing(s.reduceFlashing);
    this.trip.setReduce(this.reduceFlashing);
    this.trip.setIntensity(s.tripIntensity);
    this.stage.setReduceFlashing(this.reduceFlashing);
  }

  // ───────────────────────── graphics quality ─────────────────────────

  /** Tells the player when HIGH QUALITY is asked for and the GPU cannot build it. */
  private noticeQualityClamp(): void {
    const caps = this.stage.pipeline.gpuCaps();
    const text = qualityClampNotice(effectiveQuality(this.requestedQuality, caps).reason);
    if (text) this.ui.showNotice(text);
  }

  /**
   * The switch, live: post effects, shadows, particles and water change at once. Scenery detail, view distance,
   * texture size and boat detail are fixed when they are built, so they follow when the next race loads, behind its
   * loading screen: nothing is rebuilt (or stalls) while the player is looking at it.
   */
  private applyQuality(): void {
    const { pipeline, vfx } = this.stage;
    pipeline.setQuality(this.requestedQuality);
    this.noticeQualityClamp();
    const effective = pipeline.activeQuality;
    if (effective === this.graphics) return;
    this.graphics = effective;
    vfx.setQuality(effective);
    this.worlds.forEach((w) => w.water.setQuality(effective));
    const active = this.stage.active;
    if (active) {
      // The rebuilt particle and water resources need their per-course settings again.
      this.stage.active = null;
      this.stage.activate(active);
    }
    if (this.worlds.stale()) this.ui.showNotice('Scenery and boat detail change when the next race loads.');
  }

  /**
   * Behind a race's loading screen, with no backdrop up: a course built for another preset is disposed, so that the
   * next get() builds it again.
   */
  private async dropStaleCourse(id: PlayableTrackId): Promise<void> {
    if (!this.worlds.stale(id)) return;
    if (this.stage.active && this.stage.active === this.worlds.peek(id)) {
      this.stage.release();
      this.applied = null;
    }
    await this.worlds.evict(id);
  }

  /** Frees texture libraries that no built course uses any more (never the current preset's). */
  private pruneMaterials(): void {
    const used = new Set<ForgeMaterialLibrary>();
    this.worlds.forEach((w) => used.add(w.materials));
    this.materials.prune(this.graphics, used);
  }

  /** Builds a course and compiles its shaders now, so that showing it later does not stall. */
  private async warmCourse(id: PlayableTrackId): Promise<void> {
    const world = await this.worlds.get(id);
    this.compiling = true;
    try {
      this.activate(world);
      await this.compileCourse(world);
    } finally {
      this.compiling = false;
    }
  }

  /** Compiles the course on the stage. On WebGL2 it also waits for the driver to finish (gpuSettled). */
  private async compileCourse(world: World): Promise<void> {
    const { pipeline } = this.stage;
    await pipeline.compile();
    // Music-reactive course only (the other courses are drawn as they always were): see TRIP_SETTLE_FRAMES.
    if (world.trip && pipeline.isWebGPU) for (let i = 0; i < TRIP_SETTLE_FRAMES; i++) await pipeline.compile();
    if (!pipeline.isWebGPU) await gpuSettled((pipeline.renderer.backend as unknown as { gl?: FenceContext }).gl);
    this.compiled.add(world);
  }

  /** Puts a course on the stage and points everything per-course at it. `dock`: the quiet showcase backdrop. */
  private activate(world: World, dock = false): boolean {
    const changed = this.stage.activate(world);
    this.audio.setWaterfallEmitters(dock ? null : world.runtime.waterfallEmitters);
    this.trip.setCourse(dock ? null : world.trip, world.spline.mainLength);
    return changed;
  }

  private heroRivals(): boolean {
    return extremeKnob(this.graphics, 'heroRivals');
  }

  // ───────────────────────── frame loop ─────────────────────────

  private readonly tick = (now: number): void => {
    requestAnimationFrame(this.tick);
    const dt = clamp((now - this.lastFrameAt) / 1000, 0, 0.08);
    this.lastFrameAt = now;
    const race = this.race;
    this.touch.setRacing(this.input.context === 'drive'); // the driving controls show only while the boat can be driven
    this.input.poll(dt, race?.session.player.airborne ?? false);
    this.handleActions();
    this.stepsRun = 0;
    this.simMs = 0;
    const online = this.race?.net;
    if (online?.live) this.netFrame(online, dt);
    else this.loop.advance(dt);
    this.input.endFrame(this.stepsRun);
    this.input.updateHaptics(dt, this.state === 'race' ? (this.race?.session.player ?? null) : null);
    this.simMsSmoothed += (this.simMs - this.simMsSmoothed) * 0.08;
    this.telemetryTimer += dt;
    if (this.telemetryTimer > 0.25) {
      this.telemetryTimer = 0;
      this.stage.pipeline.setCpuSimMs(this.simMsSmoothed);
      this.ui.setTelemetry(this.settings.settings.showTelemetry ? this.stage.pipeline.stats() : null);
    }
  };

  private handleActions(): void {
    const state = this.state;
    const a = this.input.actions;
    // Keys with a menu meaning (arrows, Enter, Esc) take the normal route, so they can reach the gear.
    if (state === 'title' && a.anyPressed && a.nav.length === 0) this.ui.navigate('start');
    for (let i = 0; i < a.nav.length; i++) this.ui.navigate(a.nav[i]!);
    if (state === 'race') {
      if (a.pause) {
        if (this.race?.net) this.openNetMenu(this.race.net);
        else this.pause();
      } else if (a.cameraToggle) {
        this.rig.cycle();
        this.settings.update({ cameraMode: this.rig.mode });
      }
      this.rig.setLookBack(a.lookBack);
    }
    if (this.state === 'photo') this.input.setLookEnabled(!this.ui.photoPanelOpen);
  }

  private fixedStep(dt: number): void {
    this.stepsRun++;
    if (this.compiling || this.debugHeld) return;
    const started = performance.now();
    const race = this.race;
    if (race && (this.state === 'race' || this.state === 'results')) {
      if (race.net) {
        this.stepNetRace(race, race.net, dt);
      } else {
        const input = race.autopilot ? race.autopilot.drive(dt) : this.input.boat;
        race.session.fixedStep(input, dt);
      }
    } else if (this.attract && (this.state === 'title' || this.state === 'trackSelect' || this.state === 'dropIn'
      || this.state === 'multiplayer' || this.state === 'lobby')) {
      this.attract.session.fixedStep(this.idleInput, dt);
    }
    this.simMs += performance.now() - started;
  }

  /** Cuts every engine, rival, spray and ambience voice: nothing renders (or updates audio) during a load. */
  private silenceVoices(): void {
    this.audio.silence();
  }

  private setMusic(state: MusicState): void {
    this.music = state;
    this.audio.setMusic(state);
  }

  /** Spec 9.2: contesting a podium place raises the pack-battle layer, with a short hold against flapping. */
  private packMusic(race: ActiveRace, dt: number): void {
    if (race.session.phase !== 'racing' || race.config.opponents <= 0) return;
    const want: MusicState = race.session.hud.position <= 3 ? 'intense' : 'race';
    if (want === this.music) {
      race.musicHold = 0;
      return;
    }
    race.musicHold += dt;
    if (race.musicHold > 2) this.setMusic(want);
  }

  private render(alpha: number, dt: number): void {
    if (this.compiling || this.state === 'boot' || this.state === 'loading') return;
    const effectsDt = this.loop.paused || this.debugHeld ? 0 : dt * this.loop.timeScale;
    if (this.race) this.renderRace(this.race, alpha, effectsDt, dt);
    else this.renderBackdrop(alpha, effectsDt, dt);
  }

  private renderRace(race: ActiveRace, alpha: number, effectsDt: number, dt: number): void {
    const { session, world } = race;
    const { stage, rig } = this;
    const time = Math.max(0, session.sim.time - (1 - alpha) * FIXED_DT);
    this.boats.sync(alpha, effectsDt, time);
    const player = session.player;
    const mine = this.boats.controllers[0]!;
    if (this.snapCamera) {
      this.snapCamera = false;
      rig.snap();
    }
    // Before the camera and stage.frame(): the sky reads the trip uniforms in the renderer's update.
    if (world.trip) this.tripRaceFrame(race, time, effectsDt, dt);
    // The music-reactive course only: the camera keeps clear of the rivals' hulls (no other course is given them).
    this.giveRivalsToCamera(world.trip !== null);

    if (this.state === 'photo') {
      const look = this.input.look;
      rig.orbit(look.yaw * 1.8 * dt, look.pitch * 1.2 * dt, look.zoom * 1.2 * dt);
      rig.updateOrbit(dt, mine.renderPosition, 0);
    } else if (this.state === 'results') {
      rig.updateOrbit(dt, this.winner(race).renderPosition, 0.22);
    } else if (effectsDt > 0) {
      rig.update(effectsDt, time, player, mine.renderPosition, mine.renderQuaternion, world.spline, world.field);
    }

    // What the player can see: the AI hides its rubber-banding behind this. Built without the trip course's FOV
    // and roll, so Trip Intensity and Reduce Flashing can never change how the rivals drive.
    stage.camera.updateMatrixWorld();
    const probe = this.probe;
    rig.writeProbeView(probe);
    this.viewProjection.multiplyMatrices(probe.projectionMatrix, probe.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection, probe.coordinateSystem);

    const racing = this.state === 'race';
    const speedKt = player.speed / KT;
    // Left alone while paused: sending zero boost would replay the ignition punch on resume.
    if (this.state !== 'paused' && this.state !== 'photo') {
      stage.pipeline.setSpeedEffects(
        racing ? clamp(speedKt / SPEED_EFFECT_CEILING_KT, 0, 1) : 0,
        racing ? Math.max(clamp(player.morph, 0, 1), rig.launchBlur) : 0, // a Super Start kicks the blur
      );
    }
    stage.vfx.setChaseClearing(racing ? 1 : 0);
    if (racing && effectsDt > 0) this.lensEffects(race, effectsDt, speedKt);

    stage.frame({
      dt: effectsDt, time, focus: mine.renderPosition, boats: session.sim.boats, visuals: this.boats.visuals,
      world: session.sim.world,
    });
    this.ui.updateHUD(session.hud, this.loop.paused ? 0 : dt);
    if (racing) this.packMusic(race, dt);
    this.audio.update(dt, this.audioFrame.build(
      dt, stage.camera, session.sim.boats, true, stage.ambience, world.entry.environment.rain,
    ));
    // The barge groans from its crane until it falls (not while paused: effectsDt is 0 then).
    if (racing) this.audioFrame.creakSetPieces(effectsDt, world, session.sim.world.catastrophes, this.audio);
    if (race.net) this.drawNetOverlay(race.net); // after stage.frame(): the camera has its final pose
    if (!this.loop.paused) {
      if (race.net) this.watchNetFinish(race, race.net, dt);
      else this.watchFinish(race, dt);
    }
  }

  /** The camera rig's view of the other boats: this frame's drawn roots on the music-reactive course, none elsewhere. */
  private giveRivalsToCamera(on: boolean): void {
    if (!on) {
      this.rig.setRivals(null, 0);
      return;
    }
    const roots = this.rivalRoots;
    const visuals = this.boats.visuals;
    roots.length = visuals.length;
    for (let i = 0; i < visuals.length; i++) roots[i] = visuals[i]?.root;
    this.rig.setRivals(roots, 0); // the followed boat is boat 0 (BoatSet.controllers[0])
  }

  /** One frame of the music-reactive course while a race is on screen (running, paused, photo or results). */
  private tripRaceFrame(race: ActiveRace, time: number, effectsDt: number, dt: number): void {
    const { session, world } = race;
    const player = session.player;
    const racing = this.state === 'race';
    const tick = this.tripTick;
    tick.time = time;
    tick.running = racing && effectsDt > 0;
    tick.boosting = player.overdrive && !player.finished;
    tick.focus = player.sample;
    tick.dropAt = -1;
    const defs = world.layout.catastrophes;
    for (let i = 0; i < defs.length; i++) {
      const state = session.sim.world.catastrophes[i];
      if (defs[i]!.kind === 'drop' && state?.phase === 1) tick.dropAt = state.impactAt;
    }
    this.trip.update(dt, tick);
    const governor = this.trip.governor;
    this.stage.pipeline.setTripEffects(governor.out, governor.reduce);

    if (racing) {
      const view = this.tripView;
      view.fovBoostDeg = TRIP_BOOST_FOV_DEG * governor.boostLevel;
      view.rollDeg = governor.reduce || this.reducedMotion?.matches
        ? 0 : tubeRollDeg(player.sample.branch, player.sample.s);
      this.rig.setTripView(view);
    } else {
      this.rig.setTripView(null);
    }
    world.wakes?.update(effectsDt, session.sim.boats, this.boats.visuals, governor.intensity);

    // The song stays locked to the drawn race clock until the player finishes; then it runs free.
    const song = this.songSync;
    song.renderSimTime = time;
    song.running = this.state !== 'paused' && this.state !== 'photo';
    song.lock = !player.finished && session.phase !== 'finished' && session.phase !== 'failed';
    this.audio.syncSoundtrack(song);
    this.showAudioNotice();
  }

  private showAudioNotice(): void {
    const notice = this.trip.takeNotice();
    if (notice) this.ui.showNotice(notice);
  }

  /** Waterfall curtains and the low bow camera put water on the lens. */
  private lensEffects(race: ActiveRace, dt: number, speedKt: number): void {
    const player = race.session.player;
    const sample = player.sample;
    const curtains = race.world.layout.curtains;
    // (the trip course's curtain is a dry portal, and the caldera's are threads of magma: no drench and no mist there)
    if (!race.world.trip && race.world.id !== 'caldera' && sample.branch === race.prevBranch && sample.s - race.prevS > 0
      && sample.s - race.prevS < 40) {
      for (let i = 0; i < curtains.length; i++) {
        const c = curtains[i]!;
        if (c.branch !== sample.branch || race.prevS >= c.s || sample.s < c.s) continue;
        if (Math.abs(sample.u - c.u) > c.width / 2) continue;
        // (Frostmaw's curtains are thin glacier drips and icicle veils on technical stretches: a splash, not a drenching)
        this.stage.pipeline.addLensWater(race.world.id === 'frostmaw' ? 0.3 : 1);
        this.stage.vfx.burst('mist', player.position.x, player.position.y + 1.5, player.position.z, 1);
      }
    }
    // Ironvale beat (spec section 6): bursting out of the blast doors (s 480) is lit by an instant lightning flash.
    if (race.world.id === 'ironvale' && sample.branch === 0 && race.prevBranch === 0
      && race.prevS < IRONVALE_BLAST_DOOR_S && sample.s >= IRONVALE_BLAST_DOOR_S && sample.s - race.prevS < 40) {
      this.stage.pipeline.triggerLightning(1);
    }
    race.prevS = sample.s;
    race.prevBranch = sample.branch;
    race.lensTimer += dt;
    if (this.rig.mode === 2 && !player.airborne && speedKt > 70 && race.lensTimer > 0.3) {
      race.lensTimer = 0;
      this.stage.pipeline.addLensWater(0.06 + 0.1 * player.wetness);
    }
    const tail = this.tailLens.update(dt, player, race.session.sim.boats);
    if (tail > 0) this.stage.pipeline.addLensWater(tail); // sitting in a rival's rooster tail
  }

  private renderBackdrop(alpha: number, effectsDt: number, dt: number): void {
    const { stage } = this;
    const world = stage.active;
    if (!world) return;
    stage.pipeline.setSpeedEffects(0, 0);
    stage.vfx.setChaseClearing(0);
    if (this.dock.visible) {
      this.menuTime += dt;
      this.dock.update(dt, this.menuTime, stage.camera);
      stage.frame({ dt, time: this.menuTime, focus: this.dock.position, boats: [], visuals: [], world: null });
      this.audio.update(dt, this.audioFrame.build(dt, stage.camera, [], false, NO_AMBIENCE, 0));
      return;
    }
    const attract = this.attract;
    if (!attract || attract.world !== world) return;
    const time = Math.max(0, attract.session.sim.time - (1 - alpha) * FIXED_DT);
    this.attractBoats.sync(alpha, effectsDt, time);
    if (this.state === 'title') {
      if (this.director.update(dt, time, stage.camera, world, this.attractBoats.controllers)) {
        // Spec 10.1: the title sweeps across both courses, changing after each run of shots (WebGL2: Solaris only).
        void this.setBackdrop('tour', stage.pipeline.isWebGPU && world.id === 'solaris' ? 'ironvale' : 'solaris');
      }
    } else {
      if (this.state === 'dropIn' && world.trip) {
        this.dropInOrbit(dt, world);
      } else {
        this.menuTime += dt;
        world.runtime.flyover(this.menuTime, stage.camera.position, this.focus);
        stage.camera.lookAt(this.focus);
      }
      if (stage.camera.fov !== MENU_FOV) {
        stage.camera.fov = MENU_FOV;
        stage.camera.updateProjectionMatrix();
      }
    }
    // Keep the pack in Overdrive often enough to look like a title sequence.
    feedAttract(attract.fuel, attract.session, effectsDt);
    if (world.trip) this.tripBackdropFrame(world, attract.session, time, effectsDt, dt);
    stage.camera.getWorldDirection(this.forward);
    this.focus.copy(stage.camera.position).addScaledVector(this.forward, 28);
    stage.frame({
      dt: effectsDt, time, focus: this.focus, boats: attract.session.sim.boats,
      visuals: this.attractBoats.visuals, world: attract.session.sim.world,
    });
    this.audio.update(dt, this.audioFrame.build(
      dt, stage.camera, attract.session.sim.boats, false, stage.ambience, world.entry.environment.rain,
    ));
  }

  private dropInOrbit(dt: number, world: World): void {
    const camera = this.stage.camera;
    this.dropAngle += dt * DROP_ORBIT.radPerS;
    world.spline.positionAt(0, DROP_ORBIT.s, DROP_ORBIT.u, 0, this.focus);
    camera.position.set(
      this.focus.x + Math.cos(this.dropAngle) * DROP_ORBIT.radius,
      this.focus.y + DROP_ORBIT.height,
      this.focus.z + Math.sin(this.dropAngle) * DROP_ORBIT.radius,
    );
    this.focus.y += DROP_ORBIT.targetLift;
    camera.lookAt(this.focus);
  }

  /** The trip course behind a menu: the attract race drives the zones and wakes, the beat clock the lights. */
  private tripBackdropFrame(world: World, session: RaceSession, time: number, effectsDt: number, dt: number): void {
    const tick = this.tripTick;
    tick.time = time;
    tick.running = effectsDt > 0;
    tick.boosting = false;
    tick.focus = session.sim.boats[0]?.sample ?? null;
    tick.dropAt = -1;
    this.trip.update(dt, tick);
    const governor = this.trip.governor;
    this.stage.pipeline.setTripEffects(governor.out, governor.reduce);
    world.wakes?.update(effectsDt, session.sim.boats, this.attractBoats.visuals, governor.intensity);
    // Acts only while the course soundtrack is selected (DROP IN: its free-running pad).
    const song = this.songSync;
    song.renderSimTime = time;
    song.running = true;
    song.lock = false;
    this.audio.syncSoundtrack(song);
    this.showAudioNotice();
  }

  // ───────────────────────── backdrops ─────────────────────────

  /**
   * The course a menu tour may show. A first compile on WebGL2 freezes the page for tens of seconds, so there a menu
   * shows only a course that is already compiled; any other waits for its race's loading screen, and Solaris
   * (compiled at boot) stands in.
   */
  private tourCourse(track: PlayableTrackId): PlayableTrackId {
    if (this.stage.pipeline.isWebGPU) return track;
    const world = this.worlds.peek(track);
    return world && this.compiled.has(world) ? track : 'solaris';
  }

  /** Requests a menu backdrop. Requests run one at a time and only the newest one is applied. */
  private setBackdrop(kind: Backdrop['kind'], track: PlayableTrackId): Promise<void> {
    this.wanted = { kind, track };
    this.job = this.job.then(() => this.applyBackdrop()).catch((error: unknown) => {
      console.error('backdrop failed', error);
    });
    return this.job;
  }

  private async applyBackdrop(): Promise<void> {
    const want = this.wanted;
    if (want === this.applied) return;
    if (want.kind === 'none') {
      this.stopAttract();
      this.dock.hide();
      this.applied = want;
      return;
    }
    const world = await this.worlds.get(want.track);
    if (want !== this.wanted) return; // a newer request is queued behind this one
    if (this.stage.active !== world) this.silenceVoices();
    this.compiling = true;
    try {
      const changed = this.activate(world, want.kind === 'dock');
      if (want.kind === 'tour') {
        this.dock.hide();
        if (this.attract?.world !== world) {
          this.stopAttract();
          this.startAttract(world);
          if (!changed) this.stage.resetEffects();
        }
      } else {
        this.stopAttract();
        if (!this.dock.visible) {
          world.reset();
          this.stage.resetEffects();
          world.runtime.setMode('arcade');
          this.dock.show(world);
        }
      }
      if (changed) {
        await world.water.warmup();
        await this.compileCourse(world);
      }
    } finally {
      this.compiling = false;
    }
    this.applied = want;
  }

  private startAttract(world: World): void {
    world.reset();
    const config: RaceConfig = {
      ...defaultRaceConfig(world.id, 'arcade', 'valkyrie', 1),
      attract: true, checkpointTimer: false, opponents: 11, seed: hashSeed('attract', world.id, ++this.attempt),
    };
    const session = createRaceSession(config, {
      layout: world.layout, spline: world.spline, water: world.field, bus: this.attractBus,
    }) as RaceSession;
    world.runtime.setMode('arcade');
    session.begin();
    // Run it past the start before the first visible frame: no stationary grid behind the title.
    const fuel = createAttractFuel();
    preRollAttract(session, this.attractBus, fuel);
    this.attractBoats.mount(session.sim.boats, false, world.scene, this.heroRivals());
    this.attractBoats.sync(1, 0, session.sim.time);
    world.wakes?.reset();
    world.wakes?.prepareOutlines(session.sim.boats, this.attractBoats.visuals); // compiled with the rest, not a frame later
    this.attract = { session, world, fuel };
    this.director.restart();
  }

  private stopAttract(): void {
    if (!this.attract) return;
    this.attractBoats.unmount();
    this.attract.session.dispose();
    this.attract = null;
  }

  // ───────────────────────── race lifecycle ─────────────────────────

  private buildConfig(): RaceConfig {
    const { mode, trackId, boat, livery, gold } = this.sel;
    const config = defaultRaceConfig(trackId, mode === 'championship' ? 'arcade' : mode, boat, livery);
    config.goldLivery = gold;
    config.seed = hashSeed(config.seed, ++this.attempt);
    return config;
  }

  async loadRace(source: RaceConfig, championshipRound: boolean): Promise<void> {
    const token = ++this.loadToken;
    // Decided from the setting every time, so turning the clock back on works for restarts too.
    const config: RaceConfig = {
      ...source, checkpointTimer: source.mode === 'arcade' && this.settings.settings.checkpointTimer,
    };
    const name = TRACK_BY_ID[config.trackId].name;
    this.state = 'loading';
    this.loop.paused = false;
    this.loop.timeScale = 1;
    this.input.setContext('menu');
    this.silenceVoices();
    this.audio.setPaused(false);
    const soundtrack = TRACK_BY_ID[config.trackId].soundtrack ?? 'arcade';
    this.audio.setSoundtrack(soundtrack);
    if (soundtrack === 'acid') this.audio.syncSoundtrack(SONG_HELD); // a restarted song waits at the line
    this.ui.showLoading(0.04, `Charting ${name}`);
    let session: RaceSession | null = null;
    try {
      await this.setBackdrop('none', config.trackId);
      this.endRace();
      await this.dropStaleCourse(config.trackId); // built for another preset: built again now, behind this screen
      await yieldFrame();
      const world = await this.worlds.get(config.trackId);
      if (token !== this.loadToken) return;
      this.ui.showLoading(0.55, 'Lowering the fleet');
      await yieldFrame();

      world.reset();
      const { stage, rig } = this;
      this.activate(world);
      this.pruneMaterials(); // after the new course is on the stage: the old textures are no longer drawn
      stage.resetEffects();
      this.trip.reset(); // behind the loading screen: the one place the trip effects may snap to neutral
      stage.pipeline.resetTripEffects();
      session = createRaceSession(config, {
        layout: world.layout, spline: world.spline, water: world.field, bus: this.bus,
      }) as RaceSession;
      world.runtime.setMode(config.mode);
      this.boats.mount(session.sim.boats, config.goldLivery, world.scene, this.heroRivals());
      stage.vfx.setBoatColor(0, config.goldLivery ? GOLD : null);
      this.boats.sync(1, 0, 0);
      world.wakes?.prepareOutlines(session.sim.boats, this.boats.visuals); // so that compile() sees the boat outlines
      rig.setBowMount(this.boats.bowMount()); // after the sync: a reused craft may have been left deployed
      rig.setTripView(null);
      this.tailLens.reset();
      const player = session.player;
      const mine = this.boats.controllers[0]!;
      rig.endOrbit();
      rig.setMode(this.settings.settings.cameraMode);
      rig.setLookBack(false);
      rig.update(1 / 60, 0, player, mine.renderPosition, mine.renderQuaternion, world.spline, world.field);
      rig.snap();
      this.snapCamera = false;
      session.setVisibilityProbe((boat) => this.frustum.containsPoint(boat.position)
        && boat.position.distanceToSquared(this.stage.camera.position) < 350 * 350);

      this.ui.showLoading(0.75, 'Compiling shaders');
      await yieldFrame();
      this.compiling = true;
      try {
        await world.water.warmup(); // a live quality change leaves new compute kernels behind
        await this.compileCourse(world);
      } finally {
        this.compiling = false;
      }
      if (token !== this.loadToken) {
        this.boats.unmount();
        session.dispose();
        return;
      }

      this.race = {
        session, world, config, championshipRound, endedFor: -1, resultsShown: false, musicHold: 0,
        prevS: player.sample.s, prevBranch: player.sample.branch, lensTimer: 0,
        autopilot: this.useAutopilot ? new Autopilot(session, world.layout, world.spline) : null,
      };
      this.ui.showHUD(world.layout, world.spline, config.mode);
      rig.snap();
      this.state = 'race';
      this.input.setContext('drive');
      session.begin();
      this.setMusic('race');
      this.loop.reset();
    } catch (error) {
      console.error('race failed to load', error);
      if (!this.race) {
        // Boats may be mounted for a race that never became current.
        this.boats.unmount();
        session?.dispose();
        this.stage.vfx.setBoatColor(0, null);
      }
      this.endRace();
      this.goTrackSelect(this.sel.mode);
      this.ui.showNotice('That race failed to load. See the browser console for details.');
    }
  }

  private endRace(): void {
    const race = this.race;
    this.debugHeld = false;
    this.loop.timeScale = 1;
    this.loop.paused = false;
    this.stage.pipeline.setPhoto(null);
    this.rig.endOrbit();
    this.rig.setBowMount(null);
    this.rig.setTripView(null);
    this.rig.setRivals(null, 0);
    this.input.setRumbleEnabled(this.settings.settings.rumble);
    if (!race) return;
    this.trip.release();
    this.race = null;
    race.autopilot?.dispose();
    this.boats.unmount();
    if (race.net) this.disposeNet(race.net);
    race.session.dispose();
    this.stage.resetEffects();
    this.stage.vfx.setBoatColor(0, null);
  }

  private winner(race: ActiveRace) {
    // Online, the winner is the host's official one, which this machine's live order may not agree with.
    const official = race.net && race.net.winner >= 0 ? this.boats.controllers[race.net.winner] : undefined;
    if (official) return official;
    const progress = race.session.progress;
    for (let i = 0; i < progress.length; i++) {
      if (progress[i]!.position === 1) return this.boats.controllers[i]!;
    }
    return this.boats.controllers[0]!;
  }

  private watchFinish(race: ActiveRace, dt: number): void {
    const session = race.session;
    const phase = session.phase;
    if (phase !== 'finished' && phase !== 'failed') return;
    if (race.endedFor < 0) {
      race.endedFor = 0;
      if (phase === 'finished') {
        race.autopilot ??= new Autopilot(session, race.world.layout, race.world.spline);
        this.loop.timeScale = 0.45; // the slow-motion beat at the line
      }
    }
    race.endedFor += dt;
    // The beat at the line ends; the podium orbit is slow motion again (spec 10.2).
    if (race.endedFor > 2.4) this.loop.timeScale = race.resultsShown ? 0.4 : 1;
    if (!race.resultsShown && race.endedFor > 3) this.showResults(race);
  }

  /**
   * Run the remaining rivals home, silently, before the results appear. The screen's buttons leave the
   * race, so what it shows (and what gets recorded) has to be final the first time.
   */
  private settleStandings(race: ActiveRace): void {
    const session = race.session;
    const pilot = race.autopilot;
    if (!pilot || session.phase !== 'finished' || session.resultsFinal) return;
    const deadline = performance.now() + 2500;
    this.bus.muted = true;
    try {
      for (let i = 1; i <= 60 / FIXED_DT && !session.resultsFinal; i++) {
        session.fixedStep(pilot.drive(FIXED_DT), FIXED_DT);
        if ((i & 63) === 0 && performance.now() > deadline) break;
      }
    } finally {
      this.bus.muted = false;
    }
  }

  private showResults(race: ActiveRace): void {
    this.settleStandings(race);
    const results = race.session.results();
    if (!results) return;
    race.resultsShown = true;
    const { mode, trackId } = race.config;
    const records = this.settings.submitRecord(
      trackId, mode, results.bestLap, results.failed ? 0 : results.totalTime, results.failed ? null : results.medal,
    );
    if (race.championshipRound && this.championship) {
      this.championship.record(results);
      if (this.championship.view().complete) {
        if (this.championship.view().unlockedPhantom) this.settings.unlockChampion();
        this.settings.saveChampionship(null);
      } else {
        this.settings.saveChampionship(this.championship.serialize());
      }
    }
    if (results.photoFinish) this.audio.announce('photoFinish');
    else if (!results.failed && records.newTotal) this.audio.announce('newRecord');
    this.state = 'results';
    this.input.setContext('menu');
    this.input.setRumbleEnabled(false); // the victory lap must not buzz the pad while a menu is open
    this.setMusic('results');
    this.trip.release();
    this.rig.setTripView(null);
    // state.position: renderPosition is stale after the silent run to the final standings
    const winner = this.winner(race).state;
    this.rig.startPodium(winner.position, winner);
    const championship = race.championshipRound ? this.championship?.view() ?? null : null;
    this.ui.showResults(results, championship, records);
  }

  private pause(): void {
    if (this.state !== 'race' || !this.race || this.race.net || this.race.endedFor >= 0) return;
    this.state = 'paused';
    this.loop.paused = true;
    this.trip.release();
    this.ui.showPause();
    this.input.setContext('menu');
    this.audio.setPaused(true);
  }

  // ───────────────────────── menu flow ─────────────────────────

  private savedTour(): Championship | null {
    const json = this.settings.championship;
    return json ? loadChampionship(json) as Championship | null : null;
  }

  /** A saved tour that is intact but was begun on another course list: it is dropped, and the player is told. */
  private tourFromOlderList(): boolean {
    const json = this.settings.championship;
    return json !== null && isTourFromOlderList(json);
  }

  /** A tour round, painted the way the player last chose in the dry dock. */
  private tourRound(next: RaceConfig): RaceConfig {
    return { ...next, playerLivery: this.sel.livery, goldLivery: this.sel.gold };
  }

  private goTitle(): void {
    this.state = 'title';
    this.input.setContext('menu');
    this.audio.setSoundtrack('arcade'); // on every way out of the course: releases the player's file and mic
    this.setMusic('title');
    this.ui.showTitle();
    void this.setBackdrop('tour', 'solaris');
  }

  private goTrackSelect(mode: GameMode): void {
    this.state = 'trackSelect';
    this.sel.mode = mode;
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.audio.setSoundtrack('arcade');
    this.setMusic('title');
    this.ui.showTrackSelect(mode);
    void this.setBackdrop('tour', this.tourCourse(this.sel.trackId));
  }

  private goBoatSelect(): void {
    this.state = 'boatSelect';
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.audio.setSoundtrack('arcade');
    this.setMusic('title');
    this.replaceTourWith = null;
    const saved = this.sel.mode === 'championship' ? this.savedTour() : null;
    const resume = saved?.nextConfig();
    if (resume) {
      // Offer the saved tour's craft, so a plain confirm carries on with it.
      Object.assign(this.sel, { boat: resume.playerBoat, livery: resume.playerLivery, gold: resume.goldLivery });
    }
    const { mode, trackId, boat, livery, gold } = this.sel;
    // The dock exists before the screen's first hover call arrives.
    this.dock.setBoat(boat, livery, gold);
    // The screen's fourth paint slot is the Champion Gold one.
    this.ui.showBoatSelect({ mode, trackId, boat, livery: gold ? 3 : livery });
    if (saved && resume) {
      this.ui.showNotice(`Saved tour: round ${saved.recorded + 1} of ${saved.rounds}. Another craft starts a new tour.`);
    } else if (!saved && this.sel.mode === 'championship' && this.tourFromOlderList()) {
      // begun on the earlier two-course list: it cannot carry on over this tour, and starting a tour replaces it
      this.ui.showNotice('Your unfinished tour was made with an older course list and cannot be continued. Starting a tour replaces it.');
    }
    this.audio.announce('chooseCraft');
    void this.setBackdrop('dock', 'solaris');
  }

  /** The last screen before the music-reactive course, over its own attract race. */
  private goDropIn(): void {
    this.state = 'dropIn';
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.audio.setSoundtrack('acid'); // so the player's file, the microphone and mute already work here
    this.setMusic('title');
    this.ui.showDropIn();
    void this.setBackdrop('tour', this.sel.trackId);
  }

  // ───────────────────────── UIActions ─────────────────────────

  start(): void {
    if (this.state !== 'title') return;
    void this.audio.unlock().then(() => {
      this.audio.announce('stormwake');
      // A pad press is not a browser gesture, so the sound may still be waiting for one.
      if (this.audio.stats.contextState !== 'running' && !this.soundHintShown) {
        this.soundHintShown = true;
        this.ui.showNotice('Click or press a key once to turn sound on.');
      }
    });
    this.setMusic('title');
    this.goTrackSelect(this.sel.mode);
  }

  hoverTrack(id: TrackId): void {
    if (this.state !== 'trackSelect' || !isPlayable(id)) return;
    const track = id as PlayableTrackId;
    this.sel.trackId = track;
    window.clearTimeout(this.hoverTimer);
    this.hoverTimer = window.setTimeout(() => {
      const shown = this.tourCourse(track);
      if (this.state !== 'trackSelect' || this.wanted.track === shown) return;
      if (!this.worlds.peek(shown)) this.ui.showNotice(`Charting ${TRACK_BY_ID[shown].name}…`);
      window.setTimeout(() => {
        if (this.state === 'trackSelect' && this.sel.trackId === track) void this.setBackdrop('tour', shown);
      }, 60);
    }, 260);
  }

  confirmTrack(id: PlayableTrackId, mode: GameMode): void {
    if (!isPlayable(id)) return; // a closed course starts nothing, whoever asks
    window.clearTimeout(this.hoverTimer);
    this.sel.trackId = id;
    this.sel.mode = mode;
    this.goBoatSelect();
  }

  hoverBoat(id: BoatId, livery: number, gold: boolean): void {
    this.sel.boat = id;
    this.sel.livery = livery;
    this.sel.gold = gold;
    this.dock.setBoat(id, livery, gold);
  }

  previewMorph(on: boolean): void {
    this.dock.setMorph(on);
  }

  confirmBoat(id: BoatId, livery: number, gold: boolean): void {
    if (this.state !== 'boatSelect') return;
    Object.assign(this.sel, { boat: id, livery, gold });
    if (BOAT_BY_ID[id].cls === 'expert') this.audio.announce('outOfMind');
    if (this.match.craftConfirmed(id, livery, gold)) return; // online: it was the lobby's craft
    if (this.sel.mode !== 'championship') {
      this.championship = null;
      if (TRACK_BY_ID[this.sel.trackId].dropIn) this.goDropIn();
      else void this.loadRace(this.buildConfig(), false);
      return;
    }
    const saved = this.savedTour();
    const sameCraft = saved?.nextConfig()?.playerBoat === id;
    if (saved && !sameCraft && saved.recorded > 0 && this.replaceTourWith !== id) {
      this.replaceTourWith = id;
      this.ui.showNotice('That would replace your saved tour. Confirm again to start a new one.');
      return;
    }
    const tour = saved && sameCraft
      ? saved
      : startChampionship(BOAT_BY_ID[id].cls, id, livery, gold, hashSeed('tour', id, Date.now()));
    this.championship = tour;
    this.settings.saveChampionship(tour.serialize());
    const next = tour.nextConfig();
    if (next) void this.loadRace(this.tourRound(next), true);
  }

  back(): void {
    if (this.state === 'boatSelect' && this.match.inMatch) this.match.showLobby();
    else if (this.state === 'boatSelect') this.goTrackSelect(this.sel.mode);
    else if (this.state === 'trackSelect') this.goTitle();
    else if (this.state === 'dropIn') this.goBoatSelect();
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.state = 'race';
    this.loop.paused = false;
    this.ui.resumeHUD();
    this.input.setContext('drive');
    this.audio.setPaused(false);
  }

  restart(): void {
    const race = this.race;
    if (race && !race.net) void this.loadRace(race.config, race.championshipRound);
  }

  quitToMenu(): void {
    if (this.match.inMatch) {
      this.match.leaveMatch();
      return;
    }
    this.loadToken++;
    this.silenceVoices();
    this.endRace();
    this.championship = null; // a tour in progress is already saved
    this.goTrackSelect(this.sel.mode);
  }

  raceAgain(): void {
    const race = this.race;
    if (!race || race.net) return;
    const config = race.championshipRound
      ? race.config
      : { ...race.config, seed: hashSeed(race.config.seed, ++this.attempt) };
    void this.loadRace(config, race.championshipRound);
  }

  nextTrack(): void {
    if (this.match.inMatch) return; // online, the host picks the course in the lobby
    if (this.race?.championshipRound) {
      this.continueChampionship();
      return;
    }
    this.sel.trackId = nextCourse(TRACKS, this.race?.config.trackId ?? this.sel.trackId);
    if (TRACK_BY_ID[this.sel.trackId].dropIn) {
      this.silenceVoices();
      this.endRace();
      this.goDropIn();
      return;
    }
    void this.loadRace(this.buildConfig(), false);
  }

  changeCraft(): void {
    if (this.match.inMatch) return;
    this.endRace();
    this.goBoatSelect();
  }

  continueChampionship(): void {
    if (this.match.inMatch) return;
    const next = this.championship?.nextConfig();
    if (next) {
      this.sel.trackId = next.trackId;
      void this.loadRace(this.tourRound(next), true);
      return;
    }
    this.championship = null;
    this.endRace();
    this.goTrackSelect('championship');
  }

  abandonChampionship(): void {
    if (this.match.inMatch) return;
    this.championship = null;
    this.settings.saveChampionship(null);
    this.endRace();
    this.goTrackSelect('championship');
  }

  enterPhotoMode(): void {
    if (this.state !== 'paused' || !this.race) return;
    this.state = 'photo';
    this.input.setContext('photo');
    this.rig.startOrbit(this.boats.controllers[0]!.renderPosition);
    this.ui.showPhotoMode();
  }

  exitPhotoMode(): void {
    if (this.state !== 'photo') return;
    this.stage.pipeline.setPhoto(null);
    this.rig.endOrbit();
    this.rig.snap();
    this.state = 'paused';
    this.input.setContext('menu');
    this.ui.showPause();
  }

  setPhoto(params: PhotoParams): void {
    if (this.state === 'photo') this.stage.pipeline.setPhoto(params);
  }

  orbitPhoto(deltaYaw: number, deltaPitch: number, deltaZoom: number): void {
    if (this.state === 'photo') this.rig.orbit(deltaYaw, deltaPitch, deltaZoom);
  }

  capturePhoto(): void {
    if (this.state !== 'photo' || !this.race) return;
    const track = this.race.config.trackId;
    this.stage.pipeline.capture().then((url) => {
      const link = document.createElement('a');
      link.href = url;
      link.download = `stormwake-${track}-${Date.now()}.png`;
      link.click();
    }).catch((error: unknown) => console.error('photo capture failed', error));
  }

  uiSound(kind: UISound): void {
    this.audio.uiSound(kind);
  }

  // ── music-reactive course ──

  setTripIntensity(value01: number): void {
    this.trip.setIntensity(value01);
  }

  setReduceFlashing(on: boolean): void {
    this.reduceFlashing = on;
    this.trip.setReduce(on);
    this.stage.setReduceFlashing(on);
  }

  selectBuiltinAudio(): void {
    this.audio.useBuiltin();
  }

  useMicrophone(): void {
    void this.audio.useMicrophone();
  }

  loadAudioFile(file: Blob): void {
    void this.audio.loadFile(file);
  }

  toggleMusicMute(): void {
    this.trip.toggleMute();
  }

  /** A file or microphone dialog is about to open: a running solo race waits for it. */
  prepareAudioDialog(): void {
    this.pause();
  }

  dropIn(): void {
    if (this.state !== 'dropIn') return;
    void this.audio.unlock(); // from the press itself: browsers only start audio from a gesture
    void this.loadRace(this.buildConfig(), false);
  }

  // ───────────────────────── online ─────────────────────────

  /** The page the host server opens (main.ts took the key out of the address bar). */
  openHostPage(key: string): void {
    this.match.openHostPage(key);
  }

  private matchHost(): MatchHost {
    return {
      ui: () => this.ui,
      state: () => this.state,
      menu: (state, track) => this.goOnlineMenu(state, track),
      backdrop: (track) => void this.setBackdrop('tour', this.tourCourse(track)),
      courseSelect: () => this.goTrackSelect(this.sel.mode),
      lobbyCraft: (track, pick, randomCourse) => this.goLobbyCraft(track, pick, randomCourse),
      load: (setup, mySlot) => this.queueNetLoad(setup, mySlot),
      go: () => this.startNetRace(),
      abandonRace: () => this.abandonNetRace(),
      netRace: () => this.race?.net ?? null,
      closeNetMenu: () => this.closeNetMenu(),
      pumpHidden: () => this.pumpHidden(),
    };
  }

  private goOnlineMenu(state: 'multiplayer' | 'lobby', track: PlayableTrackId | null): void {
    window.clearTimeout(this.hoverTimer);
    this.state = state;
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.audio.setSoundtrack('arcade');
    this.setMusic('title');
    void this.setBackdrop('tour', this.tourCourse(track ?? this.sel.trackId));
  }

  /** The dry dock from the lobby: confirming or going back returns there. No championship rules apply. */
  private goLobbyCraft(track: PlayableTrackId, pick: CraftPick, randomCourse: boolean): void {
    this.state = 'boatSelect';
    this.input.setContext('menu');
    const { boat, livery, gold } = pick;
    Object.assign(this.sel, { boat, livery, gold });
    this.dock.setBoat(boat, livery, gold);
    const courseLabel = randomCourse ? RANDOM_COURSE : undefined;
    this.ui.showBoatSelect({ mode: 'arcade', trackId: track, boat, livery: gold ? 3 : livery, courseLabel });
    this.audio.announce('chooseCraft');
    void this.setBackdrop('dock', 'solaris');
  }

  private queueNetLoad(setup: RaceSetup, mySlot: number): void {
    const token = ++this.loadToken;
    this.netPending = true;
    const previous = this.race?.net; // a rematch: the race still on screen stops here
    if (previous) previous.live = false;
    const entry = TRACK_BY_ID[setup.track];
    this.state = 'loading';
    this.loop.paused = false;
    this.loop.timeScale = 1;
    this.input.setContext('menu');
    this.silenceVoices();
    this.audio.setPaused(false);
    this.audio.setSoundtrack(entry.soundtrack ?? 'arcade');
    this.ui.showLoading(0.04, `Charting ${entry.name}`);
    // On the backdrop queue, so an online load never overlaps a backdrop or another online load: one that was
    // called off has put its boats away before anything else touches the stage.
    this.job = this.job.then(() => this.loadNetRace(token, setup, mySlot)).catch((error: unknown) => {
      console.error('online race failed to load', error);
      if (token === this.loadToken) this.match.loadFailed();
    });
  }

  /** The online twin of loadRace: the host chose the setup, the grid and the start, and is told when this is ready. */
  private async loadNetRace(token: number, setup: RaceSetup, mySlot: number): Promise<void> {
    if (token !== this.loadToken) return;
    this.wanted = { kind: 'none', track: setup.track };
    await this.applyBackdrop(); // not setBackdrop(): this already is the queue's current job
    this.endRace();
    await this.dropStaleCourse(setup.track);
    await yieldFrame();
    const world = await this.worlds.get(setup.track);
    if (token !== this.loadToken) return;
    this.ui.showLoading(0.55, 'Lowering the fleet');
    await yieldFrame();
    if (token !== this.loadToken) return;

    world.reset();
    const { stage, rig } = this;
    this.activate(world);
    this.pruneMaterials();
    stage.resetEffects();
    this.trip.reset();
    stage.pipeline.resetTripEffects();
    const { session: link } = this.match;
    const peer = new PeerRace({
      setup, mySlot, layout: world.layout, spline: world.spline, water: world.field,
      presentation: this.bus, outbox: link.outbox, rttMs: () => link.rttMs,
    });
    let kept = false;
    try {
      const session = peer.session;
      world.runtime.setMode('arcade');
      const gold = peer.seats.map((seat) => seat.gold);
      this.boats.mount(session.sim.boats, gold, world.scene, this.heroRivals());
      for (let i = 0; i < gold.length; i++) stage.vfx.setBoatColor(i, gold[i] ? GOLD : null);
      this.boats.sync(1, 0, 0);
      world.wakes?.prepareOutlines(session.sim.boats, this.boats.visuals);
      rig.setBowMount(this.boats.bowMount());
      rig.setTripView(null);
      this.tailLens.reset();
      const player = session.player;
      const mine = this.boats.controllers[0]!;
      rig.endOrbit();
      rig.setMode(this.settings.settings.cameraMode);
      rig.setLookBack(false);
      rig.update(1 / 60, 0, player, mine.renderPosition, mine.renderQuaternion, world.spline, world.field);
      rig.snap();
      this.snapCamera = false;

      this.ui.showLoading(0.75, 'Compiling shaders');
      await yieldFrame();
      this.compiling = true;
      try {
        await world.water.warmup();
        await this.compileCourse(world);
      } finally {
        this.compiling = false;
      }
      if (token !== this.loadToken) return;

      const net = new NetRace(peer, setup, link);
      this.race = {
        session, world, config: peer.config, championshipRound: false, endedFor: -1, resultsShown: false,
        musicHold: 0, prevS: player.sample.s, prevBranch: player.sample.branch, lensTimer: 0,
        autopilot: this.useAutopilot ? new Autopilot(session, world.layout, world.spline) : null, net,
      };
      kept = true;
      this.netPending = false;
      this.ui.showLoading(0.95, LOAD_WAITING);
      this.match.attach(net); // says 'loaded'; startNetRace() follows, at once if the start time is already known
    } finally {
      if (!kept) { // called off or failed: nothing may be left on the stage
        this.boats.unmount();
        peer.dispose();
        this.clearBoatColors();
      }
    }
  }

  private startNetRace(): void {
    const race = this.race;
    const net = race?.net;
    if (!race || !net || net.live || this.state !== 'loading' || this.netPending) return;
    net.peer.begin();
    net.live = true;
    this.ui.showHUD(race.world.layout, race.world.spline, 'arcade');
    this.rig.snap();
    this.state = 'race';
    this.input.setContext('drive');
    this.setMusic('race');
    this.loop.reset();
    this.netSnap = false;
    if (document.hidden) net.peer.setAway(true);
    window.clearInterval(this.netTimer);
    this.netTimer = window.setInterval(() => this.pumpHidden(), 1000);
  }

  /** One frame of a running online race, in place of GameLoop.advance. */
  private netFrame(net: NetRace, dt: number): void {
    const hidden = document.hidden;
    const alpha = net.pump(this.netStep, hidden);
    if (hidden) return;
    if (this.netSnap && !net.syncing) {
      this.netSnap = false;
      this.snapCamera = true;
    }
    this.render(alpha, dt);
  }

  /** Exactly one tick. The race goes on behind its menu and in a hidden tab: the boat then gets neutral input. */
  private stepNetRace(race: ActiveRace, net: NetRace, dt: number): void {
    if (!net.live) return;
    const idle = net.menuOpen || document.hidden;
    net.peer.step(idle ? null : race.autopilot ? race.autopilot.drive(dt) : this.input.boat);
  }

  /** Frames stop in a hidden tab: what arrives from the host, and a slow timer, run the race there. */
  private pumpHidden(): void {
    const net = this.race?.net;
    if (document.hidden && net?.live) net.pump(this.netStep, true);
  }

  private netVisibility(net: NetRace, hidden: boolean): void {
    net.peer.setAway(hidden);
    if (!hidden) {
      this.netSnap = true;
      return;
    }
    this.silenceVoices();
    net.peer.silent = true;
    this.pumpHidden(); // runs the ticks that are due, which sends the AWAY mark at once
  }

  private openNetMenu(net: NetRace): void {
    if (this.state !== 'race' || !net.live || net.menuOpen) return;
    net.menuOpen = true;
    this.rig.setLookBack(false);
    this.input.setContext('menu');
    this.ui.showNetMenu();
  }

  private closeNetMenu(): void {
    const net = this.race?.net;
    if (this.state !== 'race' || !net?.menuOpen) return;
    net.menuOpen = false;
    this.ui.resumeHUD();
    this.input.setContext('drive');
  }

  private drawNetOverlay(net: NetRace): void {
    if (this.state !== 'race') {
      this.ui.updateNetOverlay(null);
      return;
    }
    const model = this.match.overlay;
    net.writeBanner(model, this.match.reconnectSeconds, this.match.matched);
    net.writeTags(model, this.stage.camera, this.boats.controllers, this.uiSize.width, this.uiSize.height);
    this.ui.updateNetOverlay(model);
  }

  /** No slow motion, no settled standings and no records: the host's rows are the result. */
  private watchNetFinish(race: ActiveRace, net: NetRace, dt: number): void {
    if (race.resultsShown) return;
    if (race.session.phase === 'finished') {
      if (race.endedFor < 0) {
        race.endedFor = 0;
        race.autopilot ??= new Autopilot(race.session, race.world.layout, race.world.spline); // the victory lap
      }
      race.endedFor += dt;
    }
    if (net.resultsDue(dt, race.endedFor)) this.showNetResults(race, net);
  }

  private showNetResults(race: ActiveRace, net: NetRace): void {
    const results = net.peer.officialResults(net.rows!);
    net.results = results;
    net.winner = results.standings[0]?.boat ?? -1;
    net.menuOpen = false;
    race.resultsShown = true;
    race.autopilot ??= new Autopilot(race.session, race.world.layout, race.world.spline);
    if (results.photoFinish) this.audio.announce('photoFinish');
    this.state = 'results';
    this.input.setContext('menu');
    this.input.setRumbleEnabled(false);
    this.setMusic('results');
    this.trip.release();
    this.rig.setTripView(null);
    this.rig.setLookBack(false);
    const winner = this.winner(race).state;
    this.rig.startPodium(winner.position, winner);
    this.ui.updateNetOverlay(null);
    this.ui.showNetResults(results, this.match.resultsView());
  }

  /** The host called the race off, or the connection ended: put away whatever of it is loading or running. */
  private abandonNetRace(): void {
    if (!this.netPending && !this.race?.net) return;
    this.netPending = false;
    this.loadToken++;
    this.silenceVoices();
    if (this.race?.net) this.endRace();
  }

  private disposeNet(net: NetRace): void {
    window.clearInterval(this.netTimer);
    net.live = false;
    this.match.release(net);
    net.peer.dispose();
    this.clearBoatColors();
    this.ui.updateNetOverlay(null);
  }

  private clearBoatColors(): void {
    for (let i = 0; i < SLOTS; i++) this.stage.vfx.setBoatColor(i, null);
  }

  // ───────────────────────── debug / verification ─────────────────────────

  /** Debug: hand the running race's boat to the AI, or give it back. */
  setAutopilot(on: boolean): void {
    this.useAutopilot = on;
    const race = this.race;
    if (!race) return;
    if (on) {
      race.autopilot ??= new Autopilot(race.session, race.world.layout, race.world.spline);
    } else {
      race.autopilot?.dispose();
      race.autopilot = null;
    }
  }

  /**
   * Debug: advance the running race with the given input, one drawn frame (1/60 s) at a time so the chase camera follows as it
   * does in play, and hold it there until the next call (automated verification only). Returns the phase reached.
   */
  debugDrive(seconds: number, input: BoatInput): string {
    const race = this.race;
    if (!race) return 'no race';
    if (race.net) return 'online race';
    this.debugHeld = true;
    const perFrame = Math.round(1 / 60 / FIXED_DT);
    for (let frame = Math.max(1, Math.round(seconds * 60)); frame > 0; frame--) {
      for (let i = 0; i < perFrame; i++) race.session.fixedStep(input, FIXED_DT);
      this.renderRace(race, 1, 1 / 60, 1 / 60);
    }
    return race.session.phase;
  }

  /** Run the race forward without rendering (automated verification only). Returns the phase reached. */
  fastForward(seconds: number): string {
    const race = this.race;
    if (!race) return 'no race';
    if (race.net) return 'online race'; // its ticks come from the shared clock
    race.autopilot ??= new Autopilot(race.session, race.world.layout, race.world.spline);
    const steps = Math.round(seconds / FIXED_DT);
    for (let i = 0; i < steps; i++) {
      const phase = race.session.phase;
      if (phase === 'failed' || (phase === 'finished' && race.session.resultsFinal)) break;
      race.session.fixedStep(race.autopilot.drive(FIXED_DT), FIXED_DT);
    }
    return race.session.phase;
  }
}
