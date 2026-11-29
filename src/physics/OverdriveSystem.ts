/** Boost fuel, Overdrive ignition, the under-damped transformation spring and the Aegis hull state (spec 2.3). */
import { MAX_FUEL, type BoatInput } from '../core/types';
import type { BoatDyn, SimContext } from './internal';
import {
  AEGIS_MORPH_MIN, MORPH_OMEGA, MORPH_ZETA, OVERDRIVE_MIN_FUEL, OVERFLOW_KICK_SECONDS,
} from './tuning';

/** Add fuel; with overflowKick the part that does not fit becomes the +12% acceleration kick. */
export function addFuel(d: BoatDyn, seconds: number, overflowKick: boolean): void {
  const s = d.state;
  if (seconds <= 0) return;
  const room = MAX_FUEL - s.fuel;
  s.fuel = Math.min(MAX_FUEL, s.fuel + seconds);
  if (overflowKick && seconds > room + 1e-6) s.accelKick = OVERFLOW_KICK_SECONDS;
}

export function addGold(d: BoatDyn, hyperSeconds: number): void {
  const s = d.state;
  const wasFull = s.fuel >= MAX_FUEL - 1e-6;
  s.fuel = MAX_FUEL;
  s.hyperSurge = Math.min(s.hyperSurge + hyperSeconds, 6);
  if (wasFull) s.accelKick = OVERFLOW_KICK_SECONDS;
}

export function updateOverdrive(ctx: SimContext, d: BoatDyn, input: BoatInput, dt: number): void {
  const s = d.state;
  const can = !s.frozen && !s.finished && s.tumble <= 0 && (s.fuel > OVERDRIVE_MIN_FUEL || s.hyperSurge > 0);
  const want = input.boost && !s.frozen && !s.finished && s.tumble <= 0;

  if (!input.boost) d.odLatch = false;
  if (!s.overdrive) {
    if (want && can && !d.odLatch) {
      s.overdrive = true;
      emit(ctx, d, 'overdrive:on');
    }
  } else if (!want || (s.fuel <= 0 && s.hyperSurge <= 0)) {
    if (want) d.odLatch = true; // ran dry while held
    s.overdrive = false;
    emit(ctx, d, 'overdrive:off');
  } else if (s.hyperSurge > 0) {
    s.hyperSurge = Math.max(0, s.hyperSurge - dt);
  } else {
    s.fuel = Math.max(0, s.fuel - dt * d.hull.boostBurn);
    if (s.fuel <= 0) {
      s.overdrive = false;
      d.odLatch = true; // burned out while held: a fresh press is needed (no flicker on trickle fuel)
      emit(ctx, d, 'overdrive:off');
    }
  }

  // Under-damped spring: first reaches the target at MORPH_PEAK_TIME and overshoots by 12%.
  const target = s.overdrive ? 1 : 0;
  const acc = MORPH_OMEGA * MORPH_OMEGA * (target - s.morph) - 2 * MORPH_ZETA * MORPH_OMEGA * s.morphVelocity;
  s.morphVelocity += acc * dt;
  s.morph += s.morphVelocity * dt;
  if (s.morph < 0) {
    s.morph = 0;
    if (s.morphVelocity < 0) s.morphVelocity = 0;
  }
  s.aegis = s.overdrive && s.morph > AEGIS_MORPH_MIN;
  if (s.accelKick > 0) s.accelKick = Math.max(0, s.accelKick - dt);
}

function emit(ctx: SimContext, d: BoatDyn, type: 'overdrive:on' | 'overdrive:off'): void {
  const p = d.state.position;
  ctx.ev.x = p.x;
  ctx.ev.y = p.y;
  ctx.ev.z = p.z;
  ctx.bus.emit(type, d.id, 0, ctx.ev);
}
