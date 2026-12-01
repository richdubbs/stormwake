/**
 * Integration with the real water package: a branch that merges with another must match its height
 * (and swell) before the corridors touch, otherwise the two water sheets cross where boats float.
 */
import { describe, expect, it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { findChannelOverlaps } from '../src/water/WaterMeshBuilder';
import type { PlayableTrackId } from '../src/core/types';

describe.each(['solaris', 'ironvale', 'synesthesia'] as PlayableTrackId[])('%s water integration', (id) => {
  it('has no channel overlaps where two water sheets would cross', () => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const found = findChannelOverlaps(spline);
    const rows = found.map((o) =>
      `branch ${o.branch} ("${layout.branches[o.branch]!.name}") vs ${o.other} ("${layout.branches[o.other]!.name}") ` +
      `s ${o.fromS.toFixed(0)}-${o.toS.toFixed(0)} gap ${o.maxGap.toFixed(1)} m`);
    expect(rows).toEqual([]);
  });
});
