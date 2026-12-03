/**
 * The cathedral fjord (Shelf Climb, Blue Gorge, Calving Glacier, Terrace Steps, and the Meltwater Cascade's cliffs): the relief
 * built in front of the glacier faces (the faces themselves carry strata, cracks, snow and rock in their material).
 *
 *  - Seracs: broken clusters of ice pillars rising out of the water at the foot of the walls, and fewer, larger buttresses
 *    standing out of the upper face with their feet buried in it. Never inside the channel, never hanging in the air.
 *  - Snow cornices: thick wedges rooted deep in the cliff along a stretch of it and tapering into the face at both ends, fringed
 *    with uneven bunches of icicles, many standing over a frozen fall that reaches the water (some tips glow cyan).
 * Everything is static kit geometry: no per-frame work, nothing that can flicker.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext, SceneryModule } from '../kit/types';
import { FROST_CATASTROPHE } from '../../layouts/frostmaw/landmarks';
import { PAL, mainFrame, shared } from './kit';
import { lamp, wallPoint } from './props';
import { gridFacing } from './secrets/exterior';
import { sharedOf } from './secrets/kit';
import { icicleAt, shard } from './shapes';
import { openings } from './terrainStyle';

/** Stretches of the loop this module dresses (main-line s). */
export const FJORD_RANGES: ReadonlyArray<readonly [number, number]> = [[525, 2005], [3770, 4340]];

/** The glacier face that the calving slab replaces (outside, +1): the glacier module dresses it. */
const SLAB_SKIP = { s0: FROST_CATASTROPHE.splashS - 118, s1: FROST_CATASTROPHE.splashS + 102, side: 1 as const };

/** True where the fjord relief stays away: the calving face, and every secret doorway on its own side. */
export function reliefSkipped(s: number, side: 1 | -1, margin = 6): boolean {
  if (side === SLAB_SKIP.side && s > SLAB_SKIP.s0 && s < SLAB_SKIP.s1) return true;
  return openings().some((m) => (m.side === 0 || m.side === side) && s > m.s0 - margin && s < m.s1 + margin);
}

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

const _sample = createTrackSample();
const hardAt = (ctx: BuildContext, s: number): boolean => ctx.spline.sampleAt(0, s, 0, _sample).wall === 'hard';

/** One broken pillar cluster whose footprint stays outside the channel. Returns whether it was built. */
function cluster(ctx: BuildContext, rnd: () => number, s: number, side: 1 | -1, base: number, r: number, h: number, d: number): boolean {
  const hw = mainFrame(ctx, s, 0, 0).halfWidth;
  const clear = sharedOf(ctx).clear;
  const dc = Math.max(d + r * 0.3, r * 1.32 + 0.25);
  const f = mainFrame(ctx, s, side * (hw + dc), 0);
  if (clear.blockedColumn(f.x, f.z, base, base + h, r * 1.5 + 1.2, 0, s)) return false;
  const g = ctx.kit.custom(shared(ctx).ice, f.x, f.z, false);
  const nx = -side * f.rx; const nz = -side * f.rz;
  const lean = (rnd() - 0.5) * 0.1;
  const m = (x: number, y: number, z: number, tilt: number): THREE.Matrix4 => new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-nz * tilt, rnd() * 6, nx * tilt)), new THREE.Vector3(1, 1, 1),
  );
  shard(g, m(f.x, base, f.z, -0.05 + lean), r, r * 0.46, h, 7, rnd, 0.24, 3);
  const n = 1 + Math.floor(rnd() * 2);
  for (let i = 0; i < n; i++) {
    const rr = r * (0.42 + rnd() * 0.25);
    const along = (i === 0 ? 1 : -1) * (r * 0.9 + rnd() * r * 0.5);
    const g2 = mainFrame(ctx, s + along, side * (mainFrame(ctx, s + along, 0, 0).halfWidth + Math.max(rr * 1.3 + 0.25, dc + (rnd() - 0.5) * r)), 0);
    shard(g, m(g2.x, base, g2.z, -0.08 + (rnd() - 0.5) * 0.2), rr, rr * 0.34, h * (0.3 + rnd() * 0.36), 6, rnd, 0.26, 2);
  }
  return true;
}

