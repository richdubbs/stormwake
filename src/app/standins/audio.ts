/** TEMPORARY stand-in for the audio package: silent. */
import type { IAudioSystem } from '../../core/contracts';
import type { EventBus } from '../../core/EventBus';
import type { AudioMix } from '../../core/types';

export function createAudioSystem(_bus: EventBus, _mix: AudioMix): IAudioSystem {
  return {
    ready: false,
    unlock: () => Promise.resolve(),
    update() {},
    setMusic() {},
    announce() {},
    uiSound() {},
    setVolumes() {},
    setPaused() {},
    dispose() {},
  };
}
