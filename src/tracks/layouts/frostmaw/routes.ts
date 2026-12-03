/**
 * FROSTMAW FJORD: the FIVE HIDDEN ROUTES as data, and every item that lies ON them (docs/tracks/more-tracks/BRIEF-SECRETS.md).
 * The secrets agent's file; layouts/frostmaw.ts calls `buildRoutes` and merges what it returns.
 *
 *   1 The Lock Cut         level  timed    a stone lock gate across a cut through the harbor mole, open 55 % of a 7 s cycle
 *   2 The Calving Flank    level  event    a channel through the broken glacier face, there only after the lap-2 calving
 *   3 The Blue Crevasse    level  panel    a slot in the ice behind a cracked ice wall, beside the strait
 *   4 The Ice-Bridge Vault jump   jump     a ledge 18 m up that only a ramp plus a timed Surge Vault reaches: the hot-spring cavern
 *   5 The Meltwater Veil   level  curtain  a cave behind a meltwater fall that skips both cascade hairpins
 *
 * Every route is `kind: 'alt'`, `ai: 'never'`, has a one-sided doorway in the main loop's wall (its window is MEASURED from the
 * geometry, not typed) and is entered from the main loop only: there is no nested route here (SECRET_COUNT is 5).
 *
 * THE CONTRACT with layouts/frostmaw.ts (unchanged from the stub): buildRoutes({ main, rampBase, catastropheIds }) returns the
 * branches (1..5) and the items on them. `rampBase` is the number of main-loop ramps: a route ramp's index in layout.ramps is
 * rampBase + its index in items.ramps, which is what SecretDef.feederRamps holds. `catastropheIds[0]` is the calving.
 *
 * Geometry is authored as ANCHORS (ride/routeBuild.ts): {m:[s,u,dy]} on the main, {p:[x,z,y]} in the world. A level anchor
 * takes the main's own tilt. Every number below was placed against the plan map of the main loop (landmarks.ts FROST_SECRET_SPOTS
 * is the shortlist) and then measured: tests/frostmaw-secrets.test.ts holds the radius, the lengths, the claims, the doorway
 * windows, the cursor, the ballistic exits and the scripted drives.
 */
import type {
  BoosterDef, BranchDef, CatastropheDef, CurtainDef, DestructibleDef, DoorwayDef, GateDef, HazardDef, ObstacleDef, PickupDef,
  RampDef, RingDef, SecretDef, TunnelDef,
} from '../../../core/types';
import { TrackSpline } from '../../TrackSpline';
import {
  buildRoutePoints, createAnchorResolver, createRouteContext, type Anchor, type RideRouteKey, type RouteShape,
} from '../ride/routeBuild';
import { createTrackSample } from '../../../core/types';
import { mouthDoorway } from '../secretMouth';
import type { HidingKind, SecretEntry } from '../secretFacts';

export interface RouteItems {
  pickups: PickupDef[];
  rings: RingDef[];
  ramps: RampDef[];
  obstacles: ObstacleDef[];
  destructibles: DestructibleDef[];
  hazards: HazardDef[];
  boosters: BoosterDef[];
  gates: GateDef[];
  curtains: CurtainDef[];
  tunnels: TunnelDef[];
  catastrophes: CatastropheDef[];
}

// ───────────────────────────── 1. the five routes ─────────────────────────────

/** The keys of the five routes, in branch order (branch = index + 1). */
export type FrostRouteKey = 'lock' | 'flank' | 'crevasse' | 'vault' | 'veil';

export interface FrostRouteDef {
  readonly key: FrostRouteKey;
  readonly name: string;
  readonly secretId: string;
  /** Petal on the counter lotus, 0..4 in lap order. */
  readonly petal: number;
  readonly hiding: HidingKind;
  readonly entry: SecretEntry;
  /** Doorway side in the main's wall (+1 right of travel). */
  readonly side: 1 | -1;
  readonly shape: Omit<RouteShape, 'anchors'> & { readonly anchors: readonly Spec[] };
  /** The route exists only after this catastrophe (an index into catastropheIds). */
  readonly catastrophe?: number;
  readonly risk: number;
  readonly targetSpeedKt: number;
}

