/**
 * Meltwater switchbacks and the open water: the terrace steps (two 8 m drops), the Meltwater Cascade (a 16 m staircase between
 * two hairpins), Skerry Bay and the home glide.
 *
 *  - Meltwater streams: beside every drop of the plan a fall pours out of a notch in the cliff and runs down its actual face to the
 *    water, in ragged strands, with ice lumps framing the notch, a pool of foam at the foot, a standing mist volume (constant
 *    density) and an ambience emitter.
 *  - Skerries: jagged dark rock islets with snow caps and broken ice skirts outside the bay's channel (clear of the Ice-Bridge
 *    Vault's mouth), each with a beacon on a small frame so the water's edge reads in the dark.
 *  - The far water: stranded bergs, rock stacks, natural ice arches and shore lights out beyond the channel in the open
 *    stretches (the bay and the home glide), so the fjord has scale there.
 *  - Ramp lips: every wood and stone ramp of the main loop carries a lit lip line and lip lamps (gameplay/ramps.ts; the reef
 *    swells have their lip posts in strait.ts), so a jump is a lit line against the black water.
 */
import * as THREE from 'three/webgpu';
import { FROST_SECRET_SPOTS } from '../../layouts/frostmaw/landmarks';
import { LFrame } from '../dynamic/propGeo';
import { fbm3 } from '../kit/noise';
import type { BuildContext, SceneryModule } from '../kit/types';
import { crag } from './forms';
import { PadBatch, StrandBatch, waterAt } from './gameplay/curtains';
import { member } from './gameplay/truss';
import { PAL, Owned, clearIceAt, mainFrame, paintAt, shared, worldMesh } from './kit';
import { lantern } from './lantern';
import { fallMaterial, foamPadMaterial } from './materials';
import { planMarkers } from './plan';
import { lamp, wallPoint } from './props';
import { sharedOf } from './secrets/kit';
import { boulder, floeSlab, icicleAt, shard } from './shapes';

export const STREAM_RANGES: ReadonlyArray<readonly [number, number]> = [[1478, 2008], [3765, 4342]];
export const BAY_RANGE: readonly [number, number] = [3115, 3760];
/** Least clear water (m) between a skerry's footprint and the edge of the channel. */
export const SKERRY_CLEAR = 2.5;

const vault = FROST_SECRET_SPOTS.find((x) => x.id === 'vault')!;
const inVault = (s: number, side: 1 | -1): boolean =>
  side === vault.side && ((s > vault.mouth[0] - 25 && s < vault.mouth[1] + 25) || (s > vault.rejoin[0] - 25 && s < vault.rejoin[1] + 5));

/** How far the water at the foot of the `side` wall lies over the centre line's, m: the bank of the channel. */
function edgeRise(ctx: BuildContext, s: number, side: 1 | -1): number {
  const f = mainFrame(ctx, s, 0, 0);
  return mainFrame(ctx, s, side * f.halfWidth, 0).y - f.cy;
}

/** A strip of falling water laid down the cliff's own face: rows follow the wall from the notch at height H to the water. */
function runDown(
  ctx: BuildContext, batch: StrandBatch, s: number, side: 1 | -1, H: number, width: number, proud: number, strength: number, seed: number,
): boolean {
  const water = mainFrame(ctx, s, 0, 0).cy;
  const edge = edgeRise(ctx, s, side);
  const levels = 10;
  const line: Array<{ x: number; y: number; z: number; nx: number; nz: number }> = [];
  for (let i = 0; i < levels; i++) {
    const k = i / (levels - 1);
    const h = edge + (H - edge) * (1 - k) + 0.12;
    const w = wallPoint(ctx, s + Math.sin(k * 5 + seed) * 0.55 * k, side, Math.max(edge + 0.35, h));
    if (!w) return false;
    // the water never climbs back into the rock: each row stands at least as far out as the one above it
    const prev = line[line.length - 1];
    let x = w.x + w.nx * (proud + 0.5 * k); let z = w.z + w.nz * (proud + 0.5 * k);
    if (prev && (x - prev.x) * w.nx + (z - prev.z) * w.nz < 0) { x = prev.x + w.nx * 0.06; z = prev.z + w.nz * 0.06; }
    line.push({ x, y: water + h, z, nx: w.nx, nz: w.nz });
  }
  batch.path(line.map((p, i) => {
    const k = i / (levels - 1);
    const half = (width / 2) * (0.7 + 0.75 * k) * (0.86 + 0.28 * Math.sin(k * 9 + seed * 2));
    return { x: p.x, y: p.y, z: p.z, sx: -p.nz * half, sz: p.nx * half };
  }), strength, seed);
  return true;
}

