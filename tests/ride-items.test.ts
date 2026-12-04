/**
 * Synesthesia Rapids as a theme-park ride: the ITEMS, the assembly and the catalogue (Part 8 of
 * docs/tracks/synesthesia-ride-design.md). What this file holds:
 *
 *   1. the main-line items of ride/items.ts (pods, rings, hazards, obstacles, destructibles and caches, ramps, boosters,
 *      curtains, tunnel, checkpoints, landing zones, pars) against the channel they stand in and the rules they must keep:
 *      inside the water, none in a landing zone, the grid, a doorway window or the tube;
 *   2. the assembled layout (layouts/synesthesia.ts): fresh data per call, the ramp order the routes rely on, feeder ramps
 *      bound to the hidden routes, the pieces that stand at a route's mouth, the two catastrophes, the SYNESTHESIA_* exports;
 *   3. event density (AC-06) on the assembled course, and the arcade clock;
 *   4. the catalogue entry and its length, par and text;
 *   5. the medals: one-lap slalom and gauntlet runs of the AI against the pars.
 *
 * Rules that the other suites hold for every course (tests/tracks-layout.test.ts) or that belong to the routes
 * (tests/ride-routes.test.ts) are not repeated; what is asserted here about a route is only what the assembly adds to it.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import { wrapDelta } from '../src/core/math';
import {
  FIXED_DT, createBoatInput, createTrackSample, type BoatId, type BoatInput, type EventMode,
} from '../src/core/types';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import {
  RIDE_ARCHES, RIDE_CACHES, RIDE_EYE, RIDE_EYE_HOOP, RIDE_MANDALAS, RIDE_RING_S, RIDE_TUBE, buildRideBoosters,
  buildRideCachePods, buildRideCheckpoints, buildRideCurtains, buildRideDestructibles, buildRideHazards,
  buildRideLandingZones, buildRideObstacles, buildRidePickups, buildRideRamps, buildRideRings, buildRideTunnels,
  rideLane, ridePars, rideMainSpline,
} from '../src/tracks/layouts/ride/items';
import { RIDE_BOOSTER_S, RIDE_CHECKPOINT_S, RIDE_LANDING_ZONE_S, RIDE_LANDMARKS, RIDE_LAP_M } from '../src/tracks/layouts/ride/landmarks';
import { RIDE_ROUTE_BRANCH } from '../src/tracks/layouts/ride/routes';
import { getTrackLayout } from '../src/tracks/layouts';
import {
  BEAT_SWELL_CALM_S, SYNESTHESIA_ARCHES, SYNESTHESIA_LANDMARKS, SYNESTHESIA_LAP_M, SYNESTHESIA_MANDALAS,
  SYNESTHESIA_MIN_CLEAR_HEIGHT, SYNESTHESIA_MONOLITHS, SYNESTHESIA_OMIT_RANGES, SYNESTHESIA_PORTALS, SYNESTHESIA_SECTORS,
  SYNESTHESIA_TUBE, SYNESTHESIA_WAVES, SYNESTHESIA_ZONES, createSynesthesiaLayout,
} from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID, TRACKS } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';

const MAIN = 0;
const main = rideMainSpline();
const L = main.mainLength;
const tmp = createTrackSample();
const hw = (s: number): number => main.sampleAt(MAIN, s, 0, tmp).halfWidth;

const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const B = RIDE_ROUTE_BRANCH;

/** What the layout rule asks of an item: its footprint inside the water with 0.4 m to spare. */
function insideChannel(what: string, s: number, u: number, footprint: number, spl = main, branch = MAIN): string | null {
  const half = spl.sampleAt(branch, s, 0, tmp).halfWidth;
  return Math.abs(u) + footprint > half - 0.4 ? `${what} s=${s} u=${u} +${footprint} > half width ${half.toFixed(1)}` : null;
}

/** Doorway windows of the assembled course: [branch they open from, s0, s1, side]. */
const WINDOWS = layout.branches.flatMap((b, i) => (b.doorway ? [{ route: i, parent: b.secret?.parent ?? 0, ...b.doorway }] : []));

// ═════════════════════════ 1. the main-line items ═════════════════════════