/**
 * An anchor as authored: a banked main anchor {m}, a world point {p}, or a FLAT one {f:[s, u, dy]}: the main's place at distance s
 * and lateral u, at the height of the main's CENTRE line plus dy (a banked {m} anchor takes the tilted surface's height there, which
 * is right at the mouth and puts a bump in a route that runs on beyond the wall).
 */
type Spec = Anchor | { readonly f: readonly [s: number, u: number, dy?: number] };
const m = (s: number, u: number, dy?: number): Spec => ({ m: dy === undefined ? [s, u] : [s, u, dy] });
const p = (x: number, z: number, y: number): Spec => ({ p: [x, z, y] });
const f = (s: number, u: number, dy = 0): Spec => ({ f: [s, u, dy] });

/**
 * THE VAULT's ledge stands this far over the main's water. ENGINE.md 5.5 (measured): a ramp 3.4 high and 26 long reaches nothing
 * at 14 m or more; ramp + Overdrive reaches 33 % at 17 m and 0 % at 20 m; vault alone 0 % at 17; ramp + a TIMED vault reaches
 * every case up to 20 m. 18 m is the stack gap the engine wants where vaults happen (no capture from flat water under it).
 */
export const FROST_VAULT_LEDGE_M = 18;

export const FROST_ROUTE_DEFS: readonly FrostRouteDef[] = [
  {
    key: 'lock', name: 'The Lock Cut', secretId: 'lock-cut', petal: 0, hiding: 'timed', entry: 'level', side: 1,
    risk: 0.4, targetSpeedKt: 105,
    shape: {
      w: 10, widths: { 0: 11, 1: 11, 2: 11, 3: 11, 4: 11 }, minR: 56,
      anchors: [m(176, 6), m(206, 24), f(240, 42), p(-26, -290, 0), p(-17, -350, 0), f(410, 22), f(446, 8), f(480, 2)],
    },
  },
  {
    key: 'flank', name: 'The Calving Flank', secretId: 'calving-flank', petal: 1, hiding: 'event', entry: 'level', side: 1,
    catastrophe: 0, risk: 0.5, targetSpeedKt: 100,
    shape: {
      w: 11, widths: { 0: 12, 1: 12, 2: 12 }, minR: 60,
      anchors: [m(1250, 8), m(1284, 30), f(1322, 48), f(1366, 54), f(1410, 54), f(1450, 46), m(1480, 26), m(1506, 10)],
    },
  },
  {
    key: 'crevasse', name: 'The Blue Crevasse', secretId: 'blue-crevasse', petal: 2, hiding: 'panel', entry: 'level', side: 1,
    risk: 0.5, targetSpeedKt: 100,
    shape: {
      w: 9, widths: { 0: 10, 1: 10, 2: 10 }, minR: 56,
      anchors: [m(1886, 8), m(1910, 26), f(1930, 46), f(1964, 58), f(2010, 66), f(2060, 72), f(2120, 62), f(2180, 72), f(2240, 60),
        f(2280, 40), f(2312, 22), f(2344, 10)],
    },
  },
  {
    key: 'vault', name: 'The Ice-Bridge Vault', secretId: 'ice-bridge-vault', petal: 3, hiding: 'jump', entry: 'jump', side: -1,
    risk: 0.6, targetSpeedKt: 105,
    shape: {
      // the first 190 m of the ledge are 38 to 40 m wide and its start stays near the feeder's line: a boat comes down on it
      // somewhere in the first 150 m, flying nearly straight, while the ledge already turns left under it
      w: 12, widths: { 0: 28, 1: 28, 2: 28, 3: 27, 4: 23, 5: 17, 6: 16, 7: 16, 8: 16, 9: 14, 10: 13 }, minR: 56,
      anchors: [m(3322, -18, FROST_VAULT_LEDGE_M), m(3364, -19, FROST_VAULT_LEDGE_M), m(3406, -25, FROST_VAULT_LEDGE_M), p(-522, 628, 20),
        p(-482, 588, 20), p(-434, 560, 20), p(-384, 553, 19.5), p(-338, 567, 19), p(-300, 594, 18), p(-270, 626, 17),
        m(3724, -26), m(3754, -12), m(3784, -4)],
    },
  },
  {
    key: 'veil', name: 'The Meltwater Veil', secretId: 'meltwater-veil', petal: 4, hiding: 'curtain', entry: 'level', side: 1,
    risk: 0.5, targetSpeedKt: 110,
    shape: {
      w: 10, widths: { 0: 11, 1: 11, 2: 11, 3: 11 }, minR: 56,
      anchors: [m(3816, 8), m(3836, 30), m(3856, 50), p(-60, 620, 20), p(-50, 560, 17.2), p(-46, 500, 14.2), p(-48, 450, 11),
        p(-52, 408, 7.5), m(4496, 44), m(4516, 26), m(4538, 10), m(4562, 0), m(4590, -2)],
    },
  },
];

