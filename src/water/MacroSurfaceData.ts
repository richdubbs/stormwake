/**
 * CPU side of the GPU macro-surface mirror: packs WaterField.waves / .wakes / .events into
 * flat vec4 arrays that MacroSurfaceTSL.ts evaluates. Pure data (no GPU), so tests can check the
 * packing against AnalyticalWaves.ts in Node.
 *
 * Everything time dependent is made relative here (wave phase mod 2pi, wake node age, event age),
 * so the shader never subtracts two large float32 sim times.
 */
import * as THREE from 'three/webgpu';
import { MAX_BOATS } from '../core/types';
import { smoothstep, clamp } from '../core/math';
import {
  KELVIN_TAN, MAX_WAVE_EVENTS, WAKE_NODES, WAVE_COUNT, type WaterField,
} from './AnalyticalWaves';

/** Search radius around a wake polyline (WaterField.wakeHeight bestD2 start). */
export const WAKE_REACH = 45;
/** WaterField.wakeHeight early-out distance from the newest node. */
export const WAKE_RANGE = 230;
export const WAKE_MAX_AGE = 4;
export const WAKE_MAX_Y = 6;
/** Wake height starts fading at this vertical offset and is gone at WAKE_MAX_Y. */
export const WAKE_FADE_Y = 4.5;
export const WAKE_CLAMP_LO = -0.8;
export const WAKE_CLAMP_HI = 1.6;
export const EVENT_MAX_Y = 12;
export const EVENT_FADE_Y = 9;
export { KELVIN_TAN, WAKE_NODES, WAVE_COUNT, MAX_WAVE_EVENTS };

const TAU = Math.PI * 2;

const v4Array = (n: number): THREE.Vector4[] => Array.from({ length: n }, () => new THREE.Vector4());

export class MacroSurfaceData {
  /** (dirX, dirZ, amplitude, k) */
  readonly waveA = v4Array(WAVE_COUNT);
  /** (steepness, phase at time t in [0, 2pi), wavelength, 0) */
  readonly waveB = v4Array(WAVE_COUNT);
  /** Cull box per active trail: (minX, minZ, maxX, maxZ) */
  readonly trailBox = v4Array(MAX_BOATS);
  /** (node count, boat id, 0, 0) */
  readonly trailInfo = v4Array(MAX_BOATS);
  /** Per node, newest first: (x, z, y, speed) */
  readonly nodeA = v4Array(MAX_BOATS * WAKE_NODES);
  /** (beam, strength, age, path length from the newest node) */
  readonly nodeB = v4Array(MAX_BOATS * WAKE_NODES);
  /** (x, z, baseY, shape: 0 ring, 1 bore) */
  readonly eventA = v4Array(MAX_WAVE_EVENTS);
  /** (dirX, dirZ, front distance, amplitude * envelope [* ring spread]) */
  readonly eventB = v4Array(MAX_WAVE_EVENTS);
  /** (width, halfSpan, 0, 0) */
  readonly eventC = v4Array(MAX_WAVE_EVENTS);
  trailCount = 0;
  eventCount = 0;

  pack(field: WaterField, t: number): void {
    this.packWaves(field, t);
    this.packWakes(field, t);
    this.packEvents(field, t);
  }

  private packWaves(field: WaterField, t: number): void {
    for (let i = 0; i < WAVE_COUNT; i++) {
      const w = field.waves[i]!;
      this.waveA[i]!.set(w.dirX, w.dirZ, w.amplitude, w.k);
      let phase = (w.phase - w.omega * t) % TAU;
      if (phase < 0) phase += TAU;
      this.waveB[i]!.set(w.steepness, phase, TAU / w.k, 0);
    }
  }

  private packWakes(field: WaterField, t: number): void {
    let slot = 0;
    for (let b = 0; b < field.wakes.length && slot < MAX_BOATS; b++) {
      const trail = field.wakes[b]!;
      if (trail.count < 2) continue;
      const newest = trail.nodes[trail.head]!;
      // Every node is at least as old as the newest one, so an old head silences the trail.
      if (t - newest.t > WAKE_MAX_AGE) continue;
      const base = slot * WAKE_NODES;
      let travelled = 0;
      let minX = newest.x;
      let maxX = newest.x;
      let minZ = newest.z;
      let maxZ = newest.z;
      let count = 0;
      let prevX = newest.x;
      let prevZ = newest.z;
      for (let k = 0; k < trail.count; k++) {
        const node = trail.nodes[(trail.head - k + WAKE_NODES) % WAKE_NODES]!;
        // A non-finite node ends the trail here, so it cannot turn drawn vertices into NaN.
        if (!Number.isFinite(node.x + node.y + node.z + node.speed + node.beam + node.strength + node.t)) break;
        if (k > 0) {
          const len = Math.hypot(node.x - prevX, node.z - prevZ);
          if (len > 40) break; // teleport: the CPU stops the trail here
          if (len > 1e-3) travelled += len;
        }
        this.nodeA[base + k]!.set(node.x, node.z, node.y, node.speed);
        this.nodeB[base + k]!.set(node.beam, node.strength, t - node.t, travelled);
        if (node.x < minX) minX = node.x;
        if (node.x > maxX) maxX = node.x;
        if (node.z < minZ) minZ = node.z;
        if (node.z > maxZ) maxZ = node.z;
        prevX = node.x;
        prevZ = node.z;
        count++;
      }
      if (count < 2) continue;
      this.trailBox[slot]!.set(
        Math.max(minX - WAKE_REACH, newest.x - WAKE_RANGE),
        Math.max(minZ - WAKE_REACH, newest.z - WAKE_RANGE),
        Math.min(maxX + WAKE_REACH, newest.x + WAKE_RANGE),
        Math.min(maxZ + WAKE_REACH, newest.z + WAKE_RANGE),
      );
      this.trailInfo[slot]!.set(count, b, 0, 0);
      slot++;
    }
    this.trailCount = slot;
  }

