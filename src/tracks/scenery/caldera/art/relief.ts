/**
 * CALDERA ABYSS WALL RELIEF: what breaks up a long smooth face of rock. Bay after bay, a stepped bundle of basalt columns stands
 * proud of the face, a bed of broken slab juts out of it at its own height, fallen blocks break the waterline, and here and there
 * lava shows in a forked fissure sunk beside a buttress. Visual only: nothing reaches into the water a boat drives.
 * Build time only.
 */
import type { BuildContext, TrackFrame } from '../../kit/types';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import { blocksRoute, mainClearance } from '../clear';
import { wallAt } from '../geyserBay';
import { boulder, column } from './geo';
import type { LavaBatch, LavaRow } from './lava';
import { objectShadows, rock } from './materials';

/** A broken bed of rock: an irregular slab `len` along local x, `thick` high and `deep` through, no two faces square. */
export function brokenSlab(g: GeoBuilder, x: number, y: number, z: number, len: number, thick: number, deep: number, yaw: number, pitch: number, roll: number, rnd: () => number): void {
  const a = (): number => 0.72 + rnd() * 0.56;
  const h = len / 2;
  g.prism(xf(x, y, z, 1, 1, 1, yaw, pitch, roll), [
    -h, -thick * 0.42 * a(), -len * 0.08, -thick * 0.55 * a(), h * 0.95 * a(), -thick * 0.3, h * 0.82, thick * 0.34 * a(),
    len * (0.02 + rnd() * 0.2), thick * 0.55 * a(), -h * 0.86 * a(), thick * 0.34,
  ], deep);
}

export interface ReliefOptions {
  /** Mean length of a bay (m) on the richest preset. */
  every?: number;
  /** The tallest a buttress stands over the water (m). */
  top?: number;
  /** Where the lava fissures go, and in what share of the bays. */
  lava?: LavaBatch;
  fissures?: number;
  /** Leave a bay out (something else already stands there). */
  skip?: (s: number) => boolean;
}

