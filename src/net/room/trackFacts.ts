/**
 * What the room must know about a course to check what players say: its size, where claimable items sit and where the
 * grid is. It reads the same layout data the simulation uses, and needs no race to be running.
 *
 * It also derives the course's ALLOWANCES from its routes. A route credits more race distance (`claim`, the stretch of
 * the main loop between where it leaves and where it rejoins) than a boat drives along it (`drive`): the difference is
 * its `skip`. The checks hold race distance to leaky buckets, so how much skip one course may credit is a property of
 * that course, and it is read from the layout instead of being one number for all of them (net/room/checks.ts).
 */
import { wrap, wrapDelta } from '../../core/math';
import { createTrackSample, type PlayableTrackId, type TrackLayout } from '../../core/types';
import { GRID_ROW_GAP, GRID_STAGGER } from '../../physics/Simulation';
import { buildPoses } from '../../physics/world/poses';
import { TrackSpline } from '../../tracks/TrackSpline';
import { getTrackLayout } from '../../tracks/layouts';
import type { ClaimKind } from '../protocol/messages';
import { DEFAULT_ALLOWANCE, MOVE, TOP_SPEED, type Allowance } from './checks';

export interface Point { readonly x: number; readonly y: number; readonly z: number }
export interface GridStart extends Point {
  /** Race distance a boat on this grid position starts with. */
  readonly distance: number;
  /** The course's allowances (SlotTracker takes them from here). Absent: the defaults of net/room/checks. */
  readonly allowance?: Allowance;
}

/** One route of a course, as the checks see it. Branch 0 (the main loop) is not a route. */
export interface RouteFacts {
  readonly branch: number;
  readonly name: string;
  /** Main-loop distance where the route leaves, and where it rejoins: race distance runs evenly between them. */
  readonly entryS: number;
  readonly exitS: number;
  /** m a boat drives along the route. */
  readonly drive: number;
  /** m of race distance the route credits (exitS - entryS around the lap). */
  readonly claim: number;
  /** claim - drive: positive for a shortcut, negative for a detour that costs distance. */
  readonly skip: number;
  /** Branch of the route this one leaves (a route off a route), 0 for a route off the main loop. */
  readonly parent: number;
  readonly secret: boolean;
  /** First lap (1 based) in which the route can exist: the lap its catastrophe arms on, 1 for a route that always does. */
  readonly opensLap: number;
}

export interface TrackFacts {
  /** Main-line lap length, m. */
  readonly mainLength: number;
  readonly branchCount: number;
  /** Where a claimable item sits, or null: no such index, or an item an arcade race never has. */
  item(kind: ClaimKind, index: number): Point | null;
  /** Where grid position `gridSlot` (0..11) of a full grid starts. */
  gridStart(gridSlot: number): GridStart;
  /** The routes of the course and the allowances derived from them. Absent on a stand-in course (the checks' defaults). */
  readonly routes?: readonly RouteFacts[];
  readonly allowance?: Allowance;
  /** Routes that break the rules the allowances are derived under (see SKIP_RULE): empty for every shipped course. */
  readonly allowanceIssues?: readonly string[];
}

// ───────────────────────── allowances from the routes ─────────────────────────

/**
 * The speed an honest boat is assumed to cross a route at, m/s: about the fastest hull's Overdrive rating (234 kt).
 * Boosters, vault chains and falls can exceed it, but the checks are met with room to spare there: a single route
 * that credits under MOVE.sustainedSlack passes at any speed.
 */
export const HONEST_SPEED = 120;

/**
 * What one route may credit so that a boat at HONEST_SPEED is never refused: the two limits of net/room/checks written
 * as rules for a layout. `skip <= base + perDrive * drive` keeps its pace bucket (TOP_SPEED, MOVE.sustainedSlack) from
 * overflowing, and `claim / drive <= ratio` keeps its distance bucket (MOVE.distanceRate) from doing so. They are
 * rounded down from 0.458 and 2.917. The chain rule below widens the first only where several routes follow one another.
 */
export const SKIP_RULE = { base: MOVE.sustainedSlack, perDrive: 0.45, ratio: 2.9 } as const;

/** How much more pace slack than the honest chain needs at HONEST_SPEED: boosters and falls make some routes faster. */
export const PACE_MARGIN = 1.25;
/** The most the pace slack is ever widened to. A chain that needs more breaks the chain rule (`issues`). */
export const PACE_SLACK_MAX = 2 * MOVE.sustainedSlack;
/** A route that credits more than this share of a lap reads as a step backwards (progress is judged within half a lap). */
const MAX_CLAIM_SHARE = 0.5;
/** Laps counted ahead of a boat when estimating what it can still skip: far more than any race has. */
const MAX_LAPS_AHEAD = 64;

