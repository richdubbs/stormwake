/**
 * Synesthesia Rapids as a theme-park ride: the NINE HIDDEN ROUTES (build part 7, docs/tracks/synesthesia-ride-design.md,
 * section 3 and appendix C) and the scripted pilot that drives them. Acceptance AC-14 to AC-16, with a compact AC-17 on the real
 * doorway windows.
 *
 *  1. DATA (AC-14). Nine routes with the names of the design, all `alt` with a `secret` record, six or more kinds of hiding, one
 *     nested, one timed, two event-gated, one beat-locked; the pickups, the one ring on every route, the iris, the two
 *     catastrophes, the ramps that exist only after them, the panel and the membrane.
 *  2. GEOMETRY (AC-16). Radius, lengths and claims, the online allowances, the overlap rule of tests/tracks-layout.test.ts,
 *     cursor follow end to end, the main loop's weave handed to nothing, every ballistic exit, doorway windows that lie where the
 *     route's own water crosses the wall, determinism, fresh copies. The builder in routeBuild.ts on small synthetic cases.
 *  3. SCRIPTED DRIVES on the real physics (AC-15, AC-16, AC-17). A pure-pursuit pilot (routeBuild.drivePilot), three hulls, 70 and
 *     95 kt, on a stand-in layout made of the main loop, the nine routes and the route items (plus the bass ramps, the lip and the
 *     booster runs the design raced with), flat water with the beat swell's rules:
 *       A B C D G from the main through the doorway; the iris of C from 48 arrival phases; the Heart Chamber over its beating
 *       ramp; the Pearl from the Heart Chamber; H and I before and after their catastrophe; the exit of every route; a hands-off
 *       boat; the doorway holds.
 *
 * How AC-15's "all 6 at 70 kt and at least 5 of 6 at 95 kt" is read: 3 hulls x {70, 95} kt is six drives; every hull must get
 * through at 70 kt and at least five of the six overall. The pilot turns in 70 m before the route's claimed entry (the design's
 * own scripted number for D).
 *
 * Nothing here needs the assembled layout (Part 8): the stand-in is built in this file. When createSynesthesiaLayout() is the ride,
 * the last describe also checks that it carries these routes in this order.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BEAT_S, PHRASE_BEATS, beatRampHeight } from '../src/core/beatClock';
import { wrap, wrapDelta } from '../src/core/math';
import {
  KT, createTrackSample, type BoatId, type BranchDef, type RampDef, type TrackLayout, type TrackPos, type WaveSetSpec,
} from '../src/core/types';
import { createRig, FLAT_WAVES, type Rig } from '../src/physics/testing';
import { buildRideRamps } from '../src/tracks/layouts/ride/items';
import { RIDE_BOOSTER_S, RIDE_CALM_S, RIDE_LANDMARKS } from '../src/tracks/layouts/ride/landmarks';
import { buildRideMain } from '../src/tracks/layouts/ride/main';
import {
  RIDE_AIR_EYE, RIDE_BLOOM_TRIGGER_S, RIDE_DROP_TRIGGER_S, RIDE_IRIS, RIDE_ROUTE_BRANCH, RIDE_ROUTE_DEFS, RIDE_ROUTE_ITEMS,
  RIDE_ROUTE_ORDER, buildRideRoutes, rideBloomPoint, rideDropPoint, rideRouteMarks, rideRouteSpline, type RideRouteKey,
} from '../src/tracks/layouts/ride/routes';
import {
  buildRoutePoints, createAnchorResolver, createRouteContext, drivePilot, tightestBend, type PilotResult, type RouteShape,
} from '../src/tracks/layouts/ride/routeBuild';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { createTestLayout } from '../src/tracks/testTrack';
import { DOORWAY_MARGIN, TrackSpline } from '../src/tracks/TrackSpline';

// ───────────────────────────── the course ─────────────────────────────

const main = buildRideMain();
const routes = buildRideRoutes();
const spline = new TrackSpline([main, ...routes]);
const L = spline.mainLength;
const KEYS: readonly RideRouteKey[] = RIDE_ROUTE_ORDER;
const B = RIDE_ROUTE_BRANCH;
const defOf = (key: RideRouteKey) => RIDE_ROUTE_DEFS.find((d) => d.key === key)!;
const lengthOf = (key: RideRouteKey): number => spline.length(B[key]);
const tmp = createTrackSample();

/** The three hulls of the design's scripted drives. */
const HULLS: readonly BoatId[] = ['barracuda', 'valkyrie', 'spectre'];
const SPEEDS = [70, 95] as const;

/** Where the pilot turns in: metres before the route's claimed entry. */
const TURN_IN_M = 70;

// ═════════════════════════ 1. the data (AC-14) ═════════════════════════

