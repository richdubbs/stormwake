/**
 * CALDERA ABYSS: the world round the whole lap. The volcano crowns and their ash plumes, lava runnels down the cones, the
 * underlit ash-cloud canopy, drifting embers (world-space sprites in windows along the course), floating slag on the water and the
 * magma underlight sources of the light pool.
 *
 * Embers are NEVER a lens layer: each is a sprite with a position and a size in metres (0.14 to 0.34 m), additive (it cannot hide
 * anything it overlaps), fading to nothing within 9 m of the camera and beyond 560 m, so the density the lap carries is about one
 * ember per 4 m of channel and the next 150 m of route always reads through them.
 */
import * as THREE from 'three/webgpu';
import { aimSpot } from '../kit/types';
import type { BuildContext, SceneryModule } from '../kit/types';
import {
  buildSprites, calderaFx, createEmberMaterial, createHaloMaterial, createSteamMaterial, createLavaMaterial, ownedPart, shared,
  spriteMesh, type CalderaFx, type SpriteSeed,
} from './fxKit';
import { drapeRibbon, type PathPoint } from './drape';
import { SWELLS, swellPulse } from './flash';
import { PAL, scaled, site, siteScratch, xf } from './common';
import { VOLCANOES, calderaTerrainStyle } from './terrainStyle';
import { inCave } from './sites';

/** The wind that carries the embers and the ash (m/s): from the north-west toward the south-east, the way the plumes lean. */
export const WIND = { x: 3.0, z: 1.4 } as const;

/** Absolute height of the land at (x, z) far from the course (the volcano flanks are only there). */
const farLand = (x: number, z: number): number => calderaTerrainStyle.land(x, z, 5000, 0);

const ASH_LOOK = { base: [1.35, 0.55, 0.24] as [number, number, number], top: [0.3, 0.26, 0.26] as [number, number, number], alpha: 0.4 };

// ───────────────────────────── embers ─────────────────────────────

export const EMBER_WINDOW_M = 420;

/** The ember sprites of the window [s0, s1) of the lap (pure given the rng). */
export function emberSeeds(ctx: BuildContext, s0: number, s1: number, count: number, rnd: () => number): SpriteSeed[] {
  const seeds: SpriteSeed[] = [];
  for (let i = 0; i < count; i++) {
    const s = s0 + (s1 - s0) * rnd();
    const f = siteScratch(ctx, s, 0, 0);
    const lat = (rnd() * 2 - 1) * Math.min(85, f.halfWidth * 1.5 + 18);
    const p = site(ctx, s, lat, 0);
    const wy = site(ctx, s, Math.max(-f.halfWidth, Math.min(f.halfWidth, lat)), 0).y;
    const k = 0.6 + rnd() * 0.6;
    seeds.push({
      x: p.x, y: wy + 0.6 + rnd() * rnd() * 38, z: p.z,
      vx: WIND.x * k + (rnd() - 0.5) * 1.2, vy: 0.9 + rnd() * 1.5, vz: WIND.z * k + (rnd() - 0.5) * 1.2,
      size: 0.14 + rnd() * 0.2, life: 6 + rnd() * 6, phase: rnd(), seed: rnd(),
    });
  }
  return seeds;
}

function buildEmbers(ctx: BuildContext, fx: CalderaFx): void {
  const mat = shared(fx, 'embers', () => createEmberMaterial(fx));
  const lap = ctx.spline.mainLength;
  const n = Math.ceil(lap / EMBER_WINDOW_M);
  const meshes: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  for (let k = 0; k < n; k++) {
    const s0 = k * EMBER_WINDOW_M;
    const s1 = Math.min(lap, s0 + EMBER_WINDOW_M);
    const seeds = emberSeeds(ctx, s0, s1, scaled(110, ctx.q.density, 20), ctx.rng(`embers:${k}`));
    const geo = buildSprites(seeds, 4);
    geos.push(geo);
    // the drop regexp of budgetConfig (`:motes$`) removes them on Low
    meshes.push(spriteMesh(ctx, 'caldera:motes', geo, mat, { renderOrder: 9, cullDist: 620 }));
  }
  ownedPart(ctx, meshes, geos);
}

