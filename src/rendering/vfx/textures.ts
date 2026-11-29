/**
 * Boot-time sprite atlases (2x2 variants each; the water variants are listed in WaterTile). Channels:
 *   R = coverage, G/B = surface normal xy (for per-pixel lighting), A = tiling noise used to erode
 *   sprites over their life so they tear apart instead of simply fading.
 */
import * as THREE from 'three/webgpu';
import { createRng, saturate, smoothstep } from '../../core/math';

const TILE = 256;
const SIZE = TILE * 2;

type Field = Float32Array;

/** Periodic value noise on a lattice, so atlases never show seams inside a tile. */
function makeNoise(rng: () => number, period: number): (x: number, y: number) => number {
  const lattice = new Float32Array(period * period);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
  const at = (ix: number, iy: number): number =>
    lattice[(((iy % period) + period) % period) * period + (((ix % period) + period) % period)]!;
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = at(ix, iy);
    const b = at(ix + 1, iy);
    const c = at(ix, iy + 1);
    const d = at(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
}

function fbm(noise: (x: number, y: number) => number, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x, y);
    norm += amp;
    x = x * 2.03 + 11.7;
    y = y * 2.03 + 5.3;
    amp *= 0.55;
  }
  return sum / norm;
}

/** Cut a soft round hole. */
function carve(field: Field, cx: number, cy: number, r: number): void {
  const x0 = Math.max(0, Math.floor(cx - r - 1));
  const x1 = Math.min(TILE - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1));
  const y1 = Math.min(TILE - 1, Math.ceil(cy + r + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy) / r;
      if (d >= 1) continue;
      field[y * TILE + x]! *= 0.18 + 0.82 * smoothstep(0.45, 1, d);
    }
  }
}

function blur(src: Field, radius: number): Field {
  const tmp = new Float32Array(TILE * TILE);
  const out = new Float32Array(TILE * TILE);
  const n = radius * 2 + 1;
  for (let y = 0; y < TILE; y++) {
    let acc = 0;
    for (let x = -radius; x <= radius; x++) acc += src[y * TILE + Math.min(TILE - 1, Math.max(0, x))]!;
    for (let x = 0; x < TILE; x++) {
      tmp[y * TILE + x] = acc / n;
      acc += src[y * TILE + Math.min(TILE - 1, x + radius + 1)]!;
      acc -= src[y * TILE + Math.max(0, x - radius)]!;
    }
  }
  for (let x = 0; x < TILE; x++) {
    let acc = 0;
    for (let y = -radius; y <= radius; y++) acc += tmp[Math.min(TILE - 1, Math.max(0, y)) * TILE + x]!;
    for (let y = 0; y < TILE; y++) {
      out[y * TILE + x] = acc / n;
      acc += tmp[Math.min(TILE - 1, y + radius + 1) * TILE + x]!;
      acc -= tmp[Math.max(0, y - radius) * TILE + x]!;
    }
  }
  return out;
}

