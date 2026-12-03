/**
 * Where things of the Aurora Cavern may be rooted and how high they may reach: the vault as it is actually built, and the water of
 * the channel the spiral carries over its own way out.
 */
import { createTrackSample } from '../../../core/types';
import type { BuildContext } from '../kit/types';
import { sharedOf } from './secrets/kit';

type Tunnel = NonNullable<BuildContext['terrain']['tunnels'][number]>;

/** How far under another channel's water anything of the cave must stay: nearer than this it is seen through the water from above. */
export const UNDER_WATER_M = 8;

/** `y`, lowered until nothing of a body of radius `r` standing at (x, z) shows through the water of a channel running overhead. */
export function sunk(ctx: BuildContext, s: number, x: number, z: number, y: number, r: number): number {
  const clear = sharedOf(ctx).clear;
  let top = y;
  for (let k = 0; k < 40 && clear.blockedByOthers(x, top, z, r, 0, s, undefined, 160, UNDER_WATER_M); k++) top -= 0.8;
  return top;
}

/** How far from the middle the wall stands, on `side`, `h` metres over the water there, as the vault's broken rock is built. */
export function wallAt(ctx: BuildContext, tun: Tunnel, s: number, side: 1 | -1, h: number): number {
  const n = 48;
  const o = new Float32Array((n + 1) * 3);
  tun.outline(s, n, o);
  const q = createTrackSample();
  ctx.spline.sampleAt(tun.def.branch, s, 0, q);
  let best = Infinity; let at = q.halfWidth;
  for (let i = 0; i <= n; i++) {
    const u = (o[i * 3]! - q.cx) * q.rx + (o[i * 3 + 2]! - q.cz) * q.rz;
    if (u * side <= 0) continue;
    const off = Math.abs(o[i * 3 + 1]! - (q.cy + Math.max(-q.halfWidth, Math.min(q.halfWidth, u)) * q.bankTan) - h);
    if (off < best) { best = off; at = u * side; }
  }
  return at;
}

/**
 * Where something hung from the vault has to be rooted: well into the roof as it is actually built over its footprint (radius `r`),
 * which the broken rock of the shell throws metres off its nominal line. `nominal` is the least it is given.
 */
export function rootAt(ctx: BuildContext, x: number, z: number, waterY: number, nominal: number, r: number): number {
  // (the terrain pass's ground index answers this; a bare height sampler does not, and the nominal line stands)
  const ground = ctx.ground as unknown as { lowestAbove?: (x: number, z: number, y: number) => number };
  if (!ground.lowestAbove) return nominal;
  let top = nominal;
  for (let k = 0; k < 5; k++) {
    const dx = k === 0 ? 0 : (k < 3 ? r : -r) * 0.7;
    const dz = k === 0 ? 0 : (k % 2 ? r : -r) * 0.7;
    const roof = ground.lowestAbove(x + dx, z + dz, waterY + 5);
    if (roof > -999 && roof < nominal + 6) top = Math.max(top, roof + 0.9);
  }
  return top;
}
