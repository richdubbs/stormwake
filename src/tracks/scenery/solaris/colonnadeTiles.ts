/**
 * Mosaic and flagstone floors: rectangles (checker, meander border) and round medallions of flat terrain tiles drawn with
 * `terrain` materials (marble / mosaic / terracotta ...) so the caustics and the wet band of the terrain material apply.
 * Tile heights come from a callback (ground + offset on the seabed, a constant on a stylobate).
 */
import type { MaterialKind } from '../../../core/contracts';
import type { Out } from './colonnadeKit';
import { TAU } from './colonnadeKit';

export interface PanelSpec {
  x: number;
  z: number;
  yaw: number;
  /** Extent across (local x) and along (local z), metres. */
  w: number;
  l: number;
  tile: number;
  pattern: 'checker' | 'meander' | 'medallion' | 'flags';
  /** Fill, alternate and border materials. */
  mats: readonly [MaterialKind, MaterialKind, MaterialKind];
  /** Height of the tile top above the ground sample (ground callback decides). */
  y: (x: number, z: number) => number;
  water: number;
  /** Optional per-cell exclusion (world x, z): true skips the tile. */
  skip?: (x: number, z: number) => boolean;
  /** Highest allowed tile top at a cell centre (world x, z); a tile whose top would exceed it is skipped. */
  limit?: (x: number, z: number) => number;
  seed?: number;
}

/** Returns the number of tiles emitted. */
export function tilePanel(out: Out, p: PanelSpec): number {
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  const wx = (lx: number, lz: number): number => p.x + lx * c + lz * s;
  const wz = (lx: number, lz: number): number => p.z - lx * s + lz * c;
  let n = 0;
  const cell = (lx0: number, lz0: number, lx1: number, lz1: number, kind: MaterialKind, lift = 0): void => {
    const xs = [wx(lx0, lz0), wx(lx1, lz0), wx(lx0, lz1), wx(lx1, lz1)];
    const zs = [wz(lx0, lz0), wz(lx1, lz0), wz(lx0, lz1), wz(lx1, lz1)];
    const mx = (xs[0]! + xs[3]!) / 2;
    const mz = (zs[0]! + zs[3]!) / 2;
    if (p.skip && p.skip(mx, mz)) return;
    let y = p.y(mx, mz);
    for (let i = 0; i < 4; i++) y = Math.max(y, p.y(xs[i]!, zs[i]!));
    y += lift;
    if (p.limit && y > p.limit(mx, mz)) return;
    const g = out.terr(kind, p.water);
    g.grid(2, 2, [xs[0]!, y, zs[0]!, xs[1]!, y, zs[1]!, xs[2]!, y, zs[2]!, xs[3]!, y, zs[3]!], { flip: true });
    n++;
  };
  const gap = 0.07;
  if (p.pattern === 'medallion') {
    const R = Math.min(p.w, p.l) / 2;
    const rings = Math.max(2, Math.round(R / p.tile));
    for (let r = 0; r < rings; r++) {
      const r0 = (r / rings) * R + gap;
      const r1 = ((r + 1) / rings) * R - gap;
      const sectors = Math.max(6, Math.round((TAU * (r0 + r1) * 0.5) / (p.tile * 1.2)));
      for (let k = 0; k < sectors; k++) {
        const a0 = (k / sectors) * TAU + 0.01;
        const a1 = ((k + 1) / sectors) * TAU - 0.01;
        const kind = r === rings - 1 ? p.mats[2] : (r + k) % 2 === 0 ? p.mats[0] : p.mats[1];
        const xs = [wx(Math.cos(a0) * r0, Math.sin(a0) * r0), wx(Math.cos(a1) * r0, Math.sin(a1) * r0),
          wx(Math.cos(a0) * r1, Math.sin(a0) * r1), wx(Math.cos(a1) * r1, Math.sin(a1) * r1)];
        const zs = [wz(Math.cos(a0) * r0, Math.sin(a0) * r0), wz(Math.cos(a1) * r0, Math.sin(a1) * r0),
          wz(Math.cos(a0) * r1, Math.sin(a0) * r1), wz(Math.cos(a1) * r1, Math.sin(a1) * r1)];
        const mx = (xs[0]! + xs[3]!) / 2;
        const mz = (zs[0]! + zs[3]!) / 2;
        if (p.skip && p.skip(mx, mz)) continue;
        let y = p.y(mx, mz);
        for (let i = 0; i < 4; i++) y = Math.max(y, p.y(xs[i]!, zs[i]!));
        if (p.limit && y > p.limit(mx, mz)) continue;
        // rows run outward (r0 -> r1), columns along the angle: front face = col x row
        const g = out.terr(kind, p.water);
        g.grid(2, 2, [xs[0]!, y, zs[0]!, xs[1]!, y, zs[1]!, xs[2]!, y, zs[2]!, xs[3]!, y, zs[3]!], { flip: false });
        n++;
      }
    }
    return n;
  }
  const nx = Math.max(1, Math.round(p.w / p.tile));
  const nz = Math.max(1, Math.round(p.l / p.tile));
  const sx = p.w / nx;
  const sz = p.l / nz;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const lx0 = -p.w / 2 + i * sx + gap;
      const lz0 = -p.l / 2 + j * sz + gap;
      const lx1 = -p.w / 2 + (i + 1) * sx - gap;
      const lz1 = -p.l / 2 + (j + 1) * sz - gap;
      const edge = i === 0 || j === 0 || i === nx - 1 || j === nz - 1;
      const inner = i === 1 || j === 1 || i === nx - 2 || j === nz - 2;
      let kind: MaterialKind;
      if (p.pattern === 'flags') {
        const h = Math.sin((i * 12.9898 + j * 78.233 + (p.seed ?? 0)) * 3.17) * 43758.5453;
        const f = h - Math.floor(h);
        kind = f < 0.55 ? p.mats[0] : f < 0.85 ? p.mats[1] : p.mats[2];
      } else if (p.pattern === 'meander') {
        kind = edge ? p.mats[2] : inner ? ((i + j) % 2 === 0 ? p.mats[1] : p.mats[0]) : (i + j) % 2 === 0 ? p.mats[0] : p.mats[1];
      } else {
        kind = edge ? p.mats[2] : (i + j) % 2 === 0 ? p.mats[0] : p.mats[1];
      }
      cell(lx0, lz0, lx1, lz1, kind);
    }
  }
  return n;
}
