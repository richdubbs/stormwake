/**
 * World features of the headless simulation: pickups, boosters, gates, catastrophes, hazards, destructibles and
 * shortcut announcements (this file and src/physics/world/*), plus walls, obstacles, gates-as-barriers and
 * boat-boat contacts (CollisionSystem.ts). The hull solver calls the hooks in the order documented in internal.ts.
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

  return {
    beginTick(dt) {
      updateGates(dt);
      catastrophes.beginTick();
    },
    preBoat(b) {
      boost(b);
    },
    postBoat(b, dt) {
      collisions.solids(b);
      destructibles(b);
      hazards(b);
      pickups(b);
      collisions.walls(b, dt);
      shortcuts(b, dt);
    },
    pairs: collisions.pairs,
    endTick() {
      collisions.contain();
    },
    setLeaderProgress: catastrophes.setLeaderProgress,
  };
}