function seracs(ctx: BuildContext, rnd: () => number, a: number, b: number): number {
  let n = 0;
  const dens = Math.max(0.6, ctx.q.density);
  for (const side of [-1, 1] as const) {
    // pillars out of the water at the foot of the wall
    for (let s = a + rnd() * 30; s < b; s += (50 / dens) * (0.65 + rnd() * 0.75)) {
      if (reliefSkipped(s, side, 8) || !hardAt(ctx, s)) continue;
      const w = wallPoint(ctx, s, side, 2.5);
      if (!w) continue;
      const r = 2.2 + rnd() * 2.6;
      if (cluster(ctx, rnd, s, side, mainFrame(ctx, s, 0, 0).cy - 3, r, 9 + rnd() * rnd() * 30 + r * 2, w.d)) n++;
    }
    // buttresses standing out of the upper face, their feet buried in it
    for (let s = a + 12 + rnd() * 40; s < b; s += (78 / dens) * (0.7 + rnd() * 0.6)) {
      if (reliefSkipped(s, side, 12) || !hardAt(ctx, s)) continue;
      const h = 22 + rnd() * 42;
      const foot = wallPoint(ctx, s, side, h);
      const top = wallPoint(ctx, s, side, h + 20);
      if (!foot || !top) continue;
      const r = 3.2 + rnd() * 3.4;
      const water = mainFrame(ctx, s, 0, 0).cy;
      const d = foot.d + r * 0.28;
      const hw = mainFrame(ctx, s, 0, 0).halfWidth;
      const f = mainFrame(ctx, s, side * (hw + d), 0);
      if (ctx.ground.heightAt(f.x, f.z) < water + h - 9) continue; // its foot would hang free
      if (sharedOf(ctx).clear.blockedColumn(f.x, f.z, water + h - 11, water + h + 36, r * 1.5 + 1.2, 0, s)) continue;
      const g = ctx.kit.terrain('yachtWhite', f.x, f.z);
      g.waterY = water;
      shard(g, new THREE.Matrix4().compose(new THREE.Vector3(f.x, water + h - 11, f.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * 6, 0)), new THREE.Vector3(1, 1, 1)),
        r, r * 0.36, 24 + rnd() * 22, 7, rnd, 0.26, 3);
      n++;
    }
  }
  return n;
}

/**
 * The cross-section of a cornice: [metres out of the face, metres up]. The first CORNICE_LIP + 1 points are its snow top, the
 * rest the apron of old ice that runs far down the face under it (so it reads as grown out of the cliff, never as a shelf).
 */
const CORNICE: ReadonlyArray<readonly [number, number]> = [
  [-7.0, 2.5], [-1.1, 1.85], [0.25, 1.15], [0.65, 0.3], [0.35, -0.5], [0.05, -2.6], [-0.55, -5.6], [-1.9, -9.0], [-7.0, -11.0],
];
const CORNICE_LIP = 3;
/**
 * Where the faces stand in fracture columns (high and above) only the middle of a cornice cleared them: standing proud with a white
 * top it read as a lone cap stuck on the wall. There it is set back until its lip barely leaves the face, and its top is the
 * glacier's own ice. On the glacier corner's broken left face (side, from, to) even that showed, so it is set further back.
 */
const SET_BACK_COLUMNS_M = 0.8;
const SET_BACK: ReadonlyArray<readonly [side: 1 | -1, from: number, to: number]> = [[-1, 1270, 1305]];
const SET_BACK_M = 1.8;
/** Stretches (side, from, to) with no cornice: behind the Blue Gorge's falls one showed as a lone white ledge hung on the dark wall. */
const LONE: ReadonlyArray<readonly [side: 1 | -1, from: number, to: number]> = [[-1, 940, 1000]];

/**
 * A snow cornice grown out of the face along [s, s + len] at height h: a thick wedge whose root runs far back into the cliff and
 * down its face, thinning to nothing at both ends, so it never reads as a shelf hung in the air. Returns the line of its lip.
 */
