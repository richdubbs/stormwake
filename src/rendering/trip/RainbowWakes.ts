/**
 * The dual wake ribbons of Synesthesia Rapids: two per boat in ONE preallocated mesh (one draw call). Each is a
 * Truchet braid strung with mandala beads, painted by the DMT library. They lie on the drivable water, so they let
 * it show through and stay under a brightness ceiling: the water, hazards and boats beside them stay readable.
 * The player's are full length and strength, rivals' a little shorter. Overdrive stretches them about 2.2x, eased
 * over BOOST_RAMP_S so tapping boost cannot make them jump.
 *
 * Each boat keeps a short history of stern positions; both ribbons are rebuilt from it every frame. The pattern is
 * anchored where it was laid down. A teleport (reset, respawn) drops that boat's history; call reset() at race
 * start and on a course switch. update() allocates nothing.
 *
 * This is also where the course hears about the boats (it is handed them every frame): the followed player's
 * flight goes into TripCourse, and every boat gets its outline (BoatRims).
 *
 * NO STROBING: brightness pulses only with the shared beat swell (trip.dmt) and the slow governed glow.
 */
import * as THREE from 'three/webgpu';
import { BOOST_RAMP_S } from '../../core/flashSafety';
import { clamp, lerp, saturate, smoothstep } from '../../core/math';
import { MAX_BOATS, type BoatState } from '../../core/types';
import { VFXMaterial } from '../vfx/materialBase';
import { T, type Node } from '../vfx/tsl';
import { BoatRims } from './BoatRims';
import { WORLD_SOFTEN, worldGradeNode } from './courseDmt';
import { dmtPixelNode, dmtSignalNode } from './dmt/mapping';
import { dmtColorNode, dmtGlowNode, dmtJewelNode } from './dmt/palette';
import type { TripUniforms } from './TripUniforms';
import type { TripCourse } from './TripCourse';

export const WAKE_POINTS = 48;
export const WAKE_RIBBONS_PER_BOAT = 2;
/** Player ribbon length without boost at the middle of the Trip Intensity range, m. */
export const WAKE_BASE_LENGTH_M = 34;
export const WAKE_BOOST_STRETCH = 2.2;
export const WAKE_RIVAL_LENGTH = 0.8;
export const WAKE_RIVAL_STRENGTH = 0.8;
/** Length multiplier at Trip Intensity 0 and 1. */
export const WAKE_INTENSITY_LENGTH: readonly [number, number] = [0.75, 1.25];
/** Distance between stored history points, m. 47 of them cover the longest ribbon. */
export const WAKE_SPACING_M = 2;
/** A stern that moves further than this in one frame (plus what its speed explains) has teleported. */
export const WAKE_TELEPORT_M = 9;
/** Ribbons fade in between these speeds, m/s. */
const FADE_SPEED: readonly [number, number] = [7, 22];
/** Fastest the strength may change, per second. */
const STRENGTH_SLEW = 2.5;
/** Metres of travel per turn of the rainbow. */
export const WAKE_HUE_PERIOD_M = 56;
/** Brightness of the braid (the DMT colouriser adds the beat swell itself), and how much of the water it covers. */
export const WAKE_LUMA = 0.8;
export const WAKE_COVER = 0.44;
/**
 * The wake thins as it comes up to the camera. In the chase view the player's own pair runs from the stern straight
 * out of the bottom of the screen, and at full strength those two ladders sat at the same place in every frame, like
 * something drawn on the lens. [distance from the camera where it is thinnest, where it is whole], m, and its share
 * when thinnest.
 */
export const WAKE_NEAR_FADE_M: readonly [number, number] = [5, 14];
export const WAKE_NEAR_SHARE = 0.25;
/** Ribbon widths at the stern, m. */
export const WAKE_WIDTH_PLAYER_M = 1.8;
export const WAKE_WIDTH_RIVAL_M = 1.4;
/** One mandala bead every this many metres of wake. */
export const WAKE_BEAD_M = 5.5;
const LIFT_M = 0.16;

/** What a ribbon needs from a boat. BoatState satisfies it. */
export type WakeBoat = Pick<
  BoatState, 'id' | 'isPlayer' | 'position' | 'quaternion' | 'speed' | 'overdrive' | 'hyperSurge'
> & Partial<Pick<BoatState, 'airborne' | 'airTime' | 'velocity' | 'sample'>>
  & { readonly spec: { readonly length: number; readonly beam: number } };

/** What a ribbon can use from a boat's visual: the interpolated pose it is drawn at. IBoatVisual satisfies it. */
export interface WakeAnchor {
  readonly sternAnchor: THREE.Object3D;
  /** The drawn boat, for its outline (IBoatVisual.root). */
  readonly root?: THREE.Object3D;
}

