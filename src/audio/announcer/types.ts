import type { AnnouncerCue } from '../../core/types';

/** Every cue the game can ask for, with the exact words the voice must say. */
export const ANNOUNCER_TEXT: Record<AnnouncerCue, string> = {
  stormwake: 'STORMWAKE!',
  chooseCraft: 'CHOOSE YOUR CRAFT!',
  outOfMind: "YOU'RE OUT OF YOUR MIND!",
  three: 'THREE!',
  two: 'TWO!',
  one: 'ONE!',
  go: 'GO!',
  superStart: 'SUPER START!',
  overdrive: 'OVERDRIVE!',
  checkpoint: 'CHECKPOINT!',
  megaAir: 'MEGA AIR!',
  secretShortcut: 'SECRET SHORTCUT!',
  aegisSmash: 'AEGIS SMASH!',
  finalLap: 'FINAL LAP!',
  firstPlace: 'FIRST PLACE!',
  photoFinish: 'PHOTO FINISH!',
  newRecord: 'NEW TRACK RECORD!',
  raceOver: 'RACE OVER!',
};

export const ANNOUNCER_CUES = Object.keys(ANNOUNCER_TEXT) as AnnouncerCue[];

/**
 * A prepared announcer voice bound to one AudioContext. Dry synthesis is pre-rendered once; playing a
 * cue is one AudioBufferSourceNode into a persistent broadcast chain (compressor, presence EQ,
 * 180 ms slapback) that feeds `out`.
 */
export interface AnnouncerVoice {
  /** Render all cues (in small slices, awaiting between slices) and build the buffers. */
  prepare(onProgress?: (done: number, total: number) => void): Promise<void>;
  /** Start `cue` at audio-clock time `when` (default now). Returns its duration in seconds (dry + slapback tail not included). */
  play(cue: AnnouncerCue, when?: number): number;
  /** Cut whatever is playing (short fade). */
  stop(fadeSec?: number): void;
  /** Dry duration of a cue in seconds (0 before prepare()). */
  duration(cue: AnnouncerCue): number;
  dispose(): void;
}
