/**
 * Fills the preallocated AudioFrame from the camera and the boats each rendered frame, and times the one sound a
 * set-piece makes just by being there: the hanging barge's creak.
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../audio/dsp';
import type { SfxId } from '../audio/sfx/types';
import type { CatastropheRuntime } from '../core/contracts';
import { clamp } from '../core/math';
import {
  KT, MAX_BOATS, MAX_FUEL, type AudioFrame, type AudioVoiceFrame, type BoatState, type TrackLayout,
} from '../core/types';
import { createRampPose } from '../tracks/ramps';
import type { TrackSpline } from '../tracks/TrackSpline';

/** The barge creak is heard within this distance (m) of the hanging barge. */
export const BARGE_CREAK_RANGE = 200;
/** Play gain of one creak (SFX_META holds the sample's own level). */
export const BARGE_CREAK_GAIN = 0.75;
/** The barge hangs 30 m (spec: its plunge) above the pose it lodges in; the sound comes from up in its hull. */
const BARGE_EMITTER_LIFT = 35;
const CREAK_FIRST_DELAY = 0.4; // s after coming within earshot
const CREAK_MIN_GAP = 3.2; // s between creaks, then random up to the maximum
const CREAK_MAX_GAP = 5.5;

/** What plays a positional one-shot (the AudioSystem). */
export interface CreakSink {
  playSfxAt(id: SfxId, x: number, y: number, z: number, gain?: number): boolean;
}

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

  // the hanging barge: where it is on the current course (found once per course), and the wait until it next creaks
  private bargeCourse: TrackLayout | null = null;
  private bargeIndex = -1; // into layout.catastrophes; -1 = this course has no hanging barge
  private readonly barge = new THREE.Vector3();
  private creakWait = CREAK_FIRST_DELAY;
  private readonly creakRng = new Rng(0x6d17);

  /**
   * Spec 6: until the Lap-2 trigger the crane-held barge groans overhead. Call once per rendered race frame, after
   * build() (which places the listener). `dt` is race time: 0 while paused. `states` is the simulation's
   * `world.catastrophes`; from phase 1 (falling) the creaking is over.
   */
  creakSetPieces(
    dt: number, course: { readonly layout: TrackLayout; readonly spline: TrackSpline },
    states: readonly CatastropheRuntime[], sink: CreakSink,
  ): void {
    if (course.layout !== this.bargeCourse) this.findBarge(course.layout, course.spline);
    if (!(dt > 0)) return;
    const l = this.frame.listener;
    const b = this.barge;
    const dx = l.x - b.x, dy = l.y - b.y, dz = l.z - b.z;
    if (this.bargeIndex < 0 || states[this.bargeIndex]?.phase !== 0
      || dx * dx + dy * dy + dz * dz > BARGE_CREAK_RANGE * BARGE_CREAK_RANGE) {
      this.creakWait = CREAK_FIRST_DELAY;
      return;
    }
    this.creakWait -= dt;
    if (this.creakWait > 0) return;
    sink.playSfxAt('barge_creak', b.x, b.y, b.z, BARGE_CREAK_GAIN);
    this.creakWait = CREAK_MIN_GAP + this.creakRng.next() * (CREAK_MAX_GAP - CREAK_MIN_GAP);
  }

  private findBarge(layout: TrackLayout, spline: TrackSpline): void {
    this.bargeCourse = layout;
    this.bargeIndex = -1;
    this.creakWait = CREAK_FIRST_DELAY;
    const index = layout.catastrophes.findIndex((c) => c.kind === 'barge');
    if (index < 0) return;
    // The catastrophe's own x/y/z is the splashdown on the water; the barge hangs over where it will lodge.
    const id = layout.catastrophes[index]!.id;
    const ramp = layout.ramps.find((r) => r.kind === 'barge' && r.catastrophe === id);
    if (!ramp) return;
    const pose = createRampPose(ramp, spline);
    this.barge.set(pose.x, pose.y + BARGE_EMITTER_LIFT, pose.z);
    this.bargeIndex = index;
  }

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
