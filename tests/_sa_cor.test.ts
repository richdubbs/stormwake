import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildSeaArches } from '../src/tracks/scenery/solaris/seaArches';
it('corridor diag', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group());
  const ctx = rt.ctx;
  const tun = ctx.terrain.tunnels[0]!;
  console.log('tunnel def', JSON.stringify(tun.def));
  buildSeaArches(ctx);
  const g = new THREE.Group();
  rt.kit.flush(g);
  const ax: Array<{ x: number; z: number; s: number; roof: number; hw: number; floor: number }> = [];
  for (let s = 0; s <= 575; s += 4) {
    const f = ctx.frame(2, s, 0);
    const inTun = s >= tun.def.s0 && s <= tun.def.s1;
    ax.push({ x: f.x, z: f.z, s, roof: inTun ? f.y + tun.roofHeightAt(s, 0) : f.y + 40, hw: inTun ? tun.halfWidthAt(s) : 25, floor: f.y - 5 });
  }
  const v = new THREE.Vector3();
  const hits = new Map<number, { n: number; ex: string }>();
  for (const m of g.children as THREE.Mesh[]) {
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      let best = -1; let bd = 1e9;
      for (let k = 0; k < ax.length; k++) { const d = Math.hypot(v.x - ax[k]!.x, v.z - ax[k]!.z); if (d < bd) { bd = d; best = k; } }
      const a = ax[best]!;
      if (bd < 25 && v.y < a.roof + 6 && v.y > a.floor) {
        const key = Math.round(a.s / 20) * 20;
        const h = hits.get(key) ?? { n: 0, ex: '' };
        h.n++;
        if (!h.ex) h.ex = `(${v.x.toFixed(0)},${v.y.toFixed(0)},${v.z.toFixed(0)}) d ${bd.toFixed(1)} roof ${a.roof.toFixed(0)} mesh ${m.name}`;
        hits.set(key, h);
      }
    }
  }
  console.log([...hits.entries()].map(([k, h]) => `s~${k}: ${h.n} verts e.g. ${h.ex}`).join('\n') || 'no hits');
});
