/**
 * Broadcast-compressed stadium announcer (spec 9.3, file-tree parity). The implementation lives in
 * `./announcer/*`; import from here.
 *
 *  - `createAnnouncerVoice(ctx, out)`: pre-rendered formant voice through the persistent broadcast chain.
 *  - `renderAnnouncerCue(cue, sampleRate)`: the dry synthesis (pure, deterministic, Node + browser).
 *  - `createSpeechAnnouncer()`: opt-in `speechSynthesis` fallback (off by default, not routable through Web Audio).
 */
export { createAnnouncerVoice, ANNOUNCER_SLAPBACK_SEC, type AnnouncerChainOptions } from './announcer/AnnouncerVoice';
export { renderAnnouncerCue } from './announcer/render';
export { createSpeechAnnouncer, SPEECH_TEXT, type SpeechAnnouncer } from './announcer/speech';
export { ANNOUNCER_TEXT, ANNOUNCER_CUES, type AnnouncerVoice } from './announcer/types';
export type { AnnouncerCue } from '../core/types';
