/**
 * IRONVALE SECTOR 4: OUTFLOW RAPIDS, EXPLODING FUEL BARGES & ELEVATOR LOCK RETURN (s 3520 -> 4680, +0 -> +72 m).
 *
 * Orchestrates the sub-builders and the shared animated parts:
 *   outflowRapids  canyon-wall outfalls, catwalks, pipelines, shelves with beached barges, flares, rock gardens, booms, spray
 *   outflowLock    covered lock hall, gate leaves with rams, steel portal arch, turbine bays, generator galleries
 *   outflowSilo    the monumental silo drum around the lift, crown deck, stacks, beacon, scaffolds, turbine shaft
 *   outflowLift    interior of the vortex conduit: helical ribs, numerals, chevrons, turbine windows, sky-slot
 *   outflowFinal   lift-exit lip, hazard ring and the UPPER INTAKE gantry
 *   outflowFx      instanced rotors, turbine pane shader, arcs, buoys, merged water sheets
 *
 * All static geometry is routed into ONE spatial chunk (the module is a single ~350 m cluster), so every merged material costs a
 * single draw call instead of one per 400 m chunk.
 */
import type { SceneKit } from '../kit/SceneKit';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { buildFinal } from './outflowFinal';
import { buildLift } from './outflowLift';
import { buildLock } from './outflowLock';
import { buildRapids } from './outflowRapids';
import { createReg } from './outflowReg';
import { buildSilo } from './outflowSilo';

/** The kit with every (x, z) chunk selector replaced by one fixed anchor. */
function anchoredKit(kit: SceneKit, ax: number, az: number): SceneKit {
  const k = Object.create(kit) as SceneKit;
  k.surface = (kind, _x, _z, cast) => kit.surface(kind, ax, az, cast);
  k.terrain = (kind) => kit.terrain(kind, ax, az);
  k.emissive = (color, intensity) => kit.emissive(color, intensity, ax, az);
  k.custom = (material, _x, _z, cast) => kit.custom(material, ax, az, cast);
  k.customTerrain = (material) => kit.customTerrain(material, ax, az);
  return k;
}

/** World anchor of the whole sector (silo axis side of the rapids): one 400 m chunk. */
const ANCHOR = { x: -150, z: 150 };

export const buildOutflow: SceneryModule = (base: BuildContext) => {
  const ctx: BuildContext = { ...base, kit: anchoredKit(base.kit, ANCHOR.x, ANCHOR.z) };
  const reg = createReg(ctx);
  const lock = buildLock(ctx, reg);
  buildSilo(ctx, reg, lock);
  buildLift(ctx, reg);
  buildFinal(ctx, reg);
  buildRapids(ctx, reg);
  reg.rotors.build(ctx, reg.owner);
  reg.panes.build(ctx, reg.owner);
  reg.arcs.build(ctx, reg.owner);
  reg.buoys.build(ctx, reg.owner);
  reg.sheets.build(reg.owner);
  reg.strips.build(ctx, reg.owner);
  const part: DynamicPart = {
    update(_dt, time) {
      reg.rotors.update(time);
      reg.buoys.update(time);
    },
    dispose() { reg.owner.dispose(); },
  };
  base.addDynamic(part);
};
