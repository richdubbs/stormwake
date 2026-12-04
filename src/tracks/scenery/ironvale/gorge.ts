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
import type { SceneryModule, TrackFrame } from '../kit/types';
import { buildBarges, type BargeHandles } from './gorgeBarges';
import { buildBridge, type BridgeHandles } from './gorgeBridge';
import { BlinkerBatch, Canyon, GORGE_S0, GORGE_S1, zoneX, ZONE_Z } from './gorgeCommon';
import { BRIDGE } from './gorgeBridgeSpec';
import { buildWallDressing, WallPaint, type DressingStats } from './gorgeGlow';
import { buildPenstocks, PENSTOCK_SITES, type PenstockStats } from './gorgePenstocks';
import { buildRevetment, newRevetmentStats, REVETMENT_BACK, type RevetmentSink, type RevetmentStats } from './gorgePiles';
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

/**
 * Does a point of the main bank line stand in a side route's water (the flume rejoining the river)? That is a route
 * mouth: the quay has to leave it open, because nothing collides with the quay there and boats drive straight through.
 */
function routeMouths(ctx: Parameters<SceneryModule>[0]): (s: number, side: -1 | 1) => boolean {
  const f = {} as TrackFrame;
  const water: Array<{ b: number; s: number; x: number; z: number; rx: number; rz: number; hw: number }> = [];
  for (let b = 1; b < ctx.layout.branches.length; b++) {
    for (let s = 0; s <= ctx.spline.length(b); s += 1) {
      ctx.frame(b, s, 0, 0, f);
      water.push({ b, s, x: f.cx, z: f.cz, rx: f.rx, rz: f.rz, hw: f.halfWidth });
    }
  }
  return (s, side) => {
    const hw = ctx.frame(0, s, 0, 0, f).halfWidth;
    const y = ctx.frame(0, s, side * hw, 0, f).y;
    const { cx, cz, rx, rz } = f;
    // the face of the quay (on the channel edge), then the back of its capping beam, which reaches further out
    return [[0, 0.2], [REVETMENT_BACK, 0.5]].some(([out, clear]) => {
      const x = cx + rx * side * (hw + out!);
      const z = cz + rz * side * (hw + out!);
      return water.some((w) => {
        const dx = x - w.x;
        const dz = z - w.z;
        const u = dx * w.rx + dz * w.rz;
        if (Math.abs(dz * w.rx - dx * w.rz) > 1 || Math.abs(u) > w.hw - clear!) return false;
        return Math.abs(ctx.frame(w.b, w.s, u, 0, f).y - y) < 4;
      });
    });
  };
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
  const mouth = routeMouths(ctx);
  for (const side of [-1, 1] as const) buildRevetment(ctx, canyon, side, { s0: GORGE_S0 + 4, s1: GORGE_S1 + 4, sink, lamp: lampTone, skip: mouth }, revetment);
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
