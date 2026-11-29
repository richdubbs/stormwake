import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { makeHarness } from './tracks-props.test';
import { buildPlunge } from '../src/tracks/scenery/solaris/plunge';
it('tri', () => {
  const h = makeHarness(getTrackLayout('solaris'), 'ultra');
  h.runTerrain();
  const r = h.run(buildPlunge);
  console.log('TRI', JSON.stringify(r));
  const r2 = h.run(() => {});
  console.log('TRI2', JSON.stringify(r2));
}, 120000);
