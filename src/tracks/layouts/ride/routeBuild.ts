/**
 * SYNESTHESIA RAPIDS (theme-park ride): the machinery that turns a list of ANCHORS into one hidden route, and the scripted
 * pilot that drives them (docs/tracks/synesthesia-ride-design.md, appendix C and appendix A).
 *
 * THE BUILDER. An anchor is a point the route must pass through:
 *   { m: [s, u, dy?] }        on the main loop at real distance s, lateral u (+ right), dy metres above the main water there
 *   { p: [x, z, y] }          a world point (water height y)
 *   { r: [route, f, u] }      on an earlier route, a fraction f of its length along and u across (for a child route)
 * The anchors are joined by a centripetal Catmull-Rom curve (no loops or overshoot on uneven spacing), resampled EVEN at
 * 16 m (the engine's spline misbehaves on uneven control points: a 10 m to 350 m join reset an AI field hundreds of
 * times), and then relaxed: a bending-energy smoothing that leaves both ends and their tangents alone and stops as soon
 * as the tightest bend reaches `minR`. Height, width and bank are blended between anchors.
 *
 * THE PILOT. `drivePilot` is the pure-pursuit driver of appendix A, written against the headless rig (physics/testing)
 * without importing it (type only), so this file costs the game nothing. It places a boat, steers for a point a little
 * ahead along the branch it is told to follow, and reports what happened. tests/ride-routes.test.ts uses it for AC-15
 * and AC-16; the sweeps (Part 23) reuse it.
 *
 * Nothing here is read by the simulation. Plain data in, plain data out.
 */
import { KT, createTrackSample, type BoatId, type BranchDef, type SplinePoint } from '../../../core/types';
import { wrap, wrapDelta } from '../../../core/math';
import type { Rig } from '../../../physics/testing';
import { TrackSpline } from '../../TrackSpline';

// ───────────────────────────── 1. anchors ─────────────────────────────

export type RideRouteKey =
  | 'rabbit' | 'grotto' | 'eye' | 'underside' | 'heart' | 'pearl' | 'mirror' | 'organ' | 'bloom';

/** [mainS, u, dy]: a point on the main loop (dy metres above the main water at that s and u; default 0). */
export type MainAnchor = readonly [s: number, u: number, dy?: number];
/** [x, z, y]: a world point; y is the water height of the route there. */
export type WorldAnchor = readonly [x: number, z: number, y: number];
/** [route, fraction of its length, u]: a point on an earlier route. */
export type RouteAnchor = readonly [route: RideRouteKey, f: number, u: number];

export type Anchor =
  | { readonly m: MainAnchor }
  | { readonly p: WorldAnchor }
  | { readonly r: RouteAnchor };

/** What the builder needs to know about one route. */
export interface RouteShape {
  readonly anchors: readonly Anchor[];
  /** Half width of the channel. */
  readonly w: number;
  /** Half-width overrides by anchor index (blended between anchors like everything else). */
  readonly widths?: Readonly<Record<number, number>>;
  /** Tightest bend the relaxation aims for, plan radius in metres, measured on the 16 m polyline. Default 52. */
  readonly minR?: number;
  /** Spacing of the control points, m. Default 16. */
  readonly spacing?: number;
  /** Height blend: how much of the blend between two anchors is the smoothstep (the rest is linear). Default 0.5. */
  readonly ease?: number;
}

interface Pt { x: number; y: number; z: number; w: number; bank: number }

/** What anchors on the main and on earlier routes resolve against. */
export interface RouteContext {
  readonly main: BranchDef;
  /** Points of the routes built so far, by key. */
  readonly built: Map<RideRouteKey, SplinePoint[]>;
}

export function createRouteContext(main: BranchDef): RouteContext {
  return { main, built: new Map() };
}

const RAD = 180 / Math.PI;

/** A tiny TrackSpline over the main loop (and optionally one earlier route) for resolving anchors. */
export class AnchorResolver {
  private readonly mainSpline: TrackSpline;
  private readonly routeSplines = new Map<RideRouteKey, TrackSpline>();
  private readonly q = createTrackSample();

  constructor(private readonly ctx: RouteContext) {
    this.mainSpline = new TrackSpline([ctx.main]);
  }

  get mainLength(): number { return this.mainSpline.mainLength; }

