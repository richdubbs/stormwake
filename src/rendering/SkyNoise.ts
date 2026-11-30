/**
 * Tileable multi-channel value-noise texture. The storm cloud dome and the lens water sheet
 * sample this instead of evaluating procedural noise per pixel (an order of magnitude cheaper,
 * and mipmapped so grazing-angle clouds do not alias). Pure CPU; deterministic.
 *
 *   R  large soft fBm (cloud masses)
 *   G  independent large fBm (domain warp, second layer)
 *   B  billowed fBm (puffy cauliflower edges)
 *   A  high-frequency fBm (ragged scud detail)
 */
import * as THREE from 'three/webgpu';
import { createRng } from '../core/math';

export const SKY_NOISE_SIZE = 256;

interface ChannelSpec { period: number; octaves: number; gain: number; billow: boolean }

const CHANNELS: readonly ChannelSpec[] = [
  { period: 4, octaves: 6, gain: 0.55, billow: false },
  { period: 4, octaves: 6, gain: 0.55, billow: false },
  { period: 6, octaves: 5, gain: 0.55, billow: true },
  { period: 16, octaves: 4, gain: 0.58, billow: false },
];

/** RGBA8 data for a size x size tileable noise field. */
export function createSkyNoiseData(size = SKY_NOISE_SIZE, seed = 7331): Uint8Array<ArrayBuffer> {
  const rng = createRng(seed);
  const out = new Uint8Array(size * size * 4);
  const field = new Float32Array(size * size);

  for (let c = 0; c < 4; c++) {
    const spec = CHANNELS[c]!;
    field.fill(0);
    let amp = 1;
    let period = spec.period;
    for (let o = 0; o < spec.octaves && period <= size / 2; o++) {
      const lattice = new Float32Array(period * period);
      for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
      for (let y = 0; y < size; y++) {
        const fy = (y / size) * period;
        const iy = Math.floor(fy);
        const ty = fade(fy - iy);
        const r0 = (iy % period) * period;
        const r1 = ((iy + 1) % period) * period;
        for (let x = 0; x < size; x++) {
          const fx = (x / size) * period;
          const ix = Math.floor(fx);
          const tx = fade(fx - ix);
          const c0 = ix % period;
          const c1 = (ix + 1) % period;
          const a = lattice[r0 + c0]! + (lattice[r0 + c1]! - lattice[r0 + c0]!) * tx;
          const b = lattice[r1 + c0]! + (lattice[r1 + c1]! - lattice[r1 + c0]!) * tx;
          let v = a + (b - a) * ty;
          if (spec.billow) v = Math.abs(v * 2 - 1);
          field[y * size + x]! += v * amp;
        }
      }
      amp *= spec.gain;
      period *= 2;
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < field.length; i++) {
      const v = field[i]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const k = 255 / Math.max(1e-6, hi - lo);
    for (let i = 0; i < field.length; i++) out[i * 4 + c] = Math.round((field[i]! - lo) * k);
  }
  return out;
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

export function createSkyNoiseTexture(size = SKY_NOISE_SIZE, seed = 7331): THREE.DataTexture {
  const tex = new THREE.DataTexture(createSkyNoiseData(size, seed), size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'SkyNoise';
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
