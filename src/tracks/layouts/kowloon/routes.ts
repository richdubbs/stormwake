/**
 * KOWLOON DELUGE: the FIVE HIDDEN ROUTES as data, and what lies on them (docs/tracks/more-tracks/BRIEF-SECRETS.md). The route
 * machinery is the ride's (layouts/ride/routeBuild.ts: anchors, Catmull-Rom, 16 m resample, relaxation to 52 m); the places are
 * the main agent's SECRET_SPOTS (landmarks.ts), which this file never edits.
 *
 *   key      name                      hiding   entry  what it is
 *   atrium   Shopping Atrium Skylight  jump     jump   vault off the tilted off-ramp onto the roof deck, burst the glass skylight, fall past the
 *                                                       neon dragon into the flooded mall, out of the foyer doors onto the torrent
 *   culvert  Rain-Curtain Culvert      curtain  level  a storm drain behind a rain veil in the station hall's right wall; a longer line that
 *                                                       pays (penstock jets, a gold core)
 *   alley    Market-Stall Alley        panel    level  a cracked stall front in the left bank of the long canal; a narrow lit alley that
 *                                                       cuts the whole west and south dogleg
 *   garage   Garage Shutter            timed    level  a roll-up shutter in the container yard that opens on a period; a lit car deck
 *   gap      Monorail-Collapse Gap     event    level  lap 3 only: the fallen monorail tears open the left bank; a service quay past the wreck
 *
 * WHAT THIS FILE EXPORTS (the contract with kowloon.ts, which calls buildRoutes and merges the result)
 *   buildRoutes({ main, rampBase, catastropheIds })   the five BranchDefs (branches 1..5 in this order) and the items that lie on them.
 *   KOWLOON_ROUTE_DEFS / _BRANCH / _ORDER             the anchor tables and facts; the branch index of each key.
 *   kowloonRouteSpline()                              the main loop and the five routes as the engine sees them (tests, tools).
 *   kowloonRouteMarks()                               measured facts of each route as built: length, claim, mouth, doorway, end points.
 *
 * ITEM RULES. Items that stand ON a route have `branch` = the route. The few that stand on the MAIN LOOP (the atrium's feeder ramp, the
 * alley's cracked panel) are placed OUTSIDE the SECRET_SPOT range the main agent keeps clear, and are listed with `branch: 0`. The
 * feeder ramp is `secret.feederRamps` = rampBase + its index in items.ramps. Every route has one ring (the slalom skips main rings) and a
 * gold pickup.
 */
import {
  createTrackSample, type BranchDef, type CatastropheDef, type CurtainDef, type DestructibleDef, type DoorwayDef, type GateDef,
  type HazardDef, type ObstacleDef, type PickupDef, type RampDef, type RingDef, type SecretDef, type TrackLayout, type TunnelDef,
} from '../../../core/types';
import { DOORWAY_MARGIN, TrackSpline } from '../../TrackSpline';
import {
  buildRoutePoints, createAnchorResolver, createRouteContext, nearestRouteS, type Anchor, type RideRouteKey, type RouteShape,
} from '../ride/routeBuild';
import { mouthDoorway } from '../secretMouth';
import { CATASTROPHE } from './landmarks';

// ───────────────────────────── the contract with kowloon.ts ─────────────────────────────

export interface RouteItems {
  pickups: PickupDef[];
  rings: RingDef[];
  ramps: RampDef[];
  obstacles: ObstacleDef[];
  destructibles: DestructibleDef[];
  hazards: HazardDef[];
  boosters: TrackLayout['boosters'];
  gates: GateDef[];
  curtains: CurtainDef[];
  tunnels: TunnelDef[];
  catastrophes: CatastropheDef[];
}

export interface RouteContext {
  main: BranchDef;
  rampBase: number;
  catastropheIds: readonly string[];
}

// ───────────────────────────── 1. the five routes ─────────────────────────────

export type KowloonRouteKey = 'atrium' | 'culvert' | 'alley' | 'garage' | 'gap';
export type KowloonHiding = 'jump' | 'curtain' | 'panel' | 'timed' | 'event';

/** A way to write an anchor in the frame of the main loop: main distance s, lateral u (+ right), water height y. */
interface Frame {
  at(s: number, u: number, y: number): Anchor;
}

