/**
 * THE CORNER HOUSES OF THE HIDDEN LANES. The main loop's generic wall is left out 30 m either side of the place where a level
 * route crosses it (./secrets/omit), which is far more than the doorway itself: what was left on both sides of every opening was a
 * hollow cut through the banks. Here those margins are built up as solid buildings with a half-drowned ground floor, floor slabs,
 * windowed fronts, backs and gable ends, a roof with its plant, and a lit corner post at the edge of each opening (cyan on the
 * left bank, pink on the right, as everywhere on the course).
 *
 * Nothing is built over any route's water: every length checks its whole footprint, and stays 3.5 m clear of the opening, where
 * the clues stand.
 */
import type { BuildContext, SceneryModule } from '../kit/types';
import { leanAt, L, staticDraw, type Draw, type P3, type PaintName, type LayerId } from './city/draw';
import { GROUND_FACE, GROUND_M, wallAxes, wallPoint } from './blocks';
import { Headroom, edgeAt, inTunnel, sideColor, type EdgePoint } from './kit';
import { kowloonSecretMouthList } from './terrainStyle';
import { openingOnWall } from './secrets/kit';

const ep = (): EdgePoint => ({} as EdgePoint);
/** Kept clear of the doorway itself, m of main loop. */
export const JAMB_CLEAR_M = 3.5;
const STEP_M = 5.2;
const DEPTHS = [7.2, 4.2, 2.2] as const;
const FRONTS: ReadonlyArray<readonly [LayerId, PaintName]> = [
  [L.tenementB, 'rose'], [L.shophouse, 'cream'], [L.tenement, 'concreteWarm'], [L.tenementB, 'teal'], [L.shophouse, 'brick'], [L.tenement, 'olive'],
];

export interface MouthLot { s0: number; s1: number; side: -1 | 1; depth: number; /** which end meets the doorway: -1 the low s end, +1 the high one */ jamb: -1 | 1 }

/** Whether a point lies in or just beside the water of a hidden route, from below its surface to `above` metres over it. */
function inRoute(ctx: BuildContext, x: number, y: number, z: number, above: number): boolean {
  for (let b = 1; b < ctx.spline.branchCount; b++) {
    for (const n of ctx.spline.samples(b)) {
      const dx = x - n.x; const dz = z - n.z;
      if (Math.abs(dz * n.rx - dx * n.rz) > 3.2) continue;
      const u = dx * n.rx + dz * n.rz;
      if (Math.abs(u) < n.w + 0.8 && y - n.y > -4 && y - n.y < above) return true;
    }
  }
  return false;
}

/** The buildable lots beside every doorway: runs of main-loop wall with nothing of a route in their footprint. */
export function mouthLots(ctx: BuildContext): MouthLot[] {
  const lots: MouthLot[] = [];
  const mouths = kowloonSecretMouthList();
  ctx.layout.branches.forEach((def, b) => {
    const door = def.doorway;
    if (b === 0 || !door) return;
    const op = openingOnWall(ctx, b, door.side, door.s0, door.s1) ?? { s0: door.s0 + 16, s1: door.s0 + 34 };
    const mouth = mouths.find((m) => m.side === door.side && m.s0 <= op.s1 && m.s1 >= op.s0);
    if (!mouth) return;
    for (const [from, to, jamb] of [[mouth.s0, op.s0 - JAMB_CLEAR_M, 1], [op.s1 + JAMB_CLEAR_M, mouth.s1, -1]] as const) {
      let run: MouthLot | null = null;
      const n = Math.max(0, Math.floor((to - from) / STEP_M));
      for (let i = 0; i < n; i++) {
        // lengths are counted from the doorway outward, so that the last one ends at the jamb
        const sa = jamb > 0 ? to - (n - i) * STEP_M : from + i * STEP_M;
        const sb = sa + STEP_M;
        let depth = 0;
        if (!inTunnel(ctx, (sa + sb) / 2)) {
          for (const d of DEPTHS) {
            const clear = [sa, (sa + sb) / 2, sb].every((q) => [-0.3, d * 0.5, d + 0.5].every((out) => {
              const [x, , z] = wallPoint(ctx, q, door.side, out, 0);
              const w = edgeAt(ctx.spline, q, door.side, 0, ep()).water;
              return [1, 8, 15].every((h) => !inRoute(ctx, x, w + h, z, 14)) && Headroom.of(ctx).ceiling(x, z, w, 0.8) > w + 21;
            }));
            if (clear) { depth = d; break; }
          }
        }
        if (depth && run && run.depth === depth) run.s1 = sb;
        else {
          if (run) lots.push(run);
          run = depth ? { s0: sa, s1: sb, side: door.side, depth, jamb } : null;
        }
      }
      if (run) lots.push(run);
    }
  });
  return lots;
}

