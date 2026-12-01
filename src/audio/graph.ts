import type { AudioMix } from '../core/types';
import { LIMITER_PARAMS, LIMITER_PROCESSOR } from './protocol';

/**
 * Master bus topology:
 *
 *  engineBus ─┬──────────────► gameGroup ─┐
 *  sfxBus ────┼──────────────► gameGroup  │            (gameGroup is what pause mutes)
 *             └► tunnelSend ► convolver ► reverbReturn ► gameGroup
 *  musicBus ► musicDuck ► musicPauseLP ► musicPause ───┤
 *  announcerBus ───────────────────────────────────────┤
 *  uiBus ──────────────────────────────────────────────┴► master ► limiter ► destination
 *
 *  The music-reactive course also feeds musicBus, through the nodes CourseSoundtrack (ExternalSources.ts) owns
 *  while it is selected: its song or the player's file, a mute gain after the analysis tap.
 */
export interface AudioGraph {
  readonly master: GainNode;
  readonly gameGroup: GainNode;
  readonly engineBus: GainNode;
  readonly sfxBus: GainNode;
  readonly musicBus: GainNode;
  readonly musicDuck: GainNode;
  readonly musicPauseLP: BiquadFilterNode;
  readonly musicPause: GainNode;
  readonly announcerBus: GainNode;
  readonly uiBus: GainNode;
  readonly tunnelSend: GainNode;
  readonly convolver: ConvolverNode;
  readonly reverbReturn: GainNode;
  /** The node feeding the destination (worklet limiter, or the fallback chain output). */
  readonly limiter: AudioNode;
  readonly hasWorkletLimiter: boolean;
  dispose(): void;
}

/** Fixed per-bus trims chosen so the default AudioMix sounds balanced. Tune by ear here. */
export const BUS_TRIM = { master: 1, engine: 1.5, sfx: 0.85, music: 1.4, announcer: 1.5, ui: 0.9 } as const;
export const DUCK_DB = -4;

/** The master limiter's own ceiling (sample peak). */
export const LIMITER_CEILING = LIMITER_PARAMS.find((p) => p.name === 'ceiling')!.def;
/**
 * The limiter ceiling while the music-reactive course's soundtrack is selected. The limiter bounds samples, not the
 * waveform between them, so at 0.97 a hard hit can rebuild above full scale (a race there measured a true peak of
 * 1.015). The lower ceiling is headroom for that, not a true-peak guarantee. Only this course uses it: a session
 * that never selects it never writes the param.
 */
export const ACID_LIMITER_CEILING = 0.92;

/** No effect on the fallback chain (no AudioWorklet), which has no ceiling to set. */
export function setLimiterCeiling(g: AudioGraph, ceiling: number, now: number): void {
  if (g.hasWorkletLimiter) (g.limiter as AudioWorkletNode).parameters.get('ceiling')?.setValueAtTime(ceiling, now);
}

/** Perceptual-ish slider -> gain curve (0 -> silent, 1 -> unity). */
export const volumeCurve = (v: number): number => {
  const x = v >= 0 ? (v <= 1 ? v : 1) : 0; // NaN and negatives -> 0
  return x * x;
};

export function applyMix(g: AudioGraph, mix: AudioMix, now: number): void {
  const set = (n: GainNode, v: number): void => { n.gain.cancelScheduledValues(now); n.gain.setTargetAtTime(v, now, 0.02); };
  set(g.master, BUS_TRIM.master * volumeCurve(mix.master));
  set(g.engineBus, BUS_TRIM.engine * volumeCurve(mix.engine));
  set(g.sfxBus, BUS_TRIM.sfx * volumeCurve(mix.sfx));
  set(g.musicBus, BUS_TRIM.music * volumeCurve(mix.music));
  set(g.announcerBus, BUS_TRIM.announcer * volumeCurve(mix.announcer));
  set(g.uiBus, BUS_TRIM.ui * volumeCurve(mix.sfx));
}

export function buildGraph(
  ctx: BaseAudioContext, mix: AudioMix, workletLimiter: boolean, watch?: (name: string, node: AudioNode) => void,
): AudioGraph {
  const gain = (v: number): GainNode => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const master = gain(0), gameGroup = gain(1), engineBus = gain(0), sfxBus = gain(0), musicBus = gain(0), musicDuck = gain(1);
  const musicPause = gain(1), announcerBus = gain(0), uiBus = gain(0), tunnelSend = gain(0), reverbReturn = gain(0.9);
  const musicPauseLP = ctx.createBiquadFilter();
  musicPauseLP.type = 'lowpass'; musicPauseLP.frequency.value = 20000; musicPauseLP.Q.value = 0.5;
  const convolver = ctx.createConvolver();
  convolver.normalize = false; // the IR is energy-normalised by its renderer

  engineBus.connect(gameGroup);
  sfxBus.connect(gameGroup);
  engineBus.connect(tunnelSend);
  sfxBus.connect(tunnelSend);
  tunnelSend.connect(convolver);
  convolver.connect(reverbReturn);
  reverbReturn.connect(gameGroup);
  gameGroup.connect(master);
  musicBus.connect(musicDuck);
  musicDuck.connect(musicPauseLP);
  musicPauseLP.connect(musicPause);
  musicPause.connect(master);
  announcerBus.connect(master);
  uiBus.connect(master);

  let limiter: AudioNode;
  let extra: AudioNode[] = [];
  if (workletLimiter) {
    const node = new AudioWorkletNode(ctx, LIMITER_PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    watch?.('limiter', node);
    master.connect(node);
    node.connect(ctx.destination);
    limiter = node;
  } else {
    // Fallback when AudioWorklet is unavailable: compressor + hard clip. Not a true brick-wall limiter.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -6; comp.knee.value = 0; comp.ratio.value = 20; comp.attack.value = 0.002; comp.release.value = 0.12;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(2049);
    for (let i = 0; i < curve.length; i++) { const x = (i / 1024) - 1; curve[i] = Math.max(-0.97, Math.min(0.97, x)); }
    shaper.curve = curve;
    master.connect(comp); comp.connect(shaper); shaper.connect(ctx.destination);
    limiter = shaper;
    extra = [comp, shaper];
  }

  const g: AudioGraph = {
    master, gameGroup, engineBus, sfxBus, musicBus, musicDuck, musicPauseLP, musicPause, announcerBus, uiBus,
    tunnelSend, convolver, reverbReturn, limiter, hasWorkletLimiter: workletLimiter,
    dispose() {
      for (const n of [engineBus, sfxBus, musicBus, musicDuck, musicPauseLP, musicPause, announcerBus, uiBus, tunnelSend,
        convolver, reverbReturn, gameGroup, master, limiter, ...extra]) { try { n.disconnect(); } catch { /* already gone */ } }
    },
  };
  // start at the targets immediately (no automation events, so later setTargetAtTime calls are unambiguous)
  master.gain.value = BUS_TRIM.master * volumeCurve(mix.master);
  engineBus.gain.value = BUS_TRIM.engine * volumeCurve(mix.engine);
  sfxBus.gain.value = BUS_TRIM.sfx * volumeCurve(mix.sfx);
  musicBus.gain.value = BUS_TRIM.music * volumeCurve(mix.music);
  announcerBus.gain.value = BUS_TRIM.announcer * volumeCurve(mix.announcer);
  uiBus.gain.value = BUS_TRIM.ui * volumeCurve(mix.sfx);
  return g;
}
