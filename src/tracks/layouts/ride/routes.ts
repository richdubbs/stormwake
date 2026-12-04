/**
 * SYNESTHESIA RAPIDS (theme-park ride): the NINE HIDDEN ROUTES as data (docs/tracks/synesthesia-ride-design.md, section 3 and
 * appendix C), and what lies on them. Part 7 of the build.
 *
 *   A The Rabbit Hole       level   panel     false wall: a cracked parapet panel (a breakable) across the doorway
 *   B The Lava Lamp Grotto  level   waterfall falls painted over the wall; do not turn, drive through
 *   C The Third Eye         level   timed     an iris gate in the mouth, which stays open (RIDE_IRIS.openFraction 1)
 *   D The Mobius Underside  level   edge      the right rail twists under; follow it over the edge
 *   E The Heart Chamber     jump    beat      a ledge from 39 m past the heart ramp, open on every beat; its lamps keep time
 *   F The Pearl             child   nested    a pearly membrane inside E (a child route with entryS / exitS taken from E)
 *   G The Mirror World      level   mirror    drive straight into your reflection
 *   H The Organ Pipes       jump    event     exists after The Drop (lap 2 and 3)
 *   I The Lotus Crown       jump    event     exists after the lotus blooms (as the leader crosses the line into lap 3)
 *
 * WHAT THIS FILE EXPORTS (the contract with the assembler, Part 8, and the scenery, Parts 12-22)
 *   buildRideRoutes()      the nine BranchDefs, branches 1..9 of the layout in the order above (RIDE_ROUTE_BRANCH). Every one is
 *                          kind 'alt' with a `secret` record, a one-sided `doorway`, and (E, F, H, I) the right wiring; fresh
 *                          objects on every call, the expensive geometry is built once.
 *   RIDE_ROUTE_DEFS        the anchor tables and the facts about each route (letter, hiding kind, doorway, ...).
 *   RIDE_ROUTE_ITEMS       what lies ON the routes, in layout units (see below).
 *   rideRouteMarks()       measured facts about each route as built (length, claim, where its mouth really is, end points).
 *   rideDropPoint() / rideBloomPoint()   world splash points of the two catastrophes (RIDE_DROP_AT, RIDE_BLOOM_AT in track terms).
 *   RIDE_AIR_EYE           the tenth petal (Ego's Third Eye, air only): it has no route, so no branch.
 *
 * RIDE_ROUTE_ITEMS (every getter returns fresh arrays; `branch` is the index in RIDE_ROUTE_BRANCH)
 *   pickups        20 pods, exactly the payouts of the design (A 1 gold 2 crimson, B 1 gold 3 blue, C 1 gold, D 1 gold 2 crimson,
 *                  E 1 gold 1 crimson, F 2 gold, G 1 gold 2 blue, H 1 gold, I 1 gold)
 *   rings          one ring on EVERY route (radius 5), so the main-line rings a route skips stay skippable (engine report
 *                  section 6). Part 8 sorts all rings into course order by spline.mainSAt(branch, s) and counts these nine in its
 *                  28-36.
 *   gates          the iris of C (style 'iris', period 6.4 s, phaseBeats 8, open 1: it never shuts)
 *   catastrophes   'the-drop' (opens H; lap 2, armed at s 2650) and 'the-bloom' (opens I; armed on lap 2, 300 m before the line)
 *   ramps          the two ramps that exist only after their catastrophe: the fallen pipe (H) and the petal (I). A layout appends
 *                  them to its own three (heart, organ, lip, in any order) and tells buildRideRoutes where each feeder stands:
 *                  buildRideRoutes({ feederRamps: { heart, organ, bloom } }), the indices into layout.ramps. The default
 *                  (0, 3, 4) is for the order [heart, organ, lip, fallen pipe, petal].
 *   destructibles  the cracked panel across A's doorway (on the main loop) and the membrane across F's mouth (on E). The three
 *                  caches and the other main-line breakables are Part 8's.
 *
 * THE PEARL HAS A DOORWAY. Its way out of the Heart Chamber is a window in the Chamber's hard wall (DoorwayDef on branch 6, in the
 * Chamber's own distance, side +1) behind the membrane: without it nothing can leave E's wall, and E's wall cannot be 'open'
 * (nothing open above sea level + 6 m). A boat leaving through it is on the Pearl; a rival's wall stays solid.
 *
 * ROUTE ENDS ARE INSIDE THE MAIN'S WATER (the 80 m parallel run-outs of the design): a boat that jumps 8 m or more over such a
 * stretch can have its cursor handed to the route for a moment (A near main s 842, B near 952, D near 2095). Discovery and the
 * AI's secret check should not read that as a visit: the mouth proper is rideRouteMarks()[i].mouthS.
 *
 * ROUTE GEOMETRY AUTHORING. Radius: the relaxation in routeBuild.ts is a repair, not a design tool. A closed loop (the
 * carousel of G) is authored as a ring of anchors, wider than the minimum, and G skips the relaxation. Doorway windows are the
 * stretch of the parent's wall that the route's own footprint (half width + 2 m) lies beyond (tests/ride-routes.test.ts checks it).
 */
