/**
 * The megacity beyond the walls: towers of every height over the plateau around the whole course, each built in stepped tiers with
 * a window grid of its own, crowned with set-back penthouses, spires or lit rooftop hoardings, their corners picked out in neon on
 * the near ones, their rooftop beacons a slow pulse (never a blink). Beyond them a second, dimmer ring of silhouettes closes the
 * horizon behind the fog.
 *
 * Towers stand where no channel is (a seeded scatter, rejected near any channel and over any hidden route's footprint); their bases
 * are driven into the ground. Window grids are atlas texels (./city): a tower tier costs ten triangles.
 */
import type { SceneryModule } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { leanAt, L, staticDraw, type Draw, type LayerId, type PaintName } from './city/draw';
import { NEON_HEX } from './blocks';
import { PAL, box, clearOf } from './kit';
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
    // no tower crowds another, and none stands in the skylight court
    if (out.some((t) => Math.hypot(t.x - x, t.z - z) < (Math.hypot(t.wx, t.wz) / 2 + r) * 0.85)) continue;
    // taller with distance, but a few near ones tower over the street too
    const near = d < 150;
    const height = (near ? 45 + rng() * 80 : 60 + rng() * 120) + Math.min(150, d * 0.18);
    out.push({ x, z, base, top: base + 6 + height, wx, wz, yaw, near, dist: d });
  }
  return out;
}

interface Tier { x: number; z: number; wx: number; wz: number; y0: number; y1: number; yaw: number }

/** The four walls and the roof of one tier, window grid starting on its own cell so neighbours differ. */
function tier(draw: Draw, layer: LayerId, paint: PaintName, t: Tier, u: number, v: number, roof = true): void {
  const c = Math.cos(t.yaw); const s = Math.sin(t.yaw);
  const ax = c; const az = -s; // local +X in the world
  const bx = s; const bz = c; // local +Z
  const faces: Array<readonly [number, number, number, number]> = [[ax, az, t.wx / 2, t.wz], [-ax, -az, t.wx / 2, t.wz], [bx, bz, t.wz / 2, t.wx], [-bx, -bz, t.wz / 2, t.wx]];
  faces.forEach(([nx, nz, off, width], i) => {
    draw.panel(layer, paint, t.x + nx * off, t.y0, t.z + nz * off, nx, nz, width, t.y1 - t.y0, u + i * 9.6, v + i * 6.4);
  });
  if (roof) draw.top(L.roof, 'wet', t.x, t.y1, t.z, t.wx, t.wz, t.yaw);
}

/** Farthest tower (from the line) that carries neon edges and hoardings on the low and medium presets. */
export const LIT_MAX_LOW = 250;
export const LIT_MAX_MEDIUM = 350;

const NEON: readonly PaintName[] = ['neonPink', 'neonCyan', 'neonAmber', 'neonViolet', 'neonCyan', 'neonRed', 'neonGreen'];

