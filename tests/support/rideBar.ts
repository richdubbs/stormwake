/**
 * The measurable bar of the more-tracks job (docs/tracks/more-tracks/BRIEF.md section 2), as one helper every course reads.
 *
 *   const bar = measureBar(createFrostmawLayout(), SECRET_FACTS);   // numbers only, no assertions
 *   expectRideBar(createFrostmawLayout());                          // asserts bar items 1 to 5
 *   expectSecretBar(createFrostmawLayout(), SECRET_FACTS);          // asserts bar item 8 (the shape of the hidden routes)
 *
 * Everything is measured on the MAIN LOOP (branch 0) as the centreline of the real TrackSpline, so what is measured is what
 * the boats drive. Nothing here reads scenery; the layout is pure data. Deterministic: no clock, no random.
 *
 * DEFINITIONS (the numbers a course agent has to know; each one is exported as a constant so a test can quote it)
 *
 *   SAMPLES   The main loop is sampled every SAMPLE_STEP_M (10 m; the step is stretched a little so the samples close the loop
 *             exactly). A "lap length" is the spline's `mainLength`.
 *   RADIUS    Radius at a sample is the circumradius of the circle through the centreline points one sample before, at, and
 *             one sample after it (a 20 m chord), in the horizontal plane. Collinear points give Infinity. Sign: left or right
 *             comes from the cross product of the two chords (left = heading increasing, the layoutKit convention).
 *   OPEN      A sample is "open" when its radius is over OPEN_RADIUS_M (400 m). `shareOver400` is open samples / all samples.
 *             Bar 2: shareOver400 <= 0.30.
 *   STRAIGHT  A near-straight is a run of consecutive samples with radius over STRAIGHT_RADIUS_M (800 m). The loop wraps, so a
 *             run may cross the start line. Its length is the sample count times the step. `nearStraights` lists those longer
 *             than STRAIGHT_LIMIT_M (300 m). Bar 3: none, except ONE deliberate set piece of at most SET_PIECE_STRAIGHT_MAX_M
 *             (700 m) that the caller names (`opts.straightSetPiece`). This is measured on the spline the boats drive, which
 *             starts to bend some 40 m before an arc begins: a straight AUTHORED 600 m long reads about 515 m.
 *   TURN      A turn is a stretch of samples that all have radius <= TURN_MAX_RADIUS_M (300 m) and turn the same way, taken
 *             together with a following stretch turning the same way when the gap between them is under TURN_MERGE_GAP_M
 *             (40 m; a gap is any run of straighter samples, never a change of direction; measured the same way, an authored
 *             straight of up to about 50 m between two bends joins them). It COUNTS when its total change of
 *             heading (the tangent's, first sample to last, unwrapped) is at least TURN_MIN_DEG (30 degrees). A loop that
 *             never straightens (a circle of radius 300 m or less) is one turn of 360 degrees. Bar 4: at least 12 per lap.
 *   RELIEF    The elevation profile is the centreline's water height `q.y` at u = 0. `totalClimbM` and `totalDropM` are the sums
 *             of the rises and falls between consecutive samples (equal on a closed loop, give or take rounding). A CLIMB or
 *             DROP is found in two steps. First the profile is cut into swings: from one turning point to the next, where a
 *             turning point is confirmed only once the profile has moved SWING_M (8 m) back the other way (a ripple under 8 m
 *             never starts a swing). Then a swing counts as a climb (rising) or a drop (falling) when it holds a rise or fall of
 *             at least SWING_M within a window of SWING_WINDOW_M (300 m): a slope of 8 m spread over 600 m is not a climb.
 *             Bar 5: at least 3 climbs and drops together.
 *
 * Bar items 6, 7, 9 and 10 are gameplay and scenery facts that only the course's own tests can check; `measureBar` reports the
 * counts it can read from the layout (rings, checkpoints, the catastrophes' triggerLap, the hidden routes and their kinds of
 * hiding) so those tests do not each re-derive them.
 */
import { expect } from 'vitest';
import { createTrackSample, type TrackLayout } from '../../src/core/types';
import type { HidingKind, SecretFacts } from '../../src/tracks/layouts/secretFacts';
import { TRACK_BY_ID } from '../../src/tracks/trackCatalog';
import { TrackSpline } from '../../src/tracks/TrackSpline';