function streams(ctx: BuildContext, rnd: () => number, owned: Owned): number {
  const plan = planMarkers(ctx.spline);
  const batch = new StrandBatch();
  const pads = new PadBatch();
  let n = 0;
  for (const run of plan.drops) {
    if (!STREAM_RANGES.some(([a, b]) => run.s0 >= a && run.s1 <= b)) continue;
    for (const side of [-1, 1] as const) {
      const s = (run.s0 + run.s1) / 2 + (rnd() - 0.5) * 10;
      const H = Math.max(10, Math.min(22, 10 + (run.s1 - run.s0) * 0.1));
      const w = wallPoint(ctx, s, side, H);
      if (!w) continue;
      const width = 3 + rnd() * 3.5;
      const seed = rnd() * 7;
      if (!runDown(ctx, batch, s, side, H, width, 0.75, 0.96, seed)) continue;
      runDown(ctx, batch, s + width * 0.45, side, H - 1.5, width * 0.55, 1.15, 0.7, seed + 2.3);
      runDown(ctx, batch, s - width * 0.62, side, H - 3, width * 0.3, 0.9, 0.85, seed + 4.1);
      // the notch the water pours from: lumps of ice either side of it and icicles under its lip
      const tx = -w.nz; const tz = w.nx;
      const water = mainFrame(ctx, s, 0, 0).cy;
      for (const o of [-1, 1]) {
        const g = ctx.kit.terrain('yachtWhite', w.x, w.z);
        g.waterY = water;
        boulder(g, new THREE.Matrix4().compose(
          new THREE.Vector3(w.x + tx * o * (width * 0.62 + 0.9) + w.nx * 0.2, w.y + 0.5, w.z + tz * o * (width * 0.62 + 0.9) + w.nz * 0.2),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(), rnd() * 6, rnd())), new THREE.Vector3(1.5 + rnd(), 1.2 + rnd(), 1.5 + rnd()),
        ), s + o * 3, 0.36);
      }
      const frost = ctx.kit.custom(shared(ctx).ice, w.x, w.z, false);
      for (let k = -1; k <= 1; k += 0.28) {
        const len = 0.6 + rnd() * 2.4;
        icicleAt(frost, w.x + tx * k * width * 0.8 + w.nx * 1.15, w.y + 0.2, w.z + tz * k * width * 0.8 + w.nz * 1.15, 0.12 + len * 0.08, len, 4);
      }
      const edge = edgeRise(ctx, s, side);
      const base = wallPoint(ctx, s, side, edge + 0.35);
      if (base) {
        const under = waterAt(ctx, 0, s);
        for (let k = 0; k < 5; k++) {
          pads.lay(under, 0.13 + k * 0.012, base.x + base.nx * (1.2 + rnd() * 2.6) + tx * (rnd() - 0.5) * width * 1.6,
            base.z + base.nz * (1.2 + rnd() * 2.6) + tz * (rnd() - 0.5) * width * 1.6, 1.6 + rnd() * 1.8, 1.4 + rnd() * 1.4, rnd() * 6);
        }
      }
      ctx.waterfalls.push({ x: w.x, y: water + edge + 2, z: w.z, radius: 60, kind: 'waterfall' });
      ctx.mist.push({ x: w.x + w.nx * 4, y: water + edge, z: w.z + w.nz * 4, radius: 11, height: 7, density: 0.26 });
      lamp(ctx, w.x + w.nx * 3, water + edge + 4, w.z + w.nz * 3, PAL.iceGlow, 220, 32, rnd, { volumetric: 0.12 });
      n++;
    }
  }
  if (n > 0) {
    const mesh = new THREE.Mesh(batch.build(), owned.own(fallMaterial(ctx.fx.time, 'frostmaw:melt')));
    mesh.renderOrder = 4;
    mesh.userData.nonSolid = true;
    worldMesh(ctx, owned, mesh, 'frostmaw:falls', { cull: 520 });
  }
  if (!pads.empty) {
    const mesh = new THREE.Mesh(pads.build(), owned.own(foamPadMaterial(ctx.fx.time, 'frostmaw:meltFoam')));
    mesh.renderOrder = 2;
    mesh.userData.nonSolid = true;
    worldMesh(ctx, owned, mesh, 'frostmaw:fallFoam', { cull: 420 });
  }
  return n;
}

