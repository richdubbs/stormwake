/**
 * The player's own audio on Synesthesia Rapids: a local .mp3/.wav file, or (optionally) the microphone, and the
 * course's audio routing that switches between them and the built-in song.
 *
 * PRIVACY. Everything stays on this machine and in memory. This module makes no upload, storage, network or
 * log call and never records. A file is played through an object URL that is revoked as soon as it is replaced
 * or the course is left. The microphone is requested only by useMicrophone() (an explicit button), is never
 * asked for again on its own, connects ONLY to its own analyser (never to the music bus, master or speakers),
 * and every track is stopped on a source change, release, dispose and pagehide. Nothing is persisted.
 *
 * Live audio drives visuals only: ramps and HUD beat lamps keep following the built-in track pulse.
 *
 * Routing (CourseSoundtrack):
 *   sw-acid -> acidGain -+-> mute -> musicBus        (heard: music volume, ducking and pause still apply)
 *   file    -> fileGain -+-> analysisSum -> analyser (tapped before mute and volume: visuals survive Mute)
 *   mic     -> its own analyser, and nothing else
 */
import type { MusicState } from '../core/types';
import {
  AudioReactive, createAcidSoundtrack, createMusicAnalyser, type AcidSoundtrack, type ReactiveReading,
  type SoundtrackSync,
} from './AudioReactive';

export type AudioSourceKind = 'builtin' | 'file' | 'mic';
export const SOURCE_LABELS: Readonly<Record<AudioSourceKind, string>> = {
  builtin: 'BUILT-IN', file: 'YOUR FILE', mic: 'MIC',
};

export const FILE_ACCEPT = '.mp3,.wav';
/** Shown by the UI instead of opening a picker from a gamepad (a pad press is not the gesture browsers need). */
export const PAD_FILE_NOTICE = 'Choose the file with mouse or keyboard';

export const SOURCE_NOTICES = {
  fileActive: 'Your music drives the visuals; ramps follow the track pulse.',
  micActive: 'The microphone drives the visuals only and is never recorded or sent; ramps follow the track pulse.',
  badType: 'Choose an .mp3 or .wav file.',
  decode: 'That file could not be played. The current track is unchanged.',
  playback: 'That file stopped playing. Back to the built-in track.',
  fileUnsupported: 'This browser cannot play your own file here.',
  insecure: 'The microphone needs a secure page (https or localhost).',
  micUnsupported: 'This browser cannot use a microphone here.',
  micDenied: 'Microphone permission was not given. The current track is unchanged.',
  micFailed: 'The microphone could not be started. The current track is unchanged.',
  micEnded: 'The microphone stopped. Back to the built-in track.',
} as const;

export const FILE_LOAD_TIMEOUT_MS = 15000;

export const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  video: false,
};

const AUDIO_TYPES: readonly string[] = [
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave',
];

export function isAudioFile(file: Blob & { name?: string }): boolean {
  const name = (file.name ?? '').toLowerCase();
  return name.endsWith('.mp3') || name.endsWith('.wav') || AUDIO_TYPES.includes(file.type);
}

export interface AudioSourceStatus {
  kind: AudioSourceKind; // what drives the visuals
  label: string; // audio chip text
  onAir: boolean; // microphone tracks are live
  pending: boolean; // loading a file or waiting for the permission prompt
  notice: string | null; // last message for the player
  micBlocked: string | null; // why the Mic button is disabled
  fileBlocked: string | null;
  version: number; // rises on every change, so the HUD writes the DOM only then
}

export const BUILTIN_STATUS: Readonly<AudioSourceStatus> = Object.freeze({
  kind: 'builtin', label: SOURCE_LABELS.builtin, onAir: false, pending: false, notice: null, micBlocked: null,
  fileBlocked: null, version: 0,
});

/** Shared by every instance, so a version never repeats when the course is left and entered again. */
let statusVersion = 0;

type PlainListener = () => void;
interface PlainTarget {
  addEventListener(type: string, listener: PlainListener): void;
  removeEventListener(type: string, listener: PlainListener): void;
}

