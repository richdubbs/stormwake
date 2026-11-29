/** Boost canisters (spec 2.3): fuel cells and the gold core, grabbed by proximity, respawning on a timer. */
import type { BoatDyn, SimContext } from '../internal';
import {
  GOLD_HYPER_SURGE, PICKUP_FUEL, PICKUP_GRAB_LATERAL, PICKUP_GRAB_VERTICAL, PICKUP_RESPAWN,
} from '../tuning';
import { emit } from './common';
import type { PickupSet } from './poses';

export function createPickups(ctx: SimContext, set: PickupSet): (b: BoatDyn) => void {
  const { n, x, y, z, kind } = set;
  const ready = ctx.world.pickupReadyAt;
  const G = PICKUP_GRAB_LATERAL;
  const G2 = G * G;

  return (b) => {
    const s = b.state;
    if (n === 0 || s.frozen || s.finished) return;
    const px = s.position.x;
    const py = s.position.y;
    const pz = s.position.z;
    const t = ctx.time;
    for (let i = 0; i < n; i++) {
      const dx = px - x[i]!;
      if (dx > G || dx < -G) continue;
      const dz = pz - z[i]!;
      if (dz > G || dz < -G || dx * dx + dz * dz >= G2) continue;
      if (t < ready[i]!) continue;
      const dy = py - y[i]!;
      if (dy > PICKUP_GRAB_VERTICAL || dy < -PICKUP_GRAB_VERTICAL) continue;
      const k = kind[i]!;
      if (k === 2) ctx.grantGold(b, GOLD_HYPER_SURGE);
      else ctx.giveFuel(b, PICKUP_FUEL[k]!, true);
      ready[i] = t + PICKUP_RESPAWN[k]!;
      emit(ctx, 'pickup', b.id, k, x[i]!, y[i]!, z[i]!, i);
    }
  };
}