/** A route as a boat takes it: where it sits in a lap and what it credits, with nested routes folded in. */
interface Top {
  readonly branch: number;
  readonly a: number; // main-loop distance of its entry
  readonly b: number; // a + claim (may pass the lap length: a route that crosses the line)
  readonly claim: number;
  /** The least a boat drives over the route's claim, taking a route off it where that is shorter than what it replaces. */
  readonly drive: number;
  readonly skip: number;
  readonly opens: number;
}

export interface CourseAllowance {
  readonly allowance: Allowance;
  readonly routes: readonly RouteFacts[];
  /** Rules broken by the layout (SKIP_RULE, the chain rule, a route that rejoins behind where it left). */
  readonly issues: readonly string[];
  /** The most one lap's chain of routes credits above what it drives (the same as `allowance.lapSkip`), and which. */
  readonly lapSkip: number;
  readonly bestChain: readonly number[];
  /** The most the pace bucket of a boat at HONEST_SPEED holds along the worst chain of routes, m. */
  readonly chainPeak: number;
}

/** The routes of a built course. */
export function routeFacts(layout: TrackLayout, spline: TrackSpline): RouteFacts[] {
  const lap = spline.mainLength;
  const routes: RouteFacts[] = [];
  for (let b = 1; b < spline.branchCount; b++) {
    const def = layout.branches[b]!;
    const info = spline.branchInfo(b);
    const claim = wrap(info.exitMainS - info.entryMainS, lap);
    const catastrophe = def.catastrophe ? layout.catastrophes.find((c) => c.id === def.catastrophe) : undefined;
    routes.push({
      branch: b, name: def.name, entryS: info.entryMainS, exitS: info.exitMainS, drive: info.length, claim,
      skip: claim - info.length, parent: def.secret?.parent ?? 0, secret: def.secret !== undefined,
      opensLap: catastrophe ? Math.max(1, Math.round(catastrophe.triggerLap)) : 1,
    });
  }
  return routes;
}

/** Folds the routes that leave a route into it, so a chain is made of independent runs along the lap. */
function foldRoutes(routes: readonly RouteFacts[], lapLength: number): Top[] {
  const byBranch = new Map(routes.map((r) => [r.branch, r]));
  const kids = new Map<number, RouteFacts[]>();
  for (const r of routes) {
    if (r.parent !== 0 && byBranch.has(r.parent) && r.parent !== r.branch) {
      const list = kids.get(r.parent) ?? [];
      list.push(r);
      kids.set(r.parent, list);
    }
  }
  const leastDrive = (r: RouteFacts, depth: number): number => {
    let drive = r.drive;
    if (depth > 4 || !(r.claim > 0)) return drive;
    const perClaim = r.drive / r.claim; // the parent's own driving per metre credited
    for (const child of kids.get(r.branch) ?? []) {
      drive = Math.min(drive, r.drive - child.claim * perClaim + leastDrive(child, depth + 1));
    }
    return drive;
  };
  const tops: Top[] = [];
  for (const r of routes) {
    if (r.parent !== 0 && byBranch.has(r.parent) && r.parent !== r.branch) continue;
    if (!(r.claim > 0) || r.claim >= lapLength) continue;
    const drive = leastDrive(r, 0);
    tops.push({ branch: r.branch, a: r.entryS, b: r.entryS + r.claim, claim: r.claim, drive, skip: r.claim - drive, opens: r.opensLap });
  }
  return tops.sort((x, y) => x.a - y.a);
}

interface Item { readonly a: number; readonly b: number; readonly w: number; readonly id: number }

/** Heaviest set of runs that do not overlap (weighted interval scheduling). */
function heaviest(items: Item[]): { total: number; ids: number[] } {
  const sorted = items.filter((i) => i.w > 0 && i.b > i.a).sort((x, y) => x.b - y.b);
  const best: { total: number; ids: number[] }[] = [{ total: 0, ids: [] }];
  for (let k = 1; k <= sorted.length; k++) {
    const item = sorted[k - 1]!;
    let j = k - 1; // the longest prefix of runs that all end before this one starts
    while (j > 0 && sorted[j - 1]!.b > item.a) j--;
    const take = best[j]!.total + item.w;
    best[k] = take > best[k - 1]!.total ? { total: take, ids: [...best[j]!.ids, item.id] } : best[k - 1]!;
  }
  return best[sorted.length]!;
}

