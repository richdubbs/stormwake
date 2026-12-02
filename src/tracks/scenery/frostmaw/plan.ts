/**
 * FROSTMAW FJORD: where the lit markers go. A pure function of the main-line spline (no scene needed), so
 * tests/frostmaw-scenery.test.ts can check the visibility rules on the plan itself:
 *
 *  - lantern posts (cyan ice lanterns) on BOTH edges at a regular spacing, closer at every squeeze (a narrow reach), drop (the
 *    water falls or climbs) and corner, staggered between the two sides so a boat always has a light ahead on each side;
 *  - buoy lines (glowing buoys) along the soft (open-water) stretches, on both edges;
 *  - the lit base of the hard ice walls (a glowing strip at the foot, on both sides) wherever the wall is hard;
 *  - blaze boards (warm amber chevrons pointing into the corner) on the OUTSIDE edge before every corner.
 *
 * The black-cobalt water under the 3 degree polar sun is nearly black: these lights are what tells a driver where the water ends,
 * where the line turns and where it falls. Numbers here are the rules the tests hold: POST_GAP_MAX, BLAZE_LEAD.
 */
import { createTrackSample } from '../../../core/types';
import type { WallKind } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';

/** Largest distance (m) between two neighbouring lantern posts of one edge, anywhere on the main line. */
export const POST_GAP_MAX = 42;
/** Spacing (m) of the posts on an open stretch, at a squeeze, at a drop and at a corner. */
export const SPACING = { open: 36, squeeze: 24, tight: 20, drop: 16, corner: 18 } as const;
/** Spacing of the buoys of a buoy line (m). */
export const BUOY_SPACING = 21;
/** How far before a corner its blaze boards stand (m): the first, the second. */
export const BLAZE_LEAD: readonly [number, number] = [96, 54];

export type PostReason = 'regular' | 'squeeze' | 'drop' | 'corner';

export interface PostSite {
  s: number;
  side: 1 | -1;
  /** 'wallLamp' hangs on a hard wall or the cave; 'post' stands on the bank of open water. */
  kind: 'post' | 'wallLamp';
  reason: PostReason;
  wall: WallKind;
}

export interface CornerRun {
  /** Where the corner starts and ends (m), the sign of the turn (+1 right, -1 left) and the arc's total turning (rad). */
  s0: number;
  s1: number;
  dir: 1 | -1;
  turn: number;
}

export interface BlazeSite {
  s: number;
  /** The outside edge of the corner (+1 right, -1 left). */
  side: 1 | -1;
  /** Direction the chevrons point (+1 right, -1 left). */
  dir: 1 | -1;
  corner: number;
}

export interface BuoySite { s: number; side: 1 | -1 }
export interface Run { s0: number; s1: number }

export interface MarkerPlan {
  posts: PostSite[];
  buoys: BuoySite[];
  blazes: BlazeSite[];
  corners: CornerRun[];
  squeezes: Run[];
  drops: Run[];
  /** Hard-wall runs: the lit foot strip is built along them. */
  hardRuns: Run[];
}

interface Row { s: number; hw: number; y: number; turn: number; dy: number; wall: WallKind }

const STEP = 4;
const AHEAD = 40;
/** sin of the heading change over AHEAD metres above which a stretch is a corner (a radius under about 220 m). */
const CORNER_TURN = 0.18;
const DROP_DY = 1.2;
const SQUEEZE_HW = 27;
const TIGHT_HW = 23;

function rows(spline: TrackSpline): Row[] {
  const a = createTrackSample();
  const b = createTrackSample();
  const L = spline.mainLength;
  const out: Row[] = [];
  for (let s = 0; s <= L + 1e-6; s += STEP) {
    spline.sampleAt(0, Math.min(L, s), 0, a);
    spline.sampleAt(0, Math.min(L, s + AHEAD), 0, b);
    out.push({ s: Math.min(L, s), hw: a.halfWidth, y: a.cy, turn: b.tx * a.rx + b.tz * a.rz, dy: b.cy - a.cy, wall: a.wall });
  }
  return out;
}

