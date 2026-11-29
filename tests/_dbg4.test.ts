import { it } from 'vitest';
import { createTrackSample } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { buildStations } from '../src/tracks/scenery/terrain/stations';
it('dbg4', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const sm = createTrackSample();
  const bs = buildStations(spline, layout, 0, 7.5);
  for (const r of bs.rows) if (r.s > 3780 && r.s < 3830) console.log('row', r.s.toFixed(1), 'cy', r.cy.toFixed(2), 'depth', r.depth.toFixed(2), 'floor', (r.cy - r.depth).toFixed(2), 'hw', r.hw.toFixed(1));
  for (const s of [3796, 3800, 3804, 3808, 3812]) { spline.sampleAt(0, s, 0, sm); console.log('s', s, 'cy', sm.cy.toFixed(2), 'depth', sm.depth.toFixed(2), 'floor', (sm.cy - sm.depth).toFixed(2)); }
});
