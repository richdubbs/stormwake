/**
 * CALDERA ABYSS: where things are on the main loop, found from the course itself (no distance typed twice).
 *
 *   - `profileOf(ctx)`: the course sampled every 10 m (heading, radius, half width, water height, slope) and the zones read from it:
 *     corners, tight corners, squeezes, drops, the cave. Markers, arrows and the haze budget all read the same zones.
 *   - `geyserSites(ctx)`: the geysers of Geyser Bay. The layout's own jet boosters and stone ramps in the bay decide where the
 *     plumes stand; while the layout has none placed yet, the landmarks (the two straights of the bay) decide.
 */
import { clamp } from '../../../core/math';
import type { BuildContext } from '../kit/types';
import { SECTORS, STRETCHES, site } from './common';

export const PROFILE_STEP = 10;

/** True when main-loop distance `s` lies inside a drawn tunnel shell of the main loop (the cavern; the hidden routes' shells are on their own branches). */
export function inCave(ctx: BuildContext, s: number): boolean {
  for (const t of ctx.terrain.tunnels) if (t.def.branch === 0 && s >= t.def.s0 && s <= t.def.s1) return true;
  return false;
}

export interface Profile {
  /** Number of samples; sample i is at s = i * PROFILE_STEP. */
  readonly n: number;
  readonly lap: number;
  /** Heading (rad, unwrapped), half width (m), water height (m), turning radius (m, 1e6 on a straight; + left, - right). */
  readonly heading: Float64Array;
  readonly hw: Float64Array;
  readonly y: Float64Array;
  readonly radius: Float64Array;
}

const MEMO = new WeakMap<BuildContext, Profile>();

/** The course sampled every PROFILE_STEP metres (memoised per build). */
export function profileOf(ctx: BuildContext): Profile {
  const have = MEMO.get(ctx);
  if (have) return have;
  const lap = ctx.spline.mainLength;
  const n = Math.ceil(lap / PROFILE_STEP);
  const heading = new Float64Array(n + 1);
  const hw = new Float64Array(n + 1);
  const y = new Float64Array(n + 1);
  const radius = new Float64Array(n + 1);
  let prev = 0;
  for (let i = 0; i <= n; i++) {
    const f = site(ctx, i * PROFILE_STEP, 0, 0);
    let h = Math.atan2(-f.tx, -f.tz);
    if (i > 0) while (h - prev > Math.PI) h -= Math.PI * 2;
    if (i > 0) while (h - prev < -Math.PI) h += Math.PI * 2;
    heading[i] = h; hw[i] = f.halfWidth; y[i] = f.cy;
    prev = h;
  }
  for (let i = 0; i <= n; i++) {
    const a = Math.max(0, i - 2);
    const b = Math.min(n, i + 2);
    const dh = heading[b]! - heading[a]!;
    radius[i] = Math.abs(dh) < 1e-4 ? 1e6 : ((b - a) * PROFILE_STEP) / dh;
  }
  const p: Profile = { n, lap, heading, hw, y, radius };
  MEMO.set(ctx, p);
  return p;
}

export type ZoneKind = 'corner' | 'tight' | 'squeeze' | 'drop' | 'cave' | 'geyser';

export interface Zone { kind: ZoneKind; s0: number; s1: number; /** corners: +1 turns left, -1 right */ turn: 1 | -1 | 0 }

/** Radius under which a bend gets denser markers and arrows, and under which it counts as tight. */
export const CORNER_RADIUS = 300;
export const TIGHT_RADIUS = 130;

function runs(n: number, test: (i: number) => 0 | 1 | -1): Array<{ i0: number; i1: number; v: 1 | -1 }> {
  const out: Array<{ i0: number; i1: number; v: 1 | -1 }> = [];
  let start = -1;
  let cur: 0 | 1 | -1 = 0;
  for (let i = 0; i <= n; i++) {
    const v = i < n ? test(i) : 0;
    if (v !== cur) {
      if (cur !== 0 && start >= 0) out.push({ i0: start, i1: i - 1, v: cur });
      start = v !== 0 ? i : -1;
      cur = v;
    }
  }
  return out;
}

/** Corners, tight corners, squeezes and drops of the lap, merged and padded (zones start a little before what they mark). */
export function zonesOf(ctx: BuildContext): Zone[] {
  const p = profileOf(ctx);
  const out: Zone[] = [];
  const pad = 2;
  for (const r of runs(p.n, (i) => (Math.abs(p.radius[i]!) < CORNER_RADIUS ? (p.radius[i]! > 0 ? 1 : -1) : 0))) {
    let tight = false;
    for (let i = r.i0; i <= r.i1; i++) if (Math.abs(p.radius[i]!) < TIGHT_RADIUS) tight = true;
    out.push({ kind: tight ? 'tight' : 'corner', s0: Math.max(0, (r.i0 - pad) * PROFILE_STEP), s1: (r.i1 + pad) * PROFILE_STEP, turn: r.v });
  }
  // squeeze: much narrower than the water around it (half width at most 82 % of the mean over +-150 m)
  const win = 15;
  for (const r of runs(p.n, (i) => {
    let sum = 0; let c = 0;
    for (let k = -win; k <= win; k++) { const j = i + k; if (j >= 0 && j <= p.n) { sum += p.hw[j]!; c++; } }
    return p.hw[i]! < 0.82 * (sum / c) ? 1 : 0;
  })) out.push({ kind: 'squeeze', s0: Math.max(0, (r.i0 - pad) * PROFILE_STEP), s1: (r.i1 + pad) * PROFILE_STEP, turn: 0 });
  // drop: the water falls faster than 0.1 over 60 m (about six degrees)
  for (const r of runs(p.n, (i) => {
    const a = Math.max(0, i - 3);
    const b = Math.min(p.n, i + 3);
    return (p.y[a]! - p.y[b]!) / ((b - a) * PROFILE_STEP) > 0.1 ? 1 : 0;
  })) out.push({ kind: 'drop', s0: Math.max(0, (r.i0 - 4) * PROFILE_STEP), s1: (r.i1 + pad) * PROFILE_STEP, turn: 0 });
  return out.sort((a, b) => a.s0 - b.s0);
}