  resolve(a: Anchor): Pt {
    const q = this.q;
    if ('m' in a) {
      const [s, u, dy = 0] = a.m;
      this.mainSpline.sampleAt(0, s, u, q);
      // A level anchor takes the main's own tilt, so the route's water meets the main's water at the mouth; a raised one is flat
      return { x: q.cx + q.rx * u, z: q.cz + q.rz * u, y: q.y + dy, w: 0, bank: dy ? 0 : Math.atan(q.bankTan) * RAD };
    }
    if ('p' in a) return { x: a.p[0], z: a.p[1], y: a.p[2], w: 0, bank: 0 };
    const [key, f, u] = a.r;
    let sp = this.routeSplines.get(key);
    if (!sp) {
      const pts = this.ctx.built.get(key);
      if (!pts) throw new Error(`route anchor refers to "${key}", which has not been built yet`);
      sp = new TrackSpline([this.ctx.main, { name: key, kind: 'alt', closed: false, risk: 0, targetSpeedKt: 100, points: pts }]);
      this.routeSplines.set(key, sp);
    }
    sp.sampleAt(1, sp.length(1) * f, u, q);
    return { x: q.cx + q.rx * u, z: q.cz + q.rz * u, y: q.y, w: 0, bank: 0 };
  }
}

// ───────────────────────────── 2. the curve ─────────────────────────────

const SUBSTEPS = 24;

/** Centripetal Catmull-Rom (Barry-Goldman) through the anchors, 24 samples per span; height, width and bank blended. */
function denseCurve(a: readonly Pt[], ease: number): Pt[] {
  const ext = (p0: Pt, p1: Pt): Pt => ({ x: 2 * p0.x - p1.x, y: 2 * p0.y - p1.y, z: 2 * p0.z - p1.z, w: p0.w, bank: p0.bank });
  const P = (i: number): Pt => (i < 0 ? ext(a[0]!, a[1]!) : i >= a.length ? ext(a[a.length - 1]!, a[a.length - 2]!) : a[i]!);
  const dense: Pt[] = [];
  for (let i = 0; i < a.length - 1; i++) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    const t: number[] = [0];
    for (const [u, v] of [[p0, p1], [p1, p2], [p2, p3]] as const) {
      t.push(t[t.length - 1]! + Math.sqrt(Math.max(1e-3, Math.hypot(v.x - u.x, v.z - u.z))));
    }
    for (let k = 0; k < SUBSTEPS; k++) {
      const tt = t[1]! + ((t[2]! - t[1]!) * k) / SUBSTEPS;
      const lerp2 = (a0: number, a1: number, ta: number, tb: number): number => ((tb - tt) / (tb - ta)) * a0 + ((tt - ta) / (tb - ta)) * a1;
      const axis = (key: 'x' | 'z'): number => {
        const A1 = lerp2(p0[key], p1[key], t[0]!, t[1]!);
        const A2 = lerp2(p1[key], p2[key], t[1]!, t[2]!);
        const A3 = lerp2(p2[key], p3[key], t[2]!, t[3]!);
        const B1 = lerp2(A1, A2, t[0]!, t[2]!);
        const B2 = lerp2(A2, A3, t[1]!, t[3]!);
        return lerp2(B1, B2, t[1]!, t[2]!);
      };
      const f = k / SUBSTEPS;
      const e = f * f * (3 - 2 * f);
      dense.push({
        x: axis('x'),
        z: axis('z'),
        y: p1.y + (p2.y - p1.y) * (ease * e + (1 - ease) * f),
        w: p1.w + (p2.w - p1.w) * e,
        bank: p1.bank + (p2.bank - p1.bank) * e,
      });
    }
  }
  dense.push({ ...a[a.length - 1]! });
  return dense;
}

/** Evenly spaced (in plan) resample of a dense polyline. */
function resample(dense: readonly Pt[], spacing: number): Pt[] {
  const len = [0];
  for (let i = 1; i < dense.length; i++) {
    len.push(len[i - 1]! + Math.hypot(dense[i]!.x - dense[i - 1]!.x, dense[i]!.z - dense[i - 1]!.z));
  }
  const total = len[len.length - 1]!;
  const n = Math.max(3, Math.round(total / spacing));
  const out: Pt[] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const d = (total * i) / n;
    while (j < dense.length - 2 && len[j + 1]! < d) j++;
    const f = len[j + 1]! > len[j]! ? (d - len[j]!) / (len[j + 1]! - len[j]!) : 0;
    const mix = (key: keyof Pt): number => dense[j]![key] + (dense[j + 1]![key] - dense[j]![key]) * f;
    out.push({ x: mix('x'), y: mix('y'), z: mix('z'), w: mix('w'), bank: mix('bank') });
  }
  return out;
}

