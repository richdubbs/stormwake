import { it } from 'vitest';
import * as fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { createIronvaleLayout } from '../src/tracks/layouts/ironvale';
import { buildIronvaleWorldDetailed } from '../src/tracks/scenery/ironvale/world';

it('dump', () => {
  const layout = createIronvaleLayout();
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const st = buildIronvaleWorldDetailed(rt.ctx);
  const sites = [...st.towers.sites].sort((a, b) => a.s - b.s);
  const lines = sites.map((t, i) => {
    const gap = i > 0 ? (t.s - sites[i - 1]!.s).toFixed(0) : '-';
    return `s${t.s.toFixed(0)} ${t.side > 0 ? '+' : '-'} ${t.kind} H${t.height.toFixed(0)} rim+${(t.y - t.waterY).toFixed(0)} gap ${gap}`;
  });
  lines.push('beacons: ' + st.beacons.sites.map((b) => `${b.s}${b.side > 0 ? '+' : '-'}${b.kind}`).join(' '));
  lines.push('floods ' + st.floods.samples.filter((_, i) => i % 6 === 0).map((v) => v.toFixed(0)).join(' '));
  fs.writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/sites2.txt', lines.join('\n'));
});
it('dump2', () => {
  const layout = createIronvaleLayout();
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const st = buildIronvaleWorldDetailed(rt.ctx);
  fs.writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/sites3.txt', JSON.stringify({ pylons: st.pylons, sites: st.sites, roads: { ...st.roads, samples: 0 } }));
});
