/**
 * Headless checks for the materials package. Nothing here touches a GPU: baking and shading are
 * verified in dev/materials.html on real WebGPU.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../src/core/contracts';
import type { QualityPreset } from '../src/core/types';
import { createForgeMaterialLibrary } from '../src/rendering/ProceduralPBRForge';
import { KINDS, MATERIAL_KINDS } from '../src/rendering/forge/kinds';
import {
  COMPILE_ORDER, SETS, SET_NAMES, UTILITY_LAYERS, UTILITY_LAYER_COUNT, UTILITY_PASSES, anisotropyFor,
  estimateTextureBytes, textureSizeFor, utilitySizeFor,
} from '../src/rendering/forge/sets';
import { VOLUME_MEAN, VOLUME_SD, VOLUME_SIZE, noiseVolumeData } from '../src/rendering/forge/volume';

// The compiler rejects this table if contracts.ts gains or loses a MaterialKind.
const CONTRACT_KINDS: Record<MaterialKind, true> = {
  limestone: true, marble: true, mosaic: true, sand: true, rock: true, mossRock: true, concrete: true,
  darkConcrete: true, rustSteel: true, paintedSteel: true, hazard: true, timber: true, plaster: true,
  terracotta: true, bronze: true, brass: true, foliage: true, canvasCyan: true, canvasGold: true,
  yachtWhite: true, carbon: true, titanium: true, rubber: true, glass: true,
};
const ALL = Object.keys(CONTRACT_KINDS) as MaterialKind[];
const QUALITIES: QualityPreset[] = ['low', 'medium', 'high', 'ultra'];

/** A renderer whose init() resolves, so a library disposed straight away never starts baking. */
const stubRenderer = (): THREE.WebGPURenderer => ({ init: async () => {} }) as unknown as THREE.WebGPURenderer;
/** A renderer that never initialises: materials can be built and inspected without a bake. */
const idleRenderer = (): THREE.WebGPURenderer =>
  ({ init: () => new Promise<void>(() => {}) }) as unknown as THREE.WebGPURenderer;

/** Names of the vertex attributes referenced anywhere in a material's node slots. */
function attributesUsed(material: THREE.Material): Set<string> {
  const found = new Set<string>();
  const m = material as THREE.MeshStandardNodeMaterial;
  for (const slot of [m.colorNode, m.roughnessNode, m.metalnessNode, m.aoNode, m.normalNode]) {
    slot?.traverse((node) => {
      const attr = node as unknown as { type: string; _attributeName?: string };
      if (attr.type === 'AttributeNode' && attr._attributeName) found.add(attr._attributeName);
    });
  }
  return found;
}

describe('forge tables', () => {
  it('covers exactly the MaterialKinds in the contract', () => {
    expect([...MATERIAL_KINDS].sort()).toEqual([...ALL].sort());
  });

  it('only references texture sets that exist', () => {
    for (const kind of ALL) {
      const def = KINDS[kind];
      for (const name of [def.sides, def.top]) {
        if (name) expect(SET_NAMES, `${kind} -> ${name}`).toContain(name);
      }
    }
  });

  it('builds every set and utility pass exactly once', () => {
    expect([...COMPILE_ORDER].sort()).toEqual([...SET_NAMES, ...Object.keys(UTILITY_PASSES)].sort());
  });

  it('fills every utility array layer exactly once', () => {
    const filled = Object.values(UTILITY_PASSES).flatMap((p) => (p.b === undefined ? [p.a] : [p.a, p.b]));
    expect(filled.sort()).toEqual(Array.from({ length: UTILITY_LAYER_COUNT }, (_, i) => i));
    expect(Object.values(UTILITY_LAYERS).sort()).toEqual(filled);
  });

  it('scales texture sizes with quality using power-of-two sizes', () => {
    for (const name of SET_NAMES) {
      const sizes = QUALITIES.map((q) => textureSizeFor(name, q));
      for (let i = 0; i < sizes.length; i++) {
        expect(Number.isInteger(Math.log2(sizes[i]))).toBe(true);
        if (i > 0) expect(sizes[i]).toBeGreaterThanOrEqual(sizes[i - 1]);
      }
    }
    const bytes = QUALITIES.map(estimateTextureBytes);
    for (let i = 1; i < bytes.length; i++) expect(bytes[i]).toBeGreaterThan(bytes[i - 1]);
    expect(estimateTextureBytes('high')).toBeLessThan(160 * 1024 * 1024);
    expect(anisotropyFor('ultra')).toBeGreaterThan(anisotropyFor('low'));
  });

  it('gives HIGH QUALITY (extreme) exactly the ultra texture sizes and filtering', () => {
    for (const name of SET_NAMES) expect(textureSizeFor(name, 'extreme'), name).toBe(textureSizeFor(name, 'ultra'));
    expect(utilitySizeFor('extreme')).toBe(utilitySizeFor('ultra'));
    expect(anisotropyFor('extreme')).toBe(anisotropyFor('ultra'));
    expect(estimateTextureBytes('extreme')).toBe(estimateTextureBytes('ultra'));
  });

  it('keeps weathering and macro relief settings in range', () => {
    for (const kind of ALL) {
      const def = KINDS[kind];
      for (const stain of [def.weather?.streak, def.weather?.pale, def.weather?.field, def.weather?.wash]) {
        if (!stain) continue;
        for (const channel of stain.slice(0, 3)) {
          expect(channel, kind).toBeGreaterThanOrEqual(0);
          expect(channel, kind).toBeLessThanOrEqual(2);
        }
        expect(stain[3], kind).toBeGreaterThan(0);
        expect(stain[3], kind).toBeLessThanOrEqual(1);
      }
      if (def.relief) {
        expect(def.sides, kind).not.toBeNull();
        // A whole multiple would line the enlarged copy up with the base tile again.
        expect(Number.isInteger(def.relief.scale), kind).toBe(false);
      }
      if (def.ashlar) expect(def.sides, kind).toBe('marble');
    }
    for (const name of SET_NAMES) {
      expect(SETS[name].meanLuminance, name).toBeGreaterThan(0);
      expect(SETS[name].meanLuminance, name).toBeLessThan(1);
    }
  });

  it('can still wrap the compile slices that leak the bake target in this three build', () => {
    // generator.ts falls back to a weaker restore if these vanish; a three upgrade must notice.
    const proto = THREE.WebGPURenderer.prototype as unknown as Record<string, unknown>;
    let owner: object | null;
    for (const hook of ['_beginPreCompile', '_finishPreCompile']) {
      owner = proto;
      while (owner && !Object.prototype.hasOwnProperty.call(owner, hook)) owner = Object.getPrototypeOf(owner);
      expect(owner, hook).not.toBeNull();
    }
  });

  it('gives surface sets physically sensible tile and relief sizes', () => {
    for (const name of SET_NAMES) {
      const def = SETS[name];
      expect(def.tile).toBeGreaterThan(0);
      expect(def.relief).toBeGreaterThan(0);
      expect(def.relief / def.tile).toBeLessThan(0.1);
    }
  });
});

