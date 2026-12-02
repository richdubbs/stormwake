/**
 * CALDERA ABYSS, GEYSER BAY (SECTORS.geyserBay): jagged basalt sea arches over the S-bends, basalt organ pipes and spires on the
 * cliffs, the lava shelf of the Great Geyser straight, and the geysers themselves.
 *
 * THE GEYSERS follow the layout: the plumes stand at the layout's jet boosters and stone ramps of the bay (landmark fallbacks
 * until they are placed, see sites.ts). A plume is a steady low column (the booster is always on, GEYSER_IDLE of the height) that
 * swells in a smooth eruption (flash.ts geyserEnvelope: smoothstep attack, hold, release, one per GEYSER_PERIOD_S per vent, vents
 * staggered) and is a pure function of SIM time (world.time; the menu backdrop passes its own clock), so every client sees the
 * same plume at the same moment, like the gates and the beat clock. The vent glow and the light follow the same envelope. The plume
 * is translucent (alpha <= 0.5 at the core) so the straight behind it still reads, and it thins within 32 m of the camera.
 *
 * Sea arches clear the water by at least 34 m at the crown and stand only on the S-bends, never over a straight, so no boat
 * thrown by a geyser reaches them.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, SceneryModule } from '../kit/types';
import {
  PAL, SECTORS, STRETCHES, calderaS, column, scaled, site, spire, xf,
} from './common';
import { drapeRibbon, type PathPoint } from './drape';
import { SWELLS, geyserEnvelope } from './flash';
import {
  buildSprites, calderaFx, createEmberMaterial, createGlowPadMaterial, createLavaMaterial, createPlumeMaterial, ownedPart, shared,
  spriteMesh, writeVentEnvelope, type CalderaFx, type SpriteSeed,
} from './fxKit';
import { geyserSites, type GeyserSite } from './sites';
import { WIND } from './world';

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

/** One natural bridge across the channel at s: a rough rock ring lofted along a half ellipse, with stalactites and a glowing seam. */
export function buildArch(ctx: BuildContext, s: number, seed: number, base?: number): ArchInfo {
  const f = site(ctx, s, 0, 0);
  const aL = Math.min(wallAt(ctx, s, -1, 20), f.halfWidth + 14);
  const aR = Math.min(wallAt(ctx, s, 1, 20), f.halfWidth + 14);
  const a = (aL + aR) / 2;
  const c = (aR - aL) / 2;
  const ys = (base ?? f.cy) + 20;
  const b = 16;
  const t = 7.5;
  const depth = 15;
  const tx = f.tx / (Math.hypot(f.tx, f.tz) || 1);
  const tz = f.tz / (Math.hypot(f.tx, f.tz) || 1);
  const rows = 15;
  const cols = 5;
  const pts = new Float32Array(rows * cols * 3);
  const seam = new Float32Array(rows * 2 * 3);
  const inner = (th: number, k: number): [number, number] => {
    const j = 1 + 0.07 * Math.sin(th * 5 + seed * 3 + k) + 0.04 * Math.sin(th * 11 + seed);
    return [(a - 0.2) * j * Math.cos(th), (b - 0.2) * j * Math.sin(th)];
  };
  for (let i = 0; i < rows; i++) {
    const th = (Math.PI * i) / (rows - 1);
    const [iu, iv] = inner(th, 0);
    const ou = (a + t) * Math.cos(th) * (1 + 0.05 * Math.sin(th * 7 + seed));
    const ov = (b + t * 0.9) * Math.sin(th) + (th < 0.05 || th > Math.PI - 0.05 ? -30 : 0);
    // the ring's cross-section, front-inner, front-outer, back-outer, back-inner, front-inner
    const corners: Array<[number, number, number]> = [
      [iu, iv, -depth / 2], [ou, ov, -depth / 2 * 0.9], [ou, ov, depth / 2 * 0.9], [iu, iv, depth / 2], [iu, iv, -depth / 2],
    ];
    corners.forEach(([u, v, d], k) => {
      const o = (i * cols + k) * 3;
      pts[o] = f.cx + f.rx * (c + u) + tx * d;
      pts[o + 1] = ys + v + (th < 0.05 || th > Math.PI - 0.05 ? -2 : 0);
      pts[o + 2] = f.cz + f.rz * (c + u) + tz * d;
    });
    const so = i * 6;
    seam[so] = f.cx + f.rx * (c + iu * 0.985) + tx * (depth * 0.5 - 0.5);
    seam[so + 1] = ys + iv * 0.985;
    seam[so + 2] = f.cz + f.rz * (c + iu * 0.985) + tz * (depth * 0.5 - 0.5);
    seam[so + 3] = f.cx + f.rx * (c + iu * 0.985) + tx * (depth * 0.5 - 1.5);
    seam[so + 4] = ys + iv * 0.985;
    seam[so + 5] = f.cz + f.rz * (c + iu * 0.985) + tz * (depth * 0.5 - 1.5);
  }
  const rock = ctx.kit.surface('rock', f.cx, f.cz, ctx.q.castShadow);
  rock.grid(rows, cols, pts, { closeCols: false, flip: true });
  // glowing seam on the intrados (the registry's archRibs: dim, wide, slow to pass)
  ctx.kit.emissive(PAL.magma, 1.4, f.cx, f.cz).grid(rows, 2, seam, { flip: false });
  // stalactites under the crown
  const rnd = ctx.rng(`arch:${seed}`);
  for (let k = 0; k < 7; k++) {
    const th = Math.PI * (0.18 + 0.64 * rnd());
    const [iu, iv] = inner(th, 1);
    const x = f.cx + f.rx * (c + iu) + tx * (rnd() - 0.5) * depth * 0.7;
    const z = f.cz + f.rz * (c + iu) + tz * (rnd() - 0.5) * depth * 0.7;
    const h = 3 + rnd() * 5;
    rock.cyl(xf(x, ys + iv - h + 0.6, z, 1, -1, 1), 0.9 + rnd() * 0.5, 0.05, h, 6, 'none');
  }
  // organ pipes down both abutments
  for (const side of [-1, 1] as const) {
    const u = side < 0 ? -aL : aR;
    for (let k = 0; k < 5; k++) {
      if (ctx.quality === 'low' && k % 2 === 1) continue; // low: three organ pipes an abutment, not five
      const p = site(ctx, s + (k - 2) * 2.8, side * (Math.abs(u) + 0.4 + rnd() * 0.8), 0);
      column(rock, p.x, p.cy - 1, p.z, 1.5, 1.25, 22 + rnd() * 6, 6, p.yaw);
    }
  }
  return { s, crown: ys + b - (base ?? f.cy), clearance: ys + b - (base ?? f.cy), span: aL + aR };
}

