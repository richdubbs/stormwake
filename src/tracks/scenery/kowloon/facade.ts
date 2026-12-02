/**
 * The facades of the flooded city along the upper boulevard, the torrent, the escalator rise and the on-ramp: lit windows,
 * air-conditioner boxes and drain pipes (relief on the wall plane), and blade signs hung over the water.
 *
 * Windows are single quads (two triangles) on a 4.6 m grid, a third of them lit in the neon palette: they give the walls the
 * luminance the black water needs to reflect without the cost of geometry. Blade signs stand out 1-3.4 m from the wall at least
 * 9 m above the water, so no boat meets one.
 */
import type { SceneryModule } from '../kit/types';
import { KOW_PATTERNS } from './patterns';
import {
  PAL, box, clearOf, crestAt, dressable, edgeAt, hash01, inRanges, panel, pickTint, type EdgePoint,
} from './kit';

/** Main-loop ranges the generic facade covers: the on-ramp, boulevard, bus jam, overpass, torrent; the escalator rise. */
export const FACADE_RANGES: ReadonlyArray<readonly [number, number]> = [[4580, 5149], [0, 1346], [1723, 1914]];

const CELL_M = KOW_PATTERNS.windows.periodM * 0.92;
const ROW_M = 3.8;

export const buildKowloonFacade: SceneryModule = (ctx) => {
  const { kit, spline } = ctx;
  const clear = clearOf(ctx);
  const rng = ctx.rng('kowloon:facade');
  const L = spline.mainLength;
  const lit = 0.22 + 0.2 * ctx.q.density;
  const e = {} as EdgePoint;
  const pipeRoll = (n: number): boolean => hash01(n) < 0.12;

  for (const side of [-1, 1] as const) {
    for (let s = side < 0 ? 0 : CELL_M / 2; s < L; s += CELL_M) {
      if (!inRanges(s, FACADE_RANGES)) continue;
      edgeAt(spline, s, side, -0.22, e);
      if (e.wall === 'soft' || !dressable(ctx, s, side) || clear.blocked(e.x, e.y + 2, e.z, 0.1, s)) continue;
      const crest = crestAt(s);
      const base = e.water + 5.5;
      const rows = Math.min(14, Math.floor((crest - 4 - base) / ROW_M));
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      for (let r = 0; r < rows; r++) {
        const roll = rng();
        if (roll > lit) {
          // a dark window now and then carries an air conditioner on the wall
          if (roll > 0.94) box(kit.surface('paintedSteel', e.x, e.z, false), e.x + fx * 0.25, base + r * ROW_M + 0.6, e.z + fz * 0.25, 0.9, 0.6, 0.5, e.yaw);
          continue;
        }
        const along = (rng() - 0.5) * 1.6;
        const col = pickTint(rng());
        const hot = rng() < 0.3;
        panel(kit.emissive(col, hot ? 1.5 : 1.0, e.x, e.z), e.x + tx * along, base + r * ROW_M + rng() * 0.4, e.z + tz * along, tx, tz, 1.5, 1.2, fx, fz);
      }
    }
    // drain pipes: a rusted riser every so often
    for (let s = side < 0 ? 5 : 11; s < L; s += 17) {
      if (!inRanges(s, FACADE_RANGES) || !pipeRoll(s * 0.37 + side)) continue;
      edgeAt(spline, s, side, -0.2, e);
      if (e.wall === 'soft' || !dressable(ctx, s, side) || clear.blocked(e.x, e.y + 2, e.z, 0.1, s)) continue;
      const h = Math.max(6, Math.min(40, crestAt(s) - e.water - 5));
      kit.surface('rustSteel', e.x, e.z, false).cylAt(e.x, e.water - 0.5, e.z, 0.14, 0.14, h, 6, 'none');
    }
  }

  // blade signs over the water
  const signRng = ctx.rng('kowloon:blades');
  const palette = [PAL.cyan, PAL.pink, PAL.amber, PAL.violet, PAL.green, PAL.yellow] as const;
  let k = 0;
  for (let s = 30; s < L; s += 38 + signRng() * 22, k++) {
    const side: -1 | 1 = k % 2 === 0 ? 1 : -1;
    if (!inRanges(s, FACADE_RANGES)) continue;
    edgeAt(spline, s, side, -0.3, e);
    if (e.wall === 'soft' || !dressable(ctx, s, side)) continue;
    const reach = 1.2 + signRng() * 2.2;
    const height = 3.5 + signRng() * 4;
    const y0 = e.water + 9 + signRng() * 9;
    if (y0 + height > crestAt(s) - 1.5) continue;
    const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
    const cx = e.x + fx * (reach / 2 + 0.2); const cz = e.z + fz * (reach / 2 + 0.2);
    box(kit.surface('paintedSteel', e.x, e.z, false), e.x + fx * 0.2, y0 + height * 0.5, e.z + fz * 0.2, 0.3, height + 0.6, 0.4, e.yaw);
    const frame = palette[Math.floor(signRng() * palette.length)]!;
    box(kit.emissive(frame, 2.2, cx, cz), cx, y0 + height * 0.5, cz, reach, height, 0.14, e.yaw);
    const bars = 3 + Math.floor(signRng() * 3);
    for (let b = 0; b < bars; b++) {
      const col = palette[Math.floor(signRng() * palette.length)]!;
      const by = y0 + ((b + 0.5) / bars) * height;
      box(kit.emissive(col, 2.8, cx, cz), cx, by, cz, reach * (0.45 + signRng() * 0.4), (height / bars) * 0.55, 0.22, e.yaw);
    }
  }
};