/**
 * The most the routes of lap `lap` (1 based) can still credit above what they drive, from main-loop distance `from`.
 * A route is credited evenly along its claim, so a boat part-way along it has only the rest to gain. `carry` counts the
 * end of a route that crossed the line into this lap.
 */
function skipFrom(tops: readonly Top[], lapLength: number, lap: number, from: number, carry: boolean): Item[] {
  const items: Item[] = [];
  for (const t of tops) {
    if (t.opens > lap || !(t.skip > 0)) continue;
    const perClaim = t.skip / t.claim;
    const shifts = carry && t.b > lapLength ? [0, -lapLength] : [0];
    for (const shift of shifts) {
      const a = Math.max(t.a + shift, from);
      const b = t.b + shift;
      if (b > a) items.push({ a, b, w: (b - a) * perClaim, id: t.branch });
    }
  }
  return items;
}

/**
 * The allowances of a course from its routes, and the rules its routes break.
 *
 *  - Pace slack. A boat at HONEST_SPEED that takes routes one after another fills its pace bucket by what each credits
 *    above TOP_SPEED x its drive time and empties it by TOP_SPEED / HONEST_SPEED - 1 metres per metre of main loop
 *    between them. The worst chain (any set of routes that do not overlap, around the lap and on into the next) sets the
 *    slack: MOVE.sustainedSlack, or PACE_MARGIN times that chain's peak if more. A cheat gains no more than this once.
 *    `speed` is HONEST_SPEED unless a test asks what a faster boat would need.
 *  - Lap skip and skip ahead feed the finish estimate (judgeFinish): no lap can be driven faster than its length less
 *    the chain of routes it can credit, and a boat cannot reach the line sooner than the routes ahead of it allow.
 */
export function deriveAllowance(
  routes: readonly RouteFacts[], lapLength: number, speed: number = HONEST_SPEED,
): CourseAllowance {
  const issues: string[] = [];
  for (const r of routes) {
    const label = `route ${r.branch} "${r.name}"`;
    if (!(r.claim > 0)) issues.push(`${label} credits no distance (it rejoins where it left): progress would freeze`);
    else if (r.claim > lapLength * MAX_CLAIM_SHARE) {
      issues.push(`${label} credits ${r.claim.toFixed(0)} m, over half a lap: it reads as a step backwards (never rejoin behind where you left)`);
    }
    if (r.skip > SKIP_RULE.base + SKIP_RULE.perDrive * r.drive) {
      issues.push(`${label} skips ${r.skip.toFixed(0)} m over ${r.drive.toFixed(0)} m of driving: over ${SKIP_RULE.base} + ${SKIP_RULE.perDrive} x drive`);
    }
    if (r.claim > SKIP_RULE.ratio * r.drive) {
      issues.push(`${label} credits ${(r.claim / r.drive).toFixed(2)} m per metre driven: over ${SKIP_RULE.ratio}`);
    }
  }

  const tops = foldRoutes(routes, lapLength);

  // The pace bucket along the worst chain: f(i) is the most it can hold on leaving route i.
  const emptied = TOP_SPEED / speed - 1;
  const runs = [...tops, ...tops.map((t) => ({ ...t, a: t.a + lapLength, b: t.b + lapLength }))];
  const held: number[] = [];
  let chainPeak = 0;
  runs.forEach((run, i) => {
    const net = run.claim - (TOP_SPEED / speed) * run.drive;
    let before = 0;
    for (let j = 0; j < i; j++) {
      if (runs[j]!.b <= run.a) before = Math.max(before, held[j]! - (run.a - runs[j]!.b) * emptied);
    }
    held.push(Math.max(0, before + net));
    chainPeak = Math.max(chainPeak, held[i]!);
  });
  const wanted = Math.ceil((chainPeak * PACE_MARGIN) / 10) * 10;
  if (wanted > PACE_SLACK_MAX) {
    issues.push(`a chain of routes needs ${wanted} m of pace slack at ${speed} m/s: over ${PACE_SLACK_MAX}`);
  }
  const paceSlack = Math.min(PACE_SLACK_MAX, Math.max(MOVE.sustainedSlack, wanted));

  const finalLap = Math.max(1, ...tops.map((t) => t.opens));
  const lapChain = heaviest(skipFrom(tops, lapLength, finalLap, 0, false));
  const lapSkip = lapChain.total;

  const allowance: Allowance = {
    paceSlack,
    distanceRate: MOVE.distanceRate,
    distanceSlack: MOVE.distanceSlack,
    lapSkip,
    skipAhead(distance: number, laps: number): number {
      if (tops.length === 0 || !(laps >= 1)) return 0;
      const done = Math.max(0, Math.floor(distance / lapLength));
      if (done >= laps) return 0;
      const from = distance > 0 ? distance - done * lapLength : 0;
      let sum = heaviest(skipFrom(tops, lapLength, done + 1, from, done >= 1)).total;
      for (let lap = done + 2; lap <= Math.min(laps, done + MAX_LAPS_AHEAD); lap++) {
        sum += heaviest(skipFrom(tops, lapLength, lap, 0, false)).total;
      }
      return sum;
    },
  };
  return { allowance, routes, issues, lapSkip, bestChain: lapChain.ids, chainPeak };
}

