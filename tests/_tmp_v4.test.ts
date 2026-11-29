import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { makeHarness } from './tracks-props.test';
import { stationAt, edgeX, edgeZ } from '../src/tracks/scenery/solaris/plungeKit';
import { cheekRun } from '../src/tracks/scenery/solaris/plungeWater';
it('casc', () => {
  const h = makeHarness(getTrackLayout('solaris'), 'ultra');
  h.runTerrain();
  const ctx = h.ctx;
  for (const [s, side] of [[3604, -1], [3668, 1], [3722, -1], [3752, 1]] as const) {
    const st = stationAt(ctx, s);
    const surf = (du: number): number => ctx.ground.heightAt(edgeX(st, side, du), edgeZ(st, side, du));
    let top = 0; let topY = surf(0);
    for (let du = 0.5; du <= 30; du += 0.5) { const y = surf(du); if (y > topY + 0.01) { topY = y; top = du; } }
    const run = cheekRun(surf, top, 0.35);
    console.log('CASC', s, side, 'top', top, topY.toFixed(1), 'pts', run.pts.length, 'splashes', run.splashes.length, 'air', run.pts.filter((p) => p.air).length);
  }
}, 120000);
