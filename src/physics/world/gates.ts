/** Timed gates (floodgate sluices, iris doors): open/closed cycle, eased openness and the open/close events. */
import { SONG_OFFSET_TICKS, TICKS_PER_BEAT, TICK_HZ, simTickAt } from '../../core/beatClock';
import { saturate, wrap } from '../../core/math';
import type { SimContext } from '../internal';
import { emit } from './common';
import type { BoxSet } from './poses';

export const GATE_EASE = 0.35; // s from fully closed to fully open
/** A gate at or above this openness lets boats through (and counts as "open" for events). */
export const GATE_PASSABLE = 0.5;
export const GATE_PHASE = 0.37; // per-index phase, as a share of the period

/**
 * Is the gate's window open at sim time `time`? Without `phaseBeats` the phase comes from the gate's list index (every
 * older course, unchanged). With it the window is locked to the song: it starts when the song beat
 * (core/beatClock.songBeatAt) reaches `phaseBeats` modulo the period, and lasts `openFraction` of the period. A 6.4 s
 * period is one four-bar phrase (16 beats), so phaseBeats 8 opens on the drop and shuts again on the next phrase break.
 * The decision is made on whole sim ticks, so accumulated float time cannot flip it on a bar line.
 */
export function gateIsOpenAt(
  period: number, openFraction: number, index: number, time: number, phaseBeats?: number,
): boolean {
  if (phaseBeats !== undefined) {
    const periodTicks = Math.max(1, Math.round(period * TICK_HZ));
    const into = wrap(simTickAt(time) - SONG_OFFSET_TICKS - Math.round(phaseBeats * TICKS_PER_BEAT), periodTicks);
    return into < openFraction * periodTicks;
  }
  const t = (time + index * period * GATE_PHASE) % period;
  return t < openFraction * period;
}

export function createGates(ctx: SimContext, set: BoxSet): (dt: number) => void {
  const defs = ctx.layout.gates;
  const n = defs.length;
  const open = ctx.world.gateOpen;
  const linear = new Float64Array(n); // un-eased openness
  const wasOpen = new Uint8Array(n);
  // A song-locked gate starts moving half an ease early, so the moment it is passable (openness 0.5) falls on the
  // edge of its window: it can be driven through exactly when the music says it is open.
  const lead = (i: number): number => (defs[i]!.phaseBeats === undefined ? 0 : GATE_EASE * 0.5);
  const wanted = (i: number): boolean => {
    const g = defs[i]!;
    return gateIsOpenAt(g.period, g.openFraction, i, ctx.time + lead(i), g.phaseBeats);
  };
  for (let i = 0; i < n; i++) {
    const v = wanted(i) ? 1 : 0;
    linear[i] = v;
    open[i] = v;
    wasOpen[i] = v;
  }

  return (dt) => {
    const step = dt / GATE_EASE;
    for (let i = 0; i < n; i++) {
      const target = wanted(i) ? 1 : 0;
      const d = target - linear[i]!;
      linear[i] = linear[i]! + (d > step ? step : d < -step ? -step : d);
      const t = saturate(linear[i]!);
      open[i] = t * t * (3 - 2 * t);
      const now = open[i]! >= GATE_PASSABLE ? 1 : 0;
      if (now !== wasOpen[i]) {
        wasOpen[i] = now;
        emit(ctx, 'gate', -1, now, set.x[i]!, set.y[i]! + set.height[i]! * 0.5, set.z[i]!, i);
      }
    }
  };
}