/** Branch index of each route in the assembled layout (the main loop is 0). */
export const FROST_ROUTE_BRANCH: Readonly<Record<FrostRouteKey, number>> = { lock: 1, flank: 2, crevasse: 3, vault: 4, veil: 5 };
export const FROST_ROUTE_ORDER: readonly FrostRouteKey[] = FROST_ROUTE_DEFS.map((d) => d.key);

// ───────────────────────────── 2. building ─────────────────────────────

interface Build {
  readonly branches: readonly BranchDef[];
  readonly spline: TrackSpline;
  readonly mainLength: number;
}

const DOOR_BEFORE_M = 30;
const DOOR_AFTER_M = 60;

/**
 * Where the centre line of route `branch` of `sp` (the main loop at 0) first lies beyond the main's wall on `side`: the route's own
 * distance there and the main-loop distance of the wall point it crosses (the middle of the mouth). `found` is false for a route that
 * never leaves the channel sideways (the Vault's ledge hangs over the water).
 */
function mouthOf(sp: TrackSpline, branch: number, side: 1 | -1): { mouthS: number; mouthMainS: number; found: boolean } {
  const pn = sp.samples(0);
  for (const n of sp.samples(branch)) {
    let best = Infinity;
    let at = pn[0]!;
    for (const q of pn) {
      const d = (q.x - n.x) ** 2 + (q.z - n.z) ** 2 + (q.y - n.y) ** 2 * 4;
      if (d < best) { best = d; at = q; }
    }
    if (((n.x - at.x) * at.rx + (n.z - at.z) * at.rz) * side > at.w) return { mouthS: n.s, mouthMainS: at.s, found: true };
  }
  const info = sp.branchInfo(branch);
  return { mouthS: info.length - 20, mouthMainS: info.entryMainS, found: false };
}

/**
 * The doorway window of a route, in the main loop's own distance.
 *
 * A LEVEL route (it leaves through a hole in the wall) gets `mouthDoorway`: 60 m of wall about the place where its centre line crosses
 * it, the same range the terrain leaves uncut (../secretMouth.ts: one number for the window and the drawn gap).
 *
 * A route entered by a jump keeps the older window, from DOOR_BEFORE_M before the place where the route's footprint (half width + 2 m)
 * first lies beyond the main's wall on its side to DOOR_AFTER_M after it, because a hull only passes it in flight (the footprint test
 * wants the hull no lower than 2.5 m under the ledge); a route that never leaves the channel sideways (a ledge wholly over the water)
 * gets the window over its first nodes. There is no gap in the wall to match.
 */
