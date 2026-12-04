/**
 * FROSTMAW FJORD procedural textures: tileable detail maps computed in code (no assets), used by the course's materials
 * (./materials). Every map is periodic over [0, 1), so a triplanar projection never shows a seam, and every map has mipmaps, so
 * fine cracks and ripples average out with distance instead of shimmering.
 *
 *  ice     R facet tone (one value per fracture cell), G crack lines, B vertical streaks, A broad patches
 *  iceN    RG surface slope (tangent normal xy), B height, A fine grain
 *  rock    R strata tone, G cracks, B grain, A broad patches
 *  rockN   RG slope, B height, A fine grain
 *  snowN   RG slope of wind ripples and drifts, B drift tone, A fine grain
 *
 * Deterministic (integer hashes only). Built once per process on first use and kept: they are small and every runtime of the
 * course shares them.
 */
import * as THREE from 'three/webgpu';

function hash(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const wrap = (i: number, n: number): number => ((i % n) + n) % n;
const fade = (t: number): number => t * t * (3 - 2 * t);

/** Periodic value noise: (u, v) in texture space, `fx` x `fy` lattice cells across the tile. */
function vnoise(u: number, v: number, fx: number, fy: number, seed: number): number {
  const x = u * fx;
  const y = v * fy;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const tx = fade(x - ix);
  const ty = fade(y - iy);
  const a = hash(wrap(ix, fx), wrap(iy, fy), seed);
  const b = hash(wrap(ix + 1, fx), wrap(iy, fy), seed);
  const c = hash(wrap(ix, fx), wrap(iy + 1, fy), seed);
  const d = hash(wrap(ix + 1, fx), wrap(iy + 1, fy), seed);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/** Periodic fractal noise, 0..1 (mean about 0.5). */
function fbm(u: number, v: number, fx: number, fy: number, oct: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let total = 0;
  for (let o = 0; o < oct; o++) {
    sum += amp * vnoise(u, v, fx << o, fy << o, seed + o * 17);
    total += amp;
    amp *= 0.55;
  }
  return sum / total;
}

interface Cell { f1: number; f2: number; id: number; dx: number; dy: number }
const _cell: Cell = { f1: 0, f2: 0, id: 0, dx: 0, dy: 0 };

/** Periodic worley noise with `n` x `ny` cells across the tile: nearest and second distance (cell units), id and offset. */
function worley(u: number, v: number, n: number, ny: number, seed: number): Cell {
  const x = u * n;
  const y = v * ny;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  let dx = 0;
  let dy = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i;
      const cy = iy + j;
      const wx = wrap(cx, n);
      const wy = wrap(cy, ny);
      const px = cx + 0.1 + 0.8 * hash(wx, wy, seed);
      const py = cy + 0.1 + 0.8 * hash(wx, wy, seed + 5);
      const d = Math.hypot(px - x, py - y);
      if (d < f1) { f2 = f1; f1 = d; id = hash(wx, wy, seed + 11); dx = x - px; dy = y - py; }
      else if (d < f2) f2 = d;
    }
  }
  _cell.f1 = f1; _cell.f2 = f2; _cell.id = id; _cell.dx = dx; _cell.dy = dy;
  return _cell;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a: number, b: number, x: number): number => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function makeTexture(data: Uint8Array, size: number, name: string): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = name;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Fill a map from per-texel channel functions. */
function paint(size: number, name: string, fn: (u: number, v: number, out: [number, number, number, number]) => void): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      fn((x + 0.5) / size, (y + 0.5) / size, out);
      const k = (y * size + x) * 4;
      for (let c = 0; c < 4; c++) data[k + c] = Math.round(clamp01(out[c]!) * 255);
    }
  }
  return makeTexture(data, size, name);
}

/** Slope map from a height function sampled on the same grid: RG = normal xy (0.5 flat), B = height, A = grain. */
function slopeMap(size: number, name: string, height: (u: number, v: number) => number, strength: number, grain: (u: number, v: number) => number): THREE.DataTexture {
  const h = new Float32Array(size * size);
  let lo = Infinity;
  let hi = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = height((x + 0.5) / size, (y + 0.5) / size);
      h[y * size + x] = v;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  const at = (x: number, y: number): number => h[wrap(y, size) * size + wrap(x, size)]!;
  const data = new Uint8Array(size * size * 4);
  const k = strength * size / 256;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * k;
      const gy = (at(x, y + 1) - at(x, y - 1)) * 0.5 * k;
      const l = Math.hypot(gx, gy, 1);
      const o = (y * size + x) * 4;
      data[o] = Math.round(clamp01(0.5 - (gx / l) * 0.5) * 255);
      data[o + 1] = Math.round(clamp01(0.5 - (gy / l) * 0.5) * 255);
      data[o + 2] = Math.round(clamp01((h[y * size + x]! - lo) / Math.max(1e-6, hi - lo)) * 255);
      data[o + 3] = Math.round(clamp01(grain((x + 0.5) / size, (y + 0.5) / size)) * 255);
    }
  }
  return makeTexture(data, size, name);
}

