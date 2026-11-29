/**
 * Small procedural textures the water shader needs, generated once on the CPU (about 0.2 s):
 *  - foam:   R lacy vein network, G fine bubbles, B soft breakup noise, A flow streaks
 *  - detail: tileable capillary slopes (RG, range +-DETAIL_SLOPE_RANGE), height (B)
 *  - sky:    fallback HDR equirect used until the pipeline supplies an environment map
 * All tile seamlessly.
 */
import * as THREE from 'three/webgpu';
import { DEG, createRng, lerp, saturate, smoothstep } from '../core/math';
import type { EnvironmentSpec } from '../core/types';

export const DETAIL_SLOPE_RANGE = 1;

function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise periodic in (px, py) lattice cells. */
export function periodicNoise(x: number, y: number, px: number, py: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const x0 = ((ix % px) + px) % px;
  const y0 = ((iy % py) + py) % py;
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = lerp(hash2(x0, y0, seed), hash2(x1, y0, seed), sx);
  const b = lerp(hash2(x0, y1, seed), hash2(x1, y1, seed), sx);
  return lerp(a, b, sy);
}

export function periodicFbm(
  u: number, v: number, freqU: number, freqV: number, octaves: number, seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fu = freqU;
  let fv = freqV;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicNoise(u * fu, v * fv, fu, fv, seed + o * 17);
    norm += amp;
    amp *= 0.52;
    fu *= 2;
    fv *= 2;
  }
  return sum / norm;
}

interface WorleyResult { f1: number; f2: number; id: number }

/** Periodic Worley noise on a cells x cells lattice; u, v in [0,1). Distances in cell units. */
function worley(u: number, v: number, cells: number, points: Float32Array, out: WorleyResult): void {
  const x = u * cells;
  const y = v * cells;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const gx = cx + ox;
      const gy = cy + oy;
      const wx = ((gx % cells) + cells) % cells;
      const wy = ((gy % cells) + cells) % cells;
      const i = (wy * cells + wx) * 2;
      const dx = gx + points[i]! - x;
      const dy = gy + points[i + 1]! - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = wy * cells + wx;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  out.f1 = f1;
  out.f2 = f2;
  out.id = id;
}

function cellPoints(cells: number, seed: number): Float32Array {
  const rng = createRng(seed);
  const pts = new Float32Array(cells * cells * 2);
  for (let i = 0; i < pts.length; i++) pts[i] = 0.08 + rng() * 0.84;
  return pts;
}

function finishTiling(tex: THREE.DataTexture, anisotropy: number): THREE.DataTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * The patterns never change, so their pixels are generated once per page: a track change (the menu
 * backdrop swaps tracks live) then costs nothing here instead of half a second.
 */
const pixelCache = new Map<string, Uint8Array<ArrayBuffer>>();

export function createFoamTexture(size = 512, seed = 9173): THREE.DataTexture {
  const key = `foam:${size}:${seed}`;
  let data = pixelCache.get(key);
  if (!data) pixelCache.set(key, (data = foamPixels(size, seed)));
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'water.foam';
  return finishTiling(tex, 8);
}