export const SAMPLE_STEP_M = 10;
export const OPEN_RADIUS_M = 400;
export const OPEN_SHARE_MAX = 0.3;
export const STRAIGHT_RADIUS_M = 800;
export const STRAIGHT_LIMIT_M = 300;
export const SET_PIECE_STRAIGHT_MAX_M = 700;
export const TURN_MAX_RADIUS_M = 300;
export const TURN_MIN_DEG = 30;
export const TURN_MERGE_GAP_M = 40;
export const TURNS_MIN = 12;
export const SWING_M = 8;
export const SWING_WINDOW_M = 300;
export const BIG_SWINGS_MIN = 3;
export const LENGTH_TOLERANCE = 0.02;
export const HIDDEN_ROUTES_MIN = 4;
export const HIDING_KINDS_MIN = 3;

export interface BarTurn {
  /** Main-loop distance of the turn's first sample, m. */
  s: number;
  /** Length of the turn from its first to its last sample (gaps merged in), m. */
  lengthM: number;
  /** Absolute change of heading, degrees. */
  headingDeg: number;
  /** Tightest radius among its samples, m. */
  minRadiusM: number;
  dir: 'left' | 'right';
}

export interface BarSwing {
  kind: 'climb' | 'drop';
  /** Main-loop distance where the best window (the stretch of the largest change within SWING_WINDOW_M) starts, m. */
  s: number;
  /** The largest rise (or fall, as a positive number) found within SWING_WINDOW_M inside the swing, m. */
  deltaM: number;
  /** Length of that best window, m (at most SWING_WINDOW_M). */
  windowM: number;
  /** The whole swing, turning point to turning point: its height (m) and its length (m). */
  swingM: number;
  swingSpanM: number;
}

export interface BarRun { s: number; lengthM: number }

export interface BarSecrets {
  /** Branches that carry a `secret` record. */
  count: number;
  /** The branch indices of those. */
  branches: number[];
  /** The distinct kinds of hiding named by the facts (empty when no facts were given). */
  kinds: HidingKind[];
  /** Facts that do not match the layout, each a plain sentence (empty when they all do). */
  problems: string[];
}

export interface RideBarMeasure {
  id: string;
  lengthM: number;
  laps: number;
  samples: number;
  stepM: number;
  shareOver400: number;
  /** Runs over STRAIGHT_RADIUS_M that are longer than STRAIGHT_LIMIT_M, longest first. */
  nearStraights: BarRun[];
  /** The longest run over STRAIGHT_RADIUS_M of any length, m. */
  longestStraightM: number;
  /** The counted turns (change of heading >= TURN_MIN_DEG), in lap order. */
  turns: BarTurn[];
  turnCount: number;
  totalClimbM: number;
  totalDropM: number;
  /** Highest minus lowest centreline height, m. */
  reliefM: number;
  /** Climbs and drops of SWING_M within SWING_WINDOW_M, in lap order. */
  swings: BarSwing[];
  climbCount: number;
  dropCount: number;
  rings: number;
  checkpoints: number;
  /** `triggerLap` of every catastrophe (1-based). */
  catastropheLaps: number[];
  secrets: BarSecrets;
}

// ───────────────────────────── geometry ─────────────────────────────

const DEG = Math.PI / 180;

