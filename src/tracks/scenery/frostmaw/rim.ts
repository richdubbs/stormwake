/**
 * The cliff tops of the open reaches (Shelf Climb, Terrace Steps, Meltwater Cascade): what breaks their skyline up. Seen from the
 * water an even band of land over an even crest of ice read as a concrete dam carried round the course, so snow spills over the
 * lip in heavy lobes of no one width or depth, each rooted back on the plateau and its tongue dying into the face, and weathered
 * rock spurs climb out of the ice and stand over the crest. The long frozen banks (terrainStyle's BROKEN_BANKS) get their towers
 * of ice and rock here too. Static kit geometry, merged with the sector's own.
 */
import * as THREE from 'three/webgpu';
import { fbm3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import { mainFrame, shared } from './kit';
import { wallPoint, type WallHit } from './props';
import { horn } from './secrets/headland';
import { sharedOf } from './secrets/kit';
import { BROKEN_BANKS, bankShape, crestAt, crestBreak } from './terrainStyle';

/** The stretches of the loop whose crests are dressed (main-line s). */
export const RIM_RANGES: ReadonlyArray<readonly [number, number]> = [[468, 680], [1450, 1905], [3785, 4320]];

/** How far under the crest the lip is looked for, m (the face's last metres are already snow ledge). */
const LIP_UNDER_M = 4.2;

/** A lip is one face: found no further than this outside the channel's edge, and no more than this further out from one end of a
 * lobe to the other (where the land falls back the search finds some other hill's face, and the snow hung in the air between). */
const LIP_REACH_M = 34;
const LIP_STEP_M = 9;

/** [rows, sides] of the rock horns here: seen from well off, they need far fewer faces than those at a hall's mouth. */
const FAR_HORN: Readonly<Record<'fine' | 'coarse', readonly [number, number]>> = { fine: [10, 11], coarse: [7, 8] };

type P = [number, number, number];

/** One heavy lobe of snow over the lip about main distance s: whether it found a face to lie on. */
function lobe(ctx: BuildContext, rnd: () => number, s: number, side: 1 | -1, half: number, thick: number, drop: number, cols: number): boolean {
  const f0 = mainFrame(ctx, s, 0, 0);
  const crest = crestAt(s) + crestBreak(side, s) - f0.cy;
  const seed = rnd() * 40;
  const columns: P[][] = [];
  let nearest = Infinity; let furthest = 0;
  for (let c = 0; c < cols; c++) {
    const u = c / (cols - 1);
    const at = s + (u - 0.5) * 2 * half;
    const here = mainFrame(ctx, at, 0, 0);
    const own = crestAt(at) + crestBreak(side, at) - here.cy;
    const lipH = Math.min(own, crest + 3) - LIP_UNDER_M;
    const lip = wallPoint(ctx, at, side, lipH, LIP_REACH_M);
    if (!lip) return false;
    nearest = Math.min(nearest, lip.d); furthest = Math.max(furthest, lip.d);
    if (furthest - nearest > LIP_STEP_M) return false;
    // (and there is land behind it to be rooted in: a thin ridge with a drop behind holds no drift)
    const behind = ctx.ground.heightAt(lip.x - lip.nx * 5.5, lip.z - lip.nz * 5.5);
    if (behind < here.cy + lipH - 4) return false;
    // full in the middle, thinning to nothing at both ends, and lumpy along its length
    const ends = c === 0 || c === cols - 1 ? 0 : Math.pow(Math.sin(Math.PI * u), 0.55);
    const lumps = 0.55 + 0.9 * fbm3(u * 4.1 + seed, 0.3, seed * 0.37, 2);
    const t = thick * ends * lumps;
    // tongues: a few columns run far down the face, their neighbours hardly at all
    const run = drop * ends * Math.pow(Math.max(0, fbm3(u * 6.3 + seed * 1.7, 4.2, 0.8, 2) - 0.32) * 2.3, 1.6);
    const point = (hit: WallHit, out: number, y: number): P => [hit.x + hit.nx * out, y, hit.z + hit.nz * out];
    const ground = (back: number): P => {
      const x = lip.x - lip.nx * back; const z = lip.z - lip.nz * back;
      const g = ctx.ground.heightAt(x, z);
      return [x, (g > -900 ? g : here.cy + lipH) - 0.5, z];
    };
    const y = here.cy + lipH;
    // (the face found lies up to three quarters of a metre inside the ice's own: what shows at all stands out past that)
    const stand = ends === 0 ? -1.4 : 0.9 + t * 0.75;
    const root = ground(5.5);
    const back = ground(1.7);
    const column: P[] = [
      root,
      [back[0], Math.max(back[1] + 0.5, y + LIP_UNDER_M * 0.7) + t * 0.7, back[2]],
      point(lip, stand * 0.45, y + 1.1 + t * 0.62),
      point(lip, stand, y + 0.5 + t * 0.05),
      point(lip, stand * 0.82, y - t * 0.55),
    ];
    let face = lip;
    for (let k = 1; k <= 3; k++) {
      const h = lipH - t * 0.65 - (run + 0.5 * ends) * (k / 3);
      face = wallPoint(ctx, at, side, Math.max(2.5, h)) ?? face;
      const out = ends === 0 ? -1.4 : [0.95 + t * 0.34, 0.85 + t * 0.12, -1.2][k - 1]!;
      column.push(point(face, out, here.cy + Math.max(2.5, h)));
    }
    columns.push(column);
  }
  const mid = columns[cols >> 1]![3]!;
  // never over the racing water
  const clear = sharedOf(ctx).clear;
  if (columns.some((c) => c.some((p) => clear.blockedColumn(p[0], p[2], p[1] - 0.5, p[1] + 0.5, 0.6, 0, s)))) return false;
  const g = ctx.kit.customTerrain(shared(ctx).cap, mid[0], mid[2]);
  g.waterY = f0.cy;
  const rows = columns[0]!.length;
  const flat: P[][] = Array.from({ length: rows }, (_, r) => columns.map((c) => c[r]!));
  // one winding for the whole sheet: its crown looks up
  const a = flat[1]![(cols >> 1) - 1]!; const b = flat[1]![(cols >> 1) + 1]!;
  const d = flat[0]![cols >> 1]!; const e = flat[2]![cols >> 1]!;
  const up = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(e[0] - d[0], e[1] - d[1], e[2] - d[2])).y;
  g.grid(rows, cols, flat.flat(2), { flip: up < 0 });
  return true;
}

