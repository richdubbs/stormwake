/**
 * CALDERA ABYSS: broken rock along the foot of a wall, so no wall meets the water in a ruled line or stands as one smooth
 * sheet. Low half-sunk boulders lie on the channel edge, bedded back into the wall, and between them bundles of basalt columns
 * of unlike height stand against it as ribs. Visual only: nothing reaches much more than a metre inside the edge, where a hull
 * scraping the bank barely comes. Build time only.
 */
import type { BuildContext, TrackFrame } from '../../kit/types';
import { blocksRoute, mainClearance } from '../clear';
import { boulder, column } from './geo';
import { rock } from './materials';

export interface FootingOptions {
  /** Mean distance between heaps (m) on the richest preset. */
  every?: number;
  /** Share of the heaps with a rib of columns beside them (none on the low preset). */
  ribs?: number;
  /** Height of those ribs over the water (m): the least, and how much more at random. */
  rise?: readonly [number, number];
}

export function footing(ctx: BuildContext, branch: number, s0: number, s1: number, side: -1 | 1, rnd: () => number, o: FootingOptions = {}): void {
  const q = ctx.quality;
  const grow = q === 'low' ? 2.1 : q === 'medium' ? 1.9 : q === 'high' ? 1.2 : 1;
  const lean = q === 'low' || q === 'medium';
  const [least, more] = o.rise ?? [3.5, 6];
  const f = {} as TrackFrame;
  const clear = (x: number, y: number, z: number, r: number): boolean =>
    !blocksRoute(ctx, x, y + 1, z, r * 0.15) && (branch === 0 || mainClearance(ctx.spline, x, z) >= r);
  for (let s = s0; s < s1; s += (o.every ?? 17) * grow * (0.65 + rnd() * 0.7)) {
    const hw = ctx.frame(branch, s, 0, 0, f).halfWidth;
    const n = q === 'low' ? 1 : lean ? 2 : rnd() < 0.35 ? 3 : 2;
    for (let k = 0; k < n; k++) {
      const r = (0.7 + rnd() * 0.75) * (k === 0 ? 1.35 : 0.85);
      const p = ctx.frame(branch, s + (rnd() - 0.5) * 5, side * (hw + r * 0.25 + rnd() * 0.45), 0, f);
      // the third of a heap rides on the others, so the heaps stand at unlike heights
      const y = p.y - 0.3 + rnd() * 0.45 + (k === 2 ? r * 0.8 : 0);
      const ry = r * (0.6 + rnd() * 0.65);
      const variant = Math.floor(rnd() * 4);
      const yaw = rnd() * 6;
      const tilt = (rnd() - 0.5) * 0.6;
      if (clear(p.x, p.y, p.z, r)) boulder(rock(ctx, 'basalt', p.x, p.z, p.y, false), p.x, y, p.z, r * 1.2, ry, r, variant, yaw, tilt);
    }
    if (q === 'low' || rnd() >= (o.ribs ?? 0.55)) continue;
    const from = s + 2.5 + rnd() * 3;
    const m = lean ? 2 : 2 + Math.floor(rnd() * 2);
    let along = 0;
    for (let j = 0; j < m; j++) {
      const r = 0.55 + rnd() * 0.5;
      along += r * 1.55;
      const p = ctx.frame(branch, from + along, side * (hw + r * 0.4 + rnd() * 0.45), 0, f);
      const h = (least + rnd() * more) * (j === 1 ? 1 : 0.45 + rnd() * 0.4);
      const variant = Math.floor(rnd() * 4);
      const yaw = rnd() * 1.05;
      const tx = (rnd() - 0.5) * 0.12;
      const tz = (rnd() - 0.5) * 0.12;
      if (clear(p.x, p.y, p.z, r)) column(rock(ctx, 'basalt', p.x, p.z, p.y, false), p.x, p.y - 2.5, p.z, r, h + 2.5, variant, yaw, tx, tz);
    }
  }
}
