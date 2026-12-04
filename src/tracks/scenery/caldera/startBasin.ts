/**
 * CALDERA ABYSS, ASH BASIN (SECTORS.startBasin: the grid, the finish line and the soft landing of the leap; the lap is a loop, so the
 * finish gate and the start line are the same place at s = 0). One volcanic harbour:
 *
 *   - the harbour gate: two pylons of bundled basalt columns either side of the line, iron collars, a braziers' crown on each, and a
 *     riveted iron girder across the channel 32 m up with hanging lanterns and a chequered finish board; the clearance under it is the
 *     whole channel width and 30 m of air (the landing is flown to the line, never through the girder)
 *   - the quays: coursed basalt blockwork carried down to the ground, timber piles with tyre fenders, iron bollards, a plank walk,
 *     lamp posts, stacked cargo and boats hauled out on cradles
 *   - the harbour behind: stone houses with pitched tile roofs, doors, windows and smoking chimneys, a banded stone lighthouse with a
 *     gallery and a glazed lantern, a lattice crane with its jib, cable and load, rippled ash drifts and blocks of fallen rock
 *
 * The light of the lighthouse does not sweep: it is a lit lantern that swells on the registry (a sweeping beam is a strobe in a
 * boat's view). Everything stands outside the channel (u beyond the water's edge).
 */
import type { MaterialKind } from '../../../core/contracts';
import { xf, type GeoBuilder } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext, SceneryModule } from '../kit/types';
import { boulder, cluster, mast, pipe, talus } from './art/geo';
import { cagedLantern } from './art/lamp';
import { rock } from './art/materials';
import { PAL, lowKind, site } from './common';
import { SWELLS, swellPulse } from './flash';
import { buildSprites, calderaFx, createHaloMaterial, createSteamMaterial, ownedPart, shared, spriteMesh, type SpriteSeed } from './fxKit';

export interface StartBasinInfo { pylons: number; quay: number; posts: number; houses: number; kinds: string[]; lintelY: number; gateHalfSpan: number }

let lastInfo: StartBasinInfo | null = null;
/** What the last build made (tests). */
export const startBasinInfo = (): StartBasinInfo | null => lastInfo;

/** Height of the gate's lintel over the water (m). */
export const GATE_LINTEL_Y = 32;

type Surf = (kind: MaterialKind, x: number, z: number, cast?: boolean) => GeoBuilder;

