/**
 * CALDERA ABYSS: the archipelago round the course and the eruption along it.
 *
 *   - basalt sea stacks and column islands standing in the drowned far land, lava lakes lying on the sea between them
 *   - sea stacks off the open banks (Ash Basin, Cape Sweep, the finale's landing), so the open stretches have a middle distance
 *   - lava pouring off the walls into the sea along the open stretches, with its steam (the smoking cape of the sweep)
 *   - boiling spots along the water's edges: short bursts of steam
 *
 * Everything stands outside every water (main and hidden routes) and nothing flashes.
 */
import type { BuildContext } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { cluster, talus } from './art/geo';
import { LavaBatch, LavaSet } from './art/lava';
import { rock } from './art/materials';
import { blocksRoute, inMouth, mainClearance, routeClearance } from './clear';
import { PAL, SECTORS, scaled, site, siteScratch } from './common';
import { buildSprites, createSteamMaterial, ownedPart, shared, spriteMesh, type CalderaFx, type SpriteSeed } from './fxKit';
import { lavaFall, type FallInfo } from './lavaFalls';
import { inCave } from './sites';
import { calderaTerrainStyle, VOLCANOES } from './terrainStyle';

export interface ArchipelagoInfo {
  stacks: number; lakes: number; falls: FallInfo[]; spots: number; positions: Array<{ x: number; z: number; r: number }>;
  /** Every vertex of the lava running down the far hills (world). */
  streams: Array<Array<{ x: number; y: number; z: number }>>;
}

/**
 * Where lava wells out on the big bare slopes of the middle distance (world x, z): the long back of the whirlpool wall that the
 * gauntlet looks across, and the hill over the ash basin. Each stream runs downhill from there on the ground that is drawn.
 */
export const FAR_STREAMS: ReadonlyArray<readonly [number, number]> = [[-408, 1322], [-396, 1418], [-372, 1486]];
/** Metres the lava of a far stream stands over the ground. */
export const STREAM_LIFT = 0.9;

let lastInfo: ArchipelagoInfo | null = null;
/** What the last build made (tests). */
export const archipelagoInfo = (): ArchipelagoInfo | null => lastInfo;

/** The lava trickles of the open stretches: main-loop distance, bank and the height of the lip over the water (m). */
export const TRICKLES: ReadonlyArray<readonly [s: number, side: -1 | 1, crest: number]> = [
  [232, 1, 17], [455, 1, 20], [452, -1, 12], [640, -1, 12], [872, 1, 18], [1372, -1, 16], [3862, 1, 17], [4012, -1, 12],
];

/** Plan distance to the nearest main-loop centre point. */
function courseDistance(ctx: BuildContext): (x: number, z: number) => number {
  const pts: Array<[number, number]> = [];
  const q = createTrackSample();
  for (let b = 0; b < ctx.spline.branchCount; b++) {
    for (let s = 0; s < ctx.spline.length(b); s += 16) { ctx.spline.sampleAt(b, s, 0, q); pts.push([q.cx, q.cz]); }
  }
  return (x, z) => {
    let best = Infinity;
    for (const [px, pz] of pts) { const d = (px - x) ** 2 + (pz - z) ** 2; if (d < best) best = d; }
    return Math.sqrt(best);
  };
}

/** Lowest and highest drawn ground over a disc of radius `r` (open sea, with nothing drawn under it, counts as 8 m of depth). */
function groundSpan(ctx: BuildContext, x: number, z: number, r: number, sea: number): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (let k = 0; k < 9; k++) {
    const a = (k / 8) * Math.PI * 2;
    const d = k === 8 ? 0 : r;
    const h = ctx.ground.heightAt(x + Math.cos(a) * d, z + Math.sin(a) * d);
    const y = Number.isFinite(h) && h > -900 ? h : sea - 8;
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  return [low, high];
}

