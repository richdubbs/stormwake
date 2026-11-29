/** Small shared vocabulary for the forge recipes. */
import { color, float, floor, fract, min, mix, mod, smoothstep, vec2 } from 'three/tsl';
import { cellHash, type F, type V2, type V3 } from './noise';

/**
 * What a recipe produces for one texel of its tile.
 * `uv.x` runs along the surface ("right"), `uv.y` runs UP the surface: water streaks flow toward -y.
 */
export interface Surfel {
  albedo: V3; // linear
  rough: F; // 0..1
  height: F; // 0..1 across the set's relief depth
  metal?: F; // 0..1
  ao?: F; // extra authored occlusion, multiplied with the height-derived term
}

export type SurfaceRecipe = (uv: V2) => Surfel;

/** Descending smoothstep: 1 below `lo`, 0 above `hi`. (WGSL leaves smoothstep(hi, lo) undefined.) */
export const fall = (lo: number | F, hi: number | F, x: F): F => smoothstep(lo, hi, x).oneMinus();
export const rise = (lo: number | F, hi: number | F, x: F): F => smoothstep(lo, hi, x);

/** Distance of fract(x) to the nearest integer, 0 at cell borders, 0.5 in the middle. */
export const edge01 = (x: F): F => {
  const f = fract(x);
  return min(f, f.oneMinus());
};

/** Two stable random numbers for integer cell (ix, iy) on an (nx, ny) periodic lattice. */
export const rand2 = (ix: F, iy: F, nx: number, ny: number, seed: number): V2 =>
  cellHash(vec2(ix, iy), vec2(nx, ny), float(seed));

export const cellIndex = (x: F, n: number): F => mod(floor(x), float(n));

export const col = (hex: number): V3 => color(hex) as unknown as V3;

/** Picks one of `palette` by t in [0,1) with soft transitions between neighbours. */
export const ramp = (t: F, palette: readonly number[], softness = 0.5): V3 => {
  const n = palette.length;
  let out: V3 = col(palette[0]);
  for (let i = 1; i < n; i++) {
    const edge = i / n;
    const w = softness / n;
    out = mix(out, col(palette[i]), smoothstep(edge - w, edge + w, t)) as V3;
  }
  return out;
};

export const tint = (a: V3, b: V3 | number, t: F | number): V3 =>
  mix(a, typeof b === 'number' ? col(b) : b, t) as V3;
