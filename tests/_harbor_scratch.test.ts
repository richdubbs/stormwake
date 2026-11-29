import { describe, it } from 'vitest';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import * as THREE from 'three/webgpu';
import { buildColossus } from '../src/tracks/scenery/solaris/harborColossus';
import { buildBargeDrop } from '../src/tracks/scenery/solaris/harborBarge';
import { buildQuay } from '../src/tracks/scenery/solaris/harborQuay';
import { buildAqueduct } from '../src/tracks/scenery/solaris/harborAqueduct';
import { buildMole } from '../src/tracks/scenery/solaris/harborMole';
import { Owned } from '../src/tracks/scenery/dynamic/propGeo';

describe('scratch', () => {
  it('tri count per part', () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
    const { ctx } = rt;
    buildChannelTerrain(ctx);
    rt.kit.flush(new THREE.Group());
    const out: string[] = [];
    const count = (label: string): void => {
      const g = new THREE.Group();
      const s = rt.kit.flush(g);
      out.push(`${label}: kit ${s.triangles} meshes ${s.meshes}`);
    };
    const owned = new Owned();
    const owned0 = new Owned(); const arch = buildColossus(ctx, owned0); count('colossus');
    buildBargeDrop(ctx, arch, owned); count('crane(kit)');
    buildQuay(ctx, owned); count('quay');
    buildAqueduct(ctx, owned); count('aqueduct+arcade');
    buildMole(ctx, owned); count('mole');
    console.log(out.join('\n'));
  });
});
