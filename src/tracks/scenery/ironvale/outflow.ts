/**
 * IRONVALE SECTOR 4: OUTFLOW RAPIDS, EXPLODING FUEL BARGES & ELEVATOR LOCK RETURN (s 3520 -> 4680, +0 -> +72 m).
 * Orchestrates the sub-builders (outflowLock / Silo / Lift / Rapids / Final) and the shared animated parts.
 */
import type { DynamicPart, SceneryModule } from '../kit/types';
import { buildFinal } from './outflowFinal';
import { buildLift } from './outflowLift';
import { buildLock } from './outflowLock';
import { buildRapids } from './outflowRapids';
import { buildSilo } from './outflowSilo';
import { createReg } from './outflowReg';

export const buildOutflow: SceneryModule = (ctx) => {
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
  const part: DynamicPart = {
    update(_dt, time) {
      reg.rotors.update(time);
      reg.buoys.update(time);
    },
    dispose() { reg.owner.dispose(); },
  };
  ctx.addDynamic(part);
};