describe('ride items: pods', () => {
  const pods = buildRidePickups();
  const cachePods = buildRideCachePods();

  it('puts a blue pod about every 130 m, the crimsons at the ride\'s high points, and one gold: the air-only eye', () => {
    expect(pods.length).toBeGreaterThanOrEqual(38);
    expect(pods.length).toBeLessThanOrEqual(46);
    const count = (k: string): number => pods.filter((p) => p.kind === k).length;
    expect(count('blue')).toBeGreaterThanOrEqual(30);
    expect(count('crimson')).toBeGreaterThanOrEqual(5);
    expect(count('crimson') + cachePods.length, 'with the cache pods').toBeGreaterThanOrEqual(15);
    expect(count('gold')).toBe(1);
    const sorted = [...pods].sort((a, b) => a.s - b.s);
    let longest = 0;
    for (let i = 1; i < sorted.length; i++) longest = Math.max(longest, sorted[i]!.s - sorted[i - 1]!.s);
    expect(longest, 'longest stretch without a pod on the main loop').toBeLessThanOrEqual(300);
    for (const p of pods) {
      expect(p.branch).toBe(MAIN);
      expect(p.s).toBeGreaterThan(RIDE_LANDMARKS.startGrid.s);
      expect(p.s).toBeLessThan(L);
    }
  });

  it('keeps every pod inside the water', () => {
    const bad = [...pods, ...cachePods].map((p) => insideChannel(`${p.kind} pod`, p.s, p.u, 1.5)).filter((x) => x !== null);
    expect(bad).toEqual([]);
  });

  it('hangs the one gold above the superjump arc, in the eye hoop, higher than an un-vaulted flight reaches', () => {
    const gold = pods.find((p) => p.kind === 'gold')!;
    const lip = RIDE_LANDMARKS.lip.s;
    expect(gold.s).toBe(RIDE_EYE.s);
    expect(gold.h).toBe(RIDE_EYE.h);
    expect(gold.u, 'lane').toBe(RIDE_EYE.u);
    // the named landmark says where the sweep fitted the eye
    const named = RIDE_LANDMARKS.egoThirdEye;
    expect([named.s, named.u, named.h]).toEqual([RIDE_EYE.s, RIDE_EYE.u, RIDE_EYE.h]);
    expect(gold.s - lip, 'past the lip').toBeGreaterThan(60);
    expect(gold.s - lip, 'inside the landing run').toBeLessThan(320);
    expect(gold.h!, 'above the 63 m an un-vaulted flight peaks at').toBeGreaterThanOrEqual(65);
    expect(gold.h!).toBeLessThanOrEqual(90);
    // it sits in the upper half of the hoop that carries the eye
    const hoop = RIDE_MANDALAS[RIDE_EYE_HOOP]!;
    expect(gold.s).toBe(hoop.s);
    expect(gold.h! - hoop.h).toBeGreaterThan(0);
    expect(gold.h! - hoop.h).toBeLessThan(hoop.radius);
  });

  it('puts a crimson 7 m up over the flight off the organ ramp, and no other pod above the water', () => {
    const high = pods.filter((p) => (p.h ?? 0) > 1.5 && p.kind !== 'gold');
    expect(high.map((p) => p.s)).toEqual([2945]);
    expect(high[0]!.s).toBeGreaterThan(RIDE_LANDMARKS.organRamp.s + 15);
    expect(high[0]!.s).toBeLessThan(RIDE_LANDMARKS.organRamp.s + 80);
  });

  it('pays two crimson pods behind each of the five caches, past its strip and on the wall side', () => {
    expect(RIDE_CACHES.length).toBe(5);
    expect(cachePods.length).toBe(10);
    const strips = buildRideDestructibles();
    RIDE_CACHES.forEach((c, i) => {
      const strip = strips[i]!;
      const mine = cachePods.slice(i * 2, i * 2 + 2);
      expect(Math.sign(strip.u), c.id).toBe(c.side);
      for (const p of mine) {
        expect(p.kind).toBe('crimson');
        expect(p.s - strip.s, `${c.id}: behind the strip`).toBeGreaterThan(strip.depth / 2);
        expect(Math.sign(p.u), c.id).toBe(c.side);
        // not reachable from the free lane: the pickup grabs within 3.8 m sideways
        const laneEdge = Math.abs(strip.u) - strip.width / 2;
        expect(Math.abs(p.u) - laneEdge, `${c.id}: pod stands outside the free lane`).toBeGreaterThan(-4);
      }
    });
  });
});

describe('ride items: rings', () => {
  const rings = buildRideRings();

  it('has 22 ground rings and the 4 aerial rings of the superjump, in course order, after the grid', () => {
    expect(rings.length).toBe(26);
    expect(RIDE_RING_S.length).toBe(22);
    const aerial = rings.filter((r) => r.h >= 6);
    expect(aerial.length).toBe(4);
    let last = RIDE_LANDMARKS.startGrid.s - 6;
    for (const r of rings) {
      expect(r.branch).toBe(MAIN);
      expect(r.s).toBeGreaterThanOrEqual(last);
      last = r.s;
      expect(r.radius).toBeGreaterThanOrEqual(3.5);
      expect(r.radius).toBeLessThanOrEqual(8);
    }
    // 26 on the main loop, plus the one ring each route that skips main rings carries, makes the layout rule's 28-36
    expect(rings.length + 2).toBeGreaterThanOrEqual(28);
    expect(rings.length + 9).toBeLessThanOrEqual(36);
  });

  it('keeps every ring inside the water and the aerial ones on the arc, 24 m or more above it', () => {
    const bad = rings.map((r) => insideChannel('ring', r.s, r.u, r.radius)).filter((x) => x !== null);
    expect(bad).toEqual([]);
    const lip = RIDE_LANDMARKS.lip.s;
    for (const r of rings.filter((x) => x.h >= 6)) {
      expect(r.s - lip, 'past the lip').toBeGreaterThan(60);
      expect(r.s - lip).toBeLessThan(230);
      expect(r.h - r.radius, 'lowest edge of an aerial ring').toBeGreaterThanOrEqual(SYNESTHESIA_MIN_CLEAR_HEIGHT - 6);
      expect(r.u).toBe(0);
    }
    // heights climb to the third ring and ease back, as the shipped arc did
    expect(rings.slice(22).map((r) => r.h)).toEqual([25.5, 49, 58.5, 52]);
  });

  it('keeps the ground rings off the ramps, the lip and the vortex hairpin\'s tube mouth', () => {
    for (const r of rings.filter((x) => x.h < 6)) {
      for (const ramp of buildRideRamps()) expect(Math.abs(r.s - ramp.s), `ring ${r.s} vs ramp ${ramp.s}`).toBeGreaterThan(ramp.length / 2 + 8);
    }
  });
});

