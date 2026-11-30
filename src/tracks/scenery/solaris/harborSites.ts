/**
 * Placement helpers for the harbor: probe the generic terrain (ctx.ground) beside the channel to find the cliff rim,
 * the plateau height and flat footings, and build local frames on the banks.
 */
import type { BuildContext } from '../kit/types';
import { LFrame } from './harborGeo';

export interface Bank {
  s: number;
  side: 1 | -1;
  /** Half width of the channel at s and water height there. */
  hw: number;
  y: number;
  /** Typical height of the clifftop plateau behind the rim (absolute y) and the distance of the rim from the channel edge. */
  plateau: number;
  rimD: number;
  /** True when the plateau is flat (variation <= 3 m over d 18..34). */
  flat: boolean;
}

/** World position of (s, side * (hw + d)). */
export function bankPoint(ctx: BuildContext, s: number, side: number, d: number): { x: number; z: number; yaw: number; hw: number; y: number } {
  const f = ctx.frame(0, s, 0, 0);
  const p = ctx.frame(0, s, side * (f.halfWidth + d), 0);
  return { x: p.x, z: p.z, yaw: f.yaw, hw: f.halfWidth, y: f.y };
}

export function probeBank(ctx: BuildContext, s: number, side: 1 | -1): Bank {
  const f = ctx.frame(0, s, 0, 0);
  const hw = f.halfWidth;
  const hs: number[] = [];
  for (let d = 0; d <= 60; d++) {
    const p = ctx.frame(0, s, side * (hw + d), 0);
    hs.push(ctx.ground.heightAt(p.x, p.z));
  }
  const mid = hs.slice(18, 35);
  const sorted = [...mid].sort((a, b) => a - b);
  const plateau = sorted[Math.floor(sorted.length / 2)]!;
  let rimD = 0;
  for (let d = 0; d <= 60; d++) {
    if (hs[d]! >= plateau - 2.5) { rimD = d; break; }
  }
  return { s, side, hw, y: f.y, plateau, rimD, flat: sorted[sorted.length - 1]! - sorted[0]! <= 3.0 };
}

export interface Footing { top: number; bottom: number; mean: number }

/** Highest / lowest / mean generic-terrain height over a (2r x 2r) stencil around (x, z). */
export function footing(ctx: BuildContext, x: number, z: number, r: number): Footing {
  let top = -Infinity;
  let bottom = Infinity;
  let sum = 0;
  let n = 0;
  for (let i = -2; i <= 2; i++) {
    for (let k = -2; k <= 2; k++) {
      const h = ctx.ground.heightAt(x + (i * r) / 2, z + (k * r) / 2);
      if (h < -500) continue;
      top = Math.max(top, h);
      bottom = Math.min(bottom, h);
      sum += h;
      n++;
    }
  }
  if (n === 0) return { top: 0, bottom: 0, mean: 0 };
  return { top, bottom, mean: sum / n };
}

/**
 * Frame on a bank at distance d beyond the channel edge, lifted to height y (absolute). `facing` 'channel' turns local +Z
 * toward the channel centre (jibs point over the water), 'along' keeps local -Z downstream (+X = right of travel).
 */
export function bankFrame(
  ctx: BuildContext, s: number, side: number, d: number, y: number, facing: 'channel' | 'along' = 'channel',
): LFrame {
  const b = bankPoint(ctx, s, side, d);
  const yaw = facing === 'channel' ? b.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2) : b.yaw;
  return new LFrame(b.x, y, b.z, yaw);
}

export interface Site { d: number; fp: Footing; x: number; z: number }

/**
 * First distance d in [dMin, dMax] (step 1.5 m beyond the channel edge at s) whose footprint of half size r is flat
 * (variation <= maxVar) and stands well above the water. Falls back to the flattest candidate, or null.
 */
export function findSite(
  ctx: BuildContext, s: number, side: number, dMin: number, dMax: number, r: number, maxVar = 2.2, minAbove = 6, maxAbove = 32,
): Site | null {
  let best: Site | null = null;
  let bestVar = Infinity;
  const f = ctx.frame(0, s, 0, 0);
  for (let d = dMin; d <= dMax; d += 1.5) {
    const p = bankPoint(ctx, s, side, d);
    const fp = footing(ctx, p.x, p.z, r);
    if (fp.bottom < f.y + minAbove - 1 || fp.top > f.y + maxAbove) continue;
    const v = fp.top - fp.bottom;
    if (v <= maxVar) return { d, fp, x: p.x, z: p.z };
    if (v < bestVar) { bestVar = v; best = { d, fp, x: p.x, z: p.z }; }
  }
  return bestVar <= maxVar * 2.5 ? best : null;
}
