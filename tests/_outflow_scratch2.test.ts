import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createReg } from '../src/tracks/scenery/ironvale/outflowReg';
import { buildLock } from '../src/tracks/scenery/ironvale/outflowLock';
import { buildSilo } from '../src/tracks/scenery/ironvale/outflowSilo';
import { buildLift } from '../src/tracks/scenery/ironvale/outflowLift';
import { buildRapids } from '../src/tracks/scenery/ironvale/outflowRapids';
import { buildFinal } from '../src/tracks/scenery/ironvale/outflowFinal';

for (const q of ['ultra', 'medium'] as const) {
  it('parts ' + q, () => {
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: q, bus: new EventBus() });
    buildChannelTerrain(parts.ctx);
    parts.kit.flush(new THREE.Group());
    const ctx = parts.ctx;
    const reg = createReg(ctx);
    const t = (name: string, f: () => void) => { f(); const st = parts.kit.flush(new THREE.Group()); console.log(q, name, 'tris', st.triangles, 'meshes', st.meshes); };
    let lock: any;
    t('lock', () => { lock = buildLock(ctx, reg); });
    t('silo', () => buildSilo(ctx, reg, lock));
    t('lift', () => buildLift(ctx, reg));
    t('final', () => buildFinal(ctx, reg));
    t('rapids', () => buildRapids(ctx, reg));
  }, 60000);
}
