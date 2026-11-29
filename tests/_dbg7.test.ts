import { it } from 'vitest';
import { createTrackSample, createTrackCursor } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
it('dbg7', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const sm = createTrackSample(); const mp = createTrackSample();
  for (let s = 0; s <= 575; s += 40) {
    spline.sampleAt(2, s, 0, sm);
    // nearest point on main (branch 0 only) via scanning
    let best = 1e9; let bs = 0;
    for (let t = 0; t < spline.length(0); t += 4) { spline.sampleAt(0, t, 0, mp); const d = Math.hypot(mp.cx - sm.cx, mp.cz - sm.cz); if (d < best) { best = d; bs = t; } }
    spline.sampleAt(0, bs, 0, mp);
    const u = (sm.cx - mp.cx) * mp.rx + (sm.cz - mp.cz) * mp.rz;
    console.log('cave s', s, 'y', sm.cy.toFixed(1), 'hw', sm.halfWidth.toFixed(0), 'nearest main s', bs, 'u', u.toFixed(0), 'main hw', mp.halfWidth.toFixed(0), 'main y', mp.cy.toFixed(1));
  }
});