function house(ctx: BuildContext, draw: Draw, lot: MouthLot, index: number, r: () => number): void {
  const { s0, s1, side, depth } = lot;
  const len = s1 - s0;
  const bays = Math.max(1, Math.round(len / 10.4));
  for (let k = 0; k < bays; k++) {
    const a = s0 + (len * k) / bays; const b = s0 + (len * (k + 1)) / bays;
    const [layer, paint] = FRONTS[(index * 2 + k) % FRONTS.length]!;
    const segs = Math.max(1, Math.round((b - a) / STEP_M));
    const waters: number[] = [];
    for (let i = 0; i <= segs; i++) waters.push(edgeAt(ctx.spline, a + ((b - a) * i) / segs, side, 0, ep()).water);
    const low = Math.min(...waters); const high = Math.max(...waters);
    const roofY = high + GROUND_M + 6.4 + Math.floor(r() * 3) * 3.2;
    const uv = Math.floor(r() * 8) * 2.4;
    for (let i = 0; i < segs; i++) {
      const p = a + ((b - a) * i) / segs; const q = a + ((b - a) * (i + 1)) / segs;
      const w = wallAxes(ctx, (p + q) / 2, side);
      const front: P3 = [w.nx, 0, w.nz]; const back: P3 = [-w.nx, 0, -w.nz];
      const F = (s: number, y: number, out = -0.2): P3 => wallPoint(ctx, s, side, out, y);
      draw.quad(L.plain, 'wet', F(p, low - 5, GROUND_FACE), F(q, low - 5, GROUND_FACE), F(p, low - 0.5, GROUND_FACE), F(q, low - 0.5, GROUND_FACE), front, [p, 0, q, 4.5]);
      draw.quad(L.shopfront, paint, F(p, low - 0.5, GROUND_FACE), F(q, low - 0.5, GROUND_FACE), F(p, low + GROUND_M, GROUND_FACE), F(q, low + GROUND_M, GROUND_FACE), front, [p + k * 4, 0, q + k * 4, 4]);
      // the left bank's cyan nosing carries on across these fronts at the height of the walls' own (./edges), so the water's edge stays
      // marked right up to the mouth of a lane; it is paint on the city's own mesh, so it costs two triangles and no draw
      if (side < 0) draw.quad(L.plain, 'sillIce', F(p, waters[i]! + 0.55, GROUND_FACE - 0.08), F(q, waters[i + 1]! + 0.55, GROUND_FACE - 0.08), F(p, waters[i]! + 0.66, GROUND_FACE - 0.08), F(q, waters[i + 1]! + 0.66, GROUND_FACE - 0.08), front, [p, 0, q, 0.11]);
      draw.quad(layer, paint, F(p, low + GROUND_M), F(q, low + GROUND_M), F(p, roofY), F(q, roofY), front, [uv + p - a, 0, uv + q - a, roofY - low - GROUND_M]);
      // floor slabs standing proud of the face, the soffit over the shops and the parapet
      for (let y = low + GROUND_M; y < roofY - 1; y += 3.2) draw.quad(L.plain, 'concrete', F(p, y - 0.24, -0.44), F(q, y - 0.24, -0.44), F(p, y + 0.04, -0.44), F(q, y + 0.04, -0.44), front, [p, 0, q, 0.3]);
      draw.quad(L.plain, 'concrete', F(p, low + GROUND_M - 0.24, -0.44), F(q, low + GROUND_M - 0.24, -0.44), F(p, low + GROUND_M - 0.24, 0), F(q, low + GROUND_M - 0.24, 0), [0, -1, 0], [p, 0, q, 0.44]);
      draw.quad(L.plain, 'concrete', F(p, roofY - 0.1, -0.44), F(q, roofY - 0.1, -0.44), F(p, roofY + 0.7, -0.44), F(q, roofY + 0.7, -0.44), front, [p, 0, q, 0.8]);
      draw.quad(L.roof, 'wet', F(p, roofY), F(q, roofY), F(p, roofY, depth), F(q, roofY, depth), [0, 1, 0], [p, 0, q, depth]);
      draw.quad(layer, paint, F(p, low - 5, depth), F(q, low - 5, depth), F(p, roofY, depth), F(q, roofY, depth), back, [uv + p - a + 7, 0, uv + q - a + 7, roofY - low + 5]);
    }
    // gable ends of the bay
    for (const [q, dir] of [[a, -1], [b, 1]] as const) {
      const w = wallAxes(ctx, q, side);
      draw.quad(L.tenement, paint, wallPoint(ctx, q, side, -0.2, low - 5), wallPoint(ctx, q, side, depth, low - 5), wallPoint(ctx, q, side, -0.2, roofY), wallPoint(ctx, q, side, depth, roofY), [w.tx * dir, 0, w.tz * dir], [uv, 0, uv + depth, roofY - low + 5]);
    }
    // a drain pipe, and on the roof a tank or a cooling unit
    const m = (a + b) / 2;
    const ax = wallAxes(ctx, a + 0.4, side);
    const [dx, , dz] = wallPoint(ctx, a + 0.4, side, -0.5, 0);
    draw.box(L.plain, k % 2 ? 'rust' : 'steel', dx, (low + roofY) / 2, dz, 0.18, roofY - low, 0.18, ax.yaw);
    const mx = wallAxes(ctx, m, side);
    const [rx, , rz] = wallPoint(ctx, m, side, depth * 0.45, 0);
    if ((index + k) % 2 === 0) draw.cyl(L.planks, 'timber', rx, roofY, rz, Math.min(1.3, depth * 0.3), Math.min(1.3, depth * 0.3), 2.2, 8, 'top');
    else draw.box(L.corrugated, 'grey', rx, roofY + 0.7, rz, depth * 0.45, 1.4, 2.6, mx.yaw);
  }
  // the corner post at the doorway's edge: a steel angle with hazard feet and a lit tube in the bank's colour
  const q = lot.jamb > 0 ? s1 : s0;
  const w = wallAxes(ctx, q, side);
  const [x, , z] = wallPoint(ctx, q, side, -0.45, 0);
  draw.box(L.hazard, 'concrete', x, w.water + 0.7, z, 0.55, 2.2, 0.55, w.yaw);
  draw.box(L.plain, 'steel', x, w.water + 5.6, z, 0.34, 8, 0.34, w.yaw);
  const [lx, , lz] = wallPoint(ctx, q, side, -0.66, 0);
  leanAt(ctx.kit.emissive(sideColor(side), 2.6, lx, lz), lx, w.water + 5.6, lz, 0.12, 7.4, 0.12, w.yaw);
}

export const buildKowloonMouths: SceneryModule = (ctx) => {
  const draw = staticDraw(ctx);
  const r = ctx.rng('kowloon:mouths');
  mouthLots(ctx).forEach((lot, i) => house(ctx, draw, lot, i, r));
};
