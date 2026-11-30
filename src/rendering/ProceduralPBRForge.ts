/**
 * Boot-time procedural PBR forge (spec 4.5): bakes every texture on the GPU and hands out shared,
 * cached node materials for all MaterialKinds.
 *
 * Usage:
 *   const materials = createForgeMaterialLibrary(renderer, quality); // renderer initialised or not
 *   await materials.ready;   // forge materials are blank until this resolves
 *   mesh.material = materials.surface('marble');
 *   cliff.material = materials.terrain('limestone');  // geometry needs the aWaterY attribute
 *   // each frame, before rendering:
 *   materials.update(time, sunDirection);
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind, MaterialLibrary } from '../core/contracts';
import type { QualityPreset } from '../core/types';
import { createTerrainMaterial } from './TriplanarTerrainMat';
import { bakeSets, createForgeTargets, type ForgeTimings, type ForgedSet } from './forge/generator';
import type { SetLookup } from './forge/resources';
import { createSurfaceMaterial } from './forge/surfaceMaterial';
import { SETS, type SetName } from './forge/sets';
import { createForgeUniforms, type ForgeUniforms } from './forge/uniforms';
import { createNoiseVolume } from './forge/volume';

export interface ForgeMaterialLibrary extends MaterialLibrary {
  readonly quality: QualityPreset;
  /** Filled in when `ready` resolves. */
  readonly timings: ForgeTimings | null;
  /** The baked texture sets, for tools and for other modules that want to reuse a map. */
  textureSet(name: SetName): ForgedSet;
  /** Array texture of utility layers (see UTILITY_LAYERS) and the tileable 3D noise volume. */
  readonly utilityTexture: THREE.Texture;
  readonly noiseVolume: THREE.Data3DTexture;
  /** Live shader uniforms driven by update() and setCaustics(). Read-only for callers. */
  readonly uniforms: ForgeUniforms;
}

export function createForgeMaterialLibrary(renderer: THREE.WebGPURenderer, quality: QualityPreset): ForgeMaterialLibrary {
  const targets = createForgeTargets(quality);
  const volume = createNoiseVolume();
  const uniforms = createForgeUniforms();
  const surfaces = new Map<MaterialKind, THREE.Material>();
  const terrains = new Map<MaterialKind, THREE.Material>();
  const emissives = new Map<string, THREE.Material>();
  const scratchColor = new THREE.Color();
  let disposed = false;
  let baking = true;
  let timings: ForgeTimings | null = null;

  const textureSet = (name: SetName): ForgedSet => {
    const s = targets.sets.get(name);
    if (!s) throw new Error(`forge: unknown texture set "${name}"`);
    return s;
  };
  const resources: SetLookup = Object.assign((name: SetName) => textureSet(name), {
    utility: targets.utility.texture,
    volume,
    meanLuminance: (name: SetName) => SETS[name].meanLuminance,
  });

  const releaseTargets = () => {
    for (const s of targets.sets.values()) s.target.dispose();
    targets.utility.dispose();
    volume.dispose();
  };

  const ready = (async () => {
    await renderer.init();
    if (disposed) return;
    timings = await bakeSets(renderer, targets, () => disposed);
  })().finally(() => {
    baking = false;
    if (disposed) releaseTargets();
  });

  const alive = () => {
    if (disposed) throw new Error('forge: material library used after dispose()');
  };

  const cached = (map: Map<MaterialKind, THREE.Material>, kind: MaterialKind, make: () => THREE.Material) => {
    alive();
    let m = map.get(kind);
    if (!m) map.set(kind, (m = make()));
    return m;
  };

  return {
    ready,
    quality,
    uniforms,
    get timings() {
      return timings;
    },
    textureSet,
    utilityTexture: targets.utility.texture,
    noiseVolume: volume,
    surface(kind) {
      return cached(surfaces, kind, () => createSurfaceMaterial(kind, resources));
    },
    terrain(kind) {
      return cached(terrains, kind, () => createTerrainMaterial(kind, resources, uniforms));
    },
    emissive(color, intensity) {
      alive();
      scratchColor.set(color);
      const key = `${scratchColor.getHexString()}:${intensity}`;
      let m = emissives.get(key);
      if (!m) {
        const mat = new THREE.MeshStandardNodeMaterial({ color: 0x050505, roughness: 0.55, metalness: 0 });
        mat.name = `forge:emissive:${key}`;
        mat.emissive.set(color);
        mat.emissiveIntensity = intensity;
        emissives.set(key, (m = mat));
      }
      return m;
    },
    update(time, sunDirection) {
      uniforms.time.value = time;
      const len = sunDirection.length();
      if (len > 1e-6) uniforms.sunDirection.value.copy(sunDirection).divideScalar(len);
    },
    setCaustics(strength, maxDepth) {
      uniforms.causticStrength.value = Math.max(0, strength);
      uniforms.causticMaxDepth.value = Math.max(0.01, maxDepth);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const map of [surfaces, terrains] as const) {
        for (const m of map.values()) m.dispose();
        map.clear();
      }
      for (const m of emissives.values()) m.dispose();
      emissives.clear();
      // While a bake is in flight its targets are still bound; `ready` releases them when it settles.
      if (!baking) releaseTargets();
    },
  };
}
