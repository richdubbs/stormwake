/**
 * Where a hidden route can REALLY be entered against where the wall is DRAWN open (the course review, part 2a).
 *
 * A level route leaves the main loop through a hole in its hard wall. Two things say where the hole is: the physics window
 * (`BranchDef.doorway`, read by TrackSpline.doorwayOpen) and the terrain, which leaves the wall out over `TerrainStyle.skips` (Caldera
 * also stands a rock face with an arch there). They used to be different numbers (a 79 to 121 m window against a 61 m cut), so a boat
 * could scrape through rock that was drawn solid. `gapReports` measures both from the real data so a test can hold them together.
 *
 * `enterable` is measured, not read: for every half metre of the main's wall it asks the real doorway test whether a hull centre
 * standing at the wall (from 4 m inside it to 1.5 m beyond it, afloat on the main's water) would be let through.
 */
import { expect } from 'vitest';
import { createTrackSample, type PlayableTrackId, type TrackLayout } from '../../src/core/types';
import { getTrackLayout } from '../../src/tracks/layouts';
import { TrackSpline } from '../../src/tracks/TrackSpline';
import { calderaTerrainStyle } from '../../src/tracks/scenery/caldera/terrainStyle';
import { frostmawTerrainStyle } from '../../src/tracks/scenery/frostmaw/terrainStyle';
import { kowloonTerrainStyle } from '../../src/tracks/scenery/kowloon/terrainStyle';
import type { SkipRange, TerrainStyle } from '../../src/tracks/scenery/terrain/styleTypes';
import { SECRET_FACTS as CALDERA_FACTS } from '../../src/tracks/layouts/caldera/secrets';
import { SECRET_FACTS as FROSTMAW_FACTS } from '../../src/tracks/layouts/frostmaw/secrets';
import { SECRET_FACTS as KOWLOON_FACTS } from '../../src/tracks/layouts/kowloon/secrets';
import type { SecretFacts } from '../../src/tracks/layouts/secretFacts';

export interface Range { s0: number; s1: number }

export interface GapReport {
  branch: number;
  name: string;
  side: -1 | 1;
  /** 'level': a hole in the wall. 'jump': entered in flight, no hole to draw. */
  entry: 'level' | 'jump';
  /** The physics window (BranchDef.doorway). */
  window: Range;
  /** The wall the terrain leaves out on the doorway's side over it, or null (no cut at all). */
  cut: Range | null;
  /** The main distances at which a hull standing at the wall would be let through, afloat, or null when nowhere. */
  enterable: Range | null;
}

const STYLES: Partial<Record<PlayableTrackId, TerrainStyle>> = {
  frostmaw: frostmawTerrainStyle, kowloon: kowloonTerrainStyle, caldera: calderaTerrainStyle,
};

const FACTS: Partial<Record<PlayableTrackId, readonly SecretFacts[]>> = {
  frostmaw: FROSTMAW_FACTS, kowloon: KOWLOON_FACTS, caldera: CALDERA_FACTS,
};

/** The wall skips the terrain style cuts for `layout` (what is drawn open), main loop only. */
export function drawnSkips(id: PlayableTrackId, layout: TrackLayout, spline: TrackSpline): SkipRange[] {
  const style = STYLES[id];
  if (!style) throw new Error(`no terrain style for ${id}`);
  style.prepare?.(layout, spline);
  return style.skips(layout, spline).filter((k) => k.branch === 0);
}

/** The main distances where the real doorway test lets an afloat hull centre through the wall on `side`. */
export function enterableRange(spline: TrackSpline, window: Range, side: -1 | 1, heights: readonly number[] = [0.3]): Range | null {
  const q = createTrackSample();
  const at = createTrackSample();
  let lo = Infinity;
  let hi = -Infinity;
  for (let s = window.s0 - 40; s <= window.s1 + 40; s += 0.5) {
    spline.sampleAt(0, s, 0, q);
    let ok = false;
    for (let du = -4; du <= 1.5 && !ok; du += 0.5) {
      const u = side * (q.halfWidth + du);
      const x = q.cx + q.rx * u;
      const z = q.cz + q.rz * u;
      // afloat: the water surface where the hull stands (a banked corner lifts the outside edge), plus the heights asked for
      const surface = spline.sampleAt(0, s, u, at).y;
      for (const dy of heights) if (spline.doorwayOpen(0, s, side, x, surface + dy, z, undefined, false)) { ok = true; break; }
    }
    if (ok) { lo = Math.min(lo, s); hi = Math.max(hi, s); }
  }
  return lo <= hi ? { s0: lo, s1: hi } : null;
}

