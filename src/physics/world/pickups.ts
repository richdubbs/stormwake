/**
 * Boost canisters (spec 2.3): fuel cells and the gold core, grabbed by proximity, respawning on a timer.
 *
 * Wave riding: a canister that is drawn floating is grabbed where it floats, at its authored height +
 * WaterField.floatOffset(). Which ones float is the drawing's own rule (scenery/dynamic/floating.ts pickupRides): the
 * surface canisters, and every canister on a beat course. Aerial cores keep their authored anchor.
 */
import { pickupRides } from '../../tracks/scenery/dynamic/floating';
import type { BoatDyn, SimContext } from '../internal';
import {
  GOLD_HYPER_SURGE, PICKUP_DEFAULT_HEIGHT, PICKUP_FUEL, PICKUP_GRAB_LATERAL, PICKUP_GRAB_VERTICAL, PICKUP_RESPAWN,
} from '../tuning';
import { emit } from './common';
import type { PickupSet } from './poses';

/** A remote grab older than this only moves the respawn time: no event. */
const RECENT_GRAB_S = 1;

export interface PickupSystem {
  /** The owned boat's grabs. */
  touch(b: BoatDyn): void;
  /**
   * Another machine's grab at sim time `at` by boat `by` (-1: from the ledger, no event). The canister only ever
   * comes back later, never sooner; the grabber's fuel is replicated with its boat, so none is granted here.
   */
  apply(i: number, at: number, by: number): boolean;
}

export function createPickups(ctx: SimContext, set: PickupSet): PickupSystem {
  const { n, x, y, z, kind, waveScale, mainS } = set;
  const rides = Uint8Array.from(
    ctx.layout.pickups, (p) => (pickupRides(ctx.water, p.h ?? PICKUP_DEFAULT_HEIGHT) ? 1 : 0),
  );
  const ready = ctx.world.pickupReadyAt;
  const G = PICKUP_GRAB_LATERAL;
  const G2 = G * G;

  /** Where canister i is at time t. */
  const heightAt = (i: number, t: number): number =>
    rides[i] === 1 ? y[i]! + ctx.water.floatOffset(x[i]!, y[i]!, z[i]!, t, waveScale[i]!, mainS[i]!) : y[i]!;

  const touch = (b: BoatDyn): void => {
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
      // Only now, with the hull in lateral range, is the wave motion worth working out.
      const atY = heightAt(i, t);
      const dy = py - atY;
      if (dy > PICKUP_GRAB_VERTICAL || dy < -PICKUP_GRAB_VERTICAL) continue;
      const k = kind[i]!;
      if (k === 2) ctx.grantGold(b, GOLD_HYPER_SURGE);
      else ctx.giveFuel(b, PICKUP_FUEL[k]!, true);
      ready[i] = t + PICKUP_RESPAWN[k]!;
      emit(ctx, 'pickup', b.id, k, x[i]!, atY, z[i]!, i);
    }
  };

  return {
    touch,
    apply(i, at, by) {
      if (!(i >= 0 && i < n)) return false;
      const k = kind[i]!;
      const next = at + PICKUP_RESPAWN[k]!;
      if (!(next > ready[i]!)) return false;
      ready[i] = next;
      if (by >= 0 && ctx.time - at <= RECENT_GRAB_S) {
        emit(ctx, 'pickup', by, k, x[i]!, heightAt(i, ctx.time), z[i]!, i);
      }
      return true;
    },
  };
}
