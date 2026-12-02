/**
 * Synesthesia Rapids rebuilt as a theme-park ride: the main loop. Acceptance AC-01 to AC-06 of
 * docs/tracks/synesthesia-ride-design.md, plus the contract of ride/main.ts and ride/landmarks.ts (the plan is ported from
 * appendix B; every named place in the landmark table must sit on the geometry it names).
 *
 * Pure geometry: no simulation runs here (the 12-boat races are in ride-ai-race.test.ts). Items that Part 7 (routes) and
 * Part 8 (items, assembly, catalogue) write are not needed for the main-loop numbers; the AC-06 event rule is checked twice,
 * once on the geometry plus the design's planned items (always) and once on the assembled course (as soon as it is the ride).
 */
import { describe, expect, it } from 'vitest';
import { wrapDelta } from '../src/core/math';
import { createTrackSample, type TrackLayout } from '../src/core/types';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import {
  RIDE_ARC_CENTRES, RIDE_BOOSTER_S, RIDE_CALM_S, RIDE_LAP_M, RIDE_LANDING_ZONE_S, RIDE_LANDMARKS, RIDE_PLANNED_EVENTS, RIDE_RIDES,
  RIDE_STACKS, RIDE_ZONE_S, type RideLandmark,
} from '../src/tracks/layouts/ride/landmarks';
import {
  RIDE_SEGMENTS, buildRideMain, buildRidePath, rideAt, rideClimbD, rideCrestD, rideEnvelopeKeys, rideSOfD, type RideSegmentName,
} from '../src/tracks/layouts/ride/main';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';

const branch = buildRideMain();
const spline = new TrackSpline([branch]);
const L = spline.mainLength;
const sOfD = rideSOfD(spline);
const path = buildRidePath();
const RAD = 180 / Math.PI;

// ───────────────────────────── measurement helpers (the same formulas the design used) ─────────────────────────────

const STEP = 2;
const N = Math.floor(L / STEP);
const wrapAngle = (d: number): number => {
  let a = d;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};

interface Row { s: number; heading: number; y: number; pitchDeg: number; bankDeg: number; halfWidth: number; bankTan: number }
const rows: Row[] = [];
{
  const q = createTrackSample();
  for (let i = 0; i < N; i++) {
    spline.sampleAt(0, i * STEP, 0, q);
    rows.push({
      s: i * STEP, heading: Math.atan2(q.tx, q.tz), y: q.y, pitchDeg: Math.atan2(q.ty, Math.hypot(q.tx, q.tz)) * RAD,
      bankDeg: Math.atan(q.bankTan) * RAD, halfWidth: q.halfWidth, bankTan: q.bankTan,
    });
  }
}

/** Signed plan curvature over a 20 m chord (+-5 samples), per metre. + is a left turn. */
const kappa = rows.map((_, i) => wrapAngle(rows[(i + 5) % N]!.heading - rows[(i - 5 + N) % N]!.heading) / (10 * STEP));
const radiusAt = (i: number): number => (Math.abs(kappa[i]!) < 1e-6 ? 1e9 : 1 / Math.abs(kappa[i]!));

/** Runs of consecutive samples where `flag` holds, around the loop (a run may cross the start line). start/length in metres. */
function circularRuns(flag: readonly boolean[]): Array<{ start: number; length: number }> {
  const out: Array<{ start: number; length: number }> = [];
  const first = flag.findIndex((f) => !f);
  if (first < 0) return [{ start: 0, length: N * STEP }];
  let start = -1;
  for (let k = 0; k <= N; k++) {
    const i = (first + k) % N;
    const on = k < N && flag[i]!;
    if (on && start < 0) start = k;
    if (!on && start >= 0) {
      out.push({ start: ((first + start) % N) * STEP, length: (k - start) * STEP });
      start = -1;
    }
  }
  return out;
}

/** Plan radius of the layout test (tests/synesthesia-layout.test.ts, 'no impossibly tight corners'). */
function minRadiusByLayoutFormula(): { r: number; s: number } {
  const nodes = spline.samples(0);
  let r = Infinity;
  let at = 0;
  for (let i = 0; i + 8 < nodes.length; i++) {
    const a = nodes[i]!;
    const m = nodes[i + 4]!;
    const c = nodes[i + 8]!;
    let dh = Math.abs(Math.atan2(c.x - m.x, c.z - m.z) - Math.atan2(m.x - a.x, m.z - a.z));
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    const arc = Math.hypot(m.x - a.x, m.z - a.z) / 2 + Math.hypot(c.x - m.x, c.z - m.z) / 2;
    if (dh > 1e-4 && arc / dh < r) { r = arc / dh; at = m.s; }
  }
  return { r, s: at };
}

// ───────────────────────────── 0. the contract of main.ts ─────────────────────────────

