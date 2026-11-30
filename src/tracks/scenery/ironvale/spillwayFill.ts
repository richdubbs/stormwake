/**
 * Plateau patches: the generic terrain pass omits land-fill cells around its own channel footprints and wall skips
 * (sluice mouth, penstock nozzle), which leaves voids behind the structures. These helpers mesh the same land
 * function over such rectangles. Where terrain already exists the patch sinks below it (hidden), elsewhere it follows
 * the land function exactly, so seams close.
 */
import { ironvaleStyle } from '../terrain/ironvaleStyle';
import { loft, lerp, PLATEAU, type Sw } from './spillwayKit';

export interface PatchOptions {
  /** pin to a flat level near a structure: returns weight 0..1 for the (x, z) point (1 = pinned to `level`) */
  pin?: (x: number, z: number) => number;
  level?: number;
  kind?: 'rock' | 'concrete' | 'darkConcrete';
  /** custom surface height (replaces the style's land function where no terrain exists) */
  height?: (x: number, z: number) => number;
  /** terrain waterY for the wet-shoreline band (default -1000 = never near water) */
  waterY?: number;
}

export function landPatch(
  sw: Sw, x0: number, x1: number, z0: number, z1: number, step: number, sink = 0.4, opts: PatchOptions = {},
): void {
  const { ctx } = sw;
  const nx = Math.max(2, Math.ceil((x1 - x0) / step) + 1);
  const nz = Math.max(2, Math.ceil((z1 - z0) / step) + 1);
  const g = ctx.kit.terrain(opts.kind ?? 'rock', (x0 + x1) / 2, (z0 + z1) / 2);
  g.waterY = opts.waterY ?? -1000;
  const hs = new Float32Array(nx * nz);
  for (let i = 0; i < nz; i++) {
    for (let j = 0; j < nx; j++) {
      const x = lerp(x0, x1, j / (nx - 1));
      const z = lerp(z0, z1, i / (nz - 1));
      const h = ctx.ground.heightAt(x, z);
      const land = opts.height ? opts.height(x, z) : ironvaleStyle.land(x, z, 0, 0);
      let y = h > -900 ? h - sink - 0.6 : land;
      if (opts.pin) {
        const w = opts.pin(x, z);
        if (w > 0) y = h > -900 ? y : lerp(y, opts.level ?? PLATEAU, w);
      }
      hs[i * nx + j] = y;
    }
  }
  loft(g, nz, nx, (i, j, o) => {
    o[0] = lerp(x0, x1, j / (nx - 1));
    o[1] = hs[i * nx + j]!;
    o[2] = lerp(z0, z1, i / (nz - 1));
  }, { flip: true });
}
