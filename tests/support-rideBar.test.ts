/**
 * The bar helper (tests/support/rideBar.ts) on loops whose answers are known by construction: circles, a stadium, a stadium
 * with S-bends, hills of known height, and a few hidden-route records. These are the checks of the helper, not of any course.
 */
import { describe, expect, it } from 'vitest';
import type { BranchDef, PlayableTrackId, SplinePoint, TrackLayout } from '../src/core/types';
import { Turtle, toPoints, type Envelope } from '../src/tracks/layoutKit';
import type { SecretFacts } from '../src/tracks/layouts/secretFacts';
import {
  SET_PIECE_STRAIGHT_MAX_M, barSummary, expectRideBar, expectSecretBar, measureBar,
} from './support/rideBar';

// ───────────────────────────── synthetic layouts ─────────────────────────────

function layoutOf(points: SplinePoint[], extra: Partial<TrackLayout> = {}, side: BranchDef[] = []): TrackLayout {
  const main: BranchDef = { name: 'Main', kind: 'main', points, closed: true, risk: 0, targetSpeedKt: 90 };
  return {
    id: 'solaris' as PlayableTrackId, laps: 3, branches: [main, ...side], startS: 0, initialCountdown: 30,
    checkpoints: [], pickups: [], ramps: [], obstacles: [], destructibles: [], rings: [], hazards: [], boosters: [],
    gates: [], curtains: [], tunnels: [], catastrophes: [], par: { race: 100, slalom: [1, 2, 3], gauntlet: [1, 2, 3] },
    ...extra,
  };
}

const closed = (t: Turtle, env: Envelope = {}): SplinePoint[] => {
  const err = t.closureError();
  expect(Math.hypot(err.dx, err.dz), 'the synthetic loop closes').toBeLessThan(0.5);
  return toPoints(t.stations, { w: [[0, 40]], ...env }, { closed: true });
};

const circle = (radius: number, env: Envelope = {}): TrackLayout => layoutOf(closed(new Turtle(0, 0, 0).arc(radius, 360), env));

/** Straight legs `a` long, U-turns of radius 150 made of two 90 degree arcs with a straight `gap` between them. */
function stadium(a: number, gap: number): Turtle {
  const t = new Turtle(0, 0, 0);
  t.straight(a);
  for (let u = 0; u < 2; u++) {
    t.arc(150, 90);
    if (gap > 0) t.straight(gap);
    t.arc(150, 90);
    if (u === 0) t.straight(a);
  }
  return t;
}

/** Straight legs of `k` W-modules (left 60, right 60, right 60, left 60: no net heading or sideways shift), radius 120. */
function wavyStadium(k: number): Turtle {
  const t = new Turtle(0, 0, 0);
  const leg = (): void => { for (let i = 0; i < k; i++) t.arc(120, 60).arc(120, -60).arc(120, -60).arc(120, 60); };
  leg();
  t.arc(150, 180);
  leg();
  t.arc(150, 180);
  return t;
}

/** A closed polar curve r = 300 + 25 cos(8 theta) with `hills` hills of 24 m (y = 12 - 12 cos(hills theta)): 8 lobes, S-bend after S-bend. */
function flower(hills: number, lobes = 8): TrackLayout {
  const n = 240;
  const pts: SplinePoint[] = [];
  for (let i = 0; i < n; i++) {
    const th = (2 * Math.PI * i) / n;
    const r = 300 + 25 * Math.cos(lobes * th);
    pts.push({ x: r * Math.cos(th), y: hills > 0 ? 12 - 12 * Math.cos(hills * th) : 0, z: r * Math.sin(th), w: 40 });
  }
  return layoutOf(pts);
}

/** Rotate the control points of a closed loop: the same course with the start line somewhere else. */
const rotated = (layout: TrackLayout, by: number): TrackLayout => {
  const pts = layout.branches[0]!.points;
  const k = ((by % pts.length) + pts.length) % pts.length;
  return layoutOf([...pts.slice(k), ...pts.slice(0, k)]);
};

