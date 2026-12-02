/**
 * The cathedral fjord (Shelf Climb, Blue Gorge, Calving Glacier, Terrace Steps, and the Meltwater Cascade's cliffs): translucent
 * blue ice built as geometry and material tricks on top of the terrain's glossy ice faces.
 *
 *  - Crystal fins and buttresses (faceted spires of the fractured ice material, an 8-cell worley in the shader) leaning out of the
 *    walls, big ones high up the face, small ones near the water.
 *  - Voronoi fracture networks laid on the wall as thin glowing lines: a handful of seeds per patch, the bisector of every pair
 *    clipped to its cell (exact Voronoi edges, computed at build time), steady and faint.
 *  - Snow ledges with hanging icicles (some tips glow cyan and light the water below).
 * Everything is static kit geometry: no per-frame work, nothing that can flicker.
 */
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, SceneryModule } from '../kit/types';
import { FROST_CATASTROPHE } from '../../layouts/frostmaw/landmarks';
import { PAL, shared } from './kit';
import { crystal, icicle, lamp, wallPoint } from './props';

/** Stretches of the loop this module dresses (main-line s). */
export const FJORD_RANGES: ReadonlyArray<readonly [number, number]> = [[525, 2005], [3770, 4340]];

/** The glacier face that the calving slab replaces (outside, +1): no fixed fins there. */
const SLAB_SKIP = { s0: FROST_CATASTROPHE.splashS - 110, s1: FROST_CATASTROPHE.splashS + 95, side: 1 as const };
const skipped = (s: number, side: 1 | -1): boolean => side === SLAB_SKIP.side && s > SLAB_SKIP.s0 && s < SLAB_SKIP.s1;

interface Seed { x: number; y: number }

/** Voronoi edges of `seeds` inside the box [0,w] x [0,h]: every pair's bisector clipped by all other seeds and the box. */
export function voronoiEdges(seeds: readonly Seed[], w: number, h: number): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  for (let i = 0; i < seeds.length; i++) {
    for (let j = i + 1; j < seeds.length; j++) {
      const a = seeds[i]!; const b = seeds[j]!;
      const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
      // direction of the bisector: perpendicular to (b - a)
      let dx = -(b.y - a.y); let dy = b.x - a.x;
      const l = Math.hypot(dx, dy) || 1;
      dx /= l; dy /= l;
      let t0 = -1e9; let t1 = 1e9;
      const clip = (nx: number, ny: number, c: number): void => {
        // keep n . p(t) <= c with p(t) = m + t * d
        const den = nx * dx + ny * dy;
        const num = c - (nx * mx + ny * my);
        if (Math.abs(den) < 1e-9) { if (num < 0) { t0 = 1; t1 = 0; } return; }
        const t = num / den;
        if (den > 0) t1 = Math.min(t1, t); else t0 = Math.max(t0, t);
      };
      for (let k = 0; k < seeds.length; k++) {
        if (k === i || k === j) continue;
        const c = seeds[k]!;
        // |p - a|^2 <= |p - c|^2  <=>  2 (c - a) . p <= |c|^2 - |a|^2
        clip(2 * (c.x - a.x), 2 * (c.y - a.y), c.x * c.x + c.y * c.y - a.x * a.x - a.y * a.y);
      }
      clip(1, 0, w); clip(-1, 0, 0); clip(0, 1, h); clip(0, -1, 0);
      if (t1 - t0 > 0.6) out.push([mx + dx * t0, my + dy * t0, mx + dx * t1, my + dy * t1]);
    }
  }
  return out;
}

export function segment(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, thick: number): void {
  const dx = bx - ax; const dy = by - ay; const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.05) return;
  g.box(xf((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, thick, thick, len, Math.atan2(dx, dz), -Math.atan2(dy, Math.hypot(dx, dz))));
}

function fins(ctx: BuildContext, rnd: () => number, a: number, b: number): void {
  const mats = shared(ctx);
  const seg = ctx.q.quality === 'low' ? 4 : 5;
  const step = 15 / ctx.q.density;
  for (const side of [-1, 1] as const) {
    for (let s = a + rnd() * step; s < b; s += step * (0.75 + rnd() * 0.5)) {
      if (skipped(s, side)) continue;
      // two low fins near the water and one buttress high up the face
      const picks = [3 + rnd() * 9, 4 + rnd() * 8, 24 + rnd() * 62];
      picks.forEach((h, i) => {
        const w = wallPoint(ctx, s, side, h);
        if (!w) return;
        const big = i === 2;
        const r = big ? 2.4 + rnd() * 3.6 : 0.7 + rnd() * 1.5;
        const len = big ? 22 + rnd() * 38 : 5 + rnd() * 12;
        const lean = big ? 0.02 + rnd() * 0.1 : 0.12 + rnd() * 0.2;
        const g = ctx.kit.custom(mats.ice, w.x, w.z, false);
        crystal(g, w.x - w.nx * (big ? 2.5 : 1.3), w.y - 1, w.z - w.nz * (big ? 2.5 : 1.3), r, len, w.nx, w.nz, lean, seg);
        if (!big && i === 0 && rnd() < 0.5) {
          // a second spire beside it, a different angle: the cluster reads as fractured, not as one cone
          crystal(g, w.x - w.nx * 1.4 - w.nz * 1.6, w.y - 1, w.z - w.nz * 1.4 + w.nx * 1.6, r * 0.7, len * 0.6, w.nx + 0.3, w.nz - 0.2, lean + 0.12, seg);
        }
      });
    }
  }
}