describe('ride main loop: the ported plan (appendix B)', () => {
  it('walks the 18 segments of the turtle program and closes the loop exactly', () => {
    expect(RIDE_SEGMENTS.map((s) => s.name)).toEqual([
      'basin', 'lotusLiftA', 'lotusLiftB', 'meltDrop', 'halfPipe', 'corkscrew', 'skyMobius', 'skyTurnA', 'skyEast', 'skyTurnB',
      'whale', 'roseFall', 'nave', 'bellLoop', 'crypt', 'vortex', 'lightfall', 'superjump',
    ]);
    // appendix B: dx 0.00, dz -0.05, heading error 0.00, planar total 4840 m
    expect(Math.abs(path.closure.dx)).toBeLessThan(0.1);
    expect(Math.abs(path.closure.dz)).toBeLessThan(0.1);
    expect(Math.abs(path.closure.dHeadingDeg)).toBeLessThan(0.01);
    expect(path.lapPlanar).toBeGreaterThan(4838);
    expect(path.lapPlanar).toBeLessThan(4842);
  });

  it('plans the shipped planar distance of every segment end (appendix B)', () => {
    const planned: Record<RideSegmentName, number> = {
      basin: 150, lotusLiftA: 378, lotusLiftB: 566, meltDrop: 656, halfPipe: 996, corkscrew: 1750, skyMobius: 2023, skyTurnA: 2227,
      skyEast: 2391, skyTurnB: 2595, whale: 2834, roseFall: 2870, nave: 3030, bellLoop: 3520, crypt: 3780, vortex: 4180,
      lightfall: 4260, superjump: 4840,
    };
    for (const [name, d1] of Object.entries(planned)) {
      expect(path.marks[name as RideSegmentName].d1, name).toBeCloseTo(d1, 0);
    }
  });

  it('has the 150 m tomb corridor at the end of the crypt and a 580 m closing straight', () => {
    const crypt = RIDE_SEGMENTS.find((s) => s.name === 'crypt')!;
    expect(crypt.ops[crypt.ops.length - 1]).toEqual(['s', 150]);
    expect(RIDE_SEGMENTS.find((s) => s.name === 'superjump')!.ops).toEqual([['s', 580]]);
    expect(path.marks.crypt.d1 - path.marks.crypt.d0).toBeCloseTo(90 * 35 * (Math.PI / 180) * 2 + 150, 0);
  });

  it('keeps every envelope key strictly sorted (pchip divides by the key spacing)', () => {
    const keys = rideEnvelopeKeys();
    for (const [name, list] of Object.entries(keys)) {
      for (let i = 1; i < list.length; i++) {
        expect(list[i]![0], `${name}[${i}] ${list[i - 1]![0]} -> ${list[i]![0]}`).toBeGreaterThan(list[i - 1]![0]);
      }
    }
  });

  it('builds a closed main branch of finite points, one fresh object per call', () => {
    expect(branch.name).toBe('Synesthesia Rapids');
    expect(branch.kind).toBe('main');
    expect(branch.closed).toBe(true);
    expect(branch.risk).toBe(0);
    expect(branch.targetSpeedKt).toBe(140);
    expect(branch.points.length).toBe(path.stations.length - 1); // closed: the final station is dropped
    for (const p of branch.points) {
      for (const v of [p.x, p.y, p.z, p.w, p.bank ?? 0, p.waves ?? 0, p.depth ?? 0]) expect(Number.isFinite(v)).toBe(true);
      expect(p.w).toBeGreaterThanOrEqual(22);
      expect(p.w).toBeLessThanOrEqual(40);
      expect(Math.abs(p.bank ?? 0)).toBeLessThanOrEqual(22);
      expect(p.depth).toBe(12);
    }
    const again = buildRideMain();
    expect(again).toEqual(branch);
    expect(again).not.toBe(branch);
    expect(again.points[0]).not.toBe(branch.points[0]);
  });

  it('has no open wall anywhere: soft start, hard lift to corkscrew, soft sky, hard whale to 80 m past the lip, soft after', () => {
    const wallOf = (point: number): string => branch.points[point]!.wall as string;
    const sOfPoint = (i: number): number => spline.sAtControlPoint(0, i);
    const kinds = new Set(branch.points.map((p) => p.wall));
    expect(kinds.has('open')).toBe(false);
    const planar = path.stations;
    const kindAtD = (d: number): string => {
      const i = planar.findIndex((s) => s.d >= d);
      return wallOf(i < 0 ? 0 : Math.min(i, branch.points.length - 1));
    };
    expect(kindAtD(0)).toBe('soft');
    expect(kindAtD(rideAt('lotusLiftA', 0.05))).toBe('soft');
    expect(kindAtD(rideAt('lotusLiftA', 0.2))).toBe('hard');
    expect(kindAtD(rideAt('corkscrew', 0.5))).toBe('hard');
    expect(kindAtD(rideAt('skyTurnA', 0.5))).toBe('soft');
    expect(kindAtD(rideAt('whale', 0.5))).toBe('hard');
    expect(kindAtD(rideAt('nave', 0.5))).toBe('hard');
    expect(kindAtD(rideCrestD() + 60)).toBe('hard');
    expect(kindAtD(rideCrestD() + 100)).toBe('soft');
    expect(kindAtD(path.lapPlanar - 5)).toBe('soft');
    // "about s 165": the wall turns hard on the lift's first bend
    const firstHard = branch.points.findIndex((p) => p.wall === 'hard');
    expect(sOfPoint(firstHard)).toBeGreaterThan(150);
    expect(sOfPoint(firstHard)).toBeLessThan(200);
  });

  it('is deterministic: two spline builds sample identically', () => {
    const again = new TrackSpline([buildRideMain()]);
    const a = createTrackSample();
    const b = createTrackSample();
    for (let s = 0; s < L; s += 61.7) {
      spline.sampleAt(0, s, 3, a);
      again.sampleAt(0, s, 3, b);
      expect(b).toEqual(a);
    }
  });
});