function farStacks(ctx: BuildContext, lava: LavaBatch, info: ArchipelagoInfo): void {
  const rnd = ctx.rng('archipelago:stacks');
  const dist = courseDistance(ctx);
  const sea = calderaTerrainStyle.seaLevel;
  const want = scaled(70, ctx.q.density, 24);
  const lakesWanted = scaled(26, ctx.q.density, 10);
  let tries = 0;
  while (info.stacks < want && tries++ < want * 14) {
    const x = -950 + rnd() * 1500;
    const z = -650 + rnd() * 2900;
    const d = dist(x, z);
    if (d < 190 || d > 640) continue;
    if (VOLCANOES.some(([vx, vz, vr]) => Math.hypot(vx - x, vz - z) < vr * 0.3)) continue;
    const R = 5 + rnd() * 11;
    // stood on the ground that is really drawn there (the far fill is a coarse mesh, not the land function it is made from)
    const [low, high] = groundSpan(ctx, x, z, R * 1.6, sea);
    const ashore = high > sea + 3;
    if (ashore && high - low > R * 2.2) continue;
    const base = Math.min(low, sea) - 5;
    const top = ashore ? high + 10 + rnd() * rnd() * 34 : sea + 18 + rnd() * rnd() * 64;
    const tall = top - base;
    const g = rock(ctx, 'basalt', x, z, ashore ? -1000 : sea, false);
    cluster(g, x, ashore ? low - 6 : base, z, R, ashore ? top - low + 6 : tall, rnd, { col: 3.2 + rnd() * 1.8, taper: 0.28, jitter: 0.42, squash: 0.7 + rnd() * 0.7, yaw: rnd() * 3 });
    if (!ashore) {
      if (rnd() < 0.5) cluster(g, x + (rnd() - 0.5) * R * 3, base, z + (rnd() - 0.5) * R * 3, R * 0.55, tall * (0.35 + rnd() * 0.3), rnd, { col: 2.8, taper: 0.4 });
      talus(g, x, sea - 1, z, R * 1.7, 5, R * 0.35, rnd);
    }
    info.positions.push({ x, z, r: R });
    info.stacks++;
  }
  tries = 0;
  while (info.lakes < lakesWanted && tries++ < lakesWanted * 30) {
    const x = -950 + rnd() * 1500;
    const z = -650 + rnd() * 2900;
    const d = dist(x, z);
    if (d < 230 || d > 760) continue;
    const R = 9 + rnd() * 20;
    // lava lies where the land has drowned (on the sea) or on a flat shelf of it
    const [low, high] = groundSpan(ctx, x, z, R, sea);
    if (high > sea - 1 && high - low > 2.5) continue;
    const y = Math.max(high + 0.7, sea + 0.5);
    lava.pool(x, y, z, R, 0.62, rnd() * 20, 0.6 + rnd() * 0.8, rnd() * 3, 18, 3);
    info.lakes++;
  }
}

/** The path of a far stream: steepest descent from its source until the ground levels, drops to the water or ends. */
function downhill(ctx: BuildContext, x: number, z: number): Array<[number, number]> {
  const path: Array<[number, number]> = [[x, z]];
  let h = ctx.ground.heightAt(x, z);
  let heading = NaN;
  for (let i = 0; i < 34 && h > -900; i++) {
    let best = h - 0.25;
    let to = NaN;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      // (it keeps its way: a stream does not turn back on itself)
      if (Number.isFinite(heading) && Math.cos(a - heading) < 0.15) continue;
      const g = ctx.ground.heightAt(x + Math.cos(a) * 8, z + Math.sin(a) * 8);
      if (g > -900 && g < best) { best = g; to = a; }
    }
    if (!Number.isFinite(to)) break;
    // never down to any water: the stream dies on the slope above it
    const nx = x + Math.cos(to) * 8;
    const nz = z + Math.sin(to) * 8;
    if ((mainClearance(ctx.spline, nx, nz) < 12 || routeClearance(ctx.spline, nx, nz) < 12) && best < -4) break;
    x = nx; z = nz; h = best; heading = to;
    path.push([x + Math.sin(i * 2.3) * 1.6, z + Math.cos(i * 1.7) * 1.6]);
  }
  return path;
}