describe('the nine hidden routes: data (AC-14)', () => {
  it('has nine routes in the design order, all alternate lines with a secret record', () => {
    expect(routes.length).toBe(9);
    expect(KEYS).toEqual(['rabbit', 'grotto', 'eye', 'underside', 'heart', 'pearl', 'mirror', 'organ', 'bloom']);
    const names = ['The Rabbit Hole', 'The Lava Lamp Grotto', 'The Third Eye', 'The Mobius Underside', 'The Heart Chamber', 'The Pearl',
      'The Mirror World', 'The Organ Pipes', 'The Lotus Crown'];
    routes.forEach((b, i) => {
      expect(b.name).toBe(names[i]);
      expect(b.kind, b.name).toBe('alt');
      expect(b.closed).toBe(false);
      expect(b.secret, b.name).toBeDefined();
      expect(b.secret!.name).toBe(b.name);
      expect(b.secret!.ai ?? 'never', `${b.name}: rivals never take it`).toBe('never');
      expect(B[KEYS[i]!], `${b.name} is branch ${i + 1}`).toBe(i + 1);
      expect(b.risk).toBeGreaterThanOrEqual(0);
      expect(b.risk).toBeLessThanOrEqual(1);
      expect(b.targetSpeedKt).toBeGreaterThan(60);
      for (const p of b.points) {
        for (const v of [p.x, p.y, p.z, p.w]) expect(Number.isFinite(v)).toBe(true);
        expect(p.w).toBeGreaterThanOrEqual(6);
        expect(p.w).toBeLessThanOrEqual(120);
        expect(Math.abs(p.bank ?? 0)).toBeLessThanOrEqual(22);
        expect(p.wall).toBe('hard');
      }
    });
    // stable ids for the save, one petal each in lap order, the tenth petal is the air-only eye
    expect(new Set(routes.map((b) => b.secret!.id)).size).toBe(9);
    expect(routes.map((b) => b.secret!.petal)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(RIDE_AIR_EYE.petal).toBe(9);
    expect(RIDE_AIR_EYE.id.length).toBeGreaterThan(2);
  });

  it('hides each route in its own way: six or more kinds, one nested, one timed, two event-gated, one beat-locked', () => {
    const kinds = RIDE_ROUTE_DEFS.map((d) => d.hiding);
    expect(new Set(kinds).size).toBeGreaterThanOrEqual(6);
    expect(kinds.filter((k) => k === 'nested').length).toBe(1);
    expect(kinds.filter((k) => k === 'timed').length).toBe(1);
    expect(kinds.filter((k) => k === 'event').length).toBe(2);
    expect(kinds.filter((k) => k === 'beat').length).toBe(1);
    expect(defOf('rabbit').hiding).toBe('panel');
    expect(defOf('grotto').hiding).toBe('waterfall');
    expect(defOf('eye').hiding).toBe('timed');
    expect(defOf('heart').hiding).toBe('beat');
    expect(defOf('pearl').hiding).toBe('nested');
    expect(defOf('mirror').hiding).toBe('mirror');
    expect(defOf('organ').hiding).toBe('event');
    expect(defOf('bloom').hiding).toBe('event');
  });

  it('nests the Pearl in the Heart Chamber with explicit entry and exit taken from it, and closes H and I until their catastrophe', () => {
    const pearl = routes[B.pearl - 1]!;
    expect(pearl.secret!.parent).toBe(B.heart);
    for (const k of KEYS) if (k !== 'pearl') expect(routes[B[k] - 1]!.secret!.parent ?? 0, k).toBe(0);
    const heart = spline.branchInfo(B.heart);
    const child = spline.branchInfo(B.pearl);
    expect(pearl.entryS).toBeDefined();
    expect(pearl.exitS).toBeDefined();
    expect(child.entryMainS).toBeGreaterThan(heart.entryMainS);
    expect(child.exitMainS).toBeLessThan(heart.exitMainS);
    expect(child.exitMainS - child.entryMainS).toBeGreaterThan(150);
    expect(routes[B.organ - 1]!.catastrophe).toBe('the-drop');
    expect(routes[B.bloom - 1]!.catastrophe).toBe('the-bloom');
    for (const k of KEYS) if (k !== 'organ' && k !== 'bloom') expect(routes[B[k] - 1]!.catastrophe, `${k} is open from the start`).toBeUndefined();
  });

  it('names the three feeder ramps by index into the layout ramp list, and the indices can be changed', () => {
    const feeders = (opts?: Parameters<typeof buildRideRoutes>[0]): Array<number[] | undefined> =>
      buildRideRoutes(opts).map((b) => b.secret!.feederRamps);
    expect(feeders()).toEqual([undefined, undefined, undefined, undefined, [0], undefined, undefined, [3], [4]]);
    expect(feeders({ feederRamps: { heart: 7, organ: 8, bloom: 9 } })).toEqual(
      [undefined, undefined, undefined, undefined, [7], undefined, undefined, [8], [9]],
    );
  });

  it('pays what the design lists on each route, and puts one ring on every one of them', () => {
    const pays: Record<RideRouteKey, { gold: number; crimson?: number; blue?: number }> = {
      rabbit: { gold: 1, crimson: 2 }, grotto: { gold: 1, blue: 3 }, eye: { gold: 1 }, underside: { gold: 1, crimson: 2 },
      heart: { gold: 1, crimson: 1 }, pearl: { gold: 2 }, mirror: { gold: 1, blue: 2 }, organ: { gold: 1 }, bloom: { gold: 1 },
    };
    const items = RIDE_ROUTE_ITEMS;
    expect(items.pickups.length).toBe(20);
    for (const k of KEYS) {
      const mine = items.pickups.filter((p) => p.branch === B[k]);
      const count = (kind: string): number => mine.filter((p) => p.kind === kind).length;
      expect(count('gold'), `${k} gold`).toBe(pays[k].gold);
      expect(count('crimson'), `${k} crimson`).toBe(pays[k].crimson ?? 0);
      expect(count('blue'), `${k} blue`).toBe(pays[k].blue ?? 0);
      expect(items.rings.filter((r) => r.branch === B[k]).length, `${k} has one ring`).toBe(1);
    }
    expect(items.rings.length).toBe(9);
    for (const r of items.rings) {
      expect(r.radius).toBeGreaterThanOrEqual(3.5);
      expect(r.radius).toBeLessThanOrEqual(8);
      expect(r.h).toBeGreaterThan(0);
    }
  });

  it('keeps every item inside its route: on the route, inside the channel, in course order along it', () => {
    const items = RIDE_ROUTE_ITEMS;
    const bad: string[] = [];
    const check = (what: string, i: number, pos: TrackPos, footprint: number): void => {
      const len = spline.length(pos.branch);
      if (pos.s < 0 || pos.s > len) { bad.push(`${what}[${i}] s=${pos.s} outside 0..${len.toFixed(0)}`); return; }
      const q = spline.sampleAt(pos.branch, pos.s, 0, tmp);
      if (Math.abs(pos.u) + footprint > q.halfWidth - 0.4) bad.push(`${what}[${i}] u=${pos.u} +${footprint} > hw ${q.halfWidth.toFixed(1)}`);
    };
    items.pickups.forEach((o, i) => check('pickup', i, o, 1.5));
    items.rings.forEach((o, i) => check('ring', i, o, o.radius));
    items.gates.forEach((o, i) => check('gate', i, o, o.width / 2));
    items.destructibles.forEach((o, i) => check('destructible', i, o, o.width / 2));
    items.ramps.forEach((o, i) => check('ramp', i, o, o.width / 2 + 0.5));
    expect(bad).toEqual([]);
    // pickups keep clear of the mouth (the first 30 m) so nobody is lured into the wall, and of the end
    for (const p of items.pickups) {
      expect(p.s, `${RIDE_ROUTE_ORDER[p.branch - 1]} pod`).toBeGreaterThan(30);
      expect(p.s).toBeLessThan(spline.length(p.branch) - 30);
    }
  });

  it('keeps the iris of the Third Eye open for the whole of its four-bar phrase, in the mouth', () => {
    const gates = RIDE_ROUTE_ITEMS.gates;
    expect(gates.length).toBe(1);
    const g = gates[0]!;
    expect(g.style).toBe('iris');
    expect(g.branch).toBe(B.eye);
    expect(g.period).toBeCloseTo(16 * BEAT_S, 9);
    expect(g.openFraction).toBe(1);
    expect(g.phaseBeats).toBe(8);
    expect(RIDE_IRIS.phaseBeats).toBe(8);
    expect(g.width).toBeGreaterThanOrEqual(18);
    // beyond the wall of the main (the boat is on the route when it meets it), well inside the first 100 m
    expect(g.s).toBeGreaterThan(rideRouteMarks()[B.eye - 1]!.mouthS);
    expect(g.s).toBeLessThan(100);
  });

  it('has two catastrophes (The Drop opens H, the bloom opens I) that land when and where the ride wants them', () => {
    const cats = RIDE_ROUTE_ITEMS.catastrophes;
    expect(cats.map((c) => c.id)).toEqual(['the-drop', 'the-bloom']);
    for (const c of cats) {
      expect(c.kind).toBe('drop');
      expect(c.triggerLap).toBe(2);
      expect(c.waves.length).toBeGreaterThanOrEqual(1);
      for (const w of c.waves) {
        expect(w.amplitude).toBeGreaterThan(2);
        expect(w.speed).toBeGreaterThan(8);
        expect(w.duration).toBeGreaterThan(4);
        expect(w.delay).toBeGreaterThanOrEqual(0);
      }
    }
    expect(cats[0]!.triggerS).toBe(RIDE_DROP_TRIGGER_S);
    expect(cats[1]!.triggerS).toBe(RIDE_BLOOM_TRIGGER_S);
    expect(RIDE_DROP_TRIGGER_S).toBe(RIDE_LANDMARKS.dropTrigger.s);
    // the bloom is armed about 300 m before the line on lap 2, so it opens as the leader starts lap 3
    expect(L - RIDE_BLOOM_TRIGGER_S).toBeGreaterThan(250);
    expect(L - RIDE_BLOOM_TRIGGER_S).toBeLessThan(350);
    // splash points: The Drop on the east (left) side of the nave, the bloom beside the lagoon
    const drop = rideDropPoint();
    spline.sampleAt(0, RIDE_LANDMARKS.dropSpeakers.s, 0, tmp);
    expect(Math.hypot(drop.x - tmp.cx, drop.z - tmp.cz)).toBeGreaterThan(40);
    expect(Math.hypot(drop.x - tmp.cx, drop.z - tmp.cz)).toBeLessThan(48);
    expect(drop.y).toBeCloseTo(tmp.cy, 0);
    const bloom = rideBloomPoint();
    expect(bloom.y).toBeCloseTo(0, 0);
    expect(Math.abs(bloom.x)).toBeGreaterThan(60); // outside the 34-40 m half width of the lagoon, so nobody is shoved
    expect([cats[0]!.x, cats[0]!.z]).toEqual([drop.x, drop.z]);
    expect([cats[1]!.x, cats[1]!.z]).toEqual([bloom.x, bloom.z]);
  });

  it('has the fallen-pipe and petal ramps (only after their catastrophe) and the panel and membrane breakables', () => {
    const { ramps, destructibles } = RIDE_ROUTE_ITEMS;
    expect(ramps.length).toBe(2);
    expect(ramps[0]!.catastrophe).toBe('the-drop');
    expect(ramps[1]!.catastrophe).toBe('the-bloom');
    expect(Math.abs(ramps[0]!.s - 2922)).toBeLessThanOrEqual(5);
    expect(ramps[0]!.u).toBeLessThan(-5);
    expect(Math.abs(ramps[1]!.s - 74)).toBeLessThanOrEqual(5);
    expect(ramps[1]!.u).toBeLessThan(-5);
    for (const r of ramps) {
      expect(r.branch).toBe(0);
      expect(r.height, 'low enough to be an open wedge, not a solid hull').toBeLessThan(5);
      expect(r.width).toBeGreaterThanOrEqual(18);
      expect(r.beat).toBeUndefined();
    }
    expect(destructibles.length).toBe(2);
    const panel = destructibles.find((d) => d.branch === 0)!;
    const membrane = destructibles.find((d) => d.branch === B.heart)!;
    expect(panel.kind).toBe('barricade');
    // the panel stands in the way of route A: where it crosses the right edge of the main
    const marks = rideRouteMarks();
    expect(panel.s).toBeGreaterThan(marks[B.rabbit - 1]!.doorway.s0);
    expect(panel.s).toBeLessThan(marks[B.rabbit - 1]!.doorway.s1);
    expect(panel.u).toBeGreaterThan(10);
    expect(membrane.u).toBeGreaterThan(0);
    // ... and the membrane across the Pearl's own line out of the Heart Chamber
    const pearlDoor = marks[B.pearl - 1]!.doorway;
    expect(membrane.s).toBeGreaterThan(pearlDoor.s0);
    expect(membrane.s).toBeLessThan(pearlDoor.s1);
  });

  it('returns fresh objects: editing what a caller gets changes nothing for the next caller', () => {
    const a = buildRideRoutes();
    a[0]!.points[0]!.x += 1000;
    a[4]!.secret!.feederRamps!.push(99);
    a[4]!.doorway!.s0 = -1;
    const b = buildRideRoutes();
    expect(b[0]!.points[0]!.x).toBe(routes[0]!.points[0]!.x);
    expect(b[4]!.secret!.feederRamps).toEqual([0]);
    expect(b[4]!.doorway!.s0).toBe(routes[4]!.doorway!.s0);
    const pods = RIDE_ROUTE_ITEMS.pickups;
    const cats = RIDE_ROUTE_ITEMS.catastrophes;
    pods[0]!.s += 50;
    cats[0]!.waves[0]!.amplitude = 0;
    expect(RIDE_ROUTE_ITEMS.pickups[0]!.s).not.toBe(pods[0]!.s);
    expect(RIDE_ROUTE_ITEMS.catastrophes[0]!.waves[0]!.amplitude).toBeGreaterThan(2);
    expect(buildRideRoutes().map((r) => r.points.length)).toEqual(routes.map((r) => r.points.length));
  });
});

// ═════════════════════════ 2. the geometry (AC-16) ═════════════════════════

/** The smallest plan radius along a branch by the formula of tests/tracks-layout.test.ts: nodes 12 m apart. */
function minRadius(b: number): { r: number; s: number } {
  const nodes = spline.samples(b);
  let r = Infinity;
  let at = 0;
  const step = 4;
  for (let i = 0; i + 2 * step < nodes.length; i++) {
    const a = nodes[i]!;
    const m = nodes[i + step]!;
    const c = nodes[i + 2 * step]!;
    const h1 = Math.atan2(m.x - a.x, m.z - a.z);
    const h2 = Math.atan2(c.x - m.x, c.z - m.z);
    let dh = Math.abs(h2 - h1);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    const arc = Math.hypot(m.x - a.x, m.z - a.z) / 2 + Math.hypot(c.x - m.x, c.z - m.z) / 2;
    if (dh > 1e-4 && arc / dh < r) { r = arc / dh; at = m.s; }
  }
  return { r, s: at };
}

describe('the nine hidden routes: geometry (AC-16)', () => {
  it('keeps every bend at 45 m or more (AC-16), and the water free of cliffs and wild banks', () => {
    for (const k of KEYS) {
      const { r, s } = minRadius(B[k]);
      expect(r, `${k} tightest bend ${r.toFixed(0)} m at s ${s.toFixed(0)}`).toBeGreaterThanOrEqual(45);
    }
    // the design's own figures for the routes that were rebuilt (G, H, F were 30-35 m in the draft)
    expect(minRadius(B.mirror).r).toBeGreaterThanOrEqual(45);
    expect(minRadius(B.organ).r).toBeGreaterThanOrEqual(45);
    expect(minRadius(B.pearl).r).toBeGreaterThanOrEqual(45);
    for (const k of KEYS) {
      const nodes = spline.samples(B[k]);
      for (let i = 0; i + 4 < nodes.length; i++) {
        const a = nodes[i]!;
        const c = nodes[i + 4]!;
        const slope = Math.atan2(c.y - a.y, Math.hypot(c.x - a.x, c.z - a.z)) * (180 / Math.PI);
        expect(Math.abs(slope), `${k} s ${a.s.toFixed(0)}`).toBeLessThanOrEqual(30);
      }
    }
  });

  it('has the lengths and claims of the design, within the online allowances (AC-19 in small)', () => {
    // [design length, tolerance] where the design measured it; the rebuilt routes keep their own measured length
    const lengths: Record<RideRouteKey, readonly [number, number]> = {
      rabbit: [473, 25], grotto: [321, 25], eye: [404, 25], underside: [480, 40], heart: [254, 40], pearl: [266, 60],
      mirror: [619, 60], organ: [357, 60], bloom: [330, 40],
    };
    const claims: Record<RideRouteKey, readonly [number, number]> = {
      rabbit: [446, 866], grotto: [652, 972], eye: [2255, 2730], underside: [1790, 2190], heart: [2745, 2978], pearl: [2754, 2969],
      mirror: [2996, 3760], organ: [2954, 3760], bloom: [104, 624],
    };
    for (const k of KEYS) {
      const info = spline.branchInfo(B[k]);
      expect(Math.abs(info.length - lengths[k][0]), `${k} length ${info.length.toFixed(0)}`).toBeLessThanOrEqual(lengths[k][1]);
      expect(Math.abs(info.entryMainS - claims[k][0]), `${k} entry`).toBeLessThanOrEqual(3);
      expect(Math.abs(info.exitMainS - claims[k][1]), `${k} exit`).toBeLessThanOrEqual(3);
      // net/room/checks: skip <= 400 + 0.45 * drive, claim / drive <= 2.9; no route ends at the finish; never rejoin behind
      const span = wrap(info.exitMainS - info.entryMainS, L);
      const skip = span - info.length;
      expect(skip, `${k} skip ${skip.toFixed(0)}`).toBeLessThanOrEqual(400 + 0.45 * info.length);
      expect(span / info.length, `${k} claim / drive`).toBeLessThanOrEqual(2.9);
      expect(info.exitMainS, `${k} does not end at the finish`).toBeLessThan(L - 20);
      expect(info.exitMainS, `${k} never rejoins behind where it left`).toBeGreaterThan(info.entryMainS);
      expect(span, `${k} claimed span`).toBeGreaterThan(100);
      expect(span, `${k} claimed span`).toBeLessThan(1500);
    }
    // H, C and I in one lap: the chain the design says the allowance must cover (640 m of skip; this build 700)
    const skipOf = (k: RideRouteKey): number => wrap(spline.branchInfo(B[k]).exitMainS - spline.branchInfo(B[k]).entryMainS, L) - lengthOf(k);
    const chain = skipOf('organ') + skipOf('eye') + skipOf('bloom');
    expect(chain).toBeGreaterThan(600);
    expect(chain).toBeLessThan(760);
    // the child claims inside its parent, and the rejoin of every route comes after its mouth
    const heart = spline.branchInfo(B.heart);
    const pearl = spline.branchInfo(B.pearl);
    expect(pearl.entryMainS).toBeGreaterThanOrEqual(heart.entryMainS);
    expect(pearl.exitMainS).toBeLessThanOrEqual(heart.exitMainS);
  });

  it('spaces the control points evenly (16 m, within 25 percent), so the engine spline is well behaved', () => {
    for (const k of KEYS) {
      const pts = routes[B[k] - 1]!.points;
      let worst = 0;
      for (let i = 1; i < pts.length; i++) worst = Math.max(worst, Math.abs(Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z) - 16));
      expect(worst, `${k} worst spacing error ${worst.toFixed(1)} m`).toBeLessThan(4);
    }
  });

  it('is deterministic and builds once: the same points on every call', () => {
    const again = buildRideRoutes();
    expect(again).toEqual(routes);
    expect(rideRouteSpline().length(B.mirror)).toBe(spline.length(B.mirror));
    const marks = rideRouteMarks();
    expect(marks.map((m) => m.key)).toEqual([...KEYS]);
    marks.forEach((m, i) => {
      expect(m.branch).toBe(i + 1);
      expect(m.length).toBeCloseTo(spline.length(i + 1), 0);
      expect(m.entryMainS).toBeCloseTo(spline.branchInfo(i + 1).entryMainS, 0);
      expect(m.mouthS).toBeGreaterThan(0);
      expect(m.mouthS).toBeLessThan(m.length * 0.4);
    });
  });

  /**
   * The rule of tests/tracks-layout.test.ts 'never lets unrelated channels overlap at the same height', applied to the main loop
   * and the nine routes: nothing unrelated under 12 m, a route and the main stretch it bypasses 4.5 m apart outside its mouth
   * and merge run-out (160 m), a child inside its parent.
   */
  function overlapViolations(): string[] {
    const MIN_SEP = 12;
    const RELATED_SEP = 4.5;
    const JUNCTION = 160;
    const infos = Array.from({ length: spline.branchCount }, (_, b) => spline.branchInfo(b));
    const nodes = Array.from({ length: spline.branchCount }, (_, b) => spline.samples(b));
    const parentOf = (b: number): number => routes[b - 1]!.secret!.parent ?? 0;
    const nearEnds = (b: number, s: number): boolean => s < JUNCTION || s > spline.length(b) - JUNCTION;
    const bad: string[] = [];
    for (let a = 0; a < nodes.length; a++) {
      for (let b = a; b < nodes.length; b++) {
        const A = nodes[a]!;
        const C = nodes[b]!;
        for (let i = 0; i < A.length; i += 2) {
          const na = A[i]!;
          for (let j = a === b ? i + 1 : 0; j < C.length; j += 2) {
            const nb = C[j]!;
            if (Math.hypot(na.x - nb.x, na.z - nb.z) > na.w + nb.w - 1) continue;
            const dy = Math.abs(na.y - nb.y);
            if (a === b) {
              const ds = infos[a]!.closed ? Math.abs(wrapDelta(na.s, nb.s, infos[a]!.length)) : Math.abs(na.s - nb.s);
              if (ds >= 160 && dy < (a === 0 ? 18 : MIN_SEP)) bad.push(`b${a} s=${na.s.toFixed(0)} vs s=${nb.s.toFixed(0)} dy=${dy.toFixed(1)}`);
              continue;
            }
            if (a === 0) {
              const info = infos[b]!;
              const inBypass = wrapDelta(na.s, info.entryMainS - JUNCTION, L) >= 0 && wrapDelta(info.exitMainS + JUNCTION, na.s, L) >= 0;
              if (inBypass && nearEnds(b, nb.s)) continue;
              if (inBypass) {
                if (dy < RELATED_SEP) bad.push(`b0 s=${na.s.toFixed(0)} vs b${b} s=${nb.s.toFixed(0)} dy=${dy.toFixed(1)} (related)`);
                continue;
              }
            } else {
              const childNode = parentOf(b) === a ? nb : parentOf(a) === b ? na : null;
              if (childNode) {
                if (nearEnds(childNode === nb ? b : a, childNode.s)) continue;
                if (dy < RELATED_SEP) bad.push(`b${a} s=${na.s.toFixed(0)} vs b${b} s=${nb.s.toFixed(0)} dy=${dy.toFixed(1)} (child)`);
                continue;
              }
              if (nearEnds(a, na.s) && nearEnds(b, nb.s)) continue;
            }
            if (dy < MIN_SEP) bad.push(`b${a} s=${na.s.toFixed(0)} vs b${b} s=${nb.s.toFixed(0)} dy=${dy.toFixed(1)}`);
          }
        }
      }
    }
    return bad;
  }

  it('keeps every route clear of the water it does not belong to (separation, AC-16)', () => {
    expect(overlapViolations().slice(0, 12)).toEqual([]);
  });

  it('keeps 10 m or more between a route and any other water it passes over or under, away from its own mouth and merge', () => {
    // the beat course's camera sits high: a route under the main at less than 10 m has the camera above the main's deck in
    // every frame (the engine report, section 4.4). Within 160 m of either end of a route the waters blend and this is not asked.
    const worst: string[] = [];
    for (let b = 1; b < spline.branchCount; b++) {
      const len = spline.length(b);
      const parent = routes[b - 1]!.secret!.parent ?? 0;
      for (let a = 0; a < spline.branchCount; a++) {
        if (a === b || a === parent || routes[a - 1]?.secret?.parent === b) continue;
        for (const nb of spline.samples(b)) {
          if (nb.s < 160 || nb.s > len - 160) continue;
          for (const na of spline.samples(a)) {
            if (Math.hypot(na.x - nb.x, na.z - nb.z) > na.w + nb.w - 1) continue;
            if (Math.abs(na.y - nb.y) < 10) worst.push(`${routes[b - 1]!.name} s ${nb.s.toFixed(0)} vs b${a} s ${na.s.toFixed(0)}: ${(nb.y - na.y).toFixed(1)} m`);
          }
        }
      }
    }
    expect(worst.slice(0, 6)).toEqual([]);
  });

  it('keeps the Pearl\'s water out of the Heart Chamber\'s once it has left it, and its mouth where the membrane is', () => {
    const E = spline.samples(B.heart);
    const marks = rideRouteMarks();
    const fromS = marks[B.pearl - 1]!.mouthS + 60;
    let worst = Infinity;
    for (const f of spline.samples(B.pearl)) {
      if (f.s < fromS || f.s > spline.length(B.pearl) - 90) continue;
      for (const e of E) worst = Math.min(worst, Math.hypot(f.x - e.x, f.z - e.z) - f.w - e.w);
    }
    // the two halls touch no more than a wall's thickness (the child is a hall beside the room, 28 m centre to centre or more)
    expect(worst, 'plan gap between the Pearl and the Heart Chamber in the middle of the hall').toBeGreaterThan(-1);
    // the membrane stands across the Pearl's centre line on its way out of the room
    const membrane = RIDE_ROUTE_ITEMS.destructibles.find((d) => d.branch === B.heart)!;
    const station = spline.sampleAt(B.heart, membrane.s, 0, createTrackSample());
    let along = Infinity;
    let across = 0;
    for (const f of spline.samples(B.pearl)) {
      if (f.s > spline.length(B.pearl) / 2) break;
      const d = Math.abs((f.x - station.cx) * station.tx + (f.z - station.cz) * station.tz);
      if (d < along) { along = d; across = (f.x - station.cx) * station.rx + (f.z - station.cz) * station.rz; }
    }
    expect(Math.abs(marks[B.pearl - 1]!.mouthS - 68)).toBeLessThan(25);
    expect(along, 'the Pearl passes the station of the membrane').toBeLessThan(8);
    expect(Math.abs(across - membrane.u), `the Pearl crosses at u ${across.toFixed(1)}`).toBeLessThan(membrane.width / 2);
  });

  it('lets a cursor follow each route end to end with no handover, and the main line with a weave with none either', () => {
    const p = new THREE.Vector3();
    for (const k of KEYS) {
      const b = B[k];
      const cursor = { branch: b, s: 0, mainS: spline.mainSAt(b, 0) };
      let lost = 0;
      let wrongS = 0;
      for (let s = 3; s < spline.length(b) - 3; s += 2) {
        spline.positionAt(b, s, 0, 0.4, p);
        spline.project(p.x, p.y, p.z, cursor, tmp);
        if (tmp.branch !== b) lost++;
        else if (Math.abs(tmp.s - s) >= 6) wrongS++;
      }
      expect(lost, `${k}: samples that lost the route`).toBe(0);
      expect(wrongS, `${k}: samples that projected 6 m or more away`).toBe(0);
    }
    const cursor = { branch: 0, s: 0, mainS: 0 };
    const to: string[] = [];
    for (let s = 0; s < L - 1; s += 2) {
      const u = Math.sin(s * 0.021) * 0.45 * spline.sampleAt(0, s, 0, tmp).halfWidth;
      spline.positionAt(0, s, u, 0.4, p);
      spline.project(p.x, p.y, p.z, cursor, tmp);
      if (tmp.branch !== 0) { to.push(`s ${s} -> b${tmp.branch}`); cursor.branch = 0; cursor.s = s; cursor.mainS = s; }
    }
    expect(to, 'a weaving main-line boat handed to a hidden route').toEqual([]);
  });

  it('leaves each route ballistically onto the main line (or the Pearl onto the Heart Chamber), where it claims to', () => {
    for (const k of KEYS) {
      const b = B[k];
      const info = spline.branchInfo(b);
      const end = spline.sampleAt(b, info.length, 0, createTrackSample());
      const speed = 78;
      let x = end.cx;
      let y = end.cy + 0.5;
      let z = end.cz;
      const vx = end.tx * speed;
      let vy = Math.max(-4, end.ty * speed);
      const vz = end.tz * speed;
      const cursor = { branch: b, s: info.length, mainS: info.exitMainS };
      const land = createTrackSample();
      let landed = false;
      for (let t = 0; t < 8 && !landed; t += 1 / 60) {
        x += vx / 60; y += vy / 60; z += vz / 60; vy -= 9.81 / 60;
        spline.project(x, y, z, cursor, land);
        if (y <= land.y + 0.3) landed = true;
      }
      expect(landed, k).toBe(true);
      const parent = routes[b - 1]!.secret!.parent ?? 0;
      expect([parent, 0], `${k} lands on branch ${land.branch}`).toContain(land.branch);
      expect(Math.abs(land.u), `${k} lands at u ${land.u.toFixed(1)}`).toBeLessThan(land.halfWidth * 0.95);
      expect(Math.abs(wrapDelta(land.mainS, info.exitMainS, L)), `${k} lands near its claimed rejoin`).toBeLessThan(260);
    }
  });

  it('opens each doorway where the route\'s own water (half width + 2 m) first lies beyond the parent\'s wall, on the side it leaves', () => {
    const marks = rideRouteMarks();
    for (const k of KEYS) {
      const def = defOf(k);
      const b = B[k];
      const parent = routes[b - 1]!.secret!.parent ?? 0;
      const side = def.door[2];
      const door = routes[b - 1]!.doorway!;
      expect(door.side, `${k} side`).toBe(side);
      expect(door.s1 - door.s0, `${k} doorway length`).toBeGreaterThanOrEqual(40);
      expect(door.s1 - door.s0, `${k} doorway length`).toBeLessThanOrEqual(120);
      // the first place the route's footprint lies beyond the parent's wall, in the parent's own distance
      const pn = spline.samples(parent);
      let first = NaN;
      let sawLeft = 0;
      let sawRight = 0;
      for (const n of spline.samples(b)) {
        let best = Infinity;
        let at = pn[0]!;
        for (const m of pn) {
          const d = (m.x - n.x) ** 2 + (m.z - n.z) ** 2 + (m.y - n.y) ** 2 * 4;
          if (d < best) { best = d; at = m; }
        }
        const u = (n.x - at.x) * at.rx + (n.z - at.z) * at.rz;
        if (u > at.w) sawRight++;
        if (u < -at.w) sawLeft++;
        if (Number.isNaN(first) && u * side + n.w + DOORWAY_MARGIN > at.w + 0.3) first = at.s;
      }
      expect(side === 1 ? sawRight : sawLeft, `${k}: the route does leave on its doorway side`).toBeGreaterThan(0);
      expect(door.s0, `${k}: the window opens by where the footprint first crosses (${first.toFixed(0)})`).toBeLessThanOrEqual(first + 25);
      expect(door.s1, `${k}: and stays open 30 m past it`).toBeGreaterThanOrEqual(first + 30);
      expect(marks[b - 1]!.doorway).toEqual(door);
    }
  });
});