function doorwayFor(main: BranchDef, route: BranchDef, side: 1 | -1, entry: SecretEntry): DoorwayDef {
  const sp = new TrackSpline([main, route]);
  if (entry === 'level') {
    const m = mouthOf(sp, 1, side);
    if (m.found) return mouthDoorway(m.mouthMainS, side, sp.mainLength);
  }
  const mn = sp.samples(0);
  let first = NaN;
  for (const n of sp.samples(1)) {
    let best = Infinity;
    let at = mn[0]!;
    for (const q of mn) {
      const d = (q.x - n.x) ** 2 + (q.z - n.z) ** 2 + (q.y - n.y) ** 2 * 4;
      if (d < best) { best = d; at = q; }
    }
    const u = (n.x - at.x) * at.rx + (n.z - at.z) * at.rz;
    if (u * side + n.w + 2 > at.w + 0.3) { first = at.s; break; }
  }
  if (Number.isNaN(first)) first = sp.branchInfo(1).entryMainS + 20;
  return { s0: Math.round(first - DOOR_BEFORE_M), s1: Math.round(first + DOOR_AFTER_M), side };
}

function construct(main: BranchDef, rampBase: number, catastropheIds: readonly string[]): Build {
  const ctx = createRouteContext(main);
  const res = createAnchorResolver(ctx);
  const mainSpline = new TrackSpline([main]);
  const q = createTrackSample();
  const resolve = (a: Spec): Anchor => {
    if (!('f' in a)) return a;
    const [s, u, dy = 0] = a.f;
    mainSpline.sampleAt(0, s, u, q);
    const r1 = (v: number): number => Math.round(v * 100) / 100;
    return { p: [r1(q.cx + q.rx * u), r1(q.cz + q.rz * u), r1(q.cy + dy)] };
  };
  const out: BranchDef[] = [];
  for (const def of FROST_ROUTE_DEFS) {
    const shape: RouteShape = { ...def.shape, anchors: def.shape.anchors.map(resolve) };
    const points = buildRoutePoints(def.key as RideRouteKey, shape, ctx, res);
    const secret: SecretDef = { id: def.secretId, name: def.name, petal: def.petal, ai: 'never' };
    if (def.key === 'vault') {
      secret.feederRamps = [rampBase + VAULT_RAMP_INDEX];
      secret.feederNeedsVault = true; // the ledge stands 18 m up: without the Surge Vault the jump comes down on the loop
    }
    const b: BranchDef = {
      name: def.name, kind: 'alt', closed: false, risk: def.risk, targetSpeedKt: def.targetSpeedKt, points, secret,
    };
    // the ledge's first rows are omitted for the ice-bridge deck: the generic floor must start where the deck ends
    if (def.key === 'vault') b.sealOmitted = true;
    const first = def.shape.anchors[0]!;
    const last = def.shape.anchors[def.shape.anchors.length - 1]!;
    if ('m' in first) b.entryS = first.m[0];
    else if ('f' in first) b.entryS = first.f[0];
    if ('m' in last) b.exitS = last.m[0];
    else if ('f' in last) b.exitS = last.f[0];
    if (def.catastrophe !== undefined) b.catastrophe = catastropheIds[def.catastrophe]!;
    b.doorway = doorwayFor(main, b, def.side, def.entry);
    out.push(b);
  }
  return { branches: out, spline: new TrackSpline([main, ...out]), mainLength: new TrackSpline([main]).mainLength };
}

function cloneBranch(b: BranchDef): BranchDef {
  const copy: BranchDef = { ...b, points: b.points.map((pt) => ({ ...pt })) };
  if (b.secret) copy.secret = { ...b.secret, ...(b.secret.feederRamps ? { feederRamps: [...b.secret.feederRamps] } : {}) };
  if (b.doorway) copy.doorway = { ...b.doorway };
  return copy;
}

interface Memo { readonly key: string; readonly build: Build }
let memo: Memo | null = null;

function buildFor(main: BranchDef, rampBase: number, catastropheIds: readonly string[]): Build {
  // the geometry depends on the main loop only (it is deterministic), so one build serves every caller; the key guards the ramp base
  const key = `${main.points.length}:${rampBase}:${catastropheIds.join(',')}`;
  if (!memo || memo.key !== key) memo = { key, build: construct(main, rampBase, catastropheIds) };
  return memo.build;
}