function gaussianRandom(rng: () => number): number {
  const u = Math.max(1e-6, rng());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Water sprite variants, in atlas tile order. +v is the direction of flight. */
export const WaterTile = { Body: 0, Sheet: 1, Spatter: 2, Froth: 3 } as const;

interface WaterShape {
  /** Half extents of the envelope across (u) and along (v) the flight axis. */
  halfU: number;
  halfV: number;
  /** Solid core strength 0..1. */
  body: number;
  /** Strength of the filaments drawn out along the flight axis. */
  streaks: number;
  /** Strength of the small holes and lumps. */
  lace: number;
  droplets: number;
  /** Round holes cut out of the core. */
  holes: number;
  /** Droplet length along the flight axis relative to its width. */
  elongation: number;
  strands: number;
}

const WATER_SHAPES: readonly WaterShape[] = [
  // Body: the dense heart of a plume. Torn edges, solid at the leading end.
  { halfU: 0.66, halfV: 0.82, body: 0.92, streaks: 0.95, lace: 0.95, droplets: 90, elongation: 1.9, strands: 8, holes: 14 },
  // Sheet: water pulled into ragged parallel filaments with gaps between them.
  { halfU: 0.64, halfV: 0.86, body: 0.62, streaks: 1.35, lace: 0.55, droplets: 80, elongation: 2.6, strands: 15, holes: 0 },
  // Spatter: a loose group of drops, no core.
  { halfU: 0.66, halfV: 0.84, body: 0, streaks: 0, lace: 0, droplets: 190, elongation: 2.2, strands: 9, holes: 0 },
  // Froth: round, lacy and flat, for the foam left on the surface.
  { halfU: 0.78, halfV: 0.78, body: 0.66, streaks: 0, lace: 1.5, droplets: 110, elongation: 1, strands: 0, holes: 120 },
];

/** Soft ellipse elongated along v, max-blended. */
function splat(field: Field, cx: number, cy: number, r: number, value: number, elongation = 1): void {
  const ry = r * elongation;
  const x0 = Math.max(0, Math.floor(cx - r * 1.25 - 1));
  const x1 = Math.min(TILE - 1, Math.ceil(cx + r * 1.25 + 1));
  const y0 = Math.max(0, Math.floor(cy - ry * 1.25 - 1));
  const y1 = Math.min(TILE - 1, Math.ceil(cy + ry * 1.25 + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot((x - cx) / r, (y - cy) / ry);
      if (d >= 1.25) continue;
      const v = value * (1 - smoothstep(0.55, 1.2, d));
      const i = y * TILE + x;
      if (v > field[i]!) field[i] = v;
    }
  }
}

/**
 * A piece of torn, flying water. Everything is drawn out along +v and nothing is radial: the sprite
 * is turned to face its velocity, so thousands of them read as jets and sheets. A rounded, spiky or
 * evenly speckled sprite reads as snow or popcorn the moment it is repeated.
 */
function waterClump(rng: () => number, tile: number): Field {
  const shape = WATER_SHAPES[tile]!;
  const field = new Float32Array(TILE * TILE);
  const warpA = makeNoise(rng, 16);
  const warpB = makeNoise(rng, 16);
  const strand = makeNoise(rng, 64);
  const lumpy = makeNoise(rng, 32);
  const fine = makeNoise(rng, 64);
  const half = TILE / 2;

  if (shape.body > 0) {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const u = (x - half) / half;
        const v = (y - half) / half;
        // Warping mostly across the axis bends the filaments without breaking them up.
        const wu = u + (fbm(warpA, u * 2.3 + 4, v * 1.7 + 4, 4) - 0.5) * 0.62;
        const wv = v + (fbm(warpB, u * 2.1 + 9, v * 2.1 + 2, 3) - 0.5) * 0.34;
        // The leading end is blunt and the trailing end drawn out into a tail.
        const taper = 1 - 0.34 * smoothstep(0.1, -0.85, wv);
        const r = Math.hypot(wu / (shape.halfU * taper), wv / shape.halfV);
        const envelope = 1 - smoothstep(0.25, 1.02, r);
        if (envelope <= 0) continue;
        // Anisotropic noise: five times finer across the flight axis than along it.
        const streak = fbm(strand, wu * 9.5 + 11, wv * 1.9 + 3, 3) - 0.5;
        const lumps = fbm(lumpy, (wu + 1) * 4.6, (wv + 1) * 3.4, 4) - 0.5;
        const grain = fbm(fine, (wu + 1) * 17, (wv + 1) * 12, 3) - 0.5;
        const head = 0.16 * smoothstep(-0.5, 0.55, wv);
        const density = envelope * (0.35 + 0.85 * shape.body + head) +
          streak * shape.streaks * 2.3 + lumps * shape.lace * 1.35 + grain * shape.lace * 0.85 - 0.3;
        // Aerated water is never evenly white: the inside keeps veins and pockets.
        const veins = 0.66 + 0.34 * smoothstep(-0.16, 0.2, streak * 1.4 + lumps * 0.7 + grain * 0.5);
        field[y * TILE + x] = saturate(density * 1.25) * veins * smoothstep(0, 0.32, envelope);
      }
    }
  }

  // Bubbles bursting open, which is what makes foam look like foam.
  for (let n = 0; n < shape.holes; n++) {
    const u = gaussianRandom(rng) * 0.3;
    const v = gaussianRandom(rng) * 0.3;
    const radius = 2.5 + Math.pow(rng(), 2) * 12;
    carve(field, half + u * half, half + v * half, radius);
  }

  // Strands: short strings of drops pulled out along the flight axis, mostly trailing behind.
  for (let n = 0; n < shape.strands; n++) {
    const su = gaussianRandom(rng) * 0.24;
    const from = 0.35 - rng() * 0.7;
    const length = 0.25 + rng() * 0.55;
    const bend = (rng() - 0.5) * 0.22;
    const width = 1.3 + rng() * 2.6;
    const steps = 20;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const v = from - length * t;
      const u = su * (1 + 0.35 * t) + bend * t * t;
      if (Math.hypot(u, v) > 0.86) break;
      const radius = width * (1 - t * 0.7) * (0.6 + 0.8 * rng());
      splat(field, half + u * half, half + v * half, radius, 0.85 * (1 - t * 0.4), 1.8);
    }
  }

  // Drops: a few fat ones, many fine ones, strung out behind the core.
  for (let i = 0; i < shape.droplets; i++) {
    const u = gaussianRandom(rng) * (shape.body > 0 ? 0.3 : 0.27);
    const v = gaussianRandom(rng) * 0.38 - (shape.elongation > 1 ? 0.12 : 0);
    const r = Math.hypot(u, v);
    if (r > 0.84) continue;
    const big = Math.pow(rng(), 3.2);
    const radius = 0.85 + big * (shape.body > 0 ? 3.6 : 4.8) * (1 - r * 0.5);
    splat(field, half + u * half, half + v * half, radius, 0.6 + rng() * 0.4, 1 + (shape.elongation - 1) * rng());
  }
  return field;
}