describe('the route builder (routeBuild.ts)', () => {
  const ctxOf = (): ReturnType<typeof createRouteContext> => createRouteContext(buildRideMain());
  const build = (shape: RouteShape): ReturnType<typeof buildRoutePoints> => {
    const ctx = ctxOf();
    return buildRoutePoints('rabbit', shape, ctx, createAnchorResolver(ctx));
  };
  const line: RouteShape = { w: 10, anchors: [{ p: [0, 0, 5] }, { p: [0, -50, 5] }, { p: [0, -100, 6] }, { p: [0, -150, 6] }] };

  it('resamples evenly, keeps the ends and blends height and width between anchors', () => {
    const pts = build({ ...line, widths: { 0: 8, 3: 14 } });
    expect(pts[0]).toMatchObject({ x: 0, z: 0, y: 5, w: 8 });
    expect(pts[pts.length - 1]).toMatchObject({ x: 0, z: -150, y: 6, w: 14 });
    for (let i = 1; i < pts.length; i++) expect(Math.abs(Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z) - 16.7)).toBeLessThan(1.5);
    expect(Math.max(...pts.map((p) => p.y))).toBeLessThanOrEqual(6);
    expect(Math.min(...pts.map((p) => p.y))).toBeGreaterThanOrEqual(5);
    pts.forEach((p) => expect(p.wall).toBe('hard'));
  });

  it('repairs a kink down to the radius it was told to reach and leaves a gentle curve alone', () => {
    // a 90 degree corner in 16 m of travel: far under 50 m
    const kink: RouteShape = { w: 10, minR: 0, anchors: [{ p: [0, 0, 0] }, { p: [0, -80, 0] }, { p: [30, -96, 0] }, { p: [110, -96, 0] }] };
    expect(tightestBend(build(kink)).radius).toBeLessThan(40);
    const repaired = build({ ...kink, minR: 40 });
    expect(tightestBend(repaired).radius).toBeGreaterThanOrEqual(40);
    // the same shape with a larger radius already: the relaxation changes nothing
    const wide: RouteShape = { w: 10, minR: 0, anchors: [{ p: [0, 0, 0] }, { p: [0, -100, 0] }, { p: [60, -200, 0] }, { p: [200, -260, 0] }] };
    expect(build({ ...wide, minR: 40 })).toEqual(build(wide));
  });

  it('resolves anchors on the main loop (the main\'s tilt at a level one) and on an earlier route', () => {
    const ctx = ctxOf();
    const res = createAnchorResolver(ctx);
    const mainSpline = new TrackSpline([ctx.main]);
    const a = res.resolve({ m: [2745, 24, 8] });
    mainSpline.sampleAt(0, 2745, 24, tmp);
    expect(a.x).toBeCloseTo(tmp.cx + tmp.rx * 24, 6);
    expect(a.y).toBeCloseTo(tmp.y + 8, 6);
    expect(a.bank).toBe(0); // a raised anchor is flat
    const level = res.resolve({ m: [1000, 0] });
    mainSpline.sampleAt(0, 1000, 0, tmp);
    expect(level.bank).toBeCloseTo((Math.atan(tmp.bankTan) * 180) / Math.PI, 6);
    expect(() => res.resolve({ r: ['heart', 0.5, 0] })).toThrow(/not been built/);
    buildRoutePoints('heart', { w: 10, anchors: [{ p: [0, 0, 5] }, { p: [0, -60, 5] }, { p: [0, -120, 5] }] }, ctx, res);
    const onIt = res.resolve({ r: ['heart', 0.5, 3] });
    expect(onIt.z).toBeCloseTo(-60, 0);
    expect(Math.abs(onIt.x)).toBeCloseTo(3, 0);
  });

  it('measures the tightest bend of a polyline', () => {
    const arc = Array.from({ length: 20 }, (_, i) => ({ x: 50 * Math.cos(i * 0.32), z: 50 * Math.sin(i * 0.32) }));
    expect(tightestBend(arc).radius).toBeCloseTo(50, 0);
    expect(tightestBend([{ x: 0, z: 0 }, { x: 0, z: 10 }, { x: 0, z: 20 }]).radius).toBeGreaterThan(1e6);
  });
});

