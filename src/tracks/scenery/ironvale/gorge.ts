/**
 * IRONVALE SECTOR 3: FLOODED IRON GORGE & THE COLLAPSING RAIL BRIDGE (main s 2280 - 3520).
 *
 * Orchestrates the gorge sub-builders (each in its own gorge*.ts file):
 *   gorgeWalls   retaining-wall dressing: buttresses, drainage outfalls + water, ladders, platforms, trays, racks, stair, footbridge
 *   gorgeTowers  60-90 m steel lattice towers on the rims, sagging power cables, blinking aircraft lights
 *   gorgeBarges  listing fuel barges moored against the banks
 *   gorgeBridge  the freight suspension bridge set-piece driven by the 'bridgeCollapse' catastrophe (phase 0/1/2)
 *   gorgePiles   sheet-pile revetment and capping beam along both banks (the route edge)
 *   gorgePenstocks twin rusted pressure mains down the walls into corbelled valve houses
 *   gorgeGlow    work lamps and their pools, damp band and rust runs (one painted mesh)
 * Shared helpers: gorgeCommon (canyon probing, members, tubes), gorgeFx (spark/spray/splash materials), gorgeBridgeGeo,
 * gorgeBridgeSpec (numbers shared with dynamic/obstacles.ts).
 */
import type { SceneryModule } from '../kit/types';
import { buildBarges, type BargeHandles } from './gorgeBarges';
import { buildBridge, type BridgeHandles } from './gorgeBridge';
import { BlinkerBatch, Canyon, GORGE_S0, GORGE_S1, zoneX, ZONE_Z } from './gorgeCommon';
import { BRIDGE } from './gorgeBridgeSpec';
import { buildWallDressing, WallPaint, type DressingStats } from './gorgeGlow';
import { buildPenstocks, PENSTOCK_SITES, type PenstockStats } from './gorgePenstocks';
import { buildRevetment, newRevetmentStats, type RevetmentSink, type RevetmentStats } from './gorgePiles';
import { buildTowers, type TowerHandles } from './gorgeTowers';
import { buildWalls, type WallHandles } from './gorgeWalls';

export interface GorgeHandles {
  bridge: BridgeHandles;
  walls: WallHandles;
  towers: TowerHandles;
  barges: BargeHandles;
  revetment: RevetmentStats;
  dressing: DressingStats;
  penstocks: PenstockStats;
}

/** Same as `buildGorge` but returns what it built (positions, counts) for tests and tooling. */
export function buildGorgeDetailed(ctx: Parameters<SceneryModule>[0]): GorgeHandles {
  const canyon = new Canyon(ctx);
  const blink = new BlinkerBatch();
  const bridge = buildBridge(ctx, canyon, blink);
  const walls = buildWalls(ctx, canyon);
  const towers = buildTowers(ctx, canyon, blink);
  const barges = buildBarges(ctx, canyon);
  // everything along the banks shares the module's two kit chunks (and its amber lamp bucket)
  const sink: RevetmentSink = {
    surface: (kind, x) => ctx.kit.surface(kind, zoneX(x), ZONE_Z),
    emissive: (color, intensity, x) => ctx.kit.emissive(color, intensity, zoneX(x), ZONE_Z),
  };
  const lampTone = ['#ffb347', 2.6] as const;
  const revetment = newRevetmentStats();
  for (const side of [-1, 1] as const) buildRevetment(ctx, canyon, side, { s0: GORGE_S0 + 4, s1: GORGE_S1 + 4, sink, lamp: lampTone }, revetment);
  const paint = new WallPaint();
  const dressing = buildWallDressing(ctx, canyon, paint, {
    s0: GORGE_S0 + 8, s1: GORGE_S1 - 6, sink, lamp: lampTone, lampStep: 33, streakStep: 12.5,
    skip: (s, side) => Math.abs(s - BRIDGE.s) < 12 || PENSTOCK_SITES.some(([ps, pside]) => pside === side && Math.abs(s - ps) < 9),
  });
  const penstocks = buildPenstocks(ctx, canyon, sink, paint, lampTone);
  const painted = paint.build('gorge:wallPaint');
  if (painted) {
    ctx.root.add(painted.mesh);
    ctx.addDynamic({
      update() {},
      dispose() {
        painted.mesh.removeFromParent();
        painted.geometry.dispose();
        painted.material.dispose();
      },
    });
  }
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
  return { bridge, walls, towers, barges, revetment, dressing, penstocks };
}

export const buildGorge: SceneryModule = (ctx) => {
  buildGorgeDetailed(ctx);
};
