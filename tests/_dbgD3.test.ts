import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { buildStations } from '../src/tracks/scenery/terrain/stations';
import { solarisStyle } from '../src/tracks/scenery/terrain/solarisStyle';
it('dbgD3', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const skips = solarisStyle.skips(layout, spline);
  console.log('SKIPS', JSON.stringify(skips));
  const breaks: number[] = []; for (const sk of skips) if (sk.branch === 0) breaks.push(sk.s0, sk.s1);
  const bs = buildStations(spline, layout, 0, 7.5, breaks);
  for (let i = 275; i < 284; i++) { const r = bs.rows[i]!; console.log('ROW', i, 's', r.s.toFixed(1), 'pos', r.cx.toFixed(0), r.cz.toFixed(0), 'hw', r.hw.toFixed(0), 'kappa', r.kappa.toFixed(4), 'wall', r.wall, 'hardDist', r.hardDist.toFixed(0)); }
});
