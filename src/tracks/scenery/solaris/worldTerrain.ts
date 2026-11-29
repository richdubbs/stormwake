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
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import { clamp, smoothstep } from '../../../core/math';
import { GroundIndex } from '../terrain/GroundIndex';
import { fbm3, ridged3, vnoise3 } from '../kit/noise';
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

export const FLOOR = -10;

/** Island-frame helpers shared with the dressing code. */
export function semiAxes(s: IslandSpec): { A: number; B: number } {
  return { A: s.radius * Math.sqrt(s.aspect), B: s.radius / Math.sqrt(s.aspect) };
}

/** 0..1 pseudo-random from the island seed (value noise at integer lattice points). */
function seedRand(seed: number, k: number): number {
  return vnoise3(seed * 0.173 + k * 9.31, k * 3.7 + 0.5, seed * 0.071 + k);
}

export function islandHeight(s: IslandSpec, toX: number, toZ: number): HeightFn {
  const c = Math.cos(s.yaw);
  const sn = Math.sin(s.yaw);
  const { A, B } = semiAxes(s);
  const sd = s.seed;
  const steep = s.kind === 'crag' ? 0.3 : s.kind === 'stack' ? 0.3 : s.kind === 'ridge' ? 0.85 : 0.52;
  // angle (island frame) of the direction toward the course: the harbour cove opens there
  const dx0 = toX - s.x;
  const dz0 = toZ - s.z;
  const coveAng = Math.atan2((-dx0 * sn + dz0 * c) / B, (dx0 * c + dz0 * sn) / A);
  // secondary summits (island frame, normalised): knuckles that break the dome silhouette
  const bumps: Array<[number, number, number]> = [];
  if (s.kind === 'isle' || s.kind === 'ridge') {
    const n = s.kind === 'ridge' ? 4 : 2;
    for (let k = 0; k < n; k++) {
      bumps.push([(seedRand(sd, k * 3) - 0.5) * 1.3, (seedRand(sd, k * 3 + 1) - 0.5) * 0.9, 0.12 + seedRand(sd, k * 3 + 2) * 0.1]);
    }
  }
  return (x: number, z: number): number => {
    const dx = x - s.x;
    const dz = z - s.z;
    const lx = (dx * c + dz * sn) / A;
    const lz = (-dx * sn + dz * c) / B;
    const rho0 = Math.hypot(lx, lz);
    if (rho0 > 1.7) return FLOOR;
    const ang = Math.atan2(lz, lx);
    const wob = 0.88 + 0.62 * (fbm3(Math.cos(ang) * 1.3 + sd, Math.sin(ang) * 1.3 + sd * 0.37, sd * 0.11, 3) - 0.5);
    const rho = rho0 / wob;
    if (rho >= 1) {
      // sandy shelf just under the surface (turquoise halo), then a steeper drop
      const e = rho - 1;
      return Math.max(FLOOR, e < 0.1 ? -0.9 - e * 22 : -3.1 - (e - 0.1) * 90);
    }
    const m = 1 - rho * rho;
    let y = s.height * Math.pow(m, steep);
    // spurs and ravines: ridged noise that varies with angle and radius
    const spur = ridged3(Math.cos(ang) * 1.8 + sd, Math.sin(ang) * 1.8 + sd * 0.5, rho * 2.4, 3);
    const pk = s.kind === 'ridge' ? 0.72 : 0.64;
    y *= pk + (1.2 - pk) * spur;
    if (s.kind !== 'stack') {
      for (const [bx, bz, bs] of bumps) {
        const d2 = (lx - bx) * (lx - bx) + (lz - bz) * (lz - bz);
        y += s.height * 0.2 * Math.exp(-d2 / (bs * bs)) * smoothstep(0, 0.25, m);
      }
    }
    if (s.kind !== 'ridge') {
      y += (fbm3(x * 0.05 + sd, sd, z * 0.05, 3) - 0.5) * s.height * 0.1 * smoothstep(0, 0.4, m);
    }
    if (s.village > 0 || s.mole) {
      // harbour cove: the cliff opens up to a bowl toward the course so the village can climb from a quay
      let da = ang - coveAng;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      const cove = Math.exp(-(da * da) / (2 * 0.4 * 0.4));
      y *= 1 - 0.82 * cove * (1 - smoothstep(0.08, 0.72, m));
    }
    if (s.kind === 'crag' && s.monastery) {
      const f = y / s.height;
      y = y + (s.height * 0.94 - y) * smoothstep(0.62, 0.84, f);
    }
    y = Math.min(y, s.height * 1.08);
    if (s.terrace > 0 && y > 1) {
      // strata: flat treads joined by risers; fades out toward the summit and shifts with noise so benches are not level
      const off = (fbm3(x * 0.011 + sd, sd * 0.2, z * 0.011, 2) - 0.5) * 8;
      const q = (y + off) / s.terrace;
      const f = q - Math.floor(q);
      const stair = (Math.floor(q) + smoothstep(0.42, 0.8, f)) * s.terrace - off;
      const w = smoothstep(0.92 * s.height, 0.4 * s.height, y) * smoothstep(0.4, 3.5, y);
      y += (stair - y) * w;
    }
    return Math.max(y, -0.5);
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
      : clamp(spec.radius / 13, 7.5, 26);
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

/** Terrain material of a quad: 0 skipped (deep water), 1 limestone, 2 scrub, 3 rock strata, 4 sand shelf. */
const KINDS: readonly MaterialKind[] = ['limestone', 'limestone', 'mossRock', 'rock', 'sand'];

/**
 * Emit one island into the shared far-field terrain buckets, FLAT shaded (one normal per facet: the faceted low-poly
 * relief reads far better in the haze than smooth blobs). `built(x, z)` says whether a village stands there (those
 * quads stay pale instead of green scrub). Returns the triangles added.
 */
export function emitIsland(ctx: BuildContext, g: IslandGrid, built: (x: number, z: number) => boolean): number {
  const { spec, rows, cols, hs, pts, step, x0, z0, sea } = g;
  const kind = new Uint8Array((rows - 1) * (cols - 1));
  const sd = spec.seed;
  const band = spec.terrace > 0 ? spec.terrace * 0.9 : 7;
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = hs[j * cols + i]!;
      const b = hs[j * cols + i + 1]!;
      const c = hs[(j + 1) * cols + i]!;
      const d = hs[(j + 1) * cols + i + 1]!;
      const lo = Math.min(a, b, c, d);
      const hi = Math.max(a, b, c, d);
      if (hi <= FLOOR + 0.1) continue;
      const mid = (a + b + c + d) / 4;
      const slope = (hi - lo) / step;
      const x = x0 + (i + 0.5) * step;
      const z = z0 + (j + 0.5) * step;
      // smooth low-frequency fields: contiguous patches and contour-following bands, not per-quad confetti
      const patch = fbm3(x * 0.009 + sd, sd * 0.3, z * 0.009, 3);
      const warp = (fbm3(x * 0.006 + sd * 0.5, 4.1, z * 0.006, 2) - 0.5) * 2 * band;
      let mat = 1;
      if (hi < 0.2) mat = 4;
      else if (spec.kind === 'ridge') {
        // far backdrops: limestone with darker rock on the steep flanks (big quads, so no scrub confetti)
        if (slope > 0.55) mat = 3;
      } else if (slope > 0.62 && mid > 1) {
        // cliff faces: alternate pale limestone and darker strata bands (contour following)
        mat = Math.floor((mid + warp) / band) % 2 === 0 ? 3 : 1;
      } else if (spec.kind === 'isle') {
        if (mid > 2.5 && mid < spec.height * 0.92 && patch > 0.4 && !built(x, z)) {
          // scrub terraces: flat treads are olive groves, risers alternate pale / scrub bands so benches read as stripes
          if (slope < 0.2) mat = 2;
          else if (slope < 0.5 && patch > 0.5) mat = 2;
          else if (patch > 0.46 && Math.floor((mid + warp) / band) % 2 === 0) mat = 2;
        }
      } else if (mid > 4 && slope < 0.4 && patch > 0.55) mat = 2;
      kind[j * (cols - 1) + i] = mat;
    }
  }
  let triangles = 0;
  const P = (r: number, c: number, k: number): number => pts[(r * cols + c) * 3 + k]!;
  for (let mat = 1; mat < KINDS.length; mat++) {
    const pos: number[] = [];
    const nor: number[] = [];
    const tri = (r0: number, c0: number, r1: number, c1: number, r2: number, c2: number): void => {
      let ax = P(r0, c0, 0); let ay = P(r0, c0, 1); let az = P(r0, c0, 2);
      let bx = P(r1, c1, 0); let by = P(r1, c1, 1); let bz = P(r1, c1, 2);
      let cx = P(r2, c2, 0); let cy = P(r2, c2, 1); let cz = P(r2, c2, 2);
      let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      let nzz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (ny < 0) {
        [bx, cx] = [cx, bx]; [by, cy] = [cy, by]; [bz, cz] = [cz, bz];
        nx = -nx; ny = -ny; nzz = -nzz;
      }
      const l = Math.hypot(nx, ny, nzz) || 1;
      pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      for (let k = 0; k < 3; k++) nor.push(nx / l, ny / l, nzz / l);
    };
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        if (kind[r * (cols - 1) + c] !== mat) continue;
        // the same diagonal as GeoBuilder.grid / GroundIndex: (a, c, b) and (b, c, d)
        tri(r, c, r + 1, c, r, c + 1);
        tri(r, c + 1, r + 1, c, r + 1, c + 1);
      }
    }
    if (pos.length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    const b = ctx.kit.terrain(KINDS[mat]!, 0, 0);
    b.waterY = sea;
    const before = b.triangleCount;
    b.add(geo);
    triangles += b.triangleCount - before;
    geo.dispose();
  }
  return triangles;
}
