/**
 * IRONVALE SECTOR 2: THE 70 METRE MEGA-SPILLWAY (1420 - 2280 m). Dam arch, crest road and piers, four overflow gates
 * with waterfalls, the lined 26 degree chute, Floodgate Sluice #4 surroundings, the penstock exterior with its cliffside
 * pressure nozzle and the boiling stilling basin. Gameplay objects (baffle obstacles/ramps, the gate door and beacons,
 * penstock strips) come from dynamic/*; the penstock shell comes from the generic terrain pass.
 *
 * Animated parts (one DynamicPart): white-water boil ribbons (shared fx time) and the sluice warning light bars, which
 * strobe while gate #4 is closing/closed (world.gateOpen[0], or its 14 s period on menu backdrops).
 */
import * as THREE from 'three/webgpu';
import { color, uniform } from 'three/tsl';
import type { WorldState } from '../../../core/contracts';
import type { DynamicPart, SceneryModule } from '../kit/types';
import { Owned, RibbonBatch, createFoamMaterial, timeUniform } from '../dynamic/propGeo';
import { xf } from '../kit/GeoBuilder';
import { FoamBatch, WaterBatch, fallWaterMaterial } from '../solaris/plungeWater';
import { foamRibbonMaterial } from '../solaris/plungeFx';
import { buildBasin } from './spillwayBasin';
import { buildChute } from './spillwayChute';
import { PIER, buildDam } from './spillwayDam';
import { buildGates } from './spillwayGates';
import { buildNotch } from './spillwayNotch';
import { buildNozzle } from './spillwayNozzle';
import { Prof, smooth, type Sw } from './spillwayKit';
import { buildSluice } from './spillwaySluice';

export const buildSpillway: SceneryModule = (ctx) => {
  if (ctx.id !== 'ironvale') return;
  const prof = new Prof(ctx);
  const sw: Sw = {
    ctx, prof, gaps: [], hooks: { warnBars: [] },
    owned: new Owned(), foam: new RibbonBatch(), water: new WaterBatch(), patches: new FoamBatch(), time: timeUniform(),
  };
  for (const side of [1, -1] as const) sw.gaps.push({ side, s0: PIER.s0 - 2, s1: PIER.s1 + 2 });
  buildDam(sw);
  buildNotch(sw);
  buildGates(sw);
  buildSluice(sw);
  buildBasin(sw);
  buildNozzle(sw);
  buildChute(sw);

  // animated white water (boil ribbons at the plunge toes, gate aprons, waterfall collars)
  const geo = sw.foam.build();
  if (geo) {
    const mat = sw.owned.material(createFoamMaterial(sw.time, 0.5));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'spillway-foam';
    mesh.renderOrder = 2;
    sw.owned.object(mesh, ctx.root);
  }

  const wGeo = sw.water.build();
  if (wGeo) {
    const wm = new THREE.Mesh(wGeo, sw.owned.material(fallWaterMaterial(ctx.fx.time)));
    wm.name = 'spillway-falls';
    wm.renderOrder = 3;
    wm.userData['nonSolid'] = true;
    sw.owned.object(wm, ctx.root);
  }
  const pGeo = sw.patches.build();
  if (pGeo) {
    const pm = new THREE.Mesh(pGeo, sw.owned.material(foamRibbonMaterial(ctx.fx.time, 0.9, 6)));
    pm.name = 'spillway-foam-patches';
    pm.renderOrder = 2;
    pm.userData['nonSolid'] = true;
    sw.owned.object(pm, ctx.root);
  }

  // sluice warning bars: emissive HDR panels strobing with the gate alarm
  const alarm = uniform(1);
  const glow = sw.owned.material(new THREE.MeshBasicNodeMaterial({ color: '#ffffff', toneMapped: false }));
  glow.colorNode = color('#ff5a1a').mul(alarm.mul(3.2));
  glow.name = 'spillway-warn';
  for (const b of sw.hooks.warnBars) {
    ctx.kit.custom(glow, b.x, b.z).box(xf(b.x, b.y, b.z, b.w, b.h, b.d, b.yaw));
  }
  const def = ctx.layout.gates[0];
  const part: DynamicPart = {
    update(_dt, time, _camera, world: WorldState | null) {
      sw.time.value = time;
      if (sw.hooks.warnBars.length === 0) return;
      let open: number;
      if (world) {
        open = world.gateOpen[0] ?? 0;
      } else {
        const p = def?.period ?? 14;
        const t = ((time % p) + p) % p;
        const tOpen = p * (def?.openFraction ?? 0.5);
        open = t < tOpen ? smooth(0, 1.5, t) * (1 - smooth(tOpen - 1.5, tOpen, t)) : 0;
      }
      const lvl = 1 - smooth(0.85, 1.0, open);
      alarm.value = 0.12 + lvl * (((time * 4) % 1) < 0.5 ? 1 : 0.15);
    },
    dispose() { sw.owned.dispose(); },
  };
  ctx.addDynamic(part);
};
