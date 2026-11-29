/**
 * OPT-IN browser text-to-speech announcer (Web Speech API). OFF by default: it never speaks unless
 * `speak()` is called.
 *
 * Honest limitations, so nobody is surprised:
 *  - `speechSynthesis` output goes straight to the OS/browser audio device. It CANNOT be routed
 *    through Web Audio, so none of the broadcast chain applies (no compression, no 180 ms slapback,
 *    no EQ, no AudioContext clock; the engine ducks the music for an *estimated* duration). Timing is approximate: engines start a few tens to a
 *    few hundred ms after `speak()` and the duration is unknown in advance (use `onEnd`).
 *  - The voice depends on the OS and browser (on Linux Chrome with only 'Google ...' voices a network voice is chosen: needs a connection and adds latency) (Windows/Edge: Microsoft voices, macOS: Alex/Daniel,
 *    Android/ChromeOS: Google voices; some Linux builds ship none). Pitch and rate are only hints.
 *  - It exists so an integrator or player can switch to it if the synthesised formant voice is judged
 *    unintelligible by ear. A real engine is usually MORE intelligible than a hand-rolled formant
 *    synthesiser, and LESS characterful and less controllable.
 */
import type { AnnouncerCue } from '../../core/types';

/** `ANNOUNCER_TEXT` rewritten the way a TTS engine reads it best (no ALL CAPS shouting, phonetic hints). */
export const SPEECH_TEXT: Readonly<Record<AnnouncerCue, string>> = {
  stormwake: 'Storm wake!',
  chooseCraft: 'Choose your craft!',
  outOfMind: "You're out of your mind!",
  three: 'Three!',
  two: 'Two!',
  one: 'One!',
  go: 'Go!',
  superStart: 'Super start!',
  overdrive: 'Overdrive!',
  checkpoint: 'Checkpoint!',
  megaAir: 'Mega air!',
  secretShortcut: 'Secret shortcut!',
  aegisSmash: 'Ee-jis smash!', // "aegis" = EE-jis
  finalLap: 'Final lap!',
  firstPlace: 'First place!',
  photoFinish: 'Photo finish!',
  newRecord: 'New track record!',
  raceOver: 'Race over!',
};

export interface SpeechAnnouncer {
  /** True when this browser exposes `speechSynthesis` (always true for a non-null announcer). */
  readonly available: boolean;
  /**
   * Say `cue` at `volume01` (0..1). Cancels anything still being spoken first. `onStart` fires when the
   * engine actually begins speaking, `onEnd` when it finishes, is cancelled or fails.
   */
  speak(cue: AnnouncerCue, volume01: number, onStart?: () => void, onEnd?: () => void): void;
  /** Silence whatever is being spoken or queued. */
  cancel(): void;
}

const MALE_HINTS = /\b(daniel|alex|fred|david|mark|james|george|guy|ryan|oliver|aaron|arthur|thomas|rishi|gordon|lee|male|brian|christopher|eric|roger|steffan)\b/i;
const FEMALE_HINTS = /\b(samantha|zira|hazel|susan|karen|moira|tessa|fiona|victoria|allison|ava|serena|kate|veena|jenny|aria|sonia|libby|female|catherine|linda|heather|nicky|joanna|emma|amy|sara)\b/i;

function pickVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const english = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  const pool = english.length ? english : [];
  const scored = pool.map((v) => {
    let score = 0;
    if (MALE_HINTS.test(v.name)) score += 4;
    if (FEMALE_HINTS.test(v.name)) score -= 5;
    if (/^en[-_]US$/i.test(v.lang)) score += 2;
    else if (/^en[-_](GB|AU)$/i.test(v.lang)) score += 1;
    if (v.localService) score += 1; // lower latency, works offline
    return { v, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.v ?? null;
}

export function createSpeechAnnouncer(): SpeechAnnouncer | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return null;
  const synth = window.speechSynthesis;
  // Chrome garbage-collects an utterance that nobody references and then never fires its events
  let live: SpeechSynthesisUtterance | null = null;

  return {
    available: true,

    speak(cue, volume01, onStart, onEnd) {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(SPEECH_TEXT[cue]);
      live = u;
      u.lang = 'en-US';
      u.rate = 1.15; // a little brisk: an announcer shouts, he does not read
      u.pitch = 0.8; // lower = more male / more booming where the engine honours it
      u.volume = Math.min(1, Math.max(0, volume01));
      // voices load asynchronously: pick at speak time, so a late `voiceschanged` is not missed
      const voice = pickVoice(synth.getVoices());
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      let ended = false;
      const finish = (): void => {
        // a cancelled utterance reports 'error'/'end' asynchronously, *after* its replacement has started:
        // only the currently live utterance may end the cue, or it would end the next one
        if (ended || live !== u) return;
        ended = true;
        live = null;
        onEnd?.();
      };
      u.onstart = (): void => { onStart?.(); };
      u.onend = finish;
      u.onerror = finish;
      synth.speak(u);
    },

    cancel() {
      live = null;
      synth.cancel();
    },
  };
}