export function wakeLength(boost: number, isPlayer: boolean, intensity: number): number {
  return WAKE_BASE_LENGTH_M
    * lerp(1, WAKE_BOOST_STRETCH, saturate(boost))
    * (isPlayer ? 1 : WAKE_RIVAL_LENGTH)
    * lerp(WAKE_INTENSITY_LENGTH[0], WAKE_INTENSITY_LENGTH[1], saturate(intensity));
}

/** One boat's history: a ring whose newest entry is live and follows the stern. */
class Trail {
  /** per point: x, y, z, right x, right z, distance travelled */
  readonly data = new Float64Array(WAKE_POINTS * 6);
  head = 0;
  count = 0;
  id = -1;
  boost = 0;
  strength = 0;
  length = 0;
  lastX = 0;
  lastY = 0;
  lastZ = 0;

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.boost = 0;
    this.strength = 0;
    this.length = 0;
  }

  private write(index: number, x: number, y: number, z: number, rx: number, rz: number, travelled: number): void {
    const o = index * 6;
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = rx;
    d[o + 4] = rz;
    d[o + 5] = travelled;
  }

  /** Ring index of the point `back` places behind the live head. */
  at(back: number): number {
    return (this.head - back + WAKE_POINTS) % WAKE_POINTS;
  }

  push(x: number, y: number, z: number, rx: number, rz: number): void {
    this.lastX = x;
    this.lastY = y;
    this.lastZ = z;
    if (this.count === 0) {
      this.head = 0;
      this.count = 1;
      this.write(0, x, y, z, rx, rz, 0);
      return;
    }
    if (this.count === 1) {
      // start the live head in front of the first committed point
      this.head = (this.head + 1) % WAKE_POINTS;
      this.count = 2;
    }
    const d = this.data;
    const anchor = this.at(1) * 6;
    const step = Math.hypot(x - d[anchor]!, y - d[anchor + 1]!, z - d[anchor + 2]!);
    this.write(this.head, x, y, z, rx, rz, d[anchor + 5]! + step);
    if (step >= WAKE_SPACING_M) {
      const travelled = d[anchor + 5]! + step;
      this.head = (this.head + 1) % WAKE_POINTS;
      this.count = Math.min(WAKE_POINTS, this.count + 1);
      this.write(this.head, x, y, z, rx, rz, travelled);
    }
  }
}

export interface RainbowWakesOptions {
  trip?: TripUniforms | null;
  maxBoats?: number;
}

export class RainbowWakes {
  readonly mesh: THREE.Mesh;
  readonly maxBoats: number;
  /** The outline every boat wears on this course. */
  readonly rims: BoatRims;

  private readonly trails: Trail[];
  private readonly position: THREE.BufferAttribute;
  /** (along 0..1, side -1..1, hue turns, alpha) per vertex */
  private readonly info: THREE.BufferAttribute;
  /** (metres travelled where laid down, width m, boat 0..5, player 0 or 1) per vertex */
  private readonly lay: THREE.BufferAttribute;
  private readonly course: TripCourse | null;
  private readonly stern = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private disposed = false;

