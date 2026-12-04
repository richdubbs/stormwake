/**
 * Water geometry (spec 4.2 A).
 *
 * Ribbons: one mesh per spline branch, dense (about 0.75 m) across the racing corridor, with a skirt
 * past the channel edge. Rows are grouped into chunks; each chunk carries four LOD index lists whose
 * first and last rows are always full resolution, so neighbouring chunks never crack whatever their
 * LOD. Visible chunks are concatenated into one dynamic index buffer per branch, so a branch costs
 * one draw call no matter how many chunks are on screen.
 *
 * Vertex layout (all values are what TrackSpline.project returns at that XZ, which is what physics
 * floats the boats on):
 *   position  (x, base water height, z)
 *   aWave     (swell scale, slope, flow x, flow z)
 *   aGeo      (s, u, seabed depth, shore distance)
 *   aBase     (d base/dx, d base/dz, plunge-pool aeration, displacement edge fade)
 *   aSea      (openness: 1 = the faded skirt keeps the open sea's swell instead of going flat,
 *              rim: 1 on the outermost columns near sea level, which the shader tucks under the sheet)
 *
 * Overlaps: where a higher-priority (lower index) branch covers a point at the same height, the
 * lower-priority ribbon adopts its surface and drops the fully covered triangles.
 *
 * Dry ranges: stretches of a branch that the spline carries as a surface but that are not water
 * (DRY_RANGES). Their rows keep their vertices and drop their triangles.
 *
 * Horizon: camera-centred polar grid (64 rings x 128 segments to 8 km) hidden under sea-level
 * ribbons through a coverage mask. Elevated reservoirs and stacked channels are not in the mask, so
 * the sea carries on underneath them. The two sheets never share vertices, so every sea-level
 * ribbon edge also drops a short rim below the sheet: whatever the horizon's coarse triangles do,
 * no view ray can slip between them.
 */
import * as THREE from 'three/webgpu';
import { clamp, saturate, smoothstep, wrapDelta } from '../core/math';
import { createTrackSample, type TrackCursor, type TrackSample } from '../core/types';
import type { SplineNode, TrackSpline } from '../tracks/TrackSpline';
import { swellScale } from './AnalyticalWaves';

export const LOD_STRIDES = [1, 2, 4, 8] as const;
export const SKIRT: Record<'hard' | 'soft' | 'open', number> = { hard: 3.5, soft: 12, open: 18 };
/**
 * Vertices closer than this in height to a higher-priority ribbon merge into it. Kept small: a
 * merged vertex moves by up to this much from what a boat on the lower-priority branch floats on.
 */
const MERGE_HEIGHT = 0.4;
/** A ribbon within this height of sea level hides the horizon sheet underneath it. */
export const SEA_BAND = 3;

export interface RibbonChunk {
  rowStart: number;
  rowEnd: number; // inclusive
  lods: Uint32Array[];
  box: THREE.Box3;
}

export interface RibbonData {
  branch: number;
  columns: number;
  rows: number;
  position: Float32Array;
  wave: Float32Array;
  geo: Float32Array;
  base: Float32Array;
  /** vec2: (open-sea edge factor, rim flag). */
  sea: Float32Array;
  /** 1 where a higher-priority ribbon owns this point (the vertex carries its surface). */
  covered: Uint8Array;
  chunks: RibbonChunk[];
  /** With RibbonOptions.recordOwners: for each merged vertex, the higher-priority point whose surface it carries. */
  owners?: Map<number, { branch: number; s: number; u: number }>;
  /**
   * With RibbonOptions.recordOwners: per vertex, metres to add to its row's main-line distance to get what physics
   * reports there. They differ on bends, far from the centreline.
   */
  mainShift?: Float32Array;
  /** Music-reactive course only: the vec4 vertex attribute 'aTrip' (TripWaterStyle.buildTripAttribute). */
  trip?: Float32Array;
  /**
   * Set on the water of a HIDDEN route (BranchDef.secret) only, so the other courses' data is exactly what it was. Such a
   * route may be one that a catastrophe has still to open: the water layer asks the simulation whether it exists yet
   * (WaterSystem.setRouteSource) and draws the ribbon only then. The mesh is built either way.
   */
  secret?: true;
}

/** A stretch of the named branch, s0 <= s < s1 in metres along it, where no water is drawn. */
export interface DryRange {
  branch: string;
  s0: number;
  s1: number;
}

/**
 * The Solaris Breakwater Leap starts as a "ghost" surface 8.5 m and more above the harbor. Physics only puts boats
 * there after the Barge Drop, and what they ride is the stone mole (scenery/solaris/harborMole.ts, which ends at
 * MOLE_S1). Water drawn there would hang in the air over the main channel.
 */
export const DRY_RANGES: readonly DryRange[] = [{ branch: 'Breakwater Leap', s0: 0, s1: 226 }];

export interface RibbonOptions {
  rowSpacing?: number;
  corridorSpacing?: number;
  chunkRows?: number;
  /** Default DRY_RANGES. */
  dryRanges?: readonly DryRange[];
  /**
   * Fill RibbonData.owners and mainShift. The trip water needs both: merged vertices must move exactly with their
   * owner, and the kick swell it draws must sit where physics has it.
   */
  recordOwners?: boolean;
}

export interface CoverageMask {
  size: number;
  originX: number;
  originZ: number;
  extent: number;
  /** size*size RGBA: (seabed depth, swell scale, signed distance to footprint edge, base height). */
  data: Float32Array;
  /** size*size: openness of the nearest ribbon edge (1 = open water continues past it). */
  open: Float32Array;
}