// ───────────────────────────── AC-01 lap length ─────────────────────────────

describe('AC-01 lap length', () => {
  it('is 4866 m within 1 % (4817 to 4915)', () => {
    expect(L).toBeGreaterThan(4817);
    expect(L).toBeLessThan(4915);
    expect(Math.abs(L - 4866)).toBeLessThan(2); // the measured 4865.64
  });

  it('is the length RIDE_LAP_M quotes', () => {
    expect(Math.abs(RIDE_LAP_M - L) / L).toBeLessThan(0.01);
  });

  // Part 8 owns trackCatalog.ts. Until it quotes the new lap this is red (the shipped course said 5160).
  it('is the length the track catalogue quotes, within 1 % (needs Part 8)', () => {
    const quoted = TRACK_BY_ID.synesthesia.lengthM;
    expect(Math.abs(quoted - L) / L, `catalog lengthM ${quoted}, measured ${L.toFixed(1)}`).toBeLessThan(0.01);
  });
});

// ───────────────────────────── AC-02 pace: turning and straights ─────────────────────────────

describe('AC-02 turning and straights', () => {
  const flat = kappa.map((k) => Math.abs(k) < 1 / 400);
  const runs = circularRuns(flat);

  it('turns at least 1850 degrees a lap (design 1931)', () => {
    let turn = 0;
    for (let i = 0; i < N; i++) turn += Math.abs(wrapAngle(rows[(i + 1) % N]!.heading - rows[i]!.heading));
    expect(turn * RAD).toBeGreaterThanOrEqual(1850);
  });

  it('has radius over 400 m on at most 28 % of the lap (design 24.7 %)', () => {
    const share = flat.filter(Boolean).length / N;
    expect(share).toBeLessThanOrEqual(0.28);
    expect(share).toBeGreaterThan(0.2); // the superjump chain and the tomb corridor are real straights: guard a bad edit
  });

  it('has one long straight run, the superjump chain, and every other run is at most 160 m', () => {
    const sorted = [...runs].sort((a, b) => b.length - a.length);
    const longest = sorted[0]!;
    expect(longest.length).toBeLessThanOrEqual(850);
    // vortex exit (s 4188) through the climb, lip, flight, splash and basin, across the line
    expect(longest.start).toBeGreaterThanOrEqual(4150);
    expect(longest.start).toBeLessThan(4300);
    expect(longest.length).toBeGreaterThan(700);
    const others = sorted.slice(1);
    for (const r of others) expect(r.length, `run at s ${r.start}`).toBeLessThanOrEqual(160);
    // design: the tomb corridor (140 m) and the melt drop (86 m) are the next two
    const next = others.filter((r) => r.length >= 60).map((r) => r.length).sort((a, b) => b - a);
    expect(next.length).toBeGreaterThanOrEqual(2);
    expect(next[0]).toBeGreaterThan(120);
    expect(next[0]).toBeLessThanOrEqual(160);
    expect(others.some((r) => r.start >= 3600 && r.start <= 3700)).toBe(true); // the tomb corridor
  });
});

// ───────────────────────────── AC-03 radius ─────────────────────────────

describe('AC-03 radius', () => {
  it('has no main radius under 70 m by the tracks-layout formula (design 73.1)', () => {
    const { r, s } = minRadiusByLayoutFormula();
    expect(r, `tightest at s ${s.toFixed(0)}`).toBeGreaterThanOrEqual(70);
    expect(r).toBeLessThan(80); // the Bell Tower R78 and the corkscrew R80 are authored; a change here is a design change
  });

  it('is under R150 for at least 55 % of the lap (design 62.9 %)', () => {
    let under = 0;
    for (let i = 0; i < N; i++) if (radiusAt(i) < 150) under++;
    expect(under / N).toBeGreaterThanOrEqual(0.55);
  });
});

// ───────────────────────────── AC-04 over and under ─────────────────────────────

