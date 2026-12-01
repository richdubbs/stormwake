/**
 * STORMWAKE audio system (spec section 9). Everything is synthesised with Web Audio: AudioWorklet engine /
 * spray / music / limiter DSP, procedurally rendered sample banks, a formant-synth announcer.
 *
 * Usage (integration):
 *   const audio = createAudioSystem(bus, settings.volumes);
 *   button.onclick = () => audio.unlock();           // first user gesture
 *   each render frame: audio.update(dt, frame);       // frame = AudioFrame (preallocated by the caller)
 *   audio.setMusic('title' | 'race' | 'intense' | 'final' | 'results' | 'off');
 *   audio.announce('stormwake') / audio.uiSound('move') / audio.setVolumes(mix) / audio.setPaused(true)
 * The system subscribes to the EventBus itself and plays the right sound / announcer cue for every event.
 */
import type { AnnouncerCue, AudioFrame, AudioMix, MusicState, UISound } from '../core/types';
import type { EventBus } from '../core/EventBus';
import type { IAudioSystem } from '../core/contracts';
import { AnnouncerQueue } from './AnnouncerQueue';
import { Ambience, type WaterfallEmitter } from './Ambience';
import { AudioReactive, type ReactiveReading, type SoundtrackSync } from './AudioReactive';
import { EngineVoicePool } from './EngineVoices';
import { EventRouter, type RouterSink } from './eventRouter';
import { BUILTIN_STATUS, CourseSoundtrack, type AudioSourceStatus } from './ExternalSources';
import {
  ACID_LIMITER_CEILING, applyMix, buildGraph, DUCK_DB, LIMITER_CEILING, setLimiterCeiling, volumeCurve, type AudioGraph,
} from './graph';
import { createReactiveMusic, type ReactiveMusic } from './ReactiveMusicSynth';
import { SfxBank } from './SfxBank';
import { SfxPlayer } from './SfxPlayer';
import type { SfxId } from './sfx/types';
import { loadWorklets, type WorkletSupport } from './workletLoader';
import { createAnnouncerVoice } from './announcer/AnnouncerVoice';
import type { AnnouncerVoice } from './announcer/types';
import { ANNOUNCER_TEXT } from './announcer/types';
import { createSpeechAnnouncer, type SpeechAnnouncer } from './announcer/speech';

export interface AudioSystemOptions {
  /** Use this context instead of creating an AudioContext (an OfflineAudioContext for tests/renders). */
  context?: BaseAudioContext;
  /** Seed for the deterministic DSP noise. */
  seed?: number;
  /** Start in the browser-TTS announcer mode (opt-in; default 'synth'). */
  announcerMode?: AnnouncerMode;
  /** Called when an AudioWorklet processor throws (also counted in `stats.workletErrors`). */
  onWorkletError?: (processor: string) => void;
}

export type AnnouncerMode = 'synth' | 'speech';
/** 'arcade' = the reactive race music (sw-music); 'acid' = the music-reactive course's own song or the player's audio. */
export type Soundtrack = 'arcade' | 'acid';
export type { AudioSourceStatus, ReactiveReading, SoundtrackSync, WaterfallEmitter };

export interface AudioStats {
  worklets: WorkletSupport;
  bankSounds: number;
  bankRenderMs: number;
  bankComplete: boolean;
  sfxPlayed: number;
  sfxRejected: number;
  spatialActive: number;
  rivalVoices: number;
  cuesPlayed: number;
  cuesDropped: number;
  cuesQueued: number;
  /** Boat id held by each of the 6 rival engine voices (-1 = free): what is actually being voiced. Live view: copy if you keep it. */
  voicedRivalIds: Int32Array;
  /** AudioWorklet `processorerror` events seen (should always be 0). */
  workletErrors: number;
  musicState: MusicState;
  musicApplied: MusicState;
  paused: boolean;
  sampleRate: number;
  /** AudioContext state: 'running' means audio is actually audible; 'suspended' = waiting for a user gesture (call unlock() again from one). */
  contextState: string;
}

