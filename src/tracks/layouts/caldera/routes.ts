/**
 * CALDERA ABYSS: the FIVE HIDDEN ROUTES as data and what lies on them. The contract with the assembler (caldera.ts) is fixed
 * (docs/tracks/caldera-layout.md): `buildRoutes({ main, rampBase, catastropheIds })` returns `{ branches, items }`; the assembler appends
 * `branches` to the main loop (branches 1..5 in the order below), numbers a route ramp `rampBase + its index in items.ramps`, merges the
 * rings of every branch into course order and sets `secretCount` from meta.ts.
 *
 *   branch  id                 hiding   entry  where (main loop)             what the player sees first
 *   1       lava-tube          curtain  level  Cape Sweep, left, s 290       a curtain of magma falls over a basalt mouth
 *   2       steam-vent         timed    level  Bay mound straight, left      a steam vent that breathes on a cycle (a gate)
 *   3       geyser-ledge       jump     jump   Great Geyser straight, right   a lit ridge ledge above a steam plume (ramp + vault)
 *   4       toppled-rig        event    level  Whirlpool, inner (left) half   a rig that creaks before it falls (lap 2 and 3)
 *   5       obsidian-wall      panel    level  Basalt Gauntlet terrace 2      a glassy slab with a hairline of fire under an arch
 *
 * Every anchor of a route sits on the main loop's own frame (landmarks.ts: SECRET_SPOTS, calderaWorld), so a retune of the plan moves the
 * routes with it. A route's water leaves through a ONE-SIDED DOORWAY in the main's hard wall (BranchDef.doorway), starts and ends inside the
 * main channel for about 80 m (a parallel run-out: ENGINE 5.2), is `kind: 'alt'` with a `secret` record and `ai: 'never'`, and names the
 * ramps that feed it (`feederRamps`). Nothing here is read by the scenery: scenery/caldera/secrets reads the branches, tunnels, gates and
 * items from the layout.
 *
 * ITEMS (RouteItems): per route a gold core, one ring (so the skipped main rings stay skippable, ENGINE 6), its own breakables / gates /
 * ramps / hazards; the cave shells of the interiors (`tunnels`, kind 'cave') start after the mouth and stop before the merge so no roof
 * stands over the main's water. There is NO CurtainDef: the shared curtain module draws a WATER fall and drenches the lens, and the
 * magma curtain of the tube is the secrets scenery's own geometry (a world surface, never a screen effect).
 */
import {
  createTrackSample,
  type BoosterDef, type BranchDef, type CatastropheDef, type CurtainDef, type DestructibleDef, type DoorwayDef, type GateDef,
  type HazardDef, type ObstacleDef, type PickupDef, type PickupKind, type RampDef, type RingDef, type SecretDef, type TunnelDef,
} from '../../../core/types';
import { TrackSpline } from '../../TrackSpline';
import {
  buildRoutePoints, createAnchorResolver, createRouteContext, type Anchor, type RideRouteKey, type RouteShape,
} from '../ride/routeBuild';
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

export type CalderaRouteKey = 'tube' | 'vent' | 'ledge' | 'rig' | 'obsidian';

export interface CalderaRouteDef {
  readonly key: CalderaRouteKey;
  readonly secretId: string;
  readonly name: string;
  /** Petal on the counter, 0..4 in lap order. */
  readonly petal: number;
  readonly hiding: HidingKind;
  readonly entry: SecretEntry;
  /** Side of the main's wall the doorway opens on (+1 right of travel). */
  readonly side: 1 | -1;
  /** Catastrophe-gated: opens when `rigCollapse` has landed. */
  readonly event?: boolean;
  readonly risk: number;
  readonly targetSpeedKt: number;
}

export const CALDERA_ROUTE_DEFS: readonly CalderaRouteDef[] = [
  { key: 'tube', secretId: 'lava-tube', name: 'The Lava Tube', petal: 0, hiding: 'curtain', entry: 'level', side: -1, risk: 0.5, targetSpeedKt: 110 },
  { key: 'vent', secretId: 'steam-vent', name: 'The Sulfur Works', petal: 1, hiding: 'timed', entry: 'level', side: -1, risk: 0.5, targetSpeedKt: 110 },
  { key: 'ledge', secretId: 'geyser-ledge', name: 'The Geyser Ledge', petal: 2, hiding: 'jump', entry: 'jump', side: 1, risk: 0.5, targetSpeedKt: 110 },
  { key: 'rig', secretId: 'toppled-rig', name: 'The Toppled Rig', petal: 3, hiding: 'event', entry: 'level', side: -1, event: true, risk: 0.5, targetSpeedKt: 110 },
  { key: 'obsidian', secretId: 'obsidian-wall', name: 'The Obsidian Vault', petal: 4, hiding: 'panel', entry: 'level', side: 1, risk: 0.5, targetSpeedKt: 110 },
];