/** Plan radius at control point i of a polyline: mean chord over the turn angle (the layout test's own formula). */
function radiusAt(p: readonly { x: number; z: number }[], i: number): number {
  const A = p[i - 1]!;
  const B = p[i]!;
  const C = p[i + 1]!;
  const h1 = Math.atan2(B.x - A.x, B.z - A.z);
  const h2 = Math.atan2(C.x - B.x, C.z - B.z);
  let dh = Math.abs(h2 - h1);
  if (dh > Math.PI) dh = 2 * Math.PI - dh;
  return dh < 1e-5 ? 1e9 : (Math.hypot(B.x - A.x, B.z - A.z) + Math.hypot(C.x - B.x, C.z - B.z)) / 2 / dh;
}

/** The smallest plan radius along a polyline (3-point estimate), and where. */
export function tightestBend(p: readonly { x: number; z: number }[]): { radius: number; index: number } {
  let radius = Infinity;
  let index = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const r = radiusAt(p, i);
    if (r < radius) { radius = r; index = i; }
  }
  return { radius, index };
}

const RELAX_MAX_ITERATIONS = 30000;
const RELAX_STIFFNESS = 0.05;
const RELAX_PULL = 0.0006;

/**
 * Bending-energy relaxation (the fourth difference of the polyline), both end points and the next point in from each end
 * held, with a weak pull back to the authored line, repeated until the tightest bend is `minR` or better (checked every 50
 * sweeps) or the iteration cap is reached. Deterministic. It smooths the WHOLE curve, so a route with a closed loop in it
 * (the carousel) must be authored with its loop already wide enough and given a `minR` that only the entry and exit can
 * trip: the same smoothing would shrink the loop.
 */
function relax(out: Pt[], minR: number): void {
  if (minR <= 0) return;
  const orig = out.map((p) => ({ x: p.x, z: p.z }));
  const worst = (): number => tightestBend(out).radius;
  for (let it = 0; it < RELAX_MAX_ITERATIONS && !(it % 50 === 0 && worst() >= minR); it++) {
    const next: Array<[number, number, number]> = [];
    for (let i = 2; i < out.length - 2; i++) {
      const dd = (key: 'x' | 'z'): number => out[i - 2]![key] - 4 * out[i - 1]![key] + 6 * out[i]![key] - 4 * out[i + 1]![key] + out[i + 2]![key];
      next.push([
        i,
        out[i]!.x - RELAX_STIFFNESS * dd('x') + RELAX_PULL * (orig[i]!.x - out[i]!.x),
        out[i]!.z - RELAX_STIFFNESS * dd('z') + RELAX_PULL * (orig[i]!.z - out[i]!.z),
      ]);
    }
    for (const [i, x, z] of next) { out[i]!.x = x; out[i]!.z = z; }
  }
}

const r1 = (v: number): number => Math.round(v * 10) / 10;
const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Anchors to control points. Pushes the result into ctx.built under `key` so a later route can anchor on it. */
export function buildRoutePoints(key: RideRouteKey, shape: RouteShape, ctx: RouteContext, resolver?: AnchorResolver): SplinePoint[] {
  const res = resolver ?? new AnchorResolver(ctx);
  const anchors = shape.anchors.map((a, i) => {
    const pt = res.resolve(a);
    pt.w = shape.widths?.[i] ?? shape.w;
    return pt;
  });
  const out = resample(denseCurve(anchors, shape.ease ?? 0.5), shape.spacing ?? 16);
  relax(out, shape.minR ?? 52);
  const points = out.map((p): SplinePoint => ({
    x: r2(p.x), y: r2(p.y), z: r2(p.z), w: r1(p.w), bank: r1(p.bank), waves: 0.12, depth: 4, wall: 'hard',
  }));
  ctx.built.set(key, points);
  return points;
}