// ───────────────────────────── radius, share and straights ─────────────────────────────

describe('bar helper: radius, open share and near-straights', () => {
  it('a circle of radius 250 m is all turn: radius 250, 0 open, one turn of 360 degrees, no straight', () => {
    const m = measureBar(circle(250));
    expect(m.lengthM).toBeGreaterThan(2 * Math.PI * 250 * 0.99);
    expect(m.lengthM).toBeLessThan(2 * Math.PI * 250 * 1.01);
    expect(m.shareOver400).toBe(0);
    expect(m.nearStraights).toEqual([]);
    expect(m.longestStraightM).toBe(0);
    expect(m.turnCount).toBe(1);
    expect(m.turns[0]!.dir).toBe('left');
    expect(m.turns[0]!.headingDeg).toBeGreaterThan(355);
    expect(m.turns[0]!.headingDeg).toBeLessThan(365);
    expect(m.turns[0]!.minRadiusM).toBeGreaterThan(230);
    expect(m.turns[0]!.minRadiusM).toBeLessThan(270);
    expect(m.reliefM).toBe(0);
    expect(m.swings).toEqual([]);
  });

  it('a circle turning the other way reports right turns', () => {
    const m = measureBar(layoutOf(closed(new Turtle(0, 0, 0).arc(250, -360))));
    expect(m.turns.map((t) => t.dir)).toEqual(['right']);
  });

  it('a circle of radius 500 m is 100 percent open and has no turn (radius over 300 m)', () => {
    const m = measureBar(circle(500));
    expect(m.shareOver400).toBe(1);
    expect(m.turnCount).toBe(0);
    expect(m.nearStraights).toEqual([]); // radius 500 is under 800: open, but not a straight
  });

  it('a stadium with 600 m legs has two near-straights of about 600 m, and the open share is the legs', () => {
    const m = measureBar(layoutOf(closed(stadium(600, 0))));
    expect(m.nearStraights.length).toBe(2);
    // the spline bends some 40 m before each arc, so a leg of 600 m authored reads 500 to 600 m
    for (const r of m.nearStraights) {
      expect(r.lengthM).toBeGreaterThan(480);
      expect(r.lengthM).toBeLessThan(610);
    }
    expect(m.longestStraightM).toBeGreaterThan(480);
    const legs = 1200 / m.lengthM;
    expect(m.shareOver400).toBeGreaterThan(legs - 0.1);
    expect(m.shareOver400).toBeLessThan(legs + 0.02);
  });

  it('a straight that crosses the start line is one run, not two', () => {
    // 300 m of leg, a U-turn, 600 m of leg, a U-turn, 300 m of leg: the first and last pieces are the same 600 m straight
    const t = new Turtle(0, 0, 0).straight(300).arc(150, 180).straight(600).arc(150, 180).straight(300);
    const m = measureBar(layoutOf(closed(t)));
    expect(m.nearStraights.length).toBe(2);
    expect(m.nearStraights.every((r) => r.lengthM > 480 && r.lengthM < 610)).toBe(true);
    expect(m.nearStraights.some((r) => r.s > m.lengthM - 320)).toBe(true); // the one that starts before the line
  });

  it('only straights over 300 m are listed: a leg authored 450 m reads over 300 m, one authored 300 m reads about 230 m', () => {
    const legs = (a: number): Turtle => new Turtle(0, 0, 0).straight(a / 2).arc(150, 180).straight(a).arc(150, 180).straight(a / 2);
    const long = measureBar(layoutOf(closed(legs(450))));
    expect(long.nearStraights.length).toBe(2);
    expect(long.nearStraights.every((r) => r.lengthM > 300)).toBe(true);
    const short = measureBar(layoutOf(closed(legs(300))));
    expect(short.nearStraights).toEqual([]);
    expect(short.longestStraightM).toBeGreaterThan(180); // still reported as the longest, just not listed
    expect(short.longestStraightM).toBeLessThanOrEqual(300);
  });
});

// ───────────────────────────── turns ─────────────────────────────

