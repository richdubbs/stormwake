/**
 * The megacity beyond the walls: towers of every height scattered over the plateau around the whole course, banded with lit floors,
 * their rooftop beacons (a slow pulse, never a blink), and the holographic signs the near ones carry (tall pulsing bars in the
 * neon palette).
 *
 * Towers stand where no channel is (a seeded scatter, rejected near any channel and over any hidden route's footprint); their
 * bases are driven into the plateau. Floors are single emissive quads; the whole skyline is a few thousand triangles.
 */
import type { SceneryModule } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { PAL, box, clearOf, panel } from './kit';
import { KOW_RATES } from './patterns';
import { kowloonTerrainStyle } from './terrainStyle';

export interface Tower { x: number; z: number; base: number; top: number; wx: number; wz: number; yaw: number; near: boolean; dist: number }

/** The skyline plan: plain data, so the tests can check it keeps out of every channel. */
export function planSkyline(ctx: Parameters<SceneryModule>[0], count: number): Tower[] {
  const rng = ctx.rng('kowloon:skyline');
  const clear = clearOf(ctx);
  const sample = createTrackSample();
  // coarse polyline of the main loop (every 15 m) for the nearest distance
  const xs: number[] = []; const zs: number[] = [];
  const n = Math.floor(ctx.spline.mainLength / 15);
  let minX = 1e9; let maxX = -1e9; let minZ = 1e9; let maxZ = -1e9;
  for (let i = 0; i < n; i++) {
    ctx.spline.sampleAt(0, i * 15, 0, sample);
    xs.push(sample.cx); zs.push(sample.cz);
    minX = Math.min(minX, sample.cx); maxX = Math.max(maxX, sample.cx); minZ = Math.min(minZ, sample.cz); maxZ = Math.max(maxZ, sample.cz);
  }
  const nearest = (x: number, z: number): number => {
    let best = 1e18;
    for (let i = 0; i < xs.length; i++) { const d = (xs[i]! - x) ** 2 + (zs[i]! - z) ** 2; if (d < best) best = d; }
    return Math.sqrt(best);
  };
  const out: Tower[] = [];
  const PAD = 520;
  for (let tries = 0; tries < count * 40 && out.length < count; tries++) {
    const x = minX - PAD + rng() * (maxX - minX + 2 * PAD);
    const z = minZ - PAD + rng() * (maxZ - minZ + 2 * PAD);
    const wx = 14 + rng() * 18; const wz = 14 + rng() * 18;
    const yaw = rng() * Math.PI;
    const d = nearest(x, z);
    const r = Math.hypot(wx, wz) / 2;
    if (d < 60 + r * 0.6) continue;
    const base = kowloonTerrainStyle.land(x, z, d, 0) - 6;
    if (clear.blocked(x, base + 4, z, Math.min(16, r + 4))) continue;
    // taller with distance, but a few near ones tower over the street too
    const near = d < 150;
    const height = (near ? 45 + rng() * 80 : 60 + rng() * 120) + Math.min(150, d * 0.18);
    out.push({ x, z, base, top: base + 6 + height, wx, wz, yaw, near, dist: d });
  }
  return out;
}

/** Farthest tower (from the line) that has lit floors on the low and medium presets: the near radius of their chunk plans. */
export const LIT_MAX_LOW = 250;
export const LIT_MAX_MEDIUM = 350;

