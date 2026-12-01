/**
 * The magnet grab (spec 2.3): a collected canister arcs into the grabbing boat's intake over 120 ms. The grant itself
 * stays instant (physics). It needs the DRAWN boat poses (BuildContext.boats, filled by TrackRuntime.setBoats); without
 * them, or for a boat that is not drawn, the pickups keep their plain shrink in place. Allocation free per frame.
 */
import * as THREE from 'three/webgpu';
import type { SceneryBoatSlot } from '../kit/types';

export const MAGNET_S = 0.12;
/** Intake point in the boat's own frame (origin: design waterline amidships, bow toward -Z). */
export const INTAKE_OFFSET = { x: 0, y: 0.9, z: -0.6 } as const;
/** Height of the arc above the straight line, m. */
export const MAGNET_ARC_M = 0.8;
/** The canister has shrunk to this fraction of its size when it reaches the intake. */
export const MAGNET_END_SCALE = 0.25;

export class PickupMagnet {
  /** Size factor of the canister written by the last step() that returned 'flying'. */
  shrink = 1;
  private readonly boat: Int16Array;
  private readonly age: Float32Array;
  private readonly target = new THREE.Vector3();

  constructor(count: number, private readonly slot: SceneryBoatSlot | undefined) {
    this.boat = new Int16Array(count).fill(-1);
    this.age = new Float32Array(count);
  }

  /** Begin pickup i's flight into boat `id`. False (nothing happens) when that boat's drawn pose is unknown. */
  start(i: number, id: number): boolean {
    if (!this.slot?.list?.[id]) return false;
    this.boat[i] = id;
    this.age[i] = 0;
    return true;
  }

  flying(i: number): boolean {
    return this.boat[i]! >= 0;
  }

  cancel(i: number): void {
    this.boat[i] = -1;
  }

  /**
   * Advance pickup i. `pos` holds the canister's resting position on entry.
   *  - 'flying': `pos` is moved along the arc toward the intake and `shrink` is its size factor.
   *  - 'arrived': the flight ended this frame (the canister is gone).
   *  - 'idle': not flying (also when the boat disappeared, e.g. a restart).
   */
  step(i: number, dt: number, pos: THREE.Vector3): 'idle' | 'flying' | 'arrived' {
    const id = this.boat[i]!;
    if (id < 0) return 'idle';
    const boat = this.slot?.list?.[id];
    if (!boat) {
      this.boat[i] = -1;
      return 'idle';
    }
    const age = this.age[i]! + dt;
    this.age[i] = age;
    const k = age / MAGNET_S;
    if (k >= 1) {
      this.boat[i] = -1;
      return 'arrived';
    }
    const root = boat.root;
    this.target.set(INTAKE_OFFSET.x, INTAKE_OFFSET.y, INTAKE_OFFSET.z).applyQuaternion(root.quaternion).add(root.position);
    pos.lerp(this.target, k * k); // eases in: the pull gets stronger as it closes
    pos.y += MAGNET_ARC_M * Math.sin(Math.PI * k);
    this.shrink = 1 - (1 - MAGNET_END_SCALE) * k;
    return 'flying';
  }
}
