import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
it('dump', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  const ctx = rt.ctx;
  console.log('skylights', JSON.stringify(ctx.terrain.skylights));
  const g = ctx.ground;
  const out: string[] = [];
  for (let s = 1280; s <= 2250; s += 40) {
    const f = ctx.frame(0, s, 0);
    let l = '', r = '';
    for (let du = -2; du <= 90; du += 6) {
      const u = -(f.halfWidth + du);
      const x = f.cx + f.rx * u, z = f.cz + f.rz * u;
      l += g.heightAt(x, z).toFixed(0).padStart(4);
      const u2 = (f.halfWidth + du);
      r += g.heightAt(f.cx + f.rx * u2, f.cz + f.rz * u2).toFixed(0).padStart(4);
    }
    out.push(`s=${s} hw=${f.halfWidth.toFixed(0)} LEFT ${l}\n          RIGHT${r}`);
  }
  console.log(out.join('\n'));
});