// ───────────────────────────── cliffs ─────────────────────────────

/** Basalt organ pipes along the foot of the cliffs (every 9 m, the registry's basaltColumns) and spires on the crest. */
export function buildCliffs(ctx: BuildContext, s0: number, s1: number, skip: readonly number[], tag = 'bay:cliffs'): { columns: number; spires: number } {
  const rnd = ctx.rng(tag);
  let columns = 0;
  let spires = 0;
  // every 9 m (the registry's basaltColumns); every 18 m on low, where the rock chunks are the preset's biggest static cost
  const colStep = ctx.quality === 'low' ? 18 : 9;
  for (let s = s0 + 8; s < s1; s += colStep) {
    if (skip.some((a) => Math.abs(a - s) < 14)) continue;
    for (const side of [-1, 1] as const) {
      if (rnd() < 0.18) continue;
      const u = wallAt(ctx, s, side, 6);
      if (u > site(ctx, s, 0, 0).halfWidth + 30) continue;
      const p = site(ctx, s, side * (u + 0.5), 0);
      const h = 12 + rnd() * 20;
      const rock = ctx.kit.surface('rock', p.x, p.z, false);
      column(rock, p.x, site(ctx, s, side * site(ctx, s, 0, 0).halfWidth, 0).y - 1.5, p.z, 1.6 + rnd() * 0.6, 1.3, h, 6, rnd() * 3);
      columns++;
    }
  }
  for (let s = s0 + 20; s < s1; s += colStep * 5.8) {
    if (skip.some((a) => Math.abs(a - s) < 30)) continue;
    for (const side of [-1, 1] as const) {
      const u = wallAt(ctx, s + (side > 0 ? 17 : 0), side, 30);
      if (u > site(ctx, s, 0, 0).halfWidth + 50) continue;
      const p = site(ctx, s + (side > 0 ? 17 : 0), side * (u + 5 + rnd() * 18), 0);
      const gy = ctx.ground.heightAt(p.x, p.z);
      if (gy < p.cy + 10) continue;
      spire(ctx.kit.surface('rock', p.x, p.z, ctx.q.castShadow), p.x, gy - 1.5, p.z, 3 + rnd() * 3, 14 + rnd() * 22, 3, (rnd() - 0.5) * 0.25, rnd() * 6, 6);
      spires++;
    }
  }
  return { columns, spires };
}

