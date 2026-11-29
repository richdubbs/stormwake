import { it } from 'vitest';
import type * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { PlayableTrackId, QualityPreset } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { budgetOverrides } from '../src/tracks/scenery/runtime/budgetConfig';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
const OV = process.env.BOV ? JSON.parse(process.env.BOV) : {};
const Q = (process.env.BQ ?? 'high') as QualityPreset;
for (const id of ['solaris', 'ironvale'] as PlayableTrackId[]) {
  it(`chunks ${id}`, () => {
    Object.assign(budgetOverrides, OV);
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const rt = buildTrackRuntime({ layout, spline, materials: createFlatMaterialLibrary(), quality: Q, bus: new EventBus() }) as unknown as TrackRuntime;
    const v = rt.visibility!;
    const rows: string[] = [];
    for (let i = 0; i < v.count; i++) {
      const o = v.object(i) as THREE.Mesh;
      if (!o.name.startsWith('kit:')) continue;
      const g = o.geometry; g.computeBoundingBox();
      const bb = g.boundingBox!;
      rows.push(`${o.name.padEnd(48)} tris ${String(g.getIndex()!.count / 3).padStart(6)} cull ${String(Math.round(v.cullDistance(i))).padStart(5)} size ${Math.round(bb.max.x - bb.min.x)}x${Math.round(bb.max.y - bb.min.y)}x${Math.round(bb.max.z - bb.min.z)} ${o.castShadow ? 'C' : '-'}`);
    }
    console.log(`==== ${id}\n` + rows.join('\n'));
    rt.dispose();
    for (const k of Object.keys(OV)) delete (budgetOverrides as Record<string, unknown>)[k];
  }, 120000);
}
