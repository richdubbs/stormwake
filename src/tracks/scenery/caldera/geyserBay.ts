/**
 * CALDERA ABYSS, GEYSER BAY (SECTORS.geyserBay): basalt sea arches over the S-bends, curtains of jointed columns and jagged crags
 * on the cliffs, the pahoehoe ledges of the Great Geyser straight, and the geysers (./geysers.ts).
 *
 * A sea arch is a mass of strata with hexagonal columns fanned radially out of its curve, legs of clustered columns standing in
 * the water, a broken skyline, short teeth under the haunches and a few irregular glowing joints. Nothing of an arch hangs lower
 * than its stated clearance over the water at the crown.
 */
import { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext, SceneryModule } from '../kit/types';
import { cluster, column, columnBetween, spike, talus } from './art/geo';
import { LavaSet, type LavaRow } from './art/lava';
import { rock } from './art/materials';
import { blocksRoute, inMouth } from './clear';
import { PAL, SECTORS, STRETCHES, calderaS, site, siteScratch } from './common';
import { SWELLS, swellPulse } from './flash';
import { calderaFx } from './fxKit';
import { buildGeysers } from './geysers';
import type { GeyserSite } from './sites';

/** The S-bend arches of the bay (one per bend; the Bay's five S-bends are between basalt arches). */
export function archSites(): number[] {
  return [calderaS('bayA', 0.22), calderaS('bayA', 0.82), calderaS('bayB', 0.22), calderaS('bayB', 0.82), calderaS('bayC', 0.55)];
}

/** Least clearance of an arch's crown over the water (m). */
export const ARCH_MIN_CLEARANCE = 34;

const wp = { x: 0, z: 0 };

/** |u| at which the terrain on `side` reaches `h` metres over the centreline water at s (hw + 40 when it never does). */
export function wallAt(ctx: BuildContext, s: number, side: -1 | 1, h: number): number {
  const f = site(ctx, s, 0, 0);
  const base = f.cy;
  const at = (u: number): number => {
    wp.x = f.cx + f.rx * side * u; wp.z = f.cz + f.rz * side * u;
    return ctx.ground.heightAt(wp.x, wp.z);
  };
  let lo = Math.max(0.5, f.halfWidth - 1.5);
  let hi = f.halfWidth + 60;
  if (at(hi) < base + h) return hi;
  if (at(lo) >= base + h) return lo;
  for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (at(mid) >= base + h) hi = mid; else lo = mid; }
  return hi;
}

export interface ArchInfo { s: number; crown: number; clearance: number; span: number }

/** The intrados of an arch: a half ellipse of semi axes (a, b) about height `ys`, its centre `c` right of the line. */
export interface ArchShape { s: number; a: number; b: number; c: number; ys: number; depth: number; thick: number }