describe('bar helper: turns', () => {
  it('two arcs of 90 degrees with a gap of 20 m are one turn of 180; with a gap of 100 m they are two turns', () => {
    const near = measureBar(layoutOf(closed(stadium(400, 20))));
    expect(near.turnCount).toBe(2);
    for (const t of near.turns) {
      expect(t.headingDeg).toBeGreaterThan(170);
      expect(t.headingDeg).toBeLessThan(190);
    }
    const far = measureBar(layoutOf(closed(stadium(400, 100))));
    expect(far.turnCount).toBe(4);
    for (const t of far.turns) {
      expect(t.headingDeg).toBeGreaterThan(80);
      expect(t.headingDeg).toBeLessThan(100);
    }
  });

  it('the count does not depend on where the start line is (turns and straights across the seam are found)', () => {
    for (const gap of [20, 100]) {
      const base = layoutOf(closed(stadium(400, gap)));
      const m0 = measureBar(base);
      const n = base.branches[0]!.points.length;
      for (let k = 1; k < n; k += 3) {
        const m = measureBar(rotated(base, k));
        expect(m.turnCount, `gap ${gap}, start moved ${k} points`).toBe(m0.turnCount);
        expect(m.nearStraights.length, `gap ${gap}, start moved ${k} points`).toBe(m0.nearStraights.length);
        expect(m.shareOver400).toBeCloseTo(m0.shareOver400, 1);
      }
    }
  });

  it('S-bends: each W-module of four 60 degree arcs gives turns of 120 and 120; legs of four modules make 16 turns', () => {
    const m = measureBar(layoutOf(closed(wavyStadium(4))));
    // per leg: +60 -120 +120 -120 +120 -120 +120 -120 +60 ... the end pieces merge into the U-turns: 7 inside + 2 U = 16
    expect(m.turnCount).toBe(16);
    expect(m.turns.some((t) => t.dir === 'left')).toBe(true);
    expect(m.turns.some((t) => t.dir === 'right')).toBe(true);
    const inner = m.turns.filter((t) => t.headingDeg < 150);
    expect(inner.length).toBe(14);
    for (const t of inner) {
      expect(t.minRadiusM).toBeLessThan(160);
      expect(t.headingDeg).toBeGreaterThan(100);
    }
  });

  it('a gentle wobble is not a turn: a stadium made of 500 m arcs has none', () => {
    const t = new Turtle(0, 0, 0).straight(200).arc(500, 180).straight(200).arc(500, 180);
    expect(measureBar(layoutOf(closed(t))).turnCount).toBe(0);
  });

  it('arcs of 15 degrees are not turns on their own, but a string of them with short gaps is one turn of 180', () => {
    const pieces = (gap: number): Turtle => {
      const t = new Turtle(0, 0, 0).straight(400);
      for (let u = 0; u < 2; u++) {
        for (let i = 0; i < 12; i++) { t.arc(150, 15); if (gap > 0 && i < 11) t.straight(gap); }
        if (u === 0) t.straight(400);
      }
      return t;
    };
    expect(measureBar(layoutOf(closed(pieces(70)))).turnCount).toBe(0);
    const merged = measureBar(layoutOf(closed(pieces(10))));
    expect(merged.turnCount).toBe(2);
    for (const t of merged.turns) expect(t.headingDeg).toBeGreaterThan(160);
  });
});

// ───────────────────────────── elevation ─────────────────────────────

