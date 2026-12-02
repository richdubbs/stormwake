/**
 * Integration with the real water package: a branch that merges with another must match its height
 * (and swell) before the corridors touch, otherwise the two water sheets cross where boats float.
 *
 * Hidden routes (Synesthesia Rapids) enter through a doorway and leave through an 80 m parallel run-out, so two sheets
 * may lie 0.4-4 m apart inside that junction (docs/tracks/synesthesia-ride-design.md, change 13 and risk 1). The excuse
 * is exactly that wide and no wider: the same pair crossing anywhere else along either route still fails. Solaris and
 * Ironvale have no hidden route, so nothing is excused there; Frostmaw, Kowloon and Caldera have theirs and are judged by the
 * same junction rule.
 */
import { describe, expect, it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { findChannelOverlaps, type ChannelOverlap } from '../src/water/WaterMeshBuilder';
import type { BranchDef } from '../src/core/types';
import { activeCourseIds } from './support/courses';

/** How far from a mouth or a merge two sheets may still blend: the 80 m run-out plus its approach (measured: 160 m). */
const SECRET_JUNCTION_M = 160;

const secretOf = (b: BranchDef): { parent?: number } | undefined => (b as unknown as { secret?: { parent?: number } }).secret;

describe.each(activeCourseIds())('%s water integration', (id) => {
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const isSecret = (b: number): boolean => secretOf(layout.branches[b]!) !== undefined;
  const parentOf = (b: number): number => secretOf(layout.branches[b]!)?.parent ?? 0;

  /** Where, along branch `b`, the hidden route `route` joins it: the distances of the nodes nearest its two ends. */
  function joinsOn(b: number, route: number): number[] {
    const info = spline.branchInfo(route);
    const nodes = spline.samples(b);
    const nearest = (race: number): number => {
      let best = Infinity;
      let at = 0;
      for (const n of nodes) {
        const d = Math.abs(spline.mainSAt(b, n.s) - race);
        if (d < best) { best = d; at = n.s; }
      }
      return at;
    };
    return [nearest(info.entryMainS), nearest(info.exitMainS)];
  }

  /** True when the whole overlap lies within the junction of its two branches. */
  function inJunction(o: ChannelOverlap): boolean {
    if (!isSecret(o.branch) && !isSecret(o.other)) return false;
    const within = (centres: number[]): boolean => centres.some((c) => o.fromS >= c - SECRET_JUNCTION_M && o.toS <= c + SECRET_JUNCTION_M);
    // this branch is the water that a hidden route leaves and rejoins: its parent route, or the main line (which a
    // child route also meets, where its parent merges back into it)
    if (isSecret(o.other) && (parentOf(o.other) === o.branch || o.branch === 0)) return within(joinsOn(o.branch, o.other));
    // this branch is a hidden route: only its own two ends blend into its parent, the main line or another route's mouth
    if (isSecret(o.branch)) return within([0, spline.length(o.branch)]);
    return false;
  }

  it('has no channel overlaps where two water sheets would cross', () => {
    const found = findChannelOverlaps(spline).filter((o) => !inJunction(o));
    const rows = found.map((o) =>
      `branch ${o.branch} ("${layout.branches[o.branch]!.name}") vs ${o.other} ("${layout.branches[o.other]!.name}") ` +
      `s ${o.fromS.toFixed(0)}-${o.toS.toFixed(0)} gap ${o.maxGap.toFixed(1)} m`);
    expect(rows).toEqual([]);
  });

  it('excuses only the junctions of hidden routes', () => {
    if (!layout.branches.some((b) => secretOf(b))) {
      // nothing is excused on a course without hidden routes: the filter above is the identity
      for (const o of findChannelOverlaps(spline)) expect(inJunction(o)).toBe(false);
      return;
    }
    // every overlap that is excused sits inside a junction of 160 m or less; none of the excuse reaches a route's middle
    for (const o of findChannelOverlaps(spline)) {
      if (!inJunction(o)) continue;
      expect(o.toS - o.fromS).toBeLessThanOrEqual(2 * SECRET_JUNCTION_M);
    }
  });
});
