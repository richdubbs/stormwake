/**
 * IRONVALE START TUNNEL: the turbine-intake conduit (spec section 6, track 2, 0 - 480 m at +72 m) and the final-run
 * approach that feeds back into it. Builds the structural dressing of the generic 'intake' shells: vault ribs, coffers,
 * walls, catwalks, overhead gantries, lighting, drips, the blast doors and the monolith facade.
 */
import type { DynamicPart, SceneryModule } from '../kit/types';
import { Env, Own } from './intakeKit';
import { createIntakeMats } from './intakeFx';
import { planRuns } from './intakePlan';
import { buildRibs, buildRoof } from './intakeVault';
import { buildWalls } from './intakeWalls';
import { buildOverhead } from './intakeOverhead';
import { BeaconRig, Pools, buildRibLights } from './intakeLights';
import { buildDrips } from './intakeDrips';
import { buildDoors } from './intakeDoors';
import { buildFacade } from './intakeFacade';
import { buildRear } from './intakeRear';
import { Decals, reflectStrips } from './intakeDecals';

export const buildIntake: SceneryModule = (ctx) => {
  const own = new Own();
  const env = new Env(ctx);
  const mats = createIntakeMats(ctx, own);
  const runs = planRuns(ctx);
  const parts: DynamicPart[] = [];
  const pools = new Pools();
  const rig = new BeaconRig();
  const decals = new Decals();
  parts.push(rig);
  for (const run of runs) {
    buildRibs(env, run, mats);
    buildRoof(env, run, mats);
    buildWalls(env, run, mats);
    buildOverhead(env, run, mats);
    buildRibLights(env, run, pools, rig, decals);
    reflectStrips(ctx, run, decals);
  }
  buildDrips(ctx, runs, mats, own);
  const front = runs.find((r) => r.id === 'intake');
  if (front) {
    buildDoors(env, front.s1, mats, own, pools, rig);
    buildFacade(env, front, mats, rig, decals);
  }
  const rear = runs.find((r) => r.id === 'rear');
  if (rear) buildRear(env, rear, mats, rig);
  pools.finish(ctx, own, mats);
  decals.finish(ctx, own, mats);
  rig.finish(ctx, own, mats);
  env.flush();
  ctx.addDynamic({
    update(dt, time, camera, world) { for (const p of parts) p.update(dt, time, camera, world); },
    dispose() { for (const p of parts) p.dispose(); own.dispose(); },
  });
};