describe('bar helper: climbs and drops', () => {
  it('a flat loop has none; relief and totals are 0', () => {
    const m = measureBar(circle(300));
    expect(m.swings).toEqual([]);
    expect(m.totalClimbM).toBe(0);
    expect(m.totalDropM).toBe(0);
    expect(m.reliefM).toBe(0);
  });

  it('one hill of 24 m over 300 m is one climb and one drop of about 24 m', () => {
    const lap = 2 * Math.PI * 400;
    const m = measureBar(circle(400, { y: [[0, 0], [600, 0], [900, 24], [1200, 0], [lap, 0]] }));
    expect(m.climbCount).toBe(1);
    expect(m.dropCount).toBe(1);
    for (const s of m.swings) {
      expect(s.deltaM).toBeGreaterThan(22);
      expect(s.deltaM).toBeLessThanOrEqual(24.5);
    }
    expect(m.reliefM).toBeGreaterThan(23);
    expect(m.reliefM).toBeLessThan(25);
    expect(m.totalClimbM).toBeGreaterThan(23);
    expect(m.totalClimbM).toBeCloseTo(m.totalDropM, 0);
    const climb = m.swings.find((s) => s.kind === 'climb')!;
    expect(climb.s).toBeGreaterThan(550);
    expect(climb.s).toBeLessThan(750);
    expect(climb.windowM).toBeGreaterThan(200);
    expect(climb.windowM).toBeLessThanOrEqual(300);
    const drop = m.swings.find((s) => s.kind === 'drop')!;
    expect(drop.s).toBeGreaterThan(850);
    expect(drop.s).toBeLessThan(1050);
  });

  it('a slope of 10 m spread over 1200 m is relief, not a climb (8 m within 300 m is the rule)', () => {
    const lap = 2 * Math.PI * 400;
    const m = measureBar(circle(400, { y: [[0, 0], [400, 0], [1600, 10], [2000, 10], [lap, 0]], linear: true }));
    expect(m.reliefM).toBeGreaterThan(9.5);
    expect(m.climbCount).toBe(0);
    expect(m.dropCount).toBe(0);
  });

  it('ripples of under 8 m do not start a swing: a 6 m bump is nothing, an 8.5 m bump is a climb and a drop', () => {
    const lap = 2 * Math.PI * 400;
    const bump = (h: number) => measureBar(circle(400, { y: [[0, 0], [700, 0], [850, h], [1000, 0], [lap, 0]] }));
    expect(bump(6).swings).toEqual([]);
    const big = bump(8.5);
    expect(big.climbCount).toBe(1);
    expect(big.dropCount).toBe(1);
  });

  it('hills are found wherever the start line is', () => {
    const base = flower(3);
    const m0 = measureBar(base);
    const n = base.branches[0]!.points.length;
    for (let k = 17; k < n; k += 41) {
      const m = measureBar(rotated(base, k));
      expect(m.climbCount, `moved ${k}`).toBe(m0.climbCount);
      expect(m.dropCount, `moved ${k}`).toBe(m0.dropCount);
    }
  });
});

// ───────────────────────────── expectRideBar ─────────────────────────────