describe('ride items: hazards and obstacles', () => {
  const hazards = buildRideHazards();
  const obstacles = buildRideObstacles();
  const zones = buildRideLandingZones();
  const ramps = buildRideRamps();
  const startS = RIDE_LANDMARKS.startGrid.s;

  it('has 21 hazards, 7 of each kind, none in every mode', () => {
    expect(hazards.length).toBe(21);
    for (const k of ['mine', 'drum', 'debris'] as const) expect(hazards.filter((h) => h.kind === k).length, k).toBe(7);
    expect(hazards.some((h) => h.always)).toBe(false);
    expect(bad(hazards.map((h) => insideChannel('hazard', h.s, h.u, 1.5)))).toEqual([]);
  });

  it('has 15 obstacles: the legs of two arches, six columns and five rocks', () => {
    expect(obstacles.length).toBe(15);
    expect(obstacles.filter((o) => o.kind === 'pylon').length).toBe(4);
    expect(obstacles.filter((o) => o.kind === 'column').length).toBe(6);
    expect(obstacles.filter((o) => o.kind === 'rock').length).toBe(5);
    expect(bad(obstacles.map((o) => insideChannel('obstacle', o.s, o.u, o.radius)))).toEqual([]);
  });

  it('leaves the lap-start grid, the soft landing zones, the tube and the ramps clear', () => {
    const issues: string[] = [];
    for (const o of [...hazards, ...obstacles]) {
      const what = `${o.kind} s=${o.s} u=${o.u}`;
      if (o.s > startS - 40 && o.s < startS + 160) issues.push(`${what} in the grid`);
      for (const z of zones) if (o.s >= z.s0 && o.s <= z.s1) issues.push(`${what} in landing zone ${z.s0}-${z.s1}`);
      if (o.s > RIDE_TUBE.s0 - 30 && o.s < RIDE_TUBE.s1 + 30) issues.push(`${what} at the vortex tube`);
      for (const r of ramps) if (Math.abs(o.s - r.s) < r.length / 2 + 60) issues.push(`${what} within 60 m of the ramp at ${r.s}`);
    }
    expect(issues).toEqual([]);
  });

  it('stands nothing in the way of a doorway, on its own side of the water', () => {
    const issues: string[] = [];
    for (const w of WINDOWS) {
      if (w.parent !== MAIN) continue;
      for (const o of [...hazards, ...obstacles]) {
        const reach = 'radius' in o ? o.radius : 2;
        if (Math.sign(o.u) !== w.side) continue;
        if (o.s + reach < w.s0 - 4 || o.s - reach > w.s1 + 4) continue;
        issues.push(`${o.kind} s=${o.s} u=${o.u} in the doorway ${w.s0}-${w.s1} side ${w.side}`);
      }
    }
    expect(issues).toEqual([]);
  });

  it('stands each arch\'s two legs at the channel edge, as the scenery reads them', () => {
    expect(RIDE_ARCHES.length).toBe(2);
    expect(SYNESTHESIA_ARCHES.map((a) => a.id)).toEqual(RIDE_ARCHES.map((a) => a.id));
    for (const a of SYNESTHESIA_ARCHES) {
      const legs = obstacles.filter((o) => o.s === a.s && o.kind === 'pylon').map((o) => o.u).sort((x, y) => x - y);
      expect(legs, a.id).toEqual([-a.legU, a.legU]);
      expect(a.crownH).toBeGreaterThanOrEqual(SYNESTHESIA_MIN_CLEAR_HEIGHT);
      // the legs stand at the edge: no further than 2.5 m from the wall, and the arch is off the bank's steepest part
      expect(hw(a.s) - a.legU, a.id).toBeLessThan(3.2);
      expect(Math.abs(main.sampleAt(MAIN, a.s, 0, tmp).bankTan)).toBeLessThan(Math.tan(13 * (Math.PI / 180)));
    }
  });
});

describe('ride items: destructibles', () => {
  const boxes = buildRideDestructibles();

  it('has the five caches on the rails and the three plain smashables of the main loop', () => {
    expect(boxes.length).toBe(8);
    RIDE_CACHES.forEach((c, i) => {
      const b = boxes[i]!;
      expect(b.s).toBe(c.s);
      expect(b.branch).toBe(MAIN);
      // the strip hugs the wall: its outer edge is within a metre of it
      expect(hw(b.s) - (Math.abs(b.u) + b.width / 2), c.id).toBeLessThan(1.2);
      expect(hw(b.s) - (Math.abs(b.u) + b.width / 2), c.id).toBeGreaterThanOrEqual(0.4);
    });
    expect(boxes.slice(5).map((b) => b.s)).toEqual([1680, 2500, 4700]);
  });

  it('keeps every box inside the water and out of the landing-zone-free obstacles\' way', () => {
    expect(bad(boxes.map((b) => insideChannel('box', b.s, b.u, b.width / 2)))).toEqual([]);
    for (const b of boxes) {
      for (const o of buildRideObstacles()) {
        expect(Math.hypot(b.s - o.s, b.u - o.u), `box ${b.s} vs obstacle ${o.s}`).toBeGreaterThan(o.radius + b.width / 2);
      }
    }
  });

  it('closes the long quiet stretches of the lap: a smashable in each of 1500-1762, 2400-2605 and 4446-ride end', () => {
    const at = (s0: number, s1: number): boolean => boxes.some((b) => b.s > s0 && b.s < s1);
    expect(at(1500, 1762)).toBe(true);
    expect(at(2400, 2605)).toBe(true);
    expect(at(4446, L)).toBe(true);
  });
});