export const buildKowloonSkyline: SceneryModule = (ctx) => {
  const { kit } = ctx;
  const count = Math.round(190 * ctx.q.density);
  const towers = planSkyline(ctx, count);
  const rng = ctx.rng('kowloon:towers');
  const beacon = ctx.fx.pulseStrip(PAL.red, KOW_RATES.beaconBlinkHz, 3.6);
  const holo = [
    ctx.fx.pulseStrip(PAL.cyan, KOW_RATES.signSwellHz, 3.4),
    ctx.fx.pulseStrip(PAL.pink, KOW_RATES.signSwellHz * 0.9, 3.4),
    ctx.fx.pulseStrip(PAL.violet, KOW_RATES.signSwellHz * 1.1, 3.2),
    ctx.fx.pulseStrip(PAL.amber, KOW_RATES.signSwellHz * 0.8, 3.2),
  ];
  const tints = [PAL.sodium, PAL.cyan, PAL.pink, PAL.ice, PAL.sodium, PAL.amber] as const;
  // lit floors only where the course's own chunks reach: on the lower presets the far field has no emissive chunks of its own (one
  // per sector of the compass, each a draw and a chunk for a few hundred small quads beyond the emissive cull distance)
  const litMax = ctx.q.quality === 'low' ? LIT_MAX_LOW : ctx.q.quality === 'medium' ? LIT_MAX_MEDIUM : Infinity;
  for (const t of towers) {
    const cx = t.x; const cz = t.z;
    const h = t.top - t.base;
    kit.surface(rng() < 0.5 ? 'concrete' : 'plaster', cx, cz, false).boxAt(cx, t.base + h / 2, cz, t.wx, h, t.wz, t.yaw);
    // lit floors: bands up the four faces, a different tint per face
    const ax = Math.cos(t.yaw); const az = -Math.sin(t.yaw); // local +X in the world
    const bx = Math.sin(t.yaw); const bz = Math.cos(t.yaw); // local +Z
    const pitch = 6 + rng() * 3;
    const floors = Math.min(22, Math.floor((h - 10) / pitch));
    const faces = [
      [ax, az, bx, bz, t.wx / 2, t.wz] as const, [-ax, -az, bx, bz, t.wx / 2, t.wz] as const,
      [bx, bz, ax, az, t.wz / 2, t.wx] as const, [-bx, -bz, ax, az, t.wz / 2, t.wx] as const,
    ];
    for (let f = 0; f < 4; f++) {
      const [nx, nz, dx, dz, off, width] = faces[f]!;
      const tint = tints[Math.floor(rng() * tints.length)]!;
      if (t.dist > litMax) { for (let i = 0; i < floors; i++) { if (rng() <= 0.62) { rng(); rng(); } } continue; }
      const fx = cx + nx * (off + 0.12); const fz = cz + nz * (off + 0.12);
      for (let i = 0; i < floors; i++) {
        if (rng() > 0.62) continue;
        panel(kit.emissive(tint, 0.9, fx, fz), fx, t.base + 14 + i * pitch + rng() * 2, fz, dx, dz, width * (0.5 + rng() * 0.4), 1.5, nx, nz);
      }
    }
    // roof beacon: a mast and a slow red pulse
    kit.surface('paintedSteel', cx, cz, false).cylAt(cx, t.top, cz, 0.3, 0.2, 8 + rng() * 6, 5, 'none');
    box(kit.custom(beacon, cx, cz), cx, t.top + 9 + rng() * 5, cz, 1.1, 1.1, 1.1, t.yaw);
    // holographic sign on the faces toward the course
    if (t.near && rng() < 0.55) {
      const toward = rng() < 0.5 ? 0 : 1;
      const sgn = toward === 0 ? 1 : -1;
      const nx = ax * sgn; const nz = az * sgn;
      const sw = Math.min(t.wz * 0.7, 10 + rng() * 6);
      const sh = 22 + rng() * 26;
      const y0 = t.base + 22 + rng() * Math.max(2, h - sh - 30);
      const px = cx + nx * (t.wx / 2 + 0.4); const pz = cz + nz * (t.wx / 2 + 0.4);
      const mat = holo[Math.floor(rng() * holo.length)]!;
      const bars = 4 + Math.floor(rng() * 4);
      const b = kit.custom(mat, px, pz);
      b.uvScale = 0.02;
      for (let k = 0; k < bars; k++) {
        const w = sw * (0.35 + rng() * 0.6);
        const by = y0 + ((k + 0.5) / bars) * sh;
        panel(b, px + bx * (rng() - 0.5) * (sw - w), by, pz + bz * (rng() - 0.5) * (sw - w), bx, bz, w, (sh / bars) * 0.62, nx, nz);
      }
    }
  }
};
