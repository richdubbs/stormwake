/**
 * THE LAND IS A CITY. Beside and below the course the ground carries low-rise blocks with window grids, parapets, rooftop tanks and
 * signs, lit streets between them, and under the raised viaduct and the spiral knot the night market's own streets: rows of
 * awninged stalls with lanterns along lit lanes. Nothing of it stands in a channel or over a hidden route's water, and nothing
 * under a raised stretch reaches it.
 */
import type { BuildContext, SceneryModule } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { leanAt, L, staticDraw, type Draw, type LayerId, type PaintName } from './city/draw';
import { frame, lantern, sampan, type Glow } from './city/models';
import { Headroom, PAL, wrapLap } from './kit';
import { NEON_PAINTS } from './blocks';

/** Stretches whose land is another module's (the harbour quay, the leap basin, the crane yard) or must stay open (the skylight court). */
const taken = (s: number, side: number): boolean => (s > 3236 && s < 4600) || (side > 0 && s > 662 && s < 918) || (side < 0 && s > 3200 && s < 4620);

const LAYERS: ReadonlyArray<readonly [LayerId, PaintName]> = [
  [L.tenement, 'concrete'], [L.tenement, 'olive'], [L.tenementB, 'teal'], [L.tenementB, 'rose'], [L.shophouse, 'cream'], [L.shophouse, 'brick'],
  [L.tower, 'farCool'], [L.tower, 'farWarm'], [L.tenement, 'slate'],
];

function lowBlock(ctx: BuildContext, draw: Draw, r: () => number, x: number, z: number, g: number, w: number, d: number, h: number, yaw: number, rich: boolean): void {
  const [layer, paint] = LAYERS[Math.floor(r() * LAYERS.length)]!;
  const c = Math.cos(yaw); const s = Math.sin(yaw);
  const u = Math.floor(r() * 8) * 2.4; const v = Math.floor(r() * 8) * 3.2;
  const faces: Array<readonly [number, number, number, number]> = [[c, -s, w / 2, d], [-c, s, w / 2, d], [s, c, d / 2, w], [-s, -c, d / 2, w]];
  // (the faces stand a little proud of the roof: a parapet for nothing)
  faces.forEach(([nx, nz, off, width], i) => draw.panel(layer, paint, x + nx * off, g - 2, z + nz * off, nx, nz, width, h + 2.75, u + i * 7.2, v));
  draw.top(L.roof, 'wet', x, g + h, z, w, d, yaw);
  if (!rich) return;
  const roll = r();
  if (roll < 0.3) {
    draw.cyl(L.planks, 'rust', x + (r() - 0.5) * w * 0.4, g + h + 0.6, z + (r() - 0.5) * d * 0.4, 1.2, 1.2, 2, 7, 'top');
  } else if (roll < 0.58) {
    draw.box(L.corrugated, r() < 0.5 ? 'grey' : 'blue', x + (r() - 0.5) * w * 0.4, g + h + 0.7, z + (r() - 0.5) * d * 0.4, 2.2 + r() * 3, 1.4, 1.8 + r() * 2, yaw);
  } else if (roll < 0.74) {
    const i = Math.floor(r() * 4);
    const [nx, nz, off, width] = faces[i]!;
    const size = 1.8 + r(); const across = Math.max(1, Math.min(4, Math.floor((width - 1) / size)));
    draw.panel(L.signs, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, x + nx * (off - 0.4), g + h + 0.5, z + nz * (off - 0.4), nx, nz, across * size, size, Math.floor(r() * 4), Math.floor(r() * 4), 1 / size);
  } else if (roll < 0.9) {
    // a stair hut with a lit doorway on the roof, and a neon tube along two edges of the parapet
    const color = [PAL.cyan, PAL.pink, PAL.amber, PAL.violet, PAL.green][Math.floor(r() * 5)]!;
    draw.box(L.shophouse, 'cream', x + (r() - 0.5) * w * 0.35, g + h + 1.3, z + (r() - 0.5) * d * 0.35, 2.6, 2.6, 3.2, yaw);
    const [nx, nz, off, width] = faces[Math.floor(r() * 2)]!;
    leanAt(ctx.kit.emissive(color, 1.9, x, z), x + nx * (off + 0.08), g + h + 0.78, z + nz * (off + 0.08), width * 0.92, 0.14, 0.14, Math.atan2(nx, nz));
    const [mx, mz, moff, mwidth] = faces[2 + Math.floor(r() * 2)]!;
    leanAt(ctx.kit.emissive(color, 1.9, x, z), x + mx * (moff + 0.08), g + h + 0.78, z + mz * (moff + 0.08), mwidth * 0.55, 0.14, 0.14, Math.atan2(mx, mz));
  } else {
    // an aerial with its cross arms
    draw.box(L.plain, 'steel', x, g + h + 3, z, 0.16, 6, 0.16, yaw);
    for (const y of [4.4, 5.4]) draw.box(L.plain, 'steel', x, g + h + y, z, 1.8, 0.1, 0.1, yaw);
  }
}