export interface FrostTextures {
  ice: THREE.DataTexture;
  iceN: THREE.DataTexture;
  rock: THREE.DataTexture;
  rockN: THREE.DataTexture;
  snowN: THREE.DataTexture;
  /** The glacier's vertical fracture columns, tiled over the world's xz plane (see columnCell). */
  column: THREE.DataTexture;
  /** Churned water: R bubbly foam, G long streaks, B soft patches, A fine speckle. */
  foam: THREE.DataTexture;
}

/** Metres one tile of the column map covers along x and z, and its cells per tile. */
export const COLUMN_TILE_M = 96;
const COLUMN_CELLS = 13;

/** The warp that leans the columns a little as they rise (metres of xz shift at height y): the same in geometry and shader. */
export const columnWarp = (y: number): readonly [number, number] => [1.5 * Math.sin(y * 0.093), 1.3 * Math.sin(y * 0.071 + 2.1)];

export interface ColumnCell {
  /** One random value per column, 0..1. */
  id: number;
  /** Distance to the column's edge: 0 in the crevice, about 0.5 to 1 in its middle (cell units). */
  edge: number;
}
const _column: ColumnCell = { id: 0, edge: 0 };

/** The column standing at world (x, z) (take the warp of the height into account before calling). */
export function columnCell(x: number, z: number): ColumnCell {
  const u = x / COLUMN_TILE_M; const v = z / COLUMN_TILE_M;
  const wu = u - Math.floor(u); const wv = v - Math.floor(v);
  const c = worley(wu + (fbm(wu, wv, 7, 7, 2, 401) - 0.5) * 0.05, wv + (fbm(wu, wv, 7, 7, 2, 403) - 0.5) * 0.05, COLUMN_CELLS, COLUMN_CELLS, 409);
  _column.id = c.id;
  _column.edge = c.f2 - c.f1;
  return _column;
}

/** Fracture cells of the ice: shared by the colour and the slope map so facets and their tilt agree. */
function iceCells(u: number, v: number): Cell {
  const wu = u + (fbm(u, v, 5, 5, 4, 3) - 0.5) * 0.19;
  const wv = v + (fbm(u, v, 5, 5, 4, 29) - 0.5) * 0.19;
  // cells wider than the tile is split up it: tall broken blocks of ice, not paving
  return worley(wu, wv, 9, 4, 41);
}

let cache: FrostTextures | null = null;