/** One natural bridge across the channel at s. */
export function buildArch(ctx: BuildContext, s: number, seed: number, set: LavaSet, base?: number): ArchInfo {
  const f = { ...site(ctx, s, 0, 0) };
  /** A foot of the arch, taken on outward past any hidden route that runs beside the channel there. */
  const springing = (side: -1 | 1): number => {
    let u = Math.min(wallAt(ctx, s, side, 20), f.halfWidth + 14);
    for (let k = 0; k < 9; k++) {
      const p = site(ctx, s, side * (u + 4.4), 0);
      if (!blocksRoute(ctx, p.x, null, p.z, 5)) break;
      u += 3.5;
    }
    return u;
  };
  const aL = springing(-1);
  const aR = springing(1);
  const shape: ArchShape = { s, a: (aL + aR) / 2, c: (aR - aL) / 2, ys: (base ?? f.cy) + 20, b: 16, depth: 11 + (seed % 3) * 1.5, thick: 6.5 + (seed % 4) * 0.8 };
  // and an arch that reaches over a raised route is lifted until its underside is well clear of that water too
  for (let k = 0; k < 8; k++) {
    let low = false;
    for (let th = 0; th <= Math.PI && !low; th += 0.09) {
      for (const d of [-0.6, 0, 0.6]) {
        const u = shape.c + shape.a * Math.cos(th);
        const p = site(ctx, s + d * shape.depth, u, 0);
        if (blocksRoute(ctx, p.x, shape.ys + shape.b * Math.sin(th) + 2, p.z, 0.5)) { low = true; break; }
      }
    }
    if (!low) break;
    shape.ys += 2;
  }
  const { a, b, c, ys, depth, thick } = shape;
  const water = base ?? f.cy;
  const tx = f.tx / (Math.hypot(f.tx, f.tz) || 1);
  const tz = f.tz / (Math.hypot(f.tx, f.tz) || 1);
  const rnd = ctx.rng(`arch:${seed}`);
  const skew = (rnd() - 0.5) * 3;
  /** World point of the arch: angle th (0 right foot .. PI left foot), `r` metres out of the intrados, `d` along the course. */
  const at = (th: number, r: number, d: number): [number, number, number] => {
    const nx = Math.cos(th) / a;
    const ny = Math.sin(th) / b;
    const l = Math.hypot(nx, ny) || 1;
    const u = c + a * Math.cos(th) + (nx / l) * r;
    const v = ys + b * Math.sin(th) + (ny / l) * r;
    const along = d + skew * Math.cos(th);
    return [f.cx + f.rx * u + tx * along, v, f.cz + f.rz * u + tz * along];
  };
  const rock0 = (x: number, z: number): ReturnType<typeof rock> => rock(ctx, 'basalt', x, z, water, ctx.q.castShadow);

  // ── the mass: a rough ring lofted along the curve; only outward and sideways noise, so the clearance holds ──
  const rows = ctx.quality === 'ultra' || ctx.quality === 'high' ? 29 : 19;
  const section: ReadonlyArray<readonly [r: number, d: number]> = [
    [0.2, -0.5], [0.05, 0], [0.2, 0.5], [0.55, 0.64], [0.98, 0.46], [1.1, 0.02], [0.96, -0.44], [0.52, -0.63], [0.2, -0.5],
  ];
  const cols = section.length;
  const pts = new Float32Array(rows * cols * 3);
  for (let i = 0; i < rows; i++) {
    const th = -0.14 + ((Math.PI + 0.28) * i) / (rows - 1);
    const swell = 1 + 0.5 * Math.pow(Math.abs(Math.cos(th)), 3); // heavier into the haunches
    section.forEach(([r, d], k) => {
      const n = fbm3(i * 0.55 + seed * 4.1, (k % (cols - 1)) * 0.9, seed, 3);
      const rr = 0.15 + r * thick * swell * (0.55 + n * 0.95) + (r > 0.3 ? 0 : n * 0.5);
      const dd = d * depth * (0.78 + fbm3(i * 0.7, (k % (cols - 1)) * 1.3, seed + 9, 3) * 0.55);
      const p = at(th, rr, dd);
      const o = (i * cols + k) * 3;
      pts[o] = p[0]; pts[o + 1] = p[1]; pts[o + 2] = p[2];
    });
  }
  const body = rock0(f.cx, f.cz);
  body.grid(rows, cols, pts, { flip: true });

  // ── columns fanned out of the curve on both faces, and a broken crest of them ──
  const fan = ctx.quality === 'low' ? 14 : ctx.quality === 'medium' ? 18 : 27;
  for (const face of [-1, 1] as const) {
    for (let k = 0; k <= fan; k++) {
      const th = (Math.PI * (k + (face > 0 ? 0.5 : 0))) / (fan + 0.5);
      const jitter = rnd();
      const d = face * (depth * 0.5 - 0.4 + rnd() * 0.9);
      const p0 = at(th, 0.75 + jitter * 0.7, d);
      const p1 = at(th + (rnd() - 0.5) * 0.07, thick * (0.55 + rnd() * rnd() * 1.15), d * (0.94 + rnd() * 0.2));
      const g = rock0(p0[0], p0[2]);
      columnBetween(g, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.95 + rnd() * 0.55, k + seed, rnd() * 2);
    }
  }
  for (let k = 1; k < fan; k += 2) {
    const th = (Math.PI * k) / fan;
    const p0 = at(th, thick * 0.7, (rnd() - 0.5) * depth * 0.6);
    const g = rock0(p0[0], p0[2]);
    column(g, p0[0], p0[1] - 0.6, p0[2], 0.9 + rnd() * 0.9, 1.6 + rnd() * rnd() * 7 * Math.sin(th), k, rnd() * 3, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2);
  }

  // ── teeth under the haunches, never under the crown ──
  for (let k = 0; k < (ctx.quality === 'ultra' || ctx.quality === 'high' ? 12 : 6); k++) {
    const side = k % 2 === 0;
    const th = side ? 0.28 + rnd() * 0.55 : Math.PI - 0.28 - rnd() * 0.55;
    const p = at(th, 0.5, (rnd() - 0.5) * depth * 0.8);
    const len = Math.min(1.6 + rnd() * 3.6, p[1] - (water + 15));
    if (len > 1) spike(rock0(p[0], p[2]), p[0], p[1] + 0.4, p[2], 0.55 + rnd() * 0.5, len, k, rnd() * 6);
  }

  // ── legs: clustered columns standing in the water at both springings ──
  for (const side of [-1, 1] as const) {
    const edge = Math.max(side < 0 ? aL : aR, f.halfWidth + 0.4);
    const p = site(ctx, s, side * (edge + 4.4), 0);
    const e = site(ctx, s, side * f.halfWidth, 0);
    const g = rock0(p.x, p.z);
    // (any height: a route raised above this water must not have the leg standing through it)
    const keep = (x: number, z: number): boolean => blocksRoute(ctx, x, null, z, 0.8);
    cluster(g, p.x, e.y - 7, p.z, 4.4, ys - e.y + 15, rnd, { col: 1.15, taper: 0.55, jitter: 0.22, skip: keep });
    cluster(g, p.x + tx * 7.2, e.y - 7, p.z + tz * 7.2, 2.8, 14 + rnd() * 6, rnd, { col: 1, taper: 0.45, skip: keep });
    cluster(g, p.x - tx * 6.8, e.y - 7, p.z - tz * 6.8, 2.5, 11 + rnd() * 5, rnd, { col: 0.9, taper: 0.45, skip: keep });
    talus(g, p.x - f.rx * side * 4.1, e.y - 0.5, p.z - f.rz * side * 4.1, 2.3, 6, 1.05, rnd);
    ctx.lights.add({
      x: p.x - f.rx * side * 8, y: e.y + 2.5, z: p.z - f.rz * side * 8, color: PAL.magma, intensity: 520, distance: 40,
      pulse: swellPulse(SWELLS.underlight, seed + side),
    });
  }

  // a steady warm light below the crown: the underside is rock catching the fire, not a black band across the sky
  const under = at(Math.PI / 2, -6, 0);
  ctx.lights.add({ x: under[0], y: under[1], z: under[2], color: PAL.magma, intensity: 640, distance: 34 });

  // ── short irregular glowing joints on the faces (the registry's archRibs: dim, broken, slow to pass) ──
  const joints = set.of('crack');
  for (let k = 0; k < 7; k++) {
    const face = k % 2 === 0 ? 1 : -1;
    const th0 = 0.25 + rnd() * (Math.PI - 0.8);
    const span = 0.1 + rnd() * 0.2;
    const rows2: LavaRow[] = [];
    let along = rnd() * 40;
    for (let i = 0; i <= 7; i++) {
      const th = th0 + (span * i) / 7;
      const r = 0.55 + rnd() * 1.1;
      const d = face * (depth * 0.5 + 1.25);
      const p = at(th, r, d);
      const q = at(th, r + 0.34, d);
      along += (span / 7) * a;
      rows2.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along, heat: 0.52 });
    }
    joints.ribbon(rows2, 3, 3);
  }
  return { s, crown: ys + b - water, clearance: ys + b - water, span: aL + aR };
}

