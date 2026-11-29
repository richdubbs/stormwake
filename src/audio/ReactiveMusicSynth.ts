import type { MusicState } from '../core/types';

/**
 * Main-thread handle for the music AudioWorklet (`music-worklet.js`, processor `sw-music`).
 * PLACEHOLDER - being replaced by the music package.
 */
export interface ReactiveMusic {
  readonly node: AudioNode;
  /** Takes effect on the next bar line inside the worklet. */
  setState(state: MusicState): void;
  setLevel(level: number): void;
  dispose(): void;
}

export function createReactiveMusic(_ctx: BaseAudioContext, _destination: AudioNode): ReactiveMusic {
  throw new Error('ReactiveMusicSynth not implemented yet');
}
