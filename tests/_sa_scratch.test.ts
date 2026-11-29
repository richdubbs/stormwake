import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTrackSample } from '../src/core/types';
it('dump', () => {
  const layout = getTrackLayout('solaris');
  const sp = new TrackSpline(layout.branches);
  const s = createTrackSample();
  const out: string[] = [];
  for (let m = 1280; m <= 2260; m += 40) {
    sp.sampleAt(0, m, 0, s);
    out.push(`s=${m} x=${s.cx.toFixed(1)} y=${s.y.toFixed(1)} z=${s.cz.toFixed(1)} hw=${s.halfWidth.toFixed(1)} tan=(${s.tx.toFixed(2)},${s.tz.toFixed(2)}) r=(${s.rx.toFixed(2)},${s.rz.toFixed(2)})`);
  }
  console.log(out.join('\n'));
  const inr = (b: any) => b.s >= 1250 && b.s <= 2300 && (b.branch ?? 0) === 0;
  console.log('ramps', JSON.stringify(layout.ramps.filter(inr)));
  console.log('pickups', JSON.stringify(layout.pickups.filter(inr)));
  console.log('curtains', JSON.stringify(layout.curtains));
  console.log('obstacles', JSON.stringify(layout.obstacles.filter(inr)));
  console.log('hazards', JSON.stringify(layout.hazards.filter(inr)));
  console.log('checkpoints', JSON.stringify(layout.checkpoints));
  console.log('tunnels', JSON.stringify(layout.tunnels));
  console.log('keys', Object.keys(layout).join(','));
});
