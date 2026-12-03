/**
 * Catmull-Rom track network: elevation, width, banking, current and branch topology.
 * project() is the single source of truth for "where on the course is this point",
 * including stacked channels (cave above lagoon, spiral lift) via the TrackCursor.
 *
 * Two opt-in behaviours belong to courses with hidden routes (any branch carrying `secret` or `doorway`) and stay off
 * for every other course, so those project exactly as they always have:
 *  - cursorAssist: project() also scores the cursor's own branch near cursor.s (the "grid trap" fix, below);
 *  - doorwayOpen(): the one-sided window in a parent's wall (BranchDef.doorway);
 *  - routeGuard: project() only moves a cursor ONTO a hidden route by its mouth (never by its tail, which is a way out
 *    that overlaps the main line for the last 80 m or so), and never for a rival unless the secret is a hunter one.
 * physics/TrackProjector.ts mirrors project() and must be changed together with it.
 */
import type * as THREE from 'three/webgpu';
import { DEG, clamp, lerp, wrap, wrapDelta } from '../core/math';
import type { BranchDef, DoorwayDef, SplinePoint, TrackCursor, TrackSample, WallKind } from '../core/types';

/*
 * JUMP MOUTHS (SecretDef.catchFromAbove). A ledge a few metres past its feeder ramp is a floor in the air, and a hull in
 * flight comes onto it from above only. "Gaining" below means the hull climbs faster than the floor under it does.
 *  - Lower than JUMP_CATCH_CLEAR_M over the floor and gaining on it: the ledge does not take the hull. Taken from
 *    underneath it would stop the jump as it begins.
 *  - Inside the route's width, between JUMP_LAND_UNDER_M under and JUMP_LAND_REACH_M over the floor and not gaining: the
 *    ledge takes the hull before anything else, because it is about to land there. Without this the water of the parent,
 *    a few metres further down, can score better, and the hull sinks through the ledge as the floor comes up to it.
 * A hull on the water, and a hull already on the route, is not affected.
 */
export const JUMP_CATCH_CLEAR_M = 1.2;
export const JUMP_LAND_REACH_M = 2.5;
export const JUMP_LAND_UNDER_M = 0.3;
/** How far a hull may stand off a stretch of a jump mouth along it and still count as over it (a bend), m. */
export const JUMP_ALONG_SLACK_M = 1;

/** The velocity of a hull that is in the air; null for one that is not. Only the three components are read. */
export type AirVelocity = { readonly x: number; readonly y: number; readonly z: number } | null;

/**
 * What a jump mouth does with a hull in flight: -1 it does not take it, 1 it takes it before anything else, 0 the usual
 * scoring. `dy`: the hull over the floor there, m; `gain`: how fast that grows, m/s; `outside`: metres outside the width.
 */
export function jumpCatch(dy: number, gain: number, outside: number): -1 | 0 | 1 {
  if (gain > 0) return dy < JUMP_CATCH_CLEAR_M ? -1 : 0;
  return outside < 0.01 && dy >= -JUMP_LAND_UNDER_M && dy <= JUMP_LAND_REACH_M ? 1 : 0;
}

export interface SplineNode {
  s: number;
  x: number; y: number; z: number;
  tx: number; ty: number; tz: number;
  rx: number; rz: number;
  w: number;
  bankTan: number;
  waves: number;
  slope: number;
  flow: number;
  depth: number;
  wall: WallKind;
  point: number; // index of the control point that starts this segment
}

export interface BranchInfo {
  index: number;
  name: string;
  kind: BranchDef['kind'];
  closed: boolean;
  length: number;
  entryMainS: number;
  exitMainS: number;
  risk: number;
  requiresBoost: boolean;
  targetSpeedKt: number;
  /** A hidden route (BranchDef.secret): off the minimap until found, never taken by the AI. */
  secret: boolean;
  /**
   * The route leaves the main line's beat swell alone: it adds no flat joints at its mouth and exit (the water layer's
   * swellJoints). True for a secret unless its SecretDef says `swellOptOut: false`; false for every other branch.
   */
  swellOptOut: boolean;
}

