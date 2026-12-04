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
import * as THREE from 'three/webgpu';
import type { DynamicPart, SceneryModule } from '../kit/types';
import { buildCanal } from './plungeCanal';
import { buildCheeks } from './plungeCheeks';
import { buildCove } from './plungeCove';
import { instancedFx, newFallSets, Owner, type Sector } from './plungeKit';
import { foamRibbonMaterial } from './plungeFx';
import { buildPool } from './plungePool';
import { buildSteps } from './plungeSteps';
import { FoamBatch, WaterBatch, fallWaterMaterial } from './plungeWater';
import { releaseMarble } from './colonnadeMarble';

export const buildPlunge: SceneryModule = (ctx) => {
  const owner = new Owner();
  const falls = newFallSets();
  const water = new WaterBatch();
  const foam = new FoamBatch();
  const sec: Sector = { ctx, owner, falls, water, foam };
  const fx = ctx.fx;

  // fx classes for the soft mist columns and the rainbows (shared geometry + material; the instanced families below
  // re-use them and fx owns their disposal). Everything that falls is our own merged water mesh (plungeWater.ts).
  const mistSrc = fx.mist({ radius: 8, height: 28, density: 0.7 });
  const rainbowSrc = fx.rainbowArc({ radius: 20, thickness: 2.4, intensity: 0.6 });

  buildCanal(sec);
  const steps = buildSteps(sec);
  buildCheeks(sec, steps.drops);
  buildPool(sec);
  buildCove(sec);

  // one mesh + one material for every cascade / spill / jet / chute / the stepped sheet, one for all foam
  const waterGeo = water.build();
  if (waterGeo) {
    const mesh = new THREE.Mesh(owner.geo(waterGeo), owner.mat(fallWaterMaterial(ctx.fx.time)));
    mesh.name = 'plunge:water';
    mesh.renderOrder = 2;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    owner.obj(mesh, ctx.root);
  }
  const foamGeo = foam.build();
  if (foamGeo) {
    const mesh = new THREE.Mesh(owner.geo(foamGeo), owner.mat(foamRibbonMaterial(ctx.fx.time, 0.95, 6)));
    mesh.name = 'plunge:foam';
    mesh.renderOrder = 3;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    owner.obj(mesh, ctx.root);
  }

  const families: THREE.Object3D[] = [];
  const add = (m: THREE.Object3D | null): void => { if (m) families.push(m); };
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
    dispose() { owner.dispose(); releaseMarble(ctx); },
  };
  ctx.addDynamic(part);
};