export function wallRelief(ctx: BuildContext, branch: number, s0: number, s1: number, side: -1 | 1, rnd: () => number, o: ReliefOptions = {}): number {
  // (the lowest preset keeps its plain walls: it has no triangles to spare)
  if (ctx.quality === 'low') return 0;
  const lean = ctx.quality === 'medium';
  const grow = lean ? 1.8 : ctx.quality === 'high' ? 1.12 : 1;
  const top = o.top ?? 16;
  const f = {} as TrackFrame;
  const frame = (s: number, u: number): TrackFrame => ctx.frame(branch, s, u, 0, f);
  /** |u| of the wall's face at height h over the water, or -1 where no face stands there (open water, or far back). */
  const face = (s: number, h: number, hw: number): number => {
    const u = branch === 0 ? wallAt(ctx, s, side, h) : branchFace(ctx, branch, s, side, h, hw);
    if (u < 0 || u > hw + 10) return -1;
    // where a hidden route runs out into the main channel, what the terrain calls its face stands in open water: dressing set
    // there hung in the air (slabs and a forked thread of lava with nothing behind them)
    if (branch !== 0) {
      const p = frame(s, side * Math.max(hw, u));
      if (mainClearance(ctx.spline, p.x, p.z) < 1.5) return -1;
    }
    return Math.max(hw, u);
  };
  const clear = (x: number, y: number, z: number, r: number): boolean =>
    !blocksRoute(ctx, x, y + 1, z, r * 0.4) && (branch === 0 || mainClearance(ctx.spline, x, z) >= r);
  let bays = 0;
  for (let s = s0 + rnd() * 4; s < s1; s += (o.every ?? 13) * grow * (0.7 + rnd() * 0.6)) {
    if (o.skip?.(s)) continue;
    bays++;
    const q = { ...frame(s, 0) };
    const hw = q.halfWidth;
    const yaw = Math.atan2(-q.tz, q.tx);
    // ── a buttress: three shafts of unlike girth and height, the middle one the tallest ──
    const peak = top * (0.46 + rnd() * 0.54);
    const girth = 1.05 + rnd() * 0.75;
    let along = -girth * 1.5;
    for (let k = 0; k < (lean ? 2 : 3); k++) {
      const r = girth * (k === 1 ? 1 : 0.62 + rnd() * 0.3);
      along += k === 0 ? 0 : r * 1.45;
      const h = peak * (k === 1 ? 1 : 0.28 + rnd() * 0.5);
      const at = s + along;
      const back = face(at, h * 0.6, hw);
      if (back < 0) continue;
      // (well clear of the face: sunk to its middle in the rock a shaft shows as a flat slat of the same stone)
      const u = Math.max(hw + r * 0.68, back - r * 0.2);
      const foot = { ...frame(at, side * u) };
      if (!clear(foot.x, foot.y, foot.z, r)) continue;
      const g = rock(ctx, k === 1 && rnd() < 0.4 ? 'ash' : 'basalt', foot.x, foot.z, foot.y, objectShadows(ctx));
      const tx = (rnd() - 0.5) * 0.1;
      const tz = (rnd() - 0.5) * 0.1;
      const cut = h * (0.42 + rnd() * 0.24);
      const yawK = rnd() * 1.05;
      // two drums, the upper slimmer and set a little back: the shaft is jointed, never one pole
      column(g, foot.x, foot.y - 2.5, foot.z, r, cut + 2.5, Math.floor(rnd() * 4), yawK, tx, tz);
      if (h - cut > 1.2) column(g, foot.x + foot.rx * side * r * 0.22, foot.y + cut - 0.2, foot.z + foot.rz * side * r * 0.22, r * 0.84, h - cut + 0.2, Math.floor(rnd() * 4), yawK + 0.4, tx, tz);
    }
    // ── rough shelves jutting from the face, each at its own height: two or three flattened lumps of unlike size run together ──
    for (let k = 0; k < (lean ? 1 : 2); k++) {
      const at = s + girth * 2 + 1.5 + rnd() * 4 + k * 2.2;
      const y = k === 0 ? 2.2 + rnd() * top * 0.32 : top * (0.42 + rnd() * 0.44);
      const lumps = 2 + (rnd() < 0.5 ? 1 : 0);
      let run = 0;
      for (let n = 0; n < lumps; n++) {
        const rx = (1.5 + rnd() * 1.7) * (n === 0 ? 1.15 : 0.75);
        const ry = 0.42 + rnd() * 0.55;
        const rz = 1.1 + rnd() * 0.9;
        const so = at + run;
        run += rx * 1.15;
        const back = face(so, y, hw);
        if (back < 0) continue;
        const u = Math.max(y < 5 ? hw + rz * 0.72 : hw + 0.2, back + rz * 0.25 - 0.35 * n);
        const p = { ...frame(so, side * u) };
        if (y < 5 && !clear(p.x, p.y, p.z, rz)) continue;
        if (branch !== 0 && mainClearance(ctx.spline, p.x, p.z) < rz + 0.5) continue;
        if (branch === 0 && y >= 5 && blocksRoute(ctx, p.x, p.y + y, p.z, rz * 0.4)) continue;
        boulder(rock(ctx, 'basalt', p.x, p.z, p.y, objectShadows(ctx)), p.x, p.y + y + (rnd() - 0.5) * 0.7, p.z, rx, ry, rz, Math.floor(rnd() * 4), yaw + (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.24);
      }
    }
    // ── fallen blocks breaking the waterline ──
    for (let k = 0; k < (lean ? 1 : 2); k++) {
      const r = 0.5 + rnd() * rnd() * 1.2;
      const at = s - girth * 2 - 1 + k * (girth * 4 + 3) + (rnd() - 0.5) * 2;
      const p = { ...frame(at, side * (hw + r * 0.35 + rnd() * 0.4)) };
      if (clear(p.x, p.y, p.z, r)) boulder(rock(ctx, 'basalt', p.x, p.z, p.y, false), p.x, p.y - 0.15 + rnd() * 0.25, p.z, r * 1.25, r * (0.55 + rnd() * 0.5), r, Math.floor(rnd() * 4), rnd() * 6, (rnd() - 0.5) * 0.6);
    }
    // ── a forked fissure sunk beside the buttress ──
    // (the whole span of a fissure, trunk and forks, needs rock behind it)
    const crack = s - girth * 2.4 - 0.6;
    if (o.lava && rnd() < (o.fissures ?? 0.3) && [-5, -2.5, 0, 2.5, 5].every((d) => face(crack + d, top * 0.5, hw) >= 0)) {
      fissure(ctx, o.lava, branch, crack, side, 0.15, top * (0.4 + rnd() * 0.4), 0.34 + rnd() * 0.22, rnd, face);
    }
  }
  return bays;
}

/** |u| at which the terrain beside a hidden route reaches `h` metres over that route's water. */
function branchFace(ctx: BuildContext, branch: number, s: number, side: -1 | 1, h: number, hw: number): number {
  const f = ctx.frame(branch, s, 0, 0);
  const at = (u: number): number => ctx.ground.heightAt(f.cx + f.rx * side * u, f.cz + f.rz * side * u);
  let lo = Math.max(0.5, hw - 1);
  let hi = hw + 12;
  if (at(hi) < f.cy + h) return -1;
  if (at(lo) >= f.cy + h) return lo;
  for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2; if (at(mid) >= f.cy + h) hi = mid; else lo = mid; }
  return hi;
}

