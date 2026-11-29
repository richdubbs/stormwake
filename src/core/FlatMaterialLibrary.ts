/**
 * Flat-colour stand-in for the procedural PBR forge. Lets scenery be built and tested
 * (including headless in Node) before src/rendering exists.
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind, MaterialLibrary } from './contracts';

const LOOK: Record<MaterialKind, [string, number, number]> = {
  limestone: ['#d8c9a3', 0.85, 0], marble: ['#e9e4d8', 0.35, 0], mosaic: ['#8fb9b0', 0.5, 0],
  sand: ['#d9c38f', 0.95, 0], rock: ['#8a7a66', 0.9, 0], mossRock: ['#5f6b48', 0.9, 0],
  concrete: ['#7d8288', 0.8, 0], darkConcrete: ['#3f464e', 0.7, 0], rustSteel: ['#7a4a2f', 0.6, 0.7],
  paintedSteel: ['#4d5b66', 0.5, 0.6], hazard: ['#e0a91b', 0.6, 0.2], timber: ['#8a6139', 0.8, 0],
  plaster: ['#f2ece0', 0.9, 0], terracotta: ['#b5603a', 0.85, 0], bronze: ['#6e7a52', 0.45, 0.85],
  brass: ['#b08d3f', 0.35, 0.9], foliage: ['#3f6b35', 0.9, 0], canvasCyan: ['#17c4e0', 0.8, 0],
  canvasGold: ['#e6b422', 0.8, 0], yachtWhite: ['#f4f6f8', 0.25, 0.1], carbon: ['#17191d', 0.4, 0.3],
  titanium: ['#8d949e', 0.35, 0.95], rubber: ['#15161a', 0.95, 0], glass: ['#2b3f4a', 0.08, 0.6],
};

export function createFlatMaterialLibrary(): MaterialLibrary {
  const cache = new Map<string, THREE.Material>();
  const standard = (kind: MaterialKind): THREE.Material => {
    let m = cache.get(kind);
    if (!m) {
      const [color, roughness, metalness] = LOOK[kind];
      m = new THREE.MeshStandardNodeMaterial({ color, roughness, metalness });
      cache.set(kind, m);
    }
    return m;
  };
  return {
    ready: Promise.resolve(),
    surface: standard,
    terrain: standard,
    emissive(color, intensity) {
      const key = `e:${color}:${intensity}`;
      let m = cache.get(key);
      if (!m) {
        const mat = new THREE.MeshStandardNodeMaterial({ color: '#000000', roughness: 0.5 });
        mat.emissive = new THREE.Color(color);
        mat.emissiveIntensity = intensity;
        cache.set(key, (m = mat));
      }
      return m;
    },
    update() {},
    setCaustics() {},
    dispose() {
      for (const m of cache.values()) m.dispose();
      cache.clear();
    },
  };
}