function farStreams(ctx: BuildContext, lava: LavaBatch, info: ArchipelagoInfo): void {
  FAR_STREAMS.forEach(([sx, sz], n) => {
    const path = downhill(ctx, sx, sz);
    if (path.length < 4) return;
    // two rows to each step (one on the lean presets), so the ribbon follows the folds of the ground, winding as it finds its way
    const fine: Array<[number, number]> = [];
    const shares = ctx.quality === 'low' || ctx.quality === 'medium' ? [0] : [0, 0.5];
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, az] = path[i]!;
      const [bx, bz] = path[i + 1]!;
      const l = Math.hypot(bx - ax, bz - az) || 1;
      for (const f of shares) {
        const k = i + f;
        const w = (Math.sin(k * 1.35 + n * 2.1) * 3.4 + Math.sin(k * 3.1 + n) * 1.5) * Math.min(1, k / 2);
        fine.push([ax + (bx - ax) * f - ((bz - az) / l) * w, az + (bz - az) * f + ((bx - ax) / l) * w]);
      }
    }
    const cols = 3;
    const pts = new Float32Array(fine.length * cols * 3);
    const co = new Float32Array(fine.length * cols * 4);
    const made: Array<{ x: number; y: number; z: number }> = [];
    let along = n * 13;
    fine.forEach(([x, z], i) => {
      const a = fine[Math.max(0, i - 1)]!;
      const b = fine[Math.min(fine.length - 1, i + 1)]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const t = i / (fine.length - 1);
      const half = (0.7 + 1.35 * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.08))) * (0.8 + 0.4 * Math.sin(i * 1.9 + n));
      if (i > 0) along += Math.hypot(x - fine[i - 1]![0], z - fine[i - 1]![1]);
      for (let j = 0; j < cols; j++) {
        const u = j - 1;
        const px = x - ((b[1] - a[1]) / l) * half * u;
        const pz = z + ((b[0] - a[0]) / l) * half * u;
        const ground = ctx.ground.heightAt(px, pz);
        const y = (ground > -900 ? ground : ctx.ground.heightAt(x, z)) + STREAM_LIFT;
        const k = i * cols + j;
        pts[k * 3] = px; pts[k * 3 + 1] = y; pts[k * 3 + 2] = pz;
        co[k * 4] = u * half + n * 23;
        co[k * 4 + 1] = along;
        co[k * 4 + 2] = (u === 0 ? 1 : 0.25) * Math.min(1, i / 3 + 0.25) * Math.min(1, (fine.length - 1 - i) / 6 + 0.1);
        co[k * 4 + 3] = 0.64 - 0.42 * t;
        made.push({ x: px, y, z: pz });
      }
    });
    lava.grid(fine.length, cols, pts, co);
    info.streams.push(made);
  });
}

/** Sea stacks off the banks of the open water: the middle distance of the Ash Basin, the sweep and the landing. */
function nearStacks(ctx: BuildContext, info: ArchipelagoInfo): void {
  const rnd = ctx.rng('archipelago:near');
  const lap = ctx.spline.mainLength;
  const sites: Array<[number, -1 | 1, number, number]> = [
    [150, -1, 88, 30], [196, 1, 95, 46], [330, -1, 70, 24], [520, 1, 105, 58], [-70, 1, 90, 34], [-210, -1, 76, 40], [-330, 1, 84, 28],
    [lap - 430, -1, 92, 44], [112, 1, 120, 52], [250, -1, 118, 36],
  ];
  for (const [s, side, out, tall] of sites) {
    const f = site(ctx, s, 0, 0);
    const p = site(ctx, s, side * (f.halfWidth + out), 0);
    if (routeClearance(ctx.spline, p.x, p.z) < 18 || mainClearance(ctx.spline, p.x, p.z) < 30) continue;
    const ground = Math.min(ctx.ground.heightAt(p.x, p.z), p.cy - 2);
    const base = Math.max(-34, ground) - 3;
    const g = rock(ctx, 'basalt', p.x, p.z, p.cy, ctx.q.castShadow);
    cluster(g, p.x, base, p.z, 8 + rnd() * 5, p.cy + tall - base, rnd, { col: 2, taper: 0.3, jitter: 0.4, yaw: rnd() * 3 });
    cluster(g, p.x + 11 - rnd() * 22, base, p.z + 11 - rnd() * 22, 5, p.cy + tall * 0.45 - base, rnd, { col: 1.7, taper: 0.4 });
    talus(g, p.x, p.cy - 1.2, p.z, 14, 7, 2.6, rnd);
    ctx.lights.add({ x: p.x - f.rx * side * 13, y: p.cy + 2, z: p.z - f.rz * side * 13, color: PAL.magma, intensity: 900, distance: 70 });
    info.positions.push({ x: p.x, z: p.z, r: 13 });
    info.stacks++;
  }
}