export const MASK_MAX_DISTANCE = 64;
const CAP_ALLOWANCE = 1.6;

/**
 * Sea level is the low water of the main loop. A percentile, not the minimum: Catmull-Rom
 * undershoots below the sea after a tall drop, and that dip must not lower the whole ocean.
 */
export function seaLevelOf(spline: TrackSpline): number {
  const heights = spline.samples(0).map((n) => n.y).sort((a, b) => a - b);
  const low = heights[Math.floor(heights.length * 0.15)]!;
  return Math.round(low * 10) / 10 + 0; // "+ 0" turns -0 into 0
}

/** Per-node skirt width, smoothed along the branch so footprints have no steps. */
function skirtProfile(nodes: readonly Readonly<SplineNode>[], closed: boolean): Float32Array {
  return wallProfile(nodes, closed, (node) => SKIRT[node.wall]);
}

/**
 * Per-node openness: buoy lines and open sea have water on both sides, so their skirts must not go
 * flat; cliffs and concrete do not, so theirs can.
 */
function openProfile(nodes: readonly Readonly<SplineNode>[], closed: boolean): Float32Array {
  return wallProfile(nodes, closed, (node) => (node.wall === 'hard' ? 0 : 1));
}

/** How much of the open-sea treatment a surface at this height gets: 1 at sea level, 0 when raised. */
export function seaness(baseY: number, seaLevel: number): number {
  return 1 - smoothstep(1, SEA_BAND, Math.abs(baseY - seaLevel));
}

function wallProfile(
  nodes: readonly Readonly<SplineNode>[], closed: boolean, value: (node: Readonly<SplineNode>) => number,
): Float32Array {
  const n = nodes.length;
  const out = new Float32Array(n);
  const reach = 6; // nodes, about 18 m
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let o = -reach; o <= reach; o++) {
      let j = i + o;
      if (closed) j = ((j % n) + n) % n;
      else j = clamp(j, 0, n - 1);
      sum += value(nodes[j]!);
      count++;
    }
    out[i] = sum / count;
  }
  return out;
}

interface BranchPoint {
  branch: number;
  s: number;
  u: number;
  halfWidth: number;
  extent: number;
  y: number;
  open: number;
}

/** Nearest-point queries against one specific branch (TrackSpline.project searches all of them). */
class BranchIndex {
  private static readonly CELL = 24;
  private readonly grid = new Map<number, number[]>();
  readonly nodes: readonly Readonly<SplineNode>[];
  readonly skirt: Float32Array;
  readonly open: Float32Array;
  readonly length: number;
  readonly closed: boolean;
  private readonly hit: BranchPoint = { branch: 0, s: 0, u: 0, halfWidth: 0, extent: 0, y: 0, open: 0 };

  constructor(spline: TrackSpline, readonly branch: number) {
    this.nodes = spline.samples(branch);
    this.length = spline.length(branch);
    this.closed = spline.branchInfo(branch).closed;
    this.skirt = skirtProfile(this.nodes, this.closed);
    this.open = openProfile(this.nodes, this.closed);
    const cell = BranchIndex.CELL;
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i]!;
      const r = node.w + this.skirt[i]! + 4;
      for (let ix = Math.floor((node.x - r) / cell); ix <= Math.floor((node.x + r) / cell); ix++) {
        for (let iz = Math.floor((node.z - r) / cell); iz <= Math.floor((node.z + r) / cell); iz++) {
          const key = (ix + 4096) * 8192 + (iz + 4096);
          let list = this.grid.get(key);
          if (!list) this.grid.set(key, (list = []));
          list.push(i);
        }
      }
    }
  }

  skirtAt(s: number): number {
    return this.profileAt(this.skirt, s);
  }

  openAt(s: number): number {
    return this.profileAt(this.open, s);
  }

  private profileAt(profile: Float32Array, s: number): number {
    const nodes = this.nodes;
    let lo = 0;
    let hi = nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (nodes[mid]!.s <= s) lo = mid;
      else hi = mid - 1;
    }
    const a = nodes[lo]!;
    const nextIndex = lo + 1 < nodes.length ? lo + 1 : this.closed ? 0 : lo;
    const end = lo + 1 < nodes.length ? nodes[lo + 1]!.s : this.length;
    const t = end > a.s ? saturate((s - a.s) / (end - a.s)) : 0;
    return profile[lo]! * (1 - t) + profile[nextIndex]! * t;
  }

  /**
   * The point of this branch whose footprint (plus skirt) contains (x,z) within maxDy of height y.
   * The returned object is reused by the next call.
   */
  find(x: number, z: number, y: number, maxDy: number = MERGE_HEIGHT): BranchPoint | null {
    const cell = BranchIndex.CELL;
    const list = this.grid.get(
      (Math.floor(x / cell) + 4096) * 8192 + (Math.floor(z / cell) + 4096),
    );
    if (!list) return null;
    let best = Infinity;
    let found = false;
    const nodes = this.nodes;
    for (let k = 0; k < list.length; k++) {
      const i = list[k]!;
      const isLast = i === nodes.length - 1;
      if (isLast && !this.closed) continue;
      const a = nodes[i]!;
      const j = isLast ? 0 : i + 1;
      const b = nodes[j]!;
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      if (len2 < 1e-9) continue;
      const raw = ((x - a.x) * abx + (z - a.z) * abz) / len2;
      // No rounded caps: a branch end must not claim water beyond its mouth.
      if (!this.closed && ((i === 0 && raw < 0) || (j === nodes.length - 1 && raw > 1))) continue;
      const t = saturate(raw);
      const dx = x - (a.x + abx * t);
      const dz = z - (a.z + abz * t);
      const rx = a.rx + (b.rx - a.rx) * t;
      const rz = a.rz + (b.rz - a.rz) * t;
      const u = dx * rx + dz * rz;
      const w = a.w + (b.w - a.w) * t;
      const extent = w + this.skirt[i]! * (1 - t) + this.skirt[j]! * t;
      // Math.hypot is slow and this runs millions of times: points clearly outside never reach it.
      if (dx * dx + dz * dz > extent * extent + 1e-6) continue;
      const surface = a.y + (b.y - a.y) * t + clamp(u, -w, w) * (a.bankTan + (b.bankTan - a.bankTan) * t);
      if (Math.abs(surface - y) > maxDy) continue;
      const d = Math.hypot(dx, dz);
      if (d > extent) continue;
      const score = d - w;
      if (score < best) {
        best = score;
        found = true;
        const hit = this.hit;
        hit.branch = this.branch;
        hit.s = a.s + ((isLast ? this.length : b.s) - a.s) * t;
        hit.u = u >= 0 ? d : -d;
        hit.halfWidth = w;
        hit.extent = extent;
        hit.y = surface;
        hit.open = this.open[i]! * (1 - t) + this.open[j]! * t;
      }
    }
    return found ? this.hit : null;
  }
}