function cornice(ctx: BuildContext, s: number, side: 1 | -1, h: number, len: number): Array<[number, number, number, number, number]> | null {
  const n = 9;
  const cols = CORNICE.length;
  const pts = new Float32Array(n * cols * 3);
  const edge: Array<[number, number, number, number, number]> = [];
  let nx = 0; let nz = 0;
  const columns = ctx.quality !== 'low' && ctx.quality !== 'medium';
  const back = SET_BACK.some(([sd, a, b]) => sd === side && s > a && s < b) ? SET_BACK_M : columns ? SET_BACK_COLUMNS_M : 0;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const si = s + len * t;
    const hi = h + (fbm3(si * 0.19, side * 3.3, h, 2) - 0.5) * 2.4 - Math.abs(t - 0.5) * 1.6;
    const w = wallPoint(ctx, si, side, hi);
    if (!w) return null;
    const swell = Math.pow(Math.max(0, Math.sin(Math.PI * t)), 0.55);
    const k = 0.2 + fbm3(si * 0.4, h * 0.3, side, 2) * 1.5;
    nx = w.nx; nz = w.nz;
    // never more than about a metre out over the face a few metres below: past that it read as a white saucer stuck to the ice
    const under = wallPoint(ctx, si, side, Math.max(1.5, hi - 3.5));
    const reach = under ? Math.max(0.3, w.d - under.d + 0.9) : 0.3;
    CORNICE.forEach(([o, up], c) => {
      const root = c === 0 || c === cols - 1;
      const rough = root ? 0 : (fbm3(si * 0.9, c * 2.7, h, 2) - 0.5) * 1.3;
      const bulge = c >= 2 && c <= 5 ? k * (c === CORNICE_LIP ? 1 : c === 5 ? 0.35 : 0.7) : 0;
      const out = root ? o : Math.min(reach + rough * 0.3, -2.6 + (o + 2.6 + bulge + rough) * swell);
      // the apron's reach down the face is ragged, so no two cornices end in the same curve
      const ragged = up < -1 && !root ? 0.55 + fbm3(si * 0.55, h, c, 2) * 0.95 : 1;
      const rise = up * ragged * (0.15 + 0.85 * swell) + (root ? 0 : rough * 0.35);
      pts.set([w.x + w.nx * (out - back), w.y + rise, w.z + w.nz * (out - back)], (i * cols + c) * 3);
    });
    const lip = (i * cols + CORNICE_LIP) * 3;
    edge.push([pts[lip]!, pts[lip + 1]! - 0.25, pts[lip + 2]!, w.nx, w.nz]);
  }
  const mid = edge[n >> 1]!;
  // snow on top, glacier ice under it (the snow material would draw a downward face as bare dark rock)
  for (const [from, to, kind, upward] of [[0, CORNICE_LIP, columns ? 'yachtWhite' : 'plaster', 0.8], [CORNICE_LIP, cols - 1, 'yachtWhite', -0.35]] as const) {
    const wide = to - from + 1;
    const part = new Float32Array(n * wide * 3);
    for (let i = 0; i < n; i++) part.set(pts.subarray((i * cols + from) * 3, (i * cols + to + 1) * 3), i * wide * 3);
    const g = ctx.kit.terrain(kind, mid[0], mid[2]);
    g.waterY = -1000;
    gridFacing(g, n, wide, part, () => [nx, upward, nz], new Float32Array(n * wide).fill(-1000));
  }
  return edge;
}

