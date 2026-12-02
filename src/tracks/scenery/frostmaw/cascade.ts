/**
 * Meltwater switchbacks and the bay: the terrace steps (two 8 m drops), the Meltwater Cascade (a 16 m staircase between two
 * hairpins) and Skerry Bay.
 *
 *  - Meltwater streams: thin waterfall sheets falling down the walls beside every drop of the plan (plus a standing mist volume
 *    at each foot, constant density), registered for the ambience.
 *  - Skerries: ice-capped rock islets on the shallows outside the bay's channel (clear of the Ice-Bridge Vault's mouth), each with a
 *    lantern so the water's edge reads in the dark.
 *  - Ramp lips: a lit crest bar and two lantern posts on the lip of every wood and stone ramp of the main loop (the reef swells have
 *    theirs in strait.ts), so a jump is a lit line against the black water. The calving's slab ramp is left to the glacier.
 */
import * as THREE from 'three/webgpu';
import { createRampPose } from '../../ramps';
import { LFrame } from '../dynamic/propGeo';
import type { BuildContext, SceneryModule } from '../kit/types';
import { FROST_SECRET_SPOTS } from '../../layouts/frostmaw/landmarks';
import { PAL, Owned, mainFrame, shared } from './kit';
import { planMarkers } from './plan';
import { lamp, wallPoint } from './props';

export const STREAM_RANGES: ReadonlyArray<readonly [number, number]> = [[1495, 2008], [3765, 4342]];
export const BAY_RANGE: readonly [number, number] = [3115, 3760];
/** Least clear water (m) between a skerry's footprint and the edge of the channel. */
export const SKERRY_CLEAR = 2.5;

const vault = FROST_SECRET_SPOTS.find((x) => x.id === 'vault')!;
const inVault = (s: number, side: 1 | -1): boolean =>
  side === vault.side && ((s > vault.mouth[0] - 25 && s < vault.mouth[1] + 25) || (s > vault.rejoin[0] - 25 && s < vault.rejoin[1] + 5));

function streams(ctx: BuildContext, rnd: () => number, owned: Owned): number {
  const plan = planMarkers(ctx.spline);
  let n = 0;
  for (const run of plan.drops) {
    if (!STREAM_RANGES.some(([a, b]) => run.s0 >= a && run.s1 <= b)) continue;
    for (const side of [-1, 1] as const) {
      const s = (run.s0 + run.s1) / 2 + (rnd() - 0.5) * 10;
      const H = Math.max(10, Math.min(22, 10 + (run.s1 - run.s0) * 0.1));
      const w = wallPoint(ctx, s, side, H);
      if (!w) continue;
      const width = 3 + rnd() * 3.5;
      const sheet = ctx.fx.waterfall({ width, height: H, steps: 3, flow: 1, foam: 0.6, tint: '#bfe9ff', sheer: 0.5, bow: 0.7 });
      sheet.position.set(w.x + w.nx * 0.5, w.y, w.z + w.nz * 0.5);
      sheet.rotation.y = Math.atan2(w.nx, w.nz);
      sheet.name = `frostmaw:fall${n}`;
      owned.add(ctx.root, sheet);
      const foot = mainFrame(ctx, s, 0, 0).cy;
      ctx.waterfalls.push({ x: w.x, y: foot + 2, z: w.z, radius: 60, kind: 'waterfall' });
      ctx.mist.push({ x: w.x + w.nx * 4, y: foot, z: w.z + w.nz * 4, radius: 13, height: 9, density: 0.35 });
      lamp(ctx, w.x + w.nx * 3, foot + 4, w.z + w.nz * 3, PAL.iceGlow, 220, 32, rnd, { volumetric: 0.2 });
      n++;
    }
  }
  return n;
}

/** A skerry: its main-line s, its side, the offset from the line (m, signed to its side), the islet's footprint radius (m) and the channel's half width there. */
export interface SkerrySite { s: number; side: 1 | -1; u: number; x: number; z: number; radius: number; halfWidth: number }

function skerries(ctx: BuildContext, rnd: () => number): SkerrySite[] {
  const mats = shared(ctx);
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
    const rock = ctx.kit.custom(mats.paint('rock'), f.x, f.z, true);
    rock.sphereAt(f.x, f0.cy - 3.2, f.z, rx, hy + 3.2, rz, 9, 6);
    ctx.kit.custom(mats.paint('snow'), f.x, f.z, true).sphereAt(f.x, f0.cy + hy * 0.62, f.z, rx * 0.8, hy * 0.5, rz * 0.8, 9, 5);
    const ice = ctx.kit.custom(mats.ice, f.x, f.z, false);
    ice.cyl(new THREE.Matrix4().makeTranslation(f.x + rx * 0.25, f0.cy + hy * 0.7, f.z), 1.4, 0.1, 6 + rnd() * 5, 5, 'bottom');
    ctx.kit.emissive(PAL.lantern, 3.4, f.x, f.z).sphereAt(f.x, f0.cy + hy + 1.6, f.z, 0.5, 0.6, 0.5, 6, 4);
    ctx.kit.custom(mats.paint('steel'), f.x, f.z, false).cylAt(f.x, f0.cy + hy * 0.8, f.z, 0.12, 0.1, 1.9, 5);
    lamp(ctx, f.x, f0.cy + hy + 1.6, f.z, PAL.lantern, 300, 46, rnd, { volumetric: 0.4 });
    sites.push({ s, side, u, x: f.x, z: f.z, radius: Math.max(rx, rz), halfWidth: f0.halfWidth });
  }
  return sites;
}

function rampLips(ctx: BuildContext, rnd: () => number): number {
  let n = 0;
  for (const def of ctx.layout.ramps) {
    if (def.branch !== 0 || def.catastrophe || def.kind === 'reef') continue;
    const pose = createRampPose(def, ctx.spline);
    const F = new LFrame(pose.x, pose.y, pose.z, Math.atan2(-pose.fx, -pose.fz));
    const W = def.width; const L = def.length; const H = def.height;
    ctx.kit.emissive(PAL.lanternCore, 2.8, pose.x, pose.z).box(F.m(0, H + 0.16, -L / 2 + 0.35, W, 0.2, 0.7));
    for (const side of [-1, 1]) {
      const e = F.point(side * (W / 2 + 0.7), H + 1.3, -L / 2 + 0.7, new THREE.Vector3());
      ctx.kit.custom(shared(ctx).paint('steel'), e.x, e.z, false).cyl(F.m(side * (W / 2 + 0.7), 0, -L / 2 + 0.7), 0.14, 0.1, H + 1.2, 5, 'top');
      ctx.kit.emissive(PAL.lantern, 3.4, e.x, e.z).sphereAt(e.x, e.y, e.z, 0.4, 0.46, 0.4, 6, 4);
      lamp(ctx, e.x, e.y, e.z, PAL.lantern, 300, 46, rnd, { volumetric: 0.5 });
    }
    n++;
  }
  return n;
}

export interface CascadeStats { streams: number; skerries: number; lips: number; skerrySites: SkerrySite[] }
let last: CascadeStats = { streams: 0, skerries: 0, lips: 0, skerrySites: [] };
export const cascadeStats = (): CascadeStats => last;

export const buildFrostmawCascade: SceneryModule = (ctx) => {
  const owned = new Owned();
  const rnd = ctx.rng('cascade');
  const st = streams(ctx, rnd, owned);
  const sk = skerries(ctx, rnd);
  const li = rampLips(ctx, rnd);
  last = { streams: st, skerries: sk.length, lips: li, skerrySites: sk };
  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); } });
};