describe('ride items: ramps, boosters, curtains, tunnel, checkpoints, zones', () => {
  it('stands the lip, organ and heart ramps where the landmarks say, the two bass ramps in step on one beat schedule', () => {
    const [lip, organ, heart] = buildRideRamps();
    expect([heart!.s, heart!.u]).toEqual([RIDE_LANDMARKS.heartRamp.s, RIDE_LANDMARKS.heartRamp.u]);
    expect([organ!.s, organ!.u]).toEqual([RIDE_LANDMARKS.organRamp.s, RIDE_LANDMARKS.organRamp.u]);
    expect([lip!.s, lip!.u]).toEqual([RIDE_LANDMARKS.lip.s, RIDE_LANDMARKS.lip.u]);
    expect([heart!.width, heart!.length, heart!.height]).toEqual([24, 26, 4.7]);
    expect([organ!.width, organ!.length, organ!.height]).toEqual([20, 30, 4.2]);
    expect([lip!.width, lip!.length, lip!.height, lip!.kind]).toEqual([40, 32, 2.4, 'stone']);
    // the heart ramp pumps 1 m only: its ledge has to be reached on whichever beat a player arrives
    expect(heart!.beat).toEqual({ rest: 3.7, offsetBeats: 0 });
    expect(organ!.beat).toEqual({ rest: 2.4, offsetBeats: 0 });
    expect(lip!.beat).toBeUndefined();
    // the lip's far edge is at the crest, 18 m past the foot of the lip
    expect(lip!.s + lip!.length / 2 - RIDE_LANDMARKS.crest.s).toBeCloseTo(-2, 0);
    for (const r of [heart!, organ!, lip!]) expect(insideChannel('ramp', r.s, r.u, r.width / 2)).toBeNull();
    // a free lane of 12 m or more beside the heart ramp, for the main line
    expect(heart!.u - heart!.width / 2 + hw(heart!.s)).toBeGreaterThanOrEqual(12);
  });

  it('stands the two catastrophe ramps at the fallen pipe and the petal, after the main-line ones', () => {
    const [pipe, petal] = layout.ramps.slice(3);
    expect(layout.ramps.length).toBe(5);
    expect(pipe!.catastrophe).toBe('the-drop');
    expect(petal!.catastrophe).toBe('the-bloom');
    expect(Math.abs(pipe!.s - 2928)).toBeLessThanOrEqual(40);
    expect(pipe!.u).toBeLessThan(-5);
    expect(Math.abs(petal!.s - 74)).toBeLessThanOrEqual(30);
    expect(petal!.u).toBeLessThan(-5);
  });

  it('runs the two booster lifts at 118 and 125 kt, accel 6, over the lift and the corkscrew', () => {
    const boosters = buildRideBoosters();
    expect(boosters.map((b) => [b.s0, b.s1])).toEqual(RIDE_BOOSTER_S.map(([a, b]) => [a, b]));
    expect(boosters.map((b) => b.maxKt)).toEqual([118, 125]);
    for (const b of boosters) {
      expect(b.accel).toBe(6);
      expect(b.kind).toBe('vortex');
      expect(b.branch).toBe(MAIN);
    }
  });

  it('hangs the jaws, four veils, the painted falls and a mirror on the main loop, inside the water', () => {
    const curtains = buildRideCurtains();
    const style = (s: number, st: string): boolean => curtains.some((c) => c.style === st && c.s === s);
    expect(style(2605, 'jaws')).toBe(true);
    expect([1250, 1500, 3200, 3380].every((s) => style(s, 'veil'))).toBe(true);
    expect(curtains.filter((c) => c.style === 'waterfall').length).toBe(1);
    expect(curtains.filter((c) => c.style === 'mirror').length).toBe(1);
    expect(curtains.length).toBe(7);
    expect(bad(curtains.map((c) => insideChannel('curtain', c.s, c.u, c.width / 2)))).toEqual([]);
    // the falls cover the Grotto's doorway on the left, the mirror the Mirror World's on the right
    const falls = curtains.find((c) => c.style === 'waterfall')!;
    expect(falls.u).toBeLessThan(0);
    expect(falls.s).toBeGreaterThanOrEqual(RIDE_LANDMARKS.mouthGrotto.s);
    expect(falls.s).toBeLessThanOrEqual(RIDE_LANDMARKS.mouthGrotto.s1);
    const mirror = curtains.find((c) => c.style === 'mirror')!;
    expect(mirror.u).toBeGreaterThan(0);
    expect(mirror.s).toBeGreaterThanOrEqual(RIDE_LANDMARKS.mouthMirror.s);
    expect(mirror.s).toBeLessThanOrEqual(RIDE_LANDMARKS.mouthMirror.s1);
  });

  it('keeps the vortex tube where the landmarks say, with no ramp or smashable inside it', () => {
    const [t] = buildRideTunnels();
    expect(buildRideTunnels().length).toBe(1);
    expect([t!.s0, t!.s1, t!.kind]).toEqual([RIDE_TUBE.s0, RIDE_TUBE.s1, 'vortex']);
    expect(Math.abs(RIDE_TUBE.s0 - RIDE_LANDMARKS.tubeEntry.s)).toBeLessThanOrEqual(1);
    expect(Math.abs(RIDE_TUBE.s1 - RIDE_LANDMARKS.tubeExit.s)).toBeLessThanOrEqual(1);
    for (const r of buildRideRamps()) expect(r.s + r.length / 2 < t!.s0 || r.s - r.length / 2 > t!.s1).toBe(true);
    for (const b of buildRideDestructibles()) expect(b.s < t!.s0 || b.s > t!.s1).toBe(true);
    for (const o of buildRideObstacles()) expect(o.s < t!.s0 || o.s > t!.s1).toBe(true);
  });

  it('has seven checkpoints from the line, bonuses 13-14 s, and the shipped clock slack at 80 % of the slowest craft', () => {
    const cps = buildRideCheckpoints();
    expect(cps.map((c) => c.s)).toEqual([...RIDE_CHECKPOINT_S]);
    expect(cps.length).toBe(7);
    expect(cps[0]!.s).toBe(0);
    for (const c of cps) {
      expect(c.bonus).toBeGreaterThanOrEqual(13);
      expect(c.bonus).toBeLessThanOrEqual(14);
      expect(c.name.length).toBeGreaterThan(5);
    }
    expect(new Set(cps.map((c) => c.name)).size).toBe(7);
    // the same drive as tests/tracks-layout.test.ts: three laps at 105.6 kt from the grid, 28 s on the clock
    const v = 0.8 * 132 * 0.514444;
    let clock = 28;
    let at: number = RIDE_LANDMARKS.startGrid.s;
    let slack = Infinity;
    const order = [...cps].sort((a, b) => (a.s === 0 ? L : a.s) - (b.s === 0 ? L : b.s));
    for (let lap = 0; lap < 3; lap++) {
      for (const c of order) {
        let target = lap * L + (c.s === 0 ? L : c.s);
        if (lap === 0 && c.s !== 0 && c.s < RIDE_LANDMARKS.startGrid.s) target += L;
        if (target <= at) continue;
        clock -= (target - at) / v;
        slack = Math.min(slack, clock);
        clock += c.bonus;
        at = target;
      }
    }
    expect(slack).toBeGreaterThan(1.5);
    expect(slack).toBeLessThan(18);
  });

  it('declares the four soft landing zones of the plan, none of them holding an obstacle', () => {
    const zones = buildRideLandingZones();
    expect(zones.map((z) => [z.s0, z.s1])).toEqual(RIDE_LANDING_ZONE_S.map(([a, b]) => [a, b]));
    for (const z of zones) {
      expect(z.heavyFall).toBeGreaterThan(24);
      expect(z.toleranceBonusDeg).toBe(8);
      expect(z.branch).toBe(MAIN);
    }
  });
});

// ═════════════════════════ 2. the assembled layout ═════════════════════════

