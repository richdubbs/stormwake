/**
 * CALDERA ABYSS, MAGMA FALLS LEAP (SECTORS.lavaFallsApproach and magmaFallsLeap): the plateau, the stone lip at 36 m, the fall face and
 * the ocean landing that runs through the finish gate (the gate itself is ./startBasin.ts: the lap is a loop). The wedge of the leap is
 * drawn by ./gameplay/ramps.ts.
 *
 *   - the lip: two tall towers of bundled basalt columns either side of the water at the edge, iron brazier crowns and glowing joints;
 *     before the lip two rows of foam chevrons point at it (the last 150 m of the run-up); short separate lamps mark the edge itself
 *   - the fall face: buttresses of columns hold the raised channel on both sides, each carrying a stream of magma down beside the water
 *   - lava falls flanking the face and the landing: each pours from a notch in a cliff of jointed basalt of its own that rises out of
 *     the shallows (the banks there are low and open), into a splash pool with a light, steam, a standing mist volume and a glow
 *   - the landing: Vs of broken amber foam riding the water down the middle and small lamp floats either side mark the lane
 *
 * Nothing here flashes: every glow swells on the registry (./flash.ts); the halos fade out near the camera (fxKit).
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext, SceneryModule } from '../kit/types';
import { cluster, column, talus } from './art/geo';
import { laneFoam, type FoamStroke } from './art/laneFoam';
import { LavaSet, type LavaRow } from './art/lava';
import { rock } from './art/materials';
import { LEAP_RAMP } from '../../layouts/caldera/items';
import { blocksRoute } from './clear';
import { CALDERA_FACE_FOOT_S, CALDERA_LAP_M, CALDERA_LIP_S, PAL, lowKind, scaled, site } from './common';
import { SWELLS, swellPulse } from './flash';
import { buildSprites, calderaFx, createHaloMaterial, createSteamMaterial, ownedPart, shared, spriteMesh, type SpriteSeed } from './fxKit';
import { lavaFall, type FallInfo, type FallSpec } from './lavaFalls';

export interface LeapInfo { towers: number; chevrons: number; lipLamps: number; beacons: number; falls: FallInfo[]; fallsSkipped: number; pads: number; halos: number }

let lastInfo: LeapInfo | null = null;
/** What the last build made (tests). */
export const leapInfo = (): LeapInfo | null => lastInfo;

const TOWER_H = 40;

/** The lava falls of the finale: alternate banks down the fall face and along the landing, short of the harbour (real s). */
export function leapFallSpecs(): FallSpec[] {
  const lip = CALDERA_LIP_S;
  const foot = CALDERA_FACE_FOOT_S;
  const at: Array<[s: number, side: -1 | 1, crest: number]> = [
    [lip - 34, -1, 22], [lip + 34, 1, 30], [lip + 84, -1, 26], [foot + 28, 1, 33], [foot + 80, -1, 27], [foot + 134, 1, 24], [foot + 180, -1, 31],
  ];
  return at.map(([s, side, crest], i): FallSpec => ({ s, side, crest, reach: 20 + (i % 3) * 2, width: 4.2 + (i % 3) * 0.9, phase: i * 1.91, shape: 'massif' }));
}

/** The chevrons of the landing lane: on the flat ocean, on the line (real s). */
export function landingPadSites(): number[] {
  const foot = CALDERA_FACE_FOOT_S;
  return [foot + 34, foot + 84, foot + 134, foot + 184];
}

/**
 * One dash of a lit V on the water: metres along the course from the V's station (`ds`, growing the way the course runs), metres
 * across (`du`, right positive) and the turn of its long axis off the course's heading (a positive turn swings its leading end left).
 */
export interface LaneDash { ds: number; du: number; turn: number; wide: number }