describe('bar helper: expectRideBar', () => {
  it('passes a loop that meets bar items 1 to 5 (a flower of 8 lobes, 3 hills of 24 m)', () => {
    const layout = flower(3);
    const m = measureBar(layout);
    console.log(barSummary(m));
    const bar = expectRideBar(layout, m.lengthM);
    expect(bar.turnCount).toBeGreaterThanOrEqual(12);
    expect(bar.climbCount + bar.dropCount).toBe(6);
  });

  it('reads the catalog length when none is given, and fails when the lap is more than 2 percent off', () => {
    const layout = flower(3);
    const m = measureBar(layout);
    expect(() => expectRideBar(layout)).toThrow(/lap length/); // a 1900 m loop is not Solaris Cove's 4150 m
    expect(() => expectRideBar(layout, m.lengthM * 1.03)).toThrow(/lap length/);
    expect(() => expectRideBar(layout, m.lengthM * 1.015)).not.toThrow();
  });

  it('fails each rule on a loop that breaks only that one', () => {
    const f = flower(3);
    const L = measureBar(f).lengthM;
    // 2: too open (a circle of 500 m is all open)
    expect(() => expectRideBar(circle(500), 2 * Math.PI * 500)).toThrow(/share of the lap with radius over 400/);
    // 4: too few turns (the flower with 2 lobes has about 4)
    expect(() => expectRideBar(flower(3, 2), measureBar(flower(3, 2)).lengthM)).toThrow(/turns of 30 degrees/);
    // 5: no hills
    expect(() => expectRideBar(flower(0), measureBar(flower(0)).lengthM)).toThrow(/climbs and drops/);
    // 1: length
    expect(() => expectRideBar(f, L * 0.9)).toThrow(/lap length/);
  });

  it('a near-straight over 300 m fails unless a set piece is named, and over 700 m it fails even then', () => {
    // one straight leg of `straight` m then `a` W-modules, a U-turn, `b` W-modules and a U-turn: a module advances 415.69 m
    const MODULE = 4 * 120 * Math.sin(Math.PI / 3);
    const build = (straight: number, a: number, b: number): TrackLayout => {
      const t = new Turtle(0, 0, 0).straight(straight);
      const modules = (n: number): void => { for (let i = 0; i < n; i++) t.arc(120, 60).arc(120, -60).arc(120, -60).arc(120, 60); };
      modules(a);
      t.arc(150, 180);
      modules(b);
      t.arc(150, 180);
      const lap = t.distance;
      return layoutOf(closed(t, { y: [[0, 0], [600, 0], [900, 22], [1200, 0], [2200, 0], [2500, 22], [2800, 0], [3600, 0], [3900, 22], [4200, 0], [lap, 0]] }));
    };
    const ok = build(MODULE, 3, 4);
    const m = measureBar(ok);
    console.log(barSummary(m));
    expect(m.nearStraights.length).toBe(1);
    expect(m.nearStraights[0]!.lengthM).toBeGreaterThan(300); // authored 416 m, read about 330 m
    expect(m.nearStraights[0]!.lengthM).toBeLessThan(MODULE);
    expect(() => expectRideBar(ok, m.lengthM)).toThrow(/near-straights/);
    expect(() => expectRideBar(ok, m.lengthM, { straightSetPiece: 'Icebreaker Channel' })).not.toThrow();
    expect(() => expectRideBar(ok, m.lengthM, { straightSetPiece: '  ' })).toThrow(/near-straights/);
    // 2 modules long is 831 m: over the 700 m limit
    const tooLong = build(2 * MODULE, 2, 4);
    const long = measureBar(tooLong);
    expect(long.nearStraights[0]!.lengthM).toBeGreaterThan(SET_PIECE_STRAIGHT_MAX_M);
    expect(() => expectRideBar(tooLong, long.lengthM, { straightSetPiece: 'Icebreaker Channel' })).toThrow(/set-piece straight/);
  });
});

// ───────────────────────────── hidden routes ─────────────────────────────

function branch(name: string, secret: BranchDef['secret'], x0: number): BranchDef {
  const pts: SplinePoint[] = [0, 1, 2, 3].map((i) => ({ x: x0 + i * 30, y: 0, z: 0, w: 15 }));
  return { name, kind: 'alt', points: pts, closed: false, risk: 0.5, targetSpeedKt: 60, secret };
}

const facts = (branch: number, id: string, hiding: SecretFacts['hiding'], entry: SecretFacts['entry'] = 'level', lap?: number): SecretFacts => ({
  branch, id, name: `Route ${id}`, hiding, entry, ...(lap !== undefined ? { lap } : {}),
  clue: { prop: `clue-${id}`, description: 'a painted arrow on the wall' },
});

