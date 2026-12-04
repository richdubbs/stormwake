/**
 * The canal-lip flume of the Breakwater Leap (branch 3, s3 228-500): the shared channel terrain draws its raised sides as one
 * long flat slab, so they are faced here as an ancient stone conduit: coursed honey stone, a moulded coping and drip course,
 * pilaster strips and stepped corbels under the soffit.
 *
 * Art only. The facing sits 8 cm outside the slab it covers (3.5 m outside the route's edge), and a stretch is left out
 * wherever it would come near the main channel's driving space.
 */
import type { BuildContext } from '../kit/types';
import { LFrame } from './harborGeo';
import { sweepAuto } from './harborAqueduct';
import { P, paintAt } from './worldPaint';

const BRANCH = 3;
const S0 = 228;
const S1 = 500;
/** The slab's outer face stands this far outside the route's edge (the water ribbon's skirt). */
const SKIRT = 3.5;

const COPING = [-0.12, 1.7, 0.32, 1.7, 0.32, 1.98, 0.46, 2.08, 0.46, 2.36, -0.12, 2.36];
const DRIP = [-0.12, -0.5, 0.16, -0.5, 0.34, -0.22, 0.34, 0.08, -0.12, 0.08];

export function buildFlume(ctx: BuildContext): void {
  if (ctx.spline.branchCount <= BRANCH) return;
  const nodes = ctx.spline.samples(BRANCH);
  const main = ctx.spline.samples(0).filter((n) => n.s >= 2250 && n.s <= 3600);
  const q = ctx.q.quality;
  const step = q === 'ultra' ? 5 : q === 'high' ? 6 : 10;
  const end = Math.min(S1, nodes.length ? nodes[nodes.length - 1]!.s - 8 : S0);

  const depthAt = (s: number): number => {
    let i = 0;
    while (i < nodes.length - 1 && nodes[i]!.s < s) i++;
    return nodes[i]!.depth;
  };
  const nearMain = (x: number, z: number, lo: number, hi: number): boolean => {
    for (const m of main) {
      const dx = x - m.x;
      const dz = z - m.z;
      if (dx * dx + dz * dz > (m.w + 5) * (m.w + 5) || Math.abs(dx * m.tx + dz * m.tz) > 6) continue; // abreast only
      if (Math.abs(dx * m.rx + dz * m.rz) < m.w + 1.2 && hi - m.y > -1 && lo - m.y < 6.2) return true;
    }
    return false;
  };

  interface Station { x: number; y: number; z: number; ox: number; oz: number; yaw: number; hw: number; floor: number; s: number }
  for (const side of [-1, 1] as const) {
    const runs: Station[][] = [[]];
    for (let s = S0; s <= end; s += step) {
      const hw = ctx.frame(BRANCH, s, 0, 0).halfWidth;
      const f = ctx.frame(BRANCH, s, side * (hw + SKIRT + 0.08), 0);
      const floor = -depthAt(s) * 0.52; // the floor at the route's edge: the slab's lower arris
      if (nearMain(f.x, f.z, f.cy + floor - 0.5, f.cy + 2.4)) {
        if (runs[runs.length - 1]!.length) runs.push([]);
        continue;
      }
      runs[runs.length - 1]!.push({ x: f.x, y: f.cy, z: f.z, ox: f.rx * side, oz: f.rz * side, yaw: f.yaw, hw, floor, s });
    }
    for (const run of runs) {
      // chunk the run so each piece is culled on its own
      for (let a = 0; a + 1 < run.length; a += 12) {
        const part = run.slice(a, a + 13);
        const n = part.length;
        const mid = part[n >> 1]!;
        const wall = new Float32Array(n * 6);
        const top = { p: [] as number[], a: [] as number[], b: [] as number[] };
        const low = { p: [] as number[], a: [] as number[], b: [] as number[] };
        part.forEach((st, i) => {
          wall.set([st.x, st.y + st.floor, st.z, st.x, st.y + 1.75, st.z], i * 6);
          top.p.push(st.x, st.y, st.z);
          low.p.push(st.x, st.y + st.floor, st.z);
          for (const g of [top, low]) {
            g.a.push(st.ox, 0, st.oz);
            g.b.push(0, 1, 0);
          }
        });
        paintAt(ctx, P.stone, mid.x, mid.z).grid(n, 2, wall, { flip: side > 0 });
        const pale = paintAt(ctx, P.stonePale, mid.x, mid.z);
        sweepAuto(pale, top.p, top.a, top.b, COPING);
        sweepAuto(pale, low.p, low.a, low.b, DRIP);
        if (q === 'low') continue;
        for (let i = 0; i < n - 1; i++) {
          const st = part[i]!;
          const F = new LFrame(st.x, st.y, st.z, st.yaw);
          // two-step corbel carrying the drip course, reaching back under the soffit (never down into headroom)
          if (!nearMain(st.x, st.z, st.y + st.floor - 1.5, st.y + st.floor)) {
            pale.box(F.m(-side * 0.45, st.floor - 0.8, 0, 1.5, 0.62, 0.85));
            pale.box(F.m(-side * 0.75, st.floor - 1.28, 0, 0.9, 0.4, 0.65));
          }
          if (Math.round((st.s - S0) / step) % 2 === 0) {
            const h = 1.75 - st.floor;
            pale.box(F.m(side * 0.08, st.floor + h / 2, 0, 0.34, h, 1.15));
          } else {
            // a small framed scupper mouth between the pilasters, with the damp stain under it
            const y = st.floor * 0.3 + 0.55;
            pale.box(F.m(side * 0.03, y, 0, 0.12, 0.86, 0.9));
            paintAt(ctx, P.shadow, mid.x, mid.z, false).box(F.m(side * 0.08, y - 0.06, 0, 0.1, 0.42, 0.46));
            const drop = y - 0.43 - st.floor;
            if (drop > 0.2) paintAt(ctx, P.stoneDark, mid.x, mid.z, false).box(F.m(side * 0.02, st.floor + drop / 2, 0, 0.08, drop, 0.34));
          }
        }
      }
    }
  }
}