/** A skerry: its main-line s, its side, the offset from the line (m, signed to its side), the islet's footprint radius (m) and the channel's half width there. */
export interface SkerrySite { s: number; side: 1 | -1; u: number; x: number; z: number; radius: number; halfWidth: number }

/** A jagged islet of dark rock filling `rx` x `rz`, `hy` high over the water at `wy`, with a snow cap and an ice skirt. */
function islet(ctx: BuildContext, rnd: () => number, x: number, wy: number, z: number, rx: number, rz: number, hy: number, seed: number): void {
  const m = (ox: number, y: number, oz: number, sx: number, sy: number, sz: number, tilt = 0): THREE.Matrix4 => new THREE.Matrix4().compose(
    new THREE.Vector3(x + ox, y, z + oz), new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, rnd() * 6, tilt * 0.6)), new THREE.Vector3(sx, sy, sz),
  );
  const rock = ctx.kit.terrain('rock', x, z);
  rock.waterY = wy;
  boulder(rock, m(0, wy - 0.7, 0, rx * 0.78, 2.4, rz * 0.78), seed, 0.34);
  boulder(rock, m(-rx * 0.18, wy + hy * 0.3, rz * 0.08, rx * 0.46, hy * 0.46, rz * 0.44, 0.15), seed + 5, 0.4);
  boulder(rock, m(rx * 0.32, wy + hy * 0.12, -rz * 0.24, rx * 0.3, hy * 0.32, rz * 0.3, -0.2), seed + 9, 0.42);
  shard(rock, m(-rx * 0.14, wy + hy * 0.2, rz * 0.02, 1, 1, 1, 0.08), Math.min(rx, rz) * 0.34, 0.25, hy * 0.95, 6, rnd, 0.28);
  const ice = clearIceAt(ctx, x, z, wy);
  const n = Math.max(6, Math.round((rx + rz) * 0.75));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.4;
    floeSlab(ice, m(Math.cos(a) * rx * 0.8, wy - 0.28, Math.sin(a) * rz * 0.8, 1, 1, 1, (rnd() - 0.5) * 0.22),
      Math.min(rx, rz) * (0.16 + rnd() * 0.12), 0.5 + rnd() * 0.5, 6, rnd);
  }
}

/** A lantern on a small steel tripod, its glass centred at (x, y, z). */
function beacon(ctx: BuildContext, x: number, y: number, z: number, rnd: () => number): void {
  const steel = paintAt(ctx, 'yellow', x, z);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    member(steel, x + Math.cos(a) * 0.85, y - 2.2, z + Math.sin(a) * 0.85, x + Math.cos(a) * 0.2, y - 0.4, z + Math.sin(a) * 0.2, 0.15);
  }
  lantern({ frame: paintAt(ctx, 'steel', x, z), glow: ctx.kit.emissive(PAL.lantern, 3.4, x, z) }, x, y, z, 0.42);
  lamp(ctx, x, y, z, PAL.lantern, 300, 46, rnd, { volumetric: 0.25 });
}

function skerries(ctx: BuildContext, rnd: () => number): SkerrySite[] {
  const sites: SkerrySite[] = [];
  const step = 52 / ctx.q.density;
  for (let s = BAY_RANGE[0]; s < BAY_RANGE[1]; s += step * (0.7 + rnd() * 0.6)) {
    const side = rnd() < 0.5 ? -1 : 1;
    if (inVault(s, side)) continue;
    const f0 = mainFrame(ctx, s, 0, 0);
    const rx = 4 + rnd() * 7; const rz = rx * (0.7 + rnd() * 0.6); const hy = 3 + rnd() * 4;
    // the whole footprint stays outside the channel: at least SKERRY_CLEAR metres between the islet and the water's edge
    const u = side * (f0.halfWidth + SKERRY_CLEAR + Math.max(rx, rz) + rnd() * 14);
    const f = mainFrame(ctx, s, u, 0);
    const g = ctx.ground.heightAt(f.x, f.z);
    if (g > f0.cy + 1.5) continue; // land already: no islet needed
    // (the bay's raised ledge route runs over the shore: no islet, rock or beacon reaches up into it)
    if (sharedOf(ctx).clear.blockedColumn(f.x, f.z, f0.cy - 3, f0.cy + hy * 1.2 + 3, Math.max(rx, rz) + 1.5, 0, s)) continue;
    islet(ctx, rnd, f.x, f0.cy, f.z, rx, rz, hy, s * 0.13);
    beacon(ctx, f.x - rx * 0.14, f0.cy + hy * 1.18 + 1.0, f.z + rz * 0.02, rnd);
    sites.push({ s, side, u, x: f.x, z: f.z, radius: Math.max(rx, rz), halfWidth: f0.halfWidth });
  }
  return sites;
}