describe('assembled layout', () => {
  it('builds fresh data on every call and keeps the main loop first', () => {
    const other = createSynesthesiaLayout();
    expect(other).not.toBe(layout);
    expect(other.branches[0]).not.toBe(layout.branches[0]);
    expect(other.pickups[0]).not.toBe(layout.pickups[0]);
    expect(other.ramps[1]!.beat).not.toBe(layout.ramps[1]!.beat); // the organ ramp's schedule
    expect(other.checkpoints).toEqual(layout.checkpoints);
    expect(getTrackLayout('synesthesia').branches[0]!.name).toBe('Synesthesia Rapids');
    expect(layout.branches[0]!.kind).toBe('main');
    expect(layout.id).toBe('synesthesia');
    expect(layout.laps).toBe(3);
    expect(layout.startS).toBe(100);
    expect(layout.initialCountdown).toBe(28);
  });

  it('keeps the route order the omit ranges and the Mirror World portal name by index', () => {
    const named: Record<string, number> = {
      'The Rabbit Hole': B.rabbit, 'The Lava Lamp Grotto': B.grotto, 'The Third Eye': B.eye, 'The Mobius Underside': B.underside,
      'The Heart Chamber': B.heart, 'The Pearl': B.pearl, 'The Mirror World': B.mirror, 'The Organ Pipes': B.organ,
      'The Lotus Crown': B.bloom,
    };
    for (const [name, i] of Object.entries(named)) expect(layout.branches[i]!.secret?.name, `branch ${i}`).toBe(name);
    expect(layout.branches.length).toBe(10);
    for (const r of SYNESTHESIA_OMIT_RANGES) {
      expect(layout.branches[r.branch], `omit range on branch ${r.branch}`).toBeDefined();
      expect(r.s0).toBeLessThan(r.s1);
      if (r.route) expect(layout.branches[r.branch]!.secret?.id).toBeDefined();
    }
    for (const p of SYNESTHESIA_PORTALS) expect(layout.branches[p.branch]).toBeDefined();
  });

  it('orders the ramps lip, organ, heart, fallen pipe, petal, and binds each feeder ramp to its route', () => {
    expect(layout.ramps.map((r) => r.catastrophe ?? (r.beat ? 'beat' : 'static'))).toEqual(['static', 'beat', 'beat', 'the-drop', 'the-bloom']);
    expect(layout.branches[B.heart]!.secret!.feederRamps).toEqual([2]);
    expect(layout.branches[B.organ]!.secret!.feederRamps).toEqual([3]);
    expect(layout.branches[B.bloom]!.secret!.feederRamps).toEqual([4]);
    for (const k of ['rabbit', 'grotto', 'eye', 'underside', 'mirror'] as const) {
      expect(layout.branches[B[k]]!.secret!.feederRamps ?? [], k).toEqual([]);
    }
    // the ramp that feeds a route stands before its doorway and on its side
    for (const [route, ramp] of [[B.heart, 2], [B.organ, 3], [B.bloom, 4]] as const) {
      const d = layout.branches[route]!.doorway!;
      const r = layout.ramps[ramp]!;
      expect(Math.sign(r.u), `ramp ${ramp}`).toBe(d.side);
      expect(d.s0 - r.s, `ramp ${ramp}`).toBeGreaterThan(0);
      expect(d.s0 - r.s, `ramp ${ramp}`).toBeLessThan(80);
    }
    // no feeder index is 0 or 1: a test that swaps the ramps for one or two of its own must not bar the lip
    for (const b of layout.branches) for (const i of b.secret?.feederRamps ?? []) expect(i).toBeGreaterThanOrEqual(2);
    // nine hidden routes plus the air-only third eye, which is a pickup (airSecret), not a branch
    expect(layout.secretCount).toBe(10);
    expect(layout.branches.filter((b) => b.secret).length).toBe(9);
    expect(layout.recordVersion).toBe(2);
    const air = layout.airSecret!;
    expect(air.petal).toBe(9);
    expect(layout.pickups[air.pickup]).toMatchObject({ branch: 0, kind: 'gold' });
    expect(layout.pickups.filter((q) => q.branch === 0 && q.kind === 'gold').length, 'the eye is the only main-line gold').toBe(1);
  });

  it('merges the pieces that lie on the routes (routes.ts) with those of the main loop: the panel, the membrane, the pipe, the petal', () => {
    // the panel of the Rabbit Hole stands at its doorway, the membrane of the Pearl inside its parent's chamber
    const plan = (branch: number, s: number, u: number): [number, number] => {
      const q = spline.sampleAt(branch, s, u, createTrackSample());
      return [q.cx + q.rx * u, q.cz + q.rz * u];
    };
    const start = (route: number): [number, number] => plan(route, 0, 0);
    const near = (route: number, within: number): boolean => layout.destructibles.some((d) => {
      const [x, z] = plan(d.branch, d.s, d.u);
      const [sx, sz] = start(route);
      return Math.hypot(x - sx, z - sz) < within;
    });
    expect(near(B.rabbit, 60), "a box at the Rabbit Hole's mouth").toBe(true);
    expect(near(B.pearl, 60), "a box at the Pearl's mouth").toBe(true);
    // 8 on the main loop (5 caches, 3 smashables) and the two of the routes
    expect(layout.destructibles.length).toBe(10);
    expect(layout.destructibles.filter((d) => d.branch !== MAIN).length).toBe(1);
    // (that a route's own box fits its water is the shared rule of tests/tracks-layout.test.ts)
    // the routes' ramps follow the three of the main loop, each raised by its own catastrophe
    expect(layout.ramps.slice(3).map((r) => r.catastrophe)).toEqual(['the-drop', 'the-bloom']);
    // the pods and rings of the routes join the main loop's: 20 route pods and one ring each
    expect(layout.pickups.length).toBe(buildRidePickups().length + buildRideCachePods().length + 20);
    expect(layout.rings.length).toBe(buildRideRings().length + 9);
    expect(layout.rings.length).toBeGreaterThanOrEqual(28);
    expect(layout.rings.length).toBeLessThanOrEqual(36);
  });

  it('puts the second mirror inside the Mirror World, the painted falls over the Grotto and the iris across the Third Eye', () => {
    const exit = layout.curtains.find((c) => c.branch === B.mirror)!;
    expect(exit.style).toBe('mirror');
    expect(exit.s).toBeGreaterThan(spline.length(B.mirror) - 160);
    expect(exit.s).toBeLessThan(spline.length(B.mirror) - 60);
    expect(insideChannel('mirror', exit.s, exit.u, exit.width / 2, spline, B.mirror)).toBeNull();
    const iris = layout.gates.filter((g) => g.style === 'iris');
    expect(iris.length).toBe(1);
    expect(iris[0]!.branch).toBe(B.eye);
    expect(iris[0]!.period).toBeCloseTo(6.4, 6);
    expect(iris[0]!.openFraction, 'the iris never shuts').toBe(1);
    expect(iris[0]!.phaseBeats).toBeGreaterThanOrEqual(0);
    expect(insideChannel('iris', iris[0]!.s, iris[0]!.u, iris[0]!.width / 2, spline, B.eye)).toBeNull();
  });

  it('declares The Drop beside the nave on lap 2 and the bloom late on lap 2, each landing on a bar line', () => {
    expect(layout.catastrophes.map((c) => c.id)).toEqual(['the-drop', 'the-bloom']);
    const [drop, bloom] = layout.catastrophes;
    expect(drop!.kind).toBe('drop');
    expect(bloom!.kind).toBe('drop');
    expect(drop!.triggerLap).toBe(2);
    expect(drop!.triggerS).toBe(RIDE_LANDMARKS.dropTrigger.s);
    expect(bloom!.triggerLap).toBe(2);
    expect(bloom!.triggerS).toBeCloseTo(RIDE_LAP_M - 300, 0);
    for (const c of layout.catastrophes) {
      expect(c.waves.length).toBeGreaterThanOrEqual(1);
      for (const w of c.waves) {
        expect(w.amplitude).toBeGreaterThan(2);
        expect(w.speed).toBeGreaterThan(8);
        expect(w.duration).toBeGreaterThan(4);
      }
    }
    // the splash points: east of the nave, and beside the lagoon lotus (the landmark's own place)
    const d = layout.catastrophes[0]!;
    const b = layout.catastrophes[1]!;
    expect(d.x).toBeGreaterThan(300);
    expect(Math.hypot(d.x - 323.8, d.z - 328.6), 'The Drop lands 44 m east of the nave at s 2960').toBeLessThan(10);
    const lotus = main.positionAt(MAIN, RIDE_LANDMARKS.lagoonLotus.s, RIDE_LANDMARKS.lagoonLotus.u, 0, new THREE.Vector3());
    expect(Math.hypot(b.x - lotus.x, b.z - lotus.z), 'the bloom is beside the lotus').toBeLessThan(60);
  });

  it('lists rings in course order across the main loop and the routes, and keeps each pod and ring on a real branch', () => {
    let last = -Infinity;
    for (const r of layout.rings) {
      const at = spline.mainSAt(r.branch, r.s);
      expect(at, `ring branch ${r.branch} s ${r.s}`).toBeGreaterThanOrEqual(last - 6);
      last = at;
    }
    for (const list of [layout.pickups, layout.hazards, layout.obstacles, layout.destructibles, layout.rings, layout.curtains, layout.gates]) {
      for (const o of list) {
        expect(layout.branches[o.branch], 'item on a branch that exists').toBeDefined();
        expect(o.s).toBeGreaterThanOrEqual(0);
        expect(o.s).toBeLessThanOrEqual(spline.length(o.branch));
      }
    }
  });
});