function ledges(ctx: BuildContext, rnd: () => number, a: number, b: number): number {
  const mats = shared(ctx);
  let n = 0;
  const step = 27 / ctx.q.density;
  for (const side of [-1, 1] as const) {
    for (let s = a + rnd() * step; s < b; s += step * (0.8 + rnd() * 0.4)) {
      if (skipped(s, side)) continue;
      const h = 7 + rnd() * 13;
      const w = wallPoint(ctx, s, side, h);
      if (!w) continue;
      const tx = -Math.sin(w.yaw); const tz = -Math.cos(w.yaw);
      const len = 5 + rnd() * 6;
      const cx = w.x + w.nx * 0.9; const cz = w.z + w.nz * 0.9;
      ctx.kit.custom(mats.paint('snow'), w.x, w.z, false).boxAt(cx, w.y, cz, 2.8, 0.8, len, w.yaw);
      const g = ctx.kit.custom(mats.ice, w.x, w.z, false);
      const em = ctx.kit.emissive(PAL.iceGlow, 2.4, w.x, w.z);
      const count = 3 + Math.floor(rnd() * 5);
      let tipX = cx; let tipY = w.y; let tipZ = cz;
      for (let k = 0; k < count; k++) {
        const along = (k / Math.max(1, count - 1) - 0.5) * (len - 1.2);
        const x = cx + tx * along + w.nx * (0.4 + rnd() * 0.8);
        const z = cz + tz * along + w.nz * (0.4 + rnd() * 0.8);
        const il = 2 + rnd() * 6.5;
        icicle(g, x, w.y - 0.35, z, 0.18 + rnd() * 0.32, il, 5);
        if (k % 3 === 1) { em.sphereAt(x, w.y - 0.35 - il, z, 0.2, 0.28, 0.2, 5, 3); tipX = x; tipY = w.y - 0.35 - il; tipZ = z; }
      }
      if (n % 2 === 0) lamp(ctx, tipX, tipY + 0.6, tipZ, PAL.iceGlow, 130, 24, rnd, { volumetric: 0.2 });
      n++;
    }
  }
  return n;
}

function fractures(ctx: BuildContext, rnd: () => number, a: number, b: number): number {
  let n = 0;
  const PW = 36; const PH = 24;
  const glow = (x: number, z: number): GeoBuilder => ctx.kit.emissive(PAL.veinGlow, 1.7, x, z);
  const step = 118 / Math.max(0.5, ctx.q.density);
  for (const side of [-1, 1] as const) {
    for (let s0 = a; s0 < b; s0 += step * (0.85 + rnd() * 0.3)) {
      if (skipped(s0 + PW / 2, side)) continue;
      const hBase = 3 + rnd() * 7;
      const seeds: Seed[] = [];
      const count = 8 + Math.floor(rnd() * 4);
      for (let i = 0; i < count; i++) seeds.push({ x: rnd() * PW, y: rnd() * PH });
      for (const [x0, y0, x1, y1] of voronoiEdges(seeds, PW, PH)) {
        const p0 = wallPoint(ctx, s0 + x0, side, hBase + y0);
        const p1 = wallPoint(ctx, s0 + x1, side, hBase + y1);
        if (!p0 || !p1) continue;
        // stand 0.15 m proud of the face, toward the channel
        segment(
          glow(p0.x, p0.z), p0.x + p0.nx * 0.15, p0.y, p0.z + p0.nz * 0.15, p1.x + p1.nx * 0.15, p1.y, p1.z + p1.nz * 0.15, 0.17,
        );
        n++;
      }
    }
  }
  return n;
}

/** Build counts of the last build (tests read them). */
export interface FjordStats { fractureSegments: number; ledges: number }
let last: FjordStats = { fractureSegments: 0, ledges: 0 };
export const fjordStats = (): FjordStats => last;

export const buildFrostmawFjord: SceneryModule = (ctx) => {
  const rnd = ctx.rng('fjord');
  let fr = 0; let le = 0;
  for (const [a, b] of FJORD_RANGES) {
    fins(ctx, rnd, a, b);
    le += ledges(ctx, rnd, a, b);
  }
  // the fracture networks only on the hard-walled cathedral (shelf, gorge, glacier, terraces)
  fr += fractures(ctx, rnd, 525, 2005);
  last = { fractureSegments: fr, ledges: le };
};
