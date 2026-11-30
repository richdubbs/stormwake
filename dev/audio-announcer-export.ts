/**
 * Dumps the 18 announcer cues (dry synthesis, mono 16-bit PCM WAV) so they can be fed to the ASR
 * intelligibility proxy `dev/audio-asr.py`. No file-system imports here (the project has no Node
 * typings): the caller supplies a `write(file, bytes)` function. The vitest suite does that when
 * `STORMWAKE_EXPORT_DIR` is set:
 *
 *   STORMWAKE_EXPORT_DIR=/tmp/claude-scratch/wav npx vitest run tests/audio-announcer.test.ts -t export
 *   python3 -I dev/audio-asr.py /tmp/claude-scratch/wav --rank
 *
 * Never commit the WAVs.
 */
import type { AnnouncerCue } from '../src/core/types';
import { renderAnnouncerCue } from '../src/audio/announcer/render';
import { ANNOUNCER_CUES } from '../src/audio/announcer/types';

/** Mono 16-bit PCM WAV bytes. */
export function encodeWav16(x: Float32Array, sampleRate: number): Uint8Array {
  const n = x.length;
  const bytes = new Uint8Array(44 + n * 2);
  const v = new DataView(bytes.buffer);
  const tag = (o: number, s: string): void => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(x[i]! * 32767))), true);
  return bytes;
}

export interface ExportedCue { cue: AnnouncerCue; file: string; seconds: number; peak: number }

/** Render every cue and hand `<cue>.wav` to `write`. */
export function exportAnnouncerWavs(write: (file: string, bytes: Uint8Array) => void, sampleRate = 48000): ExportedCue[] {
  return ANNOUNCER_CUES.map((cue) => {
    const x = renderAnnouncerCue(cue, sampleRate);
    let peak = 0;
    for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!));
    const file = `${cue}.wav`;
    write(file, encodeWav16(x, sampleRate));
    return { cue, file, seconds: x.length / sampleRate, peak };
  });
}