/** Branch index of each route in the assembled layout (the main loop is 0). */
export const CALDERA_ROUTE_BRANCH: Readonly<Record<CalderaRouteKey, number>> = { tube: 1, vent: 2, ledge: 3, rig: 4, obsidian: 5 };

/** Lap on which the event route opens (the catastrophe's `triggerLap`; lap 2 and every lap after). */
export const RIG_OPENS_LAP = 2;

const rd = (v: number): number => Math.round(v * 10) / 10;

// ───────────────────────────── 2. the shapes ─────────────────────────────

/** Frames of the main loop for placing anchors: a world point at distance s, lateral u (+ right) and dy above the local water. */
interface Frames {
  /** A free anchor (world x, z, y) at main distance s, lateral u, `dy` above the main's own banked water at that u (no tilt: bank 0). */
  p(s: number, u: number, dy?: number): Anchor;
  /** An anchor on the main frame (takes the main's tilt when level: dy absent or 0). */
  m(s: number, u: number, dy?: number): Anchor;
}

function framesOf(spline: TrackSpline): Frames {
  const q = createTrackSample();
  return {
    p(s, u, dy = 0) {
      spline.sampleAt(0, s, u, q);
      return { p: [rd(q.cx + q.rx * u), rd(q.cz + q.rz * u), rd(q.y + dy)] };
    },
    m(s, u, dy) {
      return { m: dy === undefined ? [s, u] : [s, u, dy] };
    },
  };
}

const k = (key: CalderaRouteKey): RideRouteKey => key as unknown as RideRouteKey;

type ShapeOf = (f: Frames) => RouteShape;

/**
 * The anchors. A route runs from the main's own frame (m) out through the doorway into the rock (p: free points placed by the main's
 * frame) and back. The curve is a centripetal Catmull-Rom relaxed to a minimum radius, then given a run-out parallel to the main.
 */
const SHAPES: Readonly<Record<CalderaRouteKey, ShapeOf>> = {
  tube: (f) => ({
    w: 13, minR: 60, widths: { 1: 17, 2: 17, 3: 15 },
    anchors: [f.m(286, -20), f.m(326, -34), f.p(372, -60), f.p(424, -94), f.p(486, -130), f.p(548, -128), f.p(606, -104), f.m(656, -56), f.m(696, -24)],
  }),
  vent: (f) => ({
    w: 12, minR: 60,
    anchors: [f.m(1010, -10), f.m(1044, -30), f.p(1100, -74), f.p(1190, -88), f.p(1290, -66), f.p(1380, -60), f.m(1470, -34), f.m(1510, -16)],
  }),
  ledge: (f) => ({
    // wide where the flight off the kicker comes in: a boat on the right of the kicker arrives right of the ledge's middle
    w: 13, minR: 60, widths: { 0: 15, 1: 15, 2: 15, 5: 11, 6: 9 },
    anchors: [f.m(1596, 22, 11), f.m(1628, 38, 11.5), f.p(1668, 54, 11.5), f.p(1736, 60, 11), f.p(1800, 50, 7), f.m(1850, 30, 0), f.m(1890, 14, 0)],
  }),
  rig: (f) => ({
    // wide from the derrick ramp on: a boat that has flown off it comes down where the platform begins to bend right
    w: 14, minR: 60, widths: { 1: 18, 2: 18, 3: 19, 4: 19, 5: 19, 6: 19 },
    anchors: [f.m(2944, -24), f.m(2988, -38), f.p(3046, -70), f.p(3128, -124), f.p(3220, -148), f.p(3312, -124), f.m(3420, -44), f.m(3470, -22)],
  }),
  obsidian: (f) => ({
    w: 12, minR: 60,
    anchors: [f.m(4440, 14, 0), f.m(4480, 30, 0), f.p(4540, 52, 2), f.p(4640, 62, 8), f.p(4720, 58, 13), f.m(4800, 40, 0), f.m(4850, 16, 0)],
  }),
};

