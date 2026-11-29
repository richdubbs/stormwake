import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTrackSample } from '../src/core/types';

it('dump', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const q = createTrackSample();
  const bs: Array<{ x: number; z: number; w: number }> = [];
  const info = spline.branchInfo(1);
  for (let s = 0; s <= info.length; s += 2) { spline.sampleAt(1, s, 0, q); bs.push({ x: q.cx, z: q.cz, w: q.halfWidth }); }
  console.log('branch1 length', info.length, 'entryMainS', info.entryMainS, 'exitMainS', info.exitMainS);
  const lines: string[] = [];
  for (let s = 430; s <= 960; s += 10) {
    spline.sampleAt(0, s, 0, q);
    const cx = q.cx, cz = q.cz, rx = q.rx, rz = q.rz, hw = q.halfWidth;
    // scan u from -hw to -hw-80: first u where clear of branch1 by >=0
    let free0 = -1, free1 = -1;
    for (let d = 0; d <= 90; d += 0.5) {
      const u = -(hw + d);
      const x = cx + rx * u, z = cz + rz * u;
      let cl = Infinity;
      for (const b of bs) cl = Math.min(cl, Math.hypot(b.x - x, b.z - z) - b.w);
      if (cl > 1.5) { if (free0 < 0) free0 = d; free1 = d; } else if (free0 >= 0 && free1 >= 0 && d - free1 > 1) break;
    }
    lines.push(`s${s} hw${hw.toFixed(1)} freeLeft d>=${free0} (to ${free1})`);
  }
  console.log(lines.join('\n'));
});
