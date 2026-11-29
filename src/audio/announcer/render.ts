/**
 * Offline renderer: phoneme script -> Klatt frames -> mono Float32Array. Pure and deterministic
 * (same inputs give bit-identical output), runs in Node and in the browser, no Web Audio.
 */
import type { AnnouncerCue } from '../../core/types';
import { Biquad, fadeEdges, normalizePeak } from '../dsp';
import { klattSynthesize } from './klatt';
import { compileSegments, type CompileOptions, type Compiled, type SegSpec } from './sequencer';
import { ANNOUNCER_SCRIPTS } from './scripts';

export interface RenderOptions extends CompileOptions {
  seed?: number;
  /** Peak-normalise to this value (default 0.9; 0 disables). */
  peak?: number;
}

/** Synthesise a segment list. Output is DC-free, edge-faded and (by default) peak-normalised. */
export function renderSegments(segs: readonly SegSpec[], sampleRate: number, opts: RenderOptions = {}): Float32Array {
  const c = compileSegments(segs, opts);
  return synthesizeCompiled(c, sampleRate, opts);
}

export function synthesizeCompiled(c: Compiled, sampleRate: number, opts: RenderOptions = {}): Float32Array {
  const raw = klattSynthesize(c.frames, c.nFrames, { sampleRate, frameSec: c.frameSec, seed: opts.seed ?? 1 });
  // drop the unused tail beyond totalMs
  const n = Math.min(raw.length, Math.round((c.totalMs / 1000) * sampleRate));
  const out = raw.slice(0, n);
  // DC removal: 2nd-order high-pass well below the voice, then explicit mean subtraction
  new Biquad().set('highpass', sampleRate, 45, 0.7071).run(out);
  let mean = 0;
  for (let i = 0; i < out.length; i++) mean += out[i]!;
  mean /= Math.max(1, out.length);
  for (let i = 0; i < out.length; i++) out[i]! -= mean;
  fadeEdges(out, sampleRate, 0.002, 0.012);
  const peak = opts.peak ?? 0.9;
  if (peak > 0) normalizePeak([out], peak);
  return out;
}

/** The announcer's dry voice for one cue: mono, peak 0.9, deterministic. */
export function renderAnnouncerCue(cue: AnnouncerCue, sampleRate: number): Float32Array {
  const script = ANNOUNCER_SCRIPTS[cue];
  if (!script) throw new Error(`unknown announcer cue "${cue}"`);
  return renderSegments(script, sampleRate);
}

/** Same, but also returns the compiled timeline (segment boundaries) for diagnostics and tests. */
export function renderAnnouncerCueDetailed(cue: AnnouncerCue, sampleRate: number, opts: RenderOptions = {}): { samples: Float32Array; compiled: Compiled } {
  const compiled = compileSegments(ANNOUNCER_SCRIPTS[cue], opts);
  return { samples: synthesizeCompiled(compiled, sampleRate, opts), compiled };
}
