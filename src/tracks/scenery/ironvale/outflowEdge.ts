/**
 * The rapids banks carry on what the gorge starts: the sheet-pile revetment and capping beam as the route edge, and the
 * work lamps, damp band, rust runs and lift joints painted on the leaning concrete above it.
 */
import type { BuildContext } from '../kit/types';
import { Canyon, GORGE_S1 } from './gorgeCommon';
import { buildWallDressing, type DressingStats, WallPaint } from './gorgeGlow';
import { buildRevetment, newRevetmentStats, type RevetmentSink, type RevetmentStats } from './gorgePiles';
import { GLOW } from './outflowKit';
import type { OutflowReg } from './outflowReg';

/** The rapids allow less reach into the channel than the gorge: the facing stands this much further back, m. */
export const RAPIDS_SHIFT = 0.11;
/** And its water stands in waves: the quay is built higher. */
export const RAPIDS_LIFT = 0.8;

export interface RapidsEdgeStats { revetment: RevetmentStats; dressing: DressingStats }

/** `s1` is where the covered hall starts; `outfalls` the big wall outfalls ([s, side, height]) to keep paint off. */
export function buildRapidsEdge(
  ctx: BuildContext, reg: OutflowReg, s1: number, outfalls: ReadonlyArray<readonly [number, -1 | 1, number]>,
): RapidsEdgeStats {
  const canyon = new Canyon(ctx);
  const sink: RevetmentSink = {
    surface: (kind, x, z) => ctx.kit.surface(kind, x, z),
    emissive: (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z),
  };
  const lamp = GLOW.amber;
  const s0 = GORGE_S1 + 4;
  const revetment = newRevetmentStats();
  for (const side of [-1, 1] as const) buildRevetment(ctx, canyon, side, { s0, s1, sink, lamp, shift: RAPIDS_SHIFT, lift: RAPIDS_LIFT }, revetment);
  // set pieces hung on the wall: no lamps through their braces, no paint over their chutes
  const taken: ReadonlyArray<readonly [number, -1 | 1, number]> = [
    ...outfalls.map(([s, side]) => [s, side, 9] as const),
    [3588, -1, 22], [3742, -1, 22], [3592, 1, 13],
  ];
  const paint = new WallPaint();
  const dressing = buildWallDressing(ctx, canyon, paint, {
    s0: s0 + 2, s1: s1 - 2, sink, lamp, lampStep: 36, streakStep: 13,
    skip: (s, side) => taken.some(([ts, tside, half]) => tside === side && Math.abs(s - ts) < half),
  });
  const painted = paint.build('outflow:wallPaint');
  if (painted) {
    reg.owner.geo(painted.geometry);
    reg.owner.mat(painted.material);
    reg.owner.obj(painted.mesh, ctx.root);
  }
  return { revetment, dressing };
}