export interface MediaElementLike extends PlainTarget {
  src: string;
  loop: boolean;
  preload: string;
  load(): void;
  play(): Promise<void> | void;
  pause(): void;
  removeAttribute(name: string): void;
}

/** The browser facilities used here; tests pass fakes. */
export interface SourceEnv {
  createAudioElement(): MediaElementLike;
  createObjectURL(file: Blob): string;
  revokeObjectURL(url: string): void;
  getUserMedia: ((constraints: MediaStreamConstraints) => Promise<MediaStream>) | null;
  secureContext: boolean;
  page: PlainTarget | null; // receives 'pagehide'
}

export function browserSourceEnv(): SourceEnv {
  const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  return {
    createAudioElement: () => new Audio() as unknown as MediaElementLike,
    createObjectURL: (file) => URL.createObjectURL(file),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    getUserMedia: devices && typeof devices.getUserMedia === 'function' ? (c) => devices.getUserMedia(c) : null,
    secureContext: (globalThis as { isSecureContext?: boolean }).isSecureContext !== false,
    page: typeof window !== 'undefined' ? window : null,
  };
}

export interface SourceRouting {
  audible: AudioNode; // heard (mute -> music bus)
  analysis: AudioNode; // analysis sum, before mute and volume
  setBuiltinAudible(on: boolean): void;
  setAnalyser(analyser: AnalyserNode | null): void; // null = the music analyser
}

interface FileSource {
  element: MediaElementLike;
  url: string;
  node: AudioNode;
  gain: GainNode;
  onError: PlainListener;
}
interface MicSource {
  stream: MediaStream;
  node: AudioNode;
  analyser: AnalyserNode;
  onEnded: PlainListener;
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

function errorName(err: unknown): string {
  return typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : '';
}

export class ExternalSources {
  /** Called after every status change. */
  onChange: (() => void) | null = null;

  private readonly info: AudioSourceStatus;
  private file: FileSource | null = null;
  private mic: MicSource | null = null;
  private readonly urls = new Set<string>();
  private token = 0; // every new request or source change supersedes whatever is still pending
  private cancelLoad: (() => void) | null = null;
  private paused = false;
  private hidden = false;
  private disposed = false;
  private readonly onPageHide: PlainListener = () => this.useBuiltin();

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly routing: SourceRouting,
    private readonly env: SourceEnv = browserSourceEnv(),
  ) {
    const context = ctx as Partial<AudioContext>;
    this.info = {
      ...BUILTIN_STATUS,
      version: ++statusVersion, // never BUILTIN_STATUS's: the blocked reasons here may differ from it
      micBlocked: !env.secureContext ? SOURCE_NOTICES.insecure
        : !env.getUserMedia || typeof context.createMediaStreamSource !== 'function' ? SOURCE_NOTICES.micUnsupported
          : null,
      fileBlocked: typeof context.createMediaElementSource !== 'function' ? SOURCE_NOTICES.fileUnsupported : null,
    };
    env.page?.addEventListener('pagehide', this.onPageHide);
  }

  get status(): Readonly<AudioSourceStatus> {
    return this.info;
  }