// ───────────────────────────── the lava shelf ─────────────────────────────

/** The Great Geyser straight is a shelf of cooling lava at +10 m: glowing cracked ledges along both banks. */
function buildShelf(ctx: BuildContext, fx: CalderaFx): void {
  const lava = shared(fx, 'lava:pool', () => createLavaMaterial(fx, 'pool'));
  const st = STRETCHES.greatGeyserStraight;
  for (const side of [-1, 1] as const) {
    const path: PathPoint[] = [];
    for (let s = st.s0 - 20; s <= st.s1 + 30; s += 12) {
      const f = site(ctx, s, 0, 0);
      const p = site(ctx, s, side * (f.halfWidth + 9 + 3 * Math.sin(s * 0.05)), 0);
      path.push({ x: p.x, z: p.z });
    }
    drapeRibbon(ctx.kit.custom(lava, path[0]!.x, path[0]!.z), path, (x, z) => ctx.ground.heightAt(x, z), { halfWidth: (t) => 4 + 3 * Math.sin(t * 9), lift: 0.35, cols: 5, crown: 0.2 });
  }
}

// ───────────────────────────── geysers ─────────────────────────────

const PLUME_LOOK = { base: [1.7, 0.85, 0.42] as [number, number, number], top: [0.78, 0.7, 0.66] as [number, number, number], alpha: 0.085 };

