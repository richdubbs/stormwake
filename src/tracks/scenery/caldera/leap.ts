/**
 * CALDERA ABYSS, MAGMA FALLS LEAP (SECTORS.lavaFallsApproach and magmaFallsLeap): the plateau, the stone lip at 36 m, the fall face and
 * the ocean landing that runs through the finish gate (the gate itself is ./startBasin.ts: the lap is a loop).
 *
 *   - the lip: two tall basalt towers either side of the water at the edge, glowing crowns and bands, hazard-striped feet; behind them
 *     the channel falls away. Before the lip two rows of lit chevrons point at it (the last 150 m of the run-up)
 *   - roaring lava cascades down the amphitheatre slopes that flank the face and the landing (the terrain's finaleRim), each with a
 *     light, a steam plume where it meets the sea, a standing mist volume and a halo on the rim above it
 *   - the landing zone: four big glow pads lying on the flat ocean on the line, so the touch-down reads from the air
 *
 * Nothing here flashes: every glow swells on the registry (./flash.ts); the halos fade out near the camera (fxKit).
 */
import * as THREE from 'three/webgpu';
import type { SceneryModule } from '../kit/types';
import { CALDERA_FACE_FOOT_S, CALDERA_LAP_M, CALDERA_LIP_S, PAL, column, site } from './common';
import { SWELLS, swellPulse } from './flash';
import {
  buildSprites, calderaFx, createGlowPadMaterial, createHaloMaterial, createSteamMaterial, ownedPart, shared, spriteMesh, type SpriteSeed,
} from './fxKit';
import { lavaFall, type FallInfo, type FallSpec } from './lavaFalls';
import { calderaTerrainStyle } from './terrainStyle';

export interface LeapInfo { towers: number; chevrons: number; falls: FallInfo[]; fallsSkipped: number; pads: number; halos: number }

let lastInfo: LeapInfo | null = null;
/** What the last build made (tests). */
export const leapInfo = (): LeapInfo | null => lastInfo;

const TOWER_H = 40;

/** The lava falls of the finale: alternate banks down the fall face and along the landing (real s). */
export function leapFallSpecs(): FallSpec[] {
  const lip = CALDERA_LIP_S;
  const foot = CALDERA_FACE_FOOT_S;
  const lap = CALDERA_LAP_M;
  const at: Array<[number, -1 | 1]> = [
    [lip - 30, -1], [lip + 36, 1], [lip + 84, -1], [foot + 18, 1], [foot + 78, -1], [foot + 140, 1], [lap - 70, -1], [lap - 30, 1],
  ];
  return at.map(([s, side], i): FallSpec => ({ s, side, crest: 50, reach: 300, width: 7 + (i % 3) * 1.2, phase: i * 1.91, sea: calderaTerrainStyle.seaLevel }));
}

/** The landing pads: on the flat ocean, on the line (real s). */
export function landingPadSites(): number[] {
  const foot = CALDERA_FACE_FOOT_S;
  return [foot + 34, foot + 84, foot + 134, foot + 184];
}