/** What the audio system offers beyond the frozen `IAudioSystem` contract (all optional for the integrator). */
export interface AudioSystem extends IAudioSystem {
  readonly context: BaseAudioContext | null;
  /** Resolves when the whole procedural sample bank has been rendered (ready flips earlier, after the essentials). */
  readonly bankComplete: Promise<void>;
  readonly stats: AudioStats;
  readonly announcerMode: AnnouncerMode;
  /** 'speech' uses the browser's speechSynthesis (opt-in): not processed by the broadcast chain. */
  setAnnouncerMode(mode: AnnouncerMode): void;
  /**
   * Optional world positions (and reach) of waterfalls, so their roar comes from the right direction; otherwise it
   * floats ahead of the listener. Loudness always follows AudioFrame.waterfall. Pass null for a scene without them.
   */
  setWaterfallEmitters(points: ArrayLike<WaterfallEmitter> | null): void;
  /**
   * Cuts every engine, rival and spray voice and every ambience bed, paused or not. Call it whenever the scene on
   * screen is torn down (restart, race again, quit, a course change), because nothing feeds audio during a load.
   * The next update() with boats brings them back. A paused update() with no boats at all does the same.
   */
  silence(): void;

  // ── soundtrack. The calls below act only while 'acid' is selected; every other course stays on 'arcade'. ──
  /** Select on entering a course, and select 'arcade' again on EVERY way out of it (that releases mic and file). */
  setSoundtrack(soundtrack: Soundtrack): void;
  /** Once per rendered frame: keeps the built-in song locked to the rendered sim time. */
  syncSoundtrack(input: Readonly<SoundtrackSync>): void;
  /** Mutes the course's song or file after the analysis tap, so the visuals keep reacting. */
  setMusicMuted(muted: boolean): void;
  /** Once per rendered frame (visuals only). One reused object; made up from the beat clock when nothing is audible. */
  readReactive(dt: number, renderSimTime: number): ReactiveReading;
  /** Play the player's own .mp3/.wav on a loop. False (see sourceStatus().notice) if refused or not on 'acid'. */
  loadFile(file: Blob): Promise<boolean>;
  /** Only from an explicit button. The microphone drives the visuals and is never heard or recorded. */
  useMicrophone(): Promise<boolean>;
  useBuiltin(): void;
  releaseExternal(): void;
  /** Read-only; `version` changes whenever anything else in it does. */
  sourceStatus(): Readonly<AudioSourceStatus>;
  /** Audition helpers (used by dev/audio.html): play any catalog sample, centred or at a world position. */
  playSfx(id: SfxId, gain?: number, rate?: number): boolean;
  playSfxAt(id: SfxId, x: number, y: number, z: number, gain?: number): boolean;
  /** Fire the splashdown thump on the player's engine voice (also done automatically on land/slam events). */
  triggerSlam(energy: number): void;
  /** A level-meter tap on the final (post-limiter) output; null before unlock. The caller owns/disconnects it. */
  createAnalyser(): AnalyserNode | null;
}

/** SettingsStore defaults: used for any mix field that is missing or not a finite number. */
const DEFAULT_MIX: AudioMix = { master: 0.8, sfx: 0.8, engine: 0.7, music: 0.55, announcer: 0.9 };
function mergeMix(prev: AudioMix, next: Partial<AudioMix> | null | undefined): AudioMix {
  const f = (a: number, b: unknown): number => (typeof b === 'number' && b - b === 0 ? b : a);
  return {
    master: f(prev.master, next?.master), sfx: f(prev.sfx, next?.sfx), engine: f(prev.engine, next?.engine),
    music: f(prev.music, next?.music), announcer: f(prev.announcer, next?.announcer),
  };
}

const EMPTY_WORKLETS: WorkletSupport = { engine: false, music: false, limiter: false, acid: false };