export interface KowloonRouteDef {
  readonly key: KowloonRouteKey;
  readonly name: string;
  readonly secretId: string;
  /** Petal on the finds counter, 0..4 in lap order. */
  readonly petal: number;
  readonly hiding: KowloonHiding;
  readonly mouth: 'level' | 'jump';
  /** Side of the main loop the doorway is in (+1 right of travel). */
  readonly side: 1 | -1;
  /** Main-loop spot the route starts at (landmarks.ts SECRET_SPOTS id). */
  readonly spot: string;
  readonly shape: (f: Frame) => RouteShape;
  /** The catastrophe that opens it (lap 3 for the monorail). */
  readonly catastrophe?: 'monorailCollapse';
  readonly risk: number;
  readonly targetSpeedKt: number;
}

const m = (s: number, u: number, dy?: number): Anchor => ({ m: dy === undefined ? [s, u] : [s, u, dy] });
const p = (x: number, z: number, y: number): Anchor => ({ p: [x, z, y] });

export const KOWLOON_ROUTE_DEFS: readonly KowloonRouteDef[] = [
  {
    key: 'atrium', name: 'Shopping Atrium Skylight', secretId: 'atrium-skylight', petal: 0, hiding: 'jump', mouth: 'jump', side: 1,
    spot: 'atriumSkylight', risk: 0.6, targetSpeedKt: 110,
    shape: () => ({
      // the roof deck is 38 m wide from the skylight on: a boat that has flown onto it is still crossing it when the deck bends
      w: 14, widths: { 1: 19, 2: 19, 3: 19, 4: 19, 5: 22, 6: 22, 7: 16 },
      anchors: [m(790, 14, 9), m(828, 20, 9), p(46, -822, 39), p(84, -842, 39), p(118, -854, 30), p(152, -860, 21), p(188, -868, 20.5),
        p(222, -886, 18), m(1182, 12, 0), m(1214, 9, 0), m(1248, 6, 0)],
    }),
  },
  {
    key: 'culvert', name: 'Rain-Curtain Culvert', secretId: 'rain-culvert', petal: 1, hiding: 'curtain', mouth: 'level', side: -1,
    spot: 'rainCulvert', risk: 0.4, targetSpeedKt: 105,
    shape: (f) => ({
      w: 10, widths: { 3: 12, 4: 12 },
      anchors: [m(1530, -10), m(1566, -32), f.at(1606, -56, 2.4), f.at(1652, -72, 3.2), f.at(1700, -74, 5), f.at(1748, -60, 8.5), m(1790, -26),
        m(1822, -10)],
    }),
  },
  {
    key: 'alley', name: 'Market-Stall Alley', secretId: 'market-alley', petal: 2, hiding: 'panel', mouth: 'level', side: -1,
    spot: 'marketAlley', risk: 0.5, targetSpeedKt: 100,
    shape: () => ({
      w: 9, minR: 48,
      anchors: [m(2655, -8), p(852, -899, 6), p(836, -880, 6), p(826, -850, 6), p(826, -820, 6), p(830, -790, 6), p(838, -760, 6),
        p(844, -727, 6), m(3178, -8), m(3210, -4)],
    }),
  },
  {
    key: 'garage', name: 'Garage Shutter', secretId: 'garage-shutter', petal: 3, hiding: 'timed', mouth: 'level', side: -1,
    spot: 'garageShutter', risk: 0.5, targetSpeedKt: 105,
    shape: (f) => ({
      w: 10, widths: { 3: 14, 4: 14, 5: 12 },
      anchors: [m(3330, -6), m(3368, -17), m(3406, -35), f.at(3446, -62, 12.5), f.at(3484, -72, 13.5), f.at(3524, -58, 14), m(3556, -22), m(3590, -9)],
    }),
  },
  {
    key: 'gap', name: 'Monorail Collapse Gap', secretId: 'monorail-gap', petal: 4, hiding: 'event', mouth: 'level', side: -1,
    spot: 'monorailGap', catastrophe: 'monorailCollapse', risk: 0.5, targetSpeedKt: 105,
    shape: (f) => ({
      w: 11,
      anchors: [m(4680, -12), m(4714, -40), f.at(4762, -58, 12), f.at(4812, -56, 14.5), m(4852, -30), m(4888, -10)],
    }),
  },
];

/** Branch index of each route in the assembled layout (the main loop is 0). */
export const KOWLOON_ROUTE_BRANCH: Readonly<Record<KowloonRouteKey, number>> = { atrium: 1, culvert: 2, alley: 3, garage: 4, gap: 5 };
export const KOWLOON_ROUTE_ORDER: readonly KowloonRouteKey[] = KOWLOON_ROUTE_DEFS.map((d) => d.key);