/** Create the resolver once for a whole set of routes (it builds one tiny spline of the main loop). */
export function createAnchorResolver(ctx: RouteContext): AnchorResolver {
  return new AnchorResolver(ctx);
}

/** Distance along `points` (a built route inside a spline of [main, route] at branch index `branch`) nearest world (x, z). */
export function nearestRouteS(spline: TrackSpline, branch: number, x: number, z: number): number {
  let best = Infinity;
  let s = 0;
  for (const n of spline.samples(branch)) {
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < best) { best = d; s = n.s; }
  }
  return s;
}

// ───────────────────────────── 3. the scripted pilot ─────────────────────────────

/** What a scripted drive should do. */
export interface PilotPlan {
  /** Hull to drive. */
  boat: BoatId;
  /** Speed to hold on the approach and the route, knots. */
  kt: number;
  /** Branch of the route under test. */
  route: number;
  /**
   * Where the pilot starts. 'main': on the main loop `approachM` metres before the route's claimed entry (level routes
   * with a doorway). 'route': on the route itself `routeS` metres in (a raised mouth or a child route, whose way in is
   * another test). 'parent': on the route's parent route (a child route), `routeS` metres in.
   */
  start: 'main' | 'route' | 'parent';
  approachM?: number;
  routeS?: number;
  /** Metres before the route's claimed entry at which the pilot stops cruising the main and steers along the route. Default 70. */
  turnInM?: number;
  /**
   * Lateral aim on the main during the approach, metres (+ right). Default: where the route's own first node sits across the
   * main (clamped to 60 % of the half width), so the pilot arrives on the route's own line and does not have to weave.
   */
  aimU?: number;
  /** Lateral start on the main loop, metres (+ right). Default: aimU, so the pilot starts on its own line. */
  startU?: number;
  /** Metres of main loop to drive after the route's claimed exit before the run counts as rejoined. Default 150. */
  runOutM?: number;
  /** Simulated seconds before giving up. Default 120. */
  maxSeconds?: number;
  /** Look-ahead: 12 m plus this many seconds of travel. Default 0.5 (0.3 weaves at 95 kt). */
  lookS?: number;
  /** Called every tick before the controls are chosen (a test may read the rig or press a button). */
  onTick?: (tick: number, rig: Rig, state: PilotState) => void;
  /** Set to take over the controls for a tick (return true to skip the pure-pursuit controls). */
  override?: (tick: number, rig: Rig, state: PilotState) => boolean;
}

export type PilotStage = 'approach' | 'in' | 'out' | 'parent';

export interface PilotState {
  stage: PilotStage;
  /** Branch being followed and the point on it being steered for. */
  follow: number;
  s: number;
  /** Ticks with the boat's cursor on the route. */
  onRoute: number;
  furthest: number;
}

export interface PilotResult {
  boat: BoatId;
  kt: number;
  /** The boat's cursor was on the route for more than half a second and got half way along it. */
  entered: boolean;
  /** It got past 85 % of the route. */
  through: boolean;
  /** It was back on the main loop (or, for a child route, on its parent) beyond the claimed exit. */
  rejoined: boolean;
  walls: number;
  resets: number;
  /** Lowest speed after the first two seconds, knots. */
  minKt: number;
  /** Share of the route reached, 0..1. */
  furthest: number;
  /** Where the cursor ended, as `b<branch>@<s>`. */
  end: string;
  ticks: number;
  /** Seconds the boat spent under 10 kt (waiting at a closed iris, say) after the first two. */
  slowSeconds: number;
  /** Longest unbroken stretch under 10 kt, s. */
  longestSlowSeconds: number;
  /** Lowest one-tick change of the boat's race distance (cursor.mainS), m: a negative number is a backward step. */
  worstProgressStep: number;
  /** Highest one-tick change of the race distance, m (a handover that credits a skip shows here). */
  bestProgressStep: number;
}