/** Fraction of wave displacement kept at lateral offset u: 1 in the channel, 0 at the skirt edge. */
export function edgeFadeAt(u: number, halfWidth: number, extent: number): number {
  return 1 - smoothstep(halfWidth, Math.max(halfWidth + 0.5, extent - 0.6), Math.abs(u));
}

/** Plunge-pool aeration: how much white water arrives from a chute just upstream. */
export function aerationAt(spline: TrackSpline, branch: number, s: number, scratch: TrackSample): number {
  const closed = spline.branchInfo(branch).closed;
  const here = spline.sampleAt(branch, s, 0, scratch).slope;
  let arrive = 0;
  for (let d = 2; d <= 66; d += 4) {
    if (!closed && s - d < 0) break;
    const up = spline.sampleAt(branch, s - d, 0, scratch).slope;
    arrive = Math.max(arrive, saturate((up - 0.35) / 0.4) * (1 - d / 74));
  }
  return arrive * (1 - saturate((here - 0.18) / 0.35));
}

/** Column offset table: dense uniform corridor, then progressively wider toward the skirt. */
export function lateralOffset(
  column: number, inner: number, outer: number, halfWidth: number, extent: number,
): number {
  const c = column - (inner + outer);
  const a = Math.abs(c);
  const dense = halfWidth * 0.72;
  let d: number;
  if (a <= inner) d = (a / inner) * dense;
  else {
    const t = (a - inner) / outer;
    d = dense + (extent - dense) * t * (0.62 + 0.38 * t);
  }
  return c < 0 ? -d : d;
}

function zipper(
  out: number[], rowA: number, colsA: readonly number[], rowB: number, colsB: readonly number[],
  columns: number, covered: Uint8Array,
): void {
  let i = 0;
  let j = 0;
  const push = (a: number, b: number, c: number): void => {
    if (covered[a]! && covered[b]! && covered[c]!) return;
    out.push(a, b, c);
  };
  while (i < colsA.length - 1 || j < colsB.length - 1) {
    const a = rowA * columns + colsA[i]!;
    const b = rowB * columns + colsB[j]!;
    const advanceA = j >= colsB.length - 1 ||
      (i < colsA.length - 1 && colsA[i + 1]! <= colsB[j + 1]!);
    if (advanceA) {
      push(a, rowA * columns + colsA[i + 1]!, b);
      i++;
    } else {
      push(a, rowB * columns + colsB[j + 1]!, b);
      j++;
    }
  }
}

function steps(from: number, to: number, stride: number): number[] {
  const list: number[] = [];
  for (let v = from; v < to; v += stride) list.push(v);
  list.push(to);
  return list;
}

/** Triangles for rows [rowStart, rowEnd] at a stride, with full-resolution boundary rows. */
export function buildChunkIndices(
  columns: number, rowStart: number, rowEnd: number, stride: number, covered: Uint8Array,
): Uint32Array {
  const out: number[] = [];
  const full = steps(0, columns - 1, 1);
  // The outermost strip stays one fine column wide at every LOD. It is the rim that tucks under the
  // horizon sheet; widened to a coarse stride it would become a ramp that view rays slip beneath.
  const coarse = [...new Set([...steps(0, columns - 1, stride), 1, columns - 2])].sort((a, b) => a - b);
  const rows = steps(rowStart, rowEnd, stride);
  for (let r = 0; r < rows.length - 1; r++) {
    const lo = rows[r]!;
    const hi = rows[r + 1]!;
    zipper(
      out, lo, r === 0 ? full : coarse, hi, r === rows.length - 2 ? full : coarse, columns, covered,
    );
  }
  return Uint32Array.from(out);
}

/** TrackSpline.project() is called every this many columns; the correction is interpolated. */
const PROJECT_STRIDE = 6;

/** Surface terms of a track sample, in the order of the correction table. */
const TERMS = 8; // y, waves, slope, flowX, flowZ, depth, gradient x, gradient z

