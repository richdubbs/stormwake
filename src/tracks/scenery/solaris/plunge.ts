/**
 * SOLARIS CLIFFSIDE SPILLWAY PLUNGE and COVE SPRINT (spec sector 4, main s 3150 - 4152, water +18 -> +45 -> 0 m).
 *
 *   plungeCanal.ts / plungeCanalDress.ts  the stone aqueduct run: skins, broken parapet + spill ribbons, tiered arcade,
 *                                         footbridge, lion spouts, shrines, balconies, planting, villas
 *   plungeSteps.ts                        the crest and the five-step 45 m plunge: whitewater sheet, lips, buttresses,
 *                                         cascades on the cheeks, rocks, rainbows, mist
 *   plungePool.ts                         the churning mist cauldron and rock-lined pool
 *   plungeCove.ts / plungeBoats.ts        the cove sprint: spectator yachts, docks and grandstands, jumbotrons,
 *                                         banners, bunting, searchlights, amphitheatre of villas, distant yachts
 *
 * All static masonry routes through ctx.kit (a handful of material chunks); the animated pieces (waterfall sheets,
 * mist, rainbows, crowds, screens) are one draw per family and run entirely on the shared fx time uniform, so the
 * DynamicPart below only gates visibility by distance and owns disposal.
 */
import type * as THREE from 'three/webgpu';
import type { DynamicPart, SceneryModule } from '../kit/types';
import { buildCanal } from './plungeCanal';
import { buildCove } from './plungeCove';
import { instancedFx, newFallSets, Owner, type Sector } from './plungeKit';
import { buildPool } from './plungePool';
import { buildSteps } from './plungeSteps';

export const buildPlunge: SceneryModule = (ctx) => {
  const owner = new Owner();
  const falls = newFallSets();
  const sec: Sector = { ctx, owner, falls };
  const fx = ctx.fx;

  // fx classes (shared geometry + material; the instanced families below re-use them, fx owns their disposal)
  const spillSrc = fx.waterfall({ width: 2, height: 30, steps: 1, flow: 1.1, foam: 0.65, opacity: 0.88, tint: '#e0fdff', bow: 3 });
  const jetSrc = fx.waterfall({ width: 0.6, height: 3, steps: 1, flow: 1.7, foam: 0.3, opacity: 0.8, tint: '#eafdff', bow: 0.7 });
  const cascadeSrc = fx.waterfall({ width: 4.5, height: 10, steps: 1, flow: 1.4, foam: 0.7, opacity: 0.86, tint: '#cdf6f4' });
  // material for the whitewater sheet that plungeSteps lofts along the real stepped water surface (fx attribute layout)
  const sheetSrc = fx.waterfall({ width: 40, height: 20, steps: 1, flow: 1.7, foam: 0.75, opacity: 0.82, tint: '#d4f8f5' });
  const mistSrc = fx.mist({ radius: 8, height: 28, density: 0.7 });
  const rainbowSrc = fx.rainbowArc({ radius: 20, thickness: 2.4, intensity: 0.6 });

  buildCanal(sec);
  buildSteps(sec, sheetSrc.material as THREE.Material);
  buildPool(sec);
  buildCove(sec);

  const families: THREE.Object3D[] = [];
  const add = (m: THREE.Object3D | null): void => { if (m) families.push(m); };
  add(instancedFx(owner, ctx.root, spillSrc, [...falls.spill, ...falls.chute], 'plunge:spills'));
  add(instancedFx(owner, ctx.root, jetSrc, falls.jet, 'plunge:jets'));
  add(instancedFx(owner, ctx.root, cascadeSrc, falls.cascade, 'plunge:cascades'));
  add(instancedFx(owner, ctx.root, mistSrc, falls.mist, 'plunge:mist'));
  add(instancedFx(owner, ctx.root, rainbowSrc, falls.rainbow, 'plunge:rainbows'));

  // distance gate: the whole sector is ~1 km of course; skip drawing the animated families when the camera is far away
  const cx = ctx.frame(0, 3700, 0);
  const far2 = 1500 * 1500;
  const part: DynamicPart = {
    update(_dt, _time, camera) {
      const dx = camera.position.x - cx.x;
      const dz = camera.position.z - cx.z;
      const visible = dx * dx + dz * dz < far2;
      for (const f of families) f.visible = visible;
    },
    dispose() { owner.dispose(); },
  };
  ctx.addDynamic(part);
};