// ═════════════════════════ the exports the scenery, the audio and the tests read ═════════════════════════

describe('SYNESTHESIA_* exports', () => {
  it('keeps the four zones of v0.2.0 by key and name, re-keyed to the ride (ego begins inside the vortex)', () => {
    expect(SYNESTHESIA_ZONES.map((z) => z.key)).toEqual(['melt', 'mobius', 'cathedral', 'ego']);
    expect(SYNESTHESIA_ZONES.map((z) => z.name)).toEqual([
      'THE MELTING SPILLWAY', 'THE MÖBIUS RAPIDS', 'THE KALEIDOSCOPE CATHEDRAL', 'THE EGO-DEATH SUPERJUMP',
    ]);
    expect(SYNESTHESIA_ZONES.map((z) => z.s0)).toEqual([0, 1000, 2860, 4030]);
    expect(layout.trip.zones).toEqual(SYNESTHESIA_ZONES);
    expect(layout.trip.portals.length).toBe(SYNESTHESIA_PORTALS.length);
    expect(SYNESTHESIA_ZONES[3]!.s0).toBeGreaterThan(SYNESTHESIA_TUBE.s0);
    expect(SYNESTHESIA_ZONES[3]!.s0).toBeLessThan(SYNESTHESIA_TUBE.s1);
  });

  it('keeps the portals inside their channel, the Mirror World\'s frame on its own route', () => {
    expect(SYNESTHESIA_PORTALS.length).toBe(4);
    for (const p of SYNESTHESIA_PORTALS) {
      const q = spline.sampleAt(p.branch, p.s, 0, tmp);
      expect(Math.abs(p.u) + p.radius, `portal b${p.branch} s${p.s}`).toBeLessThanOrEqual(q.halfWidth + 0.5);
    }
    expect(SYNESTHESIA_PORTALS.some((p) => p.branch === B.mirror)).toBe(true);
  });

  it('exports the lap length, the calm spots, the wave spec and the sectors of the new lap', () => {
    expect(SYNESTHESIA_LAP_M).toBe(RIDE_LAP_M);
    expect(Math.abs(L - SYNESTHESIA_LAP_M)).toBeLessThan(1);
    expect([...BEAT_SWELL_CALM_S]).toEqual([4112, 4242, 4412]);
    expect(SYNESTHESIA_WAVES.beatSwell.calmAt).toEqual([...BEAT_SWELL_CALM_S]);
    expect(TRACK_BY_ID.synesthesia.waves).toBe(SYNESTHESIA_WAVES);
    const s = SYNESTHESIA_SECTORS;
    expect([s.meltingSpillway.s0, s.mobiusRapids.s0, s.kaleidoscopeCathedral.s0, s.egoDeathSuperjump.s0]).toEqual([0, 1000, 2860, 4030]);
    expect(s.egoDeathSuperjump.s1).toBe(RIDE_LAP_M);
    for (const [name, r] of Object.entries(s)) {
      expect(r.s1, name).toBeGreaterThanOrEqual(r.s0);
      expect(r.s1, name).toBeLessThanOrEqual(RIDE_LAP_M);
    }
    expect(s.aisleApron.s1 - s.aisleApron.s0, 'no wall is open, so no edge needs an apron').toBe(0);
    expect(SYNESTHESIA_MONOLITHS.s0).toBe(RIDE_LANDMARKS.monoliths.s);
    expect(SYNESTHESIA_TUBE.s0).toBe(RIDE_LANDMARKS.tubeEntry.s);
  });

  it('puts the mandalas past the lip by the shipped offsets and gives every landmark a branch that exists', () => {
    expect(SYNESTHESIA_MANDALAS.map((m) => m.s - RIDE_LANDMARKS.lip.s)).toEqual([56, 106, 156, 206]);
    expect(SYNESTHESIA_MANDALAS.map((m) => m.h)).toEqual([17, 43, 58, 52]);
    for (const [name, mark] of Object.entries(SYNESTHESIA_LANDMARKS)) {
      expect(layout.branches[mark.branch], name).toBeDefined();
      expect(mark.s, name).toBeLessThanOrEqual(spline.length(mark.branch));
      expect(mark.note.length, name).toBeGreaterThan(5);
    }
    // the names the scenery has always read
    for (const k of ['egoLip', 'roseWindow', 'dropSpeakers', 'startGantry', 'lotusArchB', 'organRamp', 'vortexMouth', 'splashdown']) {
      expect(SYNESTHESIA_LANDMARKS[k], k).toBeDefined();
    }
    expect(SYNESTHESIA_LANDMARKS.egoLip!.s).toBe(RIDE_LANDMARKS.lip.s);
  });

  it('omits the terrain exactly over what floats: everything 20 m over the sea is covered, nothing under 8 m is', () => {
    const omitted = (branch: number, s: number): boolean => SYNESTHESIA_OMIT_RANGES.some((r) => r.branch === branch && s >= r.s0 && s <= r.s1);
    const uncovered: string[] = [];
    const wrongly: string[] = [];
    for (let b = 0; b < spline.branchCount; b++) {
      for (let s = 5; s < spline.length(b); s += 7) {
        const q = spline.sampleAt(b, s, 0, tmp);
        if (q.cy > 20 && !omitted(b, s)) uncovered.push(`b${b} s${s} y${q.cy.toFixed(0)}`);
        if (q.cy < 8 && omitted(b, s)) wrongly.push(`b${b} s${s} y${q.cy.toFixed(0)}`);
      }
    }
    expect(uncovered.slice(0, 8)).toEqual([]);
    expect(wrongly.slice(0, 8)).toEqual([]);
  });
});