/**
 * The paired basalt stacks of the layout (its 'pylon' obstacles stand at both edges) carry a broken natural bridge each, high over
 * the boats: columns laid end to end along a flat curve from one crown to the other. Returns how many pairs were capped.
 */
export function capPylonPairs(ctx: BuildContext, s0: number, s1: number): number {
  const pairs = new Map<number, Array<{ u: number; r: number; h: number }>>();
  for (const o of ctx.layout.obstacles) {
    if (o.branch !== 0 || o.kind !== 'pylon' || o.catastrophe || o.s < s0 || o.s > s1) continue;
    const key = Math.round(o.s);
    const list = pairs.get(key) ?? [];
    list.push({ u: o.u, r: o.radius, h: o.height });
    pairs.set(key, list);
  }
  let n = 0;
  for (const [s, list] of pairs) {
    if (list.length !== 2) continue;
    const [l, r] = list[0]!.u < list[1]!.u ? [list[0]!, list[1]!] : [list[1]!, list[0]!];
    const rnd = ctx.rng(`pylonCap:${s}`);
    const f = { ...site(ctx, s, 0, 0) };
    const top = Math.max(site(ctx, s, l.u, 0).y + l.h, site(ctx, s, r.u, 0).y + r.h);
    const at = (t: number, lift: number, d: number): [number, number, number] => {
      const u = l.u + (r.u - l.u) * t;
      const y = top - 2.2 + Math.sin(Math.PI * t) * 11 + lift;
      return [f.cx + f.rx * u + f.tx * d, y, f.cz + f.rz * u + f.tz * d];
    };
    const segs = 16;
    for (let k = 0; k < segs; k++) {
      for (const [lift, d, thick] of [[0.6, -1.7, 1.35], [0.9, 1.6, 1.25], [2.5, 0, 1.5]] as const) {
        const a = at(k / segs, lift + rnd() * 0.8, d + (rnd() - 0.5));
        const b = at((k + 1.18) / segs, lift + rnd() * 0.8, d + (rnd() - 0.5));
        columnBetween(rock(ctx, 'basalt', a[0], a[2], f.cy, ctx.q.castShadow), a[0], a[1], a[2], b[0], b[1], b[2], thick * (0.75 + rnd() * 0.45 + (1 - Math.sin((Math.PI * (k + 0.5)) / segs)) * 0.5), k + (d > 0 ? 1 : 0), rnd() * 2);
      }
      if (k % 2 === 1) {
        const c = at((k + 0.4) / segs, 3, (rnd() - 0.5) * 2);
        column(rock(ctx, 'basalt', c[0], c[2], f.cy), c[0], c[1], c[2], 0.9 + rnd() * 0.7, 1.4 + rnd() * 3.4, k, rnd() * 3, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3);
        const q = at((k + 0.5) / segs, -0.2, (rnd() - 0.5) * 2.4);
        if (k < 5 || k > 11) spike(rock(ctx, 'basalt', q[0], q[2], f.cy), q[0], q[1], q[2], 0.5 + rnd() * 0.4, 1.2 + rnd() * 2.4, k, rnd() * 6);
      }
    }
    n++;
  }
  return n;
}

