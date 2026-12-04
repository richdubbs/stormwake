/**
 * Azure Sea-Arches: the coast's own trees. Aleppo pines (crooked trunk, an airy crown of ragged pads), stone pines
 * (a bare leaning trunk under a broad flat parasol), maquis shrubs and the clumps that hang under overhangs. Every part
 * goes into the Solaris painted material (worldPaint.ts, per-vertex palette), so the whole coast's planting is one draw
 * per chunk and takes the same mottled leaf shading as the town gardens.
 */
import { xf, type GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { lump } from './worldFlora';
import { P, paintAt, type PaintIndex } from './worldPaint';

const TAU = Math.PI * 2;
type Rnd = () => number;

/** Kit chunk anchor of the sector (seaArchesState routes all of it to one chunk). */
export const SEA_AX = -400;
export const SEA_AZ = -480;

const paint = (ctx: BuildContext, index: PaintIndex): GeoBuilder => paintAt(ctx, index, SEA_AX, SEA_AZ, false);
export const barkBuilder = (ctx: BuildContext): GeoBuilder => paint(ctx, P.bark);
/** Leaf builder for loose strips (vines, grass tufts): mostly maquis green, some olive and bright lime. */
export function leafBuilder(ctx: BuildContext, rnd: Rnd): GeoBuilder {
  const k = rnd();
  return paint(ctx, k < 0.5 ? P.leafMaquis : k < 0.8 ? P.leafOlive : P.leafLime);
}

/** A tapered limb from (x, y, z) to (x1, y1, z1). */
function limb(b: GeoBuilder, x: number, y: number, z: number, x1: number, y1: number, z1: number, r0: number, r1: number, sides = 5): void {
  const dx = x1 - x; const dy = y1 - y; const dz = z1 - z;
  const len = Math.hypot(dx, dy, dz) || 1;
  b.cyl(xf(x, y, z, 1, 1, 1, Math.atan2(dx, dz), Math.acos(Math.max(-1, Math.min(1, dy / len))), 0), r0, r1, len * 1.04, sides, 'none');
}

/** One foliage pad: a flattened ragged lump. */
function pad(b: GeoBuilder, x: number, y: number, z: number, r: number, flat: number, rnd: Rnd, lo = false): void {
  lump(b, x, y, z, r * (0.95 + rnd() * 0.3), r * flat, r * (0.85 + rnd() * 0.3), rnd, lo ? 3 : 4, lo ? 5 : 6, 0.46, rnd() * TAU, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3);
}

/** Aleppo pine along the unit-ish axis (dx, dy, dz): crooked trunk, a loose crown of pads, darker below, sunlit above. */
export function aleppoPine(
  ctx: BuildContext, x: number, y: number, z: number, h: number, dx: number, dy: number, dz: number, rnd: Rnd, far: boolean,
): void {
  const l = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / l; const uy = dy / l; const uz = dz / l;
  const bark = barkBuilder(ctx);
  const kink = h * 0.07;
  const mx = x + ux * h * 0.45 + (rnd() - 0.5) * kink; const my = y + uy * h * 0.45; const mz = z + uz * h * 0.45 + (rnd() - 0.5) * kink;
  // the upper trunk turns back up toward the light
  const tx = mx + ux * h * 0.28 + (rnd() - 0.5) * kink; const ty = my + h * 0.32; const tz = mz + uz * h * 0.28 + (rnd() - 0.5) * kink;
  const sides = ctx.q.density < 0.6 ? 3 : 5;
  limb(bark, x, y - 0.5, z, mx, my, mz, h * 0.042, h * 0.028, sides);
  limb(bark, mx, my, mz, tx, ty, tz, h * 0.028, h * 0.013, sides);
  const dark = paint(ctx, rnd() < 0.5 ? P.leafDark : P.leafMaquis);
  const light = paint(ctx, rnd() < 0.55 ? P.leafOlive : P.leafMaquis);
  const n = far ? 2 : 4;
  const turn = rnd() * TAU;
  for (let i = 0; i < n; i++) {
    const a = turn + (i / n) * TAU + (rnd() - 0.5) * 0.7;
    const k = 0.35 + (i / n) * 0.55;
    const out = h * (0.15 + rnd() * 0.1) * (far ? 0.8 : 1);
    const px = mx + (tx - mx) * k + Math.cos(a) * out; const py = my + (ty - my) * k + h * (0.02 + rnd() * 0.06); const pz = mz + (tz - mz) * k + Math.sin(a) * out;
    if (!far && i < 3) limb(bark, mx + (tx - mx) * k * 0.8, my + (ty - my) * k * 0.8, mz + (tz - mz) * k * 0.8, px, py, pz, h * 0.012, h * 0.006);
    pad(dark, px, py, pz, h * (far ? 0.19 : 0.15), 0.46, rnd, ctx.q.density < 0.6);
  }
  pad(light, tx, ty + h * 0.06, tz, h * (far ? 0.2 : 0.17), 0.55, rnd, ctx.q.density < 0.6);
  if (!far) pad(light, tx + (rnd() - 0.5) * h * 0.2, ty + h * 0.14, tz + (rnd() - 0.5) * h * 0.2, h * 0.1, 0.7, rnd);
}

/** Stone (umbrella) pine: bare curved trunk, forking limbs, a wide flat parasol of overlapping pads. */
export function stonePine(
  ctx: BuildContext, x: number, y: number, z: number, h: number, dx: number, _dy: number, dz: number, rnd: Rnd, far: boolean,
): void {
  const hl = Math.hypot(dx, dz) || 1;
  const bx = dx / hl; const bz = dz / hl;
  const lean = Math.min(0.5, hl) * h;
  const bark = barkBuilder(ctx);
  const mx = x + bx * lean * 0.45; const my = y + h * 0.4; const mz = z + bz * lean * 0.45;
  const tx = x + bx * lean * 0.7 + (rnd() - 0.5) * h * 0.08; const ty = y + h * 0.72; const tz = z + bz * lean * 0.7 + (rnd() - 0.5) * h * 0.08;
  const sides = ctx.q.density < 0.6 ? 3 : 5;
  limb(bark, x, y - 0.5, z, mx, my, mz, h * 0.05, h * 0.034, sides);
  limb(bark, mx, my, mz, tx, ty, tz, h * 0.034, h * 0.022, sides);
  const dark = paint(ctx, rnd() < 0.6 ? P.leafDark : P.leafMaquis);
  const light = paint(ctx, P.leafOlive);
  const n = far ? 3 : 5;
  const turn = rnd() * TAU;
  for (let i = 0; i < n; i++) {
    const a = turn + (i / n) * TAU + (rnd() - 0.5) * 0.5;
    const out = h * (0.22 + rnd() * 0.1);
    const px = tx + Math.cos(a) * out; const py = ty + h * (0.1 + rnd() * 0.05); const pz = tz + Math.sin(a) * out;
    if (!far) limb(bark, tx, ty - h * 0.03, tz, px, py - h * 0.02, pz, h * 0.016, h * 0.007);
    pad(i % 3 === 2 ? light : dark, px, py, pz, h * (far ? 0.24 : 0.19), 0.4, rnd, ctx.q.density < 0.6);
  }
  pad(light, tx, ty + h * 0.19, tz, h * 0.25, 0.44, rnd, ctx.q.density < 0.6);
}

/** A maquis shrub: two or three ragged clumps hugging the rock, now and then in bloom. */
export function maquis(ctx: BuildContext, x: number, y: number, z: number, r: number, rnd: Rnd, far: boolean): void {
  const k = rnd();
  const b = paint(ctx, k < 0.4 ? P.leafMaquis : k < 0.66 ? P.leafOlive : k < 0.88 ? P.leafDark : P.leafLime);
  pad(b, x, y + r * 0.3, z, r, 0.75, rnd, ctx.q.density < 0.6);
  if (far) return;
  const a = rnd() * TAU;
  pad(b, x + Math.cos(a) * r * 0.9, y + r * 0.12, z + Math.sin(a) * r * 0.9, r * 0.66, 0.7, rnd);
  if (rnd() < 0.14) pad(paint(ctx, P.bougain), x - Math.cos(a) * r * 0.5, y + r * 0.62, z - Math.sin(a) * r * 0.5, r * 0.44, 0.65, rnd);
}

/** The clump of a hanging garden: a loose trailing mass, longer than it is wide. */
export function hangingClump(ctx: BuildContext, x: number, y: number, z: number, r: number, rnd: Rnd): void {
  const b = paint(ctx, rnd() < 0.5 ? P.leafMaquis : P.leafDark);
  lump(b, x, y, z, r * 1.15, r * 0.9, r, rnd, 4, 6, 0.48, rnd() * TAU);
  lump(paint(ctx, P.leafOlive), x + (rnd() - 0.5) * r, y - r * 1.05, z + (rnd() - 0.5) * r, r * 0.55, r * 0.95, r * 0.5, rnd, 4, 5, 0.45, rnd() * TAU);
}
