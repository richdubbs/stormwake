/** Breakable boxes (scaffolds, barricades, rafts, masonry): Aegis hulls shatter them cleanly, others pay in speed. */
import type { BoatDyn, SimContext } from '../internal';
import { emit, hullHi, hullLo, spin, surfaceOffset } from './common';
import { boxContact } from './boxes';
import type { BoxSet } from './poses';

const CLEAN_KEEP = 0.97; // horizontal speed kept by an Aegis smash
const PLAIN_KEEP = 0.7;
const JOLT = 1.2; // rad/s of random angular kick for a plain hit

export function createDestructibles(ctx: SimContext, set: BoxSet): (b: BoatDyn) => void {
  const n = set.n;
  const destroyed = ctx.world.destroyed;
  const rng = ctx.rng;

  return (b) => {
    const s = b.state;
    if (n === 0 || s.frozen) return;
    const px = s.position.x;
    const pz = s.position.z;
    let lo = NaN;
    let hi = 0;
    let dyn = 0;
    for (let i = 0; i < n; i++) {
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
      }
      const base = set.y[i]! + dyn;
      if (hi < base - 0.5 || lo > base + set.height[i]!) continue;
      if (boxContact(b, set, i) <= 0) continue;
      destroyed[i] = 1;
      const clean = s.aegis;
      const keep = clean ? CLEAN_KEEP : PLAIN_KEEP;
      s.velocity.x *= keep;
      s.velocity.z *= keep;
      if (!clean) spin(b, (rng() - 0.5) * JOLT, (rng() - 0.5) * 2 * JOLT, (rng() - 0.5) * 2 * JOLT);
      emit(ctx, 'break', b.id, clean ? 1 : 0, set.x[i]!, base + set.height[i]! * 0.5, set.z[i]!, i);
    }
  };
}
