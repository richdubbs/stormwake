/**
 * IRONVALE SECTOR 3: FLOODED IRON GORGE & THE COLLAPSING RAIL BRIDGE (main s 2280 - 3520).
 *
 * Orchestrates the gorge sub-builders (each in its own gorge*.ts file):
 *   gorgeWalls   retaining-wall dressing: buttresses, drainage outfalls + water, ladders, platforms, trays, racks, stair, footbridge
 *   gorgeTowers  60-90 m steel lattice towers on the rims, sagging power cables, blinking aircraft lights
 *   gorgeBarges  listing fuel barges moored against the banks
 *   gorgeBridge  the freight suspension bridge set-piece driven by the 'bridgeCollapse' catastrophe (phase 0/1/2)
 * Shared helpers: gorgeCommon (canyon probing, members, tubes), gorgeFx (spark/spray/splash materials), gorgeBridgeGeo,
 * gorgeBridgeSpec (numbers shared with dynamic/obstacles.ts).
 */
import type { SceneryModule } from '../kit/types';
import { buildBarges, type BargeHandles } from './gorgeBarges';
import { buildBridge, type BridgeHandles } from './gorgeBridge';
import { BlinkerBatch, Canyon } from './gorgeCommon';
import { buildTowers, type TowerHandles } from './gorgeTowers';
import { buildWalls, type WallHandles } from './gorgeWalls';

export interface GorgeHandles {
  bridge: BridgeHandles;
  walls: WallHandles;
  towers: TowerHandles;
  barges: BargeHandles;
}

/** Same as `buildGorge` but returns what it built (positions, counts) for tests and tooling. */
export function buildGorgeDetailed(ctx: Parameters<SceneryModule>[0]): GorgeHandles {
  const canyon = new Canyon(ctx);
  const blink = new BlinkerBatch();
  const bridge = buildBridge(ctx, canyon, blink);
  const walls = buildWalls(ctx, canyon);
  const towers = buildTowers(ctx, canyon, blink);
  const barges = buildBarges(ctx, canyon);
  // all red aircraft / warning lamps in ONE draw call, blinking off the shared fx clock
  const lamps = blink.build(ctx.fx.time, '#ff2a18', 9, 3.1);
  if (lamps) {
    ctx.root.add(lamps.mesh);
    ctx.addDynamic({
      update() {},
      dispose() {
        lamps.mesh.removeFromParent();
        lamps.mesh.geometry.dispose();
        lamps.material.dispose();
      },
    });
  }
  return { bridge, walls, towers, barges };
}

export const buildGorge: SceneryModule = (ctx) => {
  buildGorgeDetailed(ctx);
};