  private packEvents(field: WaterField, t: number): void {
    let slot = 0;
    for (let i = 0; i < field.events.length && slot < MAX_WAVE_EVENTS; i++) {
      const e = field.events[i]!;
      if (!e.active) continue;
      const age = t - e.t0;
      if (!(age >= 0 && age <= e.duration)) continue;
      if (!Number.isFinite(e.x + e.z + e.baseY + e.dirX + e.dirZ + e.speed + e.amplitude + e.halfSpan + e.width)) {
        continue;
      }
      const envelope = smoothstep(0, 0.35, age) * (1 - smoothstep(e.duration * 0.65, e.duration, age));
      if (envelope <= 0) continue;
      const front = e.speed * age;
      const spread = e.shape === 'ring' ? 1 / (1 + front / 70) : 1;
      this.eventA[slot]!.set(e.x, e.z, e.baseY, e.shape === 'ring' ? 0 : 1);
      this.eventB[slot]!.set(e.dirX, e.dirZ, front, e.amplitude * envelope * spread);
      this.eventC[slot]!.set(Math.max(0.1, e.width), e.halfSpan, 0, 0);
      slot++;
    }
    this.eventCount = slot;
  }

  /**
   * JavaScript transcription of the shader's wake loop over the packed arrays. It exists so a Node
   * test can prove the packing is faithful; the shader itself is verified on the GPU.
   */
  wakeHeightPacked(x: number, y: number, z: number): number {
    let total = 0;
    for (let t = 0; t < this.trailCount; t++) {
      const box = this.trailBox[t]!;
      if (x < box.x || z < box.y || x > box.z || z > box.w) continue;
      const count = this.trailInfo[t]!.x;
      const base = t * WAKE_NODES;
      let bestD2 = WAKE_REACH * WAKE_REACH;
      let bestK = -1;
      let bestU = 0;
      for (let k = 1; k < count; k++) {
        const prev = this.nodeA[base + k - 1]!;
        const node = this.nodeA[base + k]!;
        const ax = node.x - prev.x;
        const az = node.y - prev.y;
        const len2 = ax * ax + az * az;
        if (len2 <= 1e-6) continue;
        const u = clamp(((x - prev.x) * ax + (z - prev.y) * az) / len2, 0, 1);
        const px = x - (prev.x + ax * u);
        const pz = z - (prev.y + az * u);
        const d2 = px * px + pz * pz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestK = k;
          bestU = u;
        }
      }
      if (bestK < 0) continue;
      const prev = this.nodeA[base + bestK - 1]!;
      const node = this.nodeA[base + bestK]!;
      const meta = this.nodeB[base + bestK]!;
      if (Math.abs(y - node.z) > WAKE_MAX_Y) continue;
      const age = meta.z;
      if (age > WAKE_MAX_AGE) continue;
      const len = Math.hypot(node.x - prev.x, node.y - prev.y);
      const along = this.nodeB[base + bestK - 1]!.w + len * bestU;
      const lateral = Math.sqrt(bestD2);
      const amp = 0.6 * Math.min(1.3, node.w / 55) * meta.y * Math.exp(-along / 70) *
        smoothstep(1, 8, along) * (1 - smoothstep(2.4, 4, age)) *
        (1 - smoothstep(WAKE_FADE_Y, WAKE_MAX_Y, Math.abs(y - node.z)));
      if (amp < 0.005) continue;
      const arm = Math.min(22, meta.x * 0.5 + KELVIN_TAN * along);
      const ridge = (lateral - arm) / 1.5;
      total += amp * Math.exp(-ridge * ridge);
      const core = arm * 0.62;
      if (lateral < core) {
        const q = lateral / core;
        total -= amp * 0.28 * (1 - q * q);
      }
    }
    return clamp(total, WAKE_CLAMP_LO, WAKE_CLAMP_HI);
  }

  eventHeightPacked(x: number, y: number, z: number): number {
    let total = 0;
    for (let i = 0; i < this.eventCount; i++) {
      const a = this.eventA[i]!;
      const b = this.eventB[i]!;
      const c = this.eventC[i]!;
      if (Math.abs(y - a.z) > EVENT_MAX_Y) continue;
      const level = 1 - smoothstep(EVENT_FADE_Y, EVENT_MAX_Y, Math.abs(y - a.z));
      const width = c.x;
      const halfSpan = c.y;
      const front = b.z;
      const dx = x - a.x;
      const dz = z - a.y;
      if (a.w < 0.5) {
        const d = Math.hypot(dx, dz);
        if (d > halfSpan) continue;
        const g1 = (d - front) / width;
        const g2 = (d - front + 2.2 * width) / width;
        const edge = 1 - smoothstep(halfSpan * 0.75, halfSpan, d);
        total += b.w * level * edge * (Math.exp(-g1 * g1) - 0.35 * Math.exp(-g2 * g2));
      } else {
        const along = dx * b.x + dz * b.y;
        const across = Math.abs(dx * -b.y + dz * b.x);
        if (across > halfSpan) continue;
        const g1 = (along - front) / width;
        const g2 = (along - front + 2.6 * width) / (width * 1.4);
        const edge = 1 - smoothstep(halfSpan * 0.8, halfSpan, across);
        total += b.w * level * edge * (Math.exp(-g1 * g1) + 0.3 * Math.exp(-g2 * g2));
      }
    }
    return total;
  }
}
