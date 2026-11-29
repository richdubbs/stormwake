import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { PlayableTrackId } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { budgetOverrides } from '../src/tracks/scenery/runtime/budgetConfig';
const OUT = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad';
const OV = process.env.BOV ? JSON.parse(process.env.BOV) : {};
for (const id of ['solaris', 'ironvale'] as PlayableTrackId[]) {
  it(`dump kit ${id}`, () => {
    Object.assign(budgetOverrides, OV);
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const rt = buildTrackRuntime({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    const rows: unknown[] = [];
    rt.group.traverse((o) => {
      const m = o as import('three/webgpu').Mesh;
      if (!m.isMesh || !o.name.startsWith('kit:')) return;
      const g = m.geometry;
      g.computeBoundingSphere();
      rows.push({ n: o.name, tris: g.getIndex()!.count / 3, r: Math.round(g.boundingSphere!.radius), c: [Math.round(g.boundingSphere!.center.x), Math.round(g.boundingSphere!.center.y), Math.round(g.boundingSphere!.center.z)], cs: m.castShadow });
    });
    writeFileSync(`${OUT}/kit-${id}.json`, JSON.stringify(rows));
    rt.dispose();
    for (const k of Object.keys(OV)) delete (budgetOverrides as Record<string, unknown>)[k];
  }, 120000);
}