/** A natural ice arch standing out on the water or the shore, `span` wide and `h` high, facing along `yaw`. */
function iceArch(ctx: BuildContext, x: number, y: number, z: number, yaw: number, span: number, h: number, seed: number): void {
  const F = new LFrame(x, y, z, yaw);
  const N = 18; const RING = 7;
  const pts = new Float32Array((N + 1) * (RING + 1) * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const k = i / N;
    const th = Math.PI * k;
    const cu = (Math.cos(th) < 0 ? 1 : -1) * Math.pow(Math.abs(Math.cos(th)), 0.6) * (span / 2);
    const ch = -3 + Math.pow(Math.max(0, Math.sin(th)), 0.5) * (h + 3) + 2.4 * (fbm3(k * 6 + seed, 1.7, 3, 2) - 0.5) * Math.sin(th);
    const nth = Math.atan2(ch - h * 0.3, cu === 0 ? 1e-4 : cu);
    for (let j = 0; j <= RING; j++) {
      const a = (j / RING) * Math.PI * 2;
      const swell = 1 + 0.9 * Math.pow(Math.max(0, 1 - Math.sin(th)), 2.5);
      const n = fbm3(k * 9 + Math.cos(a) * 1.5 + seed, Math.sin(a) * 1.5, 2.2, 3);
      const r = h * 0.115 * swell * (0.45 + n * 1.15);
      F.point(cu + Math.cos(nth) * Math.cos(a) * r, ch + Math.sin(nth) * Math.cos(a) * r, Math.sin(a) * r * 1.3, p);
      pts.set([p.x, p.y, p.z], (i * (RING + 1) + (j % (RING + 1))) * 3);
    }
  }
  const g = ctx.kit.terrain('yachtWhite', x, z);
  g.waterY = y;
  g.grid(N + 1, RING + 1, pts, { closeCols: true, flip: false });
}

/** Out beyond the channel in the open stretches: stranded bergs, rock stacks, ice arches and shore lights. */
function farWater(ctx: BuildContext, rnd: () => number, skerrySites: readonly SkerrySite[]): number {
  const clear = sharedOf(ctx).clear;
  let n = 0;
  const free = (x: number, y: number, z: number, r: number, s: number): boolean =>
    !clear.blockedColumn(x, z, y - 3, y + 22, Math.min(16, r * 1.25 + 3), -1, s) && skerrySites.every((k) => Math.hypot(k.x - x, k.z - z) > k.radius + r + 2);
  const density = Math.max(0.55, ctx.q.density);
  for (const [a, b] of [[3112, 3320], [3440, 3750], [4350, 4560]] as const) {
    for (const side of [-1, 1] as const) {
      for (let s = a + rnd() * 20; s < b; s += (36 + rnd() * 28) / density) {
        if (inVault(s, side)) continue;
        const f0 = mainFrame(ctx, s, 0, 0);
        const r = 3 + rnd() * rnd() * 8;
        const u = side * (f0.halfWidth + 9 + r * 1.3 + rnd() * 46);
        const f = mainFrame(ctx, s, u, 0);
        if (!free(f.x, f0.cy + 2, f.z, r, s)) continue;
        const g = ctx.ground.heightAt(f.x, f.z);
        if (g > f0.cy + 13) continue; // up inside a hillside
        const base = Math.max(f0.cy, g > -900 ? g : f0.cy);
        if (rnd() < 0.55) {
          // a stranded berg: tall broken ice on a slab
          const ice = clearIceAt(ctx, f.x, f.z, base);
          floeSlab(ice, new THREE.Matrix4().makeTranslation(f.x, base - 0.9, f.z), r * 1.15, 1.7, 11, rnd);
          shard(ice, new THREE.Matrix4().makeTranslation(f.x, base - 1.5, f.z), r * 0.66, r * 0.3, r * (1.2 + rnd()) + 2, 7, rnd, 0.28, 3);
          for (let i = 0; i < 2; i++) {
            const ang = rnd() * 6;
            shard(ice, new THREE.Matrix4().makeTranslation(f.x + Math.cos(ang) * r * 0.7, base - 1.2, f.z + Math.sin(ang) * r * 0.7), r * 0.34, r * 0.12, r * (0.5 + rnd() * 0.6) + 1.4, 5, rnd, 0.3);
          }
        } else {
          islet(ctx, rnd, f.x, base, f.z, r, r * (0.7 + rnd() * 0.5), r * (0.7 + rnd() * 0.8), s * 0.21);
          if (rnd() < 0.4) beacon(ctx, f.x, base + r * 1.6 + 1.8, f.z, rnd);
        }
        n++;
      }
      // shore lights further out: a station's lamps on the rise
      for (let s = a + 14; s < b; s += 78 + rnd() * 40) {
        const f0 = mainFrame(ctx, s, 0, 0);
        const f = mainFrame(ctx, s, side * (f0.halfWidth + 62 + rnd() * 60), 0);
        const g = ctx.ground.heightAt(f.x, f.z);
        if (g < f0.cy + 1 || !free(f.x, g + 2, f.z, 4, s)) continue;
        paintAt(ctx, 'steel', f.x, f.z).cylAt(f.x, g - 0.5, f.z, 0.22, 0.12, 6.4, 4, 'none');
        lantern({ frame: paintAt(ctx, 'steel', f.x, f.z), glow: ctx.kit.emissive(PAL.work, 3.4, f.x, f.z), lite: true }, f.x, g + 6.2, f.z, 0.72);
        n++;
      }
    }
  }
  for (const [s, side, off, span, h] of [[3205, 1, 46, 30, 19], [3668, 1, 52, 26, 16], [4455, -1, 50, 34, 22]] as const) {
    const f0 = mainFrame(ctx, s, 0, 0);
    const f = mainFrame(ctx, s, side * (f0.halfWidth + off), 0);
    if (!free(f.x, f0.cy + 4, f.z, 10, s)) continue;
    const g = ctx.ground.heightAt(f.x, f.z);
    iceArch(ctx, f.x, Math.max(f0.cy, Math.min(g, f0.cy + 8)), f.z, f.yaw + side * 0.5, span, h, s * 0.01);
    n++;
  }
  return n;
}