// ───────────────────────────── 3. items ─────────────────────────────

/** The index of the vault's feeder ramp among the route ramps. */
const VAULT_RAMP_INDEX = 0;

/** [route, fraction of its length, u, kind]: the payouts. Every route has a gold core; the big ones have more. */
const PICKUPS: ReadonlyArray<readonly [FrostRouteKey, number, number, PickupDef['kind']]> = [
  ['lock', 0.55, 0, 'gold'], ['lock', 0.3, -3, 'blue'],
  ['flank', 0.5, 0, 'gold'], ['flank', 0.28, 3, 'crimson'], ['flank', 0.72, -3, 'crimson'],
  ['crevasse', 0.5, 0, 'gold'], ['crevasse', 0.3, 2, 'blue'], ['crevasse', 0.7, -2, 'blue'],
  ['vault', 0.5, 0, 'gold'], ['vault', 0.28, -3, 'crimson'], ['vault', 0.38, 3, 'crimson'], ['vault', 0.7, 0, 'blue'],
  ['veil', 0.55, 0, 'gold'], ['veil', 0.35, 2, 'blue'], ['veil', 0.78, -2, 'blue'],
];

/** One ring on EVERY route, so the main-line rings a route skips stay skippable (the layout counts them in 28-36). */
const RINGS: ReadonlyArray<readonly [FrostRouteKey, number, number]> = [
  ['lock', 0.62, 0], ['flank', 0.62, 0], ['crevasse', 0.4, 0], ['vault', 0.62, 0], ['veil', 0.45, 0],
];
const ROUTE_RING_RADIUS = 5;

/** The lock gate: a 7 s cycle, open 55 % of it (closed at most 3.15 s). Phase by list index: this is gate 0 of the course. */
export const FROST_LOCK_GATE = { id: 'lock-cut-gate', period: 7, openFraction: 0.55, s: 64, width: 17, height: 11 } as const;

/**
 * The false ice wall across the crevasse's doorway: three contiguous slabs flush with the right wall (a breakable on the MAIN loop,
 * so it is listed with branch 0). Together they cover every metre of wall that the route's footprint reaches, so a boat cannot slip
 * in behind a single slab; each slab breaks on its own. (The AI sees each as a circle of radius 7 and keeps off it.)
 */
export const FROST_CREVASSE_PANELS = { s: [1893, 1907, 1921], u: 21.5, width: 9, height: 4.5, depth: 14 } as const;

/**
 * The feeder ramp of the vault: on the main's inside half, its centre 52 m before the ledge starts. It points 11 degrees into
 * the corner, the way the ledge runs; the ledge is reached with a Surge Vault pressed about a quarter to a third of a second
 * before the lip, and not without one. Without a vault it is an ordinary jump that comes down on the main before the bend (14 m
 * farther on, a flat-out boat flew into the outer wall of that bend).
 */
export const FROST_VAULT_RAMP = { s: 3270, u: -15, width: 26, length: 20, height: 2.8, yawDeg: -11 } as const;