/** Signed smallest difference b - a of two angles, radians in (-pi, pi]. */
function angleDelta(a: number, b: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

interface Profile {
  n: number;
  step: number;
  x: Float64Array;
  z: Float64Array;
  y: Float64Array;
  heading: Float64Array;
  /** Circumradius in m (Infinity when straight) and the way it turns: +1 left, -1 right, 0 straight. */
  radius: Float64Array;
  side: Int8Array;
  /** Change of heading from sample i to sample i + 1 (cyclic), radians. */
  dHeading: Float64Array;
}

function profileOf(spline: TrackSpline): Profile {
  const length = spline.mainLength;
  const n = Math.max(8, Math.round(length / SAMPLE_STEP_M));
  const step = length / n;
  const p: Profile = {
    n, step, x: new Float64Array(n), z: new Float64Array(n), y: new Float64Array(n), heading: new Float64Array(n),
    radius: new Float64Array(n), side: new Int8Array(n), dHeading: new Float64Array(n),
  };
  const q = createTrackSample();
  for (let i = 0; i < n; i++) {
    spline.sampleAt(0, i * step, 0, q);
    p.x[i] = q.cx; p.z[i] = q.cz; p.y[i] = q.y;
    p.heading[i] = Math.atan2(-q.tx, -q.tz); // 0 = toward -Z, positive = left, as layoutKit.Turtle
  }
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n, b = i, c = (i + 1) % n;
    const abx = p.x[b]! - p.x[a]!, abz = p.z[b]! - p.z[a]!;
    const bcx = p.x[c]! - p.x[b]!, bcz = p.z[c]! - p.z[b]!;
    const cross = abx * bcz - abz * bcx;
    const ab = Math.hypot(abx, abz), bc = Math.hypot(bcx, bcz), ac = Math.hypot(p.x[c]! - p.x[a]!, p.z[c]! - p.z[a]!);
    const area2 = Math.abs(cross);
    // circumradius R = |AB| |BC| |CA| / (4 area) = |AB| |BC| |CA| / (2 |cross|)
    p.radius[i] = area2 < 1e-9 ? Infinity : (ab * bc * ac) / (2 * area2);
    p.side[i] = area2 < 1e-9 ? 0 : cross < 0 ? 1 : -1; // layoutKit: a left turn has a negative cross in (x, z)
    p.dHeading[i] = angleDelta(p.heading[i]!, p.heading[c]!);
  }
  return p;
}

/** A cyclic run of equal flags / signs: `from` (sample index), `count` samples. */
interface Run { from: number; count: number; value: number }

/** Cut a cyclic sequence into runs of equal value, starting at a boundary so that no run crosses the seam. */
function cyclicRuns(values: ArrayLike<number>): Run[] {
  const n = values.length;
  let seam = -1;
  for (let i = 0; i < n; i++) if (values[i] !== values[(i + n - 1) % n]) { seam = i; break; }
  if (seam < 0) return [{ from: 0, count: n, value: values[0]! }];
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (let j = 0; j < n; j++) {
    const i = (seam + j) % n;
    if (cur && cur.value === values[i]) cur.count++;
    else { cur = { from: i, count: 1, value: values[i]! }; runs.push(cur); }
  }
  return runs;
}

function nearStraightRuns(p: Profile): BarRun[] {
  const flags = new Float64Array(p.n);
  for (let i = 0; i < p.n; i++) flags[i] = p.radius[i]! > STRAIGHT_RADIUS_M ? 1 : 0;
  return cyclicRuns(flags).filter((r) => r.value === 1).map((r) => ({ s: r.from * p.step, lengthM: r.count * p.step }));
}

