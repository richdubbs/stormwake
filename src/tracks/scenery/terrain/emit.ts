/**
 * Patch emitter: turns a window of a branch-wide point array into one GeoBuilder grid (via SceneKit's chunked
 * buckets) and registers the same quads in the ground index.
 *
 * Normals are computed from one extra row/column on every side of the window (`emitRows` + `skipQuad` in
 * GeoBuilder.grid), so neighbouring patches light seamlessly across chunk borders and material splits.
 */
import type { MaterialKind } from '../../../core/contracts';
import type { SceneKit } from '../kit/SceneKit';
import type { GroundIndex } from './GroundIndex';

/**
 * Terrain goes into ONE bucket per material (not the kit's 400 m chunks): the course is only ~1-1.5 km across and its
 * ribbons reach hundreds of metres sideways, so fine chunks cull little but multiply draw calls (material x chunk).
 * (200 000 m cells with a 100 km offset: every real course falls into a single cell.)
 */
export const TERRAIN_CHUNK = 200_000;
const TERRAIN_OFFSET = 100_000;
export const terrainChunkKey = (x: number, z: number): number =>
  (Math.floor((x + TERRAIN_OFFSET) / TERRAIN_CHUNK) + 512) * 1024 + Math.floor((z + TERRAIN_OFFSET) / TERRAIN_CHUNK) + 512;

export interface PatchSource {
  rows: number;
  cols: number;
  /** rows * cols xyz triples. */
  pts: Float32Array;
  /** rows * cols aWaterY values. */
  wys: Float32Array;
}

export interface PatchWindow {
  r0: number; r1: number; // inclusive rows to emit
  c0: number; c1: number; // inclusive columns to emit
  flip: boolean;
  kind: MaterialKind;
  /** World position selecting the kit chunk. */
  cx: number; cz: number;
  /** Omit the quad whose first vertex is (row, col) (absolute indices). */
  skip?: (row: number, col: number) => boolean;
  /**
   * Quads omitted from the mesh (`skip`) that still count as ground: the face a sector module replaces with its own
   * (a tunnel mouth cut), so height queries there answer with the cliff the module is cutting into, not a void.
   */
  virtual?: (row: number, col: number) => boolean;
  /** Register in the ground index (default true). */
  ground?: boolean;
  /** False: register the quads without drawing them; a finer face drawn separately stands for them (default true). */
  mesh?: boolean;
  /** With `ground: false`: still register the quads in the cover index (default false). */
  coverOnly?: boolean;
  /** Debug label (only recorded when Emitter.debug is set). */
  label?: string;
  /**
   * Register the quads in the coverage index (what the far-field fill must not overlap). `false` for tunnel shells;
   * a number limits it to columns < that (the hidden apron of a wall is not coverage).
   */
  cover?: boolean | number;
  /** The last column repeats the first (tubes, shafts): smooth normals across the seam. */
  closed?: boolean;
}

export interface DebugPatch { label: string; kind: string; rows: number; cols: number; pts: Float32Array; wys: Float32Array; r0: number; r1: number; c0: number; c1: number; skip?: (r: number, c: number) => boolean }

export class Emitter {
  triangles = 0;
  patches = 0;
  /** Accumulated ms: GeoBuilder grid, ground/cover index registration. */
  msBuild = 0;
  msIndex = 0;
  /** Set before the pass to record every patch (tests / debugging only). */
  debug: DebugPatch[] | null = null;

  constructor(private readonly kit: SceneKit, private readonly ground: GroundIndex, private readonly cover: GroundIndex) {}

  /** Highest terrain surface emitted so far at or below `y` at (x, z); -1000 when none (the ribbons of earlier branches). */
  groundBelow(x: number, z: number, y: number): number { return this.ground.heightBelow(x, z, y); }