import { BEAT_S } from '../../../core/beatClock';
import {
  createTrackSample, type BranchDef, type CatastropheDef, type DestructibleDef, type DoorwayDef, type GateDef, type PickupDef,
  type RampDef, type RingDef, type SecretDef,
} from '../../../core/types';
import { TrackSpline } from '../../TrackSpline';
import { buildRideMain } from './main';
import {
  buildRoutePoints, createAnchorResolver, createRouteContext, type Anchor, type RideRouteKey, type RouteShape,
} from './routeBuild';

export type { RideRouteKey } from './routeBuild';

export type RideHiding = 'panel' | 'waterfall' | 'timed' | 'edge' | 'beat' | 'nested' | 'mirror' | 'event';

export interface RideRouteDef {
  readonly key: RideRouteKey;
  readonly letter: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I';
  readonly name: string;
  readonly secretId: string;
  /** Petal on the counter lotus, 0..8 in lap order (9 is the air-only eye). */
  readonly petal: number;
  readonly hiding: RideHiding;
  readonly mouth: 'level' | 'jump' | 'child';
  /**
   * Doorway in the PARENT's wall: [parent s0, parent s1, side (+1 right)]. The main loop's own distance for a route off the main,
   * the Heart Chamber's for the Pearl.
   */
  readonly door: readonly [s0: number, s1: number, side: 1 | -1];
  readonly shape: RouteShape;
  readonly catastrophe?: 'the-drop' | 'the-bloom';
  readonly parent?: RideRouteKey;
  /** A jump mouth: the ledge does not take a climbing hull from underneath (SecretDef.catchFromAbove). */
  readonly catchFromAbove?: boolean;
  readonly risk: number;
  readonly targetSpeedKt: number;
}

const m = (s: number, u: number, dy?: number): Anchor => ({ m: dy === undefined ? [s, u] : [s, u, dy] });
const p = (x: number, z: number, y: number): Anchor => ({ p: [x, z, y] });
const r = (route: RideRouteKey, f: number, u: number): Anchor => ({ r: [route, f, u] });
const rd = (v: number): number => Math.round(v * 10) / 10;

/**
 * Anchors every `stepDeg` around a circle (screen angle 0 = +x, increasing toward +z), from `from` to `to` degrees, the water
 * height easing linearly from y0 to y1. A full turn (the carousel) is a ring of these, so its radius is the circle's radius by
 * construction instead of by luck.
 */
function ring(cx: number, cz: number, radius: number, from: number, to: number, y0: number, y1: number, stepDeg: number): Anchor[] {
  const n = Math.max(1, Math.round(Math.abs(to - from) / stepDeg));
  const out: Anchor[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    out.push(p(rd(cx + radius * Math.cos(a)), rd(cz + radius * Math.sin(a)), rd(y0 + ((y1 - y0) * i) / n)));
  }
  return out;
}

/** A bump in the parent's own frame: f is the fraction along the parent, u across (+ right): u0 + k sin^2, n spans. */
function bump(route: RideRouteKey, f0: number, f1: number, u0: number, k: number, n: number): Anchor[] {
  const out: Anchor[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push(r(route, Math.round((f0 + (f1 - f0) * t) * 1000) / 1000, rd(u0 + k * Math.sin(Math.PI * t) ** 2)));
  }
  return out;
}

