import { it } from 'vitest';
import { createTrackSample } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
it('dbg2', () => {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const sm = createTrackSample();
  for (const b of [1, 2, 3]) {
    const info = spline.branchInfo(b);
    console.log('branch', b, layout.branches[b]!.name, 'len', info.length.toFixed(0), 'entryMainS', info.entryMainS.toFixed(0), 'exit', info.exitMainS.toFixed(0));
    for (const s of [0, 6, 12, 40, 100]) {
      spline.sampleAt(b, s, 0, sm);
      console.log('  s', s, 'c', sm.cx.toFixed(1), sm.cy.toFixed(1), sm.cz.toFixed(1), 'hw', sm.halfWidth.toFixed(1), 'depth', sm.depth.toFixed(1), 'wall', sm.wall);
    }
  }
  spline.sampleAt(0, 1856, 0, sm);
  console.log('main 1856', sm.cx.toFixed(1), sm.cy.toFixed(1), sm.cz.toFixed(1), 'r', sm.rx.toFixed(2), sm.rz.toFixed(2));
  console.log(JSON.stringify(layout.tunnels));
});
