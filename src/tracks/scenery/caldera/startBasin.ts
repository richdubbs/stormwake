/**
 * CALDERA ABYSS, ASH BASIN (SECTORS.startBasin: the grid, the finish line and the soft landing of the leap; the lap is a loop, so the
 * finish gate and the start line are the same place at s = 0):
 *
 *   - the ocean finish gate: two tall pylons (concrete foot with hazard stripes, steel mast, brass cap, a lit strip down the inside
 *     face) either side of the line and a lintel across the channel 32 m up with a lit underside and hanging lamps; the clearance
 *     under it is the whole channel width and 30 m of air (the landing is flown to the line, never through the lintel)
 *   - the quay: a concrete kerb along both banks round the line, hazard bollards, timber fenders and a boardwalk, brass lantern posts
 *   - the harbour behind: terracotta-roofed boathouses, a limestone light with a lit lantern, a crane, ash dunes and moss boulders
 *
 * The light of the lighthouse does not sweep: it is a lit lantern that swells on the registry (a sweeping beam is a strobe in a
 * boat's view). Everything stands outside the channel (u beyond the water's edge).
 */
import type { MaterialKind } from '../../../core/contracts';
import type { SceneryModule } from '../kit/types';
import { PAL, beam, lowKind, site } from './common';
import { SWELLS, swellPulse } from './flash';
import { buildSprites, calderaFx, createHaloMaterial, ownedPart, shared, spriteMesh, type SpriteSeed } from './fxKit';

export interface StartBasinInfo { pylons: number; quay: number; posts: number; houses: number; kinds: string[]; lintelY: number; gateHalfSpan: number }

let lastInfo: StartBasinInfo | null = null;
/** What the last build made (tests). */
export const startBasinInfo = (): StartBasinInfo | null => lastInfo;

/** Height of the gate's lintel over the water (m). */
export const GATE_LINTEL_Y = 32;