// ───────────────────────────── 3. building ─────────────────────────────

/**
 * Race progress on a route is linear from its explicit entry to its exit, but a boat only takes the route a few tens of metres in, when
 * it has crossed the wall; a route that drives more than it claims (the Obsidian Vault: 487 m driven for 410 m) then steps the progress
 * back at the handover. Starting its claim this many metres later puts the mapping nearer where the hull is at the mouth (worst
 * one-tick step -11.4 m to -6.6 m at 95 kt, the forward credit at 70 kt up to +7.5 m). The route's own first node stays where it was.
 */
const ENTRY_SHIFT_M: Readonly<Partial<Record<CalderaRouteKey, number>>> = { obsidian: 5 };

/** Where a route stands against the main's wall, in route distance and main distance (all measured on the built spline). */
export interface RouteGeo {
  readonly key: CalderaRouteKey;
  readonly branch: number;
  readonly length: number;
  /** Half width of the route's own water. */
  readonly w: number;
  /** Route distance at which its centre line crosses the main's wall (the mouth), and the main distance there. */
  readonly mouthS: number;
  readonly mouthMainS: number;
  /** Route distances between which the whole footprint (plus 4 m) lies beyond the main's wall: the span a cave shell may cover. */
  readonly clearS0: number;
  readonly clearS1: number;
}

interface Built {
  readonly branches: readonly BranchDef[];
  readonly spline: TrackSpline;
  readonly geo: Readonly<Record<CalderaRouteKey, RouteGeo>>;
}

const memo = new WeakMap<BranchDef, Built>();

/** The main node nearest a route node, and the route node's signed lateral distance from the main's centre line (+ right). */
function against(pn: readonly Readonly<{ s: number; x: number; y: number; z: number; rx: number; rz: number; w: number }>[], n: { x: number; y: number; z: number }) {
  let best = Infinity;
  let at = pn[0]!;
  for (const m of pn) {
    const d = (m.x - n.x) ** 2 + (m.z - n.z) ** 2 + (m.y - n.y) ** 2 * 4;
    if (d < best) { best = d; at = m; }
  }
  return { at, u: (n.x - at.x) * at.rx + (n.z - at.z) * at.rz };
}

/**
 * Parent wall window of a route.
 *
 * A LEVEL route (it leaves through a hole in the wall) gets `mouthDoorway`: 60 m of wall about the place where its centre line crosses
 * it, the same range the terrain leaves uncut and the rock face opens an arch in (../secretMouth.ts: one number for the window and the
 * drawn gap).
 *
 * The Geyser Ledge (entered by a jump, no hole in the wall) keeps the older window: where the route's own footprint (half width + 2 m)
 * first lies beyond the main's wall, and how long it stays so.
 */
function doorwayFor(spline: TrackSpline, route: number, side: 1 | -1, key: CalderaRouteKey): DoorwayDef {
  if (key !== 'ledge') {
    const g = routeGeometry(spline, key, route);
    if (Number.isFinite(g.mouthMainS)) return mouthDoorway(g.mouthMainS, side, spline.mainLength);
  }
  const pn = spline.samples(0);
  let first = NaN;
  let last = NaN;
  for (const n of spline.samples(route)) {
    const { at, u } = against(pn, n);
    if (u * side + n.w + 2 > at.w + 0.3) {
      if (Number.isNaN(first)) first = at.s;
      last = at.s;
    }
  }
  return { s0: Math.max(0, Math.floor(first - 30)), s1: Math.ceil(Math.min(last, first + 60) + 30), side };
}

/** Where the route `branch` of `spline` (main loop at 0) meets the main's wall; widths are read per node, so a flared mouth counts. */
export function routeGeometry(spline: TrackSpline, key: CalderaRouteKey, branch: number): RouteGeo {
  const def = CALDERA_ROUTE_DEFS.find((d) => d.key === key)!;
  const pn = spline.samples(0);
  const nodes = spline.samples(branch);
  let mouthS = NaN;
  let mouthMainS = NaN;
  let clear0 = NaN;
  let clear1 = NaN;
  let seenMouth = false;
  const widths: number[] = [];
  for (const n of nodes) {
    widths.push(n.w);
    const { at, u } = against(pn, n);
    const lateral = u * def.side;
    if (!seenMouth && lateral >= at.w - 0.5) { seenMouth = true; mouthS = n.s; mouthMainS = at.s; }
    if (lateral - n.w >= at.w + 4) {
      if (Number.isNaN(clear0)) clear0 = n.s;
      clear1 = n.s;
    }
  }
  widths.sort((a, b) => a - b);
  return {
    key, branch, length: spline.length(branch), w: widths[widths.length >> 1]!, mouthS, mouthMainS, clearS0: clear0, clearS1: clear1,
  };
}