const NODE_SPACING = 3;
/** Score taken off a jump mouth that is about to be landed on (jumpCatch): more than any other water under it can score. */
export const JUMP_TAKE_BONUS = 100;
const CELL = 32;
const MARGIN = 18;
/** A boat may only switch ONTO a different branch if it is no further than this below its surface. */
const LIP_TOLERANCE = 2.5;
/**
 * Grid-trap fix: on a cursorAssist course project() also scores this many nodes either side of the cursor's own
 * position on the cursor's own branch (about 50-70 m each way), whether or not the boat's grid cell lists them.
 */
export const CURSOR_SCAN_NODES = 24;
/** A doorway lets a hull out into the target route's footprint: its half width plus this, m. */
export const DOORWAY_MARGIN = 2;
/** The hull must be no lower than this below the target's surface to pass a doorway (a deck above is not an exit). */
export const DOORWAY_BELOW = LIP_TOLERANCE;
/** ... and no higher than this above it (a vault clears a ledge, not the sky). */
export const DOORWAY_ABOVE = 40;

const cellKey = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

/** A doorway in the wall of `parent`, entered into branch `target` (see DoorwayDef). */
export interface DoorwayInfo {
  readonly target: number;
  readonly parent: number;
  readonly s0: number;
  readonly s1: number;
  readonly side: 1 | -1;
  /** Rival (AI) hulls may use it too: only a secret that says `ai: 'hunter'`. Otherwise their wall stays solid. */
  readonly rivals: boolean;
}

/** How much of a hidden route, from its start, counts as its mouth: the rest is where it merges back into its parent. */
export const ROUTE_MOUTH_SHARE = 0.4;

/**
 * Where a cursor may be moved ONTO a hidden route (a branch with a `secret`), shared by TrackSpline.project() and
 * TrackProjector.project(). A route's tail runs level with, and inside the footprint of, the road it rejoins (a merge
 * 80 m long), and its mouth starts beside the wall it leaves through: without this a boat that flew or scraped the wall
 * there had its cursor taken by the route, which announced a find nobody made and, for a rival, put it on a road that is
 * not its to take. The cursor still moves OFF a route anywhere, and a child route hands back to its parent anywhere.
 * Does nothing (`active` false) on a course without hidden routes.
 */
export class RouteGuard {
  readonly active: boolean;
  private readonly secret: Uint8Array;
  private readonly hunter: Uint8Array;
  private readonly parent: Int16Array;
  private readonly reach: Float64Array;
  private readonly fromAbove: Uint8Array;

  constructor(branches: readonly BranchDef[], lengthOf: (branch: number) => number) {
    const n = branches.length;
    this.secret = new Uint8Array(n);
    this.hunter = new Uint8Array(n);
    this.parent = new Int16Array(n);
    this.reach = new Float64Array(n);
    this.fromAbove = new Uint8Array(n);
    let any = false;
    branches.forEach((def, i) => {
      if (def.secret === undefined || i === 0) return;
      any = true;
      this.secret[i] = 1;
      this.hunter[i] = def.secret.ai === 'hunter' ? 1 : 0;
      this.parent[i] = def.secret.parent ?? 0;
      this.reach[i] = lengthOf(i) * ROUTE_MOUTH_SHARE;
      this.fromAbove[i] = def.secret.catchFromAbove ? 1 : 0;
    });
    this.active = any;
  }

  /** Whether branch `to` is a jump mouth for a hull whose cursor is on `from` (see jumpCatch). */
  jumpMouth(to: number, from: number): boolean {
    return this.fromAbove[to] === 1 && from === this.parent[to];
  }

  /**
   * True when a hull whose cursor is on branch `from` may NOT be moved onto branch `to` at distance `s` along it.
   * `rival`: an AI hull (the sim's `!isPlayer`, or a human-flagged boat that an AI drives).
   */
  refuses(to: number, s: number, from: number, rival: boolean): boolean {
    if (this.secret[to] === 0 || from === to) return false;
    if (rival && this.hunter[to] === 0) return true;
    if (from > 0 && this.parent[from] === to) return false; // a child route hands back to its parent anywhere
    if (this.parent[to]! > 0) return from !== this.parent[to]; // a route off a route is entered from its parent only
    if (from !== 0) return true; // two routes meet only through the main loop
    return s > this.reach[to]!; // from the main loop: by the mouth only
  }
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
}