/** A stone house with a pitched tiled roof, a door, lit windows and a chimney; `yaw` faces its front (local -X) to the water. */
function house(ctx: BuildContext, surf: Surf, x: number, y: number, z: number, yaw: number, w: number, d: number, h: number, chimney: SpriteSeed[], rnd: () => number): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const at = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
  const walls = rock(ctx, 'ash', x, z, -1000);
  walls.boxAt(x, y + h / 2, z, d, h, w, yaw);
  walls.boxAt(x, y + 0.35, z, d + 0.5, 0.7, w + 0.5, yaw);
  const rise = d * 0.34;
  const gable = [-d / 2, 0, d / 2, 0, 0, rise];
  for (const end of [-1, 1]) {
    const [gx, gz] = at(0, end * (w / 2 - 0.12));
    rock(ctx, 'ash', gx, gz, -1000).prism(xf(gx, y + h, gz, 1, 1, 1, yaw), gable, 0.24);
  }
  const roof = surf('terracotta', x, z, true);
  const slant = Math.hypot(d / 2, rise) + 0.55;
  const pitch = Math.atan2(rise, d / 2);
  const full = ctx.quality === 'ultra' || ctx.quality === 'high';
  for (const arm of [-1, 1]) {
    const [rx, rz] = at(arm * (d / 4 + 0.12), 0);
    roof.boxAt(rx, y + h + rise / 2 + 0.17, rz, slant, 0.28, w + 1.1, yaw, 0, -arm * pitch);
    // tile courses: thin ribs down the slope
    for (let k = -Math.floor(w / 2.4); full && k <= Math.floor(w / 2.4); k++) {
      const [tx, tz] = at(arm * (d / 4 + 0.12), k * 1.2);
      roof.boxAt(tx, y + h + rise / 2 + 0.36, tz, slant - 0.1, 0.1, 0.22, yaw, 0, -arm * pitch);
    }
  }
  const [ix, iz] = at(0, 0);
  roof.boxAt(ix, y + h + rise + 0.36, iz, 0.55, 0.26, w + 1.15, yaw);
  // the front: a plank door in a stone frame and lit windows with mullions and sills
  const timber = surf('timber', x, z);
  const [dx, dz] = at(-d / 2 - 0.08, -w * 0.22);
  timber.boxAt(dx, y + 1.45, dz, 0.18, 2.6, 1.5, yaw);
  const [lx, lz] = at(-d / 2 - 0.16, -w * 0.22);
  walls.boxAt(lx, y + 2.9, lz, 0.36, 0.35, 2.1, yaw);
  for (const off of [0.18, 0.37, -0.42]) {
    const [wx, wz] = at(-d / 2 - 0.07, w * off);
    ctx.kit.emissive('#ffb04a', 1.9, wx, wz).boxAt(wx, y + h * 0.55, wz, 0.12, 1.15, 0.95, yaw);
    timber.boxAt(wx - c * 0.08, y + h * 0.55, wz + s * 0.08, 0.08, 1.2, 0.09, yaw);
    timber.boxAt(wx - c * 0.08, y + h * 0.55, wz + s * 0.08, 0.08, 0.09, 1.0, yaw);
    walls.boxAt(wx - c * 0.12, y + h * 0.55 - 0.7, wz + s * 0.12, 0.34, 0.2, 1.35, yaw);
  }
  const [cx, cz] = at(d * 0.18, w * 0.3);
  rock(ctx, 'basalt', cx, cz, -1000).boxAt(cx, y + h + rise * 0.8, cz, 1.1, 2.8, 1.1, yaw);
  for (let i = 0; i < 5; i++) chimney.push({ x: cx, y: y + h + rise * 0.8 + 1.7, z: cz, vx: 1.1 + rnd(), vy: 1.7 + rnd(), vz: 0.5, size: 1.4 + rnd() * 1.4, life: 5 + rnd() * 3, phase: (i + rnd()) / 5, seed: rnd() });
}

/** A drift of ash with wind ripples, a heightfield mound. */
function drift(ctx: BuildContext, x: number, y: number, z: number, rx: number, rz: number, h: number, yaw: number, seed: number): void {
  const full = ctx.quality === 'ultra' || ctx.quality === 'high';
  const n = full ? 18 : 12;
  const m = full ? 11 : 8;
  const pts = new Float32Array((m + 1) * (n + 1) * 3);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (let j = 0; j <= m; j++) {
    for (let i = 0; i <= n; i++) {
      const u = (i / n) * 2 - 1;
      const v = (j / m) * 2 - 1;
      const d = Math.min(1, Math.hypot(u, v));
      const lee = u > 0.25 ? 1 - (u - 0.25) * 0.5 : 1;
      const hill = Math.pow(Math.max(0, 1 - d * d), 1.5) * h * lee * (0.75 + fbm3(u * 2.3 + seed, v * 2.3, seed, 3) * 0.6);
      const ripple = Math.sin(u * 17 + fbm3(u * 3, v * 3, seed, 2) * 6) * 0.17 * (1 - d);
      const lx = u * rx;
      const lz = v * rz;
      const k = (j * (n + 1) + i) * 3;
      pts[k] = x + lx * c + lz * s;
      pts[k + 1] = y + hill + ripple - (d >= 0.98 ? 1.2 : 0);
      pts[k + 2] = z - lx * s + lz * c;
    }
  }
  rock(ctx, 'beach', x, z, -1000, false).grid(m + 1, n + 1, pts, { flip: true });
}