/** One report per hidden route that has a doorway. */
export function gapReports(id: PlayableTrackId): GapReport[] {
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const skips = drawnSkips(id, layout, spline);
  const facts = FACTS[id]!;
  const out: GapReport[] = [];
  layout.branches.forEach((b, branch) => {
    if (!b.doorway) return;
    const d = b.doorway;
    const here = skips.filter((k) => (k.side === d.side || k.side === 0) && k.s1 > d.s0 - 10 && k.s0 < d.s1 + 10);
    const cut = here.length === 0 ? null : { s0: Math.min(...here.map((k) => k.s0)), s1: Math.max(...here.map((k) => k.s1)) };
    out.push({
      branch, name: b.name, side: d.side, entry: facts.find((f) => f.branch === branch)!.entry === 'level' ? 'level' : 'jump', window: { s0: d.s0, s1: d.s1 }, cut,
      enterable: enterableRange(spline, d, d.side),
    });
  });
  return out;
}

/** `a` within `b`, allowing `tol` metres at each end. */
export const within = (a: Range, b: Range, tol: number): boolean => a.s0 >= b.s0 - tol && a.s1 <= b.s1 + tol;

/**
 * The rules every course holds, for each hidden route with a doorway (the measured numbers are in the failure messages):
 *  1. a LEVEL route's physics window and the wall cut are the same range (the drawn gap IS the doorway);
 *  2. nowhere that the wall is drawn solid can a boat be let through (enterable lies inside the cut);
 *  3. the gap is worth drawing: the middle of the cut can be entered and at least half of the cut's length can;
 *  4. a JUMP route has no hole in the wall: no afloat hull centre is let through anywhere, and no cut is drawn.
 */
export function expectDoorwaysMatchDrawnGaps(id: PlayableTrackId): GapReport[] {
  const reports = gapReports(id);
  expect(reports.length, `${id} hidden routes with a doorway`).toBe(5);
  for (const r of reports) {
    const tag = `${id} "${r.name}" (branch ${r.branch}, ${r.entry}): window ${r.window.s0}-${r.window.s1}, cut ${r.cut ? `${r.cut.s0}-${r.cut.s1}` : 'none'}, enterable ${r.enterable ? `${r.enterable.s0}-${r.enterable.s1}` : 'nowhere'}`;
    if (r.entry === 'jump') {
      expect(r.cut, `${tag}: a jump route has no hole in the wall to draw`).toBeNull();
      expect(r.enterable, `${tag}: nothing afloat may pass a jump route's doorway`).toBeNull();
      continue;
    }
    expect(r.cut, `${tag}: a level route's wall must be cut`).not.toBeNull();
    const cut = r.cut!;
    // 1. one range
    expect(cut.s0, `${tag}: cut starts where the window starts`).toBe(r.window.s0);
    expect(cut.s1, `${tag}: cut ends where the window ends`).toBe(r.window.s1);
    // 2. nothing is enterable where the wall is drawn solid
    expect(r.enterable, `${tag}: the route can never be entered`).not.toBeNull();
    expect(within(r.enterable!, cut, 0.5), `${tag}: a hull gets through drawn rock`).toBe(true);
    // 3. the drawn gap is real
    const mid = (cut.s0 + cut.s1) / 2;
    expect(r.enterable!.s0 <= mid && mid <= r.enterable!.s1, `${tag}: the middle of the drawn gap cannot be entered`).toBe(true);
    expect((r.enterable!.s1 - r.enterable!.s0) / (cut.s1 - cut.s0), `${tag}: share of the drawn gap that can be entered`).toBeGreaterThanOrEqual(0.5);
  }
  return reports;
}