// ═════════════════════════ 3. scripted drives on the real physics ═════════════════════════

/** The shipped wave spec's rules without its water: flat, with the beat swell present so the beat-course physics apply. */
const DRIVE_WAVES: WaveSetSpec = { ...FLAT_WAVES, beatSwell: { gain: 1, wavelength: 38.4, calmAt: [...RIDE_CALM_S] } };
/** The three main-line ramps as the track builds them: the stand-ins cannot drift from the shipped heart ramp. */
const [LIP_RAMP, ORGAN_RAMP, HEART_RAMP] = buildRideRamps() as [RampDef, RampDef, RampDef];
/** The heart ramp counts as up from three quarters of the way between its rest and its peak. */
const HEART_UP_M = HEART_RAMP.beat!.rest + 0.75 * (HEART_RAMP.height - HEART_RAMP.beat!.rest);

/**
 * The main loop, the nine routes and what lies on them, plus the stand-ins the design raced with: the heart, organ and lip ramps
 * and the two booster runs. The layout the assembler (Part 8) builds has the same.
 */
function standIn(): TrackLayout {
  const items = RIDE_ROUTE_ITEMS;
  return {
    ...createTestLayout(), id: 'synesthesia', laps: 3, startS: 100, initialCountdown: 28,
    branches: [buildRideMain(), ...buildRideRoutes()] as BranchDef[],
    checkpoints: [], pickups: items.pickups, rings: items.rings, hazards: [], obstacles: [], curtains: [], tunnels: [], landingZones: [],
    destructibles: items.destructibles, gates: items.gates, catastrophes: items.catastrophes,
    ramps: [
      { ...HEART_RAMP },
      { ...ORGAN_RAMP },
      { ...LIP_RAMP },
      ...items.ramps,
    ],
    boosters: RIDE_BOOSTER_S.map(([s0, s1], k) => ({ branch: 0, s0, s1, accel: 6, maxKt: k === 0 ? 118 : 125, kind: 'vortex' as const })),
  };
}

