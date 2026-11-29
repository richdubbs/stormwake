/**
 * Broadcast announcer playback: pre-renders the 18 formant-synthesised cues once (in slices, never a
 * long main-thread task) and plays them through ONE persistent processing chain:
 *
 *   per-cue source -> per-cue fade gain -> input
 *     -> high-pass 90 Hz -> presence peak +4 dB @ 2.7 kHz -> low shelf +3 dB @ 150 Hz
 *     -> DynamicsCompressor (aggressive broadcast: -26 dB, knee 6, 10:1, 3 ms / 120 ms)
 *     -> mild tanh saturation (WaveShaper, curve built once) -> trim -> out
 *   saturation output -> 180 ms slapback delay (feedback 0.2 through a 3 kHz low-pass, wet 0.13) -> out
 *
 * Works on any BaseAudioContext, including OfflineAudioContext. Uses only the context clock.
 *
 * Levels were chosen with the ASR proxy in dev/audio-asr.py in mind: the 180 ms echo and the
 * saturation cost recognition accuracy (a recogniser is far less forgiving than a person, but the
 * echo of a long vowel does land on the next consonant), so the wet level is 0.13 and the saturation
 * drive 1.15 rather than louder values. Both are options.
 * Music ducking (-4 dB while the announcer speaks, spec 9.3) is the mixer's job (see audio/graph.ts):
 * `play()` returns the dry duration; the 180 ms slapback adds roughly another half second of tail.
 */
import type { AnnouncerCue } from '../../core/types';
import { ANNOUNCER_CUES, ANNOUNCER_TEXT, type AnnouncerVoice } from './types';
import { renderAnnouncerCue } from './render';

/** Slapback delay time, seconds (spec 9.3: 180 ms). */
export const ANNOUNCER_SLAPBACK_SEC = 0.18;

export interface AnnouncerChainOptions {
  /** Slapback level relative to the dry voice (default 0.13: independent ASR runs showed the echo is what costs the most recognition; 0 removes it). */
  slapbackWet?: number;
  /** Slapback feedback (default 0.2). */
  slapbackFeedback?: number;
  /** tanh saturation drive after the compressor (default 1.15; 0.1 is nearly clean). */
  saturation?: number;
}

/** Resolve on the next macrotask (MessageChannel is not throttled in background tabs; falls back to setTimeout). */
function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel !== 'undefined') {
      const ch = new MessageChannel();
      ch.port1.onmessage = (): void => { ch.port1.onmessage = null; ch.port1.close(); resolve(); };
      ch.port2.postMessage(0);
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/** Render the short cues first: the cold first render pays the JIT warm-up, so keep that slice small. */
const PREPARE_ORDER: readonly AnnouncerCue[] = [...ANNOUNCER_CUES].sort(
  (a, b) => ANNOUNCER_TEXT[a].length - ANNOUNCER_TEXT[b].length,
);

/** Odd-symmetric soft saturation curve (slope drive/tanh(drive) at the origin, i.e. about +3 dB for small signals at the default drive), |y| <= 1. Built once. */
function makeSaturationCurve(n = 2048, drive = 1.4): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(drive * x) / norm;
  }
  return curve;
}

interface Playing {
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Context time at which the cue ends (dry). */
  end: number;
  /** A fade-out is already scheduled: do not re-arm it (re-arming steps the gain back up to 1). */
  fading?: boolean;
}