/** A V of the landing lane: seven thin dashes an arm, the tip in the middle of the lane and leading, thinning back to the sides. */
export function landingDashes(): LaneDash[] {
  const out: LaneDash[] = [];
  for (const arm of [-1, 1] as const) {
    for (let k = 0; k < 7; k++) out.push({ ds: (6 - k) * 1.9, du: arm * (1.2 + k * 2.1), turn: arm * 0.83, wide: 0.3 - k * 0.028 });
  }
  return out;
}

/** The two bars of a chevron on the run up to the lip (station `s` is its tip): the same sense as the landing's. */
export function approachBars(): LaneDash[] {
  return ([-1, 1] as const).map((arm) => ({ ds: -2.1, du: arm * 1.05, turn: arm * 0.55, wide: 0.42 }));
}

/** A dash of a V as a stroke of foam of length `len`: tail to leading end along the dash's own turn. */
function dashStroke(s: number, u: number, d: LaneDash, len: number, wide: number, heat: number): FoamStroke {
  const ahead = Math.cos(d.turn) * len * 0.5;
  const right = -Math.sin(d.turn) * len * 0.5;
  return { branch: 0, s0: s + d.ds - ahead, u0: u + d.du - right, s1: s + d.ds + ahead, u1: u + d.du + right, wide, heat };
}

/** One tower at the lip: bundled columns standing on the sea floor, a second rank, glowing joints and a brazier crown. */
function tower(ctx: BuildContext, side: -1 | 1, rnd: () => number): void {
  const f = { ...site(ctx, CALDERA_LIP_S, 0, 0) };
  const p = { ...site(ctx, CALDERA_LIP_S - 3, side * (f.halfWidth + 7), 0) };
  const e = site(ctx, CALDERA_LIP_S - 3, side * f.halfWidth, 0);
  const y = e.y;
  // the channel here is a raised ribbon (the terrain beside it lies 14 m or more below the water): the tower stands on the ground
  const base = Math.min(y - 4, ctx.ground.heightAt(p.x, p.z) - 1);
  const g = rock(ctx, 'basalt', p.x, p.z, y, ctx.q.castShadow);
  cluster(g, p.x, base, p.z, 5.4, y - base + TOWER_H, rnd, { col: 1.45, taper: 0.72, jitter: 0.13, crown: 0.4 });
  cluster(g, p.x + f.rx * side * 6.4, base, p.z + f.rz * side * 6.4, 4.4, y - base + TOWER_H * 0.56, rnd, { col: 1.3, taper: 0.5 });
  cluster(g, p.x - (f.tx) * 7, base, p.z - (f.tz) * 7, 3.6, y - base + TOWER_H * 0.3, rnd, { col: 1.2, taper: 0.45 });
  talus(g, p.x, y - 1.4, p.z, 7.5, 8, 2.2, rnd);
  // iron bands with glowing joints, and the brazier bowl on top
  const iron = ctx.kit.surface(lowKind(ctx, 'rustSteel'), p.x, p.z, ctx.q.castShadow);
  for (const [h, r, glow] of [[0.3, 6.0, 3.0], [0.62, 5.3, 3.0]] as const) {
    iron.cylAt(p.x, y + TOWER_H * h, p.z, r, r - 0.15, 0.9, 12, 'none');
    ctx.kit.emissive(PAL.magmaHot, glow, p.x, p.z).cylAt(p.x, y + TOWER_H * h + 0.36, p.z, r + 0.06, r + 0.02, 0.2, 12, 'none');
  }
  const top = y + TOWER_H + 0.6;
  iron.cylAt(p.x, top - 1.4, p.z, 2.2, 5.4, 2.6, 10, 'bottom');
  iron.cylAt(p.x, top + 1.2, p.z, 5.6, 5.9, 0.6, 10, 'none');
  const coals = ctx.kit.emissive(PAL.core, 3.8, p.x, p.z);
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2;
    const r = k === 0 ? 0 : 1.4 + rnd() * 2.2;
    coals.sphere(xf(p.x + Math.cos(a) * r, top + 1.0 + rnd() * 0.5, p.z + Math.sin(a) * r, 0.8 + rnd() * 0.7, 0.6 + rnd() * 0.8, 0.8 + rnd() * 0.7, a), 6, 4);
  }
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    iron.boxAt(p.x + Math.cos(a) * 5.7, top + 2.4, p.z + Math.sin(a) * 5.7, 0.42, 2.4, 0.42, -a, 0, 0.24);
  }
  ctx.lights.add({
    x: p.x, y: top + 5, z: p.z, color: PAL.core, intensity: 900, distance: 96, volumetric: 0.5,
    pulse: swellPulse(SWELLS.rigLamp, side * 1.3 + 2),
  });
}