  /** Play a local file on a loop. Resolves false (with a notice) if it was refused, broken or superseded. */
  async loadFile(file: Blob): Promise<boolean> {
    if (this.disposed) return false;
    if (this.info.fileBlocked) return this.refuse(this.info.fileBlocked);
    if (!isAudioFile(file)) return this.refuse(SOURCE_NOTICES.badType);
    const token = this.supersede();
    let url = '';
    let element: MediaElementLike;
    try {
      url = this.env.createObjectURL(file);
      this.urls.add(url);
      element = this.env.createAudioElement();
    } catch {
      if (this.urls.delete(url)) this.env.revokeObjectURL(url);
      return this.refuse(SOURCE_NOTICES.decode);
    }
    this.change({ pending: true, notice: null });
    const ready = await this.prepare(element, url);
    if (token !== this.token) {
      this.discard(element, url);
      return false;
    }
    if (!ready) {
      this.discard(element, url);
      return this.refuse(SOURCE_NOTICES.decode);
    }
    let node: MediaElementAudioSourceNode;
    let gain: GainNode;
    try {
      gain = this.ctx.createGain();
      node = (this.ctx as AudioContext).createMediaElementSource(element as unknown as HTMLMediaElement);
      node.connect(gain);
      gain.connect(this.routing.audible);
      gain.connect(this.routing.analysis);
    } catch {
      this.discard(element, url);
      return this.refuse(SOURCE_NOTICES.decode);
    }
    this.dropMic();
    this.dropFile();
    const onError = (): void => {
      if (this.file?.element === element) this.fallBack(SOURCE_NOTICES.playback);
    };
    element.addEventListener('error', onError);
    this.file = { element, url, node, gain, onError };
    this.routing.setBuiltinAudible(false);
    this.routing.setAnalyser(null);
    this.change({ kind: 'file', onAir: false, pending: false, notice: SOURCE_NOTICES.fileActive });
    this.applyPlayback();
    return true;
  }

  /** Call only from an explicit button. The built-in song keeps playing; the mic only drives the visuals. */
  async useMicrophone(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.info.micBlocked) return this.refuse(this.info.micBlocked);
    const token = this.supersede(); // also drops a file that is still loading
    if (this.mic) return true; // already live: no second prompt
    this.change({ pending: true, notice: null });
    let stream: MediaStream;
    try {
      stream = await this.env.getUserMedia!(MIC_CONSTRAINTS);
    } catch (err) {
      if (token !== this.token) return false;
      const name = errorName(err);
      return this.refuse(
        name === 'NotAllowedError' || name === 'SecurityError' ? SOURCE_NOTICES.micDenied : SOURCE_NOTICES.micFailed,
      );
    }
    if (token !== this.token) {
      stopTracks(stream); // granted after the player had moved on
      return false;
    }
    let node: MediaStreamAudioSourceNode;
    let analyser: AnalyserNode;
    try {
      analyser = createMusicAnalyser(this.ctx);
      node = (this.ctx as AudioContext).createMediaStreamSource(stream);
      node.connect(analyser); // and nothing else: never the speakers
    } catch {
      stopTracks(stream);
      return this.refuse(SOURCE_NOTICES.micFailed);
    }
    this.dropFile();
    const onEnded = (): void => {
      if (this.mic?.stream === stream) this.fallBack(SOURCE_NOTICES.micEnded);
    };
    for (const track of stream.getTracks()) track.addEventListener('ended', onEnded);
    this.mic = { stream, node, analyser, onEnded };
    this.routing.setBuiltinAudible(true);
    this.routing.setAnalyser(analyser);
    this.change({ kind: 'mic', onAir: true, pending: false, notice: SOURCE_NOTICES.micActive });
    return true;
  }

  /** Back to the built-in song: stops the microphone, drops the file and revokes its URL. */
  useBuiltin(): void {
    if (this.disposed) return;
    this.supersede();
    this.dropMic();
    this.dropFile();
    this.routing.setBuiltinAudible(true);
    this.routing.setAnalyser(null);
    this.change({ kind: 'builtin', onAir: false, pending: false, notice: null });
  }

  /** The file pauses with the game. */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.applyPlayback();
  }

  /** Tab hidden: a media element would otherwise run on while the context is suspended. */
  setHidden(hidden: boolean): void {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    this.applyPlayback();
  }

  dispose(): void {
    if (this.disposed) return;
    this.useBuiltin();
    this.disposed = true;
    this.env.page?.removeEventListener('pagehide', this.onPageHide);
    this.onChange = null;
  }

  private change(next: Partial<AudioSourceStatus>): void {
    Object.assign(this.info, next);
    this.info.label = SOURCE_LABELS[this.info.kind];
    this.info.version = ++statusVersion;
    this.onChange?.();
  }

  private refuse(notice: string): false {
    this.change({ pending: false, notice });
    return false;
  }

  private fallBack(notice: string): void {
    this.useBuiltin();
    this.change({ notice });
  }

  private supersede(): number {
    this.token++;
    const cancel = this.cancelLoad;
    this.cancelLoad = null;
    cancel?.();
    if (this.info.pending) this.change({ pending: false });
    return this.token;
  }

  /** Resolves true once the element can play, false on a decode error, timeout or cancel. */
  private prepare(element: MediaElementLike, url: string): Promise<boolean> {
    return new Promise((resolve) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (ok: boolean): void => {
        if (done) return;
        done = true;
        if (timer !== null) clearTimeout(timer);
        element.removeEventListener('canplay', onReady);
        element.removeEventListener('error', onError);
        if (this.cancelLoad === cancel) this.cancelLoad = null;
        resolve(ok);
      };
      const onReady = (): void => finish(true);
      const onError = (): void => finish(false);
      const cancel = (): void => {
        finish(false);
        this.discard(element, url);
      };
      this.cancelLoad = cancel;
      element.addEventListener('canplay', onReady);
      element.addEventListener('error', onError);
      timer = setTimeout(() => finish(false), FILE_LOAD_TIMEOUT_MS);
      try {
        element.loop = true;
        element.preload = 'auto';
        element.src = url;
        element.load();
      } catch {
        finish(false);
      }
    });
  }

  /** Idempotent: stops the element and revokes its URL exactly once. */
  private discard(element: MediaElementLike, url: string): void {
    if (!this.urls.delete(url)) return;
    element.pause();
    element.removeAttribute('src');
    element.load();
    this.env.revokeObjectURL(url);
  }

  private dropFile(): void {
    const f = this.file;
    if (!f) return;
    this.file = null;
    f.element.removeEventListener('error', f.onError);
    f.node.disconnect();
    f.gain.disconnect();
    this.discard(f.element, f.url);
  }

  private dropMic(): void {
    const m = this.mic;
    if (!m) return;
    this.mic = null;
    for (const track of m.stream.getTracks()) track.removeEventListener('ended', m.onEnded);
    stopTracks(m.stream);
    m.node.disconnect();
    m.analyser.disconnect();
  }

  private applyPlayback(): void {
    const f = this.file;
    if (!f) return;
    if (this.paused || this.hidden) {
      f.element.pause();
      return;
    }
    const playing = f.element.play();
    if (playing) {
      playing.catch((err: unknown) => {
        // pause() before play() settles rejects with AbortError, which is not a failure
        if (this.file !== f || this.paused || this.hidden || errorName(err) === 'AbortError') return;
        this.fallBack(SOURCE_NOTICES.playback);
      });
    }
  }
}

