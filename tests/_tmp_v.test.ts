import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { makeHarness } from './tracks-props.test';
import { buildPlunge } from '../src/tracks/scenery/solaris/plunge';
import { buildCanal } from '../src/tracks/scenery/solaris/plungeCanal';
import { Owner, newFallSets } from '../src/tracks/scenery/solaris/plungeKit';
it('prof', () => {
  const h = makeHarness(getTrackLayout('solaris'), 'ultra');
  h.runTerrain();
  const ctx = h.ctx;
  const lines: string[] = [];
  for (const s of [3160, 3200, 3300, 3400, 3500, 3540, 3620, 3700, 3790]) {
    const c = ctx.frame(0, s, 0);
    for (const side of [1, -1]) {
      const row: string[] = [`s${s} y${c.y.toFixed(1)} ${side > 0 ? 'R' : 'L'}:`];
      for (const du of [0, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96]) {
        const p = ctx.frame(0, s, side * (c.halfWidth + du));
        row.push(`${du}:${(ctx.ground.heightAt(p.x, p.z) - p.y).toFixed(0)}`);
      }
      lines.push(row.join(' '));
    }
  }
  console.log(lines.join('\n'));
  const sec = { ctx, owner: new Owner(), falls: newFallSets() };
  const info = buildCanal(sec);
  console.log('DROP stations', info.drop.filter(Boolean).length, '/', info.drop.length);
  console.log('DROPS', info.drop.map((d) => (d ? 1 : 0)).join(''));
  console.log('BASE', info.base.filter((_, i) => i % 6 === 0).map((b) => b.toFixed(0)).join(' '));
  void buildPlunge;
}, 120000);