function runsOf(rs: readonly Row[], test: (r: Row) => boolean, minLen: number, gap = 24): Run[] {
  const out: Run[] = [];
  let cur: Run | null = null;
  for (const r of rs) {
    if (test(r)) {
      if (cur && r.s - cur.s1 <= gap) cur.s1 = r.s; else { if (cur) out.push(cur); cur = { s0: r.s, s1: r.s }; }
    }
  }
  if (cur) out.push(cur);
  return out.filter((x) => x.s1 - x.s0 >= minLen);
}

export function planMarkers(spline: TrackSpline): MarkerPlan {
  const rs = rows(spline);
  const L = spline.mainLength;
  const at = (s: number): Row => rs[Math.max(0, Math.min(rs.length - 1, Math.round(s / STEP)))]!;

  const corners: CornerRun[] = runsOf(rs, (r) => Math.abs(r.turn) > CORNER_TURN, 24).map((r) => {
    let sum = 0;
    for (const x of rs) if (x.s >= r.s0 && x.s <= r.s1) sum += x.turn;
    const dir: 1 | -1 = sum >= 0 ? 1 : -1;
    return { s0: r.s0, s1: r.s1, dir, turn: (sum / Math.max(1, (r.s1 - r.s0) / STEP)) * ((r.s1 - r.s0) / AHEAD) };
  });
  const drops = runsOf(rs, (r) => Math.abs(r.dy) > DROP_DY, 20);
  const squeezes = runsOf(rs, (r) => r.hw <= SQUEEZE_HW, 60, 60);
  const hardRuns = runsOf(rs, (r) => r.wall === 'hard', 30, 12);

  const spacingAt = (s: number): { gap: number; reason: PostReason } => {
    const r = at(s);
    if (Math.abs(r.turn) > CORNER_TURN) return { gap: SPACING.corner, reason: 'corner' };
    if (Math.abs(r.dy) > DROP_DY) return { gap: SPACING.drop, reason: 'drop' };
    if (r.hw <= TIGHT_HW) return { gap: SPACING.tight, reason: 'squeeze' };
    if (r.hw <= SQUEEZE_HW) return { gap: SPACING.squeeze, reason: 'squeeze' };
    return { gap: SPACING.open, reason: 'regular' };
  };

  const posts: PostSite[] = [];
  for (const side of [-1, 1] as const) {
    // the right edge starts half a gap later: the two sides alternate, so a light is always near whichever way the line leans
    let s = side === 1 ? 9 + SPACING.open / 2 : 9;
    while (s < L - 2) {
      const { gap, reason } = spacingAt(s);
      const wall = at(s).wall;
      posts.push({ s, side, kind: wall === 'hard' ? 'wallLamp' : 'post', reason, wall });
      s += gap;
    }
  }
  posts.sort((a, b) => a.s - b.s || a.side - b.side);

  const buoys: BuoySite[] = [];
  for (const side of [-1, 1] as const) {
    let s = side === 1 ? 4 + BUOY_SPACING / 2 : 4;
    while (s < L - 2) {
      if (at(s).wall !== 'hard') buoys.push({ s, side });
      s += BUOY_SPACING;
    }
  }
  buoys.sort((a, b) => a.s - b.s || a.side - b.side);

  const blazes: BlazeSite[] = [];
  corners.forEach((c, i) => {
    for (const lead of BLAZE_LEAD) {
      const s = c.s0 - lead;
      if (s < 12) continue;
      blazes.push({ s, side: (c.dir === 1 ? -1 : 1), dir: c.dir, corner: i });
    }
  });
  blazes.sort((a, b) => a.s - b.s);

  return { posts, buoys, blazes, corners, squeezes, drops, hardRuns };
}

/** Largest gap (m) between neighbouring posts of one side along the whole lap (the lap closes on itself). */
export function maxPostGap(plan: MarkerPlan, side: 1 | -1, length: number): number {
  const list = plan.posts.filter((p) => p.side === side).map((p) => p.s).sort((a, b) => a - b);
  let worst = list.length > 0 ? list[0]! + (length - list[list.length - 1]!) : length;
  for (let i = 1; i < list.length; i++) worst = Math.max(worst, list[i]! - list[i - 1]!);
  return worst;
}