describe('AC-04 the lap passes over and under itself', () => {
  interface Cluster { a0: number; a1: number; b0: number; b1: number; gap: number; atA: number; atB: number; aHigher: boolean }
  const nodes = spline.samples(0);
  const pairs: Array<{ a: number; b: number; dy: number; aHigher: boolean }> = [];
  for (let i = 0; i < nodes.length; i += 2) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j += 2) {
      const b = nodes[j]!;
      if (Math.abs(wrapDelta(a.s, b.s, L)) < 160) continue;
      if (Math.hypot(a.x - b.x, a.z - b.z) > a.w + b.w - 1) continue; // the water surfaces overlap in plan
      pairs.push({ a: a.s, b: b.s, dy: Math.abs(a.y - b.y), aHigher: a.y > b.y });
    }
  }
  const clusters: Cluster[] = [];
  for (const p of pairs) {
    let c = clusters.find((k) => Math.abs(k.a1 - p.a) < 60 && p.b > k.b0 - 60 && p.b < k.b1 + 60);
    if (!c) clusters.push((c = { a0: p.a, a1: p.a, b0: p.b, b1: p.b, gap: p.dy, atA: p.a, atB: p.b, aHigher: p.aHigher }));
    c.a0 = Math.min(c.a0, p.a);
    c.a1 = Math.max(c.a1, p.a);
    c.b0 = Math.min(c.b0, p.b);
    c.b1 = Math.max(c.b1, p.b);
    if (p.dy < c.gap) { c.gap = p.dy; c.atA = p.a; c.atB = p.b; c.aHigher = p.aHigher; }
  }

  it('crosses itself in exactly 3 places, with gaps 50.9, 21.1 and 22.6 m (within 2 m)', () => {
    expect(clusters.length).toBe(3);
    const gaps = clusters.map((c) => c.gap).sort((a, b) => b - a);
    expect(Math.abs(gaps[0]! - 50.9)).toBeLessThan(2);
    expect(Math.abs(gaps[1]! - 22.6)).toBeLessThan(2);
    expect(Math.abs(gaps[2]! - 21.1)).toBeLessThan(2);
  });

  it('has no main-over-main pair under 18 m (keeps vault capture and the beat camera clear)', () => {
    expect(pairs.length).toBeGreaterThan(500);
    expect(Math.min(...pairs.map((p) => p.dy))).toBeGreaterThanOrEqual(18);
  });

  it('is what RIDE_STACKS says: the stretches and the gaps', () => {
    expect(RIDE_STACKS.length).toBe(3);
    for (const stack of RIDE_STACKS) {
      const c = clusters.find((k) => {
        const upper = k.aHigher ? [k.a0, k.a1] : [k.b0, k.b1];
        return Math.abs(upper[0]! - stack.upper[0]) < 20 && Math.abs(upper[1]! - stack.upper[1]) < 20;
      });
      expect(c, `stack ${stack.id}`).toBeDefined();
      const lower = c!.aHigher ? [c!.b0, c!.b1] : [c!.a0, c!.a1];
      expect(Math.abs(lower[0]! - stack.lower[0])).toBeLessThan(20);
      expect(Math.abs(lower[1]! - stack.lower[1])).toBeLessThan(20);
      expect(Math.abs(c!.gap - stack.gap)).toBeLessThan(0.6);
    }
  });
});

// ───────────────────────────── AC-05 bank and slope ─────────────────────────────

describe('AC-05 bank and slope', () => {
  it('banks at most 22 degrees, in the control points and in the built surface', () => {
    for (const p of branch.points) expect(Math.abs(p.bank ?? 0)).toBeLessThanOrEqual(22);
    expect(Math.max(...rows.map((r) => Math.abs(r.bankDeg)))).toBeLessThanOrEqual(22.05);
  });

  it('keeps the lowest banked water edge at least 0.3 m over the sea (design 0.48 at s 3930)', () => {
    let low = Infinity;
    let at = 0;
    for (const r of rows) {
      if (Math.abs(r.bankDeg) <= 1) continue;
      const edge = r.y - r.halfWidth * Math.abs(r.bankTan);
      if (edge < low) { low = edge; at = r.s; }
    }
    expect(low, `at s ${at}`).toBeGreaterThanOrEqual(0.3);
  });

  it('climbs at most 13 degrees', () => {
    expect(Math.max(...rows.map((r) => r.pitchDeg))).toBeLessThanOrEqual(13);
    expect(Math.max(...rows.map((r) => r.pitchDeg))).toBeGreaterThan(11); // the 12 degree light waterfall
  });

  it('falls at most 20 degrees except the superjump face (35.3 degrees, from the crest on)', () => {
    const crest = sOfD(rideCrestD());
    for (const r of rows) {
      if (r.s < crest - 2 || r.s > crest + 160) expect(r.pitchDeg, `s ${r.s}`).toBeGreaterThanOrEqual(-20);
    }
    const face = Math.min(...rows.filter((r) => r.s >= crest - 2 && r.s <= crest + 160).map((r) => r.pitchDeg));
    expect(face).toBeLessThan(-34);
    expect(face).toBeGreaterThan(-36.5);
    // the three gentle drops of the design (19, 11, 10 degrees): nothing steeper than the face elsewhere
    expect(Math.min(...rows.filter((r) => r.s < crest - 2).map((r) => r.pitchDeg))).toBeGreaterThanOrEqual(-20);
  });
});

