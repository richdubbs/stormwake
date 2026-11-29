/**
 * PLACEHOLDER FxLibrary (plain translucent meshes) so the runtime, harness and sector modules can run
 * before the real TSL effects exist. The fx agent REPLACES this file's contents with the real library.
 */
import * as THREE from 'three/webgpu';
import type { FxLibrary } from './fx';
import type { QualityScale } from './types';

export function createFxLibrary(_q: QualityScale): FxLibrary {
  const owned: THREE.Material[] = [];
  const basic = (color: string, opacity: number, additive = false): THREE.MeshBasicNodeMaterial => {
    const m = new THREE.MeshBasicNodeMaterial({
      color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    owned.push(m);
    return m;
  };
  return {
    waterfall(o) {
      const g = new THREE.PlaneGeometry(o.width, o.height);
      g.translate(0, -o.height / 2, 0);
      return new THREE.Mesh(g, basic(o.tint ?? '#d8fbff', o.opacity ?? 0.7));
    },
    beam(o) {
      const g = new THREE.CylinderGeometry(o.radiusTop, o.radiusBottom, o.height, 16, 1, true);
      g.translate(0, o.height / 2, 0);
      return new THREE.Mesh(g, basic(o.color, 0.18 * o.intensity, true));
    },
    flame(o) {
      const g = new THREE.ConeGeometry(o.width / 2, o.height, 8, 1, true);
      g.translate(0, o.height / 2, 0);
      return new THREE.Mesh(g, basic(o.color ?? '#ff7a1a', 0.7, true));
    },
    cloth(o) {
      const g = new THREE.PlaneGeometry(o.width, o.height);
      g.translate(0, -o.height / 2, 0);
      return new THREE.Mesh(g, basic(o.colorA, 1));
    },
    mist(o) {
      const g = new THREE.CylinderGeometry(o.radius, o.radius * 1.2, o.height, 12, 1, true);
      g.translate(0, o.height / 2, 0);
      return new THREE.Mesh(g, basic(o.tint ?? '#ffffff', 0.15 * (o.density ?? 1)));
    },
    pulseStrip(color) { return basic(color, 1, true); },
    rainbow() { return basic('#ffd0ff', 0.2, true); },
    update() {},
    dispose() { for (const m of owned) m.dispose(); owned.length = 0; },
  };
}