// ═════════════════════════ 3. event density on the assembled course ═════════════════════════

describe('AC-06 event density with every item in place', () => {
  const STEP = 2;
  const N = Math.floor(L / STEP);
  const wrapAngle = (d: number): number => { let a = d; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

  function geometryEvents(): number[] {
    const q = createTrackSample();
    const a = createTrackSample();
    const b = createTrackSample();
    const heading: number[] = [];
    for (let i = 0; i < N; i++) { spline.sampleAt(MAIN, i * STEP, 0, q); heading.push(Math.atan2(q.tx, q.tz)); }
    const kappa = heading.map((_, i) => wrapAngle(heading[(i + 5) % N]! - heading[(i - 5 + N) % N]!) / (10 * STEP));
    const turn = kappa.map((k) => (Math.abs(k) >= 1 / 400 ? Math.sign(k) : 0));
    const out: number[] = [];
    for (let i = 0; i < N; i++) if (turn[i] !== 0 && turn[i] !== turn[(i - 1 + N) % N]) out.push(i * STEP);
    const grade: number[] = [];
    for (let i = 0; i < N; i++) {
      spline.sampleAt(MAIN, i * STEP, 0, a);
      spline.sampleAt(MAIN, (i + 1) * STEP, 0, b);
      grade.push((b.y - a.y) / Math.hypot(b.cx - a.cx, b.cz - a.cz));
    }
    let i = 0;
    while (i < N) {
      const sign = Math.abs(grade[i]!) >= 0.05 ? Math.sign(grade[i]!) : 0;
      if (sign === 0) { i++; continue; }
      let j = i;
      let rise = 0;
      while (j < N && Math.sign(grade[j]!) === sign && Math.abs(grade[j]!) >= 0.05) { rise += Math.abs(grade[j]!) * STEP; j++; }
      if (rise >= 3) out.push(i * STEP);
      i = j;
    }
    return out;
  }

  it('has no gap over 450 m, a median gap of at most 120 m, and 4 and 3 events in the corkscrew and the tower', () => {
    const events: number[] = geometryEvents();
    for (const r of layout.ramps) if (r.branch === MAIN) events.push(r.s);
    for (const b of layout.boosters) if (b.branch === MAIN) events.push(b.s0);
    for (const c of layout.curtains) if (c.branch === MAIN) events.push(c.s);
    for (const d of layout.destructibles) if (d.branch === MAIN) events.push(d.s);
    for (const t of layout.tunnels) if (t.branch === MAIN) events.push(t.s0, t.s1);
    for (let b = 1; b < spline.branchCount; b++) events.push(spline.branchInfo(b).entryMainS, spline.branchInfo(b).exitMainS);
    const starts: number[] = [];
    for (const s of events.sort((a, b) => a - b)) if (starts.length === 0 || s - starts[starts.length - 1]! > 30) starts.push(s);
    if (starts.length > 1 && starts[0]! + L - starts[starts.length - 1]! <= 30) starts.pop();
    const gaps = starts.map((s, i) => (starts[(i + 1) % starts.length]! - s + L) % L || L);
    const worst = Math.max(...gaps);
    expect(worst, `longest gap starts at s ${starts[gaps.indexOf(worst)]!.toFixed(0)}`).toBeLessThanOrEqual(450);
    expect([...gaps].sort((a, b) => a - b)[gaps.length >> 1]!).toBeLessThanOrEqual(120);
    expect(starts.filter((s) => s >= 1000 && s <= 1756).length).toBeGreaterThanOrEqual(4);
    expect(starts.filter((s) => s >= 3038 && s <= 3529).length).toBeGreaterThanOrEqual(3);
  });
});

// ═════════════════════════ 4. the catalogue ═════════════════════════

describe('track catalogue entry', () => {
  const meta = TRACK_BY_ID.synesthesia;

  it('quotes the measured lap, the par of the layout and four highlights', () => {
    expect(meta.lengthM).toBe(4866);
    expect(Math.abs(meta.lengthM - L) / L).toBeLessThan(0.01);
    const [m, s] = meta.parTime.split(':').map(Number);
    expect(layout.par.race).toBe(m! * 60 + s!);
    expect(meta.parTime).toBe('3:15');
    expect(meta.laps).toBe(3);
    expect(meta.highlights.length).toBe(4);
    expect(meta.highlights).toContain('Nine Hidden Routes');
    expect(meta.soundtrack).toBe('acid');
    expect(meta.dropIn).toBe(true);
    expect(meta.waterStyle).toBe('trip');
    expect(meta.playable || meta.released, 'open, or shipped and closed for now').toBe(true);
  });

  it('carries no warning about the visuals anywhere in its text, and no other course changed', () => {
    const warning = /flashing|shifting visuals|seizure|epilep|photosensitiv|strob/i;
    for (const text of [meta.name, meta.subtitle, meta.tier, meta.weather, meta.biome, meta.opticsSummary, meta.hazards, ...meta.highlights]) {
      expect(text).not.toMatch(warning);
    }
    for (const id of ['solaris', 'ironvale'] as const) {
      expect(TRACK_BY_ID[id].lengthM).toBe(id === 'solaris' ? 4150 : 4680);
      expect(TRACK_BY_ID[id].parTime).toBe(id === 'solaris' ? '2:35' : '2:50');
    }
    expect(TRACKS.length).toBe(6);
  });
});

// ═════════════════════════ 5. the medals ═════════════════════════

/** One-lap AI run of a solo mode on the assembled course: the player's boat is AI-driven. Returns the finish time, penalties in. */
function soloRun(mode: EventMode, hull: BoatId): { time: number; clean: number; phase: string; resets: number } {
  const course = createSynesthesiaLayout();
  const line = new TrackSpline(course.branches);
  const water = new WaterField(line, SYNESTHESIA_WAVES);
  const config = defaultRaceConfig(course.id, mode, hull, 0);
  const bus = new EventBus();
  const session = createRaceSession(config, { layout: course, spline: line, water, bus }) as RaceSession;
  const driver = createAIDirector({ sim: session.sim, layout: course, spline: line });
  driver.addRacer(session.player, 'apexCarver', config.seed ^ 0x51ed);
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  let resets = 0;
  // only a reset on the main loop counts here: the driver is the AI, and an AI-driven PLAYER boat may drift out through the
  // Mirror World's doorway (it opens for the human's hull, not for a rival's), where the AI cannot drive and resets. That is the
  // AI's and the routes' business (AC-10), not the items'.
  bus.on('reset', (e) => { if (session.sim.boats[e.boat]!.cursor.branch === MAIN) resets++; });
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: config.laps, time: 0 };
  for (let tick = 0; tick < 240 / FIXED_DT && session.phase !== 'failed'; tick++) {
    if (session.phase === 'finished' && session.resultsFinal) break;
    info.racing = session.phase === 'racing' || (session.phase === 'finished' && !session.resultsFinal);
    info.time = session.sim.time;
    driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
  }
  const time = session.progress[0]!.finishTime;
  const out = { time, clean: time - session.hud.penaltyTime, phase: session.phase, resets };
  driver.dispose();
  session.dispose();
  return out;
}