function surfaceTerms(q: TrackSample, out: Float64Array, offset: number): void {
  // Gradient of the base surface, as in WaterField.sample.
  const h = Math.hypot(q.tx, q.tz) || 1;
  const along = q.ty / h;
  const bank = Math.abs(q.u) <= q.halfWidth ? q.bankTan : 0;
  out[offset] = q.y;
  out[offset + 1] = q.waves;
  out[offset + 2] = q.slope;
  out[offset + 3] = q.flowX;
  out[offset + 4] = q.flowZ;
  out[offset + 5] = q.depth;
  out[offset + 6] = (q.tx / h) * along + q.rx * bank;
  out[offset + 7] = (q.tz / h) * along + q.rz * bank;
}

/** Columns where the spline is asked directly: a coarse comb plus both sides of each channel edge. */
function projectionColumns(
  columns: number, inner: number, outer: number, halfWidth: number, extent: number, out: Uint8Array,
): void {
  out.fill(0);
  for (let c = 0; c < columns; c += PROJECT_STRIDE) out[c] = 1;
  out[columns - 1] = 1;
  for (let c = 0; c + 1 < columns; c++) {
    const a = Math.abs(lateralOffset(c, inner, outer, halfWidth, extent)) > halfWidth;
    const b = Math.abs(lateralOffset(c + 1, inner, outer, halfWidth, extent)) > halfWidth;
    if (a !== b) {
      out[c] = 1;
      out[c + 1] = 1;
    }
  }
}

