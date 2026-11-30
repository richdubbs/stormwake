/** Shared helpers for the per-track terrain styles. */
import { smoothstep } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { TrackLayout, WallKind } from '../../../core/types';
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

/**
 * An alt line that leaves the main channel sideways through an 'open' stretch of the main wall (the Ironvale inside lane and
 * Anvil Bend flume). Over [s0, s1] of the main line (side `side`) and [a0, a1] of the alt (its wall `altSide` faces the main
 * line) the two walls become one submerged sill, so the channels join: the bed eases from either floor to the other.
 */
export interface AltMouth {
  /** Main-line side the alt lies on. */
  side: -1 | 1;
  s0: number; s1: number;
  branch: number;
  altSide: -1 | 1;
  a0: number; a1: number;
  /** The alt's stations beside the mouth, every ~2 m: its distance `a`, the nearest main distance `m` and the edge-to-edge gap. */
  rows: Array<{ a: number; m: number; gap: number; mainDepth: number; altDepth: number; mainWall: WallKind; altWall: WallKind; altHw: number }>;
}

/** The mouth row nearest to alt distance `a` (or main distance `m` when `byMain`). */
export function mouthRow(k: AltMouth, v: number, byMain: boolean): AltMouth['rows'][number] {
  const rows = k.rows;
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((byMain ? rows[mid]!.m : rows[mid]!.a) < v) lo = mid + 1; else hi = mid;
  }
  const b = rows[lo]!;
  const a = rows[Math.max(0, lo - 1)]!;
  return Math.abs((byMain ? a.m : a.a) - v) < Math.abs((byMain ? b.m : b.a) - v) ? a : b;
}

export function altMouths(spline: TrackSpline): AltMouth[] {
  const out: AltMouth[] = [];
  const mainLen = spline.mainLength;
  const ms = createTrackSample();
  const as = createTrackSample();
  const wrapM = (m: number): number => ((m % mainLen) + mainLen) % mainLen;
  for (let b = 1; b < spline.branchCount; b++) {
    const info = spline.branchInfo(b);
    if (info.kind !== 'alt') continue;
    const entry = info.entryMainS;
    // contiguous 'open' main stretch closest to the alt's entry
    let best: { s0: number; s1: number; d: number } | null = null;
    let cur: { s0: number; s1: number } | null = null;
    const flush = (): void => {
      if (!cur) return;
      const d = entry >= cur.s0 && entry <= cur.s1 ? 0 : Math.min(Math.abs(entry - cur.s0), Math.abs(entry - cur.s1));
      if (!best || d < best.d) best = { s0: cur.s0, s1: cur.s1, d };
      cur = null;
    };
    for (let m = entry - 250; m <= entry + 450; m += 1) {
      spline.sampleAt(0, wrapM(m), 0, ms);
      if (ms.wall === 'open') { if (!cur) cur = { s0: m, s1: m }; else cur.s1 = m; } else flush();
    }
    flush();
    const o = best as { s0: number; s1: number; d: number } | null;
    if (!o || o.d > 60) continue;
    // which side, and which of the alt's walls faces the main line
    spline.sampleAt(0, wrapM(entry), 0, ms);
    spline.sampleAt(b, 0, 0, as);
    const u = (as.cx - ms.cx) * ms.rx + (as.cz - ms.cz) * ms.rz;
    const side: -1 | 1 = u < 0 ? -1 : 1;
    const back = (ms.cx - as.cx) * as.rx + (ms.cz - as.cz) * as.rz;
    const altSide: -1 | 1 = back < 0 ? -1 : 1;
    // the alt's own stretch that runs beside the open stretch: its nearest main row lies inside it and within 28 m of the edge
    const rows: AltMouth['rows'] = [];
    for (let a = 0; a <= info.length; a += 2) {
      spline.sampleAt(b, a, 0, as);
      let bestD = Infinity;
      let bestM = 0;
      let bestHw = 0;
      let bestDepth = 0;
      let bestWall: WallKind = 'open';
      for (let m = o.s0 - 120; m <= o.s1 + 120; m += 3) {
        spline.sampleAt(0, wrapM(m), 0, ms);
        const d = Math.hypot(ms.cx - as.cx, ms.cz - as.cz);
        if (d < bestD) { bestD = d; bestM = m; bestHw = ms.halfWidth; bestDepth = ms.depth; bestWall = ms.wall; }
      }
      // refine the nearest main distance (the coarse scan is 3 m apart; the mouth ends must sit on the alt's head exactly)
      for (let m = bestM - 3; m <= bestM + 3; m += 0.25) {
        spline.sampleAt(0, wrapM(m), 0, ms);
        const d = Math.hypot(ms.cx - as.cx, ms.cz - as.cz);
        if (d < bestD) { bestD = d; bestM = m; bestHw = ms.halfWidth; bestDepth = ms.depth; bestWall = ms.wall; }
      }
      const inside = bestM >= o.s0 - 6 && bestM <= o.s1 + 6 && bestD < bestHw + 28;
      if (!inside) { if (rows.length > 0) break; continue; }
      rows.push({ a, m: bestM, gap: Math.max(1.5, bestD - bestHw - as.halfWidth), mainDepth: bestDepth, altDepth: as.depth, mainWall: bestWall, altWall: as.wall, altHw: as.halfWidth });
    }
    if (rows.length < 2) continue;
    const first = rows[0]!;
    const last = rows[rows.length - 1]!;
    out.push({
      side, s0: Math.max(o.s0, first.m), s1: Math.min(o.s1, last.m), branch: b, altSide, a0: first.a, a1: last.a, rows,
    });
  }
  return out;
}
