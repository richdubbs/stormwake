import type { MusicState } from '../core/types';
import { MUSIC_PROCESSOR, MUSIC_STATE_CODE } from './protocol';

/**
 * Main-thread handle for the music AudioWorklet (`music-worklet.js`, processor `sw-music`).
 * All music (sequencer, drums, bass, pads, lead, FX) is synthesised inside the worklet; this wrapper
 * only writes two k-rate params. No allocation after construction.
 */
export interface ReactiveMusic {
  readonly node: AudioNode;
  /** Takes effect on the next bar line inside the worklet. */
  setState(state: MusicState): void;
  setLevel(level: number): void;
  dispose(): void;
}

/** Seed for the worklet's private PRNG (noise, voice phases). Fixed so every run sounds the same. */
const MUSIC_SEED = 1;

/** The worklet module must already be loaded (`audioWorklet.addModule`); see `workletLoader.ts`. */
export function createReactiveMusic(ctx: BaseAudioContext, destination: AudioNode): ReactiveMusic {
  const node = new AudioWorkletNode(ctx, MUSIC_PROCESSOR, {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { seed: MUSIC_SEED },
  });
  const stateParam = node.parameters.get('state');
  const levelParam = node.parameters.get('level');
  if (!stateParam || !levelParam) {
    node.disconnect();
    throw new Error('sw-music worklet is missing its state/level params (protocol drift)');
  }
  node.onprocessorerror = () => console.warn('[audio] music worklet processor error');
  node.connect(destination);

  // The params' defaults are the worklet's initial values: state 0 (off), level 1.
  let state: MusicState = 'off';
  let level = 1;
  let disposed = false;

  return {
    node,
    setState(next: MusicState): void {
      if (disposed || next === state) return;
      state = next;
      stateParam.setValueAtTime(MUSIC_STATE_CODE[next], ctx.currentTime);
    },
    setLevel(next: number): void {
      if (disposed) return;
      const v = next >= 1 ? 1 : next > 0 ? next : 0; // also maps NaN to 0
      if (v === level) return;
      level = v;
      levelParam.setValueAtTime(v, ctx.currentTime);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      node.onprocessorerror = null;
      node.disconnect();
    },
  };
}
