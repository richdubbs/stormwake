/**
 * The tileable 3D noise volume behind every world-space variation (macro tone, moss colonies, paint
 * chips, wet edge, weathering).
 *
 * It must be 3D. Folding a 3D position into a 2D noise lookup is rank-deficient for one wall heading,
 * whatever the projection: a cliff facing that way collapses its variation into diagonal stripes.
 * Sampling this volume through a fixed rotation also keeps lattice planes off walls and floors, so a
 * flat face does not show the volume's own period.
 *
 * Built on the CPU (a few tens of milliseconds, shared by all libraries) because it has to work on
 * both backends. three r187 does not mip 3D textures, so callers fade lookups out analytically.
 */
import { Data3DTexture, LinearFilter, NoColorSpace, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three/webgpu';
import { createRng } from '../../core/math';

export const VOLUME_SIZE = 64;
/** Mean and standard deviation of every channel; shader thresholds are tuned against these. */
export const VOLUME_MEAN = 0.5;
export const VOLUME_SD = 0.15;

/** Lattice cells per tile and amplitude for each octave, per channel. */
const CHANNELS: readonly (readonly (readonly [number, number])[])[] = [
  [[4, 1], [8, 0.55], [16, 0.3]], // R: soft
  [[4, 1], [8, 0.55], [16, 0.3]], // G: soft, independent
  [[8, 1], [16, 0.5]], // B: medium
  [[16, 1], [32, 0.45]], // A: fine
];

/** Adds one octave of periodic value noise, interpolating one axis at a time. */
function addOctave(out: Float32Array, cells: number, amplitude: number, random: () => number): void {
  const n = VOLUME_SIZE;
  const lattice = new Float32Array(cells * cells * cells);
  for (let i = 0; i < lattice.length; i++) lattice[i] = random();
  const lo = new Int32Array(n);
  const hi = new Int32Array(n);
  const t = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) * cells) / n;
    const c = Math.floor(x);
    const f = x - c;
    lo[i] = c % cells;
    hi[i] = (c + 1) % cells;
    t[i] = f * f * f * (f * (f * 6 - 15) + 10);
  }
  const alongX = new Float32Array(n * cells * cells);
  for (let k = 0; k < cells; k++) {
    for (let j = 0; j < cells; j++) {
      const row = (k * cells + j) * cells;
      for (let x = 0; x < n; x++) {
        const a = lattice[row + lo[x]];
        alongX[(k * cells + j) * n + x] = a + (lattice[row + hi[x]] - a) * t[x];
      }
    }
  }
  const alongXY = new Float32Array(n * n * cells);
  for (let k = 0; k < cells; k++) {
    for (let y = 0; y < n; y++) {
      const a0 = (k * cells + lo[y]) * n;
      const a1 = (k * cells + hi[y]) * n;
      for (let x = 0; x < n; x++) {
        const a = alongX[a0 + x];
        alongXY[(k * n + y) * n + x] = a + (alongX[a1 + x] - a) * t[y];
      }
    }
  }
  const slice = n * n;
  for (let z = 0; z < n; z++) {
    const a0 = lo[z] * slice;
    const a1 = hi[z] * slice;
    const base = z * slice;
    const w = t[z];
    for (let i = 0; i < slice; i++) {
      const a = alongXY[a0 + i];
      out[base + i] += (a + (alongXY[a1 + i] - a) * w) * amplitude;
    }
  }
}

let cached: Uint8Array<ArrayBuffer> | null = null;

/** RGBA8 voxels, x fastest. Deterministic. */
export function noiseVolumeData(): Uint8Array<ArrayBuffer> {
  if (cached) return cached;
  const count = VOLUME_SIZE ** 3;
  const out = new Uint8Array(count * 4);
  const random = createRng(0x5f0a9e);
  const channel = new Float32Array(count);
  CHANNELS.forEach((octaves, c) => {
    channel.fill(0);
    for (const [cells, amplitude] of octaves) addOctave(channel, cells, amplitude, random);
    let sum = 0;
    let squares = 0;
    for (let i = 0; i < count; i++) {
      sum += channel[i];
      squares += channel[i] * channel[i];
    }
    const mean = sum / count;
    const scale = VOLUME_SD / Math.sqrt(Math.max(squares / count - mean * mean, 1e-9));
    for (let i = 0; i < count; i++) {
      const v = VOLUME_MEAN + (channel[i] - mean) * scale;
      out[i * 4 + c] = Math.round(Math.min(Math.max(v, 0), 1) * 255);
    }
  });
  cached = out;
  return out;
}

export function createNoiseVolume(): Data3DTexture {
  const texture = new Data3DTexture(noiseVolumeData(), VOLUME_SIZE, VOLUME_SIZE, VOLUME_SIZE);
  texture.name = 'forgeNoiseVolume';
  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.colorSpace = NoColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.wrapR = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