/** A frame with neither the player nor any rival: no scene is being voiced. */
function noCraft(frame: AudioFrame): boolean {
  if (frame.player) return false;
  for (let i = 0; i < frame.rivals.length; i++) if (frame.rivals[i]!.active) return false;
  return true;
}

class AudioEngineImpl implements AudioSystem, RouterSink {
  private ctx: BaseAudioContext | null = null;
  private ownsContext = false;
  private graph: AudioGraph | null = null;
  private pool: EngineVoicePool | null = null;
  private bank: SfxBank | null = null;
  private player: SfxPlayer | null = null;
  private amb: Ambience | null = null;
  private musicSynth: ReactiveMusic | null = null;
  private voice: AnnouncerVoice | null = null;
  private readonly queue: AnnouncerQueue;
  private readonly router: EventRouter;
  private unsub: (() => void) | null = null;
  private unlockPromise: Promise<void> | null = null;
  private visibilityHandler: (() => void) | null = null;
  private workletErrorCount = 0;
  private live = false;
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  private pendingCue: AnnouncerCue | null = null;
  private pendingCueAt = 0;
  private finalLap = false;
  private warned = false;
  private warnOnce(where: string, err: unknown): void {
    if (this.warned) return;
    this.warned = true;
    console.warn(`[audio] error in ${where} (further errors suppressed):`, err);
  }
  private readonly watch = (name: string, node: AudioNode): void => {
    (node as AudioWorkletNode).onprocessorerror = () => { this.workletErrorCount++; this.opts.onWorkletError?.(name); };
  };

  private isReady = false;
  private paused = false;
  private disposed = false;
  private mix: AudioMix;
  private worklets: WorkletSupport = EMPTY_WORKLETS;
  bankComplete: Promise<void> = Promise.resolve();

  private musicState: MusicState = 'off';
  private musicApplied: MusicState = 'off';
  private intenseHold = 0;
  private mode: AnnouncerMode;
  /** Racers in the event the player is in, counted from the last frame that had the player (0 = none yet). */
  private racers = 0;

  private soundtrack: Soundtrack = 'arcade';
  private course: CourseSoundtrack | null = null; // exists only while 'acid' is selected and the graph is up
  private musicMuted = false;
  private readonly idleReactive = new AudioReactive();

  // listener cache (for distance culling + change detection)
  private lx = 0; private ly = 0; private lz = 0;
  private readonly lastL = new Float32Array(9).fill(1e9);

  private readonly statsObj: AudioStats = {
    worklets: EMPTY_WORKLETS, bankSounds: 0, bankRenderMs: 0, bankComplete: false, sfxPlayed: 0, sfxRejected: 0,
    spatialActive: 0, rivalVoices: 0, cuesPlayed: 0, cuesDropped: 0, cuesQueued: 0, voicedRivalIds: new Int32Array(6).fill(-1), workletErrors: 0, musicState: 'off',
    musicApplied: 'off', paused: false, sampleRate: 0, contextState: 'none',
  };

  constructor(bus: EventBus, mix: AudioMix, private readonly opts: AudioSystemOptions) {
    this.mix = mergeMix(DEFAULT_MIX, mix);
    this.mode = 'synth';
    this.queue = new AnnouncerQueue({
      play: (cue) => this.hostPlay(cue),
      stop: () => this.hostStop(),
    });
    this.queue.onActive = (active) => this.duck(active);
    this.router = new EventRouter(this);
    if (opts.announcerMode === 'speech') this.setAnnouncerMode('speech');
    // never let an audio problem (or a malformed payload) propagate into the simulation's emit()
    this.unsub = bus.onAny((e) => {
      if (!this.isReady) return;
      if (e.type === 'countdown' && e.value === 3) this.finalLap = false; // a new race starts
      if (this.paused) return;
      try { this.router.handle(e); } catch (err) { this.warnOnce('event ' + e.type, err); }
    });
  }

  // ───────────────────────── IAudioSystem ─────────────────────────

  get ready(): boolean { return this.isReady; }
  get context(): BaseAudioContext | null { return this.ctx; }
  get announcerMode(): AnnouncerMode { return this.mode; }