function construct(main: BranchDef): Built {
  const mainOnly = new TrackSpline([main]);
  const ctx = createRouteContext(main);
  const res = createAnchorResolver(ctx);
  const frames = framesOf(mainOnly);
  const out: BranchDef[] = [];
  for (const def of CALDERA_ROUTE_DEFS) {
    const shape = SHAPES[def.key](frames);
    const points = buildRoutePoints(k(def.key), shape, ctx, res);
    const secret: SecretDef = { id: def.secretId, name: def.name, petal: def.petal, ai: 'never' };
    const first = shape.anchors[0]!;
    const last = shape.anchors[shape.anchors.length - 1]!;
    const b: BranchDef = {
      name: def.name, kind: 'alt', closed: false, risk: def.risk, targetSpeedKt: def.targetSpeedKt, points, secret,
    };
    if (def.event) b.catastrophe = 'rigCollapse';
    if ('m' in first) b.entryS = first.m[0] + (ENTRY_SHIFT_M[def.key] ?? 0);
    if ('m' in last) b.exitS = last.m[0];
    out.push(b);
    const spline = new TrackSpline([main, ...out]);
    b.doorway = doorwayFor(spline, out.length, def.side, def.key);
  }
  const spline = new TrackSpline([main, ...out]);
  const geo = {} as Record<CalderaRouteKey, RouteGeo>;
  CALDERA_ROUTE_DEFS.forEach((def, i) => { geo[def.key] = routeGeometry(spline, def.key, i + 1); });
  return { branches: out, spline, geo };
}

function cloneBranch(b: BranchDef): BranchDef {
  const copy: BranchDef = { ...b, points: b.points.map((pt) => ({ ...pt })) };
  if (b.secret) copy.secret = { ...b.secret, ...(b.secret.feederRamps ? { feederRamps: [...b.secret.feederRamps] } : {}) };
  if (b.doorway) copy.doorway = { ...b.doorway };
  return copy;
}

/** The geometry of every route as built from `main` (memoised): lengths, mouths and cave spans. */
export function calderaRouteGeo(main: BranchDef): Readonly<Record<CalderaRouteKey, RouteGeo>> {
  let built = memo.get(main);
  if (!built) memo.set(main, (built = construct(main)));
  return built.geo;
}

/**
 * The doorway window of every route as built from `main` (memoised, fresh objects). For a level route it is the one range of the main's
 * wall that the physics opens and the terrain cuts (../secretMouth.ts).
 */
export function calderaRouteDoorways(main: BranchDef): Readonly<Record<CalderaRouteKey, DoorwayDef>> {
  let built = memo.get(main);
  if (!built) memo.set(main, (built = construct(main)));
  const out = {} as Record<CalderaRouteKey, DoorwayDef>;
  CALDERA_ROUTE_DEFS.forEach((def, i) => { out[def.key] = { ...built!.branches[i]!.doorway! }; });
  return out;
}

// ───────────────────────────── 4. what lies on the routes ─────────────────────────────

/** [route, fraction of its length, lateral u, kind, h?]. Every route holds one gold core; none stands within 40 m of an end. */
const PICKUP_TABLE: ReadonlyArray<readonly [CalderaRouteKey, number, number, PickupKind, number?]> = [
  ['tube', 0.24, -3, 'crimson'], ['tube', 0.46, 0, 'gold'], ['tube', 0.72, 3, 'blue'],
  ['vent', 0.30, 3, 'blue'], ['vent', 0.50, 0, 'gold'], ['vent', 0.72, -3, 'crimson'],
  ['ledge', 0.30, 0, 'gold'], ['ledge', 0.52, -3, 'crimson'], ['ledge', 0.74, 3, 'blue'],
  // the rig's gold hangs in the air of the flight off the derrick ramp
  ['rig', 0.28, -3, 'crimson'], ['rig', 0.41, 2, 'gold', 3.5], ['rig', 0.72, 3, 'blue'],
  ['obsidian', 0.26, 3, 'blue'], ['obsidian', 0.50, 0, 'gold'], ['obsidian', 0.72, -3, 'crimson'],
];

