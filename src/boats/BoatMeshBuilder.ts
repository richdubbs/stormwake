/** PLACEHOLDER: replaced by the real parametric builder. Keeps the public signature stable for dev tooling. */
import * as THREE from 'three/webgpu';
import type { BoatSpec } from '../core/types';
import type { BoatVisualFrame, BoatVisualOptions, IBoatVisual } from '../core/contracts';

export function createBoatVisual(spec: BoatSpec, _opts: BoatVisualOptions): IBoatVisual {
  const root = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(spec.beam, 0.6, spec.length),
    new THREE.MeshStandardNodeMaterial({ color: 0x8899aa }),
  );
  root.add(mesh);
  const mk = (x: number, y: number, z: number): THREE.Object3D => {
    const o = new THREE.Object3D();
    o.position.set(x, y, z);
    root.add(o);
    return o;
  };
  return {
    root, spec,
    nozzles: [mk(0, 0.2, spec.length / 2)],
    sternAnchor: mk(0, 0, spec.length / 2),
    chineLeft: mk(-spec.beam / 2, 0, 0),
    chineRight: mk(spec.beam / 2, 0, 0),
    cockpitAnchor: mk(0, 0.9, -spec.length * 0.2),
    update(_f: BoatVisualFrame) { /* placeholder */ },
    setLivery() { /* placeholder */ },
    dispose() { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); },
  };
}