// ───────────────────────────── volcanoes ─────────────────────────────

function buildVolcanoes(ctx: BuildContext, fx: CalderaFx): void {
  const halo = shared(fx, 'halo:volcano', () => createHaloMaterial(fx, SWELLS.volcano, '#ff5a14', 1.0, '#ffb040', 1.8));
  const ash = shared(fx, 'steam:ash', () => createSteamMaterial(fx, ASH_LOOK, 'caldera:ash'));
  const haloSeeds: SpriteSeed[] = [];
  const ashSeeds: SpriteSeed[] = [];
  const rnd = ctx.rng('volcanoes');
  // low: the flows on the cones use the pool's lava (one lava material fewer is one static chunk fewer)
  const lava = ctx.quality === 'low' ? shared(fx, 'lava:pool', () => createLavaMaterial(fx, 'pool')) : shared(fx, 'lava:river', () => createLavaMaterial(fx, 'river'));
  VOLCANOES.forEach(([cx, cz, r, h], i) => {
    const top = farLand(cx, cz);
    // the crater glow: a broad orange halo and a small hot core, both above the rim
    haloSeeds.push({ x: cx, y: top + 6, z: cz, vx: 0, vy: 0, vz: 0, size: r * 0.9, life: 1, phase: 0, seed: i * 0.13 });
    haloSeeds.push({ x: cx, y: top + 14, z: cz, vx: 0, vy: 0, vz: 0, size: r * 0.28, life: 1, phase: 0.75, seed: i * 0.13 + 0.05 });
    // the ash column: a rising, leaning stack of puffs
    for (let k = 0; k < scaled(14, ctx.q.density, 6); k++) {
      ashSeeds.push({
        x: cx + (rnd() - 0.5) * r * 0.08, y: top + 20, z: cz + (rnd() - 0.5) * r * 0.08,
        vx: WIND.x * (1.5 + rnd()) , vy: 7 + rnd() * 5, vz: WIND.z * (1.5 + rnd()),
        size: r * (0.22 + rnd() * 0.18), life: 90 + rnd() * 60, phase: rnd(), seed: rnd(),
      });
    }
    // lava runnels from the crater down the flank (two per cone), draped on the land
    for (let k = 0; k < 2; k++) {
      const ang = (k * 2.4 + i * 1.3) % (Math.PI * 2);
      const path: PathPoint[] = [];
      for (let j = 0; j <= 10; j++) {
        const d = r * (0.05 + 0.5 * (j / 10));
        const a = ang + Math.sin(j * 0.9 + i) * 0.07;
        path.push({ x: cx + Math.cos(a) * d, z: cz + Math.sin(a) * d });
      }
      const g = ctx.kit.custom(lava, cx, cz);
      drapeRibbon(g, path, farLand, { halfWidth: (t) => 12 + 22 * t, lift: 5 + h * 0.012, cols: 5, crown: 1.2, rows: 24 });
    }
  });
  const meshes: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const haloGeo = buildSprites(haloSeeds, 600);
  const ashGeo = buildSprites(ashSeeds, 600);
  geos.push(haloGeo, ashGeo);
  // far things the haze may not hide: they carry their own distance (a number here also exempts them from the draw governor)
  const halo1 = spriteMesh(ctx, 'caldera:volcano', haloGeo, halo, { renderOrder: 2, cullDist: 3600, frustumCulled: false });
  const ash1 = spriteMesh(ctx, 'caldera:ashPlume', ashGeo, ash, { renderOrder: 3, cullDist: 3000, frustumCulled: false });
  meshes.push(halo1, ash1);
  ownedPart(ctx, meshes, geos);
}

// ───────────────────────────── cloud canopy ─────────────────────────────