/** A billow of mist or smoke: soft, cauliflower shaped, with internal structure. */
function puff(rng: () => number): Field {
  const field = new Float32Array(TILE * TILE);
  const warpA = makeNoise(rng, 16);
  const warpB = makeNoise(rng, 16);
  const body = makeNoise(rng, 32);
  const half = TILE / 2;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const u = (x - half) / half;
      const v = (y - half) / half;
      const wu = u + (fbm(warpA, u * 2.6 + 3, v * 2.6 + 7, 4) - 0.5) * 0.62;
      const wv = v + (fbm(warpB, u * 2.6 + 8, v * 2.6 + 1, 4) - 0.5) * 0.62;
      const r = Math.hypot(wu, wv);
      const envelope = 1 - smoothstep(0.18, 0.8, r);
      if (envelope <= 0) continue;
      const n = fbm(body, (wu + 1) * 4.2, (wv + 1) * 4.2, 5);
      field[y * TILE + x] = saturate(envelope * (0.35 + 1.35 * smoothstep(0.28, 0.78, n)));
    }
  }
  return field;
}

function buildAtlas(
  seed: number, generate: (rng: () => number, tile: number) => Field, bumpStrength: number, domeWeight: number,
): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const rng = createRng(seed);
  for (let tile = 0; tile < 4; tile++) {
    const field = generate(rng, tile);
    const height = blur(blur(field, 5), 3);
    const erosion = makeNoise(rng, 24);
    const ox = (tile % 2) * TILE;
    const oy = Math.floor(tile / 2) * TILE;
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const u = (x / (TILE - 1)) * 2 - 1;
        const v = (y / (TILE - 1)) * 2 - 1;
        const r = Math.hypot(u, v);
        // Guaranteed empty border so mip levels never bleed between tiles or show a square edge.
        const border = 1 - smoothstep(0.8, 0.97, r);
        const i = y * TILE + x;
        const dx = height[y * TILE + Math.min(TILE - 1, x + 2)]! - height[y * TILE + Math.max(0, x - 2)]!;
        const dy = height[Math.min(TILE - 1, y + 2) * TILE + x]! - height[Math.max(0, y - 2) * TILE + x]!;
        const domeScale = Math.min(1, r / 0.85);
        let nx = -dx * bumpStrength + (u / Math.max(r, 1e-3)) * domeScale * domeWeight;
        let ny = -dy * bumpStrength + (v / Math.max(r, 1e-3)) * domeScale * domeWeight;
        const len = Math.hypot(nx, ny);
        if (len > 0.96) {
          nx *= 0.96 / len;
          ny *= 0.96 / len;
        }
        const noise = fbm(erosion, (u + 1) * 5, (v + 1) * 5, 4);
        const o = ((oy + y) * SIZE + ox + x) * 4;
        data[o] = Math.round(saturate(field[i]! * border) * 255);
        data[o + 1] = Math.round((nx * 0.5 + 0.5) * 255);
        data[o + 2] = Math.round((ny * 0.5 + 0.5) * 255);
        data[o + 3] = Math.round(saturate((noise - 0.5) * 1.9 + 0.5) * 255);
      }
    }
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export interface SpriteAtlases {
  water: THREE.DataTexture;
  puff: THREE.DataTexture;
}

export function createSpriteAtlases(): SpriteAtlases {
  const water = buildAtlas(0x57a7e1, waterClump, 5.5, 0.55);
  water.name = 'vfx.waterAtlas';
  const puffs = buildAtlas(0x1f09b3, puff, 4.0, 0.7);
  puffs.name = 'vfx.puffAtlas';
  return { water, puff: puffs };
}