// ───────────────────────────── 1. the nine routes ─────────────────────────────

export const RIDE_ROUTE_DEFS: readonly RideRouteDef[] = [
  {
    key: 'rabbit', letter: 'A', name: 'The Rabbit Hole', secretId: 'rabbit-hole', petal: 0, hiding: 'panel', mouth: 'level',
    door: [455, 540, 1], risk: 0.5, targetSpeedKt: 110,
    shape: {
      w: 11,
      anchors: [m(446, 8), m(478, 24), p(-272, -264, 29), p(-304, -242, 20), p(-322, -205, 15.5), p(-329, -155, 14),
        p(-328, -100, 13.2), p(-322, -50, 12.8), p(-312, -10, 12.4), m(786, 12), m(830, 10), m(866, 9)],
    },
  },
  {
    key: 'grotto', letter: 'B', name: 'The Lava Lamp Grotto', secretId: 'lava-lamp-grotto', petal: 1, hiding: 'waterfall', mouth: 'level',
    door: [660, 745, -1], risk: 0.5, targetSpeedKt: 110,
    shape: {
      w: 12, widths: { 3: 20, 4: 22, 5: 18 },
      anchors: [m(652, -9), m(684, -17), p(-246, -32, 12.4), p(-235, 8, 11.5), p(-228, 48, 11), p(-231, 88, 11.4),
        p(-243, 116, 11.8), m(896, -13), m(936, -11), m(972, -10)],
    },
  },
  {
    key: 'eye', letter: 'C', name: 'The Third Eye', secretId: 'third-eye', petal: 2, hiding: 'timed', mouth: 'level',
    door: [2270, 2385, 1], risk: 0.5, targetSpeedKt: 110,
    shape: {
      w: 10, minR: 60,
      anchors: [m(2255, 8), m(2290, 24), p(95, -128, 54.5), p(145, -106, 54), p(192, -78, 53.5), p(232, -42, 53),
        p(262, -8, 52.5), m(2650, 14), m(2690, 12), m(2730, 10)],
    },
  },
  {
    key: 'underside', letter: 'D', name: 'The Mobius Underside', secretId: 'mobius-underside', petal: 3, hiding: 'edge', mouth: 'level',
    door: [1826, 1922, 1], risk: 0.5, targetSpeedKt: 110,
    shape: {
      w: 11,
      anchors: [m(1790, 3), m(1822, 10), m(1856, 24), p(-74, 128, 52), p(-72, 92, 45), p(-86, 58, 40), p(-112, 30, 37),
        p(-142, 8, 36.5), p(-166, -24, 39), p(-170, -62, 43), p(-155, -94, 46), m(2118, -16), m(2152, -13), m(2190, -11)],
    },
  },
  {
    key: 'heart', letter: 'E', name: 'The Heart Chamber', secretId: 'heart-chamber', petal: 4, hiding: 'beat', mouth: 'jump',
    door: [2741, 2841, 1], catchFromAbove: true, risk: 0.5, targetSpeedKt: 110,
    // THE JUMP MOUTH leaves on the line of the heart ramp (turned 13.4 degrees out to the right), 34 to 43 m wide, its floor
    // 2.5 m over the main water where it opens and climbing to about 8 m over it some 100 m past the lip, then bending back.
    // A flight is long (60 to 150 m by speed) and cannot turn in the air: a ledge that bent away under it was a wall, and a
    // narrow one was missed (tests/synesthesia-ramps.test.ts).
    shape: {
      w: 16.9, widths: { 1: 21.5, 2: 21.5, 3: 16.5, 4: 16.9, 5: 12.9, 6: 11.7, 7: 12 },
      anchors: [m(2744.5, 29, 2.5), p(265.6, 149.2, 45.7), p(266.8, 184.7, 47.6), p(258.5, 247.2, 37.6), m(2895, 31.7, 4.1),
        m(2928, 13, 1.8), m(2954, 18.5), m(2978, 12)],
    },
  },
  {
    key: 'pearl', letter: 'F', name: 'The Pearl', secretId: 'pearl', petal: 5, hiding: 'nested', mouth: 'child', parent: 'heart',
    door: [48, 118, 1], risk: 0.5, targetSpeedKt: 100,
    shape: {
      w: 9, widths: { 4: 11, 5: 12, 6: 12, 7: 12, 8: 11 }, minR: 48,
      anchors: bump('heart', 0.04, 0.96, -3, 40, 12),
    },
  },
  {
    key: 'mirror', letter: 'G', name: 'The Mirror World', secretId: 'mirror-world', petal: 6, hiding: 'mirror', mouth: 'level',
    door: [3000, 3065, 1], risk: 0.5, targetSpeedKt: 110,
    shape: {
      w: 11, widths: { 5: 16, 6: 16, 7: 16, 8: 16 }, minR: 0,
      anchors: [m(2996, 6), m(3026, 16), p(246, 438.1, 29), p(233.3, 465.3, 28), ...ring(168, 468, 58, 25, 355, 27, 6.5, 30),
        p(229, 505, 5), m(3700, 14), m(3730, 13), m(3760, 12)],
    },
  },
  {
    key: 'organ', letter: 'H', name: 'The Organ Pipes', secretId: 'organ-pipes', petal: 7, hiding: 'event', mouth: 'jump',
    door: [2952, 3060, -1], catastrophe: 'the-drop', catchFromAbove: true, risk: 0.5, targetSpeedKt: 110,
    shape: {
      // THE JUMP MOUTH runs on along the fallen pipe's line, 4 m up and 30 to 45 m wide, and climbs for 80 m before the pipes
      // turn. It used to turn away 20 m wide while the hull was still in the air, and nearly every flight into it hit a wall.
      w: 15.1, widths: { 1: 17.2, 2: 22.8, 3: 17.7, 4: 12.7, 5: 13.4, 6: 10, 7: 10, 8: 10, 9: 10, 10: 10, 11: 10 }, minR: 48,
      anchors: [m(2956.4, -18.1, 4.1), p(301.2, 357.8, 37.6), p(297.9, 386, 43.5), p(304.2, 414.2, 45.3), p(339.8, 461.6, 40),
        p(324.6, 491.6, 40.5), p(309.4, 506.4, 37), p(286.4, 525.7, 22), p(272, 544.6, 13), p(266.8, 567.8, 5), m(3724, -12),
        m(3760, -11.5)],
    },
  },
  {
    key: 'bloom', letter: 'I', name: 'The Lotus Crown', secretId: 'lotus-crown', petal: 8, hiding: 'event', mouth: 'jump',
    door: [100, 200, -1], catastrophe: 'the-bloom', catchFromAbove: true, risk: 0.5, targetSpeedKt: 110,
    shape: {
      // THE JUMP MOUTH leaves on the line of the petal and widens to 50 m under the flight before it comes round to the west
      w: 14, widths: { 1: 21.5, 2: 21.5, 3: 24.7, 4: 26, 5: 11.2, 6: 12, 7: 12, 8: 12, 9: 12 }, minR: 48,
      anchors: [m(104.3, -22.1, 5.2), p(-34.4, -137.3, 7.7), p(-46.9, -170.2, 12.8), p(-71.4, -200.4, 19.6),
        p(-141.6, -225.3, 23.6), p(-215, -200.4, 33), p(-238.2, -188.7, 34.7), m(574, -13), m(598, -11), m(624, -9)],
    },
  },
];