describe('bar helper: hidden routes', () => {
  const secret = (id: string, petal: number, parent?: number): BranchDef['secret'] => ({
    id, name: `Route ${id}`, petal, ai: 'never', ...(parent !== undefined ? { parent } : {}),
  });
  const layout = (): TrackLayout => layoutOf(
    closed(new Turtle(0, 0, 0).arc(400, 360)),
    {},
    [branch('a', secret('a', 0), 2000), branch('b', secret('b', 1), 2200), branch('c', secret('c', 2), 2400),
      branch('d', secret('d', 3), 2600), branch('e', secret('e', 4, 4), 2800), branch('plain', undefined, 3000)],
  );
  const good: SecretFacts[] = [
    facts(1, 'a', 'panel'), facts(2, 'b', 'curtain'), facts(3, 'c', 'timed'), facts(4, 'd', 'event', 'level', 2),
    facts(5, 'e', 'nested', 'child'),
  ];

  it('counts the hidden routes and the kinds of hiding, and finds nothing wrong with matching facts', () => {
    const m = measureBar(layout(), good);
    expect(m.secrets.count).toBe(5);
    expect(m.secrets.branches).toEqual([1, 2, 3, 4, 5]);
    expect(m.secrets.kinds.sort()).toEqual(['curtain', 'event', 'nested', 'panel', 'timed']);
    expect(m.secrets.problems).toEqual([]);
  });

  it('expectSecretBar accepts 4 routes of 3 kinds and rejects fewer routes, fewer kinds or a mismatch', () => {
    const four = layoutOf(closed(new Turtle(0, 0, 0).arc(400, 360)), {}, [
      branch('a', secret('a', 0), 2000), branch('b', secret('b', 1), 2200), branch('c', secret('c', 2), 2400), branch('d', secret('d', 3), 2600),
    ]);
    const f4 = [facts(1, 'a', 'panel'), facts(2, 'b', 'curtain'), facts(3, 'c', 'timed'), facts(4, 'd', 'panel')];
    expect(() => expectSecretBar(four, f4)).not.toThrow();
    expect(() => expectSecretBar(four, [facts(1, 'a', 'panel'), facts(2, 'b', 'panel'), facts(3, 'c', 'timed'), facts(4, 'd', 'panel')])).toThrow(/kinds of hiding/);
    expect(() => expectSecretBar(four, f4.slice(0, 3))).toThrow(/one fact per hidden route/);
    expect(() => expectSecretBar(four, [facts(1, 'x', 'panel'), ...f4.slice(1)])).toThrow(/facts that do not match/);
    const three = layoutOf(closed(new Turtle(0, 0, 0).arc(400, 360)), {}, [
      branch('a', secret('a', 0), 2000), branch('b', secret('b', 1), 2200), branch('c', secret('c', 2), 2400),
    ]);
    expect(() => expectSecretBar(three, f4.slice(0, 3))).toThrow(/hidden routes/);
  });

  it('names every mismatch: a wrong branch, id or name, an empty clue, an event with no lap, a nested route with no parent', () => {
    const l = layout();
    const bad: SecretFacts[] = [
      facts(9, 'zz', 'panel'),
      { ...facts(1, 'wrong', 'panel') },
      { ...facts(2, 'b', 'curtain'), name: 'Other name' },
      { ...facts(3, 'c', 'timed'), clue: { prop: '', description: 'x' } },
      facts(4, 'd', 'event'),
      facts(5, 'e', 'panel', 'level'),
    ];
    const text = measureBar(l, bad).secrets.problems.join('\n');
    expect(text).toMatch(/branch 9/);
    expect(text).toMatch(/fact id "wrong"/);
    expect(text).toMatch(/fact name "Other name"/);
    expect(text).toMatch(/no prop/);
    expect(text).toMatch(/'event' route needs a lap/);
    // branch 5 has a hidden parent, so a level 'panel' fact is fine; a nested fact on a route with no parent is not
    const noParent = measureBar(l, [facts(1, 'a', 'nested', 'child')]).secrets.problems.join('\n');
    expect(noParent).toMatch(/need a hidden parent/);
  });

  it('reports the rings, checkpoints and catastrophe laps it can read', () => {
    const l = layoutOf(closed(new Turtle(0, 0, 0).arc(400, 360)), {
      rings: new Array(30).fill(0).map((_, i) => ({ branch: 0, s: i * 50, u: 0, radius: 5 })) as unknown as TrackLayout['rings'],
      checkpoints: [{ s: 100, bonus: 14, name: 'A' }, { s: 900, bonus: 14, name: 'B' }],
      catastrophes: [{ triggerLap: 2 } as unknown as TrackLayout['catastrophes'][number]],
    });
    const m = measureBar(l);
    expect(m.rings).toBe(30);
    expect(m.checkpoints).toBe(2);
    expect(m.catastropheLaps).toEqual([2]);
    expect(m.secrets.count).toBe(0);
  });
});