/** The buttresses of the fall face with a stream of magma running down each side of the water. */
function face(ctx: BuildContext, set: LavaSet, rnd: () => number): void {
  const s0 = CALDERA_LIP_S + 2;
  const s1 = CALDERA_FACE_FOOT_S + 18;
  for (const side of [-1, 1] as const) {
    const rows: LavaRow[] = [];
    let along = side * 21;
    let prev: [number, number, number] | null = null;
    const full = ctx.quality === 'ultra' || ctx.quality === 'high';
    for (let s = s0; s <= s1; s += full ? 3 : 5) {
      const f = { ...site(ctx, s, 0, 0) };
      const tx = f.tx / (Math.hypot(f.tx, f.tz) || 1);
      const tz = f.tz / (Math.hypot(f.tx, f.tz) || 1);
      const e = { ...site(ctx, s, side * f.halfWidth, 0) };
      const bed = e.y - 0.4;
      for (const [out, lift, r] of (full ? [[2.1, 1.2, 1.5], [4.4, -0.7, 1.75], [6.9, 1.5, 1.55], [9.6, -2.8, 1.9]] : [[2.4, 1.2, 2.1], [4.8, -0.8, 2.4], [7.8, 1.2, 2.2]]) as ReadonlyArray<readonly [number, number, number]>) {
        const p = site(ctx, s + (rnd() - 0.5) * 2, side * (f.halfWidth + out + rnd() * 0.5), 0);
        if (blocksRoute(ctx, p.x, bed, p.z, 2)) continue;
        const ground = Math.max(ctx.ground.heightAt(p.x, p.z), bed - 26);
        const top = bed + lift + rnd() * (lift > 0 ? 1.3 : 0.5);
        if (top - ground > 1) column(rock(ctx, 'basalt', p.x, p.z, e.y, false), p.x, ground - 1.5, p.z, r, top - ground + 1.5, lift > 0 ? 2 : 0, rnd() * 1.05);
      }
      const c = site(ctx, s, side * (f.halfWidth + 4.5), 0);
      const w = 1.35 + 0.35 * Math.sin(s * 0.21 + side);
      const y = bed + 0.35;
      if (prev) along += Math.hypot(c.x - prev[0], y - prev[1], c.z - prev[2]);
      prev = [c.x, y, c.z];
      rows.push({ x: c.x, y, z: c.z, sx: tz * w, sy: 0, sz: -tx * w, along, heat: 0.46 });
    }
    set.of('fall').ribbon(rows, 5, 1, 0.35);
    const end = rows[rows.length - 1]!;
    set.of('pool').pool(end.x, end.y + 0.1, end.z, 3.6, 0.72, side * 4.2);
    const mid = rows[Math.floor(rows.length / 2)]!;
    ctx.lights.add({ x: mid.x, y: mid.y + 5, z: mid.z, color: PAL.magma, intensity: 900, distance: 60, volumetric: 0.35, pulse: swellPulse(SWELLS.lavaRiver, side * 2.2) });
  }
}

/**
 * The plunge line: the spray thrown off where the cascade strikes the sea, in a ragged row right across the channel, high toward
 * the banks and low up the middle, where the way ahead is read. (The churn itself is the water's own: rings of foam laid on it
 * showed from close by as pale rosettes.)
 */
