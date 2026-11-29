import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { makeHarness } from './tracks-props.test';
it('cams', () => {
  const h = makeHarness(getTrackLayout('solaris'), 'ultra');
  const ctx = h.ctx;
  const out: string[] = [];
  const cam = (name: string, s: number, u: number, dh: number, ts: number, tu: number, tdh: number): void => {
    const a = ctx.frame(0, s, u, dh); const b = ctx.frame(0, ts, tu, tdh);
    out.push(`${name}: cam:${a.x.toFixed(0)},${a.y.toFixed(0)},${a.z.toFixed(0)},${b.x.toFixed(0)},${b.y.toFixed(0)},${b.z.toFixed(0)}`);
  };
  cam('arcade1', 3250, 60, 5, 3280, 3, -12);
  cam('arcade2', 3380, 55, 10, 3400, 3, -15);
  cam('arcade3', 3300, 40, 25, 3330, 3, -10);
  cam('parapetClose', 3400, 14, 4, 3402, 30, -2);
  cam('chaseBP', 3380, 12, 3, 3430, 12, 1);
  cam('arcadeWide', 3350, 130, 40, 3350, 5, -15);
  console.log(out.join('\n'));
});