function foamPixels(size: number, seed: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(size * size * 4);
  const coarse = cellPoints(11, seed);
  const mid = cellPoints(27, seed + 1);
  const fine = cellPoints(71, seed + 2);
  const w: WorleyResult = { f1: 0, f2: 0, id: 0 };
  for (let j = 0; j < size; j++) {
    const v = j / size;
    for (let i = 0; i < size; i++) {
      const u = i / size;
      // Domain warp so the cell network reads as torn foam rather than a honeycomb.
      const wu = (periodicFbm(u, v, 6, 6, 3, seed + 5) - 0.5) * 0.11;
      const wv = (periodicFbm(u, v, 6, 6, 3, seed + 9) - 0.5) * 0.11;
      const uu = (u + wu + 1) % 1;
      const vv = (v + wv + 1) % 1;
      worley(uu, vv, 11, coarse, w);
      const veinA = 1 - smoothstep(0.0, 0.34, w.f2 - w.f1);
      worley(uu, vv, 27, mid, w);
      const veinB = 1 - smoothstep(0.0, 0.3, w.f2 - w.f1);
      const density = periodicFbm(u, v, 5, 5, 4, seed + 13);
      const grain = periodicFbm(u, v, 48, 48, 2, seed + 21);
      const lace = saturate(
        Math.max(veinA * 0.95, veinB * 0.78) * (0.55 + density * 0.9) + (grain - 0.5) * 0.32 +
        smoothstep(0.55, 0.82, density) * 0.35,
      );
      worley(uu, vv, 71, fine, w);
      const bubbleRim = 1 - smoothstep(0.05, 0.2, Math.abs(w.f1 - 0.42));
      const bubbles = saturate(bubbleRim * (0.35 + hash2(w.id, 3, seed) * 0.8) + (grain - 0.45) * 0.5);
      const soft = periodicFbm(u, v, 4, 4, 5, seed + 31);
      const streakBase = periodicFbm(u + wu * 0.25, v, 34, 3, 3, seed + 41);
      const streakFine = periodicFbm(u + wu * 0.2, v, 96, 9, 2, seed + 47);
      const streak = saturate((streakBase * 0.62 + streakFine * 0.38 - 0.5) * 2.3 + 0.5);
      const o = (j * size + i) * 4;
      data[o] = Math.round(lace * 255);
      data[o + 1] = Math.round(bubbles * 255);
      data[o + 2] = Math.round(saturate((soft - 0.5) * 1.8 + 0.5) * 255);
      data[o + 3] = Math.round(streak * 255);
    }
  }
  return data;
}

export function createDetailNormalTexture(size = 256, seed = 4411): THREE.DataTexture {
  const key = `detail:${size}:${seed}`;
  let data = pixelCache.get(key);
  if (!data) pixelCache.set(key, (data = detailPixels(size, seed)));
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'water.detailNormal';
  return finishTiling(tex, 8);
}

function detailPixels(size: number, seed: number): Uint8Array<ArrayBuffer> {
  const rng = createRng(seed);
  const waves: { kx: number; ky: number; a: number; p: number }[] = [];
  while (waves.length < 72) {
    const kx = Math.round((rng() - 0.5) * 56);
    const ky = Math.round((rng() - 0.5) * 56);
    const k = Math.hypot(kx, ky);
    if (k < 3 || k > 28) continue;
    waves.push({ kx, ky, a: Math.pow(k, -1.75) * (0.6 + rng() * 0.8), p: rng() * Math.PI * 2 });
  }
  const sx = new Float32Array(size * size);
  const sy = new Float32Array(size * size);
  const hh = new Float32Array(size * size);
  // Incremental rotation per row keeps this at one sin/cos per wave per row.
  for (const w of waves) {
    const stepA = (w.kx * Math.PI * 2) / size;
    const cs = Math.cos(stepA);
    const sn = Math.sin(stepA);
    for (let j = 0; j < size; j++) {
      const phase = (w.ky * Math.PI * 2 * j) / size + w.p;
      let c = Math.cos(phase);
      let s = Math.sin(phase);
      for (let i = 0; i < size; i++) {
        const o = j * size + i;
        // Sharpen crests a little: capillaries are peaked, not sinusoidal.
        hh[o] = hh[o]! + w.a * c;
        sx[o] = sx[o]! - w.a * w.kx * s;
        sy[o] = sy[o]! - w.a * w.ky * s;
        const nc = c * cs - s * sn;
        s = s * cs + c * sn;
        c = nc;
      }
    }
  }
  let sum = 0;
  let hMax = 1e-6;
  for (let i = 0; i < sx.length; i++) {
    sum += sx[i]! * sx[i]! + sy[i]! * sy[i]!;
    hMax = Math.max(hMax, Math.abs(hh[i]!));
  }
  const scale = 0.3 / Math.sqrt(sum / (sx.length * 2));
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < sx.length; i++) {
    data[i * 4] = Math.round(saturate(0.5 + (sx[i]! * scale) / (2 * DETAIL_SLOPE_RANGE)) * 255);
    data[i * 4 + 1] = Math.round(saturate(0.5 + (sy[i]! * scale) / (2 * DETAIL_SLOPE_RANGE)) * 255);
    data[i * 4 + 2] = Math.round(saturate(0.5 + (0.5 * hh[i]!) / hMax) * 255);
    data[i * 4 + 3] = 255;
  }
  return data;
}