describe('noise volume', () => {
  const data = noiseVolumeData();
  const n = VOLUME_SIZE;
  const at = (x: number, y: number, z: number, c: number) => data[((z * n + y) * n + x) * 4 + c] / 255;

  it('gives every channel the statistics the shader thresholds are tuned for', () => {
    expect(data.length).toBe(n ** 3 * 4);
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      let squares = 0;
      for (let i = c; i < data.length; i += 4) {
        sum += data[i] / 255;
        squares += (data[i] / 255) ** 2;
      }
      const mean = sum / n ** 3;
      expect(mean).toBeCloseTo(VOLUME_MEAN, 2);
      expect(Math.sqrt(squares / n ** 3 - mean * mean)).toBeCloseTo(VOLUME_SD, 2);
    }
  });

  it('wraps without a seam on all three axes', () => {
    for (let c = 0; c < 4; c++) {
      for (let axis = 0; axis < 3; axis++) {
        // Mean step between neighbouring planes; plane 0 against the last plane is the wrap.
        const steps = Array.from({ length: n }, (_, p) => {
          const q = (p + n - 1) % n;
          let sum = 0;
          for (let a = 0; a < n; a++) {
            for (let b = 0; b < n; b++) {
              const here = axis === 0 ? at(p, a, b, c) : axis === 1 ? at(a, p, b, c) : at(a, b, p, c);
              const there = axis === 0 ? at(q, a, b, c) : axis === 1 ? at(a, q, b, c) : at(a, b, q, c);
              sum += Math.abs(here - there);
            }
          }
          return sum / (n * n);
        });
        expect(steps[0], `channel ${c} axis ${axis}`).toBeLessThanOrEqual(Math.max(...steps.slice(1)) * 1.02);
      }
    }
  });

  it('has independent soft channels', () => {
    let cov = 0;
    for (let i = 0; i < data.length; i += 4) cov += (data[i] / 255 - 0.5) * (data[i + 1] / 255 - 0.5);
    expect(Math.abs(cov / n ** 3 / VOLUME_SD ** 2)).toBeLessThan(0.2);
  });
});