function buildGeysers(ctx: BuildContext, fx: CalderaFx): GeyserSite[] {
  const sites = geyserSites(ctx);
  const rnd = ctx.rng('bay:geysers');
  const seeds: SpriteSeed[] = [];
  const heights: number[] = [];
  const ranges: Array<[number, number]> = [];
  const emberSeedsAll: SpriteSeed[] = [];
  sites.forEach((g, vi) => {
    const f = site(ctx, g.s, 0, 0);
    const p = site(ctx, g.s, g.u, 0);
    const wy = p.y;
    heights.push(g.height);
    const from = seeds.length;
    const n = scaled(g.onLine ? 34 : 20, ctx.q.density, 10);
    for (let i = 0; i < n; i++) {
      const ang = rnd() * Math.PI * 2;
      const rad = Math.sqrt(rnd()) * (g.onLine ? 2.6 : 1.7);
      seeds.push({
        x: p.x, y: wy + 0.5, z: p.z, vx: Math.cos(ang) * rad, vy: 0.55 + rnd() * 0.45, vz: Math.sin(ang) * rad,
        size: (g.onLine ? 5.5 : 3.6) * (0.7 + rnd() * 0.6), life: 3.4 + rnd() * 2.2, phase: rnd(), seed: rnd(), vent: vi,
      });
    }
    ranges.push([from, seeds.length]);
    // the updraft: embers rising with the plume (over the Great Geyser it leads the eye up to the chain of cores)
    for (let i = 0; i < scaled(g.great ? 46 : 22, ctx.q.density, 8); i++) {
      emberSeedsAll.push({
        x: p.x + (rnd() - 0.5) * 6, y: wy + 1 + rnd() * 6, z: p.z + (rnd() - 0.5) * 6,
        vx: WIND.x * 0.8 + (rnd() - 0.5) * 2, vy: 5 + rnd() * 7, vz: WIND.z * 0.8 + (rnd() - 0.5) * 2,
        size: 0.18 + rnd() * 0.22, life: 4 + rnd() * 3, phase: rnd(), seed: rnd(),
      });
    }
    // vent glow, a sinter ring round the mouth and (on the banks) the cone itself
    const em = ctx.kit.emissive(PAL.magmaHot, 3.4, p.x, p.z);
    if (g.onLine) {
      // on the line the spout is a jet on the water: a glowing ring of hot rock studs round it, set in the water at 7 m
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        em.boxAt(p.x + Math.cos(a) * 7.5, wy + 0.2, p.z + Math.sin(a) * 7.5, 1.1, 0.4, 0.8, a);
      }
    } else {
      const gy = ctx.ground.heightAt(p.x, p.z);
      ctx.kit.surface('rock', p.x, p.z, ctx.q.castShadow).lathe(xf(p.x, gy - 0.6, p.z), [0, 0, 8.5, 0, 6.2, 2.2, 3.4, 5.5, 2.4, 7.4, 1.9, 7.4], 10);
      em.cylAt(p.x, gy + 7.2, p.z, 1.9, 1.9, 0.5, 8, 'top');
    }
    void f;
    // the glow pad on the water / ground around the mouth, a light that follows the eruption, a constant mist volume
    ctx.lights.add({
      x: p.x, y: wy + 3, z: p.z, color: PAL.magmaHot, intensity: g.onLine ? 1100 : 640, distance: g.onLine ? 62 : 44, volumetric: 0.55,
      pulse: () => 0.62 + 0.38 * geyserEnvelope(fx.sim, g.index),
    });
    ctx.mist.push({ x: p.x, y: wy, z: p.z, radius: g.onLine ? 20 : 12, height: g.onLine ? 26 : 16, density: g.onLine ? 0.42 : 0.28 });
  });

  const plumeGeo = buildSprites(seeds, 10, heights);
  const plumeMat = shared(fx, 'plume', () => createPlumeMaterial(fx, PLUME_LOOK));
  // a hand-set distance: the plumes are what the eye finds down the straight (also keeps them out of the cosmetic governor)
  const plume = spriteMesh(ctx, 'caldera:geyserPlume', plumeGeo, plumeMat, { renderOrder: 7, cullDist: 900 });
  const emberGeo = buildSprites(emberSeedsAll, 6);
  const embers = spriteMesh(ctx, 'caldera:motes', emberGeo, shared(fx, 'embers', () => createEmberMaterial(fx)), { renderOrder: 9, cullDist: 620 });
  // glow pads on the water around the on-line vents
  const padGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const padMat = shared(fx, 'pad:vent', () => createGlowPadMaterial(fx, SWELLS.vent, PAL.magma, 1.6));
  const pads: THREE.Mesh[] = [];
  sites.forEach((g) => {
    const p = site(ctx, g.s, g.u, 0);
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.name = 'caldera:ventPad';
    pad.position.set(p.x, g.onLine ? p.y + 0.1 : ctx.ground.heightAt(p.x, p.z) + 0.1, p.z);
    pad.scale.setScalar(g.onLine ? 26 : 16);
    pad.renderOrder = 4;
    pad.userData.cullDist = 520;
    ctx.root.add(pad);
    pads.push(pad);
  });
  ownedPart(ctx, [plume, embers, ...pads], [plumeGeo, emberGeo, padGeo], () => {
    for (let i = 0; i < sites.length; i++) {
      const [a, b] = ranges[i]!;
      writeVentEnvelope(plumeGeo, a * 4, b * 4, geyserEnvelope(fx.sim, sites[i]!.index));
    }
  });
  return sites;
}

export interface GeyserBayInfo { arches: ArchInfo[]; columns: number; spires: number; geysers: GeyserSite[] }

let lastInfo: GeyserBayInfo | null = null;
/** What the last build made (tests). */
export const geyserBayInfo = (): GeyserBayInfo | null => lastInfo;

export const geyserBayModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const arches = archSites().map((s, i) => buildArch(ctx, s, i + 1));
  const { columns, spires } = buildCliffs(ctx, SECTORS.geyserBay.s0, SECTORS.geyserBay.s1, arches.map((a) => a.s));
  buildShelf(ctx, fx);
  const geysers = buildGeysers(ctx, fx);
  lastInfo = { arches, columns, spires, geysers };
};
