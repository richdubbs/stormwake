/** Boat-select showcase: one craft floating on the Solaris marina water, with the Overdrive preview. */
import * as THREE from 'three/webgpu';
import type { BoatVisualFrame, IBoatVisual } from '../core/contracts';
import { createWaterSample, type BoatId } from '../core/types';
import { BOAT_BY_ID } from '../boats/boatCatalog';
import { createBoatVisual } from './modules';
import type { World } from './World';

// Under-damped morph spring: reaches the target in about 0.35 s and overshoots to about 1.12.
const SPRING_K = 150;
const SPRING_C = 13.5;

export class DryDock {
  private visual: IBoatVisual | null = null;
  private visualKey = '';
  private world: World | null = null;
  private morph = 0;
  private velocity = 0;
  private morphTarget = 0;
  private selected: { id: BoatId; livery: number; gold: boolean } = { id: 'valkyrie', livery: 0, gold: false };
  private readonly anchor = new THREE.Vector3();
  private heading = 0;
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly water = createWaterSample();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly frameData: BoatVisualFrame = {
    dt: 0, time: 0, morph: 0, overdrive: false, fuel01: 1, wetness: 0.55, steer: 0, throttle: 0.15,
    airborne: false, speed01: 0,
  };

  /** Where the camera frames the boat, as a fraction of the screen width right of centre. */
  frameOffset = 0;

  show(world: World): void {
    this.world = world;
    const spline = world.spline;
    const s = spline.wrapS(0, world.layout.startS - 55);
    const sample = spline.positionAt(0, s, 0, 0, this.anchor);
    const ahead = spline.positionAt(0, spline.wrapS(0, s + 8), 0, 0, new THREE.Vector3());
    this.heading = Math.atan2(-(ahead.x - sample.x), -(ahead.z - sample.z));
    this.morph = 0;
    this.velocity = 0;
    this.morphTarget = 0;
    this.visualKey = '';
    this.setBoat(this.selected.id, this.selected.livery, this.selected.gold);
  }

  hide(): void {
    this.visual?.dispose();
    this.visual = null;
    this.visualKey = '';
    this.world = null;
  }

  get visible(): boolean { return this.world !== null; }
  get position(): THREE.Vector3 { return this.visual?.root.position ?? this.anchor; }

  setBoat(id: BoatId, livery: number, gold: boolean): void {
    this.selected = { id, livery, gold };
    if (!this.world) return;
    const key = `${id}|${livery}|${gold ? 1 : 0}`;
    if (key === this.visualKey) return;
    this.visual?.dispose();
    this.visual = createBoatVisual(BOAT_BY_ID[id], { livery, gold, detail: 'hero' });
    this.visualKey = key;
    this.world.scene.add(this.visual.root);
  }

  setMorph(on: boolean): void {
    this.morphTarget = on ? 1 : 0;
  }

  update(dt: number, time: number, camera: THREE.PerspectiveCamera): void {
    const world = this.world;
    const visual = this.visual;
    if (!world || !visual) return;
    const spec = visual.spec;
    const step = Math.min(dt, 1 / 30);
    this.velocity += ((this.morphTarget - this.morph) * SPRING_K - this.velocity * SPRING_C) * step;
    this.morph = Math.max(0, this.morph + this.velocity * step);

    // Float on the surface: height and tilt from four probes.
    const yaw = this.heading + 0.55;
    this.forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    this.right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const height = (along: number, across: number): number => {
      const x = this.anchor.x + this.forward.x * along + this.right.x * across;
      const z = this.anchor.z + this.forward.z * along + this.right.z * across;
      return world.field.sample(x, this.anchor.y, z, time, null, this.water).height;
    };
    const hl = spec.length * 0.4;
    const hb = spec.beam * 0.45;
    const bow = height(hl, 0);
    const stern = height(-hl, 0);
    const port = height(0, -hb);
    const starboard = height(0, hb);
    const root = visual.root;
    root.position.set(this.anchor.x, (bow + stern + port + starboard) / 4 + 0.08, this.anchor.z);
    this.euler.set(
      Math.atan2(bow - stern, 2 * hl) * 0.7, yaw, Math.atan2(starboard - port, 2 * hb) * 0.55,
    );
    root.quaternion.setFromEuler(this.euler);

    const f = this.frameData;
    f.dt = dt;
    f.time = time;
    f.morph = this.morph;
    f.overdrive = this.morphTarget > 0.5;
    f.fuel01 = 1;
    visual.update(f);

    // A slow sway around the bow quarter keeps the profile and the transom both in view.
    const orbit = yaw + 2.45 + Math.sin(time * 0.16) * 0.75;
    const distance = spec.length * 1.25 + 4.2;
    camera.position.set(
      root.position.x + Math.sin(orbit) * distance,
      this.anchor.y + 2.6 + spec.length * 0.08,
      root.position.z + Math.cos(orbit) * distance,
    );
    this.target.copy(root.position).y += 0.55;
    if (this.frameOffset !== 0) {
      // Slide the aim sideways so the craft sits in the part of the screen the panels leave free.
      const dx = this.target.x - camera.position.x;
      const dz = this.target.z - camera.position.z;
      const len = Math.hypot(dx, dz) || 1;
      const shift = this.frameOffset * 2 * distance * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
      this.target.x += (dz / len) * shift;
      this.target.z -= (dx / len) * shift;
    }
    camera.lookAt(this.target);
    if (camera.fov !== 44) {
      camera.fov = 44;
      camera.updateProjectionMatrix();
    }
  }
}
