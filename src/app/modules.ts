/**
 * The only place the app imports the tracks, boats and audio packages from.
 * TEMPORARY: tracks and boats point at ./standins until those branches are merged.
 */
export { getTrackLayout, buildTrackRuntime } from './standins/tracks';
export { createBoatVisual, BoatController } from './standins/boats';
export { createAudioSystem, type AudioSystem } from '../audio/AudioEngine';
