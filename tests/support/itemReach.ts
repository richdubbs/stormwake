/**
 * Can every ring and pickup of a course be had without going through a wall or a prop (the course review, part 2a)?
 *
 * Static, in the track's own frame (branch, s, u): a pickup or a ring whose centre stands inside a cylinder, a breakable or a gate, or
 * outside the channel, is one nobody can collect, and a ring that is only half inside the walls is one nobody can fly through. Heights
 * are not judged here: the aerial ones hang over ramps, which belong to the ramp review.
 */
import { createTrackSample, type PlayableTrackId } from '../../src/core/types';
import { getTrackLayout } from '../../src/tracks/layouts';
import { TrackSpline } from '../../src/tracks/TrackSpline';

/** What a hull needs around a pickup's centre, m. */
export const PICKUP_CLEAR_M = 1.0;
/** The channel edge a ring or pickup must keep off, m. */
export const WALL_KEEP_M = 0.6;

export interface ItemProblem { what: string; branch: number; s: number; u: number; why: string }

export function itemProblems(track: PlayableTrackId): { checked: number; problems: ItemProblem[] } {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const q = createTrackSample();
  const problems: ItemProblem[] = [];
  let checked = 0;
  const hwAt = (branch: number, s: number): number => spline.sampleAt(branch, s, 0, q).halfWidth;
  // a point (branch, s, u) against every solid of the same branch; returns what it is inside, or null
  const insideSolid = (branch: number, s: number, u: number, clear: number): string | null => {
    for (const o of layout.obstacles) {
      if (o.branch !== branch) continue;
      if (Math.hypot(o.s - s, o.u - u) < o.radius + clear) return `inside the ${o.kind} at s ${o.s} u ${o.u} (radius ${o.radius})`;
    }
    for (const d of layout.destructibles) {
      if (d.branch !== branch) continue;
      if (Math.abs(d.s - s) < d.depth / 2 + clear && Math.abs(d.u - u) < d.width / 2 + clear) return `inside the ${d.kind} at s ${d.s} u ${d.u}`;
    }
    for (const g of layout.gates) {
      if (g.branch !== branch) continue;
      if (Math.abs(g.s - s) < 1.6 / 2 + clear && Math.abs(g.u - u) < g.width / 2 + clear) return `inside the gate ${g.id}`;
    }
    return null;
  };
  for (const p of layout.pickups) {
    checked++;
    const hw = hwAt(p.branch, p.s);
    if (Math.abs(p.u) > hw - WALL_KEEP_M) problems.push({ what: `${p.kind} pickup`, branch: p.branch, s: p.s, u: p.u, why: `outside the channel (half width ${hw.toFixed(1)})` });
    const solid = insideSolid(p.branch, p.s, p.u, PICKUP_CLEAR_M);
    if (solid) problems.push({ what: `${p.kind} pickup`, branch: p.branch, s: p.s, u: p.u, why: solid });
  }
  for (const r of layout.rings) {
    checked++;
    const hw = hwAt(r.branch, r.s);
    if (Math.abs(r.u) + r.radius > hw - WALL_KEEP_M) problems.push({ what: 'ring', branch: r.branch, s: r.s, u: r.u, why: `the ring (radius ${r.radius}) pokes through the wall (half width ${hw.toFixed(1)})` });
    const solid = insideSolid(r.branch, r.s, r.u, Math.min(r.radius, 2));
    if (solid) problems.push({ what: 'ring', branch: r.branch, s: r.s, u: r.u, why: solid });
  }
  return { checked, problems };
}