export function buildRibbons(spline: TrackSpline, options: RibbonOptions = {}): RibbonData[] {
  const rowSpacing = options.rowSpacing ?? 0.9;
  const corridorSpacing = options.corridorSpacing ?? 0.75;
  const chunkRows = options.chunkRows ?? 48;
  const indices = Array.from({ length: spline.branchCount }, (_, b) => new BranchIndex(spline, b));
  const own = createTrackSample();
  const proj = createTrackSample();
  const scratch = createTrackSample();
  const cursor: TrackCursor = { branch: 0, s: 0, mainS: 0 };
  const ribbons: RibbonData[] = [];
  const seaLevel = seaLevelOf(spline);

  for (let branch = 0; branch < spline.branchCount; branch++) {
    const index = indices[branch]!;
    const length = spline.length(branch);
    const closed = index.closed;
    // Column counts come from the typical width: wide basins get a little coarser, not heavier.
    const widths = index.nodes.map((n) => n.w).sort((a, b) => a - b);
    const typical = widths[Math.floor(widths.length * 0.72)]!;
    let skirtMean = 0;
    for (const v of index.skirt) skirtMean += v;
    skirtMean /= index.skirt.length;
    const inner = Math.max(6, Math.ceil((typical * 0.72) / corridorSpacing));
    const outer = Math.max(4, Math.ceil((typical * 0.28 + skirtMean) / 1.7));
    const columns = 2 * (inner + outer) + 1;
    const segments = Math.max(2, Math.ceil(length / rowSpacing));
    const rows = segments + 1;
    const count = rows * columns;
    const position = new Float32Array(count * 3);
    const wave = new Float32Array(count * 4);
    const geo = new Float32Array(count * 4);
    const base = new Float32Array(count * 4);
    const sea = new Float32Array(count * 2);
    const covered = new Uint8Array(count);
    // Covered deeply enough that the owner draws it, or dry: triangles made only of these are dropped.
    const buried = new Uint8Array(count);
    const name = spline.branchInfo(branch).name;
    const dry = (options.dryRanges ?? DRY_RANGES).filter((range) => range.branch === name);
    const owners = options.recordOwners ? new Map<number, { branch: number; s: number; u: number }>() : null;
    const mainShift = options.recordOwners ? new Float32Array(count) : null;
    const rowShift = new Float64Array(columns);

    // Per-row scratch: the spline's cross-section and the physics correction on top of it.
    const rowOwn = new Float64Array(columns * TERMS);
    const rowFix = new Float64Array(columns * TERMS);
    const rowU = new Float64Array(columns);
    const rowX = new Float64Array(columns);
    const rowZ = new Float64Array(columns);
    const rowWall = new Array<TrackSample['wall']>(columns).fill('open');
    const asked = new Uint8Array(columns);
    const projected = new Float64Array(TERMS);

    for (let r = 0; r < rows; r++) {
      // The seam row of a closed loop repeats row 0 exactly.
      const s = closed && r === segments ? 0 : (r / segments) * length;
      const mid = spline.sampleAt(branch, s, 0, scratch);
      const halfWidth = mid.halfWidth;
      const extent = halfWidth + index.skirtAt(s);
      const rowOpen = index.openAt(s);
      const rowDry = dry.some((range) => s >= range.s0 && s < range.s1);
      const aeration = aerationAt(spline, branch, s, scratch);
      projectionColumns(columns, inner, outer, halfWidth, extent, asked);
      for (let c = 0; c < columns; c++) {
        const u = lateralOffset(c, inner, outer, halfWidth, extent);
        spline.sampleAt(branch, s, u, own);
        const x = own.cx + own.rx * u;
        const z = own.cz + own.rz * u;
        rowU[c] = u;
        rowX[c] = x;
        rowZ[c] = z;
        rowWall[c] = own.wall;
        surfaceTerms(own, rowOwn, c * TERMS);
        rowShift[c] = 0;
        if (!asked[c]) continue;
        // Ask the spline what a boat on this branch would be told at this position.
        cursor.branch = branch;
        cursor.s = s;
        cursor.mainS = own.mainS;
        spline.project(x, own.y, z, cursor, proj);
        const sDelta = closed ? wrapDelta(proj.s, s, length) : proj.s - s;
        if (proj.branch === branch && Math.abs(sDelta) < 10) {
          rowShift[c] = wrapDelta(proj.mainS, own.mainS, spline.mainLength);
          surfaceTerms(proj, projected, 0);
          rowWall[c] = proj.wall;
          for (let k = 0; k < TERMS; k++) rowFix[c * TERMS + k] = projected[k]! - rowOwn[c * TERMS + k]!;
        } else {
          rowFix.fill(0, c * TERMS, (c + 1) * TERMS);
        }
      }
      // The correction grows almost linearly across the channel, so interpolate it over u.
      let previous = 0;
      for (let c = 1; c < columns; c++) {
        if (!asked[c]) continue;
        const span = rowU[c]! - rowU[previous]!;
        for (let between = previous + 1; between < c; between++) {
          const t = span > 1e-9 ? (rowU[between]! - rowU[previous]!) / span : 0;
          for (let k = 0; k < TERMS; k++) {
            rowFix[between * TERMS + k] =
              rowFix[previous * TERMS + k]! * (1 - t) + rowFix[c * TERMS + k]! * t;
          }
          rowShift[between] = rowShift[previous]! * (1 - t) + rowShift[c]! * t;
        }
        previous = c;
      }

      for (let c = 0; c < columns; c++) {
        const v = r * columns + c;
        const u = rowU[c]!;
        const x = rowX[c]!;
        const z = rowZ[c]!;
        for (let k = 0; k < TERMS; k++) projected[k] = rowOwn[c * TERMS + k]! + rowFix[c * TERMS + k]!;
        let wall = rowWall[c]!;
        let fade = edgeFadeAt(u, halfWidth, extent);
        let open = rowOpen;
        let yBias = 0;

        for (let other = 0; other < spline.branchCount; other++) {
          if (other === branch) continue;
          const hit = indices[other]!.find(x, z, projected[0]!);
          if (!hit) continue;
          if (other < branch) {
            // Hand this vertex over to the higher-priority surface.
            const winFade = edgeFadeAt(hit.u, hit.halfWidth, hit.extent);
            const winOpen = hit.open;
            // Metres inside the winner's edge: its outermost strip is rim and cannot hide ours.
            const inside = hit.extent - Math.abs(hit.u);
            // Never trade our open corridor for the other ribbon's fading skirt.
            if (winFade < 0.5 && fade > 0.5) continue;
            spline.sampleAt(other, hit.s, hit.u, scratch);
            cursor.branch = other;
            cursor.s = hit.s;
            cursor.mainS = scratch.mainS;
            spline.project(x, projected[0]!, z, cursor, proj);
            const winner = proj.branch === other ? proj : scratch;
            surfaceTerms(winner, projected, 0);
            wall = winner.wall;
            fade = Math.max(fade, winFade);
            open = winOpen;
            covered[v] = winFade > 0.02 ? 1 : 0;
            buried[v] = covered[v]! && inside > 2.2 ? 1 : 0;
            owners?.set(v, { branch: other, s: winner.s, u: winner.u });
            yBias = -0.025;
            break;
          } else if (Math.abs(hit.u) <= hit.halfWidth) {
            // Our fading skirt must not flatten another branch's racing corridor.
            fade = 1;
          }
        }

        position[v * 3] = x;
        position[v * 3 + 1] = projected[0]! + yBias;
        position[v * 3 + 2] = z;
        wave[v * 4] = swellScale(projected[1]!, projected[2]!);
        wave[v * 4 + 1] = projected[2]!;
        wave[v * 4 + 2] = projected[3]!;
        wave[v * 4 + 3] = projected[4]!;
        geo[v * 4] = s;
        geo[v * 4 + 1] = u;
        geo[v * 4 + 2] = projected[5]!;
        geo[v * 4 + 3] = wall === 'hard' ? Math.max(0, halfWidth - Math.abs(u)) : 60;
        base[v * 4] = projected[6]!;
        base[v * 4 + 1] = projected[7]!;
        base[v * 4 + 2] = aeration;
        base[v * 4 + 3] = fade;
        sea[v * 2] = open * seaness(projected[0]!, seaLevel);
        // Only an outer edge near sea level drops a rim, and never one with another channel under
        // it, where it would hang as a curtain through that water. A channel overhead is no reason
        // to leave the gap open.
        let rim = (c === 0 || c === columns - 1) && projected[0]! <= seaLevel + SEA_BAND;
        for (let other = 0; rim && other < spline.branchCount; other++) {
          if (other === branch) continue;
          const below = indices[other]!.find(x, z, projected[0]!, 8);
          if (below && below.y < projected[0]! - MERGE_HEIGHT) rim = false;
        }
        sea[v * 2 + 1] = rim ? 1 : 0;
        if (rowDry) buried[v] = 1;
        if (mainShift) mainShift[v] = rowShift[c]!;
      }
    }

    const chunks: RibbonChunk[] = [];
    for (let start = 0; start < segments; start += chunkRows) {
      const end = Math.min(segments, start + chunkRows);
      const lods = LOD_STRIDES.map((stride) => buildChunkIndices(columns, start, end, stride, buried));
      if (lods[0]!.length === 0) continue;
      const box = new THREE.Box3();
      const point = new THREE.Vector3();
      for (let v = start * columns; v < (end + 1) * columns; v++) {
        box.expandByPoint(point.set(position[v * 3]!, position[v * 3 + 1]!, position[v * 3 + 2]!));
      }
      box.min.x -= 3;
      box.min.z -= 3;
      box.max.x += 3;
      box.max.z += 3;
      box.min.y -= 8; // troughs and the tucked-under rim
      box.max.y += 9; // tidal bores and tsunami rings
      chunks.push({ rowStart: start, rowEnd: end, lods, box });
    }
    const ribbon: RibbonData = { branch, columns, rows, position, wave, geo, base, sea, covered, chunks };
    if (owners) ribbon.owners = owners;
    if (mainShift) ribbon.mainShift = mainShift;
    if (spline.branchInfo(branch).secret) ribbon.secret = true;
    ribbons.push(ribbon);
  }
  return ribbons;
}