/**
 * Every set of routes one lap can take, in the order they are driven, as branch indexes (a route off a route follows
 * the route it leaves). Routes that overlap along the lap exclude one another; routes that a catastrophe opens only
 * count from the lap it arms on (`lap`, 1 based). Capped at `limit` chains.
 */
export function routeChains(routes: readonly RouteFacts[], lapLength: number, lap: number, limit = 5000): number[][] {
  const tops = foldRoutes(routes, lapLength).filter((t) => t.opens <= lap);
  const kidsOf = (branch: number): number[] => routes.filter((r) => r.parent === branch).map((r) => r.branch);
  const chains: number[][] = [];
  const go = (from: number, end: number, taken: number[]): void => {
    if (chains.length >= limit) return;
    if (taken.length > 0) chains.push(taken);
    for (let i = from; i < tops.length; i++) {
      const t = tops[i]!;
      if (t.a < end) continue;
      go(i + 1, t.b, [...taken, t.branch]);
      for (const kid of kidsOf(t.branch)) go(i + 1, t.b, [...taken, t.branch, kid]);
    }
  };
  go(0, -Infinity, []);
  return chains;
}

// ───────────────────────── a course ─────────────────────────

/** The facts of a course from its layout. */
export function trackFactsFromLayout(layout: TrackLayout): TrackFacts {
  const spline = new TrackSpline(layout.branches);
  const poses = buildPoses(layout, spline);
  const points = (set: { n: number; x: Float64Array; y: Float64Array; z: Float64Array }): Point[] =>
    Array.from({ length: set.n }, (_, i) => ({ x: set.x[i]!, y: set.y[i]!, z: set.z[i]! }));
  const items: Record<ClaimKind, (Point | null)[]> = {
    pickup: points(poses.pickups),
    break: points(poses.destructibles),
    // Only the 'always' hazards exist in arcade races, the one mode played online.
    hazard: points(poses.hazards).map((p, i) => (poses.hazards.always[i] === 1 ? p : null)),
  };
  const routes = routeFacts(layout, spline);
  const derived = routes.length > 0 ? deriveAllowance(routes, spline.mainLength) : null;
  const allowance = derived ? derived.allowance : DEFAULT_ALLOWANCE;

  /** The same placement as Simulation.placeOnGrid for 12 boats (tests/net.room.honest.test.ts holds them together). */
  const gridStart = (gridSlot: number): GridStart => {
    const row = gridSlot >> 1;
    const column = gridSlot & 1;
    const s = layout.startS - row * GRID_ROW_GAP - (column === 1 ? GRID_STAGGER : 0);
    const q = createTrackSample();
    spline.sampleAt(0, s, 0, q);
    const half = Math.min(7.5, q.halfWidth * 0.32);
    const u = column === 0 ? -half : half;
    spline.sampleAt(0, s, u, q);
    return {
      x: q.cx + q.rx * u, y: q.y, z: q.cz + q.rz * u, distance: wrapDelta(q.mainS, 0, spline.mainLength), allowance,
    };
  };

  return {
    mainLength: spline.mainLength,
    branchCount: spline.branchCount,
    item: (kind, index) => items[kind][index] ?? null,
    gridStart,
    routes,
    allowance,
    allowanceIssues: derived ? derived.issues : [],
  };
}

export function createTrackFacts(track: PlayableTrackId): TrackFacts {
  return trackFactsFromLayout(getTrackLayout(track));
}

/** One TrackFacts per course, built on first use and kept: only the few courses in TRACK_IDS are ever asked for. */
export function cachedTrackFacts(create = createTrackFacts): (track: PlayableTrackId) => TrackFacts {
  const cache = new Map<PlayableTrackId, TrackFacts>();
  return (track) => {
    let facts = cache.get(track);
    if (!facts) cache.set(track, (facts = create(track)));
    return facts;
  };
}