describe('AC-05 the drops are gentle on purpose (design risk 5: a steeper Melt Drop threw the field 36 m into the walls)', () => {
  const steepestFall = (s0: number, s1: number): number => Math.min(...rows.filter((r) => r.s >= s0 && r.s <= s1).map((r) => r.pitchDeg));
  it('falls 19 degrees down the Melt Drop, 11 into the whale belly and 10 out of the blowhole', () => {
    expect(steepestFall(569, 661)).toBeLessThan(-18);
    expect(steepestFall(569, 661)).toBeGreaterThan(-19.5);
    expect(steepestFall(2601, 2841)).toBeLessThan(-10.5);
    expect(steepestFall(2601, 2841)).toBeGreaterThan(-12);
    expect(steepestFall(2841, 2877)).toBeLessThan(-9.5);
    expect(steepestFall(2841, 2877)).toBeGreaterThan(-11);
  });

  it('climbs gently everywhere but the light waterfall: at most 8 degrees before the vortex exit', () => {
    expect(Math.max(...rows.filter((r) => r.s < 4180).map((r) => r.pitchDeg))).toBeLessThanOrEqual(8);
    expect(Math.max(...rows.filter((r) => r.s >= 4182 && r.s <= 4430).map((r) => r.pitchDeg))).toBeGreaterThan(11.5);
  });
});

// ───────────────────────────── AC-06 event density ─────────────────────────────

type EventKind = 'turn' | 'slope' | RideLandmark['event'];
interface Ev { s: number; kind: EventKind }

/** Turn onsets (curvature crosses 1/400 or flips sign) and slope onsets (grade at least 5 % with at least 3 m of height). */
function geometryEvents(): Ev[] {
  const out: Ev[] = [];
  const turn = kappa.map((k) => (Math.abs(k) >= 1 / 400 ? Math.sign(k) : 0));
  for (let i = 0; i < N; i++) {
    if (turn[i] !== 0 && turn[i] !== turn[(i - 1 + N) % N]) out.push({ s: i * STEP, kind: 'turn' });
  }
  const a = createTrackSample();
  const b = createTrackSample();
  const grade: number[] = [];
  for (let i = 0; i < N; i++) {
    spline.sampleAt(0, i * STEP, 0, a);
    spline.sampleAt(0, (i + 1) * STEP, 0, b);
    grade.push((b.y - a.y) / Math.hypot(b.cx - a.cx, b.cz - a.cz));
  }
  let i = 0;
  while (i < N) {
    const sign = Math.abs(grade[i]!) >= 0.05 ? Math.sign(grade[i]!) : 0;
    if (sign === 0) { i++; continue; }
    let j = i;
    let rise = 0;
    while (j < N && Math.sign(grade[j]!) === sign && Math.abs(grade[j]!) >= 0.05) { rise += Math.abs(grade[j]!) * STEP; j++; }
    if (rise >= 3) out.push({ s: i * STEP, kind: 'slope' });
    i = j;
  }
  return out;
}

/** Events within 30 m of the first of a group count once. Returns the group starts in lap order. */
function countOnce(events: readonly Ev[]): number[] {
  const sorted = events.map((e) => e.s).sort((a, b) => a - b);
  const out: number[] = [];
  for (const s of sorted) if (out.length === 0 || s - out[out.length - 1]! > 30) out.push(s);
  // a group that straddles the line
  if (out.length > 1 && out[0]! + L - out[out.length - 1]! <= 30) out.pop();
  return out;
}

function gapsOf(starts: readonly number[]): number[] {
  return starts.map((s, i) => (starts[(i + 1) % starts.length]! - s + L) % L || L);
}

const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
const inside = (starts: readonly number[], s0: number, s1: number): number => starts.filter((s) => s >= s0 && s <= s1).length;

const geometry = geometryEvents();

