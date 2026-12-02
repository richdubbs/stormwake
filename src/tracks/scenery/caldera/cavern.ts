/**
 * CALDERA ABYSS, MAGMA TUBE CAVERN (the drawn `cave` shell of layout.tunnels, SECTORS.magmaTubeCavern): the shell itself is the
 * generic terrain pass's (basalt rock, closed from above); this module is what lives in it.
 *
 *   - stalactites hanging from the crown (never lower than 19 m over the water: the cave's two drops are flown, not driven)
 *   - magma curtains: lava pouring down the wall from cracks in the dome, glowing at their foot, each with its own light
 *   - fissures: glowing cracks lying 0.55 m under the water (a lit core and a wider halo), a point light by each cluster;
 *     the lit marker rows of markers.ts are the cave's edge lights (24 m, then 18 m in the tight turns)
 *   - lava veins in the roof: slow glow along the crown, so the dark above reads as a ceiling
 *   - the portal: basalt teeth round the mouth and a mist volume that does not move
 *
 * Everything pulses on the registry's slow swells (flash.ts): the veins at 0.55 Hz, the curtains at 0.9 Hz, both shallow.
 */
import type { SceneryModule } from '../kit/types';
import { CAVERN_SHELL, PAL, site, siteScratch, xf } from './common';
import { MARKER_SPACING, SWELLS, swellPulse } from './flash';
import { calderaFx, createLavaMaterial, shared } from './fxKit';

/** Number of outline points per cross-section (n + 1 are written). */
const N_OUT = 24;
const scratch = new Float32Array((N_OUT + 1) * 3);

/** Lowest point a stalactite may reach over the water (m): the drops are flown. */
export const STALACTITE_MIN_ABOVE_WATER = 19;

export interface CavernInfo { stalactites: number; curtains: number; fissures: number; veins: number; lowest: number }

let lastInfo: CavernInfo | null = null;
/** What the last build made (tests). */
export const cavernInfo = (): CavernInfo | null => lastInfo;