export const leapModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const lip = CALDERA_LIP_S;
  const rnd = ctx.rng('leap');
  const info: LeapInfo = { towers: 0, chevrons: 0, falls: [], fallsSkipped: 0, pads: 0, halos: 0 };

  // ───── the lip towers ─────
  for (const side of [-1, 1] as const) {
    const f = site(ctx, lip, 0, 0);
    const p = site(ctx, lip - 3, side * (f.halfWidth + 6), 0);
    const e = site(ctx, lip - 3, side * f.halfWidth, 0);
    // the ash shelf the tower stands on is 3.5 to 5 m over the water's edge (the terrain under it lies far below the channel here)
    const y = e.y + (side < 0 ? 3.5 : 5) - 1.2;
    column(ctx.kit.surface('rock', p.x, p.z, ctx.q.castShadow), p.x, y, p.z, 6.2, 3.8, TOWER_H, 6, side);
    ctx.kit.surface('hazard', p.x, p.z, false).boxAt(p.x, y + 2.2, p.z, 9.5, 4.4, 9.5, f.yaw);
    ctx.kit.emissive(PAL.core, 6, p.x, p.z).boxAt(p.x, y + TOWER_H + 1.2, p.z, 7.4, 2.4, 7.4, f.yaw);
    ctx.kit.emissive(PAL.magmaHot, 3.6, p.x, p.z).boxAt(p.x, y + TOWER_H * 0.55, p.z, 6.6, 0.8, 6.6, f.yaw);
    ctx.kit.emissive(PAL.magmaHot, 3.6, p.x, p.z).boxAt(p.x, y + TOWER_H * 0.25, p.z, 8, 0.8, 8, f.yaw);
    ctx.lights.add({
      x: p.x, y: y + TOWER_H + 5, z: p.z, color: PAL.core, intensity: 700, distance: 90, volumetric: 0.5,
      pulse: swellPulse(SWELLS.rigLamp, side * 1.3 + 2),
    });
    info.towers++;
  }

  // ───── lit chevrons before the lip ─────
  for (const side of [-1, 1] as const) {
    for (let s = lip - 150; s < lip - 12; s += 18) {
      const f = site(ctx, s, 0, 0);
      const u = side * (f.halfWidth + 1.6);
      for (const arm of [-1, 1] as const) {
        const q = site(ctx, s - 2.1, u + arm * 1.2, 0);
        const gy = ctx.ground.heightAt(q.x, q.z) + 0.3;
        ctx.kit.emissive(PAL.arrow, 4.2, q.x, q.z).boxAt(q.x, gy, q.z, 0.55, 0.4, 4.6, q.yaw + arm * 0.55);
      }
      info.chevrons++;
    }
  }

  // ───── lava cascades, their steam, mist and halos ─────
  const steam: SpriteSeed[] = [];
  const halos: SpriteSeed[] = [];
  const specs = leapFallSpecs();
  specs.forEach((spec) => {
    const f = lavaFall(ctx, fx, spec, steam, rnd);
    if (!f) { info.fallsSkipped++; return; }
    info.falls.push(f);
    ctx.mist.push({ x: f.x, y: f.y, z: f.z, radius: 30, height: 18, density: 0.3 });
    // the glow of the cascade on the rim above it
    const top = site(ctx, spec.s, spec.side * f.uTop, 0);
    halos.push({ x: top.x, y: ctx.ground.heightAt(top.x, top.z) + 8, z: top.z, vx: 0, vy: 0, vz: 0, size: 90, life: 1, phase: 0.2, seed: spec.phase * 0.31 });
    info.halos++;
  });
  const owned: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  if (steam.length > 0) {
    const g = buildSprites(steam, 8);
    owned.push(spriteMesh(ctx, 'caldera:fallSteam', g, shared(fx, 'steam:fallSea', () => createSteamMaterial(fx, {
      base: [1.8, 0.9, 0.5], top: [0.7, 0.64, 0.6], alpha: 0.24,
    }, 'caldera:fallSteam')), { renderOrder: 7, cullDist: 700 }));
    geos.push(g);
  }
  if (halos.length > 0) {
    const g = buildSprites(halos, 8);
    owned.push(spriteMesh(ctx, 'caldera:leapHalo', g, shared(fx, 'halo:leap', () => createHaloMaterial(fx, SWELLS.volcano, '#ff6a1a', 0.6, '#ffc060', 1.0)), { renderOrder: 3, cullDist: 1100 }));
    geos.push(g);
  }

  // ───── the landing pads ─────
  const padGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const padMat = shared(fx, 'pad:landing', () => createGlowPadMaterial(fx, SWELLS.vent, PAL.gate, 1.0));
  for (const s of landingPadSites()) {
    const p = site(ctx, s, 0, 0);
    const f = site(ctx, s, 0, 0);
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.name = 'caldera:landPad';
    pad.position.set(p.x, p.y + 0.5, p.z);
    pad.rotation.y = f.yaw;
    pad.scale.set(Math.min(60, f.halfWidth * 1.2), 1, 34);
    pad.renderOrder = 4;
    pad.userData.cullDist = 700;
    ctx.root.add(pad);
    owned.push(pad);
    info.pads++;
  }
  geos.push(padGeo);
  ownedPart(ctx, owned, geos);
  lastInfo = info;
};