export function createAnnouncerVoice(ctx: BaseAudioContext, out: AudioNode, options: AnnouncerChainOptions = {}): AnnouncerVoice {
  // ───────────── persistent chain ─────────────
  const input = ctx.createGain();
  input.gain.value = 1;

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 90;
  hp.Q.value = 0.7071;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 2700;
  presence.Q.value = 0.9;
  presence.gain.value = 4;

  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 150;
  lowShelf.gain.value = 3;

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -26;
  comp.knee.value = 6;
  comp.ratio.value = 10;
  comp.attack.value = 0.003;
  comp.release.value = 0.12;

  const shaper = ctx.createWaveShaper();
  shaper.curve = makeSaturationCurve(2048, options.saturation ?? 1.15);
  shaper.oversample = '2x';

  // output trim keeps dry + slapback comfortably below full scale
  const trim = ctx.createGain();
  trim.gain.value = 1.0;

  input.connect(hp);
  hp.connect(presence);
  presence.connect(lowShelf);
  lowShelf.connect(comp);
  comp.connect(shaper);
  shaper.connect(trim);
  trim.connect(out);

  // 180 ms slapback: tap after saturation, feedback loop contains the delay (required) and a 3 kHz low-pass
  const delay = ctx.createDelay(0.5);
  delay.delayTime.value = ANNOUNCER_SLAPBACK_SEC;
  const echoLp = ctx.createBiquadFilter();
  echoLp.type = 'lowpass';
  echoLp.frequency.value = 3000;
  echoLp.Q.value = 0.7071;
  const feedback = ctx.createGain();
  feedback.gain.value = options.slapbackFeedback ?? 0.2;
  const wet = ctx.createGain();
  wet.gain.value = options.slapbackWet ?? 0.13;
  shaper.connect(delay);
  delay.connect(echoLp);
  echoLp.connect(feedback);
  feedback.connect(delay);
  echoLp.connect(wet);
  wet.connect(trim);

  // ───────────── state ─────────────
  const buffers = new Map<AnnouncerCue, AudioBuffer>();
  let current: Playing | null = null;
  /** Every cue that has been started and has not ended yet (a cut cue keeps fading for a few ms). */
  const live = new Set<Playing>();
  let disposed = false;
  let preparing: Promise<void> | null = null;

  const release = (p: Playing): void => {
    try { p.src.disconnect(); } catch { /* already disconnected */ }
    try { p.gain.disconnect(); } catch { /* already disconnected */ }
    live.delete(p);
    if (current === p) current = null;
  };

  /** Fade a playing cue out starting at `t` over `fade` seconds, then stop it. */
  const fadeOut = (p: Playing, t: number, fade: number): void => {
    if (p.fading) return;
    p.fading = true;
    const g = p.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(1, t);
    g.linearRampToValueAtTime(0, t + fade);
    try { p.src.stop(t + fade + 0.005); } catch { /* not started or already stopped */ }
    p.end = Math.min(p.end, t + fade);
  };

  const doPrepare = async (onProgress?: (done: number, total: number) => void): Promise<void> => {
    const total = ANNOUNCER_CUES.length;
    let done = 0;
    await yieldToMain(); // never start the first render inside the caller's task
    for (const cue of PREPARE_ORDER) {
      if (disposed) return;
      if (!buffers.has(cue)) {
        const samples = renderAnnouncerCue(cue, ctx.sampleRate);
        const buf = ctx.createBuffer(1, samples.length, ctx.sampleRate);
        buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
        buffers.set(cue, buf);
      }
      done++;
      onProgress?.(done, total);
      await yieldToMain(); // one cue per macrotask keeps every slice well under a frame
    }
  };

  return {
    prepare(onProgress) {
      if (disposed) return Promise.resolve();
      preparing ??= doPrepare(onProgress).finally(() => { preparing = null; });
      return preparing;
    },

    play(cue, when) {
      const buf = buffers.get(cue);
      if (!buf || disposed) return 0;
      const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
      // a broadcaster does not talk over himself: cut whatever is still sounding at `t`
      if (current && current.end > t) fadeOut(current, t, 0.04);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      src.connect(gain);
      gain.connect(input);
      const p: Playing = { src, gain, end: t + buf.duration };
      current = p;
      live.add(p);
      src.onended = (): void => release(p);
      src.start(t);
      return buf.duration;
    },

    stop(fadeSec = 0.05) {
      const p = current;
      if (!p) return;
      const now = ctx.currentTime;
      if (fadeSec <= 0) {
        try { p.src.stop(now); } catch { /* not started */ }
        release(p);
        return;
      }
      fadeOut(p, now, fadeSec);
    },

    duration(cue) {
      return buffers.get(cue)?.duration ?? 0;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const p of [...live]) {
        try { p.src.stop(); } catch { /* not started */ }
        release(p);
      }
      for (const n of [input, hp, presence, lowShelf, comp, shaper, trim, delay, echoLp, feedback, wet]) {
        try { n.disconnect(); } catch { /* already disconnected */ }
      }
      buffers.clear();
    },
  };
}