/** One ring per route, all at the same height and size as the ride's route rings. */
const RING_TABLE: ReadonlyArray<readonly [CalderaRouteKey, number, number]> = [
  ['tube', 0.58, 0], ['vent', 0.60, 0], ['ledge', 0.42, 0], ['rig', 0.62, 0], ['obsidian', 0.62, 0],
];
export const ROUTE_RING_RADIUS = 5;
export const ROUTE_RING_H = 2.4;

/** [route, fraction, u, radius, height, kind, only after the catastrophe]. The cylinders stand inside the route's water. */
const OBSTACLE_TABLE: ReadonlyArray<readonly [CalderaRouteKey, number, number, number, number, ObstacleDef['kind'], boolean]> = [
  ['tube', 0.34, 8, 2.6, 7, 'rock', false], ['tube', 0.66, -8, 2.6, 7, 'rock', false], ['tube', 0.80, 7, 2.6, 7, 'rock', false],
  ['vent', 0.38, 7, 1.8, 9, 'pylon', false], ['vent', 0.64, -7, 1.8, 9, 'pylon', false],
  ['ledge', 0.64, -7, 2.4, 6, 'rock', false], ['ledge', 0.82, 7, 2.4, 6, 'rock', false],
  // nothing stands on the rig from the derrick ramp (a third of the way) to the pylon: that water is where its flights come down
  ['rig', 0.16, -10, 2.8, 6, 'wreck', true], ['rig', 0.86, 7, 1.8, 10, 'pylon', true],
  ['obsidian', 0.34, 7, 2.2, 7, 'column', false], ['obsidian', 0.68, -7, 2.2, 7, 'column', false],
];

/** [route, fraction, u, kind]: route-only hazards (present in every mode: they belong to the ride of the route). */
const HAZARD_TABLE: ReadonlyArray<readonly [CalderaRouteKey, number, number, HazardDef['kind']]> = [
  ['tube', 0.44, -5, 'debris'], ['tube', 0.56, 5, 'debris'],
  ['vent', 0.46, -4, 'drum'], ['vent', 0.56, 4, 'drum'],
  // by the left wall, past where the derrick ramp's flights have drifted out to it
  ['rig', 0.825, -15, 'debris'],
  ['obsidian', 0.50, -4, 'debris'],
];

/** [route, fraction0, fraction1, accel, maxKt]: the steam and glass jets that pay for the detour of a longer route. */
const BOOSTER_TABLE: ReadonlyArray<readonly [CalderaRouteKey, number, number, number, number]> = [
  ['vent', 0.40, 0.47, 12, 125],
  ['ledge', 0.56, 0.64, 12, 125],
  ['obsidian', 0.42, 0.50, 12, 125],
];

/** The cave shells of the interiors (tube, sulfur cavern, obsidian vault): metres of roof above the water. */
const CAVE_HEIGHT: Readonly<Partial<Record<CalderaRouteKey, number>>> = { tube: 26, vent: 24, obsidian: 20 };

/** The steam-vent gate of the Sulfur Works: a gate that breathes open for 55 % of an 8 s cycle. */
export const VENT_GATE = { id: 'sulfur-vent', period: 8, openFraction: 0.55, height: 9 } as const;

/** The feeder ramp of the Geyser Ledge, on the main loop (branch 0), and the obsidian slab that hides the Obsidian Vault. */
export const LEDGE_FEEDER = { s: 1540, u: 15.5, width: 14, length: 24, height: 6, kind: 'stone' as const, yawDeg: 10 };
export const OBSIDIAN_SLAB = { width: 6, depth: 40, height: 5, kind: 'masonry' as const };

