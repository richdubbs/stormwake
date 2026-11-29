import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { createTrackSample } from '../src/core/types';
import { makeHarness } from './tracks-props.test';

it('dump', () => {
  const layout = getTrackLayout('ironvale');
  const h = makeHarness(layout, 'ultra');
  h.runTerrain();
  const ctx = h.ctx;
  const out: string[] = [];
  const tmp = createTrackSample();
  for (let s = 470; s <= 540; s += 5) {
    const f = ctx.spline.sampleAt(0, s, 0, tmp);
    out.push(`s=${s} cx=${f.cx.toFixed(1)} cz=${f.cz.toFixed(1)} y=${f.y.toFixed(2)} hw=${f.halfWidth.toFixed(2)} bank=${f.bankTan?.toFixed(3)} wall=${(f as any).wall}`);
  }
  for (const s of [4590, 4600, 4610, 4620, 4640, 4660, 4670, 4679]) {
    const f = ctx.spline.sampleAt(0, s, 0, tmp);
    out.push(`s=${s} cx=${f.cx.toFixed(1)} cz=${f.cz.toFixed(1)} y=${f.y.toFixed(2)} hw=${f.halfWidth.toFixed(2)} bank=${f.bankTan?.toFixed(3)} tx=${f.tx.toFixed(3)} tz=${f.tz.toFixed(3)}`);
  }
  out.push(JSON.stringify(Object.keys(tmp)));
  // ground probes along x at z in doors region
  for (const z of [-470, -482, -490, -500, -520, -540]) {
    out.push(`z=${z}: ` + [-90, -72, -60, -50, -44, -36, -30, -26, -24, -22, 0, 22, 26, 30, 36, 44, 50, 60, 72, 90].map((x) => `${x}:${ctx.ground.heightAt(x, z).toFixed(0)}`).join(' '));
  }
  for (const z of [-5, 5, 20, 40, 60, 80, 100]) {
    out.push(`z=${z}: ` + [-90, -72, -60, -50, -40, -30, -26, -24, -22, 0, 22, 26, 30, 40, 50, 60, 72, 90].map((x) => `${x}:${ctx.ground.heightAt(x, z).toFixed(0)}`).join(' '));
  }
  writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/dump.txt', out.join('\n'));
});