describe('AC-06 event density on the main loop (geometry plus the design\'s planned items)', () => {
  const planned: Ev[] = RIDE_PLANNED_EVENTS.map((e) => ({ s: e.s, kind: e.kind }));
  const geometryOnly = countOnce(geometry);
  const withPlan = countOnce([...geometry, ...planned]);

  it('the geometry alone leaves exactly the gaps the design fills with items: the corkscrew and the splash basin', () => {
    const gaps = gapsOf(geometryOnly);
    const long = geometryOnly.filter((_, i) => gaps[i]! > 450);
    expect(long.length).toBe(2);
    // corkscrew: its climb starts at about s 1096 and the next event is the sky ribbon at about 1762
    expect(long.some((s) => s > 1000 && s < 1200)).toBe(true);
    // superjump: the fall face at about s 4446 and then the first bend, 150 m into the next lap
    expect(long.some((s) => s > 4400 && s < 4500)).toBe(true);
  });

  it('has no gap over 450 m with the planned items, and a median gap of at most 120 m', () => {
    const gaps = gapsOf(withPlan);
    const worst = Math.max(...gaps);
    const at = withPlan[gaps.indexOf(worst)]!;
    expect(worst, `longest gap starts at s ${at.toFixed(0)}`).toBeLessThanOrEqual(450);
    expect(median(gaps)).toBeLessThanOrEqual(120);
  });

  it('holds at least 4 events in the corkscrew (s 1000-1756) and 3 in the Bell Tower (s 3038-3529)', () => {
    expect(inside(withPlan, 1000, 1756)).toBeGreaterThanOrEqual(4);
    expect(inside(withPlan, 3038, 3529)).toBeGreaterThanOrEqual(3);
    // and they need the items: the geometry alone has only the climb in the corkscrew and the descent in the tower
    expect(inside(geometryOnly, 1000, 1756)).toBeLessThan(4);
    expect(inside(geometryOnly, 3038, 3529)).toBeLessThan(3);
  });

  it('plans only events that lie on the lap, in the ride they belong to', () => {
    expect(RIDE_PLANNED_EVENTS.length).toBeGreaterThan(30);
    for (const e of RIDE_PLANNED_EVENTS) {
      expect(e.s).toBeGreaterThanOrEqual(0);
      expect(e.s).toBeLessThanOrEqual(L);
    }
    // every kind of the rule is represented by at least one planned item
    const kinds = new Set(RIDE_PLANNED_EVENTS.map((e) => e.kind));
    for (const k of ['ramp', 'booster', 'fork', 'rejoin', 'enclosed', 'curtain', 'smashable'] as const) expect(kinds.has(k), k).toBe(true);
  });
});

/** The course as assembled by Part 8: true once createSynesthesiaLayout() builds this ride rather than v0.2.0. */
function assembledRide(): TrackLayout | null {
  const layout = createSynesthesiaLayout();
  const main = layout.branches[0];
  return main && main.name === 'Synesthesia Rapids' && Math.abs(new TrackSpline(layout.branches).mainLength - L) < 5 ? layout : null;
}
const assembled = assembledRide();

describe('AC-06 event density on the assembled course', () => {
  it.runIf(assembled !== null)('has no gap over 450 m, a median gap of at most 120 m, and 4 and 3 events in the corkscrew and tower', () => {
    const layout = assembled!;
    const sp = new TrackSpline(layout.branches);
    const events: Ev[] = [...geometry];
    for (const r of layout.ramps) if (r.branch === 0) events.push({ s: r.s, kind: 'ramp' });
    for (const b of layout.boosters) if (b.branch === 0) events.push({ s: b.s0, kind: 'booster' });
    for (const c of layout.curtains) if (c.branch === 0) events.push({ s: c.s, kind: 'curtain' });
    for (const d of layout.destructibles) if (d.branch === 0) events.push({ s: d.s, kind: 'smashable' });
    for (const t of layout.tunnels) if (t.branch === 0) events.push({ s: t.s0, kind: 'enclosed' }, { s: t.s1, kind: 'enclosed' });
    for (let b = 1; b < sp.branchCount; b++) {
      const info = sp.branchInfo(b);
      events.push({ s: info.entryMainS, kind: 'fork' }, { s: info.exitMainS, kind: 'rejoin' });
    }
    const starts = countOnce(events);
    const gaps = gapsOf(starts);
    const worst = Math.max(...gaps);
    expect(worst, `longest gap starts at s ${starts[gaps.indexOf(worst)]!.toFixed(0)}`).toBeLessThanOrEqual(450);
    expect(median(gaps)).toBeLessThanOrEqual(120);
    expect(inside(starts, 1000, 1756)).toBeGreaterThanOrEqual(4);
    expect(inside(starts, 3038, 3529)).toBeGreaterThanOrEqual(3);
  });
});

// ───────────────────────────── the landmark table sits on the geometry ─────────────────────────────