/** Put the hull on a branch at distance s, lateral u, with speed v along the tangent. */
export function placeBoat(rig: Rig, branch: number, s: number, u: number, v: number, lift = 0.2): void {
  const b = rig.boats[0]!;
  const q = rig.spline.sampleAt(branch, s, u, createTrackSample());
  const yaw = Math.atan2(-q.tx, -q.tz);
  const pitch = Math.atan2(q.ty, Math.hypot(q.tx, q.tz));
  const cy = Math.cos(yaw / 2);
  const sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2);
  const sp = Math.sin(pitch / 2);
  b.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);
  b.yaw = yaw;
  b.pitch = pitch;
  b.roll = 0;
  b.position.set(q.cx + q.rx * u, q.y + lift, q.cz + q.rz * u);
  b.velocity.set(q.tx * v, q.ty * v, q.tz * v);
  b.angularVelocity.set(0, 0, 0);
  b.prevPosition.copy(b.position);
  b.prevQuaternion.copy(b.quaternion);
  b.cursor.branch = branch;
  b.cursor.s = q.s;
  b.cursor.mainS = q.mainS;
  b.frozen = false;
}

/** Nearest node distance on `branch` to world point p, searching only s in [lo, hi] (keeps the pilot from jumping a layer). */
export function nearestNodeS(spline: TrackSpline, branch: number, p: { x: number; y: number; z: number }, lo: number, hi: number): number {
  let best = Infinity;
  let bs = lo;
  for (const n of spline.samples(branch)) {
    if (n.s < lo || n.s > hi) continue;
    const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2 + (n.y - p.y) ** 2 * 4;
    if (d < best) { best = d; bs = n.s; }
  }
  return bs;
}

/** Pure pursuit: steer for the branch point `ts` ahead, u across; hold `kt`. Writes the rig's input 0. */
export function steerFor(rig: Rig, branch: number, ts: number, tu: number, kt: number, brakeBand = 6): void {
  const b = rig.boats[0]!;
  const t = rig.spline.sampleAt(branch, ts, 0, createTrackSample());
  const dx = t.cx + t.rx * tu - b.position.x;
  const dz = t.cz + t.rz * tu - b.position.z;
  const fx = -Math.sin(b.yaw);
  const fz = -Math.cos(b.yaw);
  const err = Math.atan2(fx * dz - fz * dx, fx * dx + fz * dz);
  const inp = rig.inputs[0]!;
  inp.steer = Math.max(-1, Math.min(1, err * 3.2));
  inp.throttle = b.speed < kt * KT ? 1 : 0;
  inp.brake = b.speed > kt * KT + brakeBand ? 0.6 : 0;
}

/**
 * One scripted drive of a route on the real physics, by pure pursuit (steer for the point `lookS` seconds ahead on the branch being
 * followed, hold `kt` with throttle and a little brake). From the main loop (`start: 'main'`): start `approachM` metres before the
 * route's claimed entry on the route's own lane (aimU), cruise the main until `turnInM` metres before the entry, then follow the
 * route, then follow the main loop for `runOutM` past the claimed exit. From the route or its parent: start inside it. A jump route
 * is driven by aiming at its ramp's lane (aimU) and letting the ramp throw the hull onto the ledge; the caller may press Surge
 * Vault through `onTick`. The rig must be built from a layout whose hidden routes carry their doorways, so the wall rules are the
 * real ones, and the boat must be the player's (rig boat 0): a rival's wall has no doorway.
 */