/** Lava off the walls of the open stretches into the sea. */
function trickles(ctx: BuildContext, set: LavaSet, steam: SpriteSeed[], info: ArchipelagoInfo): void {
  const rnd = ctx.rng('archipelago:trickles');
  TRICKLES.forEach(([s, side, crest], i) => {
    if (inMouth(s, side, 30)) return;
    const f = site(ctx, s, 0, 0);
    const foot = site(ctx, s, side * (f.halfWidth + 2), 0);
    if (blocksRoute(ctx, foot.x, foot.y, foot.z, 6)) return;
    const fall = lavaFall(ctx, set, { s, side, crest, reach: 40, width: 2.2 + (i % 3) * 0.7, phase: i * 1.43 + 0.4 }, steam, rnd);
    if (fall) info.falls.push(fall);
  });
}

/** Boiling spots along the edges: a few short bursts of steam over the water (no flat patch on it: waves cut one into hard shapes). */
function boilingSpots(ctx: BuildContext, fx: CalderaFx, info: ArchipelagoInfo): void {
  const rnd = ctx.rng('archipelago:boil');
  const lap = ctx.spline.mainLength;
  const steam: SpriteSeed[] = [];
  for (let s = 34; s < lap - 20; s += 46 + rnd() * 38) {
    if (inCave(ctx, s)) continue;
    if (s > SECTORS.whirlpoolSlingshot.s0 && s < SECTORS.whirlpoolSlingshot.s1) continue;
    const f = siteScratch(ctx, s, 0, 0);
    const side = rnd() < 0.5 ? -1 : 1;
    const hw = f.halfWidth;
    const p = site(ctx, s, side * (hw - 2.5 - rnd() * 3), 0);
    const tx = p.tx / (Math.hypot(p.tx, p.tz) || 1);
    const tz = p.tz / (Math.hypot(p.tx, p.tz) || 1);
    const w = 3 + rnd() * 3;
    const l = 5 + rnd() * 8;
    for (let k = 0; k < scaled(6, ctx.q.density, 2); k++) {
      const across = (rnd() - 0.5) * w;
      const along = (rnd() - 0.5) * l;
      steam.push({
        x: p.x + p.rx * across + tx * along, y: p.y + 0.2, z: p.z + p.rz * across + tz * along, vx: 0.5 + rnd() * 0.5, vy: 1.1 + rnd() * 1.4, vz: 0.3,
        size: 0.9 + rnd() * 1.5, life: 1.8 + rnd() * 1.8, phase: rnd(), seed: rnd(),
      });
    }
    info.spots++;
  }
  const geo = buildSprites(steam, 4);
  const mesh = spriteMesh(ctx, 'caldera:boilSteam', geo, shared(fx, 'steam:boil', () => createSteamMaterial(fx, {
    base: [1.35, 0.78, 0.5], top: [0.55, 0.52, 0.52], alpha: 0.3,
  }, 'caldera:boilSteam')), { renderOrder: 7 });
  ownedPart(ctx, [mesh], [geo]);
}

export function buildArchipelago(ctx: BuildContext, fx: CalderaFx): void {
  const info: ArchipelagoInfo = { stacks: 0, lakes: 0, falls: [], spots: 0, positions: [], streams: [] };
  const set = new LavaSet(ctx, 'archipelago');
  farStacks(ctx, set.of('flow'), info);
  farStreams(ctx, set.of('flow'), info);
  nearStacks(ctx, info);
  const steam: SpriteSeed[] = [];
  trickles(ctx, set, steam, info);
  set.flush();
  if (steam.length > 0) {
    const geo = buildSprites(steam, 8);
    const mesh = spriteMesh(ctx, 'caldera:fallSteam', geo, shared(fx, 'steam:fallSea', () => createSteamMaterial(fx, {
      base: [1.8, 0.9, 0.5], top: [0.7, 0.64, 0.6], alpha: 0.24,
    }, 'caldera:fallSteam')), { renderOrder: 7, cullDist: 700 });
    ownedPart(ctx, [mesh], [geo]);
  }
  boilingSpots(ctx, fx, info);
  lastInfo = info;
}