// ───────────────────────────── 2. building ─────────────────────────────

const r1 = (v: number): number => Math.round(v * 10) / 10;
const asKey = (k: KowloonRouteKey): RideRouteKey => k as unknown as RideRouteKey;

interface Built {
  readonly branches: readonly BranchDef[];
  readonly spline: TrackSpline;
  /** Route distance at which each route's centre line first lies beyond the main loop's wall on its doorway side. */
  readonly mouthS: Readonly<Record<KowloonRouteKey, number>>;
  /** Route distance of each anchor, by route (nearest node to the anchor's world point). */
  readonly anchorS: Readonly<Record<KowloonRouteKey, readonly number[]>>;
}

/** Nearest main-loop node to a route node (plan distance, heights weighted), and the lateral offset of the route node across it. */
function acrossMain(mainNodes: ReturnType<TrackSpline['samples']>, n: { x: number; y: number; z: number }): { at: (typeof mainNodes)[number]; u: number } {
  let best = Infinity;
  let at = mainNodes[0]!;
  for (const k of mainNodes) {
    const d = (k.x - n.x) ** 2 + (k.z - n.z) ** 2 + (k.y - n.y) ** 2 * 4;
    if (d < best) { best = d; at = k; }
  }
  return { at, u: (n.x - at.x) * at.rx + (n.z - at.z) * at.rz };
}

function construct(main: BranchDef): Built {
  const ctx = createRouteContext(main);
  const res = createAnchorResolver(ctx);
  const mainSpline = new TrackSpline([main]);
  const q = createTrackSample();
  const frame: Frame = {
    at(s, u, y): Anchor {
      mainSpline.sampleAt(0, s, u, q);
      return { p: [r1(q.cx + q.rx * u), r1(q.cz + q.rz * u), y] };
    },
  };
  const out: BranchDef[] = [];
  const shapes = KOWLOON_ROUTE_DEFS.map((d) => d.shape(frame));
  KOWLOON_ROUTE_DEFS.forEach((def, i) => {
    const shape = shapes[i]!;
    const points = buildRoutePoints(asKey(def.key), shape, ctx, res);
    const secret: SecretDef = { id: def.secretId, name: def.name, petal: def.petal, ai: 'never' };
    const b: BranchDef = {
      name: def.name, kind: 'alt', closed: false, risk: def.risk, targetSpeedKt: def.targetSpeedKt, points, secret,
      doorway: { s0: 0, s1: 1, side: def.side },
    };
    const first = shape.anchors[0]!;
    const last = shape.anchors[shape.anchors.length - 1]!;
    if ('m' in first) b.entryS = first.m[0];
    if ('m' in last) b.exitS = last.m[0];
    if (def.catastrophe) b.catastrophe = def.catastrophe;
    out.push(b);
  });
  // the doorways. A LEVEL route gets `mouthDoorway`: 60 m of the main's wall about where the route's centre line crosses it, the range the
  // terrain leaves uncut (../secretMouth.ts: one number for the window and the drawn gap). The Atrium is entered by a jump over the wall
  // and keeps its older window: from 14 m before where its own water (half width + 2 m) first lies beyond the main loop's wall to 64 m after.
  const spline = new TrackSpline([main, ...out]);
  const mainNodes = spline.samples(0);
  KOWLOON_ROUTE_DEFS.forEach((def, i) => {
    const nodes = spline.samples(i + 1);
    if (def.mouth === 'level') {
      const cross = nodes.map((n) => acrossMain(mainNodes, n)).find(({ at, u }) => u * def.side > at.w);
      if (cross) {
        out[i]!.doorway = mouthDoorway(cross.at.s, def.side, spline.mainLength);
        return;
      }
    }
    let first = NaN;
    for (const n of nodes) {
      const { at, u } = acrossMain(mainNodes, n);
      if (u * def.side + n.w + DOORWAY_MARGIN > at.w + 0.3) { first = at.s; break; }
    }
    out[i]!.doorway = { s0: Math.floor(first - 14), s1: Math.ceil(first + 64), side: def.side } satisfies DoorwayDef;
  });
  const final = new TrackSpline([main, ...out]);
  const anchorS = {} as Record<KowloonRouteKey, number[]>;
  KOWLOON_ROUTE_DEFS.forEach((def, i) => {
    anchorS[def.key] = shapes[i]!.anchors.map((a) => {
      const pt = res.resolve(a);
      return nearestRouteS(final, i + 1, pt.x, pt.z);
    });
  });
  const mouthS = {} as Record<KowloonRouteKey, number>;
  KOWLOON_ROUTE_DEFS.forEach((def, i) => {
    const nodes = final.samples(i + 1);
    mouthS[def.key] = nodes[nodes.length - 1]!.s;
    for (const n of nodes) {
      const { at, u } = acrossMain(mainNodes, n);
      if (u * def.side > at.w) { mouthS[def.key] = n.s; break; }
    }
  });
  return { branches: out, spline: final, anchorS, mouthS };
}