// ───────────────────────────── the course's audio, in one object for AudioEngine ─────────────────────────────

export interface CourseSoundtrackOptions {
  /** WorkletSupport.acid. Without it the built-in song is silent and the visuals follow the beat clock. */
  acidAvailable: boolean;
  env?: SourceEnv;
  onProcessorError?: () => void;
}

/** Exists only while Synesthesia Rapids is loaded; dispose() it on every exit, including a failed load. */
export class CourseSoundtrack {
  readonly reactive = new AudioReactive();
  /** Why the built-in song could not be created, if it could not. */
  readonly songError: unknown = null;
  private readonly sources: ExternalSources;
  private readonly acid: AcidSoundtrack | null = null;
  private readonly acidGain: GainNode;
  private readonly analysisSum: GainNode;
  private readonly analyser: AnalyserNode;
  private readonly mute: GainNode;
  private muted = false;
  private disposed = false;

  constructor(private readonly ctx: BaseAudioContext, musicBus: AudioNode, options: CourseSoundtrackOptions) {
    this.acidGain = ctx.createGain();
    this.analysisSum = ctx.createGain();
    this.mute = ctx.createGain();
    this.analyser = createMusicAnalyser(ctx);
    this.acidGain.connect(this.mute);
    this.acidGain.connect(this.analysisSum);
    this.analysisSum.connect(this.analyser);
    this.mute.connect(musicBus);
    if (options.acidAvailable) {
      try {
        this.acid = createAcidSoundtrack(ctx, this.acidGain);
        if (options.onProcessorError) {
          (this.acid.node as AudioWorkletNode).onprocessorerror = options.onProcessorError;
        }
      } catch (err) {
        this.songError = err; // AudioEngine reports it; this file never logs
      }
    }
    this.reactive.setAnalyser(this.analyser, ctx.sampleRate);
    this.sources = new ExternalSources(ctx, {
      audible: this.mute,
      analysis: this.analysisSum,
      setBuiltinAudible: (on) => this.acidGain.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.03),
      setAnalyser: (analyser) => this.reactive.setAnalyser(analyser ?? this.analyser, ctx.sampleRate),
    }, options.env);
  }

  get hasBuiltinSong(): boolean { return this.acid !== null; }
  get isMuted(): boolean { return this.muted; }
  get status(): Readonly<AudioSourceStatus> { return this.sources.status; }

  setState(state: MusicState): void { this.acid?.setState(state); }

  /** Once per rendered frame while the course is loaded. */
  sync(input: Readonly<SoundtrackSync>): void {
    if (!this.acid) return;
    // a suspended context has a frozen clock: syncing against it would only pile up param events
    if (this.ctx.state !== 'running') this.acid.invalidateSync();
    else this.acid.sync(input);
  }

  /** "Mute music": after the analysis tap, so the visuals keep reacting. */
  setMuted(muted: boolean): void {
    if (this.disposed || muted === this.muted) return;
    this.muted = muted;
    this.mute.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.015);
  }

  setPaused(paused: boolean): void {
    this.acid?.setHeld(paused);
    this.sources.setPaused(paused);
  }

  setHidden(hidden: boolean): void {
    this.sources.setHidden(hidden);
    if (!hidden) this.acid?.invalidateSync();
  }

  readReactive(dt: number, renderSimTime: number): ReactiveReading {
    return this.reactive.update(dt, renderSimTime, this.ctx.state === 'running');
  }

  loadFile(file: Blob): Promise<boolean> { return this.sources.loadFile(file); }
  useMicrophone(): Promise<boolean> { return this.sources.useMicrophone(); }
  useBuiltin(): void { this.sources.useBuiltin(); }
  /** Leaving the course: stop the microphone and drop the file. */
  releaseExternal(): void { this.sources.useBuiltin(); }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sources.dispose();
    this.reactive.setAnalyser(null);
    this.acid?.dispose();
    for (const node of [this.acidGain, this.analysisSum, this.analyser, this.mute]) node.disconnect();
  }
}

