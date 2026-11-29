import { describe, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createTrackSample } from '../src/core/types';

describe('open', () => {
  it('profile', () => {
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    const g = rt.terrain.ground;
    const sm = createTrackSample();
    const alt = createTrackSample();
    for (const [br, label, range] of [[2, 'LANE', [700, 760, 790, 800, 820, 850, 880, 920]], [3, 'FLUME', [2270, 2300, 2322, 2340, 2370, 2390, 2420]]] as const) {
      const info = spline.branchInfo(br);
      console.log('OPEN', label, 'entryMainS', info.entryMainS, 'exitMainS', info.exitMainS, 'len', info.length);
      spline.sampleAt(br, 0, 0, alt);
      console.log('OPEN', label, 'alt start', alt.cx.toFixed(1), alt.cz.toFixed(1), 'hw', alt.halfWidth, 'y', alt.y.toFixed(1), 'depth', alt.depth, 'wall', alt.wall);
      for (const ms of range) {
        spline.sampleAt(0, ms, 0, sm);
        let row = '';
        for (let u = 20; u <= 130; u += 6) {
          const v = g.heightAt(sm.cx + sm.rx * u, sm.cz + sm.rz * u);
          row += `${u}:${v < -900 ? 'VOID' : (v - sm.y).toFixed(0)} `;
        }
        let rowL = '';
        for (let u = -20; u >= -80; u -= 6) {
          const v = g.heightAt(sm.cx + sm.rx * u, sm.cz + sm.rz * u);
          rowL += `${u}:${v < -900 ? 'VOID' : (v - sm.y).toFixed(0)} `;
        }
        console.log('OPEN', label, 's', ms, 'hw', sm.halfWidth.toFixed(0), 'wall', sm.wall, 'water', sm.y.toFixed(1), 'R:', row, '| L:', rowL);
      }
    }
  }, 120000);
});
