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
import { LOCK_FLUSH_M, frostmawTerrainStyle } from '../../src/tracks/scenery/frostmaw/terrainStyle';
import { FROST_ROUTE_BRANCH } from '../../src/tracks/layouts/frostmaw/routes';
import { kowloonTerrainStyle } from '../../src/tracks/scenery/kowloon/terrainStyle';
import { ARCH_SEAM_M, archRange, mouthPlans } from '../../src/tracks/scenery/caldera/mouths';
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
  /** The wall drawn open on the doorway's side over it (the terrain's cut, or the arch of a course's own face), or null (no cut at all). */
  cut: Range | null;
  /** On a course that stands a rock face of its own in the terrain's cut (Caldera): the stretch that face replaces, else null. */
  face: Range | null;
  /** Open water past the doorway where the route runs flush against the loop and no wall is drawn (see FLUSH), else null. */
  flush: Range | null;
  /** The main distances at which a hull standing at the wall would be let through, afloat, or null when nowhere. */
  enterable: Range | null;
}

const STYLES: Partial<Record<PlayableTrackId, TerrainStyle>> = {
  frostmaw: frostmawTerrainStyle, kowloon: kowloonTerrainStyle, caldera: calderaTerrainStyle,
};

const FACTS: Partial<Record<PlayableTrackId, readonly SecretFacts[]>> = {
  frostmaw: FROSTMAW_FACTS, kowloon: KOWLOON_FACTS, caldera: CALDERA_FACTS,
};

/**
 * Caldera replaces the whole stretch its terrain cuts with a rock face of its own (caldera/mouths.ts) and opens an arch in that: the
 * drawn gap is the arch (with the seam where its feet come down), by branch. The face may reach further than the doorway, over wall the
 * hidden route's water would otherwise leave as a hole (tests/caldera-scenery checks that it stands to the water there).
 */
function archGaps(id: PlayableTrackId, layout: TrackLayout): Map<number, Range> {
  const out = new Map<number, Range>();
  if (id !== 'caldera') return out;
  for (const p of mouthPlans({ layout })) {
    const a = archRange(p);
    if (a) out.set(p.branch, { s0: a.s0 - ARCH_SEAM_M, s1: a.s1 + ARCH_SEAM_M });
  }
  return out;
}

/**
 * Where a hidden route runs flush against the loop past its own doorway there is no ground between the two waters, and the terrain
 * draws no wall: the Frostmaw Lock Cut past its lock gate (LOCK_FLUSH_M). That stretch is open water, not a doorway: the physics wall
 * still stands at the loop's edge there. It is taken out of the cut here and held to its own rules (below).
 */
const FLUSH: Partial<Record<PlayableTrackId, { branch: number; length: number }>> = { frostmaw: { branch: FROST_ROUTE_BRANCH.lock, length: LOCK_FLUSH_M } };

/** The main distances (every 4 m over `range`) where the water of `branch` does NOT come within `gap` m of the loop's edge on `side`. */
export function apartFromLoop(spline: TrackSpline, branch: number, side: -1 | 1, range: Range, gap = 1): number[] {
  const q = createTrackSample();
  const route = spline.samples(branch);
  const apart: number[] = [];
  for (let s = range.s0; s <= range.s1; s += 4) {
    spline.sampleAt(0, s, 0, q);
    const x = q.cx + q.rx * side * (q.halfWidth + gap);
    const z = q.cz + q.rz * side * (q.halfWidth + gap);
    if (!route.some((n) => Math.abs((x - n.x) * n.rz - (z - n.z) * n.rx) < 2 && Math.abs((x - n.x) * n.rx + (z - n.z) * n.rz) <= n.w)) apart.push(s);
  }
  return apart;
}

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
  const arches = archGaps(id, layout);
  const facts = FACTS[id]!;
  const out: GapReport[] = [];
  layout.branches.forEach((b, branch) => {
    if (!b.doorway) return;
    const d = b.doorway;
    const rule = FLUSH[id]?.branch === branch ? FLUSH[id] : undefined;
    const flush = rule ? skips.find((k) => k.side === d.side && k.s0 === d.s1 && k.s1 === d.s1 + rule.length) : undefined;
    const here = skips.filter((k) => k !== flush && (k.side === d.side || k.side === 0) && k.s1 > d.s0 - 10 && k.s0 < d.s1 + 10);
    const skipped = here.length === 0 ? null : { s0: Math.min(...here.map((k) => k.s0)), s1: Math.max(...here.map((k) => k.s1)) };
    const arch = arches.get(branch);
    out.push({
      branch, name: b.name, side: d.side, entry: facts.find((f) => f.branch === branch)!.entry === 'level' ? 'level' : 'jump', window: { s0: d.s0, s1: d.s1 },
      cut: arch ?? skipped, face: arch ? skipped : null, flush: flush ? { s0: flush.s0, s1: flush.s1 } : null,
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
 * Where a course stands its own face in the cut, "the cut" above is the arch of that face, and the face covers the whole window.
 * A flush stretch (FLUSH) starts where the window ends, lets nobody through (rule 2) and has the route's water beside the loop all along.
 */
export function expectDoorwaysMatchDrawnGaps(id: PlayableTrackId): GapReport[] {
  const reports = gapReports(id);
  const spline = new TrackSpline(getTrackLayout(id).branches);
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
    if (r.face) expect(within(r.window, r.face, 0), `${tag}: the face (${r.face.s0}-${r.face.s1}) must hold the whole window`).toBe(true);
    if (r.flush) expect(apartFromLoop(spline, r.branch, r.side, r.flush), `${tag}: past the doorway no wall is drawn, so the two waters must lie flush (ground between them at these distances)`).toEqual([]);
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
