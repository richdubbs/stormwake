/**
 * Spatial partition of the static scenery along the MAIN LINE.
 *
 * A chase camera sees a slice of the course, so static geometry is binned into CELLS of `cellLen` metres of main-line
 * distance (`mainS`), whatever module drew it: a triangle belongs to the cell of the nearest main-line sample when it
 * lies within `nearR` metres of the line; anything further out (island backdrops, mountain ring, far fills) goes to
 * angular FAR sectors around the course centroid. SceneKit.flush classifies every static triangle (centroid) with
 * `classify`, then packs neighbouring cells of one material into chunks using `order` (see SceneKit).
 *
 * Build-time only: it allocates (the constructor, and each grid cell's neighbourhood the first time classify asks for it).
 */
import type { TrackSpline } from '../../TrackSpline';
import type { ChunkPartition } from '../kit/SceneKit';

export interface PartitionOptions {
  /** Cell length along the main line (metres of mainS). The real length is mainLength / round(mainLength / cellLen). */
  cellLen: number;
  /** A point farther than this from every main-line sample belongs to a far sector. */
  nearR: number;
  /** Number of angular far sectors. */
  farSectors?: number;
  /** Spacing of the nearest-sample lookup (metres, default 12). */
  sampleStep?: number;
}

export interface CellDescription {
  id: number;
  kind: 'window' | 'far';
  /** Window: mainS range; far: sector index. */
  s0?: number;
  s1?: number;
  sector?: number;
}

const FAR_BASE = 1 << 20;
/** `order` of the first far sector (beyond every window) and the spacing between sectors. */
const FAR_ORDER = 1e6;
const FAR_STEP = 500;
const GRID = 96;

/** The samples around one grid cell in search order (ring by ring); ring r is list[ringStart[r] .. ringStart[r + 1]). */
interface Neighbourhood {
  list: Int32Array;
  ringStart: Int32Array;
}

export class SplinePartition implements ChunkPartition {
  readonly cellCount: number;
  readonly cellLen: number;
  readonly farSectors: number;
  /** Course centroid (far sectors are angles around it). */
  readonly centreX: number;
  readonly centreZ: number;
  private readonly sx: Float32Array;
  private readonly sz: Float32Array;
  private readonly sy: Float32Array;
  private readonly ss: Float32Array;
  private readonly grid = new Map<number, number[]>();
  private readonly ring: number;
  /** Flush classifies hundreds of thousands of triangles: each cell's ring walk is done once. */
  private readonly around = new Map<number, Neighbourhood>();

  constructor(spline: TrackSpline, private readonly opts: PartitionOptions) {
    const L = spline.mainLength;
    this.cellCount = Math.max(1, Math.round(L / opts.cellLen));
    this.cellLen = L / this.cellCount;
    this.farSectors = opts.farSectors ?? 12;
    const step = opts.sampleStep ?? 12;
    const nodes = spline.samples(0);
    const xs: number[] = [];
    const zs: number[] = [];
    const ys: number[] = [];
    const ss: number[] = [];
    let next = 0;
    for (const n of nodes) {
      if (n.s >= next) { xs.push(n.x); zs.push(n.z); ys.push(n.y); ss.push(n.s); next = n.s + step; }
    }
    this.sx = Float32Array.from(xs);
    this.sz = Float32Array.from(zs);
    this.sy = Float32Array.from(ys);
    this.ss = Float32Array.from(ss);
    for (let i = 0; i < xs.length; i++) {
      const k = this.cellKey(Math.floor(xs[i]! / GRID), Math.floor(zs[i]! / GRID));
      let list = this.grid.get(k);
      if (!list) { list = []; this.grid.set(k, list); }
      list.push(i);
    }
    this.ring = Math.ceil(opts.nearR / GRID) + 1;
    this.centreX = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    this.centreZ = zs.reduce((a, b) => a + b, 0) / Math.max(1, zs.length);
  }

  private cellKey(ix: number, iz: number): number { return (ix + 8192) * 16384 + (iz + 8192); }

  private neighbourhood(ix: number, iz: number): Neighbourhood {
    const key = this.cellKey(ix, iz);
    let hood = this.around.get(key);
    if (hood) return hood;
    const found: number[] = [];
    const ringStart = new Int32Array(this.ring + 2);
    for (let r = 0; r <= this.ring; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const list = this.grid.get(this.cellKey(ix + dx, iz + dz));
          if (list) for (let k = 0; k < list.length; k++) found.push(list[k]!);
        }
      }
      ringStart[r + 1] = found.length;
    }
    hood = { list: Int32Array.from(found), ringStart };
    this.around.set(key, hood);
    return hood;
  }

  /**
   * Nearest main-line sample (index) within `nearR` metres horizontally, or -1. Height counts too (0.7 x), so stacked
   * channels (cave above lagoon, spiral lift) bin to the sector they belong to.
   */
  private nearest(x: number, y: number, z: number): number {
    const { list, ringStart } = this.neighbourhood(Math.floor(x / GRID), Math.floor(z / GRID));
    if (list.length === 0) return -1;
    let best = -1;
    const lim = this.opts.nearR * this.opts.nearR;
    let bestScore = Infinity;
    for (let r = 0; r <= this.ring; r++) {
      // ring r cannot hold anything horizontally closer than (r - 1) * GRID
      if (best >= 0 && (r - 1) * GRID > Math.sqrt(bestScore)) break;
      for (let k = ringStart[r]!; k < ringStart[r + 1]!; k++) {
        const i = list[k]!;
        const ex = this.sx[i]! - x;
        const ez = this.sz[i]! - z;
        const h2 = ex * ex + ez * ez;
        if (h2 > lim) continue;
        const ey = (this.sy[i]! - y) * 0.7;
        const d = h2 + ey * ey;
        if (d < bestScore) { bestScore = d; best = i; }
      }
    }
    return best;
  }

  classify(x: number, y: number, z: number): number {
    const i = this.nearest(x, y, z);
    if (i >= 0) return Math.min(this.cellCount - 1, Math.floor(this.ss[i]! / this.cellLen));
    const a = Math.atan2(z - this.centreZ, x - this.centreX); // -PI..PI
    const sector = Math.min(this.farSectors - 1, Math.floor(((a + Math.PI) / (2 * Math.PI)) * this.farSectors));
    return FAR_BASE + sector;
  }

  order(id: number): number {
    return id < FAR_BASE ? (id + 0.5) * this.cellLen : FAR_ORDER + (id - FAR_BASE) * FAR_STEP;
  }

  describe(id: number): CellDescription {
    if (id < FAR_BASE) return { id, kind: 'window', s0: id * this.cellLen, s1: (id + 1) * this.cellLen };
    return { id, kind: 'far', sector: id - FAR_BASE };
  }

  isFar(id: number): boolean { return id >= FAR_BASE; }

  cellName(id: number): string {
    return id < FAR_BASE ? `w${id}` : `far${id - FAR_BASE}`;
  }
}