export class TrackSpline {
  private readonly nodes: SplineNode[][] = [];
  private readonly infos: BranchInfo[] = [];
  private readonly controlS: number[][] = [];
  private readonly grid = new Map<number, number[]>();
  private readonly doorways: DoorwayInfo[] = [];
  /** True on a course with hidden routes: project() then also scores the cursor's own branch near the cursor. */
  readonly cursorAssist: boolean;
  /** Where a cursor may move onto a hidden route (see RouteGuard). */
  readonly routeGuard: RouteGuard;

  constructor(branches: readonly BranchDef[]) {
    if (branches.length === 0 || !branches[0]!.closed) {
      throw new Error('TrackSpline: branch 0 must exist and be the closed main loop');
    }
    this.cursorAssist = branches.some((def) => def.secret !== undefined || def.doorway !== undefined);
    branches.forEach((def, i) => this.buildBranch(def, i));
    branches.forEach((def, i) => {
      if (def.doorway) this.doorways.push(this.makeDoorway(def, i, def.doorway));
    });
    const main = this.infos[0]!;
    main.entryMainS = 0;
    main.exitMainS = main.length;
    for (let b = 1; b < branches.length; b++) {
      const def = branches[b]!;
      const first = def.points[0]!;
      const last = def.points[def.points.length - 1]!;
      this.infos[b]!.entryMainS = def.entryS ?? this.nearestMainS(first);
      this.infos[b]!.exitMainS = def.exitS ?? this.nearestMainS(last);
    }
    this.routeGuard = new RouteGuard(branches, (b) => this.infos[b]!.length);
    this.buildGrid();
  }

  get branchCount(): number { return this.nodes.length; }
  /** True when any branch has a doorway. */
  get hasDoorways(): boolean { return this.doorways.length > 0; }
  get mainLength(): number { return this.infos[0]!.length; }
  length(branch: number): number { return this.infos[branch]!.length; }
  branchInfo(branch: number): Readonly<BranchInfo> { return this.infos[branch]!; }
  /** Dense samples for mesh building and minimaps. For closed branches the loop returns to samples[0]. */
  samples(branch: number): readonly Readonly<SplineNode>[] { return this.nodes[branch]!; }
  sAtControlPoint(branch: number, index: number): number { return this.controlS[branch]![index]!; }

  wrapS(branch: number, s: number): number {
    const info = this.infos[branch]!;
    return info.closed ? wrap(s, info.length) : clamp(s, 0, info.length);
  }

  mainSAt(branch: number, s: number): number {
    if (branch === 0) return wrap(s, this.mainLength);
    const info = this.infos[branch]!;
    const span = wrap(info.exitMainS - info.entryMainS, this.mainLength);
    return wrap(info.entryMainS + span * clamp(s / info.length, 0, 1), this.mainLength);
  }