  get stats(): AudioStats {
    const s = this.statsObj;
    s.worklets = this.worklets;
    s.bankSounds = this.bank ? this.bank.buffers.size : 0;
    s.bankRenderMs = this.bank ? this.bank.renderMs : 0;
    s.bankComplete = this.bank ? this.bank.complete : false;
    s.sfxPlayed = this.player ? this.player.played : 0;
    s.sfxRejected = this.player ? this.player.rejected : 0;
    s.spatialActive = this.player ? this.player.activeSpatial : 0;
    s.rivalVoices = this.pool ? this.pool.activeRivals : 0;
    s.cuesPlayed = this.queue.played;
    s.cuesDropped = this.queue.dropped;
    s.cuesQueued = this.queue.queued;
    if (this.pool) s.voicedRivalIds = this.pool.voicedIds;
    s.workletErrors = this.workletErrorCount;
    s.musicState = this.musicState;
    s.musicApplied = this.musicApplied;
    s.paused = this.paused;
    s.sampleRate = this.ctx ? this.ctx.sampleRate : 0;
    s.contextState = this.ctx ? this.ctx.state : 'none';
    return s;
  }

  /**
   * Builds the audio graph on the first call and returns one shared promise for it. Every call - first or not -
   * also asks a live context that is not running to resume(): a first call without a user gesture (e.g. a
   * gamepad press) leaves the browser's autoplay policy holding the context suspended, and a later click must
   * still be able to start audio. `stats.contextState` says whether it is actually running ('running').
   */
  unlock(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.unlockPromise) {
      this.unlockPromise = this.doUnlock().catch((err) => {
        console.error('[audio] unlock failed; the game continues silently:', err);
      });
    }
    this.resumeIfNeeded();
    return this.unlockPromise;
  }

  private resumeIfNeeded(): void {
    const c = this.ctx as AudioContext | null;
    if (c && this.live && c.state !== 'running' && c.state !== ('closed' as AudioContextState)) void c.resume().catch(() => undefined);
  }

  private async doUnlock(): Promise<void> {
    let ctx = this.opts.context ?? null;
    if (!ctx) {
      const w = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
      const Ctor = w.AudioContext ?? w.webkitAudioContext;
      if (!Ctor) throw new Error('Web Audio is not supported in this browser');
      ctx = new Ctor({ latencyHint: 'interactive' });
      this.ownsContext = true;
    }
    this.ctx = ctx;
    // 'live' = a real-time AudioContext (not an OfflineAudioContext): it needs resume() and visibility handling
    const live = this.ownsContext || (typeof (ctx as AudioContext).resume === 'function' && !('startRendering' in ctx));
    this.live = live;
    // never *await* resume(): without a user gesture the browser leaves it pending, which would hang the whole
    // unlock. Build the graph now; unlock() re-issues resume() on every call until the context is running.
    this.resumeIfNeeded();
    this.worklets = await loadWorklets(ctx);
    if (this.disposed) return;

    const seed = this.opts.seed ?? 1;
    const g = buildGraph(ctx, this.mix, this.worklets.limiter, this.watch);
    this.graph = g;
    this.pool = new EngineVoicePool(ctx, g.engineBus, g.sfxBus, this.worklets.engine, seed, this.watch);
    this.bank = new SfxBank(ctx);
    this.player = new SfxPlayer(ctx, g.sfxBus, g.uiBus, this.bank.buffers, this.bank.trims, seed + 7);
    this.amb = new Ambience(ctx, g.sfxBus, g.tunnelSend);
    if (this.pendingEmitters) this.amb.setWaterfallEmitters(this.pendingEmitters);
    if (this.worklets.music) {
      try {
        this.musicSynth = createReactiveMusic(ctx, g.musicBus);
        this.watch('music', this.musicSynth.node);
        if (this.soundtrack === 'arcade') this.musicSynth.setState(this.musicState);
        this.musicApplied = this.musicState;
      } catch (err) { console.warn('[audio] music unavailable:', err); }
    }
    this.voice = createAnnouncerVoice(ctx, g.announcerBus);

    let essentialDone!: () => void;
    const essential = new Promise<void>((r) => { essentialDone = r; });
    this.bankComplete = this.bank.renderAll((id, buf) => {
      this.amb?.onBuffer(id, buf);
      if (id === 'ir_tunnel' && this.graph) this.graph.convolver.buffer = buf;
    }, essentialDone).then(() => undefined);
    await essential;
    if (this.disposed) return;
    const voice = this.voice;
    if (!voice) return;
    await voice.prepare();
    if (this.disposed) return;

    if (live && typeof document !== 'undefined') {
      this.visibilityHandler = () => {
        const c = this.ctx as AudioContext | null;
        if (!c || this.disposed) return;
        this.course?.setHidden(document.hidden); // the player's file would otherwise play on under a suspended context
        if (document.hidden) void c.suspend().catch(() => undefined);
        else void c.resume().catch(() => undefined);
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
    if (live) {
      // the announcer queue and the music duck must keep advancing even on screens that do not call update()
      this.queueTimer = setInterval(() => {
        const c = this.ctx;
        if (c && !this.disposed && c.state === 'running') this.queue.update(c.currentTime);
      }, 100);
    }
    this.isReady = true;
    // a soundtrack or music state chosen while the bank was rendering takes effect now
    if (this.soundtrack === 'acid') this.buildCourse();
    else this.applyMusic(ctx.currentTime, false);
    if (this.paused) this.applyPause(true);
    if (this.pendingCue && !this.paused && performance.now() - this.pendingCueAt < 3000) this.queue.request(this.pendingCue, ctx.currentTime);
    this.pendingCue = null;
  }

  update(dt: number, frame: AudioFrame): void {
    if (!this.isReady || this.disposed) return;
    const ctx = this.ctx!;
    // a suspended/interrupted live context freezes currentTime: queueing writes there only piles up work
    if (this.live && ctx.state !== 'running') return;
    try { this.updateFrame(dt, frame, ctx); } catch (err) { this.warnOnce('update', err); }
  }

  private updateFrame(dt: number, frame: AudioFrame, ctx: BaseAudioContext): void {
    const now = ctx.currentTime;
    const d = dt > 0.25 ? 0.25 : dt > 0.0005 ? dt : 1 / 60;
    const L = frame.listener;
    if (L.x - L.x === 0 && L.y - L.y === 0 && L.z - L.z === 0) { this.lx = L.x; this.ly = L.y; this.lz = L.z; }
    this.updateListener(L);
    if (frame.player) {
      let racers = 1;
      for (let i = 0; i < frame.rivals.length; i++) if (frame.rivals[i]!.active) racers++;
      this.racers = racers;
    }
    if (!this.paused) {
      this.pool!.update(d, now, frame);
      this.amb!.update(d, frame);
      this.player!.update(d, now, L.x, L.y, L.z, L.vx, L.vy, L.vz);
    } else if (noCraft(frame)) {
      // A paused race frame still carries the player, so an empty one means the scene is being torn down
      // (restart from the pause menu): its voices must not come back when the pause lifts during the load.
      this.silence();
    }
    this.updateMusic(now, frame);
    this.queue.update(now);
  }

  setMusic(state: MusicState): void {
    this.musicState = state;
    if (state === 'title' || state === 'results' || state === 'off') this.finalLap = false;
    if (this.isReady && this.ctx) this.applyMusic(this.ctx.currentTime, false);
  }

  announce(cue: AnnouncerCue): void {
    if (this.disposed) return;
    if (!this.isReady || !this.ctx) {
      // asked during unlock(): remember the latest cue and say it as soon as the voice is ready (if still fresh)
      if (this.unlockPromise) { this.pendingCue = cue; this.pendingCueAt = performance.now(); }
      return;
    }
    if (this.paused) return;
    this.queue.request(cue, this.ctx.currentTime);
  }

  uiSound(kind: UISound): void {
    if (!this.isReady) return;
    this.player?.play(('ui_' + kind) as SfxId, 1, 1, false, 0, 0, 0, 0);
  }

  setVolumes(mix: AudioMix): void {
    this.mix = mergeMix(this.mix, mix); // non-finite or missing values keep their previous value
    if (this.graph && this.ctx) applyMix(this.graph, this.mix, this.ctx.currentTime);
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (this.graph) this.applyPause(paused);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isReady = false;
    this.unsub?.(); this.unsub = null;
    if (this.queueTimer !== null) { clearInterval(this.queueTimer); this.queueTimer = null; }
    this.pendingCue = null;
    this.bank?.cancel();
    if (this.visibilityHandler && typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.visibilityHandler);
    this.visibilityHandler = null;
    this.queue.clear();
    this.speech?.cancel();
    this.voice?.dispose(); this.voice = null;
    this.player?.dispose(); this.player = null;
    this.amb?.dispose(); this.amb = null;
    this.pool?.dispose(); this.pool = null;
    this.musicSynth?.dispose(); this.musicSynth = null;
    this.course?.dispose(); this.course = null;
    this.graph?.dispose(); this.graph = null;
    this.bank?.buffers.clear();
    const c = this.ctx as AudioContext | null;
    if (c && this.ownsContext) void c.close().catch(() => undefined);
    this.ctx = null;
  }

  // ───────────────────────── extras ─────────────────────────

  setWaterfallEmitters(points: ArrayLike<WaterfallEmitter> | null): void { this.amb?.setWaterfallEmitters(points); this.pendingEmitters = points; }
  private pendingEmitters: ArrayLike<WaterfallEmitter> | null = null;

  silence(): void {
    if (!this.isReady || this.disposed) return;
    try {
      this.pool!.silence();
      this.amb!.silence(this.ctx!.currentTime);
    } catch (err) { this.warnOnce('silence', err); }
  }

  // ───────────────────────── soundtrack ─────────────────────────

  setSoundtrack(soundtrack: Soundtrack): void {
    if (this.disposed || soundtrack === this.soundtrack) return;
    this.soundtrack = soundtrack;
    this.finalLap = false;
    this.intenseHold = 0;
    if (this.isReady) this.buildCourse(); // before unlock, doUnlock() does it
  }

  /** Brings the graph in line with the selected soundtrack. The course's nodes exist only while 'acid' is selected. */
  private buildCourse(): void {
    const ctx = this.ctx, g = this.graph;
    this.course?.dispose();
    this.course = null;
    if (!ctx || !g) return;
    const acid = this.soundtrack === 'acid';
    this.musicSynth?.setLevel(acid ? 0 : 1); // level 0 silences sw-music at once; its 'off' waits for a bar line
    setLimiterCeiling(g, acid ? ACID_LIMITER_CEILING : LIMITER_CEILING, ctx.currentTime);
    if (acid) {
      try {
        const course = new CourseSoundtrack(ctx, g.musicBus, {
          acidAvailable: this.worklets.acid,
          onProcessorError: () => { this.workletErrorCount++; this.opts.onWorkletError?.('acid'); },
        });
        if (course.songError) console.warn('[audio] course song unavailable:', course.songError);
        course.setMuted(this.musicMuted);
        course.setPaused(this.paused);
        this.course = course;
      } catch (err) { console.warn('[audio] course soundtrack unavailable:', err); }
    }
    this.applyMusic(ctx.currentTime, false);
  }

  syncSoundtrack(input: Readonly<SoundtrackSync>): void { this.course?.sync(input); }
  setMusicMuted(muted: boolean): void { this.musicMuted = muted; this.course?.setMuted(muted); }
  readReactive(dt: number, renderSimTime: number): ReactiveReading {
    return this.course ? this.course.readReactive(dt, renderSimTime) : this.idleReactive.update(dt, renderSimTime, false);
  }
  loadFile(file: Blob): Promise<boolean> { return this.course ? this.course.loadFile(file) : Promise.resolve(false); }
  useMicrophone(): Promise<boolean> { return this.course ? this.course.useMicrophone() : Promise.resolve(false); }
  useBuiltin(): void { this.course?.useBuiltin(); }
  releaseExternal(): void { this.course?.releaseExternal(); }
  sourceStatus(): Readonly<AudioSourceStatus> { return this.course?.status ?? BUILTIN_STATUS; }

  playSfx(id: SfxId, gain = 1, rate = 1): boolean {
    return this.isReady && !!this.player && this.player.play(id, gain, rate, false, 0, 0, 0, 0);
  }
  playSfxAt(id: SfxId, x: number, y: number, z: number, gain = 1): boolean {
    return this.isReady && !!this.player && this.player.play(id, gain, 1, true, x, y, z, 0);
  }
  triggerSlam(energy: number): void { this.pool?.slam(0, energy); }
  createAnalyser(): AnalyserNode | null {
    if (!this.ctx || !this.graph) return null;
    const a = this.ctx.createAnalyser();
    a.fftSize = 2048; a.smoothingTimeConstant = 0.6;
    this.graph.limiter.connect(a);
    return a;
  }

  setAnnouncerMode(mode: AnnouncerMode): void {
    if (mode === this.mode) return;
    this.queue.clear();
    this.speech?.cancel();
    if (mode === 'speech') {
      this.speech = this.speech ?? createSpeechAnnouncer();
      if (!this.speech) { console.warn('[audio] speechSynthesis is unavailable; keeping the synthesised announcer.'); return; }
    }
    this.mode = mode;
  }

  // ───────────────────────── RouterSink ─────────────────────────

  now(): number { return this.ctx ? this.ctx.currentTime : 0; }
  sfx(id: SfxId, gain: number, rate: number, spatial: boolean, x: number, y: number, z: number, delay: number): void {
    this.player?.play(id, gain, rate, spatial, x, y, z, delay);
  }
  cue(cue: AnnouncerCue): void { this.queue.request(cue, this.now()); }
  slam(boat: number, energy: number): void { this.pool?.slam(boat, energy); }
  fieldSize(): number { return this.racers; }
  /** RouterSink: the final lap lifts the race arrangement automatically (the integrator may also call setMusic('final')). */
  music(state: MusicState): void {
    if (state !== 'final') return;
    this.finalLap = true; // latched until the next countdown / title / results / off, so a later setMusic('race') keeps the lift
    if (this.isReady && this.ctx) this.applyMusic(this.ctx.currentTime, false);
  }
  distance(x: number, y: number, z: number): number {
    const dx = x - this.lx, dy = y - this.ly, dz = z - this.lz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  // ───────────────────────── internals ─────────────────────────

  private updateListener(L: AudioFrame['listener']): void {
    const l = this.ctx!.listener;
    const last = this.lastL;
    const v0 = L.x, v1 = L.y, v2 = L.z, f0 = L.fx, f1 = L.fy, f2 = L.fz, u0 = L.ux, u1 = L.uy, u2 = L.uz;
    const sum = v0 + v1 + v2 + f0 + f1 + f2 + u0 + u1 + u2;
    if (!(sum - sum === 0)) return; // keep the last good listener
    if (l.positionX) {
      if (Math.abs(v0 - last[0]!) > 1e-3) { l.positionX.value = v0; last[0] = v0; }
      if (Math.abs(v1 - last[1]!) > 1e-3) { l.positionY.value = v1; last[1] = v1; }
      if (Math.abs(v2 - last[2]!) > 1e-3) { l.positionZ.value = v2; last[2] = v2; }
      if (Math.abs(f0 - last[3]!) > 1e-4) { l.forwardX.value = f0; last[3] = f0; }
      if (Math.abs(f1 - last[4]!) > 1e-4) { l.forwardY.value = f1; last[4] = f1; }
      if (Math.abs(f2 - last[5]!) > 1e-4) { l.forwardZ.value = f2; last[5] = f2; }
      if (Math.abs(u0 - last[6]!) > 1e-4) { l.upX.value = u0; last[6] = u0; }
      if (Math.abs(u1 - last[7]!) > 1e-4) { l.upY.value = u1; last[7] = u1; }
      if (Math.abs(u2 - last[8]!) > 1e-4) { l.upZ.value = u2; last[8] = u2; }
    } else {
      // older Firefox/Safari expose only the deprecated setters
      const legacy = l as unknown as { setPosition(x: number, y: number, z: number): void; setOrientation(a: number, b: number, c: number, d: number, e: number, f: number): void };
      legacy.setPosition(v0, v1, v2);
      legacy.setOrientation(f0, f1, f2, u0, u1, u2);
    }
  }

  private updateMusic(now: number, frame: AudioFrame): void {
    if (!this.musicSynth && !this.course) return;
    this.applyMusic(now, !!(frame.player && frame.player.overdrive));
  }

  private applyMusic(now: number, boosting: boolean): void {
    if (!this.musicSynth && !this.course) return;
    let eff = this.musicState;
    if (this.finalLap && (eff === 'race' || eff === 'intense')) eff = 'final';
    else if (eff === 'race') {
      if (boosting) this.intenseHold = now + 3.6; // ~2 bars at 142 BPM: Overdrive raises layer 3, then lets go
      if (now < this.intenseHold) eff = 'intense';
    }
    // only the selected soundtrack is given the state; both setState()s ignore a repeat
    if (this.soundtrack === 'acid') { this.musicSynth?.setState('off'); this.course?.setState(eff); }
    else this.musicSynth?.setState(eff);
    this.musicApplied = eff;
  }

  private applyPause(p: boolean): void {
    const g = this.graph, ctx = this.ctx;
    if (!g || !ctx) return;
    const now = ctx.currentTime;
    g.gameGroup.gain.cancelScheduledValues(now);
    g.gameGroup.gain.setTargetAtTime(p ? 0 : 1, now, p ? 0.025 : 0.06);
    g.musicPauseLP.frequency.cancelScheduledValues(now);
    g.musicPauseLP.frequency.setTargetAtTime(p ? 700 : 20000, now, 0.08);
    g.musicPause.gain.cancelScheduledValues(now);
    g.musicPause.gain.setTargetAtTime(p ? 0.6 : 1, now, 0.08);
    this.course?.setPaused(p); // the beat-locked song holds its place (and the player's file pauses) with the game
    if (p) { this.queue.clear(); this.player?.stopAll(); }
  }

  private duck(active: boolean): void {
    const g = this.graph, ctx = this.ctx;
    if (!g || !ctx) return;
    const now = ctx.currentTime;
    const p = g.musicDuck.gain;
    p.cancelScheduledValues(now);
    if (active) p.setTargetAtTime(Math.pow(10, DUCK_DB / 20), now, 0.03);
    else p.setTargetAtTime(1, now + 0.18, 0.3);
  }

  // announcer host (queue -> synth voice, or browser TTS in opt-in mode)
  private speech: SpeechAnnouncer | null = null;

  private hostPlay(cue: AnnouncerCue): number {
    if (this.mode === 'speech' && this.speech) {
      const dur = 0.35 + ANNOUNCER_TEXT[cue].length * 0.075;
      this.speech.speak(cue, Math.min(1, volumeCurve(this.mix.announcer) * volumeCurve(this.mix.master) * 1.5), undefined, () => this.queue.cueEnded(this.now()));
      return dur;
    }
    return this.voice ? this.voice.play(cue) : 0;
  }

  private hostStop(): void {
    this.voice?.stop(0.04);
    this.speech?.cancel();
  }
}

export function createAudioSystem(bus: EventBus, mix: AudioMix, opts: AudioSystemOptions = {}): AudioSystem {
  return new AudioEngineImpl(bus, mix, opts);
}