/** A rock spur climbing out of the face and over the crest at main distance s. */
function spur(ctx: BuildContext, rnd: () => number, s: number, side: 1 | -1): boolean {
  const f0 = mainFrame(ctx, s, 0, 0);
  const crest = crestAt(s) + crestBreak(side, s) - f0.cy;
  const r = 2.4 + rnd() * 2.4;
  const foot = crest * (0.36 + rnd() * 0.3);
  const over = 2.5 + rnd() * 6.5;
  const seed = 8100 + Math.floor(rnd() * 900);
  const low = wallPoint(ctx, s, side, foot + 3, LIP_REACH_M);
  const high = wallPoint(ctx, s, side, crest - LIP_UNDER_M, LIP_REACH_M);
  if (!low || !high || high.d - low.d > LIP_STEP_M * 1.5) return false;
  const stand = (hit: WallHit, back: number): { x: number; z: number } => ({ x: hit.x - hit.nx * back, z: hit.z - hit.nz * back });
  const a = stand(low, r * 0.62);
  const b = stand(high, r * 0.4);
  const y0 = f0.cy + foot - 4;
  const y1 = f0.cy + crest + over;
  const clear = sharedOf(ctx).clear;
  if (low.d < r * 1.2 || clear.blockedColumn(a.x, a.z, y0, y1, r * 1.5, 0, s)) return false;
  const g = ctx.kit.customTerrain(shared(ctx).outcrop, a.x, a.z);
  g.waterY = f0.cy;
  const fine = ctx.q.quality === 'low' || ctx.q.quality === 'medium' ? FAR_HORN.coarse : FAR_HORN.fine;
  horn(g, a.x, a.z, y0, y1, r, seed, b.x - a.x, b.z - a.z, ...fine);
  // a lower tooth beside it, so no spur stands as one post
  const along = (rnd() < 0.5 ? -1 : 1) * r * (0.95 + rnd() * 0.4);
  const next = wallPoint(ctx, s + along, side, crest - LIP_UNDER_M - 3, LIP_REACH_M);
  if (next && Math.abs(next.d - high.d) < LIP_STEP_M * 0.6) {
    const c = stand(next, r * 0.2);
    horn(g, c.x, c.z, y0 + (y1 - y0) * 0.4, y1 - over - rnd() * 3, r * 0.62, seed + 7, 0, 0, ...FAR_HORN.coarse);
  }
  return true;
}

