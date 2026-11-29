/** Gameplay events -> dynamic water ripples and camera-lens water. Particles bind to the bus themselves. */
import type { EventBus, GameEvent } from '../core/EventBus';
import { saturate } from '../core/math';
import type { Stage } from './Stage';

export function bindEffects(bus: EventBus, stage: Stage): () => void {
  const ripple = (e: GameEvent, radius: number, strength: number): void => {
    if (e.x === 0 && e.y === 0 && e.z === 0) return;
    stage.active?.water.addImpulse(e.x, e.z, radius, strength);
  };
  const distance = (e: GameEvent): number => {
    const c = stage.camera.position;
    return Math.hypot(e.x - c.x, e.y - c.y, e.z - c.z);
  };
  /** Drench the lens when something throws water close to the camera. */
  const drench = (e: GameEvent, reach: number, amount: number): void => {
    const d = distance(e);
    if (d < reach) stage.pipeline.addLensWater(amount * (1 - 0.5 * (d / reach)));
  };
  const off = [
    bus.on('slam', (e) => {
      ripple(e, 3.5, 0.2 + 0.6 * saturate(e.value));
      if (e.boat === 0 && e.value > 0.55) stage.pipeline.addLensWater(0.3 * e.value);
    }),
    bus.on('land', (e) => {
      ripple(e, 4.5, 0.5 + 0.2 * e.value);
      if (e.boat === 0 && e.value > 0) stage.pipeline.addLensWater(e.value >= 2 ? 0.7 : 0.35);
    }),
    bus.on('vault', (e) => ripple(e, 3, 0.35)),
    bus.on('break', (e) => ripple(e, 3, 0.4)),
    bus.on('splash', (e) => {
      ripple(e, 9, 1.1);
      drench(e, 35, 0.75);
    }),
    bus.on('explode', (e) => {
      ripple(e, 10, 1.1);
      drench(e, 28, 0.8);
    }),
    bus.on('catastrophe', (e) => {
      if (e.value !== 1) return;
      ripple(e, 14, 1.1);
      drench(e, 120, 0.9);
    }),
  ];
  return () => { for (const f of off) f(); };
}
