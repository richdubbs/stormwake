/**
 * What a material graph can sample: the baked sets, the utility array and the 3D noise volume, with
 * the projection rules for the two shared textures.
 */
import { dot, float, int, mix, smoothstep, texture, texture3D, vec3, vec4 } from 'three/tsl';
import type { Data3DTexture, Texture } from 'three/webgpu';
import type { ForgedSet } from './generator';
import type { SetName } from './sets';
import { UTILITY_LAYERS } from './sets';
import type { F, V2, V3, V4 } from './noise';
import { VOLUME_SIZE } from './volume';

export interface SetLookup {
  (name: SetName): ForgedSet;
  /** Array texture, layers listed in UTILITY_LAYERS. */
  readonly utility: Texture;
  readonly volume: Data3DTexture;
  /** Typical linear luminance of a set's albedo, for using it as a neutral multiplier. */
  meanLuminance(name: SetName): number;
}

/** Anything with a position in metres and the size of a pixel there, in metres. */
export interface NoiseSpace {
  position: V3;
  footprint: F;
}

export function utilitySample(sets: SetLookup, layer: keyof typeof UTILITY_LAYERS, uv: V2): V4 {
  return texture(sets.utility, uv).depth(int(UTILITY_LAYERS[layer])) as unknown as V4;
}

function sampleVolume(sets: SetLookup, coord: V3, space: NoiseSpace, metres: number): V4 {
  const value = texture3D(sets.volume, coord) as unknown as V4;
  // No mips on 3D textures: settle to the mean before a pixel spans several texels.
  const texelsPerPixel = space.footprint.mul(VOLUME_SIZE / metres);
  return mix(value, vec4(0.5), smoothstep(1.4, 4.0, texelsPerPixel)) as unknown as V4;
}

type Offset = readonly [number, number, number];

// A fixed rotation (ZYX, 31 / 47 / 19 degrees) that lines no lattice plane up with a wall or floor.
const ROTATION: readonly Offset[] = [
  [0.644852, -0.205547, 0.736149],
  [0.387658, 0.919145, -0.082929],
  [-0.658668, 0.336022, 0.673335],
];

/**
 * Isotropic world-space noise: R and G soft, B medium, A fine, each mean 0.5, sd 0.15.
 * `metres` is the period of the volume; soft features are about a quarter to a sixteenth of it.
 */
export function worldNoise(sets: SetLookup, space: NoiseSpace, metres: number, offset: Offset = [0, 0, 0]): V4 {
  const p = space.position;
  const row = (r: Offset): F => dot(p, vec3(r[0], r[1], r[2])) as unknown as F;
  const coord = vec3(row(ROTATION[0]), row(ROTATION[1]), row(ROTATION[2])).div(metres)
    .add(vec3(offset[0], offset[1], offset[2])) as unknown as V3;
  return sampleVolume(sets, coord, space, metres);
}

/**
 * Noise stretched `stretch` times along world up: water streaks and run-off stains. Only turned about
 * the vertical, so streaks stay plumb.
 */
export function streakNoise(
  sets: SetLookup, space: NoiseSpace, metres: number, stretch: number, offset: Offset = [0, 0, 0],
): V4 {
  const p = space.position;
  const c = 0.8509;
  const s = 0.5253;
  const coord = vec3(
    p.x.mul(c).add(p.z.mul(s)),
    p.y.div(float(stretch)),
    p.z.mul(c).sub(p.x.mul(s)),
  ).div(metres).add(vec3(offset[0], offset[1], offset[2])) as unknown as V3;
  return sampleVolume(sets, coord, space, metres);
}

/** The volume sampled at an arbitrary coordinate (in tiles), for hand-shaped variation. */
export function volumeAt(sets: SetLookup, coord: V3): V4 {
  return texture3D(sets.volume, coord) as unknown as V4;
}
