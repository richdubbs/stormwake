/**
 * Island landforms of the Solaris archipelago: the analytic height function of every islet (limestone body with
 * a steep rim, strata terraces, a harbour cove on the side that faces the course, mesa top for the monastery
 * crag, tall steep sea stacks and long fog-blue backbone ridges) and the merged low-poly mesh built from it.
 *
 * Each island is meshed as a regular grid sampled from its height function, so `GroundIndex` over the very same
 * triangles answers "where is the surface" exactly like the generic terrain pass does: houses, trees and mills
 * placed with it sit on the rendered mesh. Quads are split between `limestone` (cliffs, rims, village slopes) and
 * `mossRock` (scrub-covered treads) terrain materials; both builders live in the generic far-field's own
 * buckets, so the islands add NO draw call.
 */
import { clamp, smoothstep } from '../../../core/math';
import { GroundIndex } from '../terrain/GroundIndex';
import { fbm3, ridged3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';

export type IslandKind = 'isle' | 'crag' | 'stack' | 'ridge';

export interface IslandSpec {
  id: string;
  kind: IslandKind;
  x: number;
  z: number;
  /** Mean radius (m). */
  radius: number;
  /** Major / minor axis ratio (>= 1). */
  aspect: number;
  /** Direction of the major axis in the XZ plane: (cos yaw, sin yaw). */
  yaw: number;
  /** Summit height above the sea (m). */
  height: number;
  seed: number;
  /** Strata riser height (m); 0 = smooth. */
  terrace: number;
  /** Houses at 'ultra' (scaled by the quality density). */
  village: number;
  chapels: number;
  windmills: number;
  lighthouse: boolean;
  monastery: boolean;
  /** Carve a harbour cove toward the course and build a mole with moored boats. */
  mole: boolean;
  cypress: number;
  /** Dark sea-cave mouths on the course-facing side (stacks). */
  caves: number;
}

export type HeightFn = (x: number, z: number) => number;

export const FLOOR = -14;

/** Island-frame helpers shared with the dressing code. */
export function semiAxes(s: IslandSpec): { A: number; B: number } {
  return { A: s.radius * Math.sqrt(s.aspect), B: s.radius / Math.sqrt(s.aspect) };
}

export function islandHeight(s: IslandSpec, toX: number, toZ: number): HeightFn {
  const c = Math.cos(s.yaw);
  const sn = Math.sin(s.yaw);
  const { A, B } = semiAxes(s);
  const sd = s.seed;
  const steep = s.kind === 'crag' ? 0.3 : s.kind === 'stack' ? 0.3 : s.kind === 'ridge' ? 0.85 : 0.6;
  // angle (island frame) of the direction toward the course: the harbour cove opens there
  const dx0 = toX - s.x;
  const dz0 = toZ - s.z;
  const coveAng = Math.atan2((-dx0 * sn + dz0 * c) / B, (dx0 * c + dz0 * sn) / A);
  return (x: number, z: number): number => {
    const dx = x - s.x;
    const dz = z - s.z;
    const lx = (dx * c + dz * sn) / A;
    const lz = (-dx * sn + dz * c) / B;
    const rho0 = Math.hypot(lx, lz);
    if (rho0 > 1.7) return FLOOR;
    const ang = Math.atan2(lz, lx);
    const wob = 0.88 + 0.6 * (fbm3(Math.cos(ang) * 1.3 + sd, Math.sin(ang) * 1.3 + sd * 0.37, sd * 0.11, 3) - 0.5);
    const rho = rho0 / wob;
    if (rho >= 1) return Math.max(FLOOR, -1.5 - (rho - 1) * 45);
    const m = 1 - rho * rho;
    let y = s.height * Math.pow(m, steep);
    const rd = ridged3(lx * 2.1 + sd, lz * 2.1 + sd * 0.5, sd * 0.3, 3);
    y *= (s.kind === 'ridge' ? 0.7 : 0.62) + (s.kind === 'ridge' ? 0.5 : 0.55) * rd;
    if (s.kind !== 'ridge') {
      y += (fbm3(x * 0.045 + sd, sd, z * 0.045, 2) - 0.5) * s.height * 0.1 * smoothstep(0, 0.35, m);
    }
    if (s.mole) {
      // harbour cove: the cliff opens up to a bowl toward the course so the village can climb from a quay
      let da = ang - coveAng;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      const cove = Math.exp(-(da * da) / (2 * 0.3 * 0.3));
      y *= 1 - 0.84 * cove * (1 - smoothstep(0.08, 0.7, m));
    }
    if (s.kind === 'crag' && s.monastery) {
      const f = y / s.height;
      y = y + (s.height * 0.94 - y) * smoothstep(0.62, 0.84, f);
    }
    y = Math.min(y, s.height);
    if (s.terrace > 0 && y > 1) {
      // strata: flat treads joined by risers; fades out toward the summit and shifts with noise so the benches are not level
      const off = (fbm3(x * 0.011 + sd, sd * 0.2, z * 0.011, 2) - 0.5) * 7;
      const q = (y + off) / s.terrace;
      const f = q - Math.floor(q);
      const stair = (Math.floor(q) + smoothstep(0.34, 0.8, f)) * s.terrace - off;
      const w = smoothstep(0.88 * s.height, 0.42 * s.height, y) * smoothstep(0.4, 3.5, y);
      y += (stair - y) * w;
    }
    return Math.max(y, -0.6);
  };
}

export interface IslandGrid {
  spec: IslandSpec;
  sea: number;
  rows: number;
  cols: number;
  x0: number;
  z0: number;
  /** Grid spacing (m). */
  step: number;
  /** xyz triples, row-major (rows run toward +Z, columns toward +X): the same layout the terrain pass uses. */
  pts: Float32Array;
  hs: Float32Array;
  /** Exact height query over the island's own triangles (absolute y; -1000 outside the grid). */
  ground: GroundIndex;
  height: HeightFn;
}

/** Sample an island's height function on its grid and index the triangles (nothing is emitted yet). */
export function sampleIsland(ctx: BuildContext, spec: IslandSpec, height: HeightFn, sea: number): IslandGrid {
  const { A, B } = semiAxes(spec);
  const half = Math.max(A, B) * 1.5;
  const q = ctx.q;
  const base = spec.kind === 'ridge' ? clamp(spec.radius / 9, 34, 60)
    : spec.kind === 'stack' ? clamp(spec.radius / 6, 3.5, 7)
      : clamp(spec.radius / 11, 9, 26);
  const cell = base / (spec.kind === 'stack' ? Math.max(0.7, q.detail) : q.detail ** 0.8);
  const n = Math.max(8, Math.ceil((half * 2) / cell));
  const cols = n + 1;
  const rows = n + 1;
  const x0 = spec.x - half;
  const z0 = spec.z - half;
  const step = (half * 2) / n;
  const pts = new Float32Array(rows * cols * 3);
  const hs = new Float32Array(rows * cols);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = x0 + i * step;
      const z = z0 + j * step;
      const y = height(x, z);
      const k = j * cols + i;
      hs[k] = y;
      pts[k * 3] = x; pts[k * 3 + 1] = sea + y; pts[k * 3 + 2] = z;
    }
  }
  const ground = new GroundIndex(Math.max(8, step * 1.5));
  ground.addGrid(rows, cols, pts);
  return { spec, sea, rows, cols, x0, z0, step, pts, hs, ground, height };
}