function buildItems(built: Built, catastropheId: string): { items: RouteItems; feeder: number } {
  const geo = built.geo;
  const at = (key: CalderaRouteKey, f: number): number => rd(geo[key].length * f);
  const br = (key: CalderaRouteKey): number => CALDERA_ROUTE_BRANCH[key];
  const items: RouteItems = {
    pickups: PICKUP_TABLE.map(([key, f, u, kind, h]): PickupDef => ({ branch: br(key), s: at(key, f), u, kind, ...(h !== undefined ? { h } : {}) })),
    rings: RING_TABLE.map(([key, f, u]): RingDef => ({ branch: br(key), s: at(key, f), u, h: ROUTE_RING_H, radius: ROUTE_RING_RADIUS })),
    ramps: [],
    obstacles: OBSTACLE_TABLE.map(([key, f, u, radius, height, kind, after]): ObstacleDef => ({
      branch: br(key), s: at(key, f), u, radius, height, kind, ...(after ? { catastrophe: catastropheId } : {}),
    })),
    destructibles: [],
    hazards: HAZARD_TABLE.map(([key, f, u, kind]): HazardDef => ({ branch: br(key), s: at(key, f), u, kind, always: true })),
    boosters: BOOSTER_TABLE.map(([key, f0, f1, accel, maxKt]): BoosterDef => ({
      branch: br(key), s0: at(key, f0), s1: at(key, f1), accel, maxKt, kind: 'jet',
    })),
    gates: [],
    curtains: [],
    tunnels: [],
    catastrophes: [],
  };

  // the Sulfur Works' gate stands just inside the mouth, across the whole width of the route's water
  const vent = geo.vent;
  items.gates.push({
    id: VENT_GATE.id, branch: br('vent'), s: rd(vent.mouthS + 14), u: 0, width: rd(vent.w * 2 - 1), height: VENT_GATE.height,
    period: VENT_GATE.period, openFraction: VENT_GATE.openFraction,
  });

  // the toppled derrick: a ramp that exists only once the rig has fallen. It stands on the last straight third of the entry, so
  // that a boat comes down before the platform has turned away under it
  items.ramps.push({
    branch: br('rig'), s: at('rig', 0.33), u: 0, width: 12, length: 22, height: 2.1, kind: 'railcar', yawDeg: 3, catastrophe: catastropheId,
  });

  // the feeder ramp of the Geyser Ledge
  const feeder = items.ramps.length;
  items.ramps.push({ branch: 0, s: LEDGE_FEEDER.s, u: LEDGE_FEEDER.u, width: LEDGE_FEEDER.width, length: LEDGE_FEEDER.length, height: LEDGE_FEEDER.height, kind: LEDGE_FEEDER.kind, yawDeg: LEDGE_FEEDER.yawDeg });

  // the obsidian slab: flush with the main's right wall across the doorway of the Obsidian Vault
  const obs = geo.obsidian;
  const slabS = obs.mouthMainS + 6;
  const hw = built.spline.samples(0).reduce((best, n) => (Math.abs(n.s - slabS) < Math.abs(best.s - slabS) ? n : best)).w;
  items.destructibles.push({
    branch: 0, s: rd(slabS), u: rd(hw - OBSIDIAN_SLAB.width / 2 - 0.6), width: OBSIDIAN_SLAB.width, height: OBSIDIAN_SLAB.height,
    depth: OBSIDIAN_SLAB.depth, kind: OBSIDIAN_SLAB.kind,
  });

  // the cave shells: from where the whole footprint has left the main's wall to where it comes back
  for (const key of ['tube', 'vent', 'obsidian'] as const) {
    const g = geo[key];
    items.tunnels.push({ branch: br(key), s0: rd(g.clearS0), s1: rd(g.clearS1), height: CAVE_HEIGHT[key]!, kind: 'cave' });
  }
  return { items, feeder };
}

export function buildRoutes(ctx: { main: BranchDef; rampBase: number; catastropheIds: readonly string[] }): {
  branches: BranchDef[];
  items: RouteItems;
} {
  let built = memo.get(ctx.main);
  if (!built) memo.set(ctx.main, (built = construct(ctx.main)));
  const branches = built.branches.map(cloneBranch);
  const catastrophe = ctx.catastropheIds[0] ?? 'rigCollapse';
  const { items, feeder } = buildItems(built, catastrophe);
  const ledge = branches[CALDERA_ROUTE_BRANCH.ledge - 1]!;
  ledge.secret = { ...ledge.secret!, feederRamps: [ctx.rampBase + feeder] };
  const rig = branches[CALDERA_ROUTE_BRANCH.rig - 1]!;
  rig.catastrophe = catastrophe;
  return { branches, items };
}
