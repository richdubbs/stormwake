import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { makeHarness } from './tracks-props.test';

it('dump', () => {
  const layout = getTrackLayout('solaris');
  const h = makeHarness(layout, 'ultra');
  h.runTerrain();
  const ctx = h.ctx;
  const lines: string[] = [];
  for (const s of [3200, 3300, 3400, 3500, 3620, 3700]) {
    const c = ctx.frame(0, s, 0);
    const row: string[] = [`s${s} y${c.y.toFixed(1)} hw${c.halfWidth.toFixed(1)} R:`];
    for (const du of [0, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96]) {
      const p = ctx.frame(0, s, c.halfWidth + du);
      row.push(`${du}:${(ctx.ground.heightAt(p.x, p.z) - p.y).toFixed(0)}`);
    }
    lines.push(row.join(' '));
    const row2: string[] = [`        L:`];
    for (const du of [0, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96]) {
      const p = ctx.frame(0, s, -c.halfWidth - du);
      row2.push(`${du}:${(ctx.ground.heightAt(p.x, p.z) - p.y).toFixed(0)}`);
    }
    lines.push(row2.join(' '));
  }
  console.log(lines.join('\n'));
});