/** One market stall: counter with goods, posts, a pitched striped awning, lanterns and a lit tray. */
function stall(draw: Draw, glow: Glow, r: () => number, x: number, g: number, z: number, yaw: number, rich: boolean): void {
  const c = Math.cos(yaw); const s = Math.sin(yaw);
  const P = (a: number, b: number): [number, number] => [x + a * c + b * s, z - a * s + b * c];
  const paint = (['red', 'blue', 'green', 'orange', 'teal', 'yellow'] as const)[Math.floor(r() * 6)]!;
  draw.box(L.shopfront, 'cream', x, g + 0.75, z, 3.4, 1.5, 1.8, yaw);
  for (const m of [-1, 1] as const) {
    const [ax, az] = P(-2.1, 0); const [bx, bz] = P(2.1, 0); const [cx, cz] = P(-2.1, m * 2.1); const [dx, dz] = P(2.1, m * 2.1);
    draw.quad(L.awning, paint, [cx, g + 2.45, cz], [dx, g + 2.45, dz], [ax, g + 3.2, az], [bx, g + 3.2, bz], [0, 1, 0], [0, 0, 4.2, 2.3]);
  }
  const col = [PAL.lantern, PAL.amber, PAL.pink, PAL.sodium][Math.floor(r() * 4)]!;
  for (const k of draw.lite ? [1.5] : [-1.5, 1.5]) { const [lx, lz] = P(k, 1.9); lantern(glow, draw, lx, g + 2.2, lz, col, 0.32, false); }
  const [tx, tz] = P(0, 0.93);
  leanAt(glow(col, 1.5, tx, tz), tx, g + 1.34, tz, 3.0, 0.14, 0.08, yaw);
  if (rich) for (const k of [-1.9, 1.9]) for (const m of [-1.8, 1.8]) { const [px, pz] = P(k, m); draw.box(L.plain, 'steel', px, g + 1.25, pz, 0.12, 2.5, 0.12, yaw); }
}

