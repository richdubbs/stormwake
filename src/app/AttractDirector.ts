/** Cinematic camera for the title screen: cuts between a course flyover and shots of the AI pack. */
import * as THREE from 'three/webgpu';
import { createWaterSample } from '../core/types';
import type { BoatController } from './modules';
import type { World } from './World';

type Shot = 'flyover' | 'flank' | 'bow' | 'orbit';
const SHOTS: readonly { kind: Shot; seconds: number }[] = [
  { kind: 'flank', seconds: 7 }, { kind: 'flyover', seconds: 8 }, { kind: 'bow', seconds: 6 },
  { kind: 'orbit', seconds: 7 }, { kind: 'flank', seconds: 6 }, { kind: 'flyover', seconds: 8 },
];

export class AttractDirector {
  private index = 0;
  private elapsed = 0;
  private total = 0;
  private subject = 1;
  private cutPending = true;
  private readonly position = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly wantPosition = new THREE.Vector3();
  private readonly wantTarget = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly water = createWaterSample();

  restart(): void {
    this.index = 0;
    this.elapsed = 0;
    this.cutPending = true;
  }

  /** Returns true on the frame the whole run of shots wraps around. */
  update(
    dt: number, time: number, camera: THREE.PerspectiveCamera, world: World,
    boats: readonly BoatController[],
  ): boolean {
    let wrapped = false;
    this.elapsed += dt;
    this.total += dt;
    if (this.elapsed > SHOTS[this.index]!.seconds) {
      this.elapsed = 0;
      this.index = (this.index + 1) % SHOTS.length;
      wrapped = this.index === 0;
      this.subject = (this.subject + 5) % Math.max(1, boats.length);
      this.cutPending = true;
    }
    const kind = boats.length > 0 ? SHOTS[this.index]!.kind : 'flyover';
    const wp = this.wantPosition;
    const wt = this.wantTarget;
    if (kind === 'flyover') {
      world.runtime.flyover(this.total, wp, wt);
    } else {
      const c = boats[this.subject % boats.length]!;
      const p = c.renderPosition;
      this.forward.set(0, 0, -1).applyQuaternion(c.renderQuaternion).setY(0).normalize();
      this.right.set(-this.forward.z, 0, this.forward.x);
      const t = this.elapsed;
      if (kind === 'flank') {
        wp.copy(p).addScaledVector(this.right, 9).addScaledVector(this.forward, -6 + t * 1.2).y += 2.4;
        wt.copy(p).addScaledVector(this.forward, 4).y += 0.8;
      } else if (kind === 'bow') {
        wp.copy(p).addScaledVector(this.forward, 17 - t).addScaledVector(this.right, -3.5).y += 1.6;
        wt.copy(p).y += 0.9;
      } else {
        const a = t * 0.32;
        wp.set(p.x + Math.cos(a) * 19, p.y + 8, p.z + Math.sin(a) * 19);
        wt.copy(p).y += 0.8;
      }
    }
    if (this.cutPending || kind !== 'flyover') {
      // Boat shots follow rigidly enough to hold a 200 kt subject; only the first frame snaps the height.
      this.position.x = wp.x;
      this.position.z = wp.z;
      this.position.y = this.cutPending ? wp.y : THREE.MathUtils.damp(this.position.y, wp.y, 6, dt);
      this.target.copy(wt);
      this.cutPending = false;
    } else {
      this.position.copy(wp);
      this.target.copy(wt);
    }
    const surface = world.field.sample(this.position.x, this.position.y, this.position.z, time, null, this.water);
    if (kind !== 'flyover' && this.position.y < surface.height + 1.1) this.position.y = surface.height + 1.1;
    camera.position.copy(this.position);
    camera.lookAt(this.target);
    if (camera.fov !== 62) {
      camera.fov = 62;
      camera.updateProjectionMatrix();
    }
    return wrapped;
  }
}
