/** Timed gates (floodgate sluices): open/closed cycle, eased openness and the open/close events. */
import { saturate } from '../../core/math';
import type { SimContext } from '../internal';
import { emit } from './common';
import type { BoxSet } from './poses';

export const GATE_EASE = 0.35; // s from fully closed to fully open
/** A gate at or above this openness lets boats through (and counts as "open" for events). */
export const GATE_PASSABLE = 0.5;
export const GATE_PHASE = 0.37; // per-index phase, as a share of the period

export function gateIsOpenAt(period: number, openFraction: number, index: number, time: number): boolean {
  const t = (time + index * period * GATE_PHASE) % period;
  return t < openFraction * period;
}

export function createGates(ctx: SimContext, set: BoxSet): (dt: number) => void {
  const defs = ctx.layout.gates;
  const n = defs.length;
  const open = ctx.world.gateOpen;
  const linear = new Float64Array(n); // un-eased openness
  const wasOpen = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const g = defs[i]!;
    const v = gateIsOpenAt(g.period, g.openFraction, i, ctx.time) ? 1 : 0;
    linear[i] = v;
    open[i] = v;
    wasOpen[i] = v;
  }

  return (dt) => {
    const step = dt / GATE_EASE;
    for (let i = 0; i < n; i++) {
      const g = defs[i]!;
      const target = gateIsOpenAt(g.period, g.openFraction, i, ctx.time) ? 1 : 0;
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
