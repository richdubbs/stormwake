import { it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

it('probe', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality: 'ultra', bus: new EventBus() });
  const ctx = rt.ctx;
  buildChannelTerrain(ctx);
  const out: string[] = [];
  const info = spline.branchInfo(2);
  out.push(JSON.stringify(info));
  for (const s of [0, 12, 14, 16, 30, 60, 120, 180, 255, 300, 330, 400, 480, 505, 530, 575]) {
    const f = ctx.frame(2, s, 0, 0);
    out.push(`b2 s${s} xyz ${f.x.toFixed(1)} ${f.y.toFixed(2)} ${f.z.toFixed(1)} hw ${f.halfWidth.toFixed(1)} yaw ${(f.yaw*180/Math.PI).toFixed(1)} mainS ${spline.mainSAt(2, s).toFixed(1)}`);
  }
  out.push('skylights ' + JSON.stringify(ctx.terrain.skylights));
  const sh = ctx.terrain.tunnels[0]!;
  out.push(`tunnel springH ${sh.springH} mat ${sh.material} def ${JSON.stringify(sh.def)}`);
  for (const s of [16, 100, 180, 300, 400, 505]) out.push(`s${s} hw ${sh.halfWidthAt(s).toFixed(1)} roof ${sh.roofHeightAt(s).toFixed(1)} roofL ${sh.roofHeightAt(s,-10).toFixed(1)}`);
  const o: number[] = [];
  sh.outline(100, 10, o);
  out.push('outline100 ' + o.map(v=>v.toFixed(1)).join(','));
  // main line near mouth
  for (const m of [1380, 1388, 1420, 1449, 1467, 1500]) {
    const f = ctx.frame(0, m, 0, 0);
    out.push(`main s${m} xyz ${f.x.toFixed(1)} ${f.y.toFixed(1)} ${f.z.toFixed(1)} hw ${f.halfWidth.toFixed(1)} yaw ${(f.yaw*180/Math.PI).toFixed(1)}`);
  }
  // exit chute
  for (const m of [2250, 2300, 2315, 2350]) {
    const f = ctx.frame(0, m, 0, 0);
    out.push(`main s${m} xyz ${f.x.toFixed(1)} ${f.y.toFixed(1)} ${f.z.toFixed(1)} hw ${f.halfWidth.toFixed(1)} yaw ${(f.yaw*180/Math.PI).toFixed(1)}`);
  }
  // ground heights around the mouth
  const mouth = ctx.frame(2, 12, 0, 0);
  const rx = mouth.rx, rz = mouth.rz, tx = mouth.tx, tz = mouth.tz;
  out.push(`mouth t ${tx.toFixed(3)} ${tz.toFixed(3)} r ${rx.toFixed(3)} ${rz.toFixed(3)}`);
  for (let a = -40; a <= 30; a += 10) {
    let line = `along ${a}: `;
    for (let l = -50; l <= 50; l += 10) {
      line += ctx.ground.heightAt(mouth.x + rx * l + tx * a, mouth.z + rz * l + tz * a).toFixed(0).padStart(5);
    }
    out.push(line);
  }
  console.log(out.join('\n'));
});
