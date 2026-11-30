/**
 * Optional wiring from gameplay events to effects. Use either this OR manual burst() calls for the
 * same events, not both. Payloads are documented at the top of core/EventBus.ts.
 */
import * as THREE from 'three/webgpu';
import { clamp, saturate } from '../../core/math';
import type { BoatState } from '../../core/types';
import type { EventBus, GameEvent } from '../../core/EventBus';
import type { BurstType } from './bursts';
import { COLOR_PICKUP_BLUE, COLOR_PICKUP_CRIMSON, COLOR_PICKUP_GOLD } from './constants';

export interface VFXEventSink {
  readonly boats: readonly BoatState[];
  emit(
    kind: BurstType, x: number, y: number, z: number, intensity: number,
    dx: number, dy: number, dz: number, color?: number,
  ): void;
  resetBoatHistory(id: number): void;
}

const PICKUP_COLORS = [COLOR_PICKUP_BLUE, COLOR_PICKUP_CRIMSON, COLOR_PICKUP_GOLD] as const;

/**
 * Geyser intensity whose water column stands `height` metres tall. Fitted to GPU readback of the 99th
 * percentile peak: 24 m at 1, 32 m at 1.5, 39 m at 2.
 */
export const geyserIntensity = (height: number): number => clamp((height - 9) / 15, 0.5, 2);

export function bindVFXEvents(target: VFXEventSink, bus: EventBus): () => void {
  const at = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  const side = new THREE.Vector3();

  const boatOf = (id: number): BoatState | undefined => target.boats[id];

  /** Event position (falling back to the boat) and the boat's velocity. */
  const locate = (e: GameEvent): boolean => {
    const boat = e.boat >= 0 ? boatOf(e.boat) : undefined;
    velocity.set(0, 0, 0);
    if (boat) velocity.copy(boat.velocity);
    if (e.x !== 0 || e.y !== 0 || e.z !== 0) at.set(e.x, e.y, e.z);
    else if (boat) at.copy(boat.position);
    else return false;
    return true;
  };

  const emit = (kind: BurstType, intensity: number, v: THREE.Vector3, color?: number): void => {
    target.emit(kind, at.x, at.y, at.z, intensity, v.x, v.y, v.z, color);
  };

  const off = [
    bus.on('slam', (e) => {
      if (e.value > 0.22 && locate(e)) emit('splash', saturate(e.value * 0.85), velocity);
    }),
    bus.on('land', (e) => {
      if (!locate(e)) return;
      const boat = boatOf(e.boat);
      if (e.value === 0) {
        // Clean skim: twin wing-shaped arcs off both chines.
        if (boat) {
          side.set(1, 0, 0).applyQuaternion(boat.quaternion);
          for (let sign = -1; sign <= 1; sign += 2) {
            target.emit(
              'spray', at.x + side.x * sign * boat.spec.beam * 0.6, at.y, at.z + side.z * sign * boat.spec.beam * 0.6,
              0.75, side.x * sign * 3 + velocity.x * 0.6, 2.2, side.z * sign * 3 + velocity.z * 0.6,
            );
          }
        }
        emit('splash', 0.3, velocity);
      } else {
        emit('crown', e.value >= 2 ? 1.15 : 0.7, velocity);
      }
    }),
    bus.on('vault', (e) => {
      if (locate(e)) emit('splash', e.value === 4 ? 0.2 : 0.42, velocity);
    }),
    bus.on('collide:wall', (e) => {
      if (locate(e)) emit('sparks', saturate(0.2 + e.value), velocity);
    }),
    bus.on('collide:boat', (e) => {
      if (!locate(e) || e.value < 0.08) return;
      emit('sparks', saturate(e.value * 0.7), velocity);
      emit('splash', saturate(e.value * 0.5), velocity);
    }),
    bus.on('aegis', (e) => {
      if (!locate(e)) return;
      emit('sparks', 1, velocity);
      emit('splash', 0.75, velocity);
    }),
    bus.on('break', (e) => {
      if (locate(e)) emit('wood', e.value === 1 ? 1 : 0.65, velocity);
    }),
    bus.on('explode', (e) => {
      // value is the blast radius in metres.
      if (locate(e)) {
        velocity.set(0, 0, 0);
        emit('explosion', clamp(e.value / 8, 0.7, 1.7), velocity);
      }
    }),
    bus.on('splash', (e) => {
      // value is the splash size in metres.
      if (!locate(e)) return;
      velocity.set(0, 0, 0);
      if (e.value >= 14) emit('geyser', geyserIntensity(e.value), velocity);
      else emit('crown', clamp(e.value / 12, 0.25, 2), velocity);
    }),
    bus.on('wakejump', (e) => {
      if (locate(e)) emit('splash', 0.45, velocity);
    }),
    bus.on('pickup', (e) => {
      if (locate(e)) emit('embers', 0.55, velocity, PICKUP_COLORS[e.value] ?? COLOR_PICKUP_BLUE);
    }),
    bus.on('superstart', (e) => {
      if (e.value <= 0 || !locate(e)) return;
      emit('splash', e.value >= 2 ? 1 : 0.5, velocity);
      emit('embers', e.value >= 2 ? 1 : 0.4, velocity, e.boat >= 0 ? e.boat : undefined);
    }),
    bus.on('catastrophe', (e) => {
      if (e.value !== 1 || !locate(e)) return;
      velocity.set(0, 0, 0);
      emit('geyser', 1.5, velocity);
      emit('mist', 1, velocity);
    }),
    bus.on('reset', (e) => {
      if (e.boat >= 0) target.resetBoatHistory(e.boat);
    }),
  ];

  return () => {
    for (const unsubscribe of off) unsubscribe();
  };
}