let memo: Built | null = null;
let memoKey = '';
function built(main: BranchDef): Built {
  const key = `${main.points.length}:${main.points[0]!.x}:${main.points[main.points.length - 1]!.z}`;
  if (!memo || memoKey !== key) { memo = construct(main); memoKey = key; }
  return memo;
}

function cloneBranch(b: BranchDef): BranchDef {
  const copy: BranchDef = { ...b, points: b.points.map((pt) => ({ ...pt })) };
  if (b.secret) copy.secret = { ...b.secret, ...(b.secret.feederRamps ? { feederRamps: [...b.secret.feederRamps] } : {}) };
  if (b.doorway) copy.doorway = { ...b.doorway };
  return copy;
}

// ───────────────────────────── 3. items ─────────────────────────────

/** Main-loop distance of the atrium's feeder ramp: its lip at 773 m is 9 m before the spot begins (SECRET_SPOTS atriumSkylight 782). */
export const ATRIUM_RAMP_S = 764;
/** The cracked stall front on the main loop's left bank: [s, u], outside the alley's spot (it starts at 2689). */
export const ALLEY_PANEL = { s: 2676, u: -12.5 } as const;

const emptyItems = (): RouteItems => ({
  pickups: [], rings: [], ramps: [], obstacles: [], destructibles: [], hazards: [], boosters: [], gates: [], curtains: [], tunnels: [],
  catastrophes: [],
});

/** Period and open share of the garage shutter, s: open 5 of every 9, a boat that arrives early waits at most 4 s. */
export const KOWLOON_SHUTTER = { period: 9, openFraction: 0.56 } as const;