export function drivePilot(rig: Rig, plan: PilotPlan): PilotResult {
  const sp = rig.spline;
  const L = sp.mainLength;
  const b = rig.boats[0]!;
  const info = sp.branchInfo(plan.route);
  const len = sp.length(plan.route);
  const parent = rig.layout.branches[plan.route]!.secret?.parent ?? 0;
  const maxTicks = Math.round((plan.maxSeconds ?? 120) * 120);
  const runOut = plan.runOutM ?? 150;
  const st: PilotState = { stage: 'approach', follow: 0, s: 0, onRoute: 0, furthest: 0 };
  let walls = 0;
  let resets = 0;
  const offWall = rig.bus.on('collide:wall', () => { walls++; });
  const offReset = rig.bus.on('reset', () => { resets++; });
  const v0 = plan.kt * KT;
  // where the route's first node sits across the main loop at its claimed entry
  const q0 = sp.sampleAt(0, info.entryMainS, 0, createTrackSample());
  const n0 = sp.sampleAt(plan.route, 0, 0, createTrackSample());
  const aimU = plan.aimU ?? (n0.cx - q0.cx) * q0.rx + (n0.cz - q0.cz) * q0.rz;
  if (plan.start === 'main') {
    placeBoat(rig, 0, wrap(info.entryMainS - (plan.approachM ?? 150), L), plan.startU ?? aimU, v0);
  } else if (plan.start === 'route') {
    st.stage = 'in';
    st.follow = plan.route;
    st.s = plan.routeS ?? 14;
    placeBoat(rig, plan.route, st.s, 0, v0);
  } else {
    st.stage = 'parent';
    st.follow = parent;
    st.s = plan.routeS ?? 6;
    placeBoat(rig, parent, st.s, 0, v0);
  }
  let rejoined = false;
  let minKt = Infinity;
  let slowTicks = 0;
  let slowRun = 0;
  let longestSlow = 0;
  let ticks = 0;
  let lastMainS = b.cursor.mainS;
  let worstStep = Infinity;
  let bestStep = -Infinity;
  try {
    while (ticks++ < maxTicks) {
      const cur = b.cursor;
      if (cur.branch === plan.route) { st.onRoute++; st.furthest = Math.max(st.furthest, cur.s); }
      const kt = b.speed / KT;
      if (ticks > 240) {
        minKt = Math.min(minKt, kt);
        if (kt < 10) { slowTicks++; slowRun++; longestSlow = Math.max(longestSlow, slowRun); } else slowRun = 0;
      }
      const step = wrapDelta(cur.mainS, lastMainS, L);
      if (Math.abs(step) < L / 2) { worstStep = Math.min(worstStep, step); bestStep = Math.max(bestStep, step); }
      lastMainS = cur.mainS;
      plan.onTick?.(ticks, rig, st);
      if (plan.override?.(ticks, rig, st)) { rig.run(1); continue; }
      const look = 12 + b.speed * (plan.lookS ?? 0.5);
      let tb = st.follow;
      let ts = 0;
      let tu = 0;
      if (st.stage === 'approach') {
        if (cur.branch === 0 && wrapDelta(cur.mainS, info.entryMainS, L) > -(plan.turnInM ?? 70)) { st.stage = 'in'; st.follow = plan.route; st.s = 0; }
      }
      if (st.stage === 'parent') {
        st.s = nearestNodeS(sp, parent, b.position, Math.max(0, st.s - 10), st.s + 40);
        if (st.s > sp.length(parent) * 0.06) { st.stage = 'in'; st.follow = plan.route; st.s = 0; }
      }
      if (st.stage === 'in') {
        st.s = nearestNodeS(sp, plan.route, b.position, Math.max(0, st.s - 10), st.s + 45);
        tb = plan.route;
        ts = st.s + look;
        if (ts > len) {
          tb = parent;
          ts = parent !== 0 ? sp.length(parent) : info.exitMainS + (ts - len);
        }
        if (st.s > len - 6) { st.stage = 'out'; st.follow = parent; }
      } else if (st.stage === 'out') {
        tb = parent;
        const here = cur.branch === parent ? cur.s : parent === 0 ? info.exitMainS : sp.length(parent);
        ts = here + look;
        if (parent === 0 && cur.branch === 0 && wrapDelta(cur.s, info.exitMainS, L) > runOut) { rejoined = true; break; }
        if (parent !== 0 && cur.branch !== plan.route) { rejoined = true; break; }
      } else if (st.stage === 'approach') {
        tb = 0;
        ts = cur.mainS + look;
        const hw = sp.sampleAt(0, ts, 0, createTrackSample()).halfWidth;
        tu = Math.max(-0.6 * hw, Math.min(0.6 * hw, aimU));
      } else {
        ts = st.s + look;
      }
      steerFor(rig, tb, ts, tu, plan.kt);
      rig.run(1);
    }
  } finally {
    offWall();
    offReset();
  }
  const end = `b${b.cursor.branch}@${b.cursor.s.toFixed(0)}`;
  return {
    boat: plan.boat, kt: plan.kt,
    entered: st.onRoute > 60 && st.furthest > len * 0.5,
    through: st.furthest > len * 0.85,
    rejoined, walls, resets, minKt: Number.isFinite(minKt) ? minKt : 0, furthest: st.furthest / len, end, ticks,
    slowSeconds: slowTicks / 120, longestSlowSeconds: longestSlow / 120,
    worstProgressStep: Number.isFinite(worstStep) ? worstStep : 0,
    bestProgressStep: Number.isFinite(bestStep) ? bestStep : 0,
  };
}