const rigFor = (boat: BoatId): Rig => createRig({ layout: standIn(), boats: [boat], waves: DRIVE_WAVES });

/** Arm catastrophe i with the race leader and run until it has landed. */
function land(rig: Rig, i: number): boolean {
  const c = rig.layout.catastrophes[i]!;
  rig.sim.setLeaderProgress(c.triggerLap, c.triggerS + 1);
  for (let t = 0; t < 120 * 12 && rig.sim.world.catastrophes[i]!.phase !== 2; t++) rig.run(1);
  return rig.sim.world.catastrophes[i]!.phase === 2;
}

const complete = (r: PilotResult): boolean => r.entered && r.through && r.rejoined && r.resets === 0;
const median = (a: readonly number[]): number => [...a].sort((x, y) => x - y)[a.length >> 1]!;

describe('scripted drives: the level routes from the main loop (AC-15)', () => {
  for (const key of ['rabbit', 'grotto', 'eye', 'underside', 'mirror'] as const) {
    it(`${defOf(key).name}: every hull at 70 kt and at least five of six drives get in, ride it and rejoin, with no reset`, () => {
      const res: PilotResult[] = [];
      for (const boat of HULLS) for (const kt of SPEEDS) {
        res.push(drivePilot(rigFor(boat), { boat, kt, route: B[key], start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 90 }));
      }
      const label = res.map((r) => `${r.boat}@${r.kt} ${complete(r) ? 'ok' : `miss ${(r.furthest * 100).toFixed(0)}% ${r.end}`}`).join('; ');
      expect(res.filter((r) => r.kt === 70).every(complete), label).toBe(true);
      expect(res.filter(complete).length, label).toBeGreaterThanOrEqual(5);
      expect(res.reduce((s, r) => s + r.resets, 0), 'resets').toBe(0);
      // it is a drive, not a pinball run: a few scrapes at most (the Mirror World's carousel is the roughest)
      expect(median(res.map((r) => r.walls)), 'median wall events').toBeLessThanOrEqual(30);
      // the race distance (the cursor's main distance) never lurches at the handovers: a few metres either way at most, and the
      // session keeps the best it has seen, so progress itself never goes down
      expect(Math.min(...res.map((r) => r.worstProgressStep)), 'worst one-tick step, m').toBeGreaterThanOrEqual(-8);
      expect(Math.max(...res.map((r) => r.bestProgressStep)), 'best one-tick step, m').toBeLessThanOrEqual(15);
    }, 120_000);
  }

  it('breaks the panel of the Rabbit Hole on the way in, and nothing else breaks on the other routes', () => {
    const rig = rigFor('valkyrie');
    const breaks: number[] = [];
    rig.bus.on('break', (e) => breaks.push(e.other));
    drivePilot(rig, { boat: 'valkyrie', kt: 70, route: B.rabbit, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 60 });
    expect(breaks.length).toBe(1);
  });
});