  add(src: PatchSource, w: PatchWindow): void {
    const { rows, cols, pts, wys } = src;
    const r0 = Math.max(0, w.r0);
    const r1 = Math.min(rows - 1, w.r1);
    const c0 = Math.max(0, w.c0);
    const c1 = Math.min(cols - 1, w.c1);
    if (r1 <= r0 || c1 <= c0) return;
    const ra = Math.max(0, r0 - 1);
    const rb = Math.min(rows - 1, r1 + 1);
    const ca = Math.max(0, c0 - 1);
    const cb = Math.min(cols - 1, c1 + 1);
    const nr = rb - ra + 1;
    const nc = cb - ca + 1;
    const tp = new Float32Array(nr * nc * 3);
    const tw = new Float32Array(nr * nc);
    for (let i = 0; i < nr; i++) {
      for (let j = 0; j < nc; j++) {
        const s = ((ra + i) * cols + ca + j) * 3;
        const t = (i * nc + j) * 3;
        tp[t] = pts[s]!; tp[t + 1] = pts[s + 1]!; tp[t + 2] = pts[s + 2]!;
        tw[i * nc + j] = wys[(ra + i) * cols + ca + j]!;
      }
    }
    const user = w.skip;
    if (this.debug) this.debug.push({ label: w.label ?? w.kind, kind: w.kind, rows, cols, pts, wys, r0, r1, c0, c1, ...(user ? { skip: user } : {}) });
    const skipQuad = (ti: number, tj: number): boolean => {
      const r = ra + ti;
      const c = ca + tj;
      if (c < c0 || c >= c1 || r < r0 || r >= r1) return true;
      return user ? user(r, c) : false;
    };
    const tb0 = performance.now();
    if (w.mesh !== false) {
      const b = this.kit.terrain(w.kind, 0, 0);
      const before = b.triangleCount;
      b.grid(nr, nc, tp, { flip: w.flip, waterYs: tw, emitRows: [r0 - ra, r1 - ra], skipQuad, ...(w.closed ? { closeCols: true } : {}) });
      this.triangles += b.triangleCount - before;
      this.patches++;
    }
    this.msBuild += performance.now() - tb0;
    const ti0 = performance.now();
    const coverMax = w.cover === false ? -1 : typeof w.cover === 'number' ? w.cover : cols;
    const toGround = w.ground !== false;
    if (toGround || w.coverOnly) {
      for (let r = r0; r < r1; r++) {
        for (let c = c0; c < c1; c++) {
          const omitted = user !== undefined && user(r, c);
          if (omitted && !(w.virtual && w.virtual(r, c))) continue;
          const a = (r * cols + c) * 3;
          const bb = a + 3;
          const cc = ((r + 1) * cols + c) * 3;
          const dd = cc + 3;
          if (toGround) {
            this.ground.addQuad(
              pts[a]!, pts[a + 1]!, pts[a + 2]!, pts[bb]!, pts[bb + 1]!, pts[bb + 2]!,
              pts[cc]!, pts[cc + 1]!, pts[cc + 2]!, pts[dd]!, pts[dd + 1]!, pts[dd + 2]!,
            );
          }
          if (!omitted && c < coverMax) {
            this.cover.addQuad(
              pts[a]!, pts[a + 1]!, pts[a + 2]!, pts[bb]!, pts[bb + 1]!, pts[bb + 2]!,
              pts[cc]!, pts[cc + 1]!, pts[cc + 2]!, pts[dd]!, pts[dd + 1]!, pts[dd + 2]!,
            );
          }
        }
      }
    }
    this.msIndex += performance.now() - ti0;
  }
}

/**
 * Split rows 0..n-1 into patches [r0, r1] (consecutive patches share their boundary row). The interval
 * (i -> i+1) takes the key of row i; a patch ends where the key changes, after `maxLen` metres of `s`, or
 * (after 90 m) when the kit chunk of the row changes.
 */
export function segmentRows(
  n: number, key: (row: number) => number, s: (row: number) => number, chunk: (row: number) => number, maxLen = 320,
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (n < 2) return out;
  let start = 0;
  for (let i = 1; i < n - 1; i++) {
    const len = s(i) - s(start);
    if (key(i) !== key(start) || len >= maxLen || (chunk(i) !== chunk(start) && len >= 90)) {
      out.push([start, i]);
      start = i;
    }
  }
  out.push([start, n - 1]);
  return out;
}
