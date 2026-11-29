import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { makeHarness } from './tracks-props.test';
import { buildPlunge } from '../src/tracks/scenery/solaris/plunge';
it('tri', () => {
  for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
    const h = makeHarness(getTrackLayout('solaris'), q);
    h.runTerrain();
    const r = h.run(buildPlunge);
    console.log(`TRI ${q}: kit ${r.kitTriangles} dyn ${r.dynamicTriangles} total ${r.kitTriangles + r.dynamicTriangles} kitMeshes ${r.meshes} mist ${h.mist.length} waterfalls ${h.waterfalls.length} lights ${h.lights.length}`);
  }
}, 180000);