export const startBasinModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const rnd = ctx.rng('startBasin');
  const kinds = new Set<string>(['rock']);
  const surf: Surf = (kind, x, z, cast = false) => {
    const k = lowKind(ctx, kind);
    kinds.add(k);
    return ctx.kit.surface(k, x, z, cast && ctx.q.castShadow);
  };
  // the banks here are ash shelves 3.5 m (left) and 5 m (right) over the water's edge; the ground under them lies far below the channel
  const bankAt = (s: number, side: -1 | 1): number => {
    const f = site(ctx, s, 0, 0);
    return site(ctx, s, side * f.halfWidth, 0).y + (side < 0 ? 3.5 : 5) - 0.15;
  };
  const f0 = { ...site(ctx, 0, 0, 0) };
  const hw = f0.halfWidth;
  const info: StartBasinInfo = { pylons: 0, quay: 0, posts: 0, houses: 0, kinds: [], lintelY: f0.cy + GATE_LINTEL_Y, gateHalfSpan: hw + 6.5 };
  const halos: SpriteSeed[] = [];
  const smoke: SpriteSeed[] = [];

  // ───── the harbour gate ─────
  for (const side of [-1, 1] as const) {
    const p = { ...site(ctx, 0, side * (hw + 6.8), 0) };
    const gy = bankAt(0, side) - 0.6;
    const e = { ...site(ctx, 0, side * hw, 0) };
    const top = f0.cy + GATE_LINTEL_Y + 5.5;
    const base = Math.min(e.y - 6, ctx.ground.heightAt(p.x, p.z) - 1);
    const g = rock(ctx, 'basalt', p.x, p.z, e.y, ctx.q.castShadow);
    cluster(g, p.x, base, p.z, 4.9, top - base, rnd, { col: 1.35, taper: 0.84, jitter: 0.07, crown: 0.2 });
    for (const along of [-6.2, 6.2]) cluster(g, p.x + (f0.tx) * along + f0.rx * side * 1.4, base, p.z + f0.tz * along + f0.rz * side * 1.4, 2.5, gy - base + 9 + rnd() * 6, rnd, { col: 1.05, taper: 0.55 });
    talus(g, p.x - f0.rx * side * 3.6, gy - 0.4, p.z - f0.rz * side * 3.6, 2.4, 5, 0.9, rnd);
    const iron = surf('rustSteel', p.x, p.z, true);
    for (const h of [8, 20, top - e.y - 5]) iron.cylAt(p.x, e.y + h, p.z, 5.3, 5.2, 0.95, 12, 'none');
    // lamps up the inside face: three big caged lanterns on braced iron arms, one in each bay between the collars (a single lit
    // bar up the whole pylon read as a neon tube, not as part of a harbour)
    const full = ctx.quality !== 'medium' && ctx.quality !== 'low';
    const lampU = hw + 1.35;
    for (const h of [3.6, 13.4, 24.8]) {
      const at = { ...site(ctx, 0, side * lampU, 0) };
      const mid = { ...site(ctx, 0, side * (lampU + 1.25), 0) };
      const y = e.y + h;
      iron.boxAt(mid.x, y - 0.16, mid.z, 2.9, 0.3, 0.44, p.yaw);
      if (full) iron.boxAt(mid.x, y - 1.05, mid.z, 3.0, 0.2, 0.24, p.yaw, 0, -side * 0.6);
      cagedLantern(iron, ctx.kit.emissive(PAL.gate, 3.1, at.x, at.z), at.x, y, at.z, 2.25, p.yaw, full);
      halos.push({ x: at.x, y: y + 0.85, z: at.z, vx: 0, vy: 0, vz: 0, size: 6.4, life: 1, phase: 0, seed: (h * 0.037 + side * 0.17 + 0.4) % 1 });
    }
    // the crown: an iron fire bowl
    iron.cylAt(p.x, top - 0.7, p.z, 1.8, 4.2, 2.1, 10, 'bottom');
    iron.cylAt(p.x, top + 1.3, p.z, 4.35, 4.6, 0.5, 10, 'none');
    const coals = ctx.kit.emissive(PAL.core, 3.4, p.x, p.z);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      const r = k === 0 ? 0 : 1.2 + rnd() * 1.8;
      coals.sphere(xf(p.x + Math.cos(a) * r, top + 1.15, p.z + Math.sin(a) * r, 0.75 + rnd() * 0.5, 0.6 + rnd() * 0.6, 0.75 + rnd() * 0.5), 6, 4);
    }
    ctx.lights.add({
      x: p.x - f0.rx * side * 7, y: top + 1, z: p.z - f0.rz * side * 7, color: PAL.gate, intensity: 620, distance: 90, volumetric: 0.4,
      pulse: swellPulse(SWELLS.rigLamp, side * 0.9 + 3.1),
    });
    halos.push({ x: p.x, y: top + 3.4, z: p.z, vx: 0, vy: 0, vz: 0, size: 24, life: 1, phase: 0, seed: side * 0.17 + 0.4 });
    for (let i = 0; i < 6; i++) smoke.push({ x: p.x, y: top + 2.5, z: p.z, vx: 1.2 + rnd(), vy: 3 + rnd() * 2, vz: 0.5, size: 2.4 + rnd() * 2, life: 4.5 + rnd() * 2, phase: (i + rnd()) / 6, seed: rnd() });
    info.pylons++;
  }
  const span = 2 * (hw + 6.8) - 7;
  const ly = f0.cy + GATE_LINTEL_Y;
  const iron = surf('rustSteel', f0.cx, f0.cz, true);
  const along = (u: number, d = 0): [number, number] => [f0.cx + f0.rx * u + f0.tx * d, f0.cz + f0.rz * u + f0.tz * d];
  for (const d of [-1.5, 1.5]) {
    const [x, z] = along(0, d);
    for (const h of [0, 3.6]) iron.boxAt(x, ly + h, z, span, 0.5, 0.5, f0.yaw);
  }
  const bays = Math.round(span / 4.4);
  for (let i = 0; i <= bays; i++) {
    const u = -span / 2 + (span * i) / bays;
    for (const d of [-1.5, 1.5]) {
      const [x, z] = along(u, d);
      pipe(iron, x, ly, z, x, ly + 3.6, z, 0.18, 5);
      if (i < bays) {
        const [x1, z1] = along(u + span / bays, d);
        pipe(iron, x, i % 2 ? ly + 3.6 : ly, z, x1, i % 2 ? ly : ly + 3.6, z1, 0.15, 4);
      }
    }
    const [a0, b0] = along(u, -1.5);
    const [a1, b1] = along(u, 1.5);
    pipe(iron, a0, ly + 3.6, b0, a1, ly + 3.6, b1, 0.14, 4);
  }
  // hanging lanterns on short chains
  for (let u = -hw + 3; u <= hw - 2; u += 10.5) {
    const [x, z] = along(u);
    pipe(iron, x, ly - 0.2, z, x, ly - 1.5, z, 0.08, 4);
    iron.cylAt(x, ly - 1.75, z, 0.55, 0.2, 0.32, 8, 'both');
    ctx.kit.emissive(PAL.arrow, 3.4, x, z).cylAt(x, ly - 2.55, z, 0.3, 0.46, 0.8, 8, 'bottom');
  }
  // the chequered finish board facing the boats
  {
    const cell = 1.25;
    const cols = 24;
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < 2; j++) {
        const [x, z] = along((i - (cols - 1) / 2) * cell, -1.95);
        const y = ly + 0.62 + j * cell;
        if ((i + j) % 2 === 0) ctx.kit.emissive('#ffe6c4', 1.25, x, z).boxAt(x, y, z, cell, cell, 0.14, f0.yaw);
        else rock(ctx, 'obsidian', x, z, -1000, false).boxAt(x, y, z, cell, cell, 0.14, f0.yaw);
      }
    }
    for (const d of [-0.09, 2.59]) { const [x, z] = along(0, -1.98); iron.boxAt(x, ly + d, z, cols * cell + 0.7, 0.22, 0.3, f0.yaw); }
  }

  // ───── the quays ─────
  for (const side of [-1, 1] as const) {
    // the channel here is a raised ribbon: the terrain beside it lies 14 to 36 m below the water, so the quay is a solid harbour wall
    // of coursed blocks carried down to the ground, and everything else stands on its deck
    for (let s = -80; s <= 120; s += 10) {
      const p = { ...site(ctx, s, side * (hw + 8), 0) };
      const e = { ...site(ctx, s, side * hw, 0) };
      const top = bankAt(s, side) + 0.9;
      const foot = Math.min(top - 6, ctx.ground.heightAt(p.x, p.z) - 0.5);
      rock(ctx, 'basalt', p.x, p.z, e.y, false).boxAt(p.x, (top - 0.9 + foot) / 2, p.z, 11.4, top - 0.9 - foot, 10.4, p.yaw);
      // the facing courses: staggered blocks standing a hand proud of the core, down to under the water
      const rows = ctx.quality === 'ultra' || ctx.quality === 'high' ? 4 : 2;
      const ch = (top - e.y + 3) / rows;
      for (let c = 0; c < rows; c++) {
        const shift = (c % 2) * 1.65;
        for (let b = -1; b <= 1; b++) {
          const q = site(ctx, s + b * 3.35 + shift - 0.8, side * (hw + 2.35 - rnd() * 0.16 + c * 0.05), 0);
          rock(ctx, c === rows - 1 ? 'ash' : 'basalt', q.x, q.z, e.y, false).boxAt(q.x, e.y - 3 + (c + 0.5) * ch, q.z, 0.75, ch - 0.12, 3.18, q.yaw);
        }
      }
      // coping stones
      const k = site(ctx, s, side * (hw + 2.55), 0);
      rock(ctx, 'ash', k.x, k.z, -1000, false).boxAt(k.x, top - 0.62, k.z, 1.5, 0.52, 9.9, k.yaw);
      info.quay++;
    }
    // iron mooring bollards
    for (let s = -70; s <= 110; s += 20) {
      const p = site(ctx, s, side * (hw + 3.2), 0);
      const gy = bankAt(s, side) + 0.7;
      const b = surf('rustSteel', p.x, p.z);
      b.cylAt(p.x, gy, p.z, 0.46, 0.34, 0.85, 9, 'bottom');
      b.cylAt(p.x, gy + 0.85, p.z, 0.58, 0.42, 0.3, 9, 'both');
      info.posts++;
    }
    // timber piles at the water's edge with tyre fenders between them, and a plank walk behind the coping
    for (let s = -78; s <= 118; s += 5) {
      const p = site(ctx, s, side * (hw + 1.55), 0);
      const gy = bankAt(s, side);
      const t = surf('timber', p.x, p.z);
      t.cylAt(p.x, gy - 9, p.z, 0.44, 0.36, 10.4, 8, 'both');
      surf('rustSteel', p.x, p.z).cylAt(p.x, gy + 0.9, p.z, 0.4, 0.4, 0.14, 8, 'none');
      const q = { ...site(ctx, s + 2.5, side * (hw + 1.72), 0) };
      const e = site(ctx, s + 2.5, side * hw, 0);
      if (Math.round(s / 5) % 2 === 0) {
        surf('rubber', q.x, q.z).torus(xf(q.x, e.y + 1.35, q.z, 1, 1, 1, q.yaw, 0, Math.PI / 2), 0.72, 0.27, 9, 5);
        pipe(surf('rustSteel', q.x, q.z), q.x, e.y + 2.0, q.z, q.x, gy + 0.2, q.z, 0.05, 4);
      }
    }
    const plank = ctx.quality === 'ultra' || ctx.quality === 'high' ? 2.2 : 6.6;
    for (let s = -75; s <= 115; s += plank) {
      const p = site(ctx, s, side * (hw + 5.6), 0);
      const gy = bankAt(s, side);
      surf('timber', p.x, p.z).boxAt(p.x, gy + 0.98 + (rnd() - 0.5) * 0.05, p.z, 3.6, 0.2, plank * 0.92, p.yaw + (rnd() - 0.5) * 0.02);
    }
    // lamp posts: iron, with an arm out toward the water and a lantern under it
    for (let k = 0; k < 7; k++) {
      const s = -75 + k * 30;
      const p = { ...site(ctx, s, side * (hw + 9.6), 0) };
      const tip = { ...site(ctx, s, side * (hw + 7.6), 0) };
      const gy = bankAt(s, side) + 0.9;
      const post = surf('rustSteel', p.x, p.z);
      post.cylAt(p.x, gy, p.z, 0.34, 0.14, 5.9, 7, 'both');
      post.cylAt(p.x, gy, p.z, 0.55, 0.4, 0.7, 7, 'both');
      pipe(post, p.x, gy + 5.8, p.z, tip.x, gy + 6.2, tip.z, 0.1, 5);
      post.cylAt(tip.x, gy + 5.82, tip.z, 0.62, 0.16, 0.3, 8, 'both');
      ctx.kit.emissive(PAL.arrow, 3.1, tip.x, tip.z).cylAt(tip.x, gy + 5.1, tip.z, 0.24, 0.42, 0.72, 8, 'bottom');
      if (k % 3 === 1) {
        ctx.lights.add({
          x: tip.x, y: gy + 5, z: tip.z, color: PAL.arrow, intensity: 340, distance: 46, pulse: swellPulse(SWELLS.rigLamp, k * 0.7 + side),
        });
      }
    }
    // cargo on the deck: strapped crates and drums
    for (let k = 0; k < 7; k++) {
      const s = -62 + k * 27 + rnd() * 9;
      const gy = bankAt(s, side) + 1.08;
      for (let c = 0; c < 4; c++) {
        const p = site(ctx, s + rnd() * 5 - 2.5, side * (hw + 8.6 + rnd() * 4), 0);
        const sz = 0.9 + rnd() * 1.0;
        if (rnd() < 0.6) {
          surf('timber', p.x, p.z, true).boxAt(p.x, gy + sz / 2, p.z, sz, sz, sz * 1.15, p.yaw + rnd() * 0.7);
          surf('rustSteel', p.x, p.z).boxAt(p.x, gy + sz * 0.75, p.z, sz + 0.07, 0.12, sz * 1.15 + 0.07, p.yaw + 0.0);
        } else {
          surf('rustSteel', p.x, p.z).cylAt(p.x, gy, p.z, 0.5, 0.5, 1.3, 10, 'both');
        }
      }
    }
  }
  // boats hauled out on cradles behind the left quay
  for (let k = 0; k < 3; k++) {
    const s = -38 + k * 34;
    const p = { ...site(ctx, s, -(hw + 17 + (k % 2) * 2), 0) };
    const gy = bankAt(s, -1) + 0.4;
    const yaw = p.yaw + 0.25 - k * 0.2;
    const hull = surf(k === 1 ? 'terracotta' : 'timber', p.x, p.z, true);
    const section = [-1.5, 1.5, -1.15, 0.45, -0.4, 0, 0.4, 0, 1.15, 0.45, 1.5, 1.5];
    hull.prism(xf(p.x, gy + 0.9, p.z, 1, 1, 1, yaw), section, 6.4);
    hull.prism(xf(p.x - Math.sin(yaw) * 4.1, gy + 1.25, p.z - Math.cos(yaw) * 4.1, 0.55, 0.78, 1, yaw), section, 1.8);
    surf('timber', p.x, p.z).boxAt(p.x, gy + 2.46, p.z, 2.85, 0.14, 6.3, yaw);
    surf('rustSteel', p.x, p.z).boxAt(p.x, gy + 3.1, p.z, 1.5, 1.2, 1.9, yaw);
    for (const d of [-2.2, 2.2]) surf('timber', p.x, p.z).boxAt(p.x + Math.sin(yaw) * d, gy + 0.55, p.z + Math.cos(yaw) * d, 3.4, 0.7, 0.4, yaw);
  }

  // ───── the harbour behind the quay ─────
  for (const [s, u, side, w, d, h] of [[10, 40, 1, 14, 9, 6.2], [38, 50, 1, 10, 8, 5.2], [72, 42, 1, 16, 10, 7], [110, 52, 1, 11, 8, 5.6], [-34, 46, 1, 9, 7.5, 5], [86, 34, -1, 12, 8.5, 5.8]] as const) {
    const p = { ...site(ctx, s, side * (hw + u), 0) };
    const gy = bankAt(s, side) - 0.2;
    const yaw = p.yaw + (side < 0 ? Math.PI : 0) + (rnd() - 0.5) * 0.25;
    // its own stone terrace down to the ground
    const foot = Math.min(gy - 4, ctx.ground.heightAt(p.x, p.z) - 0.5);
    rock(ctx, 'basalt', p.x, p.z, -1000, false).boxAt(p.x, (gy + 0.2 + foot) / 2, p.z, d + 8, gy + 0.2 - foot, w + 6, yaw);
    talus(rock(ctx, 'basalt', p.x, p.z, -1000, false), p.x + 9, gy - 2, p.z + 6, 6, 5, 2.2, rnd);
    house(ctx, surf, p.x, gy + 0.2, p.z, yaw, w, d, h, smoke, rnd);
    info.houses++;
  }
  {
    // the lighthouse: a stepped plinth, a banded stone tower, an iron gallery and a glazed lantern under a cap
    const p = { ...site(ctx, 42, -(hw + 58), 0) };
    const gy = bankAt(42, -1) - 1;
    const foot = Math.min(gy - 4, ctx.ground.heightAt(p.x, p.z) - 0.5);
    const stone = rock(ctx, 'basalt', p.x, p.z, -1000, true);
    stone.cylAt(p.x, foot, p.z, 10.5, 9, gy - foot, 9, 'top');
    cluster(stone, p.x + 7, foot, p.z - 6, 4, gy - foot + 3, rnd, { col: 1.2 });
    stone.cylAt(p.x, gy, p.z, 7.2, 6.6, 2.4, 10, 'top');
    const tower = rock(ctx, 'sinter', p.x, p.z, -1000, true);
    tower.lathe(xf(p.x, gy + 2.4, p.z), [4.9, 0, 4.35, 4, 4.55, 4.5, 4.2, 5, 3.75, 11, 3.95, 11.5, 3.6, 12, 3.2, 19, 3.4, 19.5, 3.05, 20, 2.85, 25.5, 3.5, 26.4], 14);
    for (const h of [7, 14, 21]) {
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + h;
        const r = 4.45 - h * 0.063;
        ctx.kit.emissive('#ffb04a', 1.7, p.x, p.z).boxAt(p.x + Math.cos(a) * r, gy + 2.4 + h, p.z + Math.sin(a) * r, 0.2, 1.3, 0.75, -a);
      }
    }
    const gal = surf('rustSteel', p.x, p.z, true);
    const top = gy + 28.8;
    gal.cylAt(p.x, top, p.z, 4.4, 4.4, 0.55, 14, 'both');
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * Math.PI * 2;
      gal.cylAt(p.x + Math.cos(a) * 4.15, top + 0.55, p.z + Math.sin(a) * 4.15, 0.07, 0.07, 1.25, 5, 'none');
    }
    gal.torus(xf(p.x, top + 1.8, p.z), 4.15, 0.09, 28, 5);
    ctx.kit.emissive(PAL.gate, 3.6, p.x, p.z).cylAt(p.x, top + 0.75, p.z, 1.75, 1.75, 3.1, 10, 'both');
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      gal.cylAt(p.x + Math.cos(a) * 2.35, top + 0.55, p.z + Math.sin(a) * 2.35, 0.13, 0.13, 3.55, 5, 'none');
    }
    gal.cylAt(p.x, top + 4.1, p.z, 2.9, 2.75, 0.45, 12, 'both');
    gal.cylAt(p.x, top + 4.55, p.z, 2.7, 0.25, 2.5, 12, 'bottom');
    gal.cylAt(p.x, top + 7.0, p.z, 0.16, 0.05, 2.2, 5, 'top');
    ctx.lights.add({ x: p.x, y: top + 2.2, z: p.z, color: PAL.gate, intensity: 620, distance: 96, volumetric: 0.5, pulse: swellPulse(SWELLS.rigLamp, 4.4) });
    halos.push({ x: p.x, y: top + 2.2, z: p.z, vx: 0, vy: 0, vz: 0, size: 30, life: 1, phase: 0.8, seed: 0.77 });
  }
  {
    // a quay crane on the right bank: a lattice mast, a jib reaching over the coping, a counterweight, a cab and a slung load
    const p = { ...site(ctx, -42, hw + 12, 0) };
    const gy = bankAt(-42, 1) + 0.9;
    const st = surf('rustSteel', p.x, p.z, true);
    st.boxAt(p.x, gy + 0.5, p.z, 5, 1, 5, p.yaw);
    mast(st, [p.x, gy + 1, p.z], [p.x, gy + 19, p.z], 3.4, 2.5, 5, 0.42);
    const tip = { ...site(ctx, -42, hw - 1.5, 0) };
    const tail = { ...site(ctx, -42, hw + 21, 0) };
    mast(st, [p.x, gy + 20.5, p.z], [tip.x, gy + 24, tip.z], 1.9, 0.9, 6, 0.28);
    mast(st, [p.x, gy + 20.5, p.z], [tail.x, gy + 21, tail.z], 1.9, 1.5, 3, 0.28);
    mast(st, [p.x, gy + 19, p.z], [p.x, gy + 27.5, p.z], 2.2, 0.5, 2, 0.3);
    pipe(st, p.x, gy + 27.5, p.z, tip.x, gy + 24.4, tip.z, 0.09, 4);
    pipe(st, p.x, gy + 27.5, p.z, tail.x, gy + 21.4, tail.z, 0.09, 4);
    rock(ctx, 'basalt', tail.x, tail.z, -1000).boxAt(tail.x, gy + 19.4, tail.z, 3.2, 2.4, 2.4, p.yaw);
    const cab = surf('terracotta', p.x, p.z, true);
    const cx = site(ctx, -42, hw + 10.2, 0);
    cab.boxAt(cx.x, gy + 18.4, cx.z, 2.2, 2.4, 2.6, p.yaw);
    ctx.kit.emissive('#ffb04a', 2.0, cx.x, cx.z).boxAt(site(ctx, -42, hw + 9.06, 0).x, gy + 18.7, site(ctx, -42, hw + 9.06, 0).z, 0.1, 1.0, 1.9, p.yaw);
    const hook = site(ctx, -42, hw + 1.4, 0);
    pipe(st, hook.x, gy + 23.4, hook.z, hook.x, gy + 9.4, hook.z, 0.07, 4);
    for (const d of [-0.9, 0.9]) pipe(st, hook.x, gy + 9.4, hook.z, hook.x + Math.sin(p.yaw) * d, gy + 7.9, hook.z + Math.cos(p.yaw) * d, 0.05, 4);
    surf('timber', hook.x, hook.z, true).boxAt(hook.x, gy + 6.9, hook.z, 2.0, 1.9, 2.3, p.yaw);
    ctx.kit.emissive(PAL.rigLamp, 3.6, p.x, p.z).boxAt(p.x, gy + 28.1, p.z, 0.7, 0.7, 0.7, p.yaw);
  }
  // ash drifts and fallen blocks beyond the quays
  for (const side of [-1, 1] as const) {
    for (let k = 0; k < 6; k++) {
      const s = -130 + k * 58 + rnd() * 26;
      const p = site(ctx, s, side * (hw + 70 + rnd() * 24), 0);
      const gy = bankAt(s, side);
      drift(ctx, p.x, gy - 1.2, p.z, 15 + rnd() * 9, 9 + rnd() * 6, 4 + rnd() * 3, rnd() * 3, k + side * 7);
    }
    for (let k = 0; k < 9; k++) {
      const s = -96 + k * 26 + rnd() * 18;
      const p = site(ctx, s, side * (hw + 22 + rnd() * 40), 0);
      const gy = bankAt(s, side);
      const foot = Math.min(gy - 3, ctx.ground.heightAt(p.x, p.z));
      const g = rock(ctx, 'basalt', p.x, p.z, -1000, ctx.q.castShadow);
      if (k % 3 === 0) cluster(g, p.x, foot - 1, p.z, 2.6 + rnd() * 2.5, gy - foot + 3 + rnd() * 6, rnd, { col: 1.05, taper: 0.35 });
      else {
        cluster(g, p.x, foot - 1, p.z, 2.2, gy - foot + 0.5, rnd, { col: 1.3 });
        boulder(g, p.x, gy + 0.7, p.z, 2.2 + rnd() * 2, 1.6 + rnd(), 2 + rnd() * 1.8, k, rnd() * 6, rnd() * 0.5);
        talus(g, p.x, gy - 0.5, p.z, 4.5, 3, 1.1, rnd);
      }
    }
  }

  const halo = shared(fx, 'halo:gate', () => createHaloMaterial(fx, SWELLS.volcano, PAL.gate, 0.3, '#ffd9a0', 0.55));
  const geo = buildSprites(halos, 8);
  const mesh = spriteMesh(ctx, 'caldera:gateHalo', geo, halo, { renderOrder: 3, cullDist: 900 });
  const sgeo = buildSprites(smoke, 8);
  const smesh = spriteMesh(ctx, 'caldera:harbourSmoke', sgeo, shared(fx, 'steam:smoke', () => createSteamMaterial(fx, { base: [0.7, 0.36, 0.2], top: [0.2, 0.17, 0.18], alpha: 0.34 }, 'caldera:harbourSmoke')), { renderOrder: 7, cullDist: 600 });
  ownedPart(ctx, [mesh, smesh], [geo, sgeo]);
  info.kinds = [...kinds].sort();
  lastInfo = info;
};