/** What lies on the routes, from the built geometry (route distances by fraction, by anchor or from the mouth). */
function constructItems(b: Built, catastropheIds: readonly string[]): RouteItems {
  const items = emptyItems();
  const B = KOWLOON_ROUTE_BRANCH;
  const len = (k: KowloonRouteKey): number => b.spline.length(B[k]);
  const at = (k: KowloonRouteKey, f: number): number => r1(len(k) * f);
  const anchor = (k: KowloonRouteKey, i: number): number => r1(b.anchorS[k][i]!);
  const pod = (k: KowloonRouteKey, s: number, u: number, kind: PickupDef['kind'], h?: number): void => {
    const def: PickupDef = { branch: B[k], s: r1(s), u, kind };
    if (h !== undefined) def.h = h;
    items.pickups.push(def);
  };
  const ring = (k: KowloonRouteKey, s: number, h: number, radius = 5): void => {
    items.rings.push({ branch: B[k], s: r1(s), u: 0, h, radius });
  };
  const smash = (k: KowloonRouteKey, s: number, u: number, width: number, height: number, depth: number, kind: DestructibleDef['kind'], h?: number): void => {
    const def: DestructibleDef = { branch: B[k], s: r1(s), u, width, height, depth, kind };
    if (h !== undefined) def.h = h;
    items.destructibles.push(def);
  };
  const mouth = (k: KowloonRouteKey): number => b.mouthS[k];
  /** Route distance at which the centre line lies `margin` m beyond the main wall on the doorway side: a box this far in is clear of the main water. */
  const beyond = (k: KowloonRouteKey, margin: number): number => {
    const side = KOWLOON_ROUTE_DEFS.find((d) => d.key === k)!.side;
    const mainNodes = b.spline.samples(0);
    for (const n of b.spline.samples(B[k])) {
      const { at, u } = acrossMain(mainNodes, n);
      if (u * side > at.w + margin) return n.s;
    }
    return len(k);
  };
  if (!catastropheIds.includes(CATASTROPHE.id)) throw new Error(`kowloon routes: the main loop has no catastrophe "${CATASTROPHE.id}"`);

  // 1. the atrium: feeder ramp on the street before the spot, roof deck, the glass, the mall, the foyer doors
  items.ramps.push({ branch: 0, s: ATRIUM_RAMP_S, u: 14, width: 12, length: 18, height: 4.1, kind: 'stone' });
  const lip = anchor('atrium', 3);
  pod('atrium', lip - 40, 0, 'blue', 2); pod('atrium', lip - 20, 0, 'blue', 2);
  smash('atrium', lip - 5, 0, 36, 9, 2, 'masonry'); // the skylight: a pane of glass across the roof deck's edge
  const pool = anchor('atrium', 5);
  pod('atrium', pool + 8, -5, 'blue'); pod('atrium', pool + 8, 5, 'blue'); pod('atrium', pool + 30, 0, 'gold', 1.5);
  ring('atrium', pool + 20, 3);
  items.obstacles.push(
    { branch: B.atrium, s: r1(pool + 18), u: -13, radius: 1.8, height: 16, kind: 'column' },
    { branch: B.atrium, s: r1(pool + 18), u: 13, radius: 1.8, height: 16, kind: 'column' },
  );
  const foyer = anchor('atrium', 7);
  smash('atrium', foyer - 6, -11, 6, 5, 2, 'barricade'); smash('atrium', foyer - 6, 11, 6, 5, 2, 'barricade'); // the foyer's door leaves
  pod('atrium', foyer + 10, 0, 'crimson');

  // 2. the culvert: a rain veil over the mouth, penstock jets, a gold core, a grate to smash
  items.curtains.push({ branch: B.culvert, s: r1(mouth('culvert') + 8), u: 0, width: 18, height: 10, style: 'veil' });
  pod('culvert', at('culvert', 0.28), 0, 'crimson'); pod('culvert', at('culvert', 0.5), 3, 'gold', 1); pod('culvert', at('culvert', 0.72), -3, 'crimson');
  pod('culvert', at('culvert', 0.4), -4, 'blue');
  ring('culvert', at('culvert', 0.6), 2.6);
  items.boosters.push({ branch: B.culvert, s0: at('culvert', 0.3), s1: at('culvert', 0.62), accel: 8, maxKt: 150, kind: 'penstock' });
  smash('culvert', at('culvert', 0.44), 4, 5, 3.5, 2.5, 'barricade');
  items.hazards.push({ branch: B.culvert, s: at('culvert', 0.66), u: -5, kind: 'drum', always: true });

  // 3. the alley: the cracked stall front on the main loop, stalls to smash, a narrow run
  pod('alley', at('alley', 0.3), 0, 'blue'); pod('alley', at('alley', 0.52), 0, 'gold', 1); pod('alley', at('alley', 0.74), 0, 'blue');
  pod('alley', at('alley', 0.14), 0, 'crimson');
  ring('alley', at('alley', 0.5), 2.4);
  smash('alley', at('alley', 0.2), -3, 4.5, 3.5, 2.5, 'barricade');
  smash('alley', at('alley', 0.4), 3, 4.5, 3.5, 2.5, 'barricade');
  smash('alley', at('alley', 0.62), -3, 4.5, 3.5, 2.5, 'scaffold');
  smash('alley', at('alley', 0.82), 3, 4.5, 3.5, 2.5, 'barricade');
  items.destructibles.push({ branch: 0, s: ALLEY_PANEL.s, u: ALLEY_PANEL.u, width: 8, height: 4, depth: 3, kind: 'barricade' });

  // 4. the garage: the shutter on its period, jets on the car deck, a gold core
  items.gates.push({
    id: 'garage-shutter', branch: B.garage, s: r1(beyond('garage', 14)), u: 0, width: 18, height: 8, period: KOWLOON_SHUTTER.period,
    openFraction: KOWLOON_SHUTTER.openFraction, style: 'floodgate',
  });
  pod('garage', at('garage', 0.34), 0, 'crimson'); pod('garage', at('garage', 0.56), 0, 'gold', 1); pod('garage', at('garage', 0.76), 0, 'blue');
  pod('garage', at('garage', 0.2), 3, 'blue');
  ring('garage', at('garage', 0.5), 2.4);
  items.boosters.push({ branch: B.garage, s0: at('garage', 0.3), s1: at('garage', 0.62), accel: 8, maxKt: 140, kind: 'jet' });
  smash('garage', at('garage', 0.44), -4, 8, 1.4, 3, 'raft');
  items.hazards.push({ branch: B.garage, s: at('garage', 0.68), u: 5, kind: 'drum', always: true });

  // 5. the gap: a fallen railcar to leave the quay by, a gold core in the air past it. The ramp stands on the quay's last
  // straight, past its S-bend: from the middle of the quay a hull flew straight on into the wall of the bend after it
  smash('gap', at('gap', 0.16), -3, 4.5, 3.5, 2.5, 'barricade'); // a board of the broken platform's rail, across the way in
  pod('gap', at('gap', 0.22), 0, 'blue');
  items.hazards.push({ branch: B.gap, s: at('gap', 0.28), u: 5, kind: 'drum', always: true });
  pod('gap', at('gap', 0.56), 0, 'blue');
  pod('gap', at('gap', 0.74), 0, 'blue');
  items.ramps.push({ branch: B.gap, s: at('gap', 0.827), u: 0, width: 12, length: 20, height: 2.2, kind: 'railcar', yawDeg: 4 });
  pod('gap', at('gap', 0.92), 0, 'gold', 3);
  ring('gap', at('gap', 0.955), 4);
  items.boosters.push({ branch: B.gap, s0: at('gap', 0.12), s1: at('gap', 0.36), accel: 7, maxKt: 135, kind: 'jet' });
  return items;
}