function cornices(ctx: BuildContext, rnd: () => number, a: number, b: number): number {
  const mats = shared(ctx);
  const clear = sharedOf(ctx).clear;
  const coarse = ctx.q.quality === 'low' || ctx.q.quality === 'medium';
  let n = 0;
  const step = 58 / Math.max(0.6, ctx.q.density);
  for (const side of [-1, 1] as const) {
    for (let s = a + rnd() * step; s < b - 14; s += step * (0.75 + rnd() * 0.55)) {
      const len = 8 + rnd() * 10;
      if (reliefSkipped(s, side) || reliefSkipped(s + len, side) || !hardAt(ctx, s)) continue;
      const high = 7 + rnd() * 13;
      if (LONE.some(([sd, a1, b1]) => sd === side && s + len > a1 && s < b1)) continue;
      const edge = cornice(ctx, s, side, high, len);
      if (!edge) continue;
      const mid = edge[edge.length >> 1]!;
      const water = mainFrame(ctx, s + len / 2, 0, 0).cy;
      const g = ctx.kit.custom(mats.ice, mid[0], mid[2], false);
      const glow = ctx.kit.emissive(PAL.iceGlow, 2.4, mid[0], mid[2]);
      let tip: [number, number, number] = [mid[0], mid[1], mid[2]];
      // the fringe: icicles in uneven bunches, never a comb
      for (let i = 1; i + 2 < edge.length; i++) {
        const p = edge[i]!; const q = edge[i + 1]!;
        const along = Math.hypot(q[0] - p[0], q[2] - p[2]);
        const bunch = fbm3(p[0] * 0.31, p[2] * 0.31, 1.3, 2);
        if (bunch < 0.42) continue;
        for (let d = rnd() * 0.5; d < along; d += (coarse ? 1.5 : 0.7) + rnd() * 1.4) {
          const t = d / along;
          const x = p[0] + (q[0] - p[0]) * t - p[3] * rnd() * 0.5; const y = p[1] + (q[1] - p[1]) * t; const z = p[2] + (q[2] - p[2]) * t - p[4] * rnd() * 0.5;
          const il = Math.max(0.3, rnd() * rnd() * 8 * (bunch - 0.34) * 2.2);
          icicleAt(g, x, y + 0.25, z, 0.09 + il * 0.085, il, il > 2.5 ? 5 : 3);
          if (il > 3.2 && rnd() < 0.3) { glow.sphereAt(x, y - il + 0.15, z, 0.12, 0.18, 0.12, 4, 3); tip = [x, y - il, z]; }
        }
      }
      // under many of them a frozen fall: thick ribbed columns from the lip to the water, carrying the shelf
      if (rnd() < 0.62) {
        const first = 2 + Math.floor(rnd() * 2);
        const count = 2 + Math.floor(rnd() * 3);
        for (let c = 0; c < count; c++) {
          const e = edge[Math.min(edge.length - 3, first + c)]!;
          const r = 0.55 + rnd() * rnd() * 1.5;
          const back = 0.5 + r * 0.5 + rnd() * 0.5;
          const x = e[0] - e[3] * back + (rnd() - 0.5) * 0.9; const z = e[2] - e[4] * back + (rnd() - 0.5) * 0.9;
          const foot = water - 1.5;
          if (clear.blockedColumn(x, z, foot, e[1], r + 0.4, 0, s)) continue;
          const drop = e[1] + 0.5 - foot;
          icicleAt(g, x, e[1] + 0.5, z, r * 1.15, drop * (0.55 + rnd() * 0.45), 6);
          if (rnd() < 0.75) {
            shard(g, new THREE.Matrix4().compose(new THREE.Vector3(x, foot, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * 6, 0)), new THREE.Vector3(1, 1, 1)),
              r * 1.35, r * 0.3, drop * (0.4 + rnd() * 0.45), 6, rnd, 0.3, 3);
          }
        }
      }
      if (n % 3 === 0) lamp(ctx, tip[0], tip[1] + 0.8, tip[2], PAL.iceGlow, 120, 24, rnd, { volumetric: 0.15 });
      n++;
    }
  }
  return n;
}

/**
 * The corner where the Blue Crevasse runs back into the strait: the two cliffs cross there at a shallow angle, so a headland of
 * broken glacier ice stands over the crossing. Each mass: main s, metres outside the channel edge, foot radius, height.
 */
const HEADLAND: ReadonlyArray<readonly [number, number, number, number]> = [[2308, 11, 6.4, 46], [2320, 8.6, 6.6, 40], [2331, 7.4, 4.8, 27], [2323, 3.8, 2.6, 11], [2337, 4.4, 3.0, 15]];

function headland(ctx: BuildContext): void {
  const rnd = ctx.rng('fjord:headland');
  for (const [s, out, r, h] of HEADLAND) {
    const f = mainFrame(ctx, s, mainFrame(ctx, s, 0, 0).halfWidth + out, 0);
    const g = ctx.kit.terrain('yachtWhite', f.x, f.z);
    g.waterY = f.cy;
    shard(g, new THREE.Matrix4().compose(new THREE.Vector3(f.x, f.cy - 8, f.z), new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.06, rnd() * 6, (rnd() - 0.5) * 0.06)), new THREE.Vector3(1, 1, 1)),
      r, r * 0.34, h + 8, ctx.q.quality === 'low' ? 6 : 9, rnd, 0.28, 3);
  }
}

/** Build counts of the last build (tests read them). */
export interface FjordStats { seracs: number; ledges: number }
let last: FjordStats = { seracs: 0, ledges: 0 };
export const fjordStats = (): FjordStats => last;

export const buildFrostmawFjord: SceneryModule = (ctx) => {
  const rnd = ctx.rng('fjord');
  let se = 0; let le = 0;
  for (const [a, b] of FJORD_RANGES) {
    se += seracs(ctx, rnd, a, b);
    le += cornices(ctx, rnd, a, b);
  }
  headland(ctx);
  last = { seracs: se, ledges: le };
};