describe('medal pars', () => {
  const par = ridePars();

  it('orders the pars and keeps them in the layout rule\'s range', () => {
    expect(layout.par).toEqual(par);
    expect(par.race).toBe(195);
    for (const arr of [par.slalom, par.gauntlet]) {
      expect(arr[0]).toBeLessThan(arr[1]);
      expect(arr[1]).toBeLessThan(arr[2]);
      expect(arr[0]).toBeGreaterThan(35);
      expect(arr[2]).toBeLessThan(120);
    }
  });

  it('is within reach of the headless driver and is not given away, for three craft on one lap', () => {
    const hulls: BoatId[] = ['ironclad', 'barracuda', 'phantom'];
    for (const mode of ['slalom', 'gauntlet'] as const) {
      const times = hulls.map((h) => soloRun(mode, h));
      const medals = par[mode];
      for (const [i, t] of times.entries()) {
        const tag = `${mode} ${hulls[i]}: ${t.time.toFixed(1)} s (clean ${t.clean.toFixed(1)}) against ${medals.join('/')}`;
        expect(t.phase, tag).toBe('finished');
        expect(t.resets, tag).toBe(0);
        // a slalom lap is judged without the +2.5 s a missed ring costs the headless driver, which chases no rings
        expect(mode === 'slalom' ? t.clean : t.time, tag).toBeLessThanOrEqual(medals[2]);
        // a driver that neither boosts nor aims is not a gold medal
        expect(t.clean, tag).toBeGreaterThan(medals[0]);
      }
    }
  }, 300_000);
});

/** Drops the nulls of a list of rule checks. */
function bad(list: readonly (string | null)[]): string[] {
  return list.filter((x): x is string => x !== null);
}

/** Keep the lane helper honest: u scales with the room the item has and never leaves it. */
describe('rideLane', () => {
  it('scales the lane to the room and clamps it', () => {
    const s = 1250;
    const room = hw(s) - 0.6 - 1.5;
    expect(rideLane(s, 0, 1.5)).toBe(0);
    expect(Math.abs(rideLane(s, 1, 1.5) - room)).toBeLessThan(0.06);
    expect(Math.abs(rideLane(s, -1, 1.5) + room)).toBeLessThan(0.06);
    expect(rideLane(s, 5, 1.5)).toBe(rideLane(s, 1, 1.5));
    expect(rideLane(s, 1, 100)).toBe(0);
  });

  it('lets wrapDelta see the same lap as the layout', () => {
    expect(wrapDelta(10, L - 10, L)).toBeCloseTo(20, 6);
  });
});