function plunge(ctx: BuildContext): void {
  const fx = calderaFx(ctx);
  const rnd = ctx.rng('leap:plunge');
  const foot = CALDERA_FACE_FOOT_S;
  const hw = site(ctx, foot, 0, 0).halfWidth;
  const spray: SpriteSeed[] = [];
  for (let u = -hw + 2.5, k = 0; u <= hw - 2.5; u += 4.4 + rnd() * 2.2, k++) {
    const s = foot - 1 + Math.sin(k * 2.7) * 2.6 + rnd() * 2;
    const edge = Math.min(1, Math.abs(u) / hw);
    for (let i = scaled(Math.round(5 + edge * edge * 11), ctx.q.density, 3); i > 0; i--) {
      const p = site(ctx, s + (rnd() - 0.5) * 3.5, u + (rnd() - 0.5) * 4.5, 0);
      const l = Math.hypot(p.tx, p.tz) || 1;
      const on = 0.8 + rnd() * 2.4;
      spray.push({
        x: p.x, y: p.y + 0.15, z: p.z, vx: (p.tx / l) * on + (rnd() - 0.5) * 1.6, vy: 1.2 + rnd() * (1.8 + edge * edge * 4.2), vz: (p.tz / l) * on + (rnd() - 0.5) * 1.6,
        size: 0.8 + rnd() * (0.8 + edge * 1.6), life: 0.8 + rnd() * 0.9, phase: rnd(), seed: rnd(),
      });
    }
  }
  const g = buildSprites(spray, 7);
  ownedPart(ctx, [spriteMesh(ctx, 'caldera:leapSpray', g, shared(fx, 'steam:leapSpray', () => createSteamMaterial(fx, {
    base: [1.25, 1.12, 1.04], top: [0.56, 0.62, 0.66], alpha: 0.34,
  }, 'caldera:leapSpray')), { renderOrder: 8, cullDist: 520 })], [g]);
}

