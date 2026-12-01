/** Wake surfing (spec 2.5): calm trough 12-48 m behind a rival cuts drag, adds pull and trickle-charges fuel. */
import { clamp, saturate, smoothstep } from '../core/math';
import { KELVIN_TAN } from '../water/AnalyticalWaves';
import type { SimContext } from './internal';
import { addFuel } from './OverdriveSystem';
import { SLIP_FUEL_RATE, SLIP_MAX, SLIP_MIN } from './tuning';

import { MAX_BOATS } from '../core/types';

const target = new Float64Array(MAX_BOATS);

export function updateSlipstream(ctx: SimContext, dt: number): void {
  const boats = ctx.dyns;
  const n = boats.length;
  for (let i = 0; i < n; i++) target[i] = 0;
  const reach2 = (SLIP_MAX + 8) * (SLIP_MAX + 8);
  for (let j = 0; j < n; j++) {
    const lead = boats[j]!;
    const ls = lead.state;
    if (lead.ghost || ls.speed < 18 || ls.airborne || ls.frozen) continue;
    const hl = Math.sqrt(lead.fx * lead.fx + lead.fz * lead.fz) || 1;
    const lfx = lead.fx / hl;
    const lfz = lead.fz / hl;
    // horizontal right of the leader
    const lrx = -lfz;
    const lrz = lfx;
    for (let i = 0; i < n; i++) {
      if (i === j) continue;
      const fol = boats[i]!;
      const fs = fol.state;
      const dx = fs.position.x - ls.position.x;
      const dz = fs.position.z - ls.position.z;
      if (dx * dx + dz * dz > reach2) continue;
      const behind = -(dx * lfx + dz * lfz);
      if (behind < SLIP_MIN - 4 || behind > SLIP_MAX + 4) continue;
      if (Math.abs(fs.position.y - ls.position.y) > 3.5) continue;
      const lateral = dx * lrx + dz * lrz;
      // The calm trough is the inner ~55% of the Kelvin wedge.
      const core = Math.min(12, (fol.spec.beam * 0.5 + KELVIN_TAN * behind) * 0.55 + 1.2);
      const side = 1 - Math.abs(lateral) / core;
      if (side <= 0) continue;
      const range = smoothstep(SLIP_MIN - 4, SLIP_MIN + 2, behind) * (1 - smoothstep(SLIP_MAX - 6, SLIP_MAX + 4, behind));
      const strength = Math.sqrt(side) * range * saturate(ls.speed / 40);
      if (strength > target[i]!) target[i] = strength;
    }
  }
  const k = 1 - Math.exp(-dt * 3.5);
  for (let i = 0; i < n; i++) {
    const b = boats[i]!;
    const s = b.state;
    s.slipstream += (target[i]! - s.slipstream) * k;
    if (s.slipstream < 0.002) s.slipstream = 0;
    if (s.slipstream > 0.05 && !s.airborne) {
      addFuel(b, SLIP_FUEL_RATE * s.slipstream * dt, false);
    }
    s.slipstream = clamp(s.slipstream, 0, 1);
  }
}
