/**
 * CALDERA ABYSS: what must stay clear. The course's dressing is placed beside the main loop, but the five hidden routes cut through
 * the same rock: a post, a column or a crack placed by the main's rule can stand in a route's water. Every builder that places
 * things near a wall asks here first (tests/caldera-scenery sweeps the built rock against the same rule).
 */
import { createTrackSample } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { BuildContext } from '../kit/types';
import { calderaSecretMouths } from './secrets/omit';

interface Water { branch: number; s: number; x: number; y: number; z: number; tx: number; tz: number; rx: number; rz: number; hw: number }

const STEP = 2;
const CELL = 24;
interface Index { cells: Map<string, Water[]> }

const MEMO = new WeakMap<TrackSpline, Map<boolean, Index>>();

function indexOf(spline: TrackSpline, secret: boolean): Index {
  let per = MEMO.get(spline);
  if (!per) { per = new Map(); MEMO.set(spline, per); }
  let have = per.get(secret);
  if (have) return have;
  const cells = new Map<string, Water[]>();
  const q = createTrackSample();
  const first = secret ? 1 : 0;
  const last = secret ? spline.branchCount - 1 : 0;
  for (let b = first; b <= last; b++) {
    const len = spline.length(b);
    for (let s = 0; s <= len; s += STEP) {
      spline.sampleAt(b, s, 0, q);
      const l = Math.hypot(q.tx, q.tz) || 1;
      const w: Water = { branch: b, s, x: q.cx, y: q.cy, z: q.cz, tx: q.tx / l, tz: q.tz / l, rx: q.rx, rz: q.rz, hw: q.halfWidth };
      const key = `${Math.floor(w.x / CELL)},${Math.floor(w.z / CELL)}`;
      const list = cells.get(key);
      if (list) list.push(w); else cells.set(key, [w]);
    }
  }
  have = { cells };
  per.set(secret, have);
  return have;
}

/** How far outside (+) or inside (-) the water's edge (x, z) is, over every sample within reach whose height band holds `y`. */
function edgeDistance(index: Index, x: number, y: number | null, z: number, below: number, above: number, reach: number): number {
  const r = Math.ceil((reach + 24) / CELL);
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  let best = Infinity;
  for (let i = -r; i <= r; i++) {
    for (let j = -r; j <= r; j++) {
      const list = index.cells.get(`${cx + i},${cz + j}`);
      if (!list) continue;
      for (const w of list) {
        const dx = x - w.x;
        const dz = z - w.z;
        const along = dx * w.tx + dz * w.tz;
        if (Math.abs(along) > STEP * 0.75) continue;
        const lat = dx * w.rx + dz * w.rz;
        if (y !== null && (y < w.y - below || y > w.y + above)) continue;
        const d = Math.abs(lat) - w.hw;
        if (d < best) best = d;
      }
    }
  }
  return best;
}

/**
 * True when (x, z) lies within `margin` of a hidden route's water, at a height a boat there could meet (`y` null: any height; else
 * between 4 m under and 12 m over that route's water).
 */
export function blocksRoute(ctx: BuildContext, x: number, y: number | null, z: number, margin = 1.5): boolean {
  return edgeDistance(indexOf(ctx.spline, true), x, y, z, 4, 12, margin) < margin;
}

/**
 * True when a hidden route's water stands over (x, y, z), or within `margin` of doing so. Where a route comes in higher than the
 * main's own edge, a light set at that edge lies under the route's surface and shows through it as a lime-green smear.
 */
export function underRouteWater(ctx: BuildContext, x: number, y: number, z: number, margin = 1): boolean {
  // (the route's water from 0.3 to 4 m above the place)
  return edgeDistance(indexOf(ctx.spline, true), x, y, z, 4, -0.3, margin) < margin;
}

/** Signed distance (m) of (x, z) outside the water of any hidden route (+ outside), Infinity when none is near. Plan only. */
export function routeClearance(spline: TrackSpline, x: number, z: number): number {
  return edgeDistance(indexOf(spline, true), x, null, z, 0, 0, 40);
}

/** Signed distance (m) of (x, z) outside the main loop's water (+ outside), Infinity when none is near. */
export function mainClearance(spline: TrackSpline, x: number, z: number): number {
  return edgeDistance(indexOf(spline, false), x, null, z, 0, 0, 56);
}

/** True when main-loop distance `s` on `side` lies in a doorway mouth cut of the wall (`pad` m wider each way). */
export function inMouth(s: number, side: -1 | 1, pad = 0): boolean {
  return calderaSecretMouths().some((m) => m.side === side && s >= m.s0 - pad && s <= m.s1 + pad);
}