  constructor(options: RainbowWakesOptions = {}) {
    this.maxBoats = Math.max(1, Math.floor(options.maxBoats ?? MAX_BOATS));
    this.trails = Array.from({ length: this.maxBoats }, () => new Trail());
    const ribbons = this.maxBoats * WAKE_RIBBONS_PER_BOAT;
    const vertices = ribbons * WAKE_POINTS * 2;
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
    this.info = new THREE.BufferAttribute(new Float32Array(vertices * 4), 4);
    this.lay = new THREE.BufferAttribute(new Float32Array(vertices * 4), 4);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.info.setUsage(THREE.DynamicDrawUsage);
    this.lay.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('aWake', this.info);
    geometry.setAttribute('aLay', this.lay);
    const index: number[] = [];
    for (let r = 0; r < ribbons; r++) {
      for (let i = 0; i < WAKE_POINTS - 1; i++) {
        const a = (r * WAKE_POINTS + i) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, createWakeMaterial(options.trip ?? null));
    this.mesh.name = 'trip.rainbowWakes';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 4;
    this.mesh.matrixAutoUpdate = false;
    this.course = options.trip?.course ?? null;
    this.rims = new BoatRims(options.trip ?? null);
    this.mesh.add(this.rims.group);
  }

  /** Race start, course switch, restart: forget every history and blank the ribbons. */
  reset(): void {
    for (const trail of this.trails) {
      trail.clear();
      trail.id = -1;
    }
    for (const attribute of [this.position, this.info, this.lay]) {
      (attribute.array as Float32Array).fill(0);
      attribute.needsUpdate = true;
    }
    this.rims.clear();
    if (this.course) {
      this.course.player.present = false;
      this.course.player.airborne = false;
    }
  }

  /**
   * Build every boat's outline now, before the first frame of the race: update() makes them on its first moving frame,
   * so their four materials (ink and neon line, the player's and the rivals') were first seen, and compiled, a few
   * frames into the countdown: a stall of about 0.6 s. The App calls this while the course loads, so that compile()
   * finds the outlines in the scene. Draws nothing and changes no history.
   */
  prepareOutlines(boats: readonly WakeBoat[], visuals: readonly (WakeAnchor | undefined)[] | null): void {
    if (this.disposed) return;
    this.rims.sync(boats, visuals);
  }

  /** Current history size, length and strength of one boat's ribbons (tests and diagnostics). */
  trailState(slot: number): { points: number; length: number; strength: number; boost: number } {
    const t = this.trails[slot]!;
    return { points: t.count, length: t.length, strength: t.strength, boost: t.boost };
  }

  /**
   * Once per rendered frame while the boats move (dt <= 0, as on pause, changes nothing). visuals[i] belongs to
   * boats[i]; without one the stern comes from the boat state. `intensity` is Trip Intensity.
   */
  update(
    dt: number, boats: readonly WakeBoat[], visuals: readonly (WakeAnchor | undefined)[] | null = null,
    intensity = 1,
  ): void {
    if (this.disposed || !(dt > 0)) return;
    const step = Math.min(dt, 0.1);
    this.report(boats);
    this.rims.sync(boats, visuals);
    for (let slot = 0; slot < this.maxBoats; slot++) {
      const trail = this.trails[slot]!;
      const boat = boats[slot];
      if (!boat || !Number.isFinite(boat.position.x + boat.position.y + boat.position.z)) {
        if (trail.count > 0) {
          trail.clear();
          this.blank(slot);
        }
        continue;
      }
      if (trail.id !== boat.id) {
        trail.clear();
        trail.id = boat.id;
      }

      const visual = visuals?.[slot];
      this.forward.set(0, 0, -1).applyQuaternion(boat.quaternion);
      if (visual) {
        visual.sternAnchor.getWorldPosition(this.stern);
      } else {
        this.stern.set(0, 0.02, boat.spec.length * 0.48).applyQuaternion(boat.quaternion).add(boat.position);
      }
      const flat = Math.hypot(this.forward.x, this.forward.z);
      const fx = flat > 1e-4 ? this.forward.x / flat : 0;
      const fz = flat > 1e-4 ? this.forward.z / flat : -1;

      if (trail.count > 0) {
        const moved = Math.hypot(
          this.stern.x - trail.lastX, this.stern.y - trail.lastY, this.stern.z - trail.lastZ,
        );
        if (moved > WAKE_TELEPORT_M + Math.abs(boat.speed) * step * 2) trail.clear();
      }
      trail.push(this.stern.x, this.stern.y + LIFT_M, this.stern.z, -fz, fx);

      const boosting = boat.overdrive || boat.hyperSurge > 0 ? 1 : 0;
      const boostStep = step / BOOST_RAMP_S;
      trail.boost += clamp(boosting - trail.boost, -boostStep, boostStep);
      const target = smoothstep(FADE_SPEED[0], FADE_SPEED[1], boat.speed)
        * (boat.isPlayer ? 1 : WAKE_RIVAL_STRENGTH);
      trail.strength += clamp(target - trail.strength, -STRENGTH_SLEW * step, STRENGTH_SLEW * step);
      trail.length = wakeLength(trail.boost, boat.isPlayer, intensity);
      this.rebuild(slot, trail, boat);
    }
    this.touch();
  }

  /** How the followed boat is flying, for the sky and the course events. */
  private report(boats: readonly WakeBoat[]): void {
    const course = this.course;
    if (!course) return;
    const player = course.player;
    for (let i = 0; i < boats.length; i++) {
      const boat = boats[i]!;
      const p = boat.position;
      if (!boat.isPlayer || !Number.isFinite(p.x + p.y + p.z)) continue;
      player.present = true;
      player.airborne = boat.airborne === true;
      player.airTime = boat.airTime ?? 0;
      player.x = p.x;
      player.y = p.y;
      player.z = p.z;
      player.vx = boat.velocity?.x ?? 0;
      player.vy = boat.velocity?.y ?? 0;
      player.vz = boat.velocity?.z ?? 0;
      player.branch = boat.sample?.branch ?? 0;
      player.s = boat.sample?.s ?? 0;
      player.mainS = boat.sample?.mainS ?? 0;
      // the heading and the water under the hull, for the trip water (TripWaterStyle's hull hollow)
      this.forward.set(0, 0, -1).applyQuaternion(boat.quaternion);
      const flat = Math.hypot(this.forward.x, this.forward.z);
      player.fx = flat > 1e-4 ? this.forward.x / flat : 0;
      player.fz = flat > 1e-4 ? this.forward.z / flat : -1;
      const q = boat.sample;
      const run = q ? Math.hypot(q.tx, q.tz) || 1 : 1;
      const grade = q ? q.ty / run : 0;
      const bank = q && Math.abs(q.u) <= q.halfWidth ? q.bankTan : 0;
      const baseY = q?.y ?? NaN;
      player.baseY = Number.isFinite(baseY) ? baseY : -1e6;
      player.gradX = q ? (q.tx / run) * grade + q.rx * bank || 0 : 0;
      player.gradZ = q ? (q.tz / run) * grade + q.rz * bank || 0 : 0;
      player.seen++;
      return;
    }
    player.present = false;
  }

  private touch(): void {
    this.position.needsUpdate = true;
    this.info.needsUpdate = true;
    this.lay.needsUpdate = true;
  }

  private blank(slot: number): void {
    const perBoat = WAKE_RIBBONS_PER_BOAT * WAKE_POINTS * 2;
    (this.position.array as Float32Array).fill(0, slot * perBoat * 3, (slot + 1) * perBoat * 3);
    (this.info.array as Float32Array).fill(0, slot * perBoat * 4, (slot + 1) * perBoat * 4);
    (this.lay.array as Float32Array).fill(0, slot * perBoat * 4, (slot + 1) * perBoat * 4);
    this.touch();
  }

  private rebuild(slot: number, trail: Trail, boat: WakeBoat): void {
    const position = this.position.array as Float32Array;
    const info = this.info.array as Float32Array;
    const lay = this.lay.array as Float32Array;
    const data = trail.data;
    const headDistance = data[trail.head * 6 + 5]!;
    const length = trail.length;
    const spread = boat.spec.beam * 0.34;
    const width = boat.isPlayer ? WAKE_WIDTH_PLAYER_M : WAKE_WIDTH_RIVAL_M;
    const hueBase = boat.id * 0.137;

    for (let r = 0; r < WAKE_RIBBONS_PER_BOAT; r++) {
      const sign = r === 0 ? -1 : 1;
      const first = (slot * WAKE_RIBBONS_PER_BOAT + r) * WAKE_POINTS * 2;
      let x = 0;
      let y = 0;
      let z = 0;
      let rx = 1;
      let rz = 0;
      let behind = 0;
      let travelled = headDistance;
      let ended = false;
      for (let i = 0; i < WAKE_POINTS; i++) {
        if (!ended && i < trail.count) {
          const o = trail.at(i) * 6;
          let nx = data[o]!;
          let ny = data[o + 1]!;
          let nz = data[o + 2]!;
          let nextBehind = headDistance - data[o + 5]!;
          if (nextBehind >= length) {
            // cut the ribbon exactly at its length, part way along this segment
            const t = nextBehind - behind > 1e-6 ? (length - behind) / (nextBehind - behind) : 0;
            nx = x + (nx - x) * t;
            ny = y + (ny - y) * t;
            nz = z + (nz - z) * t;
            nextBehind = length;
            ended = true;
          }
          x = nx;
          y = ny;
          z = nz;
          rx = data[o + 3]!;
          rz = data[o + 4]!;
          behind = nextBehind;
          travelled = headDistance - behind;
        } else {
          ended = true;
        }
        const along = length > 0 ? clamp(behind / length, 0, 1) : 1;
        // the pair opens out behind the stern, as a wake does, leaving the water between them open
        const lateral = sign * (spread + along * 3.2);
        const half = lerp(width, width * 0.5, along) * 0.5;
        // past the stored points or the length the ribbon is collapsed and invisible
        const dead = i >= trail.count || along >= 0.999;
        const alpha = dead ? 0 : trail.strength * Math.pow(1 - along, 0.7) * (0.3 + 0.7 * smoothstep(0, 0.09, along));
        const hue = hueBase + r * 0.5 + travelled / WAKE_HUE_PERIOD_M;
        for (let side = 0; side < 2; side++) {
          const v = first + i * 2 + side;
          const at = lateral + (side === 0 ? -half : half);
          position[v * 3] = x + rx * at;
          position[v * 3 + 1] = y;
          position[v * 3 + 2] = z + rz * at;
          info[v * 4] = along;
          info[v * 4 + 1] = side === 0 ? -1 : 1;
          info[v * 4 + 2] = hue;
          info[v * 4 + 3] = alpha;
          lay[v * 4] = travelled;
          lay[v * 4 + 1] = 2 * half;
          lay[v * 4 + 2] = boat.id % 6;
          lay[v * 4 + 3] = boat.isPlayer ? 1 : 0;
        }
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rims.dispose();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/**
 * The braid, in the particle materials' premultiplied convention: it covers most of the water under it (so that its
 * black leading shows) and its filaments glow into the bloom target.
 */
function createWakeMaterial(trip: TripUniforms | null): VFXMaterial {
  const material = new VFXMaterial('trip.wakes');
  const vInfo: Node = T.varying(T.attribute('aWake', 'vec4'), 'vTripWake');
  const vLay: Node = T.varying(T.attribute('aLay', 'vec4'), 'vTripLay');

  if (!trip) {
    material.colorNode = T.Fn(() => {
      const light = dmtJewelNode(vInfo.z).mul(vInfo.w).mul(T.float(1).sub(T.abs(vInfo.y)));
      material.emissiveOut.assign(T.vec4(light, 0));
      return T.vec4(light, 0);
    })() as THREE.Node<'vec4'>;
    return material;
  }

  const u = trip.dmt;
  const detail = trip.detail;
  material.colorNode = T.Fn(() => {
    const across = vInfo.y;
    const metres = vLay.x;
    const width = T.max(vLay.y, 0.2);
    const pulse = u.c.x;
    // a Truchet braid, anchored where it was laid, flowing on with the DMT drive
    const braid = T.vec2(across.mul(0.9), metres.div(width).mul(1.8).sub(u.a.x.mul(0.7))).toVar();
    // measured here, in uniform control flow, and kept in a variable so it is not moved into a branch
    const braidPx = dmtPixelNode(T.vec2(across.mul(0.9), metres.div(width).mul(1.8))).mul(WORLD_SOFTEN).toVar();
    // a mandala bead every few metres, set in the middle of the ribbon
    const cell = T.fract(metres.div(WAKE_BEAD_M)).sub(0.5).mul(WAKE_BEAD_M);
    const bead = T.vec2(across.mul(width).mul(0.5), cell).div(width.mul(0.5)).mul(1.15).toVar();
    const beadPx = dmtPixelNode(T.vec2(across.mul(width).mul(0.5), metres).div(width.mul(0.5)).mul(1.15))
      .mul(WORLD_SOFTEN).toVar();
    const inBead = T.step(T.length(bead), 1.12).toVar();

    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(inBead.greaterThan(0.5), () => {
      signal.assign(dmtSignalNode('mandala', bead, beadPx, u, detail));
    }).Else(() => {
      signal.assign(dmtSignalNode('truchet', braid, braidPx, u, detail));
    });
    const look = {
      palette: u.palette, hue: vInfo.z.add(vLay.z.mul(0.11)).sub(u.a.x.mul(0.05)), pulse,
    };
    const color = dmtColorNode(signal, look).toVar();
    const glow = dmtGlowNode(signal, look).toVar();

    // the ribbon's own edges: a bright jewel thread inside a dark one, so a wake reads against any water
    const side = T.abs(across);
    const thread = T.smoothstep(0.7, 0.78, side).mul(T.smoothstep(0.9, 0.82, side));
    const ink = T.smoothstep(0.86, 0.92, side);
    const graded = worldGradeNode(trip, color.add(glow.mul(0.12)), 'accent').toVar();
    graded.assign(T.mix(graded, dmtJewelNode(look.hue.add(0.25)).mul(pulse.mul(0.3).add(1)), thread));
    graded.mulAssign(T.float(1).sub(ink.mul(0.8)));

    const nearby = T.mix(
      T.float(WAKE_NEAR_SHARE), T.float(1),
      T.smoothstep(WAKE_NEAR_FADE_M[0], WAKE_NEAR_FADE_M[1], T.length(T.positionView)),
    );
    const fade = T.clamp(vInfo.w, 0, 1).mul(T.smoothstep(1.0, 0.95, side)).mul(nearby).toVar();
    const cover = fade.mul(WAKE_COVER);
    const lit = graded.mul(WAKE_LUMA).mul(trip.uGlow).mul(cover);
    material.emissiveOut.assign(T.vec4(glow.mul(fade.mul(0.1)).mul(trip.uGlow), cover));
    return T.vec4(lit, cover);
  })() as THREE.Node<'vec4'>;
  return material;
}