/** The ramps of the main loop that carry lit lips (their lines and lip lamps are the ramp visuals', gameplay/ramps.ts). */
function rampLips(ctx: BuildContext): number {
  return ctx.layout.ramps.filter((def) => def.branch === 0 && !def.catastrophe && def.kind !== 'reef').length;
}

export interface CascadeStats { streams: number; skerries: number; lips: number; skerrySites: SkerrySite[] }
let last: CascadeStats = { streams: 0, skerries: 0, lips: 0, skerrySites: [] };
export const cascadeStats = (): CascadeStats => last;

/**
 * Where the main loop's left wall folds past the hidden loop under the first switchback, its face is one flat pane of ice beside
 * one of bare rock with a hairline between them. A buttress of broken, bedded rock stands up out of the water against it,
 * short of the channel's edge and of the loop behind.
 */
function buttress(ctx: BuildContext): void {
  // distance, how far beyond the left edge, half length, half depth, summit over the water
  const knots = [[3735.5, 6.6, 4, 2.9, 11], [3741.5, 5.8, 5, 3, 20.5], [3748, 6.3, 4.4, 3.2, 15], [3753.8, 5.6, 3.4, 2.7, 8]] as const;
  for (const [s, out, rx, rz, high] of knots) {
    const c = mainFrame(ctx, s, 0, 0);
    const f = mainFrame(ctx, s, -(c.halfWidth + out), 0);
    const n = mainFrame(ctx, s + 4, -(c.halfWidth + out), 0);
    const yaw = Math.atan2(-(n.z - f.z), n.x - f.x);
    const rock = ctx.kit.terrain('rock', f.x, f.z);
    rock.waterY = c.cy;
    crag(rock, { x: f.x, z: f.z, y0: c.cy - 3, y1: c.cy + high, rx, rz, yaw, seed: Math.round(s * 7), layers: high > 12 ? 5 : 3 });
  }
}

export const buildFrostmawCascade: SceneryModule = (ctx) => {
  const owned = new Owned();
  const rnd = ctx.rng('cascade');
  const st = streams(ctx, rnd, owned);
  const sk = skerries(ctx, rnd);
  buttress(ctx);
  farWater(ctx, ctx.rng('cascade:far'), sk);
  const li = rampLips(ctx);
  last = { streams: st, skerries: sk.length, lips: li, skerrySites: sk };
  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); } });
};