export const buildKowloonSkyline: SceneryModule = (ctx) => {
  const { kit, spline } = ctx;
  const draw = staticDraw(ctx);
  const count = Math.round(190 * ctx.q.density);
  const towers = planSkyline(ctx, count);
  const rng = ctx.rng('kowloon:towers');
  const beacon = ctx.fx.pulseStrip(PAL.red, KOW_RATES.beaconBlinkHz, 3.6);
  const holo = [
    ctx.fx.pulseStrip(PAL.cyan, KOW_RATES.signSwellHz, 2.8),
    ctx.fx.pulseStrip(PAL.pink, KOW_RATES.signSwellHz * 0.9, 2.8),
    ctx.fx.pulseStrip(PAL.violet, KOW_RATES.signSwellHz * 1.1, 2.6),
    ctx.fx.pulseStrip(PAL.amber, KOW_RATES.signSwellHz * 0.8, 2.6),
  ];
  const litMax = ctx.q.quality === 'low' ? LIT_MAX_LOW : ctx.q.quality === 'medium' ? LIT_MAX_MEDIUM : Infinity;
  const sample = createTrackSample();
  /** Unit direction from a tower to the nearest point of the course (which face the rider sees). */
  const toward = (x: number, z: number): [number, number] => {
    let best = 1e18; let bx = 0; let bz = 1;
    for (let s = 0; s < spline.mainLength; s += 60) {
      spline.sampleAt(0, s, 0, sample);
      const d = (sample.cx - x) ** 2 + (sample.cz - z) ** 2;
      if (d < best) { best = d; bx = sample.cx - x; bz = sample.cz - z; }
    }
    const l = Math.hypot(bx, bz) || 1;
    return [bx / l, bz / l];
  };
  for (const t of towers) {
    const h = t.top - t.base;
    const kind = rng();
    const glass = kind < 0.34;
    const layer = glass ? L.curtain : kind < 0.72 || t.dist > 260 ? L.tower : L.tenement;
    const far = t.dist > 220;
    const paints: readonly PaintName[] = far ? ['farCool', 'farWarm', 'farViolet'] : glass ? ['slate', 'navy', 'steel'] : ['concrete', 'concreteWarm', 'olive', 'slate', 'rose'];
    const paint = paints[Math.floor(rng() * paints.length)]!;
    const u = Math.floor(rng() * 8) * 2.4; const v = Math.floor(rng() * 8) * 3.2;
    const tiers = h > 110 ? 3 : h > 70 ? 2 : 1;
    let y = t.base; let wx = t.wx; let wz = t.wz;
    const cuts = tiers === 3 ? [0.56, 0.82, 1] : tiers === 2 ? [0.72, 1] : [1];
    cuts.forEach((f, i) => {
      const y1 = t.base + h * f;
      tier(draw, layer, paint, { x: t.x, z: t.z, wx, wz, y0: y, y1, yaw: t.yaw }, u + i * 4.8, v, true);
      // a cornice slab where the tower steps in
      if (i < cuts.length - 1) draw.box(L.plain, 'concrete', t.x, y1 + 0.35, t.z, wx + 0.9, 0.7, wz + 0.9, t.yaw);
      y = y1; wx *= 0.76; wz *= 0.76;
    });
    const crownW = wx / 0.76; const crownZ = wz / 0.76;
    // the crown: a penthouse with a spire, a ring of light, or a plant deck with tanks
    const crown = rng();
    if (crown < 0.36) {
      tier(draw, L.curtain, paint, { x: t.x, z: t.z, wx: crownW * 0.5, wz: crownZ * 0.5, y0: t.top, y1: t.top + 6, yaw: t.yaw }, u, v);
      draw.cyl(L.plain, 'steel', t.x, t.top + 6, t.z, 0.9, 0.12, 12 + rng() * 14, 5, 'none');
    } else if (crown < 0.68) {
      for (const k of [-1, 1]) {
        draw.cyl(L.planks, 'rust', t.x + k * crownW * 0.18, t.top + 1.2, t.z - k * crownZ * 0.14, 2.1, 2.1, 3.2, 8, 'top');
        draw.box(L.plain, 'steel', t.x + k * crownW * 0.18, t.top + 0.6, t.z - k * crownZ * 0.14, 2.6, 1.2, 2.6, t.yaw);
      }
      draw.box(L.corrugated, 'grey', t.x, t.top + 1.4, t.z + crownZ * 0.22, crownW * 0.4, 2.8, crownZ * 0.2, t.yaw);
    } else {
      draw.box(L.plain, 'steel', t.x, t.top + 1, t.z, crownW * 0.86, 2, crownZ * 0.86, t.yaw);
      if (t.dist <= litMax) {
        const hex = [PAL.cyan, PAL.pink, PAL.amber, PAL.violet][Math.floor(rng() * 4)]!;
        leanAt(kit.emissive(hex, 2.0, t.x, t.z), t.x, t.top + 2.15, t.z, crownW * 0.9, 0.34, crownZ * 0.9, t.yaw);
      }
    }
    // roof beacon: a mast and a slow red pulse
    const mh = 7 + rng() * 7;
    draw.cyl(L.plain, 'steel', t.x, t.top, t.z, 0.34, 0.18, mh + 2, 5, 'none');
    box(kit.custom(beacon, t.x, t.z), t.x, t.top + mh + 2.4, t.z, 1.1, 1.1, 1.1, t.yaw);
    if (t.dist > litMax) continue;
    const c = Math.cos(t.yaw); const s = Math.sin(t.yaw);
    // neon up two corners of the near towers
    if (t.dist < 300 && rng() < 0.46) {
      const hex = [PAL.cyan, PAL.pink, PAL.violet, PAL.amber, PAL.green][Math.floor(rng() * 5)]!;
      const top = t.base + h * cuts[0]!;
      for (const k of [-1, 1]) {
        const lx = (t.wx / 2 + 0.15) * k; const lz = (t.wz / 2 + 0.15) * k;
        leanAt(kit.emissive(hex, 1.9, t.x, t.z), t.x + lx * c + lz * s, (t.base + 8 + top) / 2, t.z - lx * s + lz * c, 0.42, top - t.base - 8, 0.42, t.yaw);
      }
    }
    // a tall hoarding on the face toward the course, framed by a slowly swelling strip
    if (t.dist < 330 && rng() < 0.52) {
      const [dx, dz] = toward(t.x, t.z);
      const faces: Array<readonly [number, number, number, number]> = [[c, -s, t.wx / 2, t.wz], [-c, s, t.wx / 2, t.wz], [s, c, t.wz / 2, t.wx], [-s, -c, t.wz / 2, t.wx]];
      let best = faces[0]!; let score = -2;
      for (const f of faces) { const d = f[0] * dx + f[1] * dz; if (d > score) { score = d; best = f; } }
      const [nx, nz, off, width] = best;
      const paintN = NEON[Math.floor(rng() * NEON.length)]!;
      const tall = rng() < 0.6;
      const size = Math.min(width * (tall ? 0.42 : 0.22), tall ? 7 : 4.4);
      const across = tall ? 1 : Math.min(4, Math.floor((width * 0.9) / size));
      const down = tall ? 3 + Math.floor(rng() * 3) : 1;
      const hh = down * size;
      const y0 = Math.max(t.base + 20, t.base + h * cuts[0]! - hh - 4 - rng() * 14);
      const side = tall ? (rng() < 0.5 ? -1 : 1) * (width / 2 - size / 2 - 0.6) : 0;
      const rx = nz; const rz = -nx;
      const px = t.x + nx * (off + 0.45) + rx * side; const pz = t.z + nz * (off + 0.45) + rz * side;
      draw.panel(L.plain, 'black', px - nx * 0.15, y0 - 0.4, pz - nz * 0.15, nx, nz, across * size + 0.8, hh + 0.8);
      draw.panel(L.signs, paintN, px, y0, pz, nx, nz, across * size, hh, Math.floor(rng() * 4), Math.floor(rng() * 4), 1 / size);
      const mat = holo[Math.floor(rng() * holo.length)]!;
      const b = kit.custom(mat, px, pz);
      b.uvScale = 0.02;
      const yawF = Math.atan2(nx, nz);
      for (const yy of [y0 - 0.55, y0 + hh + 0.55]) b.boxAt(px, yy, pz, across * size + 1, 0.3, 0.2, yawF);
    }
  }
  // the far ring: plain tall silhouettes with dim windows, closing the horizon beyond the course's own towers
  const ring = ctx.rng('kowloon:far');
  let cx = 0; let cz = 0; let n = 0;
  for (let s = 0; s < spline.mainLength; s += 100, n++) { spline.sampleAt(0, s, 0, sample); cx += sample.cx; cz += sample.cz; }
  cx /= n; cz /= n;
  const farCount = Math.round(120 * Math.max(0.45, ctx.q.density) * (ctx.q.quality === 'low' ? 0.75 : ctx.q.quality === 'medium' ? 0.85 : 1));
  for (let i = 0; i < farCount; i++) {
    const a = ((i + ring() * 0.8) / farCount) * Math.PI * 2;
    const rad = 980 + ring() * 380;
    const x = cx + Math.cos(a) * rad; const z = cz + Math.sin(a) * rad;
    const w = 26 + ring() * 40;
    // (no terrain reaches this far out: the walls run down into the flood, so a high view never shows one hanging in the air)
    const ground = kowloonTerrainStyle.land(x, z, 700, 0) - 8;
    const base = Math.min(ground, -6);
    const h = 60 + ring() * ring() * 210 + (ground - base);
    const paint: PaintName = ring() < 0.5 ? 'farCool' : ring() < 0.5 ? 'farViolet' : 'farWarm';
    tier(draw, L.tower, paint, { x, z, wx: w, wz: w * (0.6 + ring() * 0.5), y0: base, y1: base + h, yaw: -a + Math.PI / 2 }, ring() * 40, ring() * 40, false);
    if (ring() < 0.4) tier(draw, L.tower, paint, { x, z, wx: w * 0.5, wz: w * 0.4, y0: base + h, y1: base + h + 16 + ring() * 30, yaw: -a + Math.PI / 2 }, ring() * 40, ring() * 40, false);
    else if (ring() < 0.4) leanAt(kit.emissive(NEON_HEX.neonPink ?? PAL.pink, 1.6, x, z), x, base + h + 0.6, z, w * 0.9, 1.2, 1.2, -a + Math.PI / 2);
  }
};