// ───────────────────────────── cliffs ─────────────────────────────

/**
 * Curtains of jointed columns built into the foot of the walls (stepped heights, ragged tops, blocks fallen at the water) and
 * crags of columns on the crest. Nothing stands in a doorway or in a hidden route's water.
 */
/** A cluster of columns standing on the crest, off the water (tests: its base lies under all the ground beneath it). */
export interface CragInfo { x: number; z: number; r: number; base: number }
/** The most the ground may fall away under a crag's footprint before it is left out (m). */
const CRAG_FALL_M = 16;
/** The lowest drawn ground under a round footprint. */
export function footingLow(ctx: BuildContext, x: number, z: number, r: number): number {
  let low = ctx.ground.heightAt(x, z);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    low = Math.min(low, ctx.ground.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r));
  }
  return low;
}

export function buildCliffs(ctx: BuildContext, s0: number, s1: number, skip: readonly number[], tag = 'bay:cliffs'): { columns: number; spires: number; crags: CragInfo[] } {
  const rnd = ctx.rng(tag);
  let columns = 0;
  let spires = 0;
  const crags: CragInfo[] = [];
  const step = ctx.quality === 'low' ? 42 : ctx.quality === 'medium' ? 28 : 18;
  for (let s = s0 + 6; s < s1; s += step) {
    for (const side of [-1, 1] as const) {
      const so = s + (side > 0 ? step * 0.5 : 0) + (rnd() - 0.5) * 5;
      if (rnd() < 0.16 || skip.some((a) => Math.abs(a - so) < 15) || inMouth(so, side, 9)) continue;
      const hw = siteScratch(ctx, so, 0, 0).halfWidth;
      const tall = 7 + rnd() * rnd() * 22;
      const n = 4 + Math.floor(rnd() * 4);
      const peak = rnd();
      for (let k = 0; k < n; k++) {
        const sk = so + (k - (n - 1) / 2) * 1.85;
        const u = wallAt(ctx, sk, side, 5);
        if (u > hw + 14) continue;
        const e = site(ctx, sk, side * siteScratch(ctx, sk, 0, 0).halfWidth, 0);
        const h = tall * (1 - Math.abs(k / (n - 1) - peak) * 0.75) * (0.82 + rnd() * 0.36) + 3;
        const p = site(ctx, sk, side * (Math.max(u, hw) + 0.55 + rnd() * 0.45), 0);
        if (blocksRoute(ctx, p.x, e.y + 1, p.z, 1.6)) continue;
        // a raised route (the Geyser Ledge, 11 m up) runs over this wall's foot: a column whose top would stand in its water is
        // drawn into a builder that is thrown away, so the random draws are still made and every other column stays put
        const g = blocksRoute(ctx, p.x, e.y + h - 4.3, p.z, 1.6) ? new GeoBuilder() : rock(ctx, 'basalt', p.x, p.z, e.y, false);
        column(g, p.x, e.y - 2.5, p.z, 1.05 + rnd() * 0.28, h + 2.5, Math.floor(rnd() * 4), rnd() * 1.05, (rnd() - 0.5) * 0.03, (rnd() - 0.5) * 0.03);
        columns++;
        if (k % 2 === 0 && h > 9) {
          const q = site(ctx, sk + 0.9, side * (Math.max(u, hw) + 0.15), 0);
          column(g, q.x, e.y - 2.5, q.z, 0.8, h * (0.28 + rnd() * 0.24) + 2.5, Math.floor(rnd() * 4), rnd() * 1.05);
          columns++;
        }
      }
      if (rnd() < 0.55) {
        const p = site(ctx, so + (rnd() - 0.5) * 6, side * (Math.max(wallAt(ctx, so, side, 4), hw) + 0.2), 0);
        const e = site(ctx, so, side * hw, 0);
        if (!blocksRoute(ctx, p.x, e.y, p.z, 2)) talus(rock(ctx, 'basalt', p.x, p.z, e.y, false), p.x, e.y - 0.6, p.z, 2.4, 3, 1.15, rnd);
      }
    }
  }
  // crags on the crest: clusters of columns and a jagged finger, so the skyline is broken
  for (let s = s0 + 20; s < s1; s += step * 2.9) {
    if (skip.some((a) => Math.abs(a - s) < 30)) continue;
    for (const side of [-1, 1] as const) {
      const so = s + (side > 0 ? 17 : 0);
      const u = wallAt(ctx, so, side, 26);
      const f = site(ctx, so, 0, 0);
      if (u > f.halfWidth + 46) continue;
      const p = site(ctx, so, side * (u + 4 + rnd() * 15), 0);
      const gy = ctx.ground.heightAt(p.x, p.z);
      if (gy < p.cy + 12 || blocksRoute(ctx, p.x, null, p.z, 7)) continue;
      const radius = 3.4 + rnd() * 3;
      const rise = 9 + rnd() * 13;
      // it stands on the lowest drawn ground anywhere under it; where that falls away it would hang, so nothing is built
      const low = Math.min(gy, footingLow(ctx, p.x, p.z, radius + 1.2));
      if (low < gy - CRAG_FALL_M) continue;
      const base = low - 3;
      const g = rock(ctx, 'basalt', p.x, p.z, -1000, false);
      cluster(g, p.x, base, p.z, radius, gy - 5 + rise - base, rnd, { col: 1.35, taper: 0.3, jitter: 0.4, yaw: rnd() * 3 });
      crags.push({ x: p.x, z: p.z, r: radius, base });
      if (rnd() < 0.6) {
        // a leaning finger of stacked, offset columns
        let fy = gy - 1;
        let fx0 = p.x + (rnd() - 0.5) * 5;
        let fz0 = p.z + (rnd() - 0.5) * 5;
        const lx = (rnd() - 0.5) * 0.2;
        const lz = (rnd() - 0.5) * 0.2;
        // its root: a column from the same footing up to the finger's first tier
        column(g, fx0, base, fz0, 2.5, fy - base + 1.2, 0, rnd() * 3);
        for (let tier = 0; tier < 4; tier++) {
          const h = 7.5 - tier * 1.2 + rnd() * 3;
          column(g, fx0, fy, fz0, 2.3 - tier * 0.5, h, tier + 1, rnd() * 3, lz, -lx);
          fy += h * 0.86; fx0 += lx * h; fz0 += lz * h;
        }
      }
      spires++;
    }
  }
  return { columns, spires, crags };
}

