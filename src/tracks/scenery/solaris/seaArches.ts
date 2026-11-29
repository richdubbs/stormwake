/**
 * SOLARIS sector 2 (1280-2250 m): AZURE SEA-ARCHES. The turquoise coastal lagoon: colossal stratified limestone
 * arches (Giant Natural Arch, double arch A, sun-aligned bridge B, the spillway shelf C, a keyhole), sea stacks and
 * needles, hanging coastal pines, cascading cliffside falls with rainbow mist, sandy coves with chapels and boats,
 * a lighthouse, drift-line buoys (one bobbing InstancedMesh), reef patches and sun shafts.
 * The Grotto Vault (cave + mouth facade) belongs to grotto.ts; ramps / cores / curtains come from dynamic/*.
 */
import type { SceneryModule } from '../kit/types';
import { buildBuoys, buildRampBeacons, buildShafts } from './seaArchesBuoys';
import { mergeFx } from './seaArchesFx';
import { buildFlora } from './seaArchesFlora';
import { buildSeaRock } from './seaArchesSet';
import { buildShore } from './seaArchesShore';
import { makeSeaState } from './seaArchesState';
import { createFoamMaterial, finishFalls } from './seaArchesWater';

export const buildSeaArches: SceneryModule = (ctx) => {
  const st = makeSeaState(ctx);
  createFoamMaterial(st);
  const set = buildSeaRock(st);
  buildShore(st, set);
  buildFlora(st, set);
  buildBuoys(st);
  buildRampBeacons(st);
  buildShafts(st, set);
  finishFalls(st);
  mergeFx(st);
  ctx.addDynamic({
    update() { /* everything here is static or driven by the shared fx time */ },
    dispose() { st.owned.dispose(); },
  });
};
