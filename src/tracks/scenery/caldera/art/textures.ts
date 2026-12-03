/**
 * CALDERA ABYSS: the course's own procedural textures, made in code (nothing is loaded). Two tiling 512 px maps and a normal map:
 *
 *   rock    R broad tone (periodic fbm)   G crack mask (warped cell borders, 1 = in a crack)   B relief height   A fine grain
 *   normal  RG tangent-space normal of the relief (0.5 = flat)   B ambient occlusion
 *   lava    R distance into a crust plate (0 in a crack, 1 mid plate)   G mid noise   B slow warp noise   A distance into a small plate
 *
 * The pixels are computed once per process and cached; every build wraps them in its own DataTexture (mipmapped, repeating), so a
 * disposed course frees its GPU copies. Mipmaps are what keep the cracks from shimmering at distance (a per-pixel noise could not).
 */
import * as THREE from 'three/webgpu';

export const TEX_SIZE = 512;

const hash = (x: number, y: number, seed: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Periodic value noise: lattice of `p` cells over the unit tile. */
function vnoise(u: number, v: number, p: number, seed: number): number {
  const x = u * p;
  const y = v * p;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const w = (i: number): number => ((i % p) + p) % p;
  const a = hash(w(x0), w(y0), seed);
  const b = hash(w(x0 + 1), w(y0), seed);
  const c = hash(w(x0), w(y0 + 1), seed);
  const d = hash(w(x0 + 1), w(y0 + 1), seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm(u: number, v: number, p: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u, v, p << o, seed + o * 17);
    norm += amp;
    amp *= 0.55;
  }
  return sum / norm;
}

/**
 * Periodic cell noise on an `n` by `m` lattice: returns [F2 - F1 in cell units, hash of the nearest cell]. With fewer rows than
 * columns the cells stand tall (on a wall, v is world height): fractures in rock run up and down, not in an even net.
 */
const cellOut: [number, number] = [0, 0];
function cells(u: number, v: number, n: number, seed: number, m = n): [number, number] {
  const x = u * n;
  const y = v * m;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = x0 + i;
      const cy = y0 + j;
      const wx = ((cx % n) + n) % n;
      const wy = ((cy % m) + m) % m;
      const px = cx + 0.12 + 0.76 * hash(wx, wy, seed);
      const py = cy + 0.12 + 0.76 * hash(wx, wy, seed + 1);
      const d = Math.hypot(x - px, y - py);
      if (d < f1) { f2 = f1; f1 = d; id = hash(wx, wy, seed + 2); } else if (d < f2) f2 = d;
    }
  }
  cellOut[0] = f2 - f1;
  cellOut[1] = id;
  return cellOut;
}

const to8 = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

interface Pixels { rock: Uint8Array; normal: Uint8Array; lava: Uint8Array }

let cache: Pixels | null = null;

function makePixels(): Pixels {
  const N = TEX_SIZE;
  const rock = new Uint8Array(N * N * 4);
  const lava = new Uint8Array(N * N * 4);
  const height = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const i = y * N + x;
      // domain warp shared by both maps
      const wu = u + (fbm(u, v, 4, 3, 11) - 0.5) * 0.11;
      const wv = v + (fbm(u, v, 4, 3, 29) - 0.5) * 0.11;
      // ── rock ──
      const tone = Math.min(1, Math.max(0, (fbm(wu, wv, 5, 5, 3) - 0.5) * 1.9 + 0.5));
      const big = cells(wu, wv, 8, 101, 3);
      const bigEdge = big[0];
      const bigId = big[1];
      const small = cells(wu + 0.37, wv + 0.11, 19, 211, 11)[0];
      const crackMask = fbm(u, v, 3, 2, 47);
      const crackBig = 1 - Math.min(1, bigEdge / 0.08);
      const crackSmall = (1 - Math.min(1, small / 0.085)) * Math.max(0, Math.min(1, (crackMask - 0.48) * 4));
      const crack = Math.max(crackBig * (0.4 + 0.6 * Math.max(0, Math.min(1, (fbm(u, v, 9, 2, 61) - 0.32) * 3))), crackSmall * 0.65);
      const grain = vnoise(u, v, 128, 71) * 0.6 + vnoise(u, v, 256, 73) * 0.4;
      const h = Math.min(1, Math.max(0, 0.16 + tone * 0.42 + bigId * 0.3 + Math.min(1, bigEdge * 2.2) * 0.16 - crack * 0.42 + (grain - 0.5) * 0.09));
      height[i] = h;
      rock[i * 4] = to8(tone);
      rock[i * 4 + 1] = to8(crack);
      rock[i * 4 + 2] = to8(h);
      rock[i * 4 + 3] = to8(grain);
      // ── lava ──
      const lu = u + (fbm(u, v, 3, 3, 131) - 0.5) * 0.22;
      const lv = v + (fbm(u, v, 3, 3, 149) - 0.5) * 0.22;
      const plate = cells(lu, lv, 6, 307)[0];
      const plateSmall = cells(lu + 0.5, lv + 0.23, 15, 401)[0];
      lava[i * 4] = to8(Math.min(1, plate / 0.62));
      lava[i * 4 + 1] = to8(Math.min(1, Math.max(0, (fbm(u, v, 16, 4, 163) - 0.5) * 1.8 + 0.5)));
      lava[i * 4 + 2] = to8(Math.min(1, Math.max(0, (fbm(u, v, 3, 4, 179) - 0.5) * 2.1 + 0.5)));
      lava[i * 4 + 3] = to8(Math.min(1, plateSmall / 0.6));
    }
  }
  // relief normals (periodic central differences) and a cheap occlusion from the height against its neighbourhood
  const normal = new Uint8Array(N * N * 4);
  const at = (x: number, y: number): number => height[(((y % N) + N) % N) * N + (((x % N) + N) % N)]!;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const dx = (at(x + 2, y) - at(x - 2, y)) * 3.2;
      const dy = (at(x, y + 2) - at(x, y - 2)) * 3.2;
      const l = Math.hypot(dx, dy, 1);
      const around = (at(x + 7, y) + at(x - 7, y) + at(x, y + 7) + at(x, y - 7)) / 4;
      normal[i * 4] = to8(0.5 - (dx / l) * 0.5);
      normal[i * 4 + 1] = to8(0.5 - (dy / l) * 0.5);
      normal[i * 4 + 2] = to8(Math.min(1, Math.max(0.25, 0.86 + (at(x, y) - around) * 1.5)));
      normal[i * 4 + 3] = 255;
    }
  }
  return { rock, normal, lava };
}

/** The raw pixels (cached). */
export function calderaPixels(): Pixels {
  return (cache ??= makePixels());
}

function wrap(data: Uint8Array, name: string): THREE.DataTexture {
  const t = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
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

export interface CalderaTextures {
  rock: THREE.DataTexture;
  normal: THREE.DataTexture;
  lava: THREE.DataTexture;
  dispose(): void;
}

/** This build's textures over the cached pixels. */
export function createCalderaTextures(): CalderaTextures {
  const p = calderaPixels();
  const rock = wrap(p.rock, 'caldera:rockMap');
  const normal = wrap(p.normal, 'caldera:rockNormal');
  const lava = wrap(p.lava, 'caldera:lavaMap');
  return { rock, normal, lava, dispose(): void { rock.dispose(); normal.dispose(); lava.dispose(); } };
}
