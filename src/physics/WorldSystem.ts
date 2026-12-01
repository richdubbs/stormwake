/**
 * World features of the headless simulation: pickups, boosters, gates, catastrophes, hazards, destructibles, prop
 * respawns and shortcut announcements (this file and src/physics/world/*), plus walls, obstacles, barge-ramp sides,
 * gates-as-barriers and boat-boat contacts (CollisionSystem.ts). The hull solver calls the hooks in the order
 * documented in internal.ts.
 */
import { createCollisionSystem } from './CollisionSystem';
import type { SimContext, SimFeatures } from './internal';
import { createBoosters } from './world/boosters';
import { createCatastrophes } from './world/catastrophes';
import { createDestructibles } from './world/destructibles';
import { createGates } from './world/gates';
import { createHazards } from './world/hazards';
import { createPickups } from './world/pickups';
import { buildPoses } from './world/poses';
import { createRespawns } from './world/respawn';
import { createShortcuts } from './world/shortcuts';

export function createWorldSystem(ctx: SimContext): SimFeatures {
  const poses = buildPoses(ctx.layout, ctx.spline);
  const updateGates = createGates(ctx, poses.gates);
  const catastrophes = createCatastrophes(ctx);
  const boost = createBoosters(ctx);
  const collisions = createCollisionSystem(ctx, poses);
  const destructibles = createDestructibles(ctx, poses.destructibles);
  const hazards = createHazards(ctx, poses.hazards);
  const pickups = createPickups(ctx, poses.pickups);
  const shortcuts = createShortcuts(ctx);
  const respawnProps = createRespawns(ctx, poses, destructibles.isProvisional);

  return {
    beginTick(dt) {
      updateGates(dt);
      catastrophes.beginTick();
      destructibles.beginTick();
      respawnProps();
    },
    preBoat(b) {
      boost(b);
    },
    postBoat(b, dt) {
      collisions.solids(b);
      destructibles.touch(b);
      hazards.touch(b);
      pickups.touch(b);
      collisions.walls(b, dt);
      shortcuts(b, dt);
    },
    pairs: collisions.pairs,
    endTick() {
      collisions.contain();
    },
    setLeaderProgress: catastrophes.setLeaderProgress,
    proxySweep: destructibles.proxySweep,
    net: {
      applyPickup: pickups.apply,
      applyBreak: destructibles.apply,
      applyHazard: hazards.apply,
      applyCatastrophe: catastrophes.apply,
      applySmash: collisions.applySmash,
      applyBump: collisions.applyBump,
      lastContactAt: collisions.lastContactAt,
      lastAegisAt: collisions.lastAegisAt,
      muteContact: collisions.muteContact,
      restoreProp: (kind, i) => (kind === 'break' ? destructibles.restore(i) : hazards.restore(i)),
      isProvisionalBreak: destructibles.isProvisional,
    },
  };
}
