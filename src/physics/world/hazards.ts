/**
 * Hazard Gauntlet objects (spec 2.7): mines, fuel drums and debris. Each detonates once, tumbles the boat that
 * hit it, shoves its neighbours and injects a shockwave ring into the water. Aegis hulls plough through drums
 * and debris (the explosion still happens); mines still hurt.
 */
import type { WaveEventSpec } from '../../core/types';
import type { BoatDyn, SimContext } from '../internal';
import { emit, HULL_DECK, surfaceOffset } from './common';
import type { HazardSet } from './poses';

const MINE = 0;

// Per kind: trigger radius, blast radius, horizontal speed kept, vertical kick, tumble time, spin range, wave amplitude.
const TRIGGER = [3.4, 3.0, 2.6] as const;
const BLAST = [14, 10, 4] as const;
const KEEP = [0.45, 0.55, 0.78] as const;
const KICK = [9, 7, 3] as const;
const TUMBLE = [1.5, 1.5, 0.5] as const;
// Spin about pitch and roll (rad/s), and about yaw: yaw stays small so a tumble never leaves the boat facing backwards.
const SPIN = [4.5, 4, 1.5] as const;
const YAW_SPIN = [1.4, 1.2, 0.5] as const;
const AMPLITUDE = [1.8, 1.3, 0.5] as const;
const AEGIS_KEEP = 0.9;
const HULL_BOTTOM = 0.4; // m below the reference point
const HIT_CEILING = 1.0; // m above the hazard's water line: a boat whose keel is higher than this clears it
const NEIGHBOUR_PUSH = 11; // m/s outward at the centre of the blast
const NEIGHBOUR_LIFT = 4;
const NEVER = 1e9;

export function createHazards(ctx: SimContext, set: HazardSet): (b: BoatDyn) => void {
  const { n, x, y, z, kind, lift, always } = set;
  const ready = ctx.world.hazardReadyAt;
  const world = ctx.world;
  const rng = ctx.rng;
  const shock: WaveEventSpec = {
    shape: 'ring', x: 0, z: 0, baseY: 0, dirX: 0, dirZ: 0, speed: 24, amplitude: 1, width: 3, halfSpan: 55,
    duration: 3, delay: 0,
  };

  const signed = (mag: number): number => (rng() < 0.5 ? -mag : mag);

  function detonate(i: number, hit: BoatDyn, surface: number): void {
    const k = kind[i]!;
    const hx = x[i]!;
    const hz = z[i]!;
    const hy = surface + lift[i]!;
    ready[i] = ctx.time + NEVER;
    emit(ctx, 'explode', hit.id, BLAST[k]!, hx, hy, hz, i);

    const s = hit.state;
    const v = s.velocity;
    if (s.aegis && k !== MINE) {
      v.x *= AEGIS_KEEP;
      v.z *= AEGIS_KEEP;
    } else {
      v.x *= KEEP[k]!;
      v.z *= KEEP[k]!;
      v.y += KICK[k]!;
      const m = SPIN[k]!;
      ctx.startTumble(hit, TUMBLE[k]!, signed(m * (0.8 + 0.2 * rng())), signed(YAW_SPIN[k]! * (0.5 + 0.5 * rng())), signed(m * (0.7 + 0.3 * rng())));
    }

    shock.x = hx;
    shock.z = hz;
    shock.baseY = hy;
    shock.amplitude = AMPLITUDE[k]!;
    ctx.water.addEvent(shock, ctx.time);

    // Everybody else inside the blast radius is thrown outward; only the closest also tumble.
    const radius = BLAST[k]!;
    const boats = ctx.dyns;
    for (let j = 0; j < boats.length; j++) {
      const o = boats[j]!;
      if (o === hit || o.state.frozen) continue;
      const dx = o.state.position.x - hx;
      const dz = o.state.position.z - hz;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d >= radius || Math.abs(o.state.position.y - hy) > radius) continue;
      const fall = 1 - d / radius;
      const out = d > 1e-3 ? (NEIGHBOUR_PUSH * fall) / d : 0;
      const m = o.hull.mass;
      const p = o.state.position;
      o.impulse(dx * out * m, NEIGHBOUR_LIFT * fall * m, dz * out * m, p.x, p.y, p.z);
      if (d < radius * 0.45) {
        ctx.startTumble(o, TUMBLE[k]! * 0.7, signed(SPIN[k]! * 0.6), signed(YAW_SPIN[k]! * 0.5), signed(SPIN[k]! * 0.5));
      }
    }
  }

  return (b) => {
    const s = b.state;
    if (n === 0 || s.frozen) return;
    const gauntlet = world.mode === 'gauntlet';
    const px = s.position.x;
    const pz = s.position.z;
    let dyn = NaN;
    for (let i = 0; i < n; i++) {
      if (always[i] === 0 && !gauntlet) continue;
      const k = kind[i]!;
      const r = TRIGGER[k]!;
      const dx = px - x[i]!;
      if (dx > r || dx < -r) continue;
      const dz = pz - z[i]!;
      if (dz > r || dz < -r || dx * dx + dz * dz >= r * r) continue;
      if (ctx.time < ready[i]!) continue;
      if (dyn !== dyn) dyn = surfaceOffset(b);
      const centre = y[i]! + dyn;
      if (s.position.y - HULL_BOTTOM >= centre + HIT_CEILING) continue; // vaulted over it
      if (s.position.y + HULL_DECK <= centre - 1.5) continue; // other channel, far below the boat
      detonate(i, b, centre - lift[i]!);
    }
  };
}