/**
 * A fissure of lava climbing a face from height `y0` to `y1`: a crooked trunk of uneven width that thins as it climbs, with two or
 * three forks leaving it, each its own way. It lies just proud of the face the terrain draws.
 */
function fissure(
  ctx: BuildContext, set: LavaBatch, branch: number, s: number, side: -1 | 1, y0: number, y1: number, width: number,
  rnd: () => number, face: (s: number, h: number, hw: number) => number,
): void {
  const f = {} as TrackFrame;
  /** A row of the ribbon at (distance, height), `w` half wide across the way it runs there (ds, dy). */
  const row = (at: number, y: number, ds: number, dy: number, w: number, heat: number): LavaRow => {
    const hw = ctx.frame(branch, at, 0, 0, f).halfWidth;
    const back = face(at, Math.max(0.2, y), hw);
    ctx.frame(branch, at, side * ((back < 0 ? hw + 4 : back) - 0.3), 0, f);
    const l = Math.hypot(f.tx, f.tz) || 1;
    const d = Math.hypot(ds, dy) || 1;
    return { x: f.x, y: f.y + y, z: f.z, sx: (f.tx / l) * (dy / d) * w, sy: (-ds / d) * w, sz: (f.tz / l) * (dy / d) * w, along: y * 1.6 + at, heat };
  };
  const steps = 8;
  const nodes: Array<{ s: number; y: number; w: number }> = [];
  let at = s;
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const y = y0 + (y1 - y0) * k + (i > 0 && i < steps ? (rnd() - 0.5) * 0.7 : 0);
    at += (rnd() - 0.5) * 1.5;
    nodes.push({ s: at, y, w: width * (1 - k * 0.72) * (0.55 + rnd() * 0.9) });
  }
  set.ribbon(nodes.map((p, i) => {
    const a = nodes[Math.max(0, i - 1)]!;
    const b = nodes[Math.min(steps, i + 1)]!;
    return row(p.s, p.y, b.s - a.s, b.y - a.y, p.w, 0.92 - (i / steps) * 0.3);
  }), 3, 2);
  const forks = 2 + (rnd() < 0.4 ? 1 : 0);
  for (let n = 0; n < forks; n++) {
    const from = nodes[1 + Math.floor(rnd() * (steps - 3))]!;
    const way = (n % 2 === 0 ? 1 : -1) * (0.7 + rnd() * 0.8);
    const path = [{ s: from.s, y: from.y }];
    const m = 3 + Math.floor(rnd() * 3);
    for (let i = 1; i <= m; i++) path.push({ s: path[i - 1]!.s + way * (0.4 + rnd() * 0.9), y: path[i - 1]!.y + 0.15 + rnd() * 1.1 });
    set.ribbon(path.map((p, i) => {
      const a = path[Math.max(0, i - 1)]!;
      const b = path[Math.min(m, i + 1)]!;
      return row(p.s, p.y, b.s - a.s, b.y - a.y, from.w * 0.65 * (1 - i / (m + 0.6)), 0.84 - (i / m) * 0.28);
    }), 3, 2);
  }
}
