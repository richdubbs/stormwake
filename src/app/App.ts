/**
 * The game shell: boot, the menu-to-podium state machine, the frame loop, and the UIActions the
 * screens call. Modules never call each other directly; everything meets here.
 */
import * as THREE from 'three/webgpu';
import type { IChampionship, UIActions } from '../core/contracts';
import { EventBus } from '../core/EventBus';
import { GameLoop } from '../core/GameLoop';
import { createInputManager, type InputManager } from '../core/InputManager';
import { clamp } from '../core/math';
import { SettingsStore } from '../core/SettingsStore';
import {
  createBoatInput, FIXED_DT, KT, type BoatId, type GameMode, type PhotoParams, type MusicState, type PlayableTrackId,
  type QualityPreset, type RaceConfig, type TrackId, type UISound,
} from '../core/types';
import { BOAT_BY_ID } from '../boats/boatCatalog';
import { createChaseCameraRig, type ChaseCameraRig } from '../camera/ChaseCameraRig';
import { loadChampionship, startChampionship, type Championship } from '../game/Championship';
import { defaultRaceConfig, hashSeed } from '../game/config';
import { createRaceSession, type RaceSession } from '../game/RaceSession';
import { createVFXSystem } from '../rendering/GPUVFXSystem';
import { createForgeMaterialLibrary } from '../rendering/ProceduralPBRForge';
import { createRendererPipeline } from '../rendering/RendererPipeline';
import { isPlayable, TRACK_BY_ID } from '../tracks/trackCatalog';
import { createUI, type UI } from '../ui/UIRoot';
import { AttractDirector } from './AttractDirector';
import { AudioFrameBuilder } from './AudioFrameBuilder';
import { Autopilot } from './Autopilot';
import { BoatSet } from './BoatSet';
import { DryDock } from './DryDock';
import { bindEffects } from './EffectsBridge';
import { createAudioSystem, type AudioSystem } from './modules';
import { Stage } from './Stage';
import { WorldCache, type World } from './World';

export type AppState =
  | 'boot' | 'title' | 'trackSelect' | 'boatSelect' | 'loading' | 'race' | 'paused' | 'photo' | 'results';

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
}

export interface AppOptions {
  container: HTMLElement;
  uiRoot: HTMLElement;
  forceWebGL?: boolean;
}

