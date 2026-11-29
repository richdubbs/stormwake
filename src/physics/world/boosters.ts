/** Booster regions (aqueduct jets, vortex lift, penstock): a push along the 3D track tangent. */
import { saturate } from '../../core/math';
import type { BoatDyn, SimContext } from '../internal';
import { KT } from '../units';

const RAMP_IN = 6; // m over which a booster fades in
const TAPER = 0.08; // last share of the region over which it fades out
const SPEED_SOFT = 4; // m/s below the cap over which the push fades out

export function createBoosters(ctx: SimContext): (b: BoatDyn) => void {
  const list = ctx.layout.boosters;
  const n = list.length;
  return (b) => {
    const s = b.state;
    if (n === 0 || s.frozen) return;
    const q = s.sample;
    if (s.cursor.branch < 0) return;
    const lateral = Math.abs(q.u);
    for (let i = 0; i < n; i++) {
      const bo = list[i]!;
      if (bo.branch !== s.cursor.branch || q.s < bo.s0 || q.s > bo.s1) continue;
      if (lateral > q.halfWidth) continue;
      const len = bo.s1 - bo.s0;
      const fade = saturate((q.s - bo.s0) / RAMP_IN) * saturate((bo.s1 - q.s) / (len * TAPER));
      const v = s.velocity;
      const room = saturate((bo.maxKt * KT - (v.x * q.tx + v.y * q.ty + v.z * q.tz)) / SPEED_SOFT);
      const a = bo.accel * fade * room;
      b.extAx += a * q.tx;
      b.extAy += a * q.ty;
      b.extAz += a * q.tz;
    }
  };
}