/** Branch index of each route in the assembled layout (the main loop is 0). */
export const RIDE_ROUTE_BRANCH: Readonly<Record<RideRouteKey, number>> = {
  rabbit: 1, grotto: 2, eye: 3, underside: 4, heart: 5, pearl: 6, mirror: 7, organ: 8, bloom: 9,
};

/** Route keys in branch order. */
export const RIDE_ROUTE_ORDER: readonly RideRouteKey[] = RIDE_ROUTE_DEFS.map((d) => d.key);

/** The tenth petal: Ego's Third Eye, a gold core in the air over the superjump (no route, so no branch). */
export const RIDE_AIR_EYE = { id: 'egos-third-eye', name: "Ego's Third Eye", petal: 9 } as const;

// ───────────────────────────── 2. building ─────────────────────────────

export interface BuildRideRoutesOptions {
  /** Replace the route table (tuning and tests). Default RIDE_ROUTE_DEFS. */
  readonly defs?: readonly RideRouteDef[];
  /**
   * Indices into layout.ramps that feed a route: heart (E), organ (H, the fallen pipe) and bloom (I, the petal). Default
   * 0, 3 and 4: the layout's ramps are [heart, organ, lip, fallen pipe, petal].
   */
  readonly feederRamps?: Partial<Record<'heart' | 'organ' | 'bloom', number>>;
}

