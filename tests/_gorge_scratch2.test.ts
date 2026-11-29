import { describe, it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTrackSample } from '../src/core/types';

describe('dbg', () => {
  it('project', () => {
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const tmp = createTrackSample();
    const out: string[] = [];
    for (const [x, y, z, s] of [[153.7, 107.9, 1006.2, 2682], [153.7, 3, 1006.2, 2682], [153.7, 120.9, 858.3, 2682], [153.7, 3, 858.3, 2682], [55.7, 3, 900, 2780]] as const) {
      const q = spline.project(x, y, z, { branch: 0, s, mainS: s } as never, tmp);
      out.push(`${x},${y},${z}: branch ${q.branch} s ${q.s.toFixed(1)} u ${q.u.toFixed(1)} hw ${q.halfWidth.toFixed(1)}`);
      const q2 = spline.project(x, y, z, null, tmp);
      out.push(`   null cursor: branch ${q2.branch} s ${q2.s.toFixed(1)} u ${q2.u.toFixed(1)}`);
    }
    require('node:fs').writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/dbg.txt', out.join('\n'));
  });
});
