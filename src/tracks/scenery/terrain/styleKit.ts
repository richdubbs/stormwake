/** Shared helpers for the per-track terrain styles. */
import { smoothstep } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { TrackLayout } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { SkipRange } from './styleTypes';

/** Signed circular main-line distance in (-L/2, L/2]: lets ranges straddle the start line. */
export function circ(mainS: number, L: number): number {
  return mainS > L / 2 ? mainS - L : mainS;
}

/** Smooth 0..1 window: rises over [a0, a1], falls over [b0, b1]. */
export function window01(x: number, a0: number, a1: number, b0: number, b1: number): number {
  return smoothstep(a0, a1, x) * (1 - smoothstep(b0, b1, x));
}

/** Piecewise (smoothstep-eased) interpolation of [x, value] keys; holds the end values. */
export function keyed(keys: ReadonlyArray<readonly [number, number]>, x: number): number {
  if (x <= keys[0]![0]) return keys[0]![1];
  const last = keys[keys.length - 1]!;
  if (x >= last[0]) return last[1];
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1]![0] <= x) i++;
  const a = keys[i]!;
  const b = keys[i + 1]!;
  const t = smoothstep(0, 1, (x - a[0]) / (b[0] - a[0]));
  return a[1] + (b[1] - a[1]) * t;
}

/**
 * Wall gaps for every tunnel that belongs to a side branch and touches the branch end (cave mouths, penstock
 * nozzles, chutes): the generic wall of the branch it opens onto (the main line) is omitted around the mouth so
 * the sector module can cut its own opening into the cliff.
 */
export function mouthSkips(layout: TrackLayout, spline: TrackSpline): SkipRange[] {
  const out: SkipRange[] = [];
  const mainSample = createTrackSample();
  const bs = createTrackSample();
  layout.tunnels.forEach((t) => {
    if (t.branch === 0 || t.branch >= spline.branchCount) return;
    const info = spline.branchInfo(t.branch);
    const ends: Array<{ s: number; mainS: number }> = [];
    if (t.s0 < 30) ends.push({ s: 0, mainS: info.entryMainS });
    if (t.s1 > info.length - 30) ends.push({ s: info.length, mainS: info.exitMainS });
    for (const e of ends) {
      spline.sampleAt(t.branch, e.s, 0, bs);
      spline.sampleAt(0, e.mainS, 0, mainSample);
      const u = (bs.cx - mainSample.cx) * mainSample.rx + (bs.cz - mainSample.cz) * mainSample.rz;
      const side: -1 | 0 | 1 = Math.abs(u) < mainSample.halfWidth * 0.25 ? 0 : u < 0 ? -1 : 1;
      const reach = bs.halfWidth + 16;
      out.push({ branch: 0, s0: e.mainS - reach, s1: e.mainS + reach, side });
    }
  });
  return out;
}