const DEFAULT_FEEDERS = { heart: 0, organ: 3, bloom: 4 } as const;

interface RideRouteBuild {
  readonly branches: readonly BranchDef[];
  readonly spline: TrackSpline;
}

function construct(defs: readonly RideRouteDef[]): RideRouteBuild {
  const main = buildRideMain();
  const ctx = createRouteContext(main);
  const res = createAnchorResolver(ctx);
  const out: BranchDef[] = [];
  for (const def of defs) {
    const points = buildRoutePoints(def.key, def.shape, ctx, res);
    const secret: SecretDef = { id: def.secretId, name: def.name, petal: def.petal, ai: 'never' };
    if (def.catchFromAbove) secret.catchFromAbove = true;
    const b: BranchDef = {
      name: def.name, kind: 'alt', closed: false, risk: def.risk, targetSpeedKt: def.targetSpeedKt, points, secret,
      doorway: { s0: def.door[0], s1: def.door[1], side: def.door[2] } satisfies DoorwayDef,
    };
    const first = def.shape.anchors[0]!;
    const last = def.shape.anchors[def.shape.anchors.length - 1]!;
    if ('m' in first) b.entryS = first.m[0];
    if ('m' in last) b.exitS = last.m[0];
    if (def.catastrophe) b.catastrophe = def.catastrophe;
    if (def.parent) {
      // a child route claims its parent's own race distance between its mouth and its rejoin: the parent's mainSAt of the
      // two ends (its first and last anchors are fractions of the parent's length)
      const pi = RIDE_ROUTE_BRANCH[def.parent];
      secret.parent = pi;
      const sp = new TrackSpline([main, ...out]);
      if ('r' in first) b.entryS = sp.mainSAt(pi, first.r[1] * sp.length(pi));
      if ('r' in last) b.exitS = sp.mainSAt(pi, last.r[1] * sp.length(pi));
    }
    out.push(b);
  }
  return { branches: out, spline: new TrackSpline([main, ...out]) };
}

let memo: RideRouteBuild | null = null;
const defaultBuild = (): RideRouteBuild => (memo ??= construct(RIDE_ROUTE_DEFS));

function cloneBranch(b: BranchDef): BranchDef {
  const copy: BranchDef = { ...b, points: b.points.map((pt) => ({ ...pt })) };
  if (b.secret) copy.secret = { ...b.secret, ...(b.secret.feederRamps ? { feederRamps: [...b.secret.feederRamps] } : {}) };
  if (b.doorway) copy.doorway = { ...b.doorway };
  return copy;
}

/**
 * The nine hidden routes, branches 1..9 of the layout. The geometry is built once and copied, so a layout may edit what it
 * gets. The three jump routes name the ramp that feeds them (`secret.feederRamps`) by index into the layout's ramp list.
 */
export function buildRideRoutes(opts: BuildRideRoutesOptions = {}): BranchDef[] {
  const base = opts.defs ? construct(opts.defs) : defaultBuild();
  const feeders = { ...DEFAULT_FEEDERS, ...opts.feederRamps };
  return base.branches.map((b) => {
    const copy = cloneBranch(b);
    const key = RIDE_ROUTE_ORDER[base.branches.indexOf(b)];
    if (key === 'heart' || key === 'organ' || key === 'bloom') copy.secret!.feederRamps = [feeders[key]];
    return copy;
  });
}

/** The main loop and the nine routes as the engine will see them (for tests and tools). */
export function rideRouteSpline(): TrackSpline {
  return defaultBuild().spline;
}

