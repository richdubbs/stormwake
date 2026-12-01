/** Breakable boxes (scaffolds, barricades, rafts, masonry): Aegis hulls shatter them cleanly, others pay in speed. */
import type { BoatDyn, SimContext } from '../internal';
import { emit, hullHi, hullLo, spin, surfaceOffset } from './common';
import { boxContact } from './boxes';
import type { BoxSet } from './poses';

const CLEAN_KEEP = 0.97; // horizontal speed kept by an Aegis smash
const PLAIN_KEEP = 0.7;
const JOLT = 1.2; // rad/s of random angular kick for a plain hit
/** s a break made by a remote boat's proxy stands before it is undone, unless the owner's claim confirms it. */
export const PROVISIONAL_BREAK_S = 0.7;
/** A remote break older than this is applied without its event: it is no longer news. */
const RECENT_BREAK_S = 1;

export interface DestructibleSystem {
  /** The owned boat's hit. */
  touch(b: BoatDyn): void;
  /**
   * A remote boat's proxy drives through: the prop breaks provisionally and nobody is slowed, so a follower does not
   * hit a barricade the leader has already smashed on its own machine.
   */
  proxySweep(b: BoatDyn): void;
  /** Undo provisional breaks nobody confirmed. */
  beginTick(): void;
  /** Another machine's break. `at` is its sim time, `by` the breaker's boat id (-1: from the ledger, silent). */
  apply(i: number, at: number, by: number): boolean;
  /** The prop is back (a network client following the host's ledger). */
  restore(i: number): boolean;
  isProvisional(i: number): boolean;
}

export function createDestructibles(ctx: SimContext, set: BoxSet): DestructibleSystem {
  const n = set.n;
  const destroyed = ctx.world.destroyed;
  const rng = ctx.rng;
  /** Sim time at which a provisional break is undone, 0 when the break (if any) is final. */
  const until = new Float64Array(n);
  let provisional = 0;

  /** The first intact box the hull touches from index `from` on, or -1. */
  function hit(b: BoatDyn, from: number): number {
    const s = b.state;
    const px = s.position.x;
    const pz = s.position.z;
    let lo = NaN;
    let hi = 0;
    let dyn = 0;
    for (let i = from; i < n; i++) {
      if (destroyed[i] === 1) continue;
      const r = set.reach[i]!;
      const dx = px - set.x[i]!;
      if (dx > r || dx < -r) continue;
      const dz = pz - set.z[i]!;
      if (dz > r || dz < -r) continue;
      if (lo !== lo) {
        lo = hullLo(b);
        hi = hullHi(b);
        dyn = surfaceOffset(b);
        waveY = dyn;
      }
      const base = set.y[i]! + dyn;
      if (hi < base - 0.5 || lo > base + set.height[i]!) continue;
      if (boxContact(b, set, i) <= 0) continue;
      return i;
    }
    return -1;
  }
  /** surfaceOffset() of the last hit() that got as far as a height test. */
  let waveY = 0;

  return {
    touch(b) {
      const s = b.state;
      if (n === 0 || s.frozen) return;
      for (let i = hit(b, 0); i >= 0; i = hit(b, i + 1)) {
        const base = set.y[i]! + waveY;
        destroyed[i] = 1;
        const clean = s.aegis;
        const keep = clean ? CLEAN_KEEP : PLAIN_KEEP;
        s.velocity.x *= keep;
        s.velocity.z *= keep;
        if (!clean) spin(b, (rng() - 0.5) * JOLT, (rng() - 0.5) * 2 * JOLT, (rng() - 0.5) * 2 * JOLT);
        emit(ctx, 'break', b.id, clean ? 1 : 0, set.x[i]!, base + set.height[i]! * 0.5, set.z[i]!, i);
      }
    },
    proxySweep(b) {
      const s = b.state;
      if (n === 0 || s.frozen) return;
      for (let i = hit(b, 0); i >= 0; i = hit(b, i + 1)) {
        const base = set.y[i]! + waveY;
        destroyed[i] = 1;
        until[i] = ctx.time + PROVISIONAL_BREAK_S;
        provisional++;
        emit(ctx, 'break', b.id, s.aegis ? 1 : 0, set.x[i]!, base + set.height[i]! * 0.5, set.z[i]!, i);
      }
    },
    beginTick() {
      if (provisional === 0) return;
      for (let i = 0; i < n; i++) {
        if (until[i]! > 0 && ctx.time >= until[i]!) {
          until[i] = 0;
          destroyed[i] = 0;
          provisional--;
        }
      }
    },
    apply(i, at, by) {
      if (!(i >= 0 && i < n)) return false;
      if (until[i]! > 0) {
        // The owner confirms what the proxy already showed: no second event.
        until[i] = 0;
        provisional--;
        return true;
      }
      if (destroyed[i] === 1) return false;
      destroyed[i] = 1;
      if (by >= 0 && ctx.time - at <= RECENT_BREAK_S) {
        const clean = ctx.dyns[by]?.state.aegis ?? false;
        emit(ctx, 'break', by, clean ? 1 : 0, set.x[i]!, set.y[i]! + set.height[i]! * 0.5, set.z[i]!, i);
      }
      return true;
    },
    restore(i) {
      if (!(i >= 0 && i < n) || destroyed[i] !== 1) return false;
      if (until[i]! > 0) {
        until[i] = 0;
        provisional--;
      }
      destroyed[i] = 0;
      return true;
    },
    isProvisional: (i) => (until[i] ?? 0) > 0,
  };
}
