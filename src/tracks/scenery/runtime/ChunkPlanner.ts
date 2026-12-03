/**
 * Chunk planner for the static kit: for each material group it tries several chunk spans along the main line and keeps the one
 * with the lowest modelled cost over the chase views, cost = draws + triangles / trisPerDraw. Sparse materials end up in
 * small local chunks (drawn only near their place), heavy ones split just enough to save triangles, ubiquitous light ones
 * stay whole. Replaces fixed "chunk until N triangles" rules.
 */
import type { PlanInfo } from '../kit/SceneKit';
import type { TrackSpline } from '../../TrackSpline';
import type { BudgetConfig } from './budgetConfig';
import { chunkCull } from './BudgetPass';
import { meanView, viewSamples, type Item, type ViewSample } from './viewModel';

export function createChunkPlanner(spline: TrackSpline, cfg: BudgetConfig): (info: PlanInfo) => number {
  let views: ViewSample[] | null = null;
  return (info) => {
    // ADDITIVE (budget): a course may fix the span of a named layer
    const fixed = cfg.planSpanByLabel?.[info.label];
    if (fixed !== undefined) return fixed;
    if (!views) views = viewSamples(spline, 100);
    const cells = info.cells;
    const cull = chunkCull(info.edge, info.label, cfg);
    let bestSpan = 1e9;
    let bestCost = Infinity;
    for (const span of cfg.planSpans) {
      const items: Item[] = [];
      let cur: { o0: number; o1: number; n: number; box: Float64Array } | null = null;
      const close = (): void => {
        if (!cur) return;
        const b = cur.box;
        items.push({
          x: (b[0]! + b[3]!) / 2, y: (b[1]! + b[4]!) / 2, z: (b[2]! + b[5]!) / 2,
          r: Math.hypot(b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!) / 2, cull, tris: cur.n, box: b,
        });
        cur = null;
      };
      for (const c of cells) {
        if (cur && (c.o - cur.o1 > span * 0.7 || c.o - cur.o0 > span)) close();
        if (!cur) cur = { o0: c.o, o1: c.o, n: 0, box: new Float64Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]) };
        cur.o1 = c.o; cur.n += c.n;
        for (let k = 0; k < 3; k++) { cur.box[k] = Math.min(cur.box[k]!, c.box[k]!); cur.box[3 + k] = Math.max(cur.box[3 + k]!, c.box[3 + k]!); }
      }
      close();
      const m = meanView(items, views);
      const cost = m.draws + m.tris / cfg.trisPerDraw;
      if ((globalThis as { __planDebug?: boolean }).__planDebug) console.log(`plan ${info.label} span ${span}: chunks ${items.length} draws ${m.draws.toFixed(2)} tris ${Math.round(m.tris)} cost ${cost.toFixed(2)} cull ${Math.round(cull)} cells ${cells.length}`);
      // prefer the larger span on (near) ties: fewer meshes to build and cull
      if (cost < bestCost - 1e-9 || (Math.abs(cost - bestCost) <= 1e-9 && span > bestSpan)) { bestCost = cost; bestSpan = span; }
    }
    return bestSpan;
  };
}