/**
 * Emit one island into the shared far-field terrain buckets. `built(x, z)` says whether a village stands there
 * (those quads stay pale limestone instead of green scrub). Returns the triangles added.
 */
export function emitIsland(ctx: BuildContext, g: IslandGrid, built: (x: number, z: number) => boolean): number {
  const { spec, rows, cols, hs, pts, step, x0, z0, sea } = g;
  // 0 = skipped (deep water), 1 = limestone, 2 = scrub (mossRock)
  const kind = new Uint8Array((rows - 1) * (cols - 1));
  const sd = spec.seed;
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = hs[j * cols + i]!;
      const b = hs[j * cols + i + 1]!;
      const c = hs[(j + 1) * cols + i]!;
      const d = hs[(j + 1) * cols + i + 1]!;
      const lo = Math.min(a, b, c, d);
      const hi = Math.max(a, b, c, d);
      if (hi <= FLOOR + 0.1) continue;
      let mat = 1;
      const mid = (a + b + c + d) / 4;
      const slope = (hi - lo) / step;
      const x = x0 + (i + 0.5) * step;
      const z = z0 + (j + 0.5) * step;
      const nz = fbm3(x * 0.016 + sd, sd * 0.3, z * 0.016, 3);
      if (spec.kind === 'ridge') {
        if (mid > 6 && slope < 0.9 && nz > 0.5) mat = 2;
      } else if (spec.kind === 'isle') {
        if (mid > 2.5 && mid < spec.height * 0.9 && slope < 0.5 && nz > 0.4 && !built(x, z)) mat = 2;
      } else if (mid > 4 && slope < 0.4 && nz > 0.55) mat = 2;
      kind[j * (cols - 1) + i] = mat;
    }
  }
  let triangles = 0;
  for (const [mat, name] of [[1, 'limestone'], [2, 'mossRock']] as const) {
    const b = ctx.kit.terrain(name, 0, 0);
    b.waterY = sea;
    const before = b.triangleCount;
    b.grid(rows, cols, pts, { flip: true, skipQuad: (r, c) => kind[r * (cols - 1) + c] !== mat });
    triangles += b.triangleCount - before;
  }
  return triangles;
}