  sampleAt(branch: number, s: number, u: number, out: TrackSample): TrackSample {
    const list = this.nodes[branch]!;
    const info = this.infos[branch]!;
    const ws = this.wrapS(branch, s);
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid]!.s <= ws) lo = mid;
      else hi = mid - 1;
    }
    const a = list[lo]!;
    const isLast = lo === list.length - 1;
    const b = isLast ? (info.closed ? list[0]! : a) : list[lo + 1]!;
    const end = isLast ? info.length : b.s;
    const t = end > a.s ? clamp((ws - a.s) / (end - a.s), 0, 1) : 0;
    return this.fill(branch, a, b, t, ws, u, out);
  }

  positionAt(branch: number, s: number, u: number, h: number, out: THREE.Vector3): THREE.Vector3 {
    const q = this.scratchA;
    this.sampleAt(branch, s, u, q);
    return out.set(q.cx + q.rx * u, q.y + h, q.cz + q.rz * u);
  }

  private readonly scratchA: TrackSample = {
    branch: 0, s: 0, mainS: 0, u: 0, y: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 0, tz: -1, rx: 1, rz: 0,
    halfWidth: 30, bankTan: 0, waves: 1, slope: 0, flowX: 0, flowZ: 0, depth: 10, wall: 'open',
  };

  private fill(
    branch: number, a: SplineNode, b: SplineNode, t: number, s: number, u: number, out: TrackSample,
  ): TrackSample {
    out.branch = branch;
    out.s = s;
    out.mainS = this.mainSAt(branch, s);
    out.u = u;
    out.cx = lerp(a.x, b.x, t);
    out.cy = lerp(a.y, b.y, t);
    out.cz = lerp(a.z, b.z, t);
    const tx = lerp(a.tx, b.tx, t);
    const ty = lerp(a.ty, b.ty, t);
    const tz = lerp(a.tz, b.tz, t);
    const tl = Math.hypot(tx, ty, tz) || 1;
    out.tx = tx / tl;
    out.ty = ty / tl;
    out.tz = tz / tl;
    const rx = lerp(a.rx, b.rx, t);
    const rz = lerp(a.rz, b.rz, t);
    const rl = Math.hypot(rx, rz) || 1;
    out.rx = rx / rl;
    out.rz = rz / rl;
    out.halfWidth = lerp(a.w, b.w, t);
    out.bankTan = lerp(a.bankTan, b.bankTan, t);
    out.y = out.cy + clamp(u, -out.halfWidth, out.halfWidth) * out.bankTan;
    out.waves = lerp(a.waves, b.waves, t);
    out.slope = lerp(a.slope, b.slope, t);
    const flow = lerp(a.flow, b.flow, t);
    out.flowX = out.tx * flow;
    out.flowZ = out.tz * flow;
    out.depth = lerp(a.depth, b.depth, t);
    out.wall = t < 0.5 ? a.wall : b.wall;
    return out;
  }

  /**
   * Locate a world point on the network. If cursor.branch >= 0 it is used for continuity and
   * layer disambiguation, and is updated in place. Pass cursor = null for a stateless query. `rival`: the hull is an AI's
   * (see RouteGuard); it only matters on a course with hidden routes, as does `air`, the velocity of a hull in flight
   * (jump mouths).
   */
  project(
    x: number, y: number, z: number, cursor: TrackCursor | null, out: TrackSample, rival = false, air: AirVelocity = null,
  ): TrackSample {
    const guard = this.routeGuard.active ? this.routeGuard : null;
    const cell = this.grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    let bestScore = Infinity;
    let bestBranch = 0;
    let bestIndex = 0;
    let bestT = 0;
    let bestU = 0;

    const consider = (branch: number, i: number): void => {
      const list = this.nodes[branch]!;
      const info = this.infos[branch]!;
      const a = list[i]!;
      const isLast = i === list.length - 1;
      if (isLast && !info.closed) return;
      const b = isLast ? list[0]! : list[i + 1]!;
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      const t = len2 > 1e-9 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / len2, 0, 1) : 0;
      const dx = x - (a.x + abx * t);
      const dz = z - (a.z + abz * t);
      const rx = lerp(a.rx, b.rx, t);
      const rz = lerp(a.rz, b.rz, t);
      const w = lerp(a.w, b.w, t);
      const u = dx * rx + dz * rz;
      const along = Math.sqrt(Math.max(0, dx * dx + dz * dz - u * u));
      const outside = Math.max(0, Math.abs(u) - w) + along;
      const baseY = lerp(a.y, b.y, t) + clamp(u, -w, w) * lerp(a.bankTan, b.bankTan, t);
      const dy = y - baseY;
      let score = outside * 4 + (Math.abs(u) / (w || 1)) * 0.4;
      score += dy > 4 ? (dy - 4) * 0.35 : dy < -LIP_TOLERANCE ? (-dy - LIP_TOLERANCE) * 3 : 0;
      if (cursor && cursor.branch >= 0) {
        const s = isLast ? lerp(a.s, info.length, t) : lerp(a.s, b.s, t);
        if (cursor.branch === branch) {
          const d = Math.abs(info.closed ? wrapDelta(s, cursor.s, info.length) : s - cursor.s);
          score += Math.max(0, d - 20) * 0.6;
        } else {
          if (guard && guard.refuses(branch, s, cursor.branch, rival)) return;
          const d = Math.abs(wrapDelta(this.mainSAt(branch, s), cursor.mainS, this.mainLength));
          score += Math.max(0, d - 40) * 0.6 + 1.5;
          if (dy < -LIP_TOLERANCE) score += 1000; // cannot climb onto a higher channel from below
          if (guard && air && guard.jumpMouth(branch, cursor.branch)) {
            const floorRate = len2 > 1e-9 ? ((b.y - a.y) * (air.x * abx + air.z * abz)) / len2 : 0;
            // off the width, or off this stretch of the route: `outside` would count the slant of a bend's cross-lines too
            const off = Math.max(0, Math.abs(u) - w) + Math.max(0, along - JUMP_ALONG_SLACK_M);
            const catches = jumpCatch(dy, air.y - floorRate, off);
            if (catches < 0) return;
            if (catches > 0) score -= JUMP_TAKE_BONUS;
          }
        }
      }
      if (score < bestScore) {
        bestScore = score;
        bestBranch = branch;
        bestIndex = i;
        bestT = t;
        bestU = u;
      }
    };

    if (cell) {
      for (let k = 0; k < cell.length; k++) {
        const ref = cell[k]!;
        consider(ref >>> 20, ref & 0xfffff);
      }
    }
    // Grid-trap fix. A grid cell lists only nodes within halfWidth + MARGIN of it, so a boat that drifts past that
    // margin (an open wall lets it) can stand in a cell holding only an unrelated route, which then wins however bad
    // its score. On courses with hidden routes the cursor's own branch near the cursor is always a candidate too.
    if (this.cursorAssist && cursor && cursor.branch >= 0 && cursor.branch < this.nodes.length) {
      const cb = cursor.branch;
      const n = this.nodes[cb]!.length;
      const closed = this.infos[cb]!.closed;
      const i0 = this.nodeIndexAt(cb, cursor.s);
      for (let k = -CURSOR_SCAN_NODES; k <= CURSOR_SCAN_NODES; k++) {
        const i = i0 + k;
        if (closed) consider(cb, wrap(i, n));
        else if (i >= 0 && i < n) consider(cb, i);
      }
    }
    if (bestScore === Infinity) {
      for (let b = 0; b < this.nodes.length; b++) {
        for (let i = 0; i < this.nodes[b]!.length; i++) consider(b, i);
      }
    }

    const list = this.nodes[bestBranch]!;
    const a = list[bestIndex]!;
    const isLast = bestIndex === list.length - 1;
    const b = isLast ? list[0]! : list[bestIndex + 1]!;
    const s = lerp(a.s, isLast ? this.infos[bestBranch]!.length : b.s, bestT);
    this.fill(bestBranch, a, b, bestT, this.wrapS(bestBranch, s), bestU, out);
    if (cursor) {
      cursor.branch = out.branch;
      cursor.s = out.s;
      cursor.mainS = out.mainS;
    }
    return out;
  }

  /** Index of the last node of `branch` at or before distance s (s is wrapped or clamped like sampleAt). */
  nodeIndexAt(branch: number, s: number): number {
    const list = this.nodes[branch]!;
    const ws = this.wrapS(branch, s);
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid]!.s <= ws) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * Doorway test (BranchDef.doorway). True when a hull at world (x, y, z), standing beyond the wall on `side` of a
   * channel sample on `branch` at distance `s`, is in a doorway window of that branch and inside the footprint of
   * the route the window opens into (its half width + DOORWAY_MARGIN in plan, and from DOORWAY_BELOW under to
   * DOORWAY_ABOVE over its water surface). The wall pass then lets it through; the opposite wall and every other
   * stretch stay solid. `hidden` (per branch, non-zero = the route does not exist yet, TrackProjector.hidden) keeps
   * the wall shut in front of a route that a catastrophe has still to open. `rival` (an AI hull) is let through
   * only by a doorway whose secret says `ai: 'hunter'`: rivals never take a secret by scraping a wall. Allocation
   * free; false at once on a course without doorways.
   */
  doorwayOpen(
    branch: number, s: number, side: number, x: number, y: number, z: number, hidden?: ArrayLike<number>,
    rival = false,
  ): boolean {
    const ds = this.doorways;
    for (let k = 0; k < ds.length; k++) {
      const d = ds[k]!;
      if (d.parent !== branch || d.side !== side) continue;
      if (hidden && hidden[d.target] !== 0) continue;
      if (rival && !d.rivals) continue;
      const info = this.infos[branch]!;
      const inWindow = info.closed
        ? wrap(s - d.s0, info.length) <= wrap(d.s1 - d.s0, info.length)
        : s >= d.s0 && s <= d.s1;
      if (inWindow && this.insideFootprint(d.target, x, y, z)) return true;
    }
    return false;
  }

  /** Is (x, y, z) over an open route's channel plus DOORWAY_MARGIN, and within the doorway's height window of it? */
  private insideFootprint(branch: number, x: number, y: number, z: number): boolean {
    const list = this.nodes[branch]!;
    const last = list.length - 1;
    for (let i = 0; i < last; i++) {
      const a = list[i]!;
      const b = list[i + 1]!;
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      const t = len2 > 1e-9 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / len2, 0, 1) : 0;
      const dx = x - (a.x + abx * t);
      const dz = z - (a.z + abz * t);
      const w = lerp(a.w, b.w, t);
      const reach = w + DOORWAY_MARGIN;
      if (dx * dx + dz * dz > reach * reach) continue;
      const u = dx * lerp(a.rx, b.rx, t) + dz * lerp(a.rz, b.rz, t);
      const dy = y - (lerp(a.y, b.y, t) + clamp(u, -w, w) * lerp(a.bankTan, b.bankTan, t));
      if (dy >= -DOORWAY_BELOW && dy <= DOORWAY_ABOVE) return true;
    }
    return false;
  }

  private makeDoorway(def: BranchDef, target: number, door: DoorwayDef): DoorwayInfo {
    const parent = def.secret?.parent ?? 0;
    if (!Number.isInteger(parent) || parent < 0 || parent >= this.nodes.length || parent === target) {
      throw new Error(`TrackSpline: doorway of "${def.name}" has no valid parent branch`);
    }
    if (def.closed) throw new Error(`TrackSpline: doorway of "${def.name}": a closed branch has no mouth`);
    if (door.side !== 1 && door.side !== -1) throw new Error(`TrackSpline: doorway of "${def.name}" needs side -1 or 1`);
    const open = !this.infos[parent]!.closed;
    if (!Number.isFinite(door.s0) || !Number.isFinite(door.s1) || (open && door.s1 <= door.s0)) {
      throw new Error(`TrackSpline: doorway of "${def.name}" needs s0 < s1`);
    }
    return { target, parent, s0: door.s0, s1: door.s1, side: door.side, rivals: def.secret?.ai === 'hunter' };
  }

  private nearestMainS(p: SplinePoint): number {
    let best = Infinity;
    let s = 0;
    for (const n of this.nodes[0]!) {
      const d = Math.hypot(n.x - p.x, n.z - p.z) + Math.abs(n.y - p.y) * 1.5;
      if (d < best) {
        best = d;
        s = n.s;
      }
    }
    return s;
  }

  private buildBranch(def: BranchDef, index: number): void {
    const pts = def.points;
    const n = pts.length;
    if (n < (def.closed ? 4 : 2)) throw new Error(`TrackSpline: branch "${def.name}" needs more points`);
    const get = (i: number): { x: number; y: number; z: number } => {
      if (def.closed) return pts[wrap(i, n)]!;
      if (i < 0) {
        const a = pts[0]!;
        const b = pts[1]!;
        return { x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z };
      }
      if (i >= n) {
        const a = pts[n - 1]!;
        const b = pts[n - 2]!;
        return { x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z };
      }
      return pts[i]!;
    };
    const list: SplineNode[] = [];
    const controlS: number[] = [];
    const segments = def.closed ? n : n - 1;
    const attr = (p: SplinePoint) => ({
      w: p.w, bank: p.bank ?? 0, waves: p.waves ?? 1, slope: p.slope ?? 0, flow: p.flow ?? 0,
      depth: p.depth ?? 12, wall: p.wall ?? ('open' as WallKind),
    });
    const push = (seg: number, t: number): void => {
      const i0 = get(seg - 1);
      const i1 = get(seg);
      const i2 = get(seg + 1);
      const i3 = get(seg + 2);
      const a = attr(pts[def.closed ? wrap(seg, n) : Math.min(seg, n - 1)]!);
      const b = attr(pts[def.closed ? wrap(seg + 1, n) : Math.min(seg + 1, n - 1)]!);
      list.push({
        s: 0,
        x: catmull(i0.x, i1.x, i2.x, i3.x, t),
        y: catmull(i0.y, i1.y, i2.y, i3.y, t),
        z: catmull(i0.z, i1.z, i2.z, i3.z, t),
        tx: 0, ty: 0, tz: -1, rx: 1, rz: 0,
        w: lerp(a.w, b.w, t),
        bankTan: Math.tan(lerp(a.bank, b.bank, t) * DEG),
        waves: lerp(a.waves, b.waves, t),
        slope: lerp(a.slope, b.slope, t),
        flow: lerp(a.flow, b.flow, t),
        depth: lerp(a.depth, b.depth, t),
        wall: t < 0.5 ? a.wall : b.wall,
        point: seg,
      });
    };
    for (let seg = 0; seg < segments; seg++) {
      const p = get(seg);
      const q = get(seg + 1);
      const steps = Math.max(2, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) / NODE_SPACING));
      for (let k = 0; k < steps; k++) push(seg, k / steps);
    }
    if (!def.closed) push(segments - 1, 1);

    let total = 0;
    for (let i = 0; i < list.length; i++) {
      if (i > 0) {
        const p = list[i - 1]!;
        const q = list[i]!;
        total += Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
      }
      list[i]!.s = total;
    }
    if (def.closed) {
      const p = list[list.length - 1]!;
      const q = list[0]!;
      total += Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    }
    for (const node of list) {
      if (controlS[node.point] === undefined) controlS[node.point] = node.s;
    }
    if (!def.closed) controlS[n - 1] = total;

    const m = list.length;
    for (let i = 0; i < m; i++) {
      const prev = list[def.closed ? wrap(i - 1, m) : Math.max(0, i - 1)]!;
      const next = list[def.closed ? wrap(i + 1, m) : Math.min(m - 1, i + 1)]!;
      const node = list[i]!;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const dz = next.z - prev.z;
      const l = Math.hypot(dx, dy, dz) || 1;
      node.tx = dx / l;
      node.ty = dy / l;
      node.tz = dz / l;
      const h = Math.hypot(dx, dz) || 1;
      node.rx = -dz / h;
      node.rz = dx / h;
      const gradient = -dy / h; // positive when descending
      node.slope = Math.max(node.slope, clamp((gradient - 0.12) / 0.26, 0, 1));
    }

    this.nodes.push(list);
    this.controlS.push(controlS);
    this.infos.push({
      index, name: def.name, kind: def.kind, closed: def.closed, length: total,
      entryMainS: 0, exitMainS: 0, risk: def.risk,
      requiresBoost: def.requiresBoost ?? false, targetSpeedKt: def.targetSpeedKt,
      secret: def.secret !== undefined, swellOptOut: def.secret !== undefined && def.secret.swellOptOut !== false,
    });
  }

  private buildGrid(): void {
    for (let b = 0; b < this.nodes.length; b++) {
      const list = this.nodes[b]!;
      for (let i = 0; i < list.length; i++) {
        const node = list[i]!;
        const r = node.w + MARGIN;
        const x0 = Math.floor((node.x - r) / CELL);
        const x1 = Math.floor((node.x + r) / CELL);
        const z0 = Math.floor((node.z - r) / CELL);
        const z1 = Math.floor((node.z + r) / CELL);
        for (let ix = x0; ix <= x1; ix++) {
          for (let iz = z0; iz <= z1; iz++) {
            const key = cellKey(ix, iz);
            let cell = this.grid.get(key);
            if (!cell) this.grid.set(key, (cell = []));
            cell.push((b << 20) | i);
          }
        }
      }
    }
  }
}
