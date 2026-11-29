/** TEMPORARY stand-in for the boats package: a coloured box hull with the required anchors. */
import * as THREE from 'three/webgpu';
import type { BoatVisualFrame, BoatVisualOptions, IBoatVisual } from '../../core/contracts';
import { KT, MAX_FUEL, type BoatSpec, type BoatState } from '../../core/types';

export function createBoatVisual(spec: BoatSpec, opts: BoatVisualOptions): IBoatVisual {
  const root = new THREE.Group();
  const livery = spec.liveries[opts.livery] ?? spec.liveries[0];
  const geometry = new THREE.BoxGeometry(spec.beam, 0.8, spec.length);
  const material = new THREE.MeshStandardNodeMaterial({ color: livery.primary, roughness: 0.3, metalness: 0.4 });
  const hull = new THREE.Mesh(geometry, material);
  hull.position.y = 0.2;
  root.add(hull);
  const anchor = (x: number, y: number, z: number): THREE.Object3D => {
    const o = new THREE.Object3D();
    o.position.set(x, y, z);
    root.add(o);
    return o;
  };
  const stern = spec.length / 2;
  return {
    root,
    spec,
    nozzles: [anchor(0, 0.4, stern)],
    sternAnchor: anchor(0, 0.1, stern),
    chineLeft: anchor(-spec.beam / 2, 0, 0),
    chineRight: anchor(spec.beam / 2, 0, 0),
    cockpitAnchor: anchor(0, 1.1, 0),
    update() {},
    setLivery(index) {
      material.color.set((spec.liveries[index] ?? spec.liveries[0]).primary);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      root.removeFromParent();
    },
  };
}

export class BoatController {
  readonly renderPosition = new THREE.Vector3();
  readonly renderQuaternion = new THREE.Quaternion();
  private readonly frame: BoatVisualFrame = {
    dt: 0, time: 0, morph: 0, overdrive: false, fuel01: 1, wetness: 0, steer: 0, throttle: 0,
    airborne: false, speed01: 0,
  };

  constructor(readonly state: BoatState, readonly visual: IBoatVisual) {
    this.renderPosition.copy(state.position);
    this.renderQuaternion.copy(state.quaternion);
  }

  sync(alpha: number, dt: number, time: number): void {
    const s = this.state;
    this.renderPosition.lerpVectors(s.prevPosition, s.position, alpha);
    this.renderQuaternion.slerpQuaternions(s.prevQuaternion, s.quaternion, alpha);
    this.visual.root.position.copy(this.renderPosition);
    this.visual.root.quaternion.copy(this.renderQuaternion);
    const f = this.frame;
    f.dt = dt;
    f.time = time;
    f.morph = s.morph;
    f.overdrive = s.overdrive;
    f.fuel01 = s.fuel / MAX_FUEL;
    f.wetness = s.wetness;
    f.steer = s.steer;
    f.throttle = s.throttle;
    f.airborne = s.airborne;
    f.speed01 = Math.min(1, s.speed / (s.spec.overdriveKt * KT));
    this.visual.update(f);
  }
}
