import { it } from 'vitest';
import { createTrackSample } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
it('dbg6', () => {
  for (const id of ['solaris', 'ironvale'] as const) {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const sm = createTrackSample();
    for (let b = 0; b < spline.branchCount; b++) {
      const L = spline.length(b);
      let prev = ''; let start = 0;
      const runs: string[] = [];
      for (let s = 0; s <= L; s += 5) {
        spline.sampleAt(b, s, 0, sm);
        const k = sm.wall;
        if (k !== prev) { if (prev) runs.push(`${prev}[${start}-${s}]`); prev = k; start = s; }
      }
      runs.push(`${prev}[${start}-${L.toFixed(0)}]`);
      console.log(id, 'branch', b, layout.branches[b]!.name, 'L', L.toFixed(0), runs.join(' '));
      let hw = ''; for (let s = 0; s <= L; s += L / 8) { spline.sampleAt(b, s, 0, sm); hw += `${sm.halfWidth.toFixed(0)}/${sm.cy.toFixed(0)}/${sm.depth.toFixed(0)} `; }
      console.log('   hw/y/depth every 1/8:', hw);
    }
  }
});