describe('ride landmarks sit on the built geometry', () => {
  const segs = (names: RideSegmentName[]): [number, number] => [
    sOfD(path.marks[names[0]!].d0), sOfD(path.marks[names[names.length - 1]!].d1),
  ];
  const RIDE_SEGS: Record<string, RideSegmentName[]> = {
    splashdown: ['basin'], lotusLift: ['lotusLiftA', 'lotusLiftB'], meltDrop: ['meltDrop'], halfPipe: ['halfPipe'],
    corkscrew: ['corkscrew'], skyRibbon: ['skyMobius'], coaster: ['skyTurnA', 'skyEast', 'skyTurnB'], swallowed: ['whale'],
    roseWindow: ['roseFall'], organNave: ['nave'], bellTower: ['bellLoop'], crypt: ['crypt'], vortex: ['vortex'],
    superjump: ['lightfall', 'superjump'],
  };

  it('names 14 rides that start where the last ended and cover the whole lap', () => {
    expect(RIDE_RIDES.length).toBe(14);
    expect(RIDE_RIDES[0]!.s0).toBe(0);
    expect(RIDE_RIDES[RIDE_RIDES.length - 1]!.s1).toBe(RIDE_LAP_M);
    for (let i = 1; i < RIDE_RIDES.length; i++) expect(RIDE_RIDES[i]!.s0).toBe(RIDE_RIDES[i - 1]!.s1);
    expect(RIDE_RIDES.map((r) => r.name)).toEqual([
      'Splashdown Lagoon', 'Lotus Lift', 'Melt Drop', 'Tie-Dye Half-Pipe', 'Jellyfish Corkscrew', 'Mobius Sky Ribbon',
      'Skywhale Coaster', 'Swallowed', 'Blowhole and Rose Window', 'Organ Nave', 'Bell Tower Helix',
      'Sunken Crypt and Tomb Corridor', 'Kaleidoscope Vortex', 'Ego-Death Superjump',
    ]);
  });

  it('puts every ride boundary on the planar segment end it names (within 1.5 m)', () => {
    for (const ride of RIDE_RIDES) {
      const [s0, s1] = segs(RIDE_SEGS[ride.id]!);
      expect(Math.abs(ride.s0 - s0), `${ride.id} start`).toBeLessThan(1.5);
      expect(Math.abs(Math.min(ride.s1, L) - s1), `${ride.id} end`).toBeLessThan(1.5);
    }
  });

  it('puts the ramps, lip, crest, climb, boosters, landing zones and calm spots where the plan says', () => {
    const near = (a: number, b: number, tol: number, what: string): void => expect(Math.abs(a - b), `${what}: ${a} vs ${b.toFixed(1)}`).toBeLessThan(tol);
    near(RIDE_LANDMARKS.heartRamp.s, sOfD(rideAt('whale', 0.44)), 2, 'heart ramp');
    near(RIDE_LANDMARKS.organRamp.s, sOfD(rideAt('nave', 0.12)), 2, 'organ ramp');
    near(RIDE_LANDMARKS.crest.s, sOfD(rideCrestD()), 1.5, 'crest');
    near(RIDE_LANDMARKS.lip.s, sOfD(rideCrestD()) - 18, 1.5, 'lip is 18 m before the crest');
    near(RIDE_LANDMARKS.lightfall.s, sOfD(rideClimbD()), 1.5, 'climb start');
    near(RIDE_BOOSTER_S[0]![0], sOfD(rideAt('lotusLiftA', 0.25)), 2, 'lift jets start');
    near(RIDE_BOOSTER_S[0]![1], sOfD(rideAt('lotusLiftB', 0.85)), 3, 'lift jets end');
    near(RIDE_BOOSTER_S[1]![0], sOfD(rideAt('corkscrew', 0.08)), 2, 'updraft start');
    near(RIDE_BOOSTER_S[1]![1], sOfD(rideAt('corkscrew', 0.7)), 5, 'updraft end');
    const lip = sOfD(rideCrestD()) - 18;
    near(RIDE_CALM_S[0]!, sOfD(rideClimbD()) - 70, 2, 'calm 1');
    near(RIDE_CALM_S[1]!, sOfD(rideClimbD()) + 60, 2, 'calm 2');
    near(RIDE_CALM_S[2]!, lip, 1.5, 'calm 3 is the lip');
    near(RIDE_LANDING_ZONE_S[0]![0], sOfD(rideCrestD()) + 70, 2, 'splash zone start');
    near(RIDE_LANDING_ZONE_S[2]![0], sOfD(path.marks.meltDrop.d0 + 20), 2, 'melt drop zone start');
    near(RIDE_LANDING_ZONE_S[2]![1], sOfD(path.marks.meltDrop.d1 + 90), 2, 'melt drop zone end');
    near(RIDE_LANDING_ZONE_S[3]![0], sOfD(rideAt('whale', 0.86)), 2, 'whale-to-nave zone start');
    near(RIDE_LANDING_ZONE_S[3]![1], sOfD(rideAt('nave', 0.2)), 2, 'whale-to-nave zone end');
    expect(RIDE_LANDING_ZONE_S[0]![1]).toBe(RIDE_LAP_M);
    near(RIDE_ZONE_S.mobius, RIDE_RIDES[4]!.s0, 1, 'zone mobius at the corkscrew');
    expect(RIDE_ZONE_S.ego).toBeGreaterThan(RIDE_RIDES[12]!.s0);
    expect(RIDE_ZONE_S.ego).toBeLessThan(RIDE_RIDES[12]!.s1); // the middle of the vortex
  });

  it('keeps the beat swell flat at the three calm spots of the superjump run, and nowhere else', () => {
    expect(RIDE_CALM_S).toEqual([4112, 4242, 4412]);
  });

  it('fits the two bass ramps and the lip inside the channel (the layout test rule: |u| + half footprint <= halfWidth - 0.4)', () => {
    const q = createTrackSample();
    const fit = (s: number, u: number, width: number): number => {
      spline.sampleAt(0, s, 0, q);
      return q.halfWidth - 0.4 - (Math.abs(u) + width / 2);
    };
    expect(fit(RIDE_LANDMARKS.heartRamp.s, RIDE_LANDMARKS.heartRamp.u, 24)).toBeGreaterThanOrEqual(0);
    expect(fit(RIDE_LANDMARKS.organRamp.s, RIDE_LANDMARKS.organRamp.u, 26)).toBeGreaterThanOrEqual(0);
    expect(fit(RIDE_LANDMARKS.lip.s, RIDE_LANDMARKS.lip.u, 40)).toBeGreaterThanOrEqual(0);
  });

  it('keeps every landmark on the lap and every range ordered', () => {
    for (const [name, l] of Object.entries(RIDE_LANDMARKS) as Array<[string, RideLandmark]>) {
      expect(l.branch, name).toBe(0);
      expect(l.s, name).toBeGreaterThanOrEqual(0);
      expect(l.s, name).toBeLessThanOrEqual(L);
      if (l.s1 !== undefined) {
        expect(l.s1, name).toBeGreaterThan(l.s);
        expect(l.s1, name).toBeLessThanOrEqual(L);
      }
      expect(l.note.length, name).toBeGreaterThan(10);
    }
  });

  it('puts the secret mouths and rejoins in the order and on the sides of the design (appendix C)', () => {
    const m = RIDE_LANDMARKS;
    const door = (l: RideLandmark): [number, number, number] => [l.s, l.s1!, l.side!];
    expect(door(m.mouthRabbit)).toEqual([440, 505, 1]);
    expect(door(m.mouthGrotto)).toEqual([648, 712, -1]);
    expect(door(m.mouthThirdEye)).toEqual([2250, 2345, 1]);
    expect(door(m.mouthUnderside)).toEqual([1824, 1880, 1]);
    expect(door(m.mouthHeart)).toEqual([2735, 2790, 1]);
    expect(door(m.mouthMirror)).toEqual([2996, 3062, 1]);
    expect(door(m.mouthOrgan)).toEqual([2950, 3000, -1]);
    // each exit lies downstream of its mouth, except the lap-3 Lotus Crown, which lands on the lip of the Melt Drop
    expect(m.exitRabbit.s).toBeGreaterThan(m.mouthRabbit.s1!);
    expect(m.exitGrotto.s).toBeGreaterThan(m.mouthGrotto.s1!);
    expect(m.exitUnderside.s).toBeGreaterThan(m.mouthUnderside.s1!);
    expect(m.exitThirdEye.s).toBeGreaterThan(m.mouthThirdEye.s1!);
    expect(m.exitMirror.s).toBeGreaterThan(m.mouthMirror.s1!);
    expect(m.exitOrgan.s).toBeGreaterThan(m.mouthOrgan.s1!);
    // route I (lap 3) lands on the lip of the Melt Drop, 500 m on from its petal ramp at s 74
    expect(m.exitBloom.s).toBeGreaterThanOrEqual(RIDE_RIDES[2]!.s0);
    expect(m.exitBloom.s1!).toBeLessThanOrEqual(RIDE_RIDES[2]!.s1);
    // the two corridor exits and the Organ ramp are in the tomb corridor, past its start
    expect(m.exitOrgan.s).toBeGreaterThanOrEqual(m.corridorStart.s);
    expect(m.exitMirror.s).toBeGreaterThanOrEqual(m.corridorStart.s);
    expect(m.corridorStart.s).toBeCloseTo(3639, 0);
    // the corridor is 150 m of straight at the end of the crypt
    expect(sOfD(path.marks.crypt.d1) - m.corridorStart.s).toBeGreaterThan(145);
    expect(sOfD(path.marks.crypt.d1) - m.corridorStart.s).toBeLessThan(155);
  });

  it('puts each long arc\'s centre where the plan says (within 1.5 m of every arc point)', () => {
    const arcOf: Record<keyof typeof RIDE_ARC_CENTRES, RideSegmentName> = {
      liftA: 'lotusLiftA', liftB: 'lotusLiftB', corkscrew: 'corkscrew', bellTower: 'bellLoop', vortex: 'vortex',
    };
    for (const [key, seg] of Object.entries(arcOf) as Array<[keyof typeof RIDE_ARC_CENTRES, RideSegmentName]>) {
      const c = RIDE_ARC_CENTRES[key];
      const q = createTrackSample();
      const s0 = sOfD(path.marks[seg].d0) + 15;
      const s1 = sOfD(path.marks[seg].d1) - 15;
      for (let s = s0; s <= s1; s += 17) {
        spline.sampleAt(0, s, 0, q);
        expect(Math.abs(Math.hypot(q.cx - c.x, q.cz - c.z) - c.radius), `${key} at s ${s.toFixed(0)}`).toBeLessThan(1.5);
      }
    }
  });
});