// ───────────────────────────── 3. marks ─────────────────────────────

export interface RideRouteMark {
  readonly key: RideRouteKey;
  readonly branch: number;
  /** Length of the route, m. */
  readonly length: number;
  /** Race distance it claims: from entryMainS to exitMainS on the main loop. */
  readonly entryMainS: number;
  readonly exitMainS: number;
  /**
   * Route distance at which the centre line first lies beyond the PARENT's wall on the doorway side: where the mouth proper
   * is (the first nodes before it are on the main loop's own water, a ledge or the inside of a hall).
   */
  readonly mouthS: number;
  /** The doorway (parent distance), copied. */
  readonly doorway: DoorwayDef;
  readonly start: { readonly x: number; readonly y: number; readonly z: number };
  readonly end: { readonly x: number; readonly y: number; readonly z: number };
}

let marksMemo: readonly RideRouteMark[] | null = null;

/** Measured facts about the nine routes as built (lengths, claims, where each mouth really is). Fresh objects. */
export function rideRouteMarks(): readonly RideRouteMark[] {
  if (!marksMemo) {
    const { spline, branches } = defaultBuild();
    marksMemo = RIDE_ROUTE_DEFS.map((def, i): RideRouteMark => {
      const b = i + 1;
      const info = spline.branchInfo(b);
      const nodes = spline.samples(b);
      const parent = branches[i]!.secret!.parent ?? 0;
      const side = def.door[2];
      const pn = spline.samples(parent);
      let mouthS = nodes[nodes.length - 1]!.s;
      for (const n of nodes) {
        let best = Infinity;
        let at = pn[0]!;
        for (const m of pn) {
          const d = (m.x - n.x) ** 2 + (m.z - n.z) ** 2 + (m.y - n.y) ** 2 * 4;
          if (d < best) { best = d; at = m; }
        }
        if (((n.x - at.x) * at.rx + (n.z - at.z) * at.rz) * side > at.w) { mouthS = n.s; break; }
      }
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      return {
        key: def.key, branch: b, length: Math.round(info.length * 10) / 10,
        entryMainS: Math.round(info.entryMainS * 10) / 10, exitMainS: Math.round(info.exitMainS * 10) / 10,
        mouthS: Math.round(mouthS * 10) / 10, doorway: { s0: def.door[0], s1: def.door[1], side: def.door[2] },
        start: { x: first.x, y: first.y, z: first.z }, end: { x: last.x, y: last.y, z: last.z },
      };
    });
  }
  return marksMemo.map((mk) => ({ ...mk, doorway: { ...mk.doorway }, start: { ...mk.start }, end: { ...mk.end } }));
}

// ───────────────────────────── 4. items ─────────────────────────────

export interface RideRouteItems {
  readonly pickups: PickupDef[];
  readonly rings: RingDef[];
  readonly gates: GateDef[];
  readonly catastrophes: CatastropheDef[];
  readonly ramps: RampDef[];
  readonly destructibles: DestructibleDef[];
}

/** [route, fraction of its length, u, kind, h]. The payouts of the design, section 3. */
const PICKUP_TABLE: ReadonlyArray<readonly [RideRouteKey, number, number, PickupDef['kind']]> = [
  ['rabbit', 0.3, 0, 'crimson'], ['rabbit', 0.55, 0, 'gold'], ['rabbit', 0.78, 0, 'crimson'],
  ['grotto', 0.25, -3, 'blue'], ['grotto', 0.4, 3, 'blue'], ['grotto', 0.55, 0, 'gold'], ['grotto', 0.72, 0, 'blue'],
  ['eye', 0.5, 0, 'gold'],
  ['underside', 0.3, 2, 'crimson'], ['underside', 0.52, 0, 'gold'], ['underside', 0.72, -2, 'crimson'],
  ['heart', 0.38, 0, 'crimson'], ['heart', 0.62, 0, 'gold'],
  ['pearl', 0.36, 0, 'gold'], ['pearl', 0.66, 0, 'gold'],
  ['mirror', 0.1, 0, 'blue'], ['mirror', 0.38, 0, 'gold'], ['mirror', 0.86, 0, 'blue'],
  ['organ', 0.55, 0, 'gold'],
  ['bloom', 0.5, 0, 'gold'],
];