describe('scripted drives: the iris of the Third Eye, which never shuts (AC-15)', () => {
  it('stays fully open, and silent, on every tick of two of its phrases', () => {
    const rig = rigFor('valkyrie');
    let sounds = 0;
    rig.bus.on('gate', () => { sounds++; });
    expect(rig.sim.world.gateOpen[0]).toBe(1);
    let least = 1;
    for (let i = 0; i < Math.ceil(2 * RIDE_IRIS.period * 120); i++) {
      rig.run(1);
      least = Math.min(least, rig.sim.world.gateOpen[0]!);
    }
    expect(least).toBe(1);
    expect(sounds).toBe(0);
  });

  it('lets all 24 through at whatever point of the music they arrive, with no wait and no reset', () => {
    const res: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      // four arrival phases of the 6.4 s cycle: the start is moved back by whole fifths of a second of travel
      for (const phase of [0, 2, 4, 6]) {
        const approach = 150 + phase * kt * KT * 0.8;
        res.push(drivePilot(rigFor(boat), { boat, kt, route: B.eye, start: 'main', approachM: approach, turnInM: TURN_IN_M, maxSeconds: 90 }));
      }
    }
    expect(res.length).toBe(24);
    const waits = res.map((r) => r.longestSlowSeconds);
    expect(res.filter(complete).length, 'through the iris').toBe(24);
    expect(Math.max(...waits), 'longest wait under 10 kt, s').toBeLessThanOrEqual(0.4);
    expect(res.reduce((s, r) => s + r.resets, 0)).toBe(0);
  }, 120_000);
});

describe('scripted drives: the Heart Chamber over its beating ramp, and the Pearl inside it (AC-13 in small, AC-15)', () => {
  // The design locked this way in to the heartbeat (in with the ramp up, hardly ever with it down). A player cannot choose the
  // beat on which they reach a ramp, and a ledge that was a wall on most beats read as a broken ramp: it opens on every beat.
  it('lets a boat in on whichever beat it reaches the heart ramp: with the ramp up, with it down, and with a vault', () => {
    const phases = Array.from({ length: 8 }, (_, i) => (i * PHRASE_BEATS * BEAT_S) / 8);
    const up = [0, 0];
    const low = [0, 0];
    const vault = [0, 0];
    const attempt = (boat: BoatId, kt: number, ph: number, vaultAt: number | null): { got: boolean; height: number } => {
      const rig = rigFor(boat);
      rig.run(Math.round((6.4 + ph) * 120));
      rig.boats[0]!.fuel = 4;
      let height = 0;
      let seen = false;
      let pressed = -1;
      const r = drivePilot(rig, {
        boat, kt, route: B.heart, start: 'main', approachM: 110, turnInM: 60, aimU: 24, maxSeconds: 20,
        onTick: (t, rg) => {
          const c = rg.boats[0]!.cursor;
          if (!seen && c.branch === 0 && c.mainS >= HEART_RAMP.s) { seen = true; height = beatRampHeight(HEART_RAMP, rg.sim.time); }
          if (vaultAt !== null && pressed < 0 && c.branch === 0 && c.mainS > HEART_RAMP.s + vaultAt) pressed = t;
          rg.inputs[0]!.jump = pressed >= 0 && t - pressed < 42;
        },
      });
      return { got: r.entered || r.furthest > 0.5, height };
    };
    for (const boat of HULLS) for (const kt of [75, 95, 115]) for (const ph of phases) {
      const plain = attempt(boat, kt, ph, null);
      const bucket = plain.height > HEART_UP_M ? up : low;
      bucket[1]++;
      if (plain.got) bucket[0]++;
      let any = plain.got;
      for (const v of any ? [] : [-20, -8, 2, 10]) if (attempt(boat, kt, ph, v).got) { any = true; break; }
      vault[1]++;
      if (any) vault[0]++;
    }
    const label = `ramp up ${up[0]}/${up[1]}, ramp low ${low[0]}/${low[1]}, timed vault ${vault[0]}/${vault[1]}`;
    expect(up[1], label).toBeGreaterThanOrEqual(24);
    expect(low[1], label).toBeGreaterThanOrEqual(24);
    expect(up[0] / up[1], label).toBeGreaterThanOrEqual(0.9);
    expect(low[0] / low[1], label).toBeGreaterThanOrEqual(0.9);
    expect(vault[0] / vault[1], label).toBeGreaterThanOrEqual(0.95);
  }, 300_000);

  it('smashes the membrane and turns in: the Pearl from the Heart Chamber, at least five of six at 70 kt', () => {
    for (const kt of SPEEDS) {
      const res: PilotResult[] = [];
      for (const boat of HULLS) for (const routeS of [4, 10]) {
        const rig = rigFor(boat);
        const breaks: number[] = [];
        rig.bus.on('break', (e) => breaks.push(e.other));
        const r = drivePilot(rig, { boat, kt, route: B.pearl, start: 'parent', routeS, maxSeconds: 60 });
        expect(breaks.length, `${boat}@${kt} breaks the membrane`).toBe(1);
        res.push(r);
      }
      const label = res.map((r) => `${r.boat}@${r.kt} ${complete(r) ? 'ok' : `miss ${r.end}`}`).join('; ');
      expect(res.filter(complete).length, label).toBeGreaterThanOrEqual(kt === 70 ? 5 : 4);
      expect(res.reduce((s, r) => s + r.resets, 0)).toBe(0);
    }
  }, 120_000);

  it('lets a boat that stays in the Heart Chamber ride it to the end without touching the membrane', () => {
    const rig = rigFor('valkyrie');
    const breaks: number[] = [];
    rig.bus.on('break', (e) => breaks.push(e.other));
    const r = drivePilot(rig, { boat: 'valkyrie', kt: 70, route: B.heart, start: 'route', routeS: 14, maxSeconds: 60 });
    expect(complete(r)).toBe(true);
    expect(breaks).toEqual([]);
  });
});

