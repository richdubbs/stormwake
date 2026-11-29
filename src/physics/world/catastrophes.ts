/**
 * Mid-race catastrophes (barge drop, bridge collapse): armed by the leader's progress, a falling phase, then a
 * permanent aftermath. The tsunami/bore itself is a WaterField event; this adds the splash and a shove.
 */
import type { SimContext } from '../internal';
import { emit } from './common';

const SPLASH_SIZE = 20; // m, scripted splash at the impact point
const SHOVE_RADIUS = 60; // m around the splashdown
const SHOVE_OUT = 6; // m/s outward at the centre
const SHOVE_UP = 5; // m/s upward at the centre
const SHOVE_VERTICAL_REACH = 25; // m: boats on another level are not shoved

export interface CatastropheSystem {
  /** Impact when the fall is over. */
  beginTick(): void;
  setLeaderProgress(lap: number, mainS: number): void;
}

export function createCatastrophes(ctx: SimContext): CatastropheSystem {
  const defs = ctx.layout.catastrophes;
  const runtime = ctx.world.catastrophes;
  const n = defs.length;

  function impact(i: number): void {
    const def = defs[i]!;
    runtime[i]!.phase = 2;
    emit(ctx, 'catastrophe', -1, 1, def.x, def.y, def.z, i, 0, def.name);
    for (let k = 0; k < def.waves.length; k++) ctx.water.addEvent(def.waves[k]!, ctx.time);
    emit(ctx, 'splash', -1, SPLASH_SIZE, def.x, def.y, def.z);
    const boats = ctx.dyns;
    for (let k = 0; k < boats.length; k++) {
      const b = boats[k]!;
      const s = b.state;
      if (s.frozen) continue;
      const dx = s.position.x - def.x;
      const dz = s.position.z - def.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d >= SHOVE_RADIUS || Math.abs(s.position.y - def.y) > SHOVE_VERTICAL_REACH) continue;
      const fall = 1 - d / SHOVE_RADIUS;
      const out = d > 1e-3 ? (SHOVE_OUT * fall) / d : 0;
      const m = b.hull.mass;
      b.impulse(
        dx * out * m, SHOVE_UP * fall * m, dz * out * m, s.position.x, s.position.y, s.position.z,
      );
    }
  }

  return {
    beginTick() {
      for (let i = 0; i < n; i++) {
        const r = runtime[i]!;
        if (r.phase === 1 && ctx.time >= r.impactAt) impact(i);
      }
    },
    setLeaderProgress(lap, mainS) {
      for (let i = 0; i < n; i++) {
        const r = runtime[i]!;
        if (r.phase !== 0) continue;
        const def = defs[i]!;
        if (lap > def.triggerLap || (lap === def.triggerLap && mainS >= def.triggerS)) {
          r.phase = 1;
          r.triggeredAt = ctx.time;
          r.impactAt = ctx.time + def.impactDelay;
          emit(ctx, 'catastrophe', -1, 0, def.x, def.y, def.z, i, 0, def.name);
        }
      }
    },
  };
}
