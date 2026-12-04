/**
 * CALDERA ABYSS, the far wall of the crater: the mountainside the whirlpool's exit runs at. The terrain alone drew it as one
 * smooth tent with a few threads of lava all alike. It carries here what makes a volcano's flank readable from a quarter of a
 * kilometre: a broken skyline of column crags, bands of columnar flows stepping across it, ribs running down its fall line with
 * gullies between them, and lava rivers of unlike length and width that fork on the way, some pooling on a bench, some going
 * over the cliff into the sea.
 *
 * Visual only, far outside the channel. Build time only.
 */
import type { SceneryModule, TrackFrame } from '../kit/types';
import { column } from './art/geo';
import { LavaSet, type LavaRow, type StrandRow } from './art/lava';
import { rock } from './art/materials';
import { blocksRoute } from './clear';
import { wallAt } from './geyserBay';

/** The side of the main loop the mountain stands on. */
const SIDE = -1 as const;

/** [height over the water (m), stretches of main-loop distance it runs] */
const BANDS: ReadonlyArray<readonly [h: number, runs: ReadonlyArray<readonly [number, number]>]> = [
  [45, [[3894, 3958], [3990, 4052]]], [64, [[3926, 4016]]], [83, [[3908, 3944], [3966, 4070]]],
];

/** Ribs down the fall line: [distance at the crest, distance at the foot, height they start at]. */
const RIBS: ReadonlyArray<readonly [top: number, foot: number, h: number]> = [[3916, 3896, 90], [3950, 3972, 97], [3992, 3980, 76], [4028, 4052, 94], [4064, 4072, 80]];

/** A river's course as [distance, metres from the centreline]; `falls` = it goes over the cliff into the sea. */
interface River { path: ReadonlyArray<readonly [s: number, u: number]>; width: number; falls: boolean }

const RIVERS: readonly River[] = [
  { path: [[3962, 178], [3954, 152], [3968, 126], [3953, 104], [3946, 82], [3936, 64], [3938, 50]], width: 3.3, falls: true },
  { path: [[3958, 138], [3975, 122], [3981, 106], [3976, 94]], width: 1.5, falls: false },
  { path: [[4010, 172], [4018, 146], [4002, 124], [4008, 108], [4000, 99]], width: 2.4, falls: false },
  { path: [[3912, 166], [3924, 138], [3911, 113], [3904, 90], [3893, 72], [3898, 64]], width: 2.2, falls: false },
  { path: [[3911, 113], [3894, 103], [3882, 84], [3868, 74]], width: 1.2, falls: false },
  { path: [[4054, 158], [4038, 134], [4046, 110], [4031, 88], [4034, 66], [4024, 46]], width: 1.7, falls: true },
];

