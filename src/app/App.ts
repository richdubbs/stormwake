/**
 * The game shell: boot, the menu-to-podium state machine, the frame loop, and the UIActions the
 * screens call. Modules never call each other directly; everything meets here.
 */
import * as THREE from 'three/webgpu';
import type { IAudioSystem, IChampionship, UIActions } from '../core/contracts';
import { EventBus } from '../core/EventBus';
import { GameLoop } from '../core/GameLoop';
import { createInputManager, type InputManager } from '../core/InputManager';
import { clamp } from '../core/math';
import { SettingsStore } from '../core/SettingsStore';
import {
  createBoatInput, FIXED_DT, KT, type BoatId, type GameMode, type PhotoParams, type PlayableTrackId,
  type QualityPreset, type RaceConfig, type TrackId, type UISound,
} from '../core/types';
import { BOAT_BY_ID } from '../boats/boatCatalog';
import { createChaseCameraRig, type ChaseCameraRig } from '../camera/ChaseCameraRig';
import { loadChampionship, startChampionship } from '../game/Championship';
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
import { createAudioSystem } from './modules';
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
  finalised: boolean;
  records: { newLap: boolean; newTotal: boolean };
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
const NO_AMBIENCE = { tunnel: 0, waterfall: 0 };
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
  readonly audio: IAudioSystem;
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
    pipeline.resize(window.innerWidth, window.innerHeight);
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
    bindEffects(bus, this.stage);
    bindEffects(this.attractBus, this.stage);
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
    window.addEventListener('resize', () => this.stage.pipeline.resize(window.innerWidth, window.innerHeight));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'race') this.pause();
    });
    // Browsers only start audio from a real gesture, so unlock from the first one directly.
    const unlock = (): void => {
      void this.audio.unlock();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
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
    this.input.setRumbleEnabled(s.rumble);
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
    if (state === 'title' && a.anyPressed) this.ui.navigate('start');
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
    stage.pipeline.setSpeedEffects(
      racing ? clamp((speedKt - 90) / Math.max(1, player.spec.overdriveKt - 90), 0, 1) : 0,
      racing ? clamp(player.morph, 0, 1) : 0,
    );
    stage.vfx.setChaseClearing(racing ? 1 : 0);
    if (racing && effectsDt > 0) this.lensEffects(race, effectsDt, speedKt);

    stage.frame({
      dt: effectsDt, time, focus: mine.renderPosition, boats: session.sim.boats, visuals: this.boats.visuals,
      world: session.sim.world,
    });
    this.ui.updateHUD(session.hud, dt);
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
      this.director.update(dt, time, stage.camera, world, this.attractBoats.controllers);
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
    config.checkpointTimer = config.checkpointTimer && this.settings.settings.checkpointTimer;
    config.seed = hashSeed(config.seed, ++this.attempt);
    return config;
  }

  async loadRace(source: RaceConfig, championshipRound: boolean): Promise<void> {
    const token = ++this.loadToken;
    const config: RaceConfig = {
      ...source, checkpointTimer: source.checkpointTimer && this.settings.settings.checkpointTimer,
    };
    const name = TRACK_BY_ID[config.trackId].name;
    this.state = 'loading';
    this.loop.paused = false;
    this.loop.timeScale = 1;
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.ui.showLoading(0.04, `Charting ${name}`);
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
      const session = createRaceSession(config, {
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
        session, world, config, championshipRound, endedFor: -1, resultsShown: false, finalised: false,
        records: { newLap: false, newTotal: false }, prevS: player.sample.s, prevBranch: player.sample.branch,
        lensTimer: 0,
        autopilot: this.useAutopilot ? new Autopilot(session, world.layout, world.spline) : null,
      };
      this.ui.showHUD(world.layout, world.spline, config.mode);
      rig.snap();
      this.state = 'race';
      this.input.setContext('drive');
      session.begin();
      this.audio.setMusic('race');
      this.loop.reset();
    } catch (error) {
      console.error('race failed to load', error);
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
    if (race.endedFor > 2.4) this.loop.timeScale = 1;
    const final = phase === 'failed' || session.resultsFinal;
    if (!race.resultsShown && ((race.endedFor > 3 && final) || race.endedFor > 7)) this.showResults(race, final);
    else if (race.resultsShown && !race.finalised && final && this.state === 'results') this.showResults(race, true);
  }

  private showResults(race: ActiveRace, final: boolean): void {
    const results = race.session.results();
    if (!results) return;
    const first = !race.resultsShown;
    race.resultsShown = true;
    if (final && !race.finalised) {
      race.finalised = true;
      const { mode, trackId } = race.config;
      race.records = this.settings.submitRecord(
        trackId, mode, results.bestLap, results.failed ? 0 : results.totalTime, results.failed ? null : results.medal,
      );
      if (race.championshipRound && this.championship) {
        this.championship.record(results);
        const view = this.championship.view();
        if (view.complete) {
          if (view.unlockedPhantom) this.settings.unlockChampion();
          this.settings.saveChampionship(null);
        } else {
          this.settings.saveChampionship(this.championship.serialize());
        }
      }
      if (results.photoFinish) this.audio.announce('photoFinish');
      else if (!results.failed && race.records.newTotal) this.audio.announce('newRecord');
    }
    if (first) {
      this.state = 'results';
      this.input.setContext('menu');
      this.audio.setMusic('results');
      this.rig.startOrbit(this.winner(race).renderPosition);
    }
    const championship = race.championshipRound ? this.championship?.view() ?? null : null;
    this.ui.showResults(results, championship, race.records);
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

  private goTitle(): void {
    this.state = 'title';
    this.input.setContext('menu');
    this.audio.setMusic('title');
    this.ui.showTitle();
    void this.setBackdrop('tour', 'solaris');
  }

  private goTrackSelect(mode: GameMode): void {
    this.state = 'trackSelect';
    this.sel.mode = mode;
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.audio.setMusic('title');
    this.ui.showTrackSelect(mode);
    void this.setBackdrop('tour', this.sel.trackId);
  }

  private goBoatSelect(): void {
    this.state = 'boatSelect';
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.audio.setMusic('title');
    const { mode, trackId, boat, livery } = this.sel;
    // The dock exists before the screen's first hover call arrives.
    this.dock.setBoat(boat, livery, this.sel.gold);
    this.ui.showBoatSelect({ mode, trackId, boat, livery });
    this.audio.announce('chooseCraft');
    void this.setBackdrop('dock', 'solaris');
  }

  // ───────────────────────── UIActions ─────────────────────────

  start(): void {
    if (this.state !== 'title') return;
    void this.audio.unlock().then(() => this.audio.announce('stormwake'));
    this.audio.setMusic('title');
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
    const saved = this.settings.championship ? loadChampionship(this.settings.championship) : null;
    const resume = saved?.nextConfig();
    this.championship = saved && resume && resume.playerBoat === id
      ? saved
      : startChampionship(BOAT_BY_ID[id].cls, id, livery, gold, hashSeed('tour', id, Date.now()));
    this.settings.saveChampionship(this.championship.serialize());
    const next = this.championship.nextConfig();
    if (next) void this.loadRace(next, true);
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
      void this.loadRace(next, true);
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
