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
import { buildSprites, calderaFx, createEmberMaterial, createSteamMaterial, ownedPart, shared, spriteMesh, type CalderaFx, type SpriteSeed } from './fxKit';
import { SWELLS, swellPulse } from './flash';
import { PAL, scaled, site, siteScratch, xf } from './common';
import { inCave } from './sites';
import { installTerrainLooks, rockMaterial } from './art/materials';
import { boulder } from './art/geo';
import { GeoBuilder } from '../kit/GeoBuilder';
import { buildVolcanoes } from './volcanoes';
import { buildArchipelago } from './archipelago';

/** The wind that carries the embers and the ash (m/s): from the north-west toward the south-east, the way the plumes lean. */
export const WIND = { x: 3.0, z: 1.4 } as const;


const ASH_LOOK = { base: [0.95, 0.33, 0.11] as [number, number, number], top: [0.12, 0.095, 0.11] as [number, number, number], alpha: 0.34 };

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
      size: 0.1 + rnd() * rnd() * 0.24, life: 6 + rnd() * 6, phase: rnd(), seed: rnd(),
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
    const seeds = emberSeeds(ctx, s0, s1, scaled(170, ctx.q.density, 24), ctx.rng(`embers:${k}`));
    const geo = buildSprites(seeds, 4);
    geos.push(geo);
    // the drop regexp of budgetConfig (`:motes$`) removes them on Low
    meshes.push(spriteMesh(ctx, 'caldera:motes', geo, mat, { renderOrder: 9, cullDist: 620 }));
  }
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
  const g = new GeoBuilder();
  boulder(g, 0, 0, 0, 1, 0.36, 0.85, 1);
  const geo = g.build(true);
  const mesh = new THREE.InstancedMesh(geo, rockMaterial(ctx, 'basalt'), n);
  mesh.name = 'caldera:buoys';
  const rnd = ctx.rng('slag');
  const lap = ctx.spline.mainLength;
  for (let i = 0; i < n; i++) {
    const s = rnd() * lap;
    const f = siteScratch(ctx, s, 0, 0);
    const side = rnd() < 0.5 ? -1 : 1;
    const u = side * (f.halfWidth - 1.6 - rnd() * rnd() * 5);
    const p = site(ctx, s, u, 0);
    const sc = 0.25 + rnd() * rnd() * 0.95;
    mesh.setMatrixAt(i, xf(p.x, p.y - 0.08, p.z, sc, sc, sc, rnd() * 6.28, (rnd() - 0.5) * 0.3));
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
  installTerrainLooks(ctx);
  const fx = calderaFx(ctx);
  buildEmbers(ctx, fx);
  buildVolcanoes(ctx, fx);
  buildCanopy(ctx, fx);
  buildSlag(ctx);
  buildUnderlight(ctx);
  buildArchipelago(ctx, fx);
};