export function frostTextures(): FrostTextures {
  if (cache) return cache;
  const ice = paint(512, 'frostmaw:iceMap', (u, v, o) => {
    const c = iceCells(u, v);
    const edge = c.f2 - c.f1;
    const id = c.id;
    // crack lines: the main fractures along the big cells, plus a finer broken web inside patches
    const main = 1 - sstep(0.005, 0.075, edge);
    const fineMask = sstep(0.48, 0.66, fbm(u, v, 4, 4, 3, 77));
    const w = worley(u + (fbm(u, v, 9, 9, 3, 13) - 0.5) * 0.11, v + (fbm(u, v, 7, 7, 2, 14) - 0.5) * 0.08, 27, 11, 91);
    const fine = (1 - sstep(0.0, 0.085, w.f2 - w.f1)) * fineMask;
    o[0] = id * 0.8 + 0.2 * fbm(u, v, 11, 11, 3, 5);
    o[1] = Math.max(main * (0.55 + 0.45 * fbm(u, v, 13, 13, 2, 101)), fine * 0.65);
    const s1 = fbm(u + 0.015 * fbm(u, v, 6, 6, 2, 55), v, 31, 3, 3, 8);
    o[2] = sstep(0.14, 0.9, s1);
    o[3] = sstep(0.2, 0.8, fbm(u, v, 3, 3, 5, 19));
  });
  const iceN = slopeMap(512, 'frostmaw:iceSlope', (u, v) => {
    const c = iceCells(u, v);
    const a = c.id * Math.PI * 14;
    // each facet is a tilted plane; the cracks are grooves between them
    const tilt = (Math.cos(a) * c.dx + Math.sin(a) * c.dy) * 0.55;
    const groove = -(1 - sstep(0.0, 0.1, c.f2 - c.f1)) * 0.35;
    const ripple = fbm(u, v, 17, 17, 4, 31) * 0.55;
    const ridge = (1 - Math.abs(fbm(u, v, 9, 5, 3, 63) * 2 - 1)) * 0.35;
    return tilt + groove + ripple + ridge;
  }, 7.5, (u, v) => fbm(u, v, 64, 64, 2, 7));
  const strata = (u: number, v: number): { tone: number; ledge: number } => {
    const warp = (fbm(u, v, 4, 4, 4, 201) - 0.5) * 0.17;
    const y = (v + warp) * 11;
    const i = Math.floor(y);
    const f = y - i;
    const t = hash(wrap(i, 11), 0, 207);
    const t2 = hash(wrap(i + 1, 11), 0, 207);
    return { tone: t + (t2 - t) * sstep(0.82, 1, f), ledge: sstep(0.0, 0.12, f) * (1 - 0.5 * sstep(0.8, 1, f)) + t * 0.6 };
  };
  const rock = paint(256, 'frostmaw:rockMap', (u, v, o) => {
    const s = strata(u, v);
    const w = worley(u + (fbm(u, v, 7, 7, 3, 211) - 0.5) * 0.11, v, 9, 6, 223);
    o[0] = s.tone * 0.75 + fbm(u, v, 21, 21, 3, 227) * 0.25;
    o[1] = (1 - sstep(0.0, 0.09, w.f2 - w.f1)) * sstep(0.3, 0.62, fbm(u, v, 5, 5, 3, 229));
    o[2] = fbm(u, v, 48, 48, 3, 233);
    o[3] = sstep(0.22, 0.78, fbm(u, v, 3, 3, 5, 239));
  });
  const rockN = slopeMap(256, 'frostmaw:rockSlope', (u, v) => {
    const s = strata(u, v);
    const w = worley(u + (fbm(u, v, 7, 7, 3, 211) - 0.5) * 0.11, v, 9, 6, 223);
    const block = (Math.cos(w.id * 40) * w.dx + Math.sin(w.id * 40) * w.dy) * 0.5;
    return s.ledge * 0.9 + block + fbm(u, v, 14, 14, 4, 241) * 0.9 - (1 - sstep(0.0, 0.12, w.f2 - w.f1)) * 0.25;
  }, 5.5, (u, v) => fbm(u, v, 56, 56, 2, 243));
  const snowN = slopeMap(256, 'frostmaw:snowSlope', (u, v) => {
    const warp = fbm(u, v, 3, 3, 3, 301);
    // wind ripples run across v, drifts are broad
    const ripple = Math.abs(fbm(u + warp * 0.25, v + warp * 0.18, 5, 22, 2, 307) * 2 - 1);
    return fbm(u, v, 5, 5, 4, 311) * 1.5 - ripple * 0.28 + fbm(u, v, 40, 40, 2, 313) * 0.12;
  }, 3.2, (u, v) => fbm(u, v, 72, 72, 2, 317));
  const column = paint(512, 'frostmaw:columnMap', (u, v, o) => {
    const c = columnCell(u * COLUMN_TILE_M, v * COLUMN_TILE_M);
    o[0] = c.id;
    o[1] = c.edge;
    // a second random value per column (its facet's turn)
    o[2] = hash(Math.round(c.id * 4096), 7, 419);
    o[3] = sstep(0.2, 0.8, fbm(u, v, 6, 6, 4, 421));
  });
  const foam = paint(256, 'frostmaw:foamMap', (u, v, o) => {
    const wu = u + (fbm(u, v, 5, 5, 3, 431) - 0.5) * 0.12;
    const wv = v + (fbm(u, v, 5, 5, 3, 433) - 0.5) * 0.12;
    // bubbles: filled round cells of two sizes thickened into clumps by a broad noise (never a net of edges)
    const big = worley(wu, wv, 17, 17, 437);
    const bigFill = 1 - sstep(0.18, 0.62, big.f1);
    const small = worley(wu, wv, 43, 43, 439);
    const smallFill = 1 - sstep(0.2, 0.7, small.f1);
    const clump = fbm(wu, wv, 4, 4, 4, 441);
    o[0] = clamp01((bigFill * 0.55 + smallFill * 0.45) * sstep(0.3, 0.72, clump) * 1.25 + sstep(0.58, 0.8, clump) * 0.35);
    o[1] = sstep(0.3, 0.78, fbm(u + 0.03 * fbm(u, v, 4, 4, 2, 443), v, 23, 3, 3, 449));
    o[2] = sstep(0.25, 0.75, fbm(u, v, 3, 3, 4, 457));
    o[3] = fbm(u, v, 64, 64, 2, 461);
  });
  cache = { ice, iceN, rock, rockN, snowN, column, foam };
  return cache;
}