function turnsOf(p: Profile): BarTurn[] {
  const sign = new Float64Array(p.n);
  for (let i = 0; i < p.n; i++) sign[i] = p.radius[i]! <= TURN_MAX_RADIUS_M ? p.side[i]! : 0;
  const runs = cyclicRuns(sign);
  if (runs.length === 1) {
    if (runs[0]!.value === 0) return [];
    const total = p.dHeading.reduce((a, b) => a + b, 0);
    const turn = describe(p, runs[0]!.from, p.n, runs[0]!.value);
    return Math.abs(total) / DEG >= TURN_MIN_DEG ? [{ ...turn, headingDeg: Math.abs(total) / DEG }] : [];
  }
  // groups of [turn run, (short gap, turn run)*] turning the same way
  interface Group { from: number; count: number; value: number }
  const groups: Group[] = [];
  const gapShort = (r: Run): boolean => r.value === 0 && r.count * p.step < TURN_MERGE_GAP_M;
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k]!;
    if (r.value === 0) continue;
    const last = groups[groups.length - 1];
    const prev = runs[k - 1];
    if (last && prev && gapShort(prev) && last.value === r.value && k >= 2 && runs[k - 2]!.value === last.value) {
      last.count += prev.count + r.count;
    } else groups.push({ from: r.from, count: r.count, value: r.value });
  }
  // the loop wraps: the last group may continue into the first across a short gap that sits at the seam
  if (groups.length >= 2) {
    const first = groups[0]!, last = groups[groups.length - 1]!;
    const seamGap = runs[0]!.value === 0 ? runs[0]! : runs[runs.length - 1]!.value === 0 ? runs[runs.length - 1]! : null;
    if (seamGap && first.value === last.value && gapShort(seamGap)) {
      last.count += seamGap.count + first.count;
      groups.shift();
    }
  }
  const out: BarTurn[] = [];
  for (const g of groups) {
    const turn = describe(p, g.from, g.count, g.value);
    if (turn.headingDeg >= TURN_MIN_DEG) out.push(turn);
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Heading change, length and tightest radius of `count` samples starting at `from`. */
function describe(p: Profile, from: number, count: number, side: number): BarTurn {
  let turned = 0;
  let minRadius = Infinity;
  for (let j = 0; j < count; j++) {
    const i = (from + j) % p.n;
    if (j < count - 1) turned += p.dHeading[i]!;
    if (p.side[i] === side && p.radius[i]! < minRadius) minRadius = p.radius[i]!;
  }
  return {
    s: from * p.step, lengthM: count * p.step, headingDeg: Math.abs(turned) / DEG, minRadiusM: minRadius,
    dir: side > 0 ? 'left' : 'right',
  };
}

function swingsOf(p: Profile): BarSwing[] {
  const n = p.n;
  // start at the lowest sample so no swing crosses the seam; close the loop by repeating it
  let low = 0;
  for (let i = 1; i < n; i++) if (p.y[i]! < p.y[low]!) low = i;
  const y: number[] = [];
  for (let j = 0; j <= n; j++) y.push(p.y[(low + j) % n]!);
  // zigzag with a hysteresis of SWING_M
  const spans: Array<[number, number]> = [];
  let pivot = 0, cand = 0, dir = 0;
  for (let j = 1; j < y.length; j++) {
    if (dir === 0) {
      if (y[j]! - y[pivot]! >= SWING_M) { dir = 1; cand = j; } else if (y[pivot]! - y[j]! >= SWING_M) { dir = -1; cand = j; }
    } else if (dir > 0) {
      if (y[j]! > y[cand]!) cand = j;
      else if (y[cand]! - y[j]! >= SWING_M) { spans.push([pivot, cand]); pivot = cand; dir = -1; cand = j; }
    } else if (y[j]! < y[cand]!) cand = j;
    else if (y[j]! - y[cand]! >= SWING_M) { spans.push([pivot, cand]); pivot = cand; dir = 1; cand = j; }
  }
  if (dir !== 0 && Math.abs(y[cand]! - y[pivot]!) >= SWING_M) spans.push([pivot, cand]);
  const window = Math.max(1, Math.floor(SWING_WINDOW_M / p.step));
  const out: BarSwing[] = [];
  for (const [from, to] of spans) {
    const rising = y[to]! > y[from]!;
    let best = 0, bestI = from, bestJ = from;
    for (let i = from; i < to; i++) {
      for (let j = i + 1; j <= Math.min(to, i + window); j++) {
        const d = rising ? y[j]! - y[i]! : y[i]! - y[j]!;
        if (d > best) { best = d; bestI = i; bestJ = j; }
      }
    }
    if (best >= SWING_M) {
      out.push({
        kind: rising ? 'climb' : 'drop', s: ((low + bestI) % n) * p.step, deltaM: best, windowM: (bestJ - bestI) * p.step,
        swingM: Math.abs(y[to]! - y[from]!), swingSpanM: (to - from) * p.step,
      });
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

// ───────────────────────────── the measurement ─────────────────────────────

/** The hidden routes of a layout against their facts: every mismatch as a sentence. */
function secretsOf(layout: TrackLayout, facts: readonly SecretFacts[]): BarSecrets {
  const branches: number[] = [];
  layout.branches.forEach((b, i) => { if (b.secret) branches.push(i); });
  const problems: string[] = [];
  const seen = new Set<number>();
  for (const f of facts) {
    const b = layout.branches[f.branch];
    if (!b || !b.secret) { problems.push(`fact "${f.id}" names branch ${f.branch}, which is not a hidden route`); continue; }
    if (seen.has(f.branch)) problems.push(`branch ${f.branch} has two facts`);
    seen.add(f.branch);
    if (b.secret.id !== f.id) problems.push(`branch ${f.branch}: fact id "${f.id}" is not the route's secret id "${b.secret.id}"`);
    if (b.secret.name !== f.name) problems.push(`branch ${f.branch}: fact name "${f.name}" is not the route's name "${b.secret.name}"`);
    if (f.clue.prop.trim() === '' || f.clue.description.trim() === '') problems.push(`branch ${f.branch}: the clue has no prop or no description`);
    if (f.hiding === 'event' && (f.lap === undefined || f.lap < 2 || f.lap > layout.laps)) {
      problems.push(`branch ${f.branch}: an 'event' route needs a lap from 2 to ${layout.laps}`);
    }
    if (f.hiding === 'nested' || f.entry === 'child') {
      const parent = b.secret.parent;
      if (parent === undefined || !layout.branches[parent]?.secret) {
        problems.push(`branch ${f.branch}: hiding 'nested' / entry 'child' need a hidden parent route (secret.parent), got ${String(parent)}`);
      }
    }
  }
  for (const i of branches) if (!seen.has(i) && facts.length > 0) problems.push(`branch ${i} ("${layout.branches[i]!.name}") is a hidden route with no fact`);
  return { count: branches.length, branches, kinds: [...new Set(facts.map((f) => f.hiding))], problems };
}

/** Every number of the bar that can be read from the layout alone. */
export function measureBar(layout: TrackLayout, facts: readonly SecretFacts[] = []): RideBarMeasure {
  const spline = new TrackSpline(layout.branches);
  const p = profileOf(spline);
  let open = 0;
  for (let i = 0; i < p.n; i++) if (p.radius[i]! > OPEN_RADIUS_M) open++;
  let climb = 0, drop = 0, lo = Infinity, hi = -Infinity;
  for (let i = 0; i < p.n; i++) {
    const d = p.y[(i + 1) % p.n]! - p.y[i]!;
    if (d > 0) climb += d; else drop -= d;
    lo = Math.min(lo, p.y[i]!); hi = Math.max(hi, p.y[i]!);
  }
  const runs = nearStraightRuns(p);
  const swings = swingsOf(p);
  const turns = turnsOf(p);
  return {
    id: layout.id, lengthM: spline.mainLength, laps: layout.laps, samples: p.n, stepM: p.step,
    shareOver400: open / p.n,
    nearStraights: runs.filter((r) => r.lengthM > STRAIGHT_LIMIT_M).sort((a, b) => b.lengthM - a.lengthM),
    longestStraightM: runs.reduce((m, r) => Math.max(m, r.lengthM), 0),
    turns, turnCount: turns.length,
    totalClimbM: climb, totalDropM: drop, reliefM: hi - lo,
    swings, climbCount: swings.filter((s) => s.kind === 'climb').length, dropCount: swings.filter((s) => s.kind === 'drop').length,
    rings: layout.rings.length, checkpoints: layout.checkpoints.length,
    catastropheLaps: layout.catastrophes.map((c) => c.triggerLap),
    secrets: secretsOf(layout, facts),
  };
}

// ───────────────────────────── the assertions ─────────────────────────────

/** A one-line summary for a test log (the numbers a final report quotes). */
export function barSummary(m: RideBarMeasure): string {
  const straights = m.nearStraights.map((r) => `${r.lengthM.toFixed(0)}@${r.s.toFixed(0)}`).join(',') || 'none';
  return `${m.id}: lap ${m.lengthM.toFixed(0)} m, over-400 share ${(m.shareOver400 * 100).toFixed(1)}%, near-straights over ${STRAIGHT_LIMIT_M} m ${straights}, ` +
    `longest ${m.longestStraightM.toFixed(0)} m, turns ${m.turnCount}, climbs ${m.climbCount} drops ${m.dropCount} ` +
    `(relief ${m.reliefM.toFixed(1)} m, total climb ${m.totalClimbM.toFixed(0)} m), hidden routes ${m.secrets.count}, ` +
    `hiding kinds ${m.secrets.kinds.length}, rings ${m.rings}, checkpoints ${m.checkpoints}, catastrophe laps ${m.catastropheLaps.join('/') || 'none'}`;
}

export interface RideBarOptions {
  /**
   * The name of the ONE deliberate set piece that is allowed to be a near-straight of up to SET_PIECE_STRAIGHT_MAX_M (bar 3).
   * Omit it and no near-straight over STRAIGHT_LIMIT_M is allowed.
   */
  straightSetPiece?: string;
}

/**
 * Bar items 1 to 5 on one layout. `catalogLengthM` defaults to the catalog's `lengthM` for the layout's id. Returns the
 * measurement so a test can log it (`barSummary`).
 */
export function expectRideBar(layout: TrackLayout, catalogLengthM?: number, opts: RideBarOptions = {}): RideBarMeasure {
  const m = measureBar(layout);
  const want = catalogLengthM ?? TRACK_BY_ID[layout.id].lengthM;
  // 1. lap length within 2 percent of the catalog figure, 3 laps
  expect(Math.abs(m.lengthM - want) / want, `lap length ${m.lengthM.toFixed(0)} m against the catalog's ${want} m (at most ${LENGTH_TOLERANCE * 100}% off)`)
    .toBeLessThanOrEqual(LENGTH_TOLERANCE);
  expect(m.laps, 'laps').toBe(3);
  // 2. at most 30 percent of the lap with radius over 400 m
  expect(m.shareOver400, `share of the lap with radius over ${OPEN_RADIUS_M} m`).toBeLessThanOrEqual(OPEN_SHARE_MAX);
  // 3. no near-straight over 300 m, except one named set piece of at most 700 m
  const named = (opts.straightSetPiece ?? '').trim() !== '';
  const allowed = named ? 1 : 0;
  expect(m.nearStraights.length, `near-straights (radius over ${STRAIGHT_RADIUS_M} m) longer than ${STRAIGHT_LIMIT_M} m: ${JSON.stringify(m.nearStraights)}`)
    .toBeLessThanOrEqual(allowed);
  for (const r of m.nearStraights) {
    expect(r.lengthM, `the set-piece straight "${opts.straightSetPiece}" at ${r.s.toFixed(0)} m`).toBeLessThanOrEqual(SET_PIECE_STRAIGHT_MAX_M);
  }
  // 4. at least 12 real turns per lap
  expect(m.turnCount, `turns of ${TURN_MIN_DEG} degrees or more at radius ${TURN_MAX_RADIUS_M} m or less`).toBeGreaterThanOrEqual(TURNS_MIN);
  // 5. real elevation change: at least 3 climbs or drops of 8 m or more within 300 m
  expect(m.climbCount + m.dropCount, `climbs and drops of ${SWING_M} m within ${SWING_WINDOW_M} m (relief ${m.reliefM.toFixed(1)} m)`)
    .toBeGreaterThanOrEqual(BIG_SWINGS_MIN);
  return m;
}

/**
 * Bar item 8 on one layout and its facts: at least 4 hidden routes, at least 3 kinds of hiding, a fact with a clue for
 * every route, none of them 'hunter' (rivals never take them), and no mismatch between the facts and the layout.
 */
export function expectSecretBar(layout: TrackLayout, facts: readonly SecretFacts[]): BarSecrets {
  const s = measureBar(layout, facts).secrets;
  expect(s.count, 'hidden routes').toBeGreaterThanOrEqual(HIDDEN_ROUTES_MIN);
  expect(facts.length, 'one fact per hidden route').toBe(s.count);
  expect(s.kinds.length, `kinds of hiding (${s.kinds.join(', ')})`).toBeGreaterThanOrEqual(HIDING_KINDS_MIN);
  expect(s.problems, 'facts that do not match the layout').toEqual([]);
  for (const i of s.branches) {
    const b = layout.branches[i]!;
    expect(b.kind, `branch ${i} kind`).toBe('alt');
    expect(b.secret!.ai ?? 'never', `branch ${i} rivals`).toBe('never');
  }
  return s;
}