// ───────────────────────────── DOM helpers for the UI ─────────────────────────────

interface DropTarget {
  addEventListener(type: string, listener: (e: Event) => void): void;
  removeEventListener(type: string, listener: (e: Event) => void): void;
}

/** Drag-and-drop of an audio file. preventDefault on both events stops the browser opening the file. */
export function installAudioDrop(target: DropTarget, onFile: (file: File) => void): () => void {
  const over = (e: Event): void => e.preventDefault();
  const drop = (e: Event): void => {
    e.preventDefault();
    const files = (e as DragEvent).dataTransfer?.files;
    if (!files || files.length === 0) return;
    let chosen = files[0]!;
    for (let i = 0; i < files.length; i++) {
      if (isAudioFile(files[i]!)) {
        chosen = files[i]!;
        break;
      }
    }
    onFile(chosen); // a wrong type still goes through, so loadFile() can say why not
  };
  target.addEventListener('dragover', over);
  target.addEventListener('drop', drop);
  return () => {
    target.removeEventListener('dragover', over);
    target.removeEventListener('drop', drop);
  };
}

/** Open the file picker. Call synchronously from a click or key handler (never from a gamepad poll). */
export function pickAudioFile(doc: Document, onFile: (file: File) => void): void {
  const input = doc.createElement('input');
  input.type = 'file';
  input.accept = FILE_ACCEPT;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) onFile(file);
  };
  input.click();
}
