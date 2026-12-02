/**
 * FROSTMAW FJORD prop helpers shared by the sector modules: where a wall stands, ice crystals and icicles, snow ledges, lamp
 * registration. Static things go through ctx.kit (merged); nothing here allocates per frame.
 */
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, LightSource } from '../kit/types';
import { TAU, groundY, mainFrame, slowPulse } from './kit';

export interface WallHit {
  x: number; y: number; z: number;
  /** Unit horizontal direction from the wall into the channel. */
  nx: number; nz: number;
  /** Yaw of the track at s (local -Z along the track). */
  yaw: number;
  /** Metres outside the channel edge. */
  d: number;
}

/** Where the wall of `side` stands `h` metres over the water at main distance s: null when the land never gets that high. */
export function wallPoint(ctx: BuildContext, s: number, side: 1 | -1, h: number, maxD = 60): WallHit | null {
  const f0 = mainFrame(ctx, s, 0, 0);
  for (let d = 0; d <= maxD; d += 0.75) {
    const f = mainFrame(ctx, s, side * (f0.halfWidth + d), 0);
    const g = ctx.ground.heightAt(f.x, f.z);
    if (g > -900 && g - f0.cy >= h) {
      return { x: f.x, y: f0.cy + h, z: f.z, nx: -side * f.rx, nz: -side * f.rz, yaw: f.yaw, d };
    }
  }
  return null;
}

/** A leaning faceted ice crystal: base (x, y, z), base radius r, length len, leaning toward (lx, lz) by `lean` radians. */
export function crystal(
  g: GeoBuilder, x: number, y: number, z: number, r: number, len: number, lx: number, lz: number, lean: number, seg = 5,
): void {
  g.cyl(xf(x, y, z, 1, 1, 1, Math.atan2(lx, lz), lean), r, r * 0.08, len, seg, 'bottom');
}

/** A hanging icicle: thick end at (x, y, z), tip `len` below. */
export function icicle(g: GeoBuilder, x: number, y: number, z: number, r: number, len: number, seg = 5): void {
  g.cyl(xf(x, y, z, 1, 1, 1, 0, Math.PI), r, r * 0.06, len, seg, 'bottom');
}

/** Register a lamp with the light pool. */
export function lamp(
  ctx: BuildContext, x: number, y: number, z: number, color: string, intensity: number, distance: number,
  rnd: () => number, extra: Partial<LightSource> = {},
): void {
  ctx.lights.add({ x, y, z, color, intensity, distance, pulse: slowPulse(0.08, rnd() * TAU), volumetric: 0, ...extra });
}

/** Height of the water at the main line near distance s (the course's water level there). */
export function waterAt(ctx: BuildContext, s: number): number {
  return mainFrame(ctx, s, 0, 0).cy;
}

/** Ground height beside the channel at (s, side) `d` metres outside the edge, or null where it is under water or steep. */
export function bankPoint(ctx: BuildContext, s: number, side: 1 | -1, d: number): { x: number; y: number; z: number; yaw: number; flat: boolean } {
  const f0 = mainFrame(ctx, s, 0, 0);
  const f = mainFrame(ctx, s, side * (f0.halfWidth + d), 0);
  const y = groundY(ctx, f.x, f.z, f0.cy);
  const f2 = mainFrame(ctx, s, side * (f0.halfWidth + d + 4), 0);
  const y2 = groundY(ctx, f2.x, f2.z, y);
  return { x: f.x, y, z: f.z, yaw: f.yaw, flat: y - f0.cy > 1 && Math.abs(y2 - y) < 2.2 };
}