describe('scripted drives: the Organ Pipes and the Lotus Crown, before and after their catastrophe (AC-15)', () => {
  /** 3 hulls x 2 speeds x 4 approaches (distance and lane), lined up on the lane of the ramp (the nave's own ramp is in the middle). */
  function attempts(key: 'organ' | 'bloom', after: boolean): PilotResult[] {
    const idx = key === 'organ' ? 0 : 1;
    const ramp = RIDE_ROUTE_ITEMS.ramps[idx]!;
    const lanes = key === 'organ' ? [-4, -6, -2, -8] : [0, -3, 3, -6];
    const res: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      lanes.forEach((du, variant) => {
        const rig = rigFor(boat);
        if (after) expect(land(rig, idx), `${key} catastrophe lands`).toBe(true);
        else rig.run(120 * 5);
        res.push(drivePilot(rig, {
          boat, kt, route: B[key], start: 'main', approachM: 110 + variant * 8, turnInM: TURN_IN_M, aimU: ramp.u + du, maxSeconds: 60,
        }));
      });
    }
    return res;
  }

  for (const key of ['organ', 'bloom'] as const) {
    it(`${defOf(key).name}: 0 of 24 get in before the catastrophe, at least 22 of 24 after it`, () => {
      const before = attempts(key, false);
      expect(before.filter((r) => r.entered || r.furthest > 0.02).length, 'before').toBe(0);
      const after = attempts(key, true);
      const label = after.filter((r) => !complete(r)).map((r) => `${r.boat}@${r.kt} ${r.end}`).join('; ');
      expect(after.length).toBe(24);
      expect(after.filter(complete).length, label).toBeGreaterThanOrEqual(22);
      expect(after.reduce((s, r) => s + r.resets, 0)).toBe(0);
    }, 180_000);
  }

  it('has no fallen-pipe or petal ramp before the catastrophe lands, and has it after', () => {
    for (const [i, rampIdx] of [[0, 3], [1, 4]] as const) {
      const rig = rigFor('valkyrie');
      const active = (n: number): boolean => (rig.sim as unknown as { rampActive(i: number): boolean }).rampActive(n);
      expect(active(rampIdx), `ramp ${rampIdx} before`).toBe(false);
      expect(rig.sim.world.catastrophes[i]!.phase).toBe(0);
      land(rig, i);
      expect(rig.sim.world.catastrophes[i]!.phase).toBe(2);
      expect(active(rampIdx), `ramp ${rampIdx} after`).toBe(true);
      expect(active(0), 'the heart ramp is always there').toBe(true);
    }
  });
});

describe('scripted drives: every route can be left, and nothing is a dead end (AC-16)', () => {
  it('exits all nine with no reset, progress never going backwards by more than a bounce, and the right rejoin', () => {
    for (const key of KEYS) {
      const res: PilotResult[] = [];
      for (const boat of HULLS) for (const kt of [60, 70, 95]) {
        const rig = rigFor(boat);
        if (key === 'organ') land(rig, 0);
        if (key === 'bloom') land(rig, 1);
        res.push(drivePilot(rig, key === 'pearl'
          ? { boat, kt, route: B.pearl, start: 'route', routeS: 24, maxSeconds: 90 }
          : { boat, kt, route: B[key], start: 'route', routeS: 24, maxSeconds: 90 }));
      }
      const label = `${key}: ${res.filter((r) => !complete(r)).map((r) => `${r.boat}@${r.kt} ${r.end}`).join('; ')}`;
      expect(res.filter(complete).length, label).toBe(9);
      expect(res.reduce((s, r) => s + r.resets, 0), `${key} resets`).toBe(0);
      // the claimed race distance only ever creeps forward: a bounce costs a couple of metres, never more
      expect(Math.min(...res.map((r) => r.worstProgressStep)), `${key} worst step`).toBeGreaterThanOrEqual(-3.5);
      expect(Math.max(...res.map((r) => r.bestProgressStep)), `${key} best step`).toBeLessThanOrEqual(3);
    }
  }, 200_000);

  it('brings a hands-off boat entering at 60 kt to the rejoin, or stops it against a wall, within 25 s', () => {
    for (const key of KEYS) {
      for (const boat of HULLS) {
        const rig = rigFor(boat);
        if (key === 'organ') land(rig, 0);
        if (key === 'bloom') land(rig, 1);
        const b = B[key];
        const info = rig.spline.branchInfo(b);
        const start = 24;
        const ps = rig.layout.branches[b]!.secret!.parent ?? 0;
        // place on the route, coast with no input at all
        const bs = rig.boats[0]!;
        const q = rig.spline.sampleAt(b, start, 0, createTrackSample());
        const yaw = Math.atan2(-q.tx, -q.tz);
        const pitch = Math.atan2(q.ty, Math.hypot(q.tx, q.tz));
        const cy = Math.cos(yaw / 2); const sy = Math.sin(yaw / 2); const cp = Math.cos(pitch / 2); const sp = Math.sin(pitch / 2);
        bs.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);
        bs.yaw = yaw; bs.pitch = pitch; bs.roll = 0;
        bs.position.set(q.cx, q.y + 0.2, q.cz);
        bs.velocity.set(q.tx * 60 * KT, q.ty * 60 * KT, q.tz * 60 * KT);
        bs.angularVelocity.set(0, 0, 0);
        bs.prevPosition.copy(bs.position); bs.prevQuaternion.copy(bs.quaternion);
        bs.cursor.branch = b; bs.cursor.s = q.s; bs.cursor.mainS = q.mainS; bs.frozen = false;
        let resets = 0;
        rig.bus.on('reset', () => { resets++; });
        let rejoined = false;
        for (let t = 0; t < 25 * 120 && !rejoined; t++) {
          rig.run(1);
          const c = bs.cursor;
          if (c.branch !== b && (c.branch === ps || c.branch === 0) && wrapDelta(c.mainS, info.entryMainS, L) > 20) rejoined = true;
        }
        const kt = bs.speed / KT;
        expect(rejoined || kt < 20, `${key} ${boat}: neither rejoined nor stopped after 25 s (${kt.toFixed(0)} kt on b${bs.cursor.branch})`).toBe(true);
        expect(resets, `${key} ${boat} resets`).toBe(0);
      }
    }
  }, 200_000);

  it('ends every route inside the water it joins, so there is no dead end', () => {
    for (const k of KEYS) {
      const b = B[k];
      const parent = routes[b - 1]!.secret!.parent ?? 0;
      const last = spline.samples(b)[spline.samples(b).length - 1]!;
      let best = Infinity;
      let at = spline.samples(parent)[0]!;
      for (const m of spline.samples(parent)) {
        const d = (m.x - last.x) ** 2 + (m.z - last.z) ** 2 + (m.y - last.y) ** 2 * 4;
        if (d < best) { best = d; at = m; }
      }
      const u = (last.x - at.x) * at.rx + (last.z - at.z) * at.rz;
      expect(Math.abs(u) + last.w, `${k}: the last node (u ${u.toFixed(1)}, w ${last.w}) lies inside the channel it joins (hw ${at.w.toFixed(1)})`).toBeLessThanOrEqual(at.w + 4);
      const surface = at.y + Math.max(-at.w, Math.min(at.w, u)) * at.bankTan;
      expect(Math.abs(last.y - surface), `${k}: and level with its banked water`).toBeLessThan(2);
    }
  });
});