// ───────────────────────────── the lava shelf ─────────────────────────────

/**
 * The Great Geyser straight is a shelf of cooling lava at +10 m: narrow ledges of pahoehoe at the wall foot with ropy crusted pools
 * on them, spilling into the water in a few thin drips. They stand where the wall stands, and never in a hidden route.
 */
function buildShelf(ctx: BuildContext, set: LavaSet): number {
  const rnd = ctx.rng('bay:shelf');
  const st = STRETCHES.greatGeyserStraight;
  let ledges = 0;
  for (const side of [-1, 1] as const) {
    for (let s = st.s0 - 16; s <= st.s1 + 24; s += 13 + rnd() * 5) {
      const f = { ...site(ctx, s, 0, 0) };
      const e = { ...site(ctx, s, side * f.halfWidth, 0) };
      // a ledge needs a wall behind it
      const back = site(ctx, s, side * (f.halfWidth + 1.4), 0);
      if (ctx.ground.heightAt(back.x, back.z) < e.y + 2.5 || inMouth(s, side, 8)) continue;
      const p = { ...site(ctx, s, side * (f.halfWidth + 0.75), 0) };
      if (blocksRoute(ctx, p.x, e.y + 1, p.z, 3)) continue;
      const tx = f.tx / (Math.hypot(f.tx, f.tz) || 1);
      const tz = f.tz / (Math.hypot(f.tx, f.tz) || 1);
      const len = 3.6 + rnd() * 3;
      const top = e.y + 0.85 + rnd() * 0.9;
      const g = rock(ctx, 'basalt', p.x, p.z, e.y, false);
      for (let k = -3; k <= 3; k++) {
        const q = site(ctx, s + (k / 3) * len, side * (f.halfWidth + 0.55 + Math.abs(k) * 0.16 + rnd() * 0.3), 0);
        column(g, q.x, e.y - 3, q.z, 1.0 + rnd() * 0.25, top - e.y + 2.7 + rnd() * 0.3 - Math.abs(k) * 0.1, 0, rnd() * 1.05);
      }
      const yaw = Math.atan2(f.rx, f.rz);
      set.of('pool').pool(p.x, top - 0.02, p.z, len, 0.54 + rnd() * 0.2, s * 0.13, 0.2, yaw, 18, 3);
      // a drip over the lip into the water
      if (rnd() < 0.6) {
        const along = (rnd() - 0.5) * len;
        const rows: LavaRow[] = [];
        for (let i = 0; i <= 6; i++) {
          const k = i / 6;
          const q = site(ctx, s + along + Math.sin(i * 2) * 0.12, side * (f.halfWidth - 0.15 - Math.sin(k * 1.5) * 0.6), 0);
          rows.push({ x: q.x, y: top + 0.1 - (top - e.y + 0.1) * k * k, z: q.z, sx: tx * (0.3 - k * 0.1), sy: 0, sz: tz * (0.3 - k * 0.1), along: i * 0.4 + s, heat: 0.7 });
        }
        set.of('fall').ribbon(rows, 3, 0);
      }
      if (ledges % 3 === 0) ctx.lights.add({ x: p.x - f.rx * side * 3, y: top + 2, z: p.z - f.rz * side * 3, color: PAL.magma, intensity: 480, distance: 34, pulse: swellPulse(SWELLS.fissure, ledges) });
      ledges++;
    }
  }
  return ledges;
}

export interface GeyserBayInfo { arches: ArchInfo[]; columns: number; spires: number; crags: CragInfo[]; geysers: GeyserSite[]; ledges: number; jets: Array<{ index: number; x: number; y: number; z: number; height: number }> }

let lastInfo: GeyserBayInfo | null = null;
/** What the last build made (tests). */
export const geyserBayInfo = (): GeyserBayInfo | null => lastInfo;

export const geyserBayModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const set = new LavaSet(ctx, 'bay');
  const arches = archSites().map((s, i) => buildArch(ctx, s, i + 1, set));
  const { columns, spires, crags } = buildCliffs(ctx, SECTORS.geyserBay.s0, SECTORS.geyserBay.s1, arches.map((a) => a.s));
  capPylonPairs(ctx, SECTORS.geyserBay.s0, SECTORS.geyserBay.s1);
  const ledges = buildShelf(ctx, set);
  const geysers = buildGeysers(ctx, fx);
  set.flush();
  lastInfo = { arches, columns, spires, crags, geysers: geysers.sites, ledges, jets: geysers.jets };
};