export const leapModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const lip = CALDERA_LIP_S;
  const rnd = ctx.rng('leap');
  const info: LeapInfo = { towers: 0, chevrons: 0, lipLamps: 0, beacons: 0, falls: [], fallsSkipped: 0, pads: 0, halos: 0 };
  const set = new LavaSet(ctx, 'leap');

  for (const side of [-1, 1] as const) { tower(ctx, side, rnd); info.towers++; }

  // ───── chevrons of burning foam before the lip ─────
  const runUp: FoamStroke[] = [];
  for (const side of [-1, 1] as const) {
    for (let s = lip - 150; s < lip - 12; s += 18) {
      const f = site(ctx, s, 0, 0);
      // on the water, just inside the edge: the ground beside the channel lies far below it here
      const u = side * (f.halfWidth - 3.4);
      for (const b of approachBars()) runUp.push(dashStroke(s, u, b, 5.2, b.wide * 3.7, 1.2));
      info.chevrons++;
    }
  }
  laneFoam(ctx, 'leapRunUpFoam', runUp, 760);

  // ───── the lip marked out beyond the wedge, and the beacons from the foot of the face to the finish gate ─────
  {
    // short lamps on stumps of rock from the wedge's corners to the towers: the edge of the world, never a bar across the view
    const f = { ...site(ctx, lip, 0, 0) };
    for (const side of [-1, 1] as const) {
      for (let u = LEAP_RAMP.width / 2 + 3.4; u < f.halfWidth - 1.2; u += 4.6) {
        const q = { ...site(ctx, lip - 0.6, side * u, 0) };
        rock(ctx, 'basalt', q.x, q.z, q.y, false).cylAt(q.x, q.y - 0.5, q.z, 0.85, 0.6, 1.4, 6, 'top');
        ctx.kit.emissive(PAL.core, 1.6, q.x, q.z).cylAt(q.x, q.y + 0.34, q.z, 0.34, 0.2, 0.36, 6, 'top');
        info.lipLamps++;
      }
    }
    const foot = CALDERA_FACE_FOOT_S;
    const beacons = [foot, foot + 70, foot + 140, foot + 210, CALDERA_LAP_M - 60];
    for (const s of beacons) {
      for (const side of [-1, 1] as const) {
        const f2 = site(ctx, s, 0, 0);
        const q = { ...site(ctx, s, side * (f2.halfWidth + 1.4), 0) };
        const g = rock(ctx, 'basalt', q.x, q.z, q.y, false);
        column(g, q.x, q.y - 5, q.z, 1.05, 13.6, 1, s);
        column(g, q.x + 1.1, q.y - 5, q.z + 0.6, 0.75, 8.5, 2, s + 1);
        column(g, q.x - 0.8, q.y - 5, q.z - 1.0, 0.7, 7, 3, s + 2);
        const iron = ctx.kit.surface(lowKind(ctx, 'rustSteel'), q.x, q.z, false);
        iron.cylAt(q.x, q.y + 8.5, q.z, 0.55, 1.35, 1.0, 8, 'bottom');
        ctx.kit.emissive(PAL.arrow, 4.4, q.x, q.z).sphere(xf(q.x, q.y + 9.9, q.z, 0.85, 1.05, 0.85), 8, 5);
        info.beacons++;
        if (s === foot) {
          ctx.lights.add({ x: q.x - f2.rx * side * 4, y: q.y + 9, z: q.z - f2.rz * side * 4, color: PAL.arrow, intensity: 520, distance: 80, pulse: swellPulse(SWELLS.rigLamp, side * 0.8 + 1.7) });
        }
      }
    }
  }

  face(ctx, set, rnd);
  plunge(ctx);

  // ───── lava cascades, their steam, mist and glows ─────
  const steam: SpriteSeed[] = [];
  const halos: SpriteSeed[] = [];
  for (const spec of leapFallSpecs()) {
    const f = lavaFall(ctx, set, spec, steam, rnd);
    if (!f) { info.fallsSkipped++; continue; }
    info.falls.push(f);
    ctx.mist.push({ x: f.x, y: f.y, z: f.z, radius: 30, height: 18, density: 0.3 });
    // the glow standing over the notch the lava pours from
    halos.push({ x: f.lip.x, y: f.lip.y + 1.5, z: f.lip.z, vx: 0, vy: 0, vz: 0, size: 17, life: 1, phase: 0.2, seed: spec.phase * 0.31 });
    info.halos++;
  }
  set.flush();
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
    owned.push(spriteMesh(ctx, 'caldera:leapHalo', g, shared(fx, 'halo:leap', () => createHaloMaterial(fx, SWELLS.volcano, '#ff5a14', 0.34, '#ffa040', 0.7)), { renderOrder: 3, cullDist: 1100 }));
    geos.push(g);
  }
  ownedPart(ctx, owned, geos);

  // ───── the landing lane ─────
  const lane: FoamStroke[] = [];
  for (const s of landingPadSites()) {
    // a V of separate short smears of amber foam, pointing down the course and thinning toward the ends of its arms
    for (const d of landingDashes()) lane.push(dashStroke(s, 0, d, 2.8, d.wide * 4.8 + 0.24, 1.2));
    info.pads++;
  }
  laneFoam(ctx, 'leapLandingFoam', lane, 760);
  for (let s = CALDERA_FACE_FOOT_S + 14; s < CALDERA_LAP_M - 36; s += 16) {
    for (const side of [-1, 1] as const) {
      const f = site(ctx, s, 0, 0);
      const p = site(ctx, s, side * (f.halfWidth - 8), 0);
      rock(ctx, 'obsidian', p.x, p.z, p.y, false).cylAt(p.x, p.y - 0.18, p.z, 0.62, 0.44, 0.34, 6, 'top');
      ctx.kit.emissive(side < 0 ? PAL.left : PAL.right, 3.2, p.x, p.z).cylAt(p.x, p.y + 0.16, p.z, 0.3, 0.12, 0.34, 6, 'top');
    }
  }
  lastInfo = info;
};