export const farSlopeModule: SceneryModule = (ctx) => {
  const main = ctx.spline.length(0);
  // (a stand-in layout of another length has no such mountain; the lowest preset keeps the plain slope)
  if (main < 4200 || ctx.quality === 'low') return;
  const lean = ctx.quality === 'medium';
  const f: TrackFrame = {} as TrackFrame;
  const rnd = ctx.rng('farSlope');
  /** World point at (distance, metres out on the mountain's side), standing on the ground; `over` = height above the water. */
  const stand = (s: number, u: number): { x: number; y: number; z: number; over: number } => {
    const water = ctx.frame(0, s, 0, 0, f).y;
    ctx.frame(0, s, SIDE * u, 0, f);
    const y = ctx.ground.heightAt(f.x, f.z);
    return { x: f.x, y, z: f.z, over: y - water };
  };
  /** How far out the ground reaches `h` over the water at s, between 88 and 186 m (-1 where it never does there). */
  const outAt = (s: number, h: number): number => {
    let lo = 88;
    let hi = 186;
    if (stand(s, hi).over < h || stand(s, lo).over >= h) return -1;
    for (let i = 0; i < 11; i++) { const mid = (lo + hi) / 2; if (stand(s, mid).over >= h) hi = mid; else lo = mid; }
    return hi;
  };
  // the rivers' beds first, so that no crag is set down across one
  const beds: Array<{ x: number; z: number; w: number }> = [];
  const courses = RIVERS.map((river, k) => {
    const pts: Array<{ s: number; u: number }> = [];
    const marks = river.path;
    for (let i = 0; i < marks.length - 1; i++) {
      const [sa, ua] = marks[i]!;
      const [sb, ub] = marks[i + 1]!;
      const n = Math.max(3, Math.round(Math.hypot(sb - sa, ub - ua) / 2.2));
      for (let j = 0; j < n; j++) {
        const t = j / n;
        pts.push({ s: sa + (sb - sa) * t + Math.sin((i + t) * 5.3 + k * 1.7) * 1.8 + Math.sin((i + t) * 11.7 + k) * 0.8, u: ua + (ub - ua) * t });
      }
    }
    const [se, ue] = marks[marks.length - 1]!;
    pts.push({ s: se, u: ue });
    for (const q of pts) { const p = stand(q.s, q.u); beds.push({ x: p.x, z: p.z, w: river.width }); }
    return pts;
  });
  /** A squat crag of column on the ground at (s, u): `tall` over the ground, sunk well into it. */
  const crag = (s: number, u: number, r: number, tall: number, pale: boolean, lean2 = 0.12): void => {
    const p = stand(s, u);
    if (blocksRoute(ctx, p.x, null, p.z, r + 4) || beds.some((b) => Math.hypot(b.x - p.x, b.z - p.z) < r + b.w + 1.2)) return;
    column(rock(ctx, pale ? 'ash' : 'basalt', p.x, p.z, p.y, false), p.x, p.y - 5, p.z, r, tall + 5, Math.floor(rnd() * 4), rnd() * 1.05, (rnd() - 0.5) * lean2, (rnd() - 0.5) * lean2);
  };

  // ───── bands of columnar flow across the face, each broken into stretches, their crowns ragged ─────
  for (const [h, runs] of BANDS) {
    for (const [s0, s1] of runs) {
      let lx = Infinity;
      let lz = Infinity;
      for (let s = s0; s < s1; s += 0.7) {
        const t = (s - s0) / (s1 - s0);
        const u = outAt(s, h + Math.sin(s * 0.093 + h) * 3.4 + Math.sin(s * 0.31) * 1.2);
        if (u < 0) continue;
        const p = stand(s, u);
        const r = (1.7 + rnd() * 1.3) * (lean ? 1.45 : 1);
        if (Math.hypot(p.x - lx, p.z - lz) < r * 1.55) continue;
        lx = p.x;
        lz = p.z;
        // (a band is thickest in its middle and frays at both ends)
        const body = Math.sin(Math.PI * (0.08 + t * 0.84));
        if (rnd() < 0.1) continue;
        crag(s, u - rnd() * 1.4, r, (2.2 + rnd() * rnd() * 7) * body, rnd() < 0.22);
        if (!lean && rnd() < 0.3) crag(s + 1.2, u - 3 - rnd() * 2, r * 0.7, 1 + rnd() * 2.5, false, 0.3);
      }
    }
  }

  // ───── the skyline: crags in knots, with notches between ─────
  for (let s = 3896; s < 4078; s += (7 + rnd() * 9) * (lean ? 1.6 : 1)) {
    const reach = outAt(s, 95 + rnd() * 8);
    const u = reach < 0 ? 180 : reach;
    const knot = 2 + Math.floor(rnd() * 3);
    const tall = 6 + rnd() * rnd() * 17;
    for (let k = 0; k < (lean ? 2 : knot); k++) {
      crag(s + (k - 1) * (2.2 + rnd() * 1.6), u + (rnd() - 0.5) * 7, (1.6 + rnd() * 1.8) * (lean ? 1.3 : 1), tall * (k === 1 ? 1 : 0.35 + rnd() * 0.5), rnd() < 0.2, 0.2);
    }
  }
  // the flat edge of the bench before the mountain: palisades that end the ruled horizon
  for (let s = 3836; s < 3894; s += (8 + rnd() * 8) * (lean ? 1.6 : 1)) {
    const u = 52 + rnd() * 8;
    const tall = 4 + rnd() * rnd() * 11;
    for (let k = 0; k < (lean ? 2 : 3); k++) crag(s + k * 2.1, u + (rnd() - 0.5) * 3, 1.3 + rnd() * 1.1, tall * (k === 1 ? 1 : 0.4 + rnd() * 0.4), rnd() < 0.25);
  }

  // ───── ribs running down the fall line: what is left between two gullies ─────
  for (const [top, foot, h] of RIBS) {
    const from = outAt(top, h);
    const u0 = from < 0 ? 176 : from;
    const steps = lean ? 9 : 17;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const s = top + (foot - top) * t + Math.sin(t * 9 + top) * 2.6;
      const u = u0 + (93 - u0) * t;
      const swell = Math.sin(Math.PI * (0.1 + t * 0.82));
      const r = (1.5 + rnd() * 1.6 + swell * 0.9) * (lean ? 1.35 : 1);
      crag(s, u, r, (2 + rnd() * 5.5) * (0.35 + swell), rnd() < 0.16, 0.34);
      if (!lean && i % 2 === 0) crag(s + (rnd() < 0.5 ? -3 : 3), u - 1.5, r * 0.7, 1 + rnd() * 3, false, 0.4);
    }
  }

  // ───── the rivers ─────
  const lava = new LavaSet(ctx, 'farSlope');
  /**
   * Over the brink and into the sea: a round pour that leaves the lip, arcs clear of the cliff and its columns (laid on the face
   * it showed only in scraps between them), necks and spreads on the way, and boils out into a pool.
   */
  const fall = (s: number, brinkU: number, width: number, start: number, k: number): void => {
    const brink = stand(s, brinkU);
    const water = ctx.frame(0, s, 0, 0, f).y;
    const hw = f.halfWidth;
    const high = Math.max(6, brink.over + 0.9);
    const lip = Math.min(brinkU - 1, wallAt(ctx, s, SIDE, high * 0.8) - 0.5);
    const rows: StrandRow[] = [];
    let along = start;
    let prev = { x: brink.x - SIDE * f.rx * 1.1, y: brink.y + 1.15, z: brink.z - SIDE * f.rz * 1.1 };
    rows.push({ ...prev, r: width * 0.95, rd: 0.5, along, heat: 0.74 });
    const n = lean ? 12 : 20;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const h = high * (1 - t) - 0.5 * t;
      const at = s + Math.sin(t * 5 + k) * 0.7;
      const u = Math.max(hw + 0.6, Math.min(wallAt(ctx, at, SIDE, Math.max(0.4, h)) - 1.6, lip - 4.2 * Math.sqrt(t)));
      ctx.frame(0, at, SIDE * u, 0, f);
      const p = { x: f.x, y: water + h, z: f.z };
      along += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      prev = p;
      const neck = 0.92 - 0.36 * Math.sin(Math.PI * Math.min(1, t * 1.15)) + Math.sin(t * 17 + k * 2) * 0.11 + (t > 0.86 ? (t - 0.86) * 4 : 0);
      rows.push({ ...p, r: width * neck, rd: width * neck * 0.42, along, heat: 0.7 + Math.max(0, t - 0.75) * 0.9 });
    }
    ctx.frame(0, s, 0, 0, f);
    const l = Math.hypot(f.tx, f.tz) || 1;
    lava.of('strand').strand(rows, 6, [f.tx / l, 0, f.tz / l], k * 2.7);
    lava.of('pool').pool(prev.x, water + 0.14, prev.z, width * 2.3, 0.86, k * 3.7, 1, 0, 14, 3);
  };
  RIVERS.forEach((river, k) => {
    const pts = courses[k]!.map((q) => {
      const p = stand(q.s, q.u);
      return { x: p.x, y: p.y, z: p.z };
    });
    const [last, lastU] = river.path[river.path.length - 1]!;
    const rows: LavaRow[] = [];
    let along = k * 17;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const a = pts[Math.max(0, i - 1)]!;
      const b = pts[Math.min(pts.length - 1, i + 1)]!;
      if (i > 0) along += Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
      const t = i / (pts.length - 1);
      let dx = b.x - a.x;
      let dz = b.z - a.z;
      ctx.frame(0, last, 0, 0, f);
      const l = Math.hypot(dx, dz) || 1;
      // it narrows at the source, bulges and necks on the way; a river that stops swells into its own pool at the end
      const swell = 0.75 + 0.35 * Math.sin(along * 0.19 + k * 2.2) + 0.2 * Math.sin(along * 0.47 + k);
      const end = !river.falls && t > 0.86 ? 1 + (t - 0.86) * 7 : 1;
      const w = river.width * (0.35 + 0.65 * Math.min(1, t * 2.4)) * swell * end;
      const sx = (-dz / l) * w;
      const sz = (dx / l) * w;
      // the bed lies across the slope as the ground does, riding over its swells, and stands a little proud toward the sea
      const hi = ctx.ground.heightAt(p.x + sx, p.z + sz);
      const lo = ctx.ground.heightAt(p.x - sx, p.z - sz);
      const y = Math.max(p.y, (hi + lo) / 2, ctx.ground.heightAt((a.x + p.x) / 2, (a.z + p.z) / 2) - 0.3, ctx.ground.heightAt((b.x + p.x) / 2, (b.z + p.z) / 2) - 0.3) + 1.15;
      rows.push({ x: p.x - SIDE * f.rx * 1.1, y, z: p.z - SIDE * f.rz * 1.1, sx, sy: (hi - lo) / 2, sz, along, heat: 0.87 - t * (river.falls ? 0.12 : 0.34) });
    }
    lava.of('river').ribbon(rows, 5, river.falls ? 0 : 3, 0.35);
    if (river.falls) fall(last, lastU, river.width, along, k);
  });
  lava.flush();
};