/** One ring on every route: [route, fraction, u, h]. */
const RING_TABLE: ReadonlyArray<readonly [RideRouteKey, number, number, number]> = [
  ['rabbit', 0.5, 0, 2.4], ['grotto', 0.5, 0, 2.4], ['eye', 0.5, 0, 2.4], ['underside', 0.45, 0, 2.4], ['heart', 0.55, 0, 2.4],
  ['pearl', 0.5, 0, 2.4], ['mirror', 0.75, 0, 2.4], ['organ', 0.5, 0, 2.4], ['bloom', 0.5, 0, 2.4],
];
const ROUTE_RING_RADIUS = 5;

/** The two bass ramps' phase, the iris of the Third Eye, the catastrophes' ring waves (shapes of the shipped Drop). */
// The iris never shuts (the owner's rule): open for the whole of its period, so the sim's gate stays passable, the AI
// reads it as open and the blades stay drawn back. The period and phase are only what the song-locked schedule is.
export const RIDE_IRIS = { period: 16 * BEAT_S, openFraction: 1, phaseBeats: 8 } as const;

/** Ripple of an impact: a ring that spreads over the water around the splash point. */
function impactRing(x: number, y: number, z: number, speed: number, amplitude: number, width: number, halfSpan: number, duration: number, delay: number) {
  return { shape: 'ring' as const, x, z, baseY: y, dirX: 0, dirZ: 0, speed, amplitude, width, halfSpan, duration, delay };
}

/** Where The Drop lands: the east (left) side of the nave, 44 m from the main line at s 2960 (RIDE_LANDMARKS.dropSpeakers). */
export const RIDE_DROP_AT = { s: 2960, u: -44 } as const;
/** Where the lotus blooms: beside the Splashdown Lagoon, 40 m outside its left edge (RIDE_LANDMARKS.lagoonLotus is at u -48). */
export const RIDE_BLOOM_AT = { s: 120, u: -80 } as const;
/** The leader arms The Drop at this main distance on lap 2; 4 s later (rounded up to the bar line) it lands in the nave. */
export const RIDE_DROP_TRIGGER_S = 2650;
/** The leader arms the bloom this far before the line on lap 2; it opens the Lotus Crown as the lead boat starts lap 3. */
export const RIDE_BLOOM_TRIGGER_S = 4566;

function worldAt(spline: TrackSpline, s: number, u: number): { x: number; y: number; z: number } {
  const q = createTrackSample();
  spline.sampleAt(0, s, u, q);
  // the water height of the main's own centre line there (not the banked surface extended out to u)
  return { x: Math.round((q.cx + q.rx * u) * 10) / 10, y: Math.round(q.cy * 10) / 10, z: Math.round((q.cz + q.rz * u) * 10) / 10 };
}

/** World splash point of The Drop. */
export function rideDropPoint(): { x: number; y: number; z: number } {
  return worldAt(defaultBuild().spline, RIDE_DROP_AT.s, RIDE_DROP_AT.u);
}
/** World splash point of the blooming lotus. */
export function rideBloomPoint(): { x: number; y: number; z: number } {
  return worldAt(defaultBuild().spline, RIDE_BLOOM_AT.s, RIDE_BLOOM_AT.u);
}

const itemsMemo: { value: RideRouteItems | null } = { value: null };