const GOLD = '#ffd000';
/** One ceiling for every craft, so speed blur starts near 150 kt (spec 8.2) whatever boat is driven. */
const SPEED_EFFECT_CEILING_KT = 234;
const NO_AMBIENCE = { tunnel: 0, waterfall: 0 };
/** Main-line s of the Ironvale blast doors (IRONVALE_LANDMARKS.blastDoors): the exit into the reservoir flashes lightning. */
const IRONVALE_BLAST_DOOR_S = 480;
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
  readonly audio: AudioSystem;
  readonly ui: UI;
  stage!: Stage;
  rig!: ChaseCameraRig;
  worlds!: WorldCache;
  state: AppState = 'boot';
  race: ActiveRace | null = null;
  compiling = false;
  /** Debug and verification: the AI drives the next races. */
  useAutopilot = false;

  private readonly loop = new GameLoop((dt) => this.fixedStep(dt), (alpha, dt) => this.render(alpha, dt));
  private readonly boats = new BoatSet();
  private readonly attractBoats = new BoatSet();
  private attract: { session: RaceSession; world: World; fuelTimer: number; next: number } | null = null;
  private dock = new DryDock();
  private readonly director = new AttractDirector();
  private readonly audioFrame = new AudioFrameBuilder();
  private readonly idleInput = createBoatInput();
  private wanted: Backdrop = { kind: 'none', track: 'solaris' };
  private applied: Backdrop | null = null;
  private job: Promise<void> = Promise.resolve();
  private hoverTimer = 0;
  private loadToken = 0;
  private championship: IChampionship | null = null;
  /** Craft the player has confirmed once although it would replace a saved tour. */
  private replaceTourWith: BoatId | null = null;
  private music: MusicState = 'off';
  private snapCamera = false;
  private soundHintShown = false;
  private attempt = 0;
  private stepsRun = 0;
  private lastFrameAt = 0;
  private menuTime = 0;
  private simMs = 0;
  private simMsSmoothed = 0;
  private telemetryTimer = 0;
  private appliedQuality: QualityPreset;
  private readonly sel = {
    mode: 'arcade' as GameMode, trackId: 'solaris' as PlayableTrackId, boat: 'valkyrie' as BoatId,
    livery: 0, gold: false,
  };

  private readonly focus = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();

  private constructor(private readonly options: AppOptions) {
    this.appliedQuality = this.settings.settings.quality;
    this.input = createInputManager(this.bus, window);
    this.audio = createAudioSystem(this.bus, this.settings.settings.volumes);
    this.ui = createUI({ root: options.uiRoot, bus: this.bus, actions: this, settings: this.settings });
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
    const quality = settings.settings.quality;
    const pipeline = await createRendererPipeline(this.options.container, {
      quality, resolutionScale: settings.settings.resolutionScale, bus,
      forceWebGL: this.options.forceWebGL,
    });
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
    const materials = createForgeMaterialLibrary(pipeline.renderer, quality);
    await materials.ready;
    mark('materials');

    ui.showLoading(0.42, 'Priming particles');
    const vfx = createVFXSystem(pipeline.renderer, quality);
    await vfx.init();
    vfx.bindEventBus(bus);
    vfx.bindEventBus(this.attractBus);
    mark('particles');

    this.stage = new Stage(pipeline, materials, vfx);
    this.rig = createChaseCameraRig(this.stage.camera, bus);
    this.rig.setMode(settings.settings.cameraMode);
    bindEffects(bus, this.stage, () => this.state === 'race');
    bindEffects(this.attractBus, this.stage, () => false);
    bus.on('reset', (e) => {
      if (e.boat === 0) this.snapCamera = true;
    });
    this.worlds = new WorldCache({
      renderer: pipeline.renderer, materials, bus, quality: () => this.settings.settings.quality,
    });

    ui.showLoading(0.55, 'Building Solaris Cove');
    await yieldFrame();
    await this.worlds.get('solaris');
    mark('Solaris Cove');

    ui.showLoading(0.82, 'Compiling shaders');
    await yieldFrame();
    this.input.setRumbleEnabled(settings.settings.rumble);
    this.listen();
    await this.setBackdrop('tour', 'solaris');
    mark('ready');

    if (!pipeline.isWebGPU) ui.showNotice('WebGPU unavailable: running in WebGL2 compatibility mode');
    this.state = 'title';
    ui.showTitle();
    this.input.setContext('menu');
    this.lastFrameAt = performance.now();
    requestAnimationFrame(this.tick);
  }

  private listen(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'race') this.pause();
    });
    // Browsers only start audio from a real gesture. Ask from inside every one until it is really running
    // (a resolved unlock() is not proof of that), and again if the browser ever suspends it.
    const unlock = (): void => {
      if (this.audio.stats.contextState !== 'running') void this.audio.unlock();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    this.settings.onChange(() => this.applySettings());
  }

  private applySettings(): void {
    const s = this.settings.settings;
    const { pipeline, vfx } = this.stage;
    if (s.quality !== this.appliedQuality) {
      this.appliedQuality = s.quality;
      pipeline.setQuality(s.quality);
      vfx.setQuality(s.quality);
      this.worlds.forEach((w) => w.water.setQuality(s.quality));
      const active = this.stage.active;
      if (active) {
        // The rebuilt particle and water resources need their per-course settings again.
        this.stage.active = null;
        this.stage.activate(active);
      }
    }
    pipeline.setResolutionScale(s.resolutionScale);
    this.audio.setVolumes(s.volumes);
    this.input.setRumbleEnabled(s.rumble && this.state !== 'results');
    if (this.rig.mode !== s.cameraMode) this.rig.setMode(s.cameraMode);
  }

  // ───────────────────────── frame loop ─────────────────────────

  private readonly tick = (now: number): void => {
    requestAnimationFrame(this.tick);
    const dt = clamp((now - this.lastFrameAt) / 1000, 0, 0.08);
    this.lastFrameAt = now;
    const race = this.race;
    this.input.poll(dt, race?.session.player.airborne ?? false);
    this.handleActions();
    this.stepsRun = 0;
    this.simMs = 0;
    this.loop.advance(dt);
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
      if (a.pause) this.pause();
      else if (a.cameraToggle) {
        this.rig.cycle();
        this.settings.update({ cameraMode: this.rig.mode });
      }
      this.rig.setLookBack(a.lookBack);
    }
    if (this.state === 'photo') this.input.setLookEnabled(!this.ui.photoPanelOpen);
  }

  private fixedStep(dt: number): void {
    this.stepsRun++;
    if (this.compiling) return;
    const started = performance.now();
    const race = this.race;
    if (race && (this.state === 'race' || this.state === 'results')) {
      const input = race.autopilot ? race.autopilot.drive(dt) : this.input.boat;
      race.session.fixedStep(input, dt);
    } else if (this.attract && (this.state === 'title' || this.state === 'trackSelect')) {
      this.attract.session.fixedStep(this.idleInput, dt);
    }
    this.simMs += performance.now() - started;
  }

  /** Drops every engine, spray and rival voice: nothing renders (or updates audio) during a load. */
  private silenceVoices(): void {
    this.audio.update(1 / 60, this.audioFrame.build(1 / 60, this.stage.camera, [], false, NO_AMBIENCE, 0));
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
    const effectsDt = this.loop.paused ? 0 : dt * this.loop.timeScale;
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

    if (this.state === 'photo') {
      const look = this.input.look;
      rig.orbit(look.yaw * 1.8 * dt, look.pitch * 1.2 * dt, look.zoom * 1.2 * dt);
      rig.updateOrbit(dt, mine.renderPosition, 0);
    } else if (this.state === 'results') {
      rig.updateOrbit(dt, this.winner(race).renderPosition, 0.22);
    } else if (effectsDt > 0) {
      rig.update(effectsDt, time, player, mine.renderPosition, mine.renderQuaternion, world.spline, world.field);
    }

    // What the player can see: the AI hides its rubber-banding behind this.
    const camera = stage.camera;
    camera.updateMatrixWorld();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection, camera.coordinateSystem);

    const racing = this.state === 'race';
    const speedKt = player.speed / KT;
    // Left alone while paused: sending zero boost would replay the ignition punch on resume.
    if (this.state !== 'paused' && this.state !== 'photo') {
      stage.pipeline.setSpeedEffects(
        racing ? clamp(speedKt / SPEED_EFFECT_CEILING_KT, 0, 1) : 0,
        racing ? clamp(player.morph, 0, 1) : 0,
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
    if (!this.loop.paused) this.watchFinish(race, dt);
  }

  /** Waterfall curtains and the low bow camera put water on the lens. */
  private lensEffects(race: ActiveRace, dt: number, speedKt: number): void {
    const player = race.session.player;
    const sample = player.sample;
    const curtains = race.world.layout.curtains;
    if (sample.branch === race.prevBranch && sample.s - race.prevS > 0 && sample.s - race.prevS < 40) {
      for (let i = 0; i < curtains.length; i++) {
        const c = curtains[i]!;
        if (c.branch !== sample.branch || race.prevS >= c.s || sample.s < c.s) continue;
        if (Math.abs(sample.u - c.u) > c.width / 2) continue;
        this.stage.pipeline.addLensWater(1);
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
        // Spec 10.1: the title sweeps across both courses, changing after each run of shots.
        void this.setBackdrop('tour', world.id === 'solaris' ? 'ironvale' : 'solaris');
      }
    } else {
      this.menuTime += dt;
      world.runtime.flyover(this.menuTime, stage.camera.position, this.focus);
      stage.camera.lookAt(this.focus);
      if (stage.camera.fov !== 58) {
        stage.camera.fov = 58;
        stage.camera.updateProjectionMatrix();
      }
    }
    // Keep the pack in Overdrive often enough to look like a title sequence.
    attract.fuelTimer += effectsDt;
    if (attract.fuelTimer > 1.3) {
      attract.fuelTimer = 0;
      const boats = attract.session.sim.boats;
      attract.next = (attract.next + 5) % boats.length;
      attract.session.sim.grantFuel(boats[attract.next]!, 5);
    }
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

  // ───────────────────────── backdrops ─────────────────────────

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
      const changed = this.stage.activate(world);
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
      if (changed) await this.stage.pipeline.compile();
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
    this.attractBoats.mount(session.sim.boats, false, world.scene);
    session.begin();
    this.attract = { session, world, fuelTimer: 0, next: 0 };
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
    this.ui.showLoading(0.04, `Charting ${name}`);
    let session: RaceSession | null = null;
    try {
      await this.setBackdrop('none', config.trackId);
      this.endRace();
      await yieldFrame();
      const world = await this.worlds.get(config.trackId);
      if (token !== this.loadToken) return;
      this.ui.showLoading(0.55, 'Lowering the fleet');
      await yieldFrame();

      world.reset();
      const { stage, rig } = this;
      stage.activate(world);
      stage.resetEffects();
      session = createRaceSession(config, {
        layout: world.layout, spline: world.spline, water: world.field, bus: this.bus,
      }) as RaceSession;
      world.runtime.setMode(config.mode);
      this.boats.mount(session.sim.boats, config.goldLivery, world.scene);
      stage.vfx.setBoatColor(0, config.goldLivery ? GOLD : null);
      this.boats.sync(1, 0, 0);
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
        await stage.pipeline.compile();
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
    this.loop.timeScale = 1;
    this.loop.paused = false;
    this.stage.pipeline.setPhoto(null);
    this.rig.endOrbit();
    this.input.setRumbleEnabled(this.settings.settings.rumble);
    if (!race) return;
    this.race = null;
    race.autopilot?.dispose();
    this.boats.unmount();
    race.session.dispose();
    this.stage.resetEffects();
    this.stage.vfx.setBoatColor(0, null);
  }

  private winner(race: ActiveRace) {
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
    this.rig.startOrbit(this.winner(race).renderPosition);
    const championship = race.championshipRound ? this.championship?.view() ?? null : null;
    this.ui.showResults(results, championship, records);
  }

  private pause(): void {
    if (this.state !== 'race' || !this.race || this.race.endedFor >= 0) return;
    this.state = 'paused';
    this.loop.paused = true;
    this.ui.showPause();
    this.input.setContext('menu');
    this.audio.setPaused(true);
  }

  // ───────────────────────── menu flow ─────────────────────────

  private savedTour(): Championship | null {
    const json = this.settings.championship;
    return json ? loadChampionship(json) as Championship | null : null;
  }

  /** A tour round, painted the way the player last chose in the dry dock. */
  private tourRound(next: RaceConfig): RaceConfig {
    return { ...next, playerLivery: this.sel.livery, goldLivery: this.sel.gold };
  }

  private goTitle(): void {
    this.state = 'title';
    this.input.setContext('menu');
    this.setMusic('title');
    this.ui.showTitle();
    void this.setBackdrop('tour', 'solaris');
  }

  private goTrackSelect(mode: GameMode): void {
    this.state = 'trackSelect';
    this.sel.mode = mode;
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.setMusic('title');
    this.ui.showTrackSelect(mode);
    void this.setBackdrop('tour', this.sel.trackId);
  }

  private goBoatSelect(): void {
    this.state = 'boatSelect';
    this.input.setContext('menu');
    this.audio.setPaused(false);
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
    }
    this.audio.announce('chooseCraft');
    void this.setBackdrop('dock', 'solaris');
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
      if (this.state !== 'trackSelect' || this.wanted.track === track) return;
      if (!this.worlds.peek(track)) this.ui.showNotice(`Charting ${TRACK_BY_ID[track].name}…`);
      window.setTimeout(() => {
        if (this.state === 'trackSelect' && this.sel.trackId === track) void this.setBackdrop('tour', track);
      }, 60);
    }, 260);
  }

  confirmTrack(id: PlayableTrackId, mode: GameMode): void {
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
    if (this.sel.mode !== 'championship') {
      this.championship = null;
      void this.loadRace(this.buildConfig(), false);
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
    if (this.state === 'boatSelect') this.goTrackSelect(this.sel.mode);
    else if (this.state === 'trackSelect') this.goTitle();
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
    if (race) void this.loadRace(race.config, race.championshipRound);
  }

  quitToMenu(): void {
    this.loadToken++;
    this.endRace();
    this.championship = null; // a tour in progress is already saved
    this.goTrackSelect(this.sel.mode);
  }

  raceAgain(): void {
    const race = this.race;
    if (!race) return;
    const config = race.championshipRound
      ? race.config
      : { ...race.config, seed: hashSeed(race.config.seed, ++this.attempt) };
    void this.loadRace(config, race.championshipRound);
  }

  nextTrack(): void {
    if (this.race?.championshipRound) {
      this.continueChampionship();
      return;
    }
    this.sel.trackId = this.sel.trackId === 'solaris' ? 'ironvale' : 'solaris';
    void this.loadRace(this.buildConfig(), false);
  }

  changeCraft(): void {
    this.endRace();
    this.goBoatSelect();
  }

  continueChampionship(): void {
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

  // ───────────────────────── debug / verification ─────────────────────────

  /** Run the race forward without rendering (automated verification only). Returns the phase reached. */
  fastForward(seconds: number): string {
    const race = this.race;
    if (!race) return 'no race';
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