const EMPTY_DRAW = 3;

/** Two racing corridors that share ground at different heights, along one stretch of `branch`. */
export interface ChannelOverlap {
  branch: number;
  other: number;
  /** Distances along `branch`, m. */
  fromS: number;
  toS: number;
  /** Largest height difference between the two surfaces there, m. */
  maxGap: number;
}

/** Surfaces further apart than this are a bridge or a cave over a channel, not a clash. */
const STACKED_GAP = 4;

/**
 * Layout check for track authors. Where two racing corridors cover the same ground with surfaces
 * between 0.4 m and 4 m apart, physics floats each boat on its own branch's water, but the two sheets
 * cross: a boat on one of them looks sunk under (or hovering over) the other. A branch that merges
 * should meet the other's height (and swell) before their corridors touch.
 */
export function findChannelOverlaps(spline: TrackSpline, step = 3): ChannelOverlap[] {
  const indices = Array.from({ length: spline.branchCount }, (_, b) => new BranchIndex(spline, b));
  const q = createTrackSample();
  const found: ChannelOverlap[] = [];
  for (let branch = 0; branch < spline.branchCount; branch++) {
    for (let other = 0; other < spline.branchCount; other++) {
      if (other === branch) continue;
      let open: ChannelOverlap | null = null;
      for (let s = 0; s <= spline.length(branch); s += step) {
        let gap = 0;
        spline.sampleAt(branch, s, 0, q);
        const reach = q.halfWidth - 1.5; // where a hull's centre can be
        for (let k = -4; k <= 4; k++) {
          const u = (k / 4) * reach;
          spline.sampleAt(branch, s, u, q);
          const hit = indices[other]!.find(q.cx + q.rx * u, q.cz + q.rz * u, q.y, STACKED_GAP);
          if (!hit || Math.abs(hit.u) > hit.halfWidth) continue;
          const apart = Math.abs(hit.y - q.y);
          if (apart > MERGE_HEIGHT) gap = Math.max(gap, apart);
        }
        if (gap === 0) {
          open = null;
        } else if (open) {
          open.toS = s;
          open.maxGap = Math.max(open.maxGap, gap);
        } else {
          open = { branch, other, fromS: s, toS: s, maxGap: gap };
          found.push(open);
        }
      }
    }
  }
  return found;
}

/**
 * One draw call per branch: visible chunks are packed into a single dynamic index buffer. A repack uploads only from
 * the first chunk that moved: the whole list is around a megabyte, and on the move it changes many times a second.
 */
export class RibbonMesh {
  readonly mesh: THREE.Mesh;
  readonly geometry = new THREE.BufferGeometry();
  private readonly index: THREE.Uint32BufferAttribute;
  private readonly lodOfChunk: Int8Array;
  /** What the index array holds, in order: chunk * LOD_STRIDES.length + lod. */
  private readonly packed: Int32Array;
  private packedCount = 0;
  private readonly bounds = new THREE.Box3();
  /** A hidden route whose catastrophe has not landed: nothing is drawn and the chunk selection is left alone (setHidden). */
  private routeHidden = false;
  indexCount = 0;
  visibleChunks = 0;

