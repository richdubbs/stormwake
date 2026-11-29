/**
 * Loosely typed access to TSL. The published @types/three signatures for node graphs are too
 * narrow for long hand-written graphs (swizzles, int/uint mixing), so the water shaders use these
 * aliases. Every name is checked at runtime by the dev page (a missing export throws on import).
 */
import * as TSLTyped from 'three/tsl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Node = any;

const T = TSLTyped as unknown as Record<string, Node>;

function pick(name: string): Node {
  const v = T[name];
  if (v === undefined) throw new Error(`water/tsl: three/tsl has no export "${name}"`);
  return v;
}

export const Fn = pick('Fn');
export const If = pick('If');
export const Loop = pick('Loop');

export const float = pick('float');
export const int = pick('int');
export const uint = pick('uint');
export const vec2 = pick('vec2');
export const vec3 = pick('vec3');
export const vec4 = pick('vec4');
export const uvec2 = pick('uvec2');

export const uniform = pick('uniform');
export const uniformArray = pick('uniformArray');
export const attribute = pick('attribute');
export const property = pick('property');
export const varyingProperty = pick('varyingProperty');

export const instanceIndex = pick('instanceIndex');
export const localId = pick('localId');
export const workgroupId = pick('workgroupId');
export const workgroupArray = pick('workgroupArray');
export const workgroupBarrier = pick('workgroupBarrier');
export const storage = pick('storage');
export const textureStore = pick('textureStore');
export const texture = pick('texture');
export const pmremTexture = pick('pmremTexture');

export const abs = pick('abs');
export const sin = pick('sin');
export const cos = pick('cos');
export const exp = pick('exp');
export const log2 = pick('log2');
export const pow = pick('pow');
export const sqrt = pick('sqrt');
export const min = pick('min');
export const max = pick('max');
export const clamp = pick('clamp');
export const saturate = pick('saturate');
export const mix = pick('mix');
export const smoothstep = pick('smoothstep');
export const fract = pick('fract');
export const floor = pick('floor');
export const dot = pick('dot');
export const length = pick('length');
export const normalize = pick('normalize');
export const reflect = pick('reflect');
export const select = pick('select');
export const sign = pick('sign');
export const fwidth = pick('fwidth');

export const screenUV = pick('screenUV');
export const frontFacing = pick('frontFacing');
export const positionLocal = pick('positionLocal');
export const positionWorld = pick('positionWorld');
export const positionView = pick('positionView');
export const cameraPosition = pick('cameraPosition');
export const cameraViewMatrix = pick('cameraViewMatrix');
export const cameraNear = pick('cameraNear');
export const cameraFar = pick('cameraFar');
export const viewportTexture = pick('viewportTexture');
export const viewportDepthTexture = pick('viewportDepthTexture');
export const perspectiveDepthToViewZ = pick('perspectiveDepthToViewZ');
export const logarithmicDepthToViewZ = pick('logarithmicDepthToViewZ');

export const emissive = pick('emissive');
export const roughness = pick('roughness');
export const metalness = pick('metalness');