export const cavernModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const tun = ctx.terrain.tunnels.find((t) => t.def.kind === 'cave' && t.def.branch === 0);
  if (!tun) { lastInfo = null; return; }
  const info: CavernInfo = { stalactites: 0, curtains: 0, fissures: 0, veins: 0, lowest: Infinity };
  const s0 = CAVERN_SHELL.s0;
  const s1 = CAVERN_SHELL.s1;
  const rnd = ctx.rng('cavern');
  const rock = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('rock', x, z, false);

  // ───────── stalactites ─────────
  for (let s = s0 + 6; s < s1 - 4; s += 14) {
    tun.outline(s, N_OUT, scratch);
    const per = rnd() < 0.5 ? 2 : 3;
    for (let k = 0; k < per; k++) {
      const t = 0.3 + 0.4 * rnd();
      const i = Math.round(t * N_OUT) * 3;
      const x = scratch[i]!;
      const roofY = scratch[i + 1]!;
      const z = scratch[i + 2]!;
      const f = siteScratch(ctx, s, 0, 0);
      const wy = f.cy;
      const len = Math.min(4 + rnd() * 8, roofY - (wy + STALACTITE_MIN_ABOVE_WATER));
      if (len < 2) continue;
      const r = 1.1 + rnd() * 1.5;
      rock(x, z).cyl(xf(x, roofY - len + 0.8, z, 1, -1, 1), r, 0.06, len, 6, 'none');
      info.stalactites++;
      info.lowest = Math.min(info.lowest, roofY - len - wy);
    }
  }

  // ───────── portal teeth ─────────
  tun.outline(s0 + 1, N_OUT, scratch);
  for (let i = 2; i <= N_OUT - 2; i += 2) {
    const x = scratch[i * 3]!;
    const y = scratch[i * 3 + 1]!;
    const z = scratch[i * 3 + 2]!;
    const len = 5 + rnd() * 6;
    rock(x, z).cyl(xf(x, y - len + 0.8, z, 1, -1, 1), 1.6 + rnd(), 0.08, len, 6, 'none');
    info.stalactites++;
  }
  const mouth = site(ctx, s0 + 4, 0, 0);
  ctx.mist.push({ x: mouth.x, y: mouth.y, z: mouth.z, radius: 26, height: 20, density: 0.3 });

  // ───────── magma curtains ─────────
  const lavaFall = shared(fx, 'lava:fall', () => createLavaMaterial(fx, 'fall'));
  const curtainEvery = (s1 - s0) / 11;
  for (let c = 0; c < 10; c++) {
    const sc = s0 + curtainEvery * (c + 0.7);
    const side: -1 | 1 = c % 2 === 0 ? -1 : 1;
    const w = 9 + rnd() * 5;
    const rows = 8;
    const cols = 5;
    const pts = new Float32Array(rows * cols * 3);
    for (let j = 0; j < cols; j++) {
      tun.outline(sc + (j / (cols - 1) - 0.5) * w, N_OUT, scratch);
      const f = site(ctx, sc + (j / (cols - 1) - 0.5) * w, 0, 0);
      for (let r = 0; r < rows; r++) {
        // from high in the dome (t 0.34) down the wall to the foot (t 0), mirrored for the right wall
        const tt = 0.34 * (1 - r / (rows - 1));
        const idx = Math.round((side < 0 ? tt : 1 - tt) * N_OUT) * 3;
        const o = (r * cols + j) * 3;
        pts[o] = scratch[idx]! - side * f.rx * 0.5;
        pts[o + 1] = scratch[idx + 1]! + (r === rows - 1 ? 0.2 : 0);
        pts[o + 2] = scratch[idx + 2]! - side * f.rz * 0.5;
      }
    }
    ctx.kit.custom(lavaFall, pts[0]!, pts[2]!).grid(rows, cols, pts, { flip: side > 0 });
    // the foot: a glowing pool of cooling lava at the waterline and a light on the curtain
    const f = site(ctx, sc, 0, 0);
    const foot = site(ctx, sc, side * (f.halfWidth - 2.2), 0);
    ctx.kit.emissive(PAL.magmaHot, 3.2, foot.x, foot.z).cylAt(foot.x, foot.y - 0.35, foot.z, 3.4, 3.4, 0.12, 8, 'top');
    ctx.lights.add({
      x: foot.x, y: foot.y + 6, z: foot.z, color: PAL.magma, intensity: 900, distance: 52, volumetric: 0.5,
      pulse: swellPulse(SWELLS.lavaFall, c * 1.9),
    });
    info.curtains++;
  }

  // ───────── fissures under the water ─────────
  const pool = shared(fx, 'lava:pool', () => createLavaMaterial(fx, 'pool'));
  for (let s = s0 + 10; s < s1 - 6; s += MARKER_SPACING.fissure) {
    const f = siteScratch(ctx, s, 0, 0);
    const hw = f.halfWidth;
    const u = (rnd() * 2 - 1) * hw * 0.72;
    const len = 7 + rnd() * 8;
    const yaw = (rnd() - 0.5) * 1.6;
    const p = site(ctx, s, u, 0);
    const y = p.y - 0.55;
    ctx.kit.emissive(PAL.magma, 7.5, p.x, p.z).boxAt(p.x, y, p.z, 0.55, 0.1, len, f.yaw + yaw);
    ctx.kit.emissive(PAL.magma, 2.4, p.x, p.z).boxAt(p.x, y - 0.1, p.z, 1.9, 0.08, len * 1.15, f.yaw + yaw);
    // a light on every second fissure: the glow lights the walls and the hulls from below
    if (info.fissures % 2 === 0) {
      ctx.lights.add({
        x: p.x, y: p.y + 1.2, z: p.z, color: PAL.magma, intensity: 700, distance: 36, volumetric: info.fissures % 4 === 0 ? 0.45 : 0,
        pulse: swellPulse(SWELLS.fissure, info.fissures * 1.1),
      });
    }
    info.fissures++;
  }

  // ───────── lava veins in the roof ─────────
  for (let s = s0 + 20; s < s1 - 30; s += 55) {
    const len = 40 + rnd() * 30;
    const rows = 9;
    const cols = 3;
    const pts = new Float32Array(rows * cols * 3);
    const t0 = 0.4 + rnd() * 0.2;
    for (let r = 0; r < rows; r++) {
      tun.outline(s + (r / (rows - 1)) * len, N_OUT, scratch);
      for (let j = 0; j < cols; j++) {
        const t = t0 + (j - 1) * 0.022 + 0.04 * Math.sin(r * 0.9 + s);
        const idx = Math.round(Math.min(0.9, Math.max(0.1, t)) * N_OUT) * 3;
        const o = (r * cols + j) * 3;
        pts[o] = scratch[idx]!; pts[o + 1] = scratch[idx + 1]! - 0.35; pts[o + 2] = scratch[idx + 2]!;
      }
    }
    ctx.kit.custom(pool, pts[0]!, pts[2]!).grid(rows, cols, pts, { flip: true });
    info.veins++;
  }
  lastInfo = info;
};