export const buildKowloonGround: SceneryModule = (ctx) => {
  const { spline } = ctx;
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z);
  const head = new Headroom(ctx);
  const sample = createTrackSample();
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const taken2 = new Map<number, true>();
  const claim = (x: number, z: number, size: number): boolean => {
    const k = (v: number): number => Math.floor(v / 9);
    for (let i = k(x - size / 2); i <= k(x + size / 2); i++) for (let j = k(z - size / 2); j <= k(z + size / 2); j++) if (taken2.has((i + 4096) * 8192 + j + 4096)) return false;
    for (let i = k(x - size / 2); i <= k(x + size / 2); i++) for (let j = k(z - size / 2); j <= k(z + size / 2); j++) taken2.set((i + 4096) * 8192 + j + 4096, true);
    return true;
  };

  // ── the market streets under the viaduct and the knot: lanes of stalls along the course, lit paving between them ──
  {
    const r = ctx.rng('kowloon:streets');
    const lanes: ReadonlyArray<number> = [-40, -24, -8, 8, 24, 40];
    const step = ctx.q.quality === 'low' ? 16 : ctx.q.quality === 'medium' ? 12 : 8.4;
    for (let s = 1924; s < 2536; s += step) {
      spline.sampleAt(0, s, 0, sample);
      const yaw = Math.atan2(-sample.tx, -sample.tz) + Math.PI / 2;
      for (const lane of lanes) {
        const u = Math.sign(lane) * (Math.abs(lane) + (Math.abs(lane) > 10 ? sample.halfWidth - 14 : 0));
        const x = sample.cx + sample.rx * u + (r() - 0.5) * 1.2; const z = sample.cz + sample.rz * u + (r() - 0.5) * 1.2;
        const g = ctx.ground.heightAt(x, z);
        if (g < -900 || g > 20) continue;
        const low = head.water(x, z, 3);
        if (low < g + 6.5) continue;
        if (!claim(x, z, 5.5)) continue;
        if (r() < 0.72) stall(draw, glow, r, x, g, z, yaw + (r() - 0.5) * 0.2, rich);
        else if (low > g + 16) lowBlock(ctx, draw, r, x, z, g, 6 + r() * 2, 6 + r() * 2, 4 + r() * Math.min(9, low - g - 10), yaw, rich);
        // the paving glows where the lane runs
        if (r() < 0.3) leanAt(glow(PAL.sodium, 1.1, x, z), x + sample.rx * 4, g + 0.2, z + sample.rz * 4, 0.35, 0.1, step * 0.8, Math.atan2(-sample.tx, -sample.tz));
      }
    }
  }

  // ── the low city beside the course: rows of blocks on the ground behind the walls ──
  const r = ctx.rng('kowloon:lowrise');
  const step = ctx.q.quality === 'low' ? 38 : ctx.q.quality === 'medium' ? 29 : ctx.q.quality === 'high' ? 23 : 19;
  const rows = ctx.q.quality === 'low' ? 2 : ctx.q.quality === 'medium' || ctx.q.quality === 'high' ? 3 : ctx.q.quality === 'ultra' ? 5 : 4;
  for (let s0 = 0; s0 < spline.mainLength; s0 += step) {
    for (const side of [-1, 1] as const) {
      for (let row = 0; row < rows; row++) {
        const s = wrapLap(s0 + (r() - 0.5) * 9 + (row % 2) * step * 0.5);
        const w = 10 + r() * 9; const d = 10 + r() * 9;
        const out = 19 + row * 25 + r() * 7;
        const roll = r(); const tall = r();
        if (taken(s, side)) continue;
        spline.sampleAt(0, s, 0, sample);
        const u = side * (sample.halfWidth + out);
        const x = sample.cx + sample.rx * u; const z = sample.cz + sample.rz * u;
        const g = ctx.ground.heightAt(x, z);
        if (g < -900 || g > 70) continue;
        const reach = Math.hypot(w, d) / 2;
        const low = head.water(x, z, reach + 4);
        let h = 5 + tall * tall * 17 + (row > 2 ? 5 : 0);
        if (low < Infinity) h = Math.min(h, low - g - 3);
        if (h < 3.5) continue;
        if (!claim(x, z, Math.max(w, d) * 0.94)) continue;
        lowBlock(ctx, draw, r, x, z, g, w, d, h, Math.atan2(-sample.tx, -sample.tz) + (roll - 0.5) * 0.5, rich && row < 3);
        // a lit street beside the block
        if (roll < 0.4) {
          const sx = x - sample.rx * side * (w / 2 + 3.2); const sz = z - sample.rz * side * (w / 2 + 3.2);
          if (head.water(sx, sz, 2) === Infinity) leanAt(glow(roll < 0.2 ? PAL.sodium : roll < 0.3 ? PAL.cyan : PAL.pink, 1.2, sx, sz), sx, g + 0.5, sz, 0.5, 0.12, d * 1.1, Math.atan2(-sample.tx, -sample.tz));
        }
      }
    }
  }

  // boats moored in the flooded streets under the viaduct
  if (rich) {
    const b = ctx.rng('kowloon:streetboats');
    for (let i = 0; i < 26; i++) {
      const s = 1950 + b() * 560;
      spline.sampleAt(0, s, 0, sample);
      const u = (b() < 0.5 ? -1 : 1) * (sample.halfWidth + 6 + b() * 40);
      const x = sample.cx + sample.rx * u; const z = sample.cz + sample.rz * u;
      const g = ctx.ground.heightAt(x, z);
      if (g < -900 || g > 1.5 || head.water(x, z, 3) < 6) continue;
      sampan(draw, glow, frame(x, 0.1, z, b() * Math.PI * 2), 5 + b() * 2, 'timber', i);
    }
  }
};