/** A ceiling of ash cloud underlit orange: big soft puffs 250 to 420 m over the water, in windows along the lap. */
function buildCanopy(ctx: BuildContext, fx: CalderaFx): void {
  const ash = shared(fx, 'steam:ash', () => createSteamMaterial(fx, ASH_LOOK, 'caldera:ash'));
  const lap = ctx.spline.mainLength;
  const win = 700;
  const meshes: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  for (let k = 0; k * win < lap; k++) {
    const rnd = ctx.rng(`canopy:${k}`);
    const seeds: SpriteSeed[] = [];
    for (let i = 0; i < scaled(7, ctx.q.density, 3); i++) {
      const s = k * win + rnd() * win;
      const f = site(ctx, s, (rnd() * 2 - 1) * 380, 0);
      seeds.push({
        x: f.x, y: f.cy + 260 + rnd() * 170, z: f.z, vx: WIND.x * 2.4, vy: 0.3, vz: WIND.z * 2.4,
        size: 260 + rnd() * 180, life: 160 + rnd() * 80, phase: rnd(), seed: rnd(),
      });
    }
    const geo = buildSprites(seeds, 320);
    geos.push(geo);
    meshes.push(spriteMesh(ctx, 'caldera:cloudCanopy', geo, ash, { renderOrder: 1, cullDist: 1500 }));
  }
  ownedPart(ctx, meshes, geos);
}

// ───────────────────────────── slag floats ─────────────────────────────

/** Dark slag and pumice floating at the edges of the channel (cosmetic: `:buoys$` is a dropped family on Medium and Low). */
function buildSlag(ctx: BuildContext): void {
  const n = scaled(260, ctx.q.density, 40);
  const geo = new THREE.CylinderGeometry(1, 0.8, 0.45, 6, 1);
  const mesh = new THREE.InstancedMesh(geo, ctx.materials.surface('rock'), n);
  mesh.name = 'caldera:buoys';
  const rnd = ctx.rng('slag');
  const lap = ctx.spline.mainLength;
  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const s = rnd() * lap;
    const f = siteScratch(ctx, s, 0, 0);
    const side = rnd() < 0.5 ? -1 : 1;
    const u = side * (f.halfWidth - 1.8 - rnd() * 6);
    const p = site(ctx, s, u, 0);
    const sc = 0.4 + rnd() * rnd() * 1.4;
    m.copy(xf(p.x, p.y - 0.12, p.z, sc, sc * 0.8, sc, rnd() * 6.28));
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  ctx.root.add(mesh);
  ownedPart(ctx, [mesh], [geo]);
}

// ───────────────────────────── underlight ─────────────────────────────

/** Spacing of the magma underlight spot sources along the open lap (m): one on alternating banks. */
export const UNDERLIGHT_EVERY_M = 110;

/**
 * Spot sources that lay a magma-orange wash on the water and the hulls: from 9 m up on a bank, aimed at the water just inside
 * the opposite half of the channel, breathing on the registry's underlight swell (at most 1.1 Hz, depth 0.18).
 */
function buildUnderlight(ctx: BuildContext): void {
  const lap = ctx.spline.mainLength;
  let k = 0;
  for (let s = 40; s < lap; s += UNDERLIGHT_EVERY_M) {
    if (inCave(ctx, s)) continue;
    const side = k % 2 === 0 ? -1 : 1;
    const f = siteScratch(ctx, s, 0, 0);
    const hw = f.halfWidth;
    const wy = site(ctx, s, side * hw, 0).y;
    const a = site(ctx, s, side * (hw + 5), 0);
    const b = site(ctx, s + 14, -side * hw * 0.35, 0);
    ctx.lights.add({
      x: a.x, y: wy + 9, z: a.z, color: PAL.magma, intensity: 1500, distance: 95,
      spot: aimSpot(a.x, wy + 9, a.z, b.x, b.y, b.z, 0.75, 0.5), volumetric: 0.5,
      pulse: swellPulse(SWELLS.underlight, k * 1.3),
    });
    k++;
  }
}

export const worldModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  buildEmbers(ctx, fx);
  buildVolcanoes(ctx, fx);
  buildCanopy(ctx, fx);
  buildSlag(ctx);
  buildUnderlight(ctx);
};
