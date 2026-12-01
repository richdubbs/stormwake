/** Gameplay events -> dynamic water ripples and camera-lens water. Particles bind to the bus themselves. */
import type { EventBus, GameEvent } from '../core/EventBus';
import { saturate } from '../core/math';
import { createCatastropheEcho } from '../rendering/vfx/events';
import type { Stage } from './Stage';

/** How the course on screen limits the water thrown on the lens. Only the music-reactive course limits anything. */
export interface LensRules {
  trip: boolean;
  /** Resolved Reduce Flashing. */
  reduce: boolean;
}

const OPEN_RULES: Readonly<LensRules> = { trip: false, reduce: false };
/** The most the lens takes from The Drop (nothing under Reduce Flashing). */
export const DROP_DRENCH_CAP = 0.25;
/** The most one landing, splash or explosion puts on the lens on that course under Reduce Flashing. */
export const REDUCED_DRENCH_CAP = 0.35;

/** A landing or splash amount under the course's rules. */
export function lensAmount(amount: number, rules: Readonly<LensRules>): number {
  return rules.trip && rules.reduce ? Math.min(amount, REDUCED_DRENCH_CAP) : amount;
}

/** The water a catastrophe impact puts on the lens before distance falloff. */
export function catastropheDrench(rules: Readonly<LensRules>): number {
  if (!rules.trip) return 0.9;
  return rules.reduce ? 0 : DROP_DRENCH_CAP;
}

/** followsPlayer: true while the camera is on boat 0, so its landings may reach the lens. */
export function bindEffects(
  bus: EventBus, stage: Stage, followsPlayer: () => boolean, rules: () => Readonly<LensRules> = () => OPEN_RULES,
): () => void {
  // A catastrophe also emits a 'splash' at the same point for audio: its geyser, ripple and drench count once.
  const echo = createCatastropheEcho();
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
    if (d < reach && amount > 0) stage.pipeline.addLensWater(amount * (1 - 0.5 * (d / reach)));
  };
  const off = [
    bus.on('slam', (e) => {
      ripple(e, 3.5, 0.2 + 0.6 * saturate(e.value));
      if (e.boat === 0 && e.value > 0.55 && followsPlayer()) {
        stage.pipeline.addLensWater(lensAmount(0.3 * e.value, rules()));
      }
    }),
    bus.on('land', (e) => {
      ripple(e, 4.5, 0.5 + 0.2 * e.value);
      if (e.boat === 0 && e.value > 0 && followsPlayer()) {
        stage.pipeline.addLensWater(lensAmount(e.value >= 2 ? 0.7 : 0.35, rules()));
      }
    }),
    bus.on('vault', (e) => ripple(e, 3, 0.35)),
    bus.on('break', (e) => ripple(e, 3, 0.4)),
    bus.on('splash', (e) => {
      if (echo.isEcho(e)) return;
      // value is the splash size in metres. The Surge Vault stern burst is small; set pieces are not.
      if (e.value < 10) {
        ripple(e, 3, 0.35);
        return;
      }
      ripple(e, 9, 1.1);
      drench(e, 35, lensAmount(0.75, rules()));
    }),
    bus.on('explode', (e) => {
      ripple(e, 10, 1.1);
      drench(e, 28, lensAmount(0.8, rules()));
    }),
    bus.on('catastrophe', (e) => {
      echo.impact(e);
      if (e.value !== 1) return;
      ripple(e, 14, 1.1);
      drench(e, 120, catastropheDrench(rules()));
    }),
  ];
  return () => { for (const f of off) f(); };
}
