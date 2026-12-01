/**
 * Mid-race catastrophes (barge drop, bridge collapse, the Drop): armed by the leader's progress, a falling phase, then a
 * permanent aftermath. The tsunami/bore itself is a WaterField event; this adds the splash and a shove.
 * Kind 'drop' lands on the music: its impact is rounded up to the next bar line of the beat clock.
 */
import { nextBarTime } from '../../core/beatClock';
import type { SimContext } from '../internal';
import { emit } from './common';

const SPLASH_SIZE = 20; // m, scripted splash at the impact point
const SHOVE_RADIUS = 60; // m around the splashdown
const SHOVE_OUT = 6; // m/s outward at the centre
const SHOVE_UP = 5; // m/s upward at the centre
const SHOVE_VERTICAL_REACH = 25; // m: boats on another level are not shoved
/** value2 of the scripted impact 'splash' (see impact()). */
export const SCRIPTED_SPLASH = 1;
/** s: float slack so that a bar-locked impact fires on the bar's own tick, not the one after. */
const BAR_SLACK = 1e-4;

export interface CatastropheSystem {
  /** Impact when the fall is over. */
  beginTick(): void;
  setLeaderProgress(lap: number, mainS: number): void;
  /**
   * A network client's copy of the host's trigger, with its exact times. In time, it impacts on the host's tick. Late
   * (after a reconnect) the course changes at once: the waves are timed from the real impact and nobody is shoved.
   */
  apply(i: number, triggeredAt: number, impactAt: number): void;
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
    // Tagged (value2 = 1): the 'catastrophe' event above already stands for this impact's geyser, ripple and lens
    // drench, so the effect handlers of 'splash' skip a tagged one. Audio still layers its big splash.
    emit(ctx, 'splash', -1, SPLASH_SIZE, def.x, def.y, def.z, -1, SCRIPTED_SPLASH);
    const boats = ctx.dyns;
    for (let k = 0; k < boats.length; k++) {
      const b = boats[k]!;
      const s = b.state;
      if (s.frozen || b.external !== null) continue;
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

  const slackOf = (i: number): number => (defs[i]!.kind === 'drop' ? BAR_SLACK : 0);

  return {
    beginTick() {
      for (let i = 0; i < n; i++) {
        const r = runtime[i]!;
        if (r.phase === 1 && ctx.time >= r.impactAt - slackOf(i)) impact(i);
      }
    },
    apply(i, triggeredAt, impactAt) {
      const r = runtime[i];
      if (!r || r.phase === 2) return;
      const def = defs[i]!;
      r.triggeredAt = triggeredAt;
      r.impactAt = impactAt;
      if (ctx.time < impactAt - slackOf(i)) {
        if (r.phase === 0) {
          r.phase = 1;
          emit(ctx, 'catastrophe', -1, 0, def.x, def.y, def.z, i, 0, def.name);
        }
        return;
      }
      r.phase = 2;
      for (let k = 0; k < def.waves.length; k++) ctx.water.addEvent(def.waves[k]!, impactAt);
      emit(ctx, 'catastrophe', -1, 1, def.x, def.y, def.z, i, 0, def.name);
    },
    setLeaderProgress(lap, mainS) {
      for (let i = 0; i < n; i++) {
        const r = runtime[i]!;
        if (r.phase !== 0) continue;
        const def = defs[i]!;
        if (lap > def.triggerLap || (lap === def.triggerLap && mainS >= def.triggerS)) {
          r.phase = 1;
          r.triggeredAt = ctx.time;
          r.impactAt = def.kind === 'drop' ? nextBarTime(ctx.time + def.impactDelay) : ctx.time + def.impactDelay;
          emit(ctx, 'catastrophe', -1, 0, def.x, def.y, def.z, i, 0, def.name);
        }
      }
    },
  };
}