const cloneItems = (v: RouteItems): RouteItems => ({
  pickups: v.pickups.map((o) => ({ ...o })),
  rings: v.rings.map((o) => ({ ...o })),
  ramps: v.ramps.map((o) => ({ ...o })),
  obstacles: v.obstacles.map((o) => ({ ...o })),
  destructibles: v.destructibles.map((o) => ({ ...o })),
  hazards: v.hazards.map((o) => ({ ...o })),
  boosters: v.boosters.map((o) => ({ ...o })),
  gates: v.gates.map((o) => ({ ...o })),
  curtains: v.curtains.map((o) => ({ ...o })),
  tunnels: v.tunnels.map((o) => ({ ...o })),
  catastrophes: v.catastrophes.map((c) => ({ ...c, waves: c.waves.map((w) => ({ ...w })) })),
});

/**
 * The five hidden routes (branches 1..5) and what lies on them. The geometry is built once and copied, so a layout may edit what it
 * gets. The atrium names the feeder ramp that launches onto its ledge (`secret.feederRamps`) by index into the layout's ramp list.
 */
export function buildRoutes(ctx: RouteContext): { branches: BranchDef[]; items: RouteItems } {
  const base = built(ctx.main);
  const branches = base.branches.map(cloneBranch);
  branches[KOWLOON_ROUTE_BRANCH.atrium - 1]!.secret!.feederRamps = [ctx.rampBase];
  return { branches, items: cloneItems(constructItems(base, ctx.catastropheIds)) };
}

/** The main loop and the five routes as the engine will see them, for tests and tools. */
export function kowloonRouteSpline(main: BranchDef): TrackSpline {
  return built(main).spline;
}

// ───────────────────────────── 4. marks ─────────────────────────────

export interface KowloonRouteMark {
  readonly key: KowloonRouteKey;
  readonly branch: number;
  readonly length: number;
  readonly entryMainS: number;
  readonly exitMainS: number;
  /** Route distance at which the centre line first lies beyond the main loop's wall on the doorway side. */
  readonly mouthS: number;
  readonly doorway: DoorwayDef;
  readonly start: { readonly x: number; readonly y: number; readonly z: number };
  readonly end: { readonly x: number; readonly y: number; readonly z: number };
}

/** Measured facts about the five routes as built. Fresh objects. */
export function kowloonRouteMarks(main: BranchDef): readonly KowloonRouteMark[] {
  const { spline, branches, mouthS: mouths } = built(main);
  return KOWLOON_ROUTE_DEFS.map((def, i): KowloonRouteMark => {
    const bi = i + 1;
    const info = spline.branchInfo(bi);
    const nodes = spline.samples(bi);
    const first = nodes[0]!;
    const last = nodes[nodes.length - 1]!;
    return {
      key: def.key, branch: bi, length: r1(info.length), entryMainS: r1(info.entryMainS), exitMainS: r1(info.exitMainS),
      mouthS: r1(mouths[def.key]), doorway: { ...branches[i]!.doorway! },
      start: { x: first.x, y: first.y, z: first.z }, end: { x: last.x, y: last.y, z: last.z },
    };
  });
}