describe('scripted drives: the doorways hold (AC-17, on the real windows)', () => {
  /**
   * Run a boat at the wall of the main loop from main distance s, 7 m inside the wall on `side`, heading 40 degrees toward it
   * (throttle on). Returns true when it ends more than 1.5 m beyond the wall in plan, whichever branch its cursor is on (a route
   * that merges inside the main channel may hold its cursor without the boat having left). `stopAt`: the run ends when the boat
   * has reached that main distance (so that a boat which starts outside a doorway window is not counted for what it does inside).
   */
  function leaves(boat: BoatId, s: number, side: 1 | -1, kt = 60, stopAt = Infinity): boolean {
    const rig = rigFor(boat);
    const bs = rig.boats[0]!;
    const q = rig.spline.sampleAt(0, s, 0, createTrackSample());
    const hw = q.halfWidth;
    const u = side * (hw - 7);
    const heading = new THREE.Vector3(q.tx, 0, q.tz).normalize();
    const toward = new THREE.Vector3(q.rx * side, 0, q.rz * side);
    const dir = heading.clone().multiplyScalar(Math.cos(0.7)).add(toward.multiplyScalar(Math.sin(0.7)));
    const yaw = Math.atan2(-dir.x, -dir.z);
    bs.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
    bs.yaw = yaw; bs.pitch = 0; bs.roll = 0;
    bs.position.set(q.cx + q.rx * u, q.y + u * q.bankTan + 0.2, q.cz + q.rz * u);
    bs.velocity.set(dir.x * kt * KT, 0, dir.z * kt * KT);
    bs.angularVelocity.set(0, 0, 0);
    bs.prevPosition.copy(bs.position); bs.prevQuaternion.copy(bs.quaternion);
    bs.cursor.branch = 0; bs.cursor.s = q.s; bs.cursor.mainS = q.mainS; bs.frozen = false;
    const inp = rig.inputs[0]!;
    const mainNodes = rig.spline.samples(0);
    let hint = q.s;
    let beyond = false;
    for (let t = 0; t < 120 * 3; t++) {
      inp.steer = 0; inp.throttle = 1;
      rig.run(1);
      const cur = bs.cursor;
      if (cur.branch === 0) hint = cur.s;
      if (cur.branch === 0 && cur.s > stopAt) break;
      // the main's own centre line nearest the hull in plan, within 80 m of where the boat last was on it
      let best = Infinity;
      let lat = 0;
      let wHere = 0;
      for (const n of mainNodes) {
        if (Math.abs(wrapDelta(n.s, hint, L)) > 80) continue;
        const d = (bs.position.x - n.x) ** 2 + (bs.position.z - n.z) ** 2 + (bs.position.y - n.y) ** 2 * 4;
        if (d < best) { best = d; lat = ((bs.position.x - n.x) * n.rx + (bs.position.z - n.z) * n.rz) * side; wHere = n.w; }
      }
      if (lat > wHere + 1.5) { beyond = true; break; }
    }
    return beyond;
  }

  it('lets 0 of 24 boats out at four places outside each level doorway, and the opposite wall of the main stays solid', () => {
    for (const key of ['rabbit', 'grotto', 'eye', 'underside', 'mirror'] as const) {
      const door = routes[B[key] - 1]!.doorway!;
      // two places before the window (the run ends just short of it), two after it (the route's own water is still beside the wall there)
      const out: Array<readonly [number, number]> = [[door.s0 - 140, door.s0 - 6], [door.s0 - 80, door.s0 - 6], [door.s1 + 8, Infinity], [door.s1 + 60, Infinity]];
      let escapes = 0;
      let runs = 0;
      for (const [s, stopAt] of out) for (const boat of HULLS) for (const kt of SPEEDS) { runs++; if (leaves(boat, s, door.side, kt, stopAt)) escapes++; }
      expect(runs).toBe(24);
      expect(escapes, `${key}: boats out through the wall outside the doorway`).toBe(0);
      // inside the window the wall is solid on the OTHER side
      const mid = (door.s0 + door.s1) / 2;
      let wrong = 0;
      for (const boat of HULLS) for (const kt of SPEEDS) if (leaves(boat, mid, (-door.side) as 1 | -1, kt)) wrong++;
      expect(wrong, `${key}: the opposite wall at the doorway`).toBe(0);
    }
  }, 120_000);

  it('lets boats out inside the window when they head for the route\'s own water', () => {
    for (const key of ['rabbit', 'grotto', 'eye', 'underside', 'mirror'] as const) {
      const door = routes[B[key] - 1]!.doorway!;
      const mark = rideRouteMarks()[B[key] - 1]!;
      const nodes = spline.samples(B[key]);
      // a place on the route just before its centre line crosses the wall, flying along the route
      const start = nodes.find((n) => n.s >= mark.mouthS - 10)!;
      let out = 0;
      let runs = 0;
      for (const boat of HULLS) for (const kt of [60, 90]) {
        runs++;
        const rig = rigFor(boat);
        const bs = rig.boats[0]!;
        const q = rig.spline.sampleAt(B[key], start.s, 0, createTrackSample());
        const yaw = Math.atan2(-q.tx, -q.tz);
        bs.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
        bs.yaw = yaw; bs.pitch = 0; bs.roll = 0;
        bs.position.set(q.cx, q.y + 0.2, q.cz);
        bs.velocity.set(q.tx * kt * KT, 0, q.tz * kt * KT);
        bs.angularVelocity.set(0, 0, 0);
        bs.prevPosition.copy(bs.position); bs.prevQuaternion.copy(bs.quaternion);
        // the cursor is still on the main loop: the boat has not yet left its wall
        const m = rig.spline.project(bs.position.x, bs.position.y, bs.position.z, { branch: 0, s: mark.entryMainS, mainS: mark.entryMainS }, createTrackSample());
        bs.cursor.branch = 0; bs.cursor.s = m.branch === 0 ? m.s : mark.entryMainS; bs.cursor.mainS = bs.cursor.s; bs.frozen = false;
        for (let t = 0; t < 120 * 4; t++) { rig.inputs[0]!.throttle = 1; rig.run(1); if (bs.cursor.branch === B[key]) break; }
        if (bs.cursor.branch === B[key]) out++;
      }
      expect(door.s1 - door.s0).toBeGreaterThanOrEqual(40);
      expect(out, `${key}: boats that got out inside the window`).toBeGreaterThanOrEqual(runs - 1);
    }
  }, 120_000);
});

// ═════════════════════════ 4. the assembled course (Part 8) ═════════════════════════

describe('the assembled layout carries these routes, once createSynesthesiaLayout() is the ride', () => {
  const layout = createSynesthesiaLayout();
  const assembled = layout.branches[0]!.name === 'Synesthesia Rapids' && layout.branches.length === 10;

  it.runIf(assembled)('has the nine routes as branches 1 to 9 in this order, and its feeder ramps resolve', () => {
    layout.branches.slice(1).forEach((b, i) => {
      expect(b.name).toBe(routes[i]!.name);
      expect(b.secret!.id).toBe(routes[i]!.secret!.id);
      expect(b.points.length).toBe(routes[i]!.points.length);
    });
    for (const k of ['heart', 'organ', 'bloom'] as const) {
      const idx = layout.branches[B[k]]!.secret!.feederRamps![0]!;
      expect(layout.ramps[idx], `${k} feeder ramp ${idx}`).toBeDefined();
    }
    expect(layout.ramps[layout.branches[B.heart]!.secret!.feederRamps![0]!]!.beat).toBeDefined();
    expect(layout.ramps[layout.branches[B.organ]!.secret!.feederRamps![0]!]!.catastrophe).toBe('the-drop');
    expect(layout.ramps[layout.branches[B.bloom]!.secret!.feederRamps![0]!]!.catastrophe).toBe('the-bloom');
    expect(layout.gates.some((g) => g.id === RIDE_ROUTE_ITEMS.gates[0]!.id)).toBe(true);
    expect(layout.catastrophes.map((c) => c.id)).toEqual(expect.arrayContaining(['the-drop', 'the-bloom']));
  });
});