  constructor(readonly data: RibbonData, material: THREE.Material) {
    const g = this.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
    g.setAttribute('aWave', new THREE.BufferAttribute(data.wave, 4));
    g.setAttribute('aGeo', new THREE.BufferAttribute(data.geo, 4));
    g.setAttribute('aBase', new THREE.BufferAttribute(data.base, 4));
    g.setAttribute('aSea', new THREE.BufferAttribute(data.sea, 2));
    if (data.trip) g.setAttribute('aTrip', new THREE.BufferAttribute(data.trip, 4));
    let capacity = 0;
    for (const chunk of data.chunks) capacity += chunk.lods[0]!.length;
    this.index = new THREE.Uint32BufferAttribute(new Uint32Array(Math.max(3, capacity)), 1);
    g.setIndex(this.index);
    g.setDrawRange(0, EMPTY_DRAW);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.lodOfChunk = new Int8Array(data.chunks.length).fill(-2);
    this.packed = new Int32Array(data.chunks.length);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = `water.ribbon${data.branch}`;
    this.mesh.frustumCulled = false; // chunks are culled here instead
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  /**
   * Choose visibility and LOD per chunk; the index buffer is rewritten only when the selection
   * changes. Pass frustum = null to select everything (shader pre-compile, debugging).
   */
  update(frustum: THREE.Frustum | null, camera: THREE.Vector3, lodDistances: readonly number[]): void {
    // Nothing is drawn and nothing is selected for a route that does not exist yet. The chunk list keeps what it had: the
    // first update after setHidden(false) compares it with the camera again and rewrites the index only where it differs.
    if (this.routeHidden) return;
    const chunks = this.data.chunks;
    let changed = false;
    for (let i = 0; i < chunks.length; i++) {
      const box = chunks[i]!.box;
      let lod = -1;
      if (!frustum || frustum.intersectsBox(box)) {
        const d = box.distanceToPoint(camera);
        lod = d < lodDistances[0]! ? 0 : d < lodDistances[1]! ? 1 : d < lodDistances[2]! ? 2 : 3;
      }
      if (lod !== this.lodOfChunk[i]) {
        this.lodOfChunk[i] = lod;
        changed = true;
      }
    }
    if (!changed) return;
    const target = this.index.array as Uint32Array;
    let offset = 0;
    let visible = 0;
    let from = -1; // first index that differs from what the array already holds
    this.bounds.makeEmpty();
    for (let i = 0; i < chunks.length; i++) {
      const lod = this.lodOfChunk[i]!;
      if (lod < 0) continue;
      const list = chunks[i]!.lods[lod]!;
      const entry = i * LOD_STRIDES.length + lod;
      if (from < 0 && (visible >= this.packedCount || this.packed[visible] !== entry)) from = offset;
      if (from >= 0) target.set(list, offset);
      this.packed[visible] = entry;
      offset += list.length;
      visible++;
      this.bounds.union(chunks[i]!.box);
    }
    this.packedCount = visible;
    this.indexCount = offset;
    this.visibleChunks = visible;
    this.mesh.visible = offset > 0;
    // A pipeline warm-up may draw hidden meshes: an empty ribbon then draws one degenerate
    // triangle, because WebGPU warns about a draw with no indices at all.
    if (offset === 0) {
      target.fill(0, 0, EMPTY_DRAW);
      from = 0;
    }
    this.geometry.setDrawRange(0, Math.max(offset, EMPTY_DRAW));
    if (from >= 0) this.queueUpload(from, Math.max(offset, EMPTY_DRAW));
    if (offset > 0) this.bounds.getBoundingSphere(this.geometry.boundingSphere!);
  }

  /** True while a hidden route's water is held back (setHidden). */
  get hidden(): boolean {
    return this.routeHidden;
  }

  /**
   * Hold the whole ribbon back (a hidden route that a catastrophe has still to open) or let it be drawn again. Hiding
   * costs nothing per frame; showing restores exactly what the last chunk selection drew.
   */
  setHidden(hidden: boolean): void {
    if (hidden === this.routeHidden) return;
    this.routeHidden = hidden;
    this.mesh.visible = !hidden && this.indexCount > 0;
  }

  /**
   * Asks the renderer to upload indices [from, to). The renderer clears the ranges once it has sent them, so a range
   * still listed here has not reached the GPU yet (no frame was drawn in between): it is folded into the new one.
   */
  private queueUpload(from: number, to: number): void {
    const waiting = this.index.updateRanges[0];
    const start = waiting ? Math.min(from, waiting.start) : from;
    // Empty when all that changed is an empty list at the very end. (WebGL2 reads a zero length as "all the rest".)
    if (to <= start) return;
    this.index.clearUpdateRanges();
    this.index.addUpdateRange(start, to - start);
    this.index.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
  }
}

export const HORIZON_RINGS = 64;
export const HORIZON_SEGMENTS = 128;
export const HORIZON_RADIUS = 8000;
const HORIZON_FIRST = 3;
/** Radial vertex spacing of the polar grid per metre of distance from its centre. */
export const HORIZON_GROWTH = Math.pow(HORIZON_RADIUS / HORIZON_FIRST, 1 / (HORIZON_RINGS - 1)) - 1;

/** Polar grid with exponentially growing rings. aSpacing is the local vertex spacing in metres. */
export function createHorizonGeometry(
  rings = HORIZON_RINGS, segments = HORIZON_SEGMENTS, radius = HORIZON_RADIUS,
): THREE.BufferGeometry {
  const first = HORIZON_FIRST;
  const radii = Array.from({ length: rings }, (_, i) => first * Math.pow(radius / first, i / (rings - 1)));
  const count = 1 + rings * segments;
  const position = new Float32Array(count * 3);
  const spacing = new Float32Array(count);
  spacing[0] = first;
  for (let r = 0; r < rings; r++) {
    const rr = radii[r]!;
    const radial = r + 1 < rings ? radii[r + 1]! - rr : rr - radii[r - 1]!;
    const local = Math.max(radial, (2 * Math.PI * rr) / segments);
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      const v = 1 + r * segments + s;
      position[v * 3] = Math.cos(a) * rr;
      position[v * 3 + 2] = Math.sin(a) * rr;
      spacing[v] = local;
    }
  }
  const index: number[] = [];
  for (let s = 0; s < segments; s++) index.push(0, 1 + ((s + 1) % segments), 1 + s);
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const a = 1 + r * segments + s;
      const b = 1 + r * segments + ((s + 1) % segments);
      const c = a + segments;
      const d = b + segments;
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('aSpacing', new THREE.BufferAttribute(spacing, 1));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius * 1.1);
  return g;
}

/**
 * Top-down raster of every sea-level ribbon footprint: signed distance to its edge plus the surface
 * attributes of the nearest part, which the horizon sheet uses to meet the ribbons. Two course options take its height down
 * at banked corners: `sinkBanked` to the low edge of a corner that dips under sea level (the whole width there), `followBank`
 * with the surface across the low side of any banked bend.
 */