// ───────────────────────────── geysers ─────────────────────────────

export interface GeyserSite {
  /** Main-loop distance and lateral offset of the vent (+ right). */
  s: number;
  u: number;
  /** Full height of an eruption (m). */
  height: number;
  /** True for the Great Geyser (the one under the aerial chain of cores). */
  great: boolean;
  /** Stagger index of the eruption envelope. */
  index: number;
  /** True when the layout's own items placed it; false for the landmark fallbacks. */
  fromLayout: boolean;
  /** True when the plume stands on the racing line (a booster); false for the decorative vents on the banks. */
  onLine: boolean;
}

/**
 * The geysers of the bay. On the line: the layout's jet boosters and its stone ramps inside the bay (the plume stands where the
 * boat is thrown). The fallback for a layout that has not placed them is the landmarks: a modest mound on the first straight and the
 * Great Geyser at the start of the second (right of the centreline). Decorative vents always stand on the banks, off the line.
 */
export function geyserSites(ctx: BuildContext): GeyserSite[] {
  const bay = SECTORS.geyserBay;
  const out: GeyserSite[] = [];
  const great = STRETCHES.greatGeyserStraight;
  for (const b of ctx.layout.boosters) {
    if (b.branch !== 0 || b.kind !== 'jet' || b.s1 < bay.s0 || b.s0 > bay.s1) continue;
    const s = (b.s0 + b.s1) / 2;
    const isGreat = s >= great.s0 - 10 && s <= great.s1;
    out.push({ s, u: isGreat ? 9 : 0, height: isGreat ? 64 : 38, great: isGreat, index: out.length, fromLayout: true, onLine: true });
  }
  // a hidden route's own kicker (the Geyser Ledge's feeder) is a ramp, not a geyser
  const feeders = new Set(ctx.layout.branches.flatMap((b) => b.secret?.feederRamps ?? []));
  for (let i = 0; i < ctx.layout.ramps.length; i++) {
    const r = ctx.layout.ramps[i]!;
    if (feeders.has(i) || r.branch !== 0 || r.kind !== 'stone' || r.catastrophe || r.s < bay.s0 || r.s > bay.s1) continue;
    if (out.some((g) => Math.abs(g.s - r.s) < 40)) continue;
    const isGreat = r.s >= great.s0 - 10 && r.s <= great.s1;
    out.push({ s: r.s, u: r.u, height: isGreat ? 64 : 38, great: isGreat, index: out.length, fromLayout: true, onLine: true });
  }
  if (out.length === 0) {
    const m = STRETCHES.moundStraight;
    out.push({ s: m.s0 + (m.s1 - m.s0) * 0.35, u: 0, height: 38, great: false, index: 0, fromLayout: false, onLine: true });
    out.push({ s: great.s0 + 24, u: 9, height: 64, great: true, index: 1, fromLayout: false, onLine: true });
  }
  // decorative vents on the banks: a sinter cone each, steady steam, an eruption now and then (never on the line)
  const len = bay.s1 - bay.s0;
  for (let k = 0; k < 6; k++) {
    const s = bay.s0 + len * (0.08 + 0.16 * k) + (k % 2) * 22;
    if (out.some((g) => g.onLine && Math.abs(g.s - s) < 70)) continue;
    const f = site(ctx, s, 0, 0);
    const side = k % 2 === 0 ? -1 : 1;
    out.push({ s, u: side * (f.halfWidth + 16 + (k % 3) * 8), height: 26 + (k % 3) * 6, great: false, index: out.length, fromLayout: false, onLine: false });
  }
  return out;
}

/** Spacing of lit posts at distance s: the tightest of the zones that cover it (straights 36 m). */
export function spacingAt(s: number, zones: readonly Zone[], geysers: readonly GeyserSite[], spacing: { straight: number; corner: number; tight: number; hot: number }): number {
  let step = spacing.straight;
  for (const z of zones) {
    if (s < z.s0 || s > z.s1) continue;
    const v = z.kind === 'corner' ? spacing.corner : spacing.hot;
    // tight corners and every non-corner zone are 'hot'; plain corners are the middle spacing
    step = Math.min(step, z.kind === 'tight' ? spacing.tight : v);
  }
  for (const g of geysers) if (g.onLine && Math.abs(s - g.s) < 70) step = Math.min(step, spacing.hot);
  return clamp(step, 6, spacing.straight);
}
