/**
 * Bronze Colossus Harbor (Solaris sector 3, s 2250-3150): the colossus archway, ancient cranes, quays and dry docks,
 * the aqueduct sluice arcades, the lower breakwater and the dynamic Barge Drop catastrophe.
 */
import type { DynamicPart, SceneryModule } from '../kit/types';
import { Owned } from '../dynamic/propGeo';
import { buildAqueduct } from './harborAqueduct';
import { buildBargeDrop } from './harborBarge';
import { buildColossus } from './harborColossus';
import { buildFlume } from './harborFlume';
import { buildMole } from './harborMole';
import { buildQuay } from './harborQuay';
import { buildRim } from './harborRim';

export const buildHarbor: SceneryModule = (ctx) => {
  const owned = new Owned();
  const arch = buildColossus(ctx, owned);
  buildBargeDrop(ctx, arch, owned);
  buildQuay(ctx, owned);
  buildAqueduct(ctx, owned);
  buildMole(ctx, owned);
  buildFlume(ctx);
  buildRim(ctx);
  const part: DynamicPart = {
    update() {},
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