export const startBasinModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const rnd = ctx.rng('startBasin');
  const kinds = new Set<string>();
  const surf = (kind: MaterialKind, x: number, z: number, cast = false): ReturnType<typeof ctx.kit.surface> => {
    const k = lowKind(ctx, kind);
    kinds.add(k);
    return ctx.kit.surface(k, x, z, cast && ctx.q.castShadow);
  };
  // the banks here are ash shelves 3.5 m (left) and 5 m (right) over the water's edge; the ground under them lies far below the channel
  const bankAt = (s: number, side: -1 | 1): number => {
    const f = site(ctx, s, 0, 0);
    return site(ctx, s, side * f.halfWidth, 0).y + (side < 0 ? 3.5 : 5) - 0.15;
  };
  const f0 = site(ctx, 0, 0, 0);
  const hw = f0.halfWidth;
  const info: StartBasinInfo = { pylons: 0, quay: 0, posts: 0, houses: 0, kinds: [], lintelY: f0.cy + GATE_LINTEL_Y, gateHalfSpan: hw + 6 };
  const halos: SpriteSeed[] = [];

  // ───── the finish gate ─────
  for (const side of [-1, 1] as const) {
    const p = site(ctx, 0, side * (hw + 6), 0);
    const gy = bankAt(0, side) - 0.6;
    surf('concrete', p.x, p.z, true).boxAt(p.x, gy + 3.5, p.z, 10, 7, 10, p.yaw);
    surf('hazard', p.x, p.z).boxAt(p.x, gy + 1.2, p.z, 10.3, 1.4, 10.3, p.yaw);
    surf('rustSteel', p.x, p.z, true).boxAt(p.x, gy + 7 + 15.5, p.z, 4.2, 31, 4.2, p.yaw);
    surf('brass', p.x, p.z).cylAt(p.x, gy + 7 + 31, p.z, 3.4, 3.0, 1.2, 10, 'both');
    const inner = site(ctx, 0, side * (hw + 6 - 2.2), 0);
    ctx.kit.emissive(PAL.gate, 4.2, p.x, p.z).boxAt(inner.x, gy + 7 + 13, inner.z, 0.3, 24, 2.4, p.yaw);
    ctx.lights.add({
      x: p.x, y: gy + 7 + 35, z: p.z, color: PAL.gate, intensity: 600, distance: 90, volumetric: 0.4,
      pulse: swellPulse(SWELLS.rigLamp, side * 0.9 + 3.1),
    });
    halos.push({ x: p.x, y: gy + 7 + 33, z: p.z, vx: 0, vy: 0, vz: 0, size: 46, life: 1, phase: 0, seed: side * 0.17 + 0.4 });
    info.pylons++;
  }
  const span = 2 * (hw + 6);
  const ly = f0.cy + GATE_LINTEL_Y;
  surf('rustSteel', f0.cx, f0.cz, true).boxAt(f0.cx, ly + 1.2, f0.cz, span, 2.4, 3.2, f0.yaw);
  ctx.kit.emissive(PAL.gate, 3.4, f0.cx, f0.cz).boxAt(f0.cx, ly - 0.2, f0.cz, span - 10, 0.35, 2.2, f0.yaw);
  for (let u = -hw; u <= hw + 0.1; u += 12) {
    const q = site(ctx, 0, u, 0);
    ctx.kit.emissive(PAL.arrow, 5.0, q.x, q.z).boxAt(q.x, ly - 1.1, q.z, 1.3, 1.3, 1.3, q.yaw);
  }

  // ───── the quay ─────
  for (const side of [-1, 1] as const) {
    // the channel here is a raised ribbon: the terrain beside it lies 14 to 36 m below the water, so the quay is a solid harbour wall
    // that carries its deck (12 m wide, 4 m over the water) down to the ground, and everything else stands on that deck
    for (let s = -80; s <= 120; s += 10) {
      const p = site(ctx, s, side * (hw + 8), 0);
      const top = bankAt(s, side) + 0.9;
      const foot = Math.min(top - 6, ctx.ground.heightAt(p.x, p.z) - 0.5);
      surf('concrete', p.x, p.z).boxAt(p.x, (top + foot) / 2, p.z, 12, top - foot, 10.4, p.yaw);
      info.quay++;
    }
    for (let s = -70; s <= 110; s += 20) {
      const p = site(ctx, s, side * (hw + 3.2), 0);
      const gy = bankAt(s, side);
      surf('hazard', p.x, p.z).cylAt(p.x, gy + 0.9, p.z, 0.5, 0.5, 1.5, 8, 'both');
      info.posts++;
    }
    // timber fenders at the water's edge and a boardwalk behind the kerb
    for (let s = -78; s <= 118; s += 5) {
      const p = site(ctx, s, side * (hw + 1.8), 0);
      const gy = bankAt(s, side);
      surf('timber', p.x, p.z).cylAt(p.x, gy - 1.4, p.z, 0.46, 0.4, 3.6, 7, 'both');
    }
    for (let s = -75; s <= 115; s += 10) {
      const p = site(ctx, s, side * (hw + 11.5), 0);
      const gy = bankAt(s, side);
      surf('timber', p.x, p.z).boxAt(p.x, gy + 0.9, p.z, 5, 0.3, 10.2, p.yaw);
    }
    // lantern posts
    for (let k = 0; k < 7; k++) {
      const s = -75 + k * 30;
      const p = site(ctx, s, side * (hw + 9.6), 0);
      const gy = bankAt(s, side);
      surf('brass', p.x, p.z).cylAt(p.x, gy + 0.9, p.z, 0.26, 0.2, 5.4, 6, 'both');
      ctx.kit.emissive(PAL.arrow, 3.8, p.x, p.z).boxAt(p.x, gy + 6.6, p.z, 0.95, 0.95, 0.95, p.yaw);
      if (k % 3 === 1) {
        ctx.lights.add({
          x: p.x, y: gy + 7.2, z: p.z, color: PAL.arrow, intensity: 340, distance: 46, pulse: swellPulse(SWELLS.rigLamp, k * 0.7 + side),
        });
      }
    }
  }

  // ───── the harbour behind the quay ─────
  for (const [s, u] of [[10, 50], [58, 56], [104, 48]] as const) {
    const p = site(ctx, s, hw + u, 0);
    const gy = bankAt(s, 1);
    surf('concrete', p.x, p.z, true).boxAt(p.x, gy + 3.4, p.z, 20, 7, 13, p.yaw);
    for (const arm of [-1, 1] as const) {
      const q = site(ctx, s, hw + u + arm * 4.6, 0);
      surf('terracotta', q.x, q.z, true).boxAt(q.x, gy + 7.9, q.z, 11.4, 0.6, 14.2, q.yaw, 0, -arm * 0.42);
    }
    ctx.kit.emissive('#ffb347', 2.6, p.x, p.z).boxAt(site(ctx, s, hw + u - 10.1, 0).x, gy + 3.6, site(ctx, s, hw + u - 10.1, 0).z, 0.2, 1.5, 7, p.yaw);
    info.houses++;
  }
  {
    // the light: a limestone tower on the left headland, a brass gallery, a steady lit lantern
    const p = site(ctx, 42, -(hw + 56), 0);
    const gy = bankAt(42, -1) - 1;
    surf('limestone', p.x, p.z, true).cylAt(p.x, gy, p.z, 4.6, 3.0, 30, 12, 'both');
    surf('brass', p.x, p.z).cylAt(p.x, gy + 30, p.z, 4.1, 4.1, 0.8, 12, 'both');
    ctx.kit.emissive(PAL.gate, 4.6, p.x, p.z).cylAt(p.x, gy + 30.8, p.z, 1.9, 1.9, 3.4, 10, 'both');
    surf('concrete', p.x, p.z).cylAt(p.x, gy + 34.2, p.z, 2.8, 0.4, 1.6, 10, 'both');
    ctx.lights.add({ x: p.x, y: gy + 33, z: p.z, color: PAL.gate, intensity: 620, distance: 96, volumetric: 0.5, pulse: swellPulse(SWELLS.rigLamp, 4.4) });
    halos.push({ x: p.x, y: gy + 32.5, z: p.z, vx: 0, vy: 0, vz: 0, size: 38, life: 1, phase: 0.8, seed: 0.77 });
  }
  {
    // a quay crane on the right bank, its boom reaching over the kerb
    const p = site(ctx, -42, hw + 11, 0);
    const gy = bankAt(-42, 1) + 0.9;
    const st = surf('rustSteel', p.x, p.z, true);
    st.boxAt(p.x, gy + 11, p.z, 2.4, 22, 2.4, p.yaw);
    const tip = site(ctx, -42, hw + 1.5, 0);
    beam(st, p.x, gy + 22, p.z, tip.x, gy + 19, tip.z, 0.7);
    beam(st, p.x, gy + 22, p.z, site(ctx, -42, hw + 22, 0).x, gy + 20, site(ctx, -42, hw + 22, 0).z, 0.7);
    st.boxAt(tip.x, gy + 18, tip.z, 0.5, 2.4, 0.5, p.yaw);
    ctx.kit.emissive(PAL.rigLamp, 4.2, p.x, p.z).boxAt(p.x, gy + 23.1, p.z, 0.9, 0.9, 0.9, p.yaw);
  }
  // ash dunes and moss boulders beyond the quay
  for (const side of [-1, 1] as const) {
    for (let k = 0; k < 5; k++) {
      const s = -120 + k * 70 + rnd() * 30;
      const p = site(ctx, s, side * (hw + 56 + rnd() * 24), 0);
      const gy = bankAt(s, side);
      if (ctx.quality === 'low') continue; // the dunes are the only sand part: on low they are a static chunk of their own
      surf('sand', p.x, p.z).sphereAt(p.x, gy - 1.8, p.z, 13 + rnd() * 8, 5 + rnd() * 2.5, 10 + rnd() * 6, 12, 7);
    }
    for (let k = 0; k < 6; k++) {
      const s = -90 + k * 40 + rnd() * 20;
      const p = site(ctx, s, side * (hw + 46 + rnd() * 26), 0);
      const gy = bankAt(s, side);
      surf('mossRock', p.x, p.z, true).sphereAt(p.x, gy + 0.5, p.z, 3 + rnd() * 2.5, 2.4 + rnd() * 1.4, 3 + rnd() * 2.2, 8, 5);
    }
  }

  const halo = shared(fx, 'halo:gate', () => createHaloMaterial(fx, SWELLS.volcano, PAL.gate, 0.55, '#ffd9a0', 0.9));
  const geo = buildSprites(halos, 8);
  const mesh = spriteMesh(ctx, 'caldera:gateHalo', geo, halo, { renderOrder: 3, cullDist: 900 });
  ownedPart(ctx, [mesh], [geo]);
  info.kinds = [...kinds].sort();
  lastInfo = info;
};