/** Builds one cluster of seracs at the foot of a wall (./fjord). */
export type SeracCluster = (ctx: BuildContext, rnd: () => number, s: number, side: 1 | -1, base: number, r: number, h: number, d: number) => boolean;

/**
 * The towers of the broken banks: where the bank stands as a headland, seracs climb out of the water against it, and between
 * them dark buttresses of rock stand up past its top. All behind the channel's edge.
 */
function banks(ctx: BuildContext, skipped: (s: number, side: 1 | -1, margin: number) => boolean, cluster: SeracCluster): number {
  const rnd = ctx.rng('fjord:banks');
  const coarse = ctx.q.quality === 'low' || ctx.q.quality === 'medium';
  const rows = coarse ? FAR_HORN.coarse : FAR_HORN.fine;
  let n = 0;
  for (const [on, a, b] of BROKEN_BANKS) {
    for (const side of [-1, 1] as const) {
      if (on !== 0 && on !== side) continue;
      for (let s = a + 6 + rnd() * 14; s < b - 6; s += (19 + rnd() * 24) * (coarse ? 1.5 : 1)) {
        const rock = rnd() < 0.36;
        const r = 2.2 + rnd() * 2.6;
        const extra = rnd();
        if (skipped(s, side, r * 2 + 4)) continue;
        const f0 = mainFrame(ctx, s, 0, 0);
        const foot = wallPoint(ctx, s, side, 3.5);
        if (!foot) continue;
        const shape = bankShape(side, s);
        const high = 9 + 25 * shape.tall + extra * 9;
        if (!rock) {
          if (cluster(ctx, rnd, s, side, f0.cy - 3, r, high + 3, foot.d)) n++;
          continue;
        }
        const back = wallPoint(ctx, s, side, Math.min(high * 0.72, 8 + 28 * shape.tall));
        const d = Math.max(r * 1.7 + 0.4, foot.d + r * 0.35);
        const at = mainFrame(ctx, s, side * (f0.halfWidth + d), 0);
        const y1 = f0.cy + high;
        if (!back || sharedOf(ctx).clear.blockedColumn(at.x, at.z, f0.cy - 3, y1, r * 1.55, 0, s)) continue;
        const g = ctx.kit.customTerrain(shared(ctx).outcrop, at.x, at.z);
        g.waterY = f0.cy;
        const lx = (back.x - back.nx * r * 0.5 - at.x) * 0.8; const lz = (back.z - back.nz * r * 0.5 - at.z) * 0.8;
        horn(g, at.x, at.z, f0.cy - 3.5, y1, r, 9100 + Math.floor(s), lx, lz, ...rows);
        const beside = mainFrame(ctx, s + r * 1.2, side * (mainFrame(ctx, s + r * 1.2, 0, 0).halfWidth + d + r * 0.2), 0);
        horn(g, beside.x, beside.z, f0.cy - 3.5, f0.cy + high * (0.3 + extra * 0.3), r * 0.7, 9500 + Math.floor(s), lx * 0.3, lz * 0.3, ...FAR_HORN.coarse);
        n++;
      }
    }
  }
  return n;
}

/** Build counts of the last build (tests read them). */
export interface RimStats { lobes: number; spurs: number; towers: number }
let last: RimStats = { lobes: 0, spurs: 0, towers: 0 };
export const rimStats = (): RimStats => last;

export function buildRim(ctx: BuildContext, skipped: (s: number, side: 1 | -1, margin: number) => boolean, cluster: SeracCluster): void {
  const rnd = ctx.rng('fjord:rim');
  const coarse = ctx.q.quality === 'low' || ctx.q.quality === 'medium';
  let lobes = 0; let spurs = 0;
  for (const [a, b] of RIM_RANGES) {
    for (const side of [-1, 1] as const) {
      for (let s = a + rnd() * 12; s < b; s += (13 + rnd() * rnd() * 30) * (coarse ? 1.5 : 1)) {
        const half = 3.5 + rnd() * rnd() * 9;
        const thick = 1 + rnd() * 2.1;
        const drop = 5 + rnd() * 15;
        if (skipped(s, side, half + 5)) continue;
        if (lobe(ctx, rnd, s, side, half, thick, drop, coarse ? 7 : 11)) lobes++;
      }
      for (let s = a + 20 + rnd() * 45; s < b - 10; s += 52 + rnd() * 66) {
        if (skipped(s, side, 14)) continue;
        if (spur(ctx, rnd, s, side)) spurs++;
      }
    }
  }
  last = { lobes, spurs, towers: banks(ctx, skipped, cluster) };
}