/**
 * World direction toward the sun for an EnvironmentSpec, using three's setFromSphericalCoords
 * convention (azimuth about +Y, 0 = toward +Z), which the render pipeline follows. Only a fallback:
 * the integrator passes the pipeline's own sun through setSun().
 */
export function sunDirectionFromSpec(env: EnvironmentSpec, out = new THREE.Vector3()): THREE.Vector3 {
  const el = env.sunElevationDeg * DEG;
  const az = env.sunAzimuthDeg * DEG;
  return out.setFromSphericalCoords(1, Math.PI / 2 - el, az);
}

/** Radiance of the fallback sky in a world direction (linear HDR). */
export function fallbackSkyRadiance(
  env: EnvironmentSpec, sun: THREE.Vector3, x: number, y: number, z: number, out: THREE.Color,
  scratch: { zenith: THREE.Color; horizon: THREE.Color; sunCol: THREE.Color },
): THREE.Color {
  const up = Math.max(0, y);
  const grad = Math.pow(1 - up, env.storm ? 2.4 : 3.2);
  out.copy(scratch.zenith).lerp(scratch.horizon, grad);
  const cosSun = Math.max(0, x * sun.x + y * sun.y + z * sun.z);
  const strength = env.storm ? 0.14 : 1;
  const halo = Math.pow(cosSun, 8) * 0.22 + Math.pow(cosSun, 90) * 0.9 + Math.pow(cosSun, 2400) * 14;
  out.r += scratch.sunCol.r * halo * strength * env.sunIntensity * 0.35;
  out.g += scratch.sunCol.g * halo * strength * env.sunIntensity * 0.35;
  out.b += scratch.sunCol.b * halo * strength * env.sunIntensity * 0.35;
  if (y < 0) out.multiplyScalar(lerp(1, 0.35, smoothstep(0, 0.35, -y)));
  return out;
}

export function skyPalette(env: EnvironmentSpec): {
  zenith: THREE.Color; horizon: THREE.Color; sunCol: THREE.Color;
} {
  const tint = new THREE.Color(env.skyTint);
  const fog = new THREE.Color(env.fogColor);
  const zenith = env.storm
    ? tint.clone().multiplyScalar(0.75)
    : tint.clone().lerp(new THREE.Color('#1c5fb4'), 0.55);
  const horizon = env.storm ? fog.clone().multiplyScalar(1.5) : fog.clone().multiplyScalar(1.08);
  return { zenith, horizon, sunCol: new THREE.Color(env.sunColor) };
}

export function createFallbackSkyTexture(env: EnvironmentSpec, width = 512, height = 256): THREE.DataTexture {
  const data = new Uint16Array(width * height * 4);
  const sun = sunDirectionFromSpec(env);
  const palette = skyPalette(env);
  const c = new THREE.Color();
  for (let j = 0; j < height; j++) {
    const el = ((j + 0.5) / height - 0.5) * Math.PI;
    for (let i = 0; i < width; i++) {
      const az = ((i + 0.5) / width - 0.5) * Math.PI * 2;
      // Matches three's equirectUV(): u = atan(z, x) / 2pi + 0.5, v = asin(y) / pi + 0.5.
      const x = Math.cos(el) * Math.cos(az);
      const z = Math.cos(el) * Math.sin(az);
      const y = Math.sin(el);
      fallbackSkyRadiance(env, sun, x, y, z, c, palette);
      if (env.storm && y > 0) {
        const cloud = periodicFbm(i / width, j / height, 8, 6, 5, 77);
        c.multiplyScalar(0.55 + cloud * 0.95);
      }
      const o = (j * width + i) * 4;
      data[o] = THREE.DataUtils.toHalfFloat(Math.min(c.r, 60));
      data[o + 1] = THREE.DataUtils.toHalfFloat(Math.min(c.g, 60));
      data[o + 2] = THREE.DataUtils.toHalfFloat(Math.min(c.b, 60));
      data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.name = 'water.fallbackSky';
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
