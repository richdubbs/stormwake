/**
 * Headless helpers for the water tests: a WebGPURenderer that is never initialised, and three's own WGSL / GLSL
 * node builders run on it. This catches a broken graph and counts bindings; it is NOT a GPU compile.
 */
import { vi } from 'vitest';
import * as THREE from 'three/webgpu';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Any = any;

export function stubRenderer(webgl = false): Any {
  const canvas = {
    style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {},
  };
  const renderer: Any = new THREE.WebGPURenderer({ canvas: canvas as Any, forceWebGL: webgl });
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => false;
  renderer.backend.compatibilityMode = false;
  renderer.backend.extensions = { has: () => false, get: () => null };
  renderer.backend.gl = { getParameter: () => 16 };
  renderer._bindings = { getSharedBindGroup: (g: Any) => g };
  renderer.backend.utils = renderer.backend.utils ?? {};
  renderer.backend.utils.getTextureSampleData = () => ({ samples: 1, primarySamples: 1, isMSAA: false });
  renderer.backend.utils.getPreferredCanvasFormat = () => 'bgra8unorm';
  const target = new THREE.RenderTarget(1280, 720, { samples: 0 });
  renderer.getRenderTarget = () => target;
  renderer.backend.device = { features: new Set(), limits: { maxUniformBufferBindingSize: 65536 } };
  renderer.backend.hasFeature = () => false;
  return renderer;
}

export interface Built { vertex: string; fragment: string; problems: string[] }

export function buildShaders(mesh: THREE.Mesh, renderer: Any): Built {
  const problems: string[] = [];
  const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
  const spies = [vi.spyOn(console, 'error').mockImplementation(collect),
    vi.spyOn(console, 'warn').mockImplementation(collect)];
  const pmrem = (THREE as Any).PMREMNode.prototype;
  const originalPmrem = pmrem.updateBefore;
  pmrem.updateBefore = function () {};
  try {
    const webgl = renderer.backend.isWebGPUBackend !== true;
    const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
    const builder = new Builder(mesh, renderer);
    builder.scene = new THREE.Scene();
    builder.camera = new THREE.PerspectiveCamera();
    builder.material = mesh.material;
    builder.fogNode = null;
    builder.environmentNode = null;
    builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
    renderer._currentRenderContext = builder.renderContext;
    builder.build();
    return { vertex: builder.vertexShader, fragment: builder.fragmentShader, problems };
  } finally {
    pmrem.updateBefore = originalPmrem;
    for (const spy of spies) spy.mockRestore();
  }
}

/** WGSL declarations per stage. */
export function bindings(code: string): { uniformBuffers: number; textures: number; samplers: number } {
  const count = (pattern: RegExp): number => (code.match(pattern) ?? []).length;
  return {
    uniformBuffers: count(/var<uniform>/g),
    textures: count(/var\s+\w+\s*:\s*texture_(?!storage)/g),
    samplers: count(/var\s+\w+\s*:\s*sampler/g),
  };
}

export function waterMesh(group: THREE.Group, name: 'water.ribbon0' | 'water.horizon'): THREE.Mesh {
  return group.children.find((c) => c.name === name) as THREE.Mesh;
}

/**
 * Fingerprint of a shader with long computed literals (FFT slope variances, most coverage-mask frames) taken out:
 * any literal with nine or more digits becomes '#'. Short authored constants and every statement remain.
 */
export function fingerprint(code: string): string {
  const text = code.replace(/-?\d+\.\d+(e-?\d+)?/g, (n) => (n.replace(/\D/g, '').length >= 9 ? '#' : n));
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length}:${hash.toString(16).padStart(8, '0')}`;
}