describe('forge material library', () => {
  it('builds cached surface and terrain materials for every kind', () => {
    const lib = createForgeMaterialLibrary(idleRenderer(), 'low');
    for (const kind of ALL) {
      const surface = lib.surface(kind);
      const terrain = lib.terrain(kind);
      expect(surface).toBe(lib.surface(kind));
      expect(terrain).toBe(lib.terrain(kind));
      expect(terrain).not.toBe(surface);
      expect((surface as THREE.MeshStandardNodeMaterial).isMeshStandardNodeMaterial).toBe(true);
    }
    lib.dispose();
  });

  it('reads aWaterY in terrain materials and never in prop materials', () => {
    const lib = createForgeMaterialLibrary(idleRenderer(), 'low');
    expect(attributesUsed(lib.terrain('limestone'))).toContain('aWaterY');
    expect(attributesUsed(lib.surface('limestone'))).not.toContain('aWaterY');
    lib.dispose();
  });

  it('makes foliage and canvas double sided and nothing else', () => {
    const lib = createForgeMaterialLibrary(idleRenderer(), 'low');
    const doubled = ALL.filter((k) => lib.surface(k).side === THREE.DoubleSide).sort();
    expect(doubled).toEqual(['canvasCyan', 'canvasGold', 'foliage']);
    lib.dispose();
  });

  it('caches emissive materials by colour value and intensity', () => {
    const lib = createForgeMaterialLibrary(idleRenderer(), 'low');
    const a = lib.emissive('#FF9B26', 4) as THREE.MeshStandardNodeMaterial;
    expect(lib.emissive('#ff9b26', 4)).toBe(a);
    expect(lib.emissive('#ff9b26', 5)).not.toBe(a);
    expect(lib.emissive('#00f0ff', 4)).not.toBe(a);
    expect(a.emissiveIntensity).toBe(4);
    expect(a.emissive.getHexString()).toBe('ff9b26');
    lib.dispose();
  });

  it('drives uniforms from update() and setCaustics() without keeping references', () => {
    const lib = createForgeMaterialLibrary(idleRenderer(), 'low');
    const sun = new THREE.Vector3(0, 10, 10);
    lib.update(12.5, sun);
    sun.set(1, 0, 0);
    expect(lib.uniforms.time.value).toBe(12.5);
    expect(lib.uniforms.sunDirection.value.length()).toBeCloseTo(1, 6);
    expect(lib.uniforms.sunDirection.value.y).toBeCloseTo(Math.SQRT1_2, 6);
    lib.update(13, new THREE.Vector3(0, 0, 0)); // a zero vector must not produce NaN
    expect(Number.isFinite(lib.uniforms.sunDirection.value.y)).toBe(true);
    lib.setCaustics(0.4, 9);
    expect(lib.uniforms.causticStrength.value).toBe(0.4);
    expect(lib.uniforms.causticMaxDepth.value).toBe(9);
    lib.setCaustics(-1, 0);
    expect(lib.uniforms.causticStrength.value).toBe(0);
    expect(lib.uniforms.causticMaxDepth.value).toBeGreaterThan(0);
    lib.dispose();
  });

  it('keeps independent libraries independent', () => {
    const a = createForgeMaterialLibrary(idleRenderer(), 'low');
    const b = createForgeMaterialLibrary(idleRenderer(), 'low');
    expect(a.surface('marble')).not.toBe(b.surface('marble'));
    a.setCaustics(0.1, 3);
    expect(b.uniforms.causticStrength.value).toBe(1);
    a.dispose();
    b.dispose();
  });

  it('disposes materials and render targets, once, and refuses use afterwards', async () => {
    const lib = createForgeMaterialLibrary(stubRenderer(), 'low');
    let materials = 0;
    let targets = 0;
    for (const m of [lib.surface('marble'), lib.terrain('sand'), lib.emissive('#ffffff', 1)]) {
      m.addEventListener('dispose', () => materials++);
    }
    for (const name of SET_NAMES) lib.textureSet(name).target.addEventListener('dispose', () => targets++);
    const utility = (lib.utilityTexture as THREE.Texture & { renderTarget: THREE.RenderTarget }).renderTarget;
    utility.addEventListener('dispose', () => targets++);
    let volumes = 0;
    lib.noiseVolume.addEventListener('dispose', () => volumes++);
    lib.dispose();
    lib.dispose();
    await lib.ready;
    expect(materials).toBe(3);
    expect(targets).toBe(SET_NAMES.length + 1);
    expect(volumes).toBe(1);
    expect(() => lib.surface('marble')).toThrow();
    expect(() => lib.terrain('sand')).toThrow();
    expect(() => lib.emissive('#ffffff', 1)).toThrow();
  });

  it('configures baked textures for tiling, mipmaps and anisotropy', () => {
    const lib = createForgeMaterialLibrary(idleRenderer(), 'high');
    for (const name of SET_NAMES) {
      const set = lib.textureSet(name);
      expect(set.albedo.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(set.packed.colorSpace).toBe(THREE.NoColorSpace);
      for (const t of [set.albedo, set.packed]) {
        expect(t.wrapS).toBe(THREE.RepeatWrapping);
        expect(t.wrapT).toBe(THREE.RepeatWrapping);
        expect(t.generateMipmaps).toBe(true);
        expect(t.minFilter).toBe(THREE.LinearMipmapLinearFilter);
        expect(t.anisotropy).toBe(anisotropyFor('high'));
      }
    }
    lib.dispose();
  });
});
