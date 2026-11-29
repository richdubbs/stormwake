/** Fills the preallocated AudioFrame from the camera and the boats each rendered frame. */
import * as THREE from 'three/webgpu';
import { clamp } from '../core/math';
import { KT, MAX_BOATS, MAX_FUEL, type AudioFrame, type AudioVoiceFrame, type BoatState } from '../core/types';

const voice = (): AudioVoiceFrame => ({
  active: false, id: 0, cls: 'novice', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rpm: 900, throttle: 0,
  overdrive: false, airborne: false,
});

function fill(v: AudioVoiceFrame, b: BoatState): void {
  v.active = true;
  v.id = b.id;
  v.cls = b.spec.cls;
  v.x = b.position.x;
  v.y = b.position.y;
  v.z = b.position.z;
  v.vx = b.velocity.x;
  v.vy = b.velocity.y;
  v.vz = b.velocity.z;
  v.rpm = b.rpm;
  v.throttle = b.throttle;
  v.overdrive = b.overdrive;
  v.airborne = b.airborne;
}

export class AudioFrameBuilder {
  private readonly player = { ...voice(), speed01: 0, steer: 0, immersion: 1, fuel: 0 };
  private readonly frame: AudioFrame = {
    listener: { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, vx: 0, vy: 0, vz: 0 },
    player: null,
    rivals: Array.from({ length: MAX_BOATS }, voice),
    inTunnel: 0,
    rain: 0,
    waterfall: 0,
  };
  private readonly forward = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private primed = false;

  /**
   * hasPlayer: boats[0] is the human's craft. Menus pass false, so every boat is a passing rival.
   */
  build(
    dt: number, camera: THREE.Camera, boats: readonly BoatState[], hasPlayer: boolean,
    ambience: { tunnel: number; waterfall: number }, rain: number,
  ): AudioFrame {
    const f = this.frame;
    const l = f.listener;
    const p = camera.position;
    camera.getWorldDirection(this.forward);
    this.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    l.x = p.x; l.y = p.y; l.z = p.z;
    l.fx = this.forward.x; l.fy = this.forward.y; l.fz = this.forward.z;
    l.ux = this.up.x; l.uy = this.up.y; l.uz = this.up.z;
    const jumped = !this.primed || this.last.distanceTo(p) > 250 * Math.max(dt, 1 / 240);
    if (dt > 0 && !jumped) {
      l.vx = (p.x - this.last.x) / dt;
      l.vy = (p.y - this.last.y) / dt;
      l.vz = (p.z - this.last.z) / dt;
    } else {
      l.vx = 0; l.vy = 0; l.vz = 0;
    }
    this.primed = true;
    this.last.copy(p);

    const me = hasPlayer ? boats[0] : undefined;
    if (me) {
      fill(this.player, me);
      this.player.speed01 = clamp(me.speed / (me.spec.overdriveKt * KT), 0, 1);
      this.player.steer = me.steer;
      this.player.immersion = me.immersion;
      this.player.fuel = me.fuel / MAX_FUEL;
      f.player = this.player;
    } else {
      f.player = null;
    }
    let n = 0;
    for (let i = me ? 1 : 0; i < boats.length && n < f.rivals.length; i++) fill(f.rivals[n++]!, boats[i]!);
    for (; n < f.rivals.length; n++) f.rivals[n]!.active = false;
    f.inTunnel = ambience.tunnel;
    f.waterfall = ambience.waterfall;
    f.rain = rain * (1 - ambience.tunnel);
    return f;
  }
}