function constructItems(build: Build, rampBase: number): RouteItems {
  void rampBase;
  const { spline } = build;
  const len = (key: FrostRouteKey): number => spline.length(FROST_ROUTE_BRANCH[key]);
  const at = (key: FrostRouteKey, f: number): number => Math.round(len(key) * f * 10) / 10;
  const B = FROST_ROUTE_BRANCH;
  return {
    pickups: PICKUPS.map(([key, f, u, kind]): PickupDef => ({ branch: B[key], s: at(key, f), u, kind })),
    rings: RINGS.map(([key, f, u]): RingDef => ({ branch: B[key], s: at(key, f), u, h: 2.4, radius: ROUTE_RING_RADIUS })),
    ramps: [
      { branch: 0, s: FROST_VAULT_RAMP.s, u: FROST_VAULT_RAMP.u, width: FROST_VAULT_RAMP.width, length: FROST_VAULT_RAMP.length,
        height: FROST_VAULT_RAMP.height, kind: 'stone', yawDeg: FROST_VAULT_RAMP.yawDeg },
    ],
    obstacles: [],
    destructibles: [
      // the false ice wall across the crevasse's doorway, flush with the right wall of the terrace exit (breakables on the MAIN loop)
      ...FROST_CREVASSE_PANELS.s.map((s): DestructibleDef => ({
        branch: 0, s, u: FROST_CREVASSE_PANELS.u, width: FROST_CREVASSE_PANELS.width, height: FROST_CREVASSE_PANELS.height,
        depth: FROST_CREVASSE_PANELS.depth, kind: 'masonry',
      })),
    ],
    hazards: [],
    boosters: [],
    gates: [
      { id: FROST_LOCK_GATE.id, branch: B.lock, s: FROST_LOCK_GATE.s, u: 0, width: FROST_LOCK_GATE.width, height: FROST_LOCK_GATE.height,
        period: FROST_LOCK_GATE.period, openFraction: FROST_LOCK_GATE.openFraction, style: 'floodgate' },
    ],
    curtains: [
      // the meltwater fall over the veil cave's mouth, a little way in from the wall
      { branch: B.veil, s: at('veil', 0.1), u: 0, width: 18, height: 16, style: 'waterfall' },
    ],
    tunnels: [],
    catastrophes: [],
  };
}

// ───────────────────────────── 4. the contract ─────────────────────────────

/**
 * The hidden routes and every item on them. Fresh objects on every call (the geometry is built once). `rampBase` is the number of
 * main-loop ramps, `catastropheIds[0]` the calving.
 */
export function buildRoutes(ctx: { main: BranchDef; rampBase: number; catastropheIds: readonly string[] }): { branches: BranchDef[]; items: RouteItems } {
  const build = buildFor(ctx.main, ctx.rampBase, ctx.catastropheIds);
  return { branches: build.branches.map(cloneBranch), items: constructItems(build, ctx.rampBase) };
}

// ───────────────────────────── 5. marks (for the scenery, the facts and the tests) ─────────────────────────────

export interface FrostRouteMark {
  readonly key: FrostRouteKey;
  readonly branch: number;
  /** Length of the route, m. */
  readonly length: number;
  /** Race distance it claims, from entryMainS to exitMainS on the main loop. */
  readonly entryMainS: number;
  readonly exitMainS: number;
  /** Metres of main loop the route skips (claim minus length; negative when it is longer than the water it bypasses). */
  readonly saving: number;
  /** Route distance at which the centre line first lies beyond the main's wall on its doorway side. */
  readonly mouthS: number;
  /** Main-loop distance of the point of the main's wall that the centre line crosses at the mouth (the middle of the doorway's cut). */
  readonly mouthMainS: number;
  readonly doorway: DoorwayDef;
}

/** Measured facts about the five routes as built from the real main loop. Needs the main loop: pass it. */
export function frostRouteMarks(main: BranchDef, rampBase = 5, catastropheIds: readonly string[] = ['calving']): readonly FrostRouteMark[] {
  const { spline, branches } = buildFor(main, rampBase, catastropheIds);
  const L = spline.mainLength;
  return FROST_ROUTE_DEFS.map((def, i): FrostRouteMark => {
    const b = i + 1;
    const info = spline.branchInfo(b);
    const { mouthS, mouthMainS } = mouthOf(spline, b, def.side);
    const claim = (((info.exitMainS - info.entryMainS) % L) + L) % L;
    return {
      key: def.key, branch: b, length: Math.round(info.length * 10) / 10, entryMainS: Math.round(info.entryMainS * 10) / 10,
      exitMainS: Math.round(info.exitMainS * 10) / 10, saving: Math.round((claim - info.length) * 10) / 10,
      mouthS: Math.round(mouthS * 10) / 10, mouthMainS: Math.round(mouthMainS * 10) / 10, doorway: { ...branches[i]!.doorway! },
    };
  });
}
