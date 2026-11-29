import { describe, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { Flyover } from '../src/tracks/scenery/runtime/Flyover';
import type { PlayableTrackId } from '../src/core/types';

for (const id of ['ironvale', 'solaris'] as PlayableTrackId[]) {
  describe('fly ' + id, () => {
    it('path', () => {
      const layout = getTrackLayout(id);
      const spline = new TrackSpline(layout.branches);
      const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
      buildChannelTerrain(rt.ctx);
      const fl = new Flyover(spline, layout.tunnels, rt.terrain.ground);
      const p = new THREE.Vector3(); const t = new THREE.Vector3(); const prev = new THREE.Vector3(); const prevT = new THREE.Vector3();
      let maxStep = 0, maxT = 0, where = 0, lastClamp = 0;
      const log: string[] = [];
      fl.evaluate(0, prev, prevT);
      for (let time = 1 / 60; time <= fl.period; time += 1 / 60) {
        const c0 = fl.clamped;
        fl.evaluate(time, p, t);
        const st = p.distanceTo(prev);
        if (st > maxStep) { maxStep = st; where = (time / fl.period) * spline.mainLength; }
        maxT = Math.max(maxT, t.distanceTo(prevT));
        if (fl.clamped > c0 && log.length < 60 && (time - lastClamp > 0.5)) { log.push(`clamp s=${((time / fl.period) * spline.mainLength).toFixed(0)}`); }
        if (fl.clamped > c0) lastClamp = time;
        prev.copy(p); prevT.copy(t);
      }
      console.log('FLY', id, 'maxLift', fl.maxLift.toFixed(2), 'period', fl.period.toFixed(1), 'clamps', fl.clamped, 'maxStep', maxStep.toFixed(2), '@', where.toFixed(0), 'maxTargetStep', maxT.toFixed(2), log.join(' '));
    }, 120000);
  });
}