export function buildCoverageMask(spline: TrackSpline, seaLevel: number, size = 768, sinkBanked = false, followBank = false): CoverageMask {
  // (opt-in) the height the horizon sheet must get under here: the low edge of a corner banked down below sea level
  const under = (n: Readonly<SplineNode>): number => {
    if (!sinkBanked) return n.y;
    const low = n.y - Math.abs(n.bankTan) * n.w;
    return low < n.y - 0.05 && low < seaLevel - 0.05 ? low : n.y;
  };
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let b = 0; b < spline.branchCount; b++) {
    for (const n of spline.samples(b)) {
      const r = n.w + SKIRT.open;
      minX = Math.min(minX, n.x - r);
      maxX = Math.max(maxX, n.x + r);
      minZ = Math.min(minZ, n.z - r);
      maxZ = Math.max(maxZ, n.z + r);
    }
  }
  const margin = MASK_MAX_DISTANCE + 24;
  const extent = Math.max(maxX - minX, maxZ - minZ) + margin * 2;
  const originX = (minX + maxX) / 2 - extent / 2;
  const originZ = (minZ + maxZ) / 2 - extent / 2;
  const texel = extent / size;
  const data = new Float32Array(size * size * 4);
  const open = new Float32Array(size * size).fill(1);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = 16;
    data[i * 4 + 1] = 1;
    data[i * 4 + 2] = MASK_MAX_DISTANCE;
    data[i * 4 + 3] = seaLevel;
  }
  for (let b = 0; b < spline.branchCount; b++) {
    const nodes = spline.samples(b);
    const closed = spline.branchInfo(b).closed;
    const skirt = skirtProfile(nodes, closed);
    const openness = openProfile(nodes, closed);
    for (let i = 0; i < nodes.length; i++) {
      const isLast = i === nodes.length - 1;
      if (isLast && !closed) continue;
      const j = isLast ? 0 : i + 1;
      const a = nodes[i]!;
      const c = nodes[j]!;
      const ya = under(a);
      const yc = under(c);
      if (Math.min(ya, yc) > seaLevel + SEA_BAND) continue;
      const reach = Math.max(a.w + skirt[i]!, c.w + skirt[j]!) + MASK_MAX_DISTANCE;
      const x0 = Math.max(0, Math.floor((Math.min(a.x, c.x) - reach - originX) / texel));
      const x1 = Math.min(size - 1, Math.ceil((Math.max(a.x, c.x) + reach - originX) / texel));
      const z0 = Math.max(0, Math.floor((Math.min(a.z, c.z) - reach - originZ) / texel));
      const z1 = Math.min(size - 1, Math.ceil((Math.max(a.z, c.z) + reach - originZ) / texel));
      const abx = c.x - a.x;
      const abz = c.z - a.z;
      const len2 = abx * abx + abz * abz || 1e-9;
      for (let tz = z0; tz <= z1; tz++) {
        const pz = originZ + (tz + 0.5) * texel;
        for (let tx = x0; tx <= x1; tx++) {
          const px = originX + (tx + 0.5) * texel;
          const raw = ((px - a.x) * abx + (pz - a.z) * abz) / len2;
          const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
          const dx = px - a.x - abx * t;
          const dz = pz - a.z - abz * t;
          const y = ya + (yc - ya) * t;
          if (y > seaLevel + SEA_BAND) continue;
          const sd = Math.sqrt(dx * dx + dz * dz) -
            (a.w + (c.w - a.w) * t + skirt[i]! + (skirt[j]! - skirt[i]!) * t);
          const o = (tz * size + tx) * 4;
          // The value below is never less than sd: most texels already hold something closer.
          if (sd >= data[o + 2]!) continue;
          // A ribbon is a strip of cross-sections, so a segment only covers ground abeam of itself.
          // Its rounded end cap would reach tens of metres up the track and hide the sea beneath a
          // ramp that the low end of the same channel never draws over. The small allowance closes
          // the wedges between neighbouring cross-sections on the outside of bends.
          const overshoot = Math.abs(raw - t) * Math.sqrt(len2) - CAP_ALLOWANCE;
          // Past an end the value is min(overshoot, half the distance): when neither can win, skip the slow hypot.
          const held = data[o + 2]!;
          if (overshoot > 0 && overshoot >= held && (held <= 0 || dx * dx + dz * dz > 4 * held * held + 1e-6)) continue;
          const value = overshoot > 0 ? Math.max(sd, Math.min(overshoot, Math.hypot(dx, dz) * 0.5)) : sd;
          if (value < data[o + 2]!) {
            data[o] = a.depth + (c.depth - a.depth) * t;
            data[o + 1] = swellScale(a.waves + (c.waves - a.waves) * t, a.slope + (c.slope - a.slope) * t);
            data[o + 2] = Math.max(-MASK_MAX_DISTANCE, value);
            if (followBank) {
              const u = dx * (a.rx + (c.rx - a.rx) * t) + dz * (a.rz + (c.rz - a.rz) * t);
              const w = a.w + (c.w - a.w) * t;
              // down with the surface, never up: the sheet may lie under a banked-up side, never over a banked-down one
              const centre = a.y + (c.y - a.y) * t;
              data[o + 3] = Math.min(y, centre + Math.min(0, Math.max(-w, Math.min(w, u)) * (a.bankTan + (c.bankTan - a.bankTan) * t)));
            } else data[o + 3] = y;
            open[tz * size + tx] =
              (openness[i]! + (openness[j]! - openness[i]!) * t) * seaness(a.y + (c.y - a.y) * t, seaLevel);
          }
        }
      }
    }
  }
  return { size, originX, originZ, extent, data, open };
}

export function createOpennessTexture(mask: CoverageMask): THREE.DataTexture {
  const bytes = new Uint8Array(mask.open.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(saturate(mask.open[i]!) * 255);
  const tex = new THREE.DataTexture(bytes, mask.size, mask.size, THREE.RedFormat, THREE.UnsignedByteType);
  tex.name = 'water.openness';
  tex.unpackAlignment = 1;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createCoverageTexture(mask: CoverageMask): THREE.DataTexture {
  const half = new Uint16Array(mask.data.length);
  for (let i = 0; i < mask.data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(mask.data[i]!);
  const tex = new THREE.DataTexture(half, mask.size, mask.size, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.name = 'water.coverage';
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
