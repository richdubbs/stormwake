/**
 * Building faces along a hidden route's own banks: storeys of the city atlas on both sides of its water, kept clear of the main
 * loop's channel (a route's mouth and rejoin run inside it).
 */
import type { BuildContext } from '../../kit/types';
import { staticDraw, type LayerId, type PaintName } from '../city/draw';
import { mainIndexOf, wallAt, wallNormal } from './kit';

export interface Storey {
  /** Bottom and top over the water, m. */
  y0: number; y1: number;
  /** Metres outside the water edge (negative: proud of the wall). */
  out: number;
  layer: LayerId;
  paints: readonly PaintName[];
  /** V of the layer at y0, m. */
  v0?: number;
}

/**
 * Faces of `storeys` along `side` of a route from s0 to s1, in lengths of `step`; a new paint every `bay` metres. `keep` (when
 * given) must also allow a length; `clearance` (m, default 2) is how far a face keeps from the main loop's water. Returns the lengths built as [sa, sb].
 */
export function routeFaces(
  ctx: BuildContext, branch: number, side: -1 | 1, s0: number, s1: number, storeys: readonly Storey[], opts: { step?: number; bay?: number; salt: string; keep?: (s: number) => boolean; clearance?: number },
): Array<[number, number]> {
  const draw = staticDraw(ctx);
  const main = mainIndexOf(ctx);
  const step = (opts.step ?? 6) * (ctx.q.quality === 'low' ? 1.7 : ctx.q.quality === 'medium' ? 1.35 : 1);
  const bay = opts.bay ?? 12;
  const r = ctx.rng(`${opts.salt}:${side}`);
  const paints: number[] = Array.from({ length: Math.ceil((s1 - s0) / bay) + 2 }, () => r());
  const built: Array<[number, number]> = [];
  for (let s = s0; s < s1 - 0.5; s += step) {
    const b = Math.min(s1, s + step);
    const m = (s + b) / 2;
    if (opts.keep && !opts.keep(m)) continue;
    const probe = [s, m, b].some((q) => { const p = wallAt(ctx, branch, q, side, 0, 2); return main.inside(p[0], p[1], p[2], opts.clearance ?? 2); });
    if (probe) continue;
    const k = Math.floor((s - s0) / bay);
    const [nx, nz] = wallNormal(ctx, branch, m, side);
    storeys.forEach((f, i) => {
      const paint = f.paints[Math.floor(paints[(k + i * 3) % paints.length]! * f.paints.length)]!;
      const u = k * 9.6 + (s - s0);
      draw.quad(f.layer, paint, wallAt(ctx, branch, s, side, f.out, f.y0), wallAt(ctx, branch, b, side, f.out, f.y0), wallAt(ctx, branch, s, side, f.out, f.y1), wallAt(ctx, branch, b, side, f.out, f.y1), [nx, 0, nz], [u, f.v0 ?? 0, u + (b - s), (f.v0 ?? 0) + f.y1 - f.y0]);
    });
    built.push([s, b]);
  }
  return built;
}