function constructItems(): RideRouteItems {
  const { spline } = defaultBuild();
  const len = (key: RideRouteKey): number => spline.length(RIDE_ROUTE_BRANCH[key]);
  const at = (key: RideRouteKey, f: number): number => Math.round(len(key) * f * 10) / 10;
  const drop = rideDropPoint();
  const bloom = rideBloomPoint();
  const pearl = RIDE_ROUTE_BRANCH.heart;
  const eyeGateS = 66;
  return {
    pickups: PICKUP_TABLE.map(([key, f, u, kind]): PickupDef => ({ branch: RIDE_ROUTE_BRANCH[key], s: at(key, f), u, kind })),
    rings: RING_TABLE.map(([key, f, u, h]): RingDef => ({ branch: RIDE_ROUTE_BRANCH[key], s: at(key, f), u, h, radius: ROUTE_RING_RADIUS })),
    gates: [{
      id: 'third-eye-iris', branch: RIDE_ROUTE_BRANCH.eye, s: eyeGateS, u: 0, width: 18, height: 12,
      period: RIDE_IRIS.period, openFraction: RIDE_IRIS.openFraction, phaseBeats: RIDE_IRIS.phaseBeats, style: 'iris',
    }],
    catastrophes: [
      {
        id: 'the-drop', name: 'The Drop', kind: 'drop', triggerLap: 2, triggerS: RIDE_DROP_TRIGGER_S, impactDelay: 4,
        x: drop.x, y: drop.y, z: drop.z, dirX: 0, dirZ: 1,
        waves: [impactRing(drop.x, drop.y, drop.z, 28, 3.6, 18, 190, 9, 0), impactRing(drop.x, drop.y, drop.z, 18, 2.2, 22, 140, 8, 0.8)],
      },
      {
        id: 'the-bloom', name: 'The Lotus Blooms', kind: 'drop', triggerLap: 2, triggerS: RIDE_BLOOM_TRIGGER_S, impactDelay: 4,
        x: bloom.x, y: bloom.y, z: bloom.z, dirX: 0, dirZ: 1,
        waves: [impactRing(bloom.x, bloom.y, bloom.z, 26, 3.2, 20, 170, 9, 0), impactRing(bloom.x, bloom.y, bloom.z, 16, 2.4, 22, 130, 8, 0.8)],
      },
    ],
    ramps: [
      // the fallen organ pipe: s 2917.4, u -17.4 (any further left and its corner stands in the wall), a ramp that exists only once The Drop has landed. Off the surface hug, with
      // a ceiling on the flight it gives (RampDef.launchMaxVy). It lies left of the organ ramp with 3 m of water between
      // them: while they overlapped across the channel, a third and more of the boats lined up on the pipe left from the
      // organ ramp's edge and flew over it. Keep it under 5 m: from that height on the physics gives a ramp solid sides
      { branch: 0, s: 2917.4, u: -17.4, width: 18, length: 25, height: 4.1, kind: 'wood', yawDeg: -4.9, catastrophe: 'the-drop', hugOff: true, launchMaxVy: 16 },
      // the petal: s 70.3, u -17.9, a ramp that exists only once the lotus has bloomed
      { branch: 0, s: 70.3, u: -17.9, width: 22, length: 28, height: 4.8, kind: 'reef', yawDeg: -15.2, catastrophe: 'the-bloom', hugOff: true },
    ],
    destructibles: [
      // A: the cracked parapet panel across the doorway, flush with the right wall at s 476
      { branch: 0, s: 476, u: 20.5, width: 9, height: 4, depth: 3, kind: 'barricade' },
      // F: the pearly membrane on the wall of the Heart Chamber, across the line the Pearl takes out of it
      { branch: pearl, s: 55.3, u: 11.8, width: 10, height: 4, depth: 3, kind: 'masonry' },
    ],
  };
}

/** What lies on the routes; every property read returns fresh arrays. */
export const RIDE_ROUTE_ITEMS: RideRouteItems = {
  get pickups() { return cloneItems().pickups; },
  get rings() { return cloneItems().rings; },
  get gates() { return cloneItems().gates; },
  get catastrophes() { return cloneItems().catastrophes; },
  get ramps() { return cloneItems().ramps; },
  get destructibles() { return cloneItems().destructibles; },
};

function cloneItems(): RideRouteItems {
  const v = (itemsMemo.value ??= constructItems());
  return {
    pickups: v.pickups.map((o) => ({ ...o })),
    rings: v.rings.map((o) => ({ ...o })),
    gates: v.gates.map((o) => ({ ...o })),
    catastrophes: v.catastrophes.map((c) => ({ ...c, waves: c.waves.map((w) => ({ ...w })) })),
    ramps: v.ramps.map((o) => ({ ...o })),
    destructibles: v.destructibles.map((o) => ({ ...o })),
  };
}
