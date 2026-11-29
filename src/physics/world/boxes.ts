/** Hull capsule against an oriented box (gates, destructibles), in the horizontal plane. */
import { clamp } from '../../core/math';
import type { BoatDyn } from '../internal';
import type { BoxSet } from './poses';

/** Result of the last boxContact(): normal from the box toward the hull, push-out depth and the contact point. */
export const contact = { nx: 0, nz: 0, depth: 0, x: 0, z: 0 };

/** The capsule axis is covered by five circles of the hull radius, which is dense enough for any hull. */
const CIRCLES = 5;

/** Deepest penetration of the hull into box `i` (0 = no overlap). Fills `contact`. */
export function boxContact(b: BoatDyn, set: BoxSet, i: number): number {
  const p = b.state.position;
  const hs = b.hull.halfSpan;
  const R = b.hull.radius;
  const cx = set.x[i]!;
  const cz = set.z[i]!;
  const tx = set.tx[i]!;
  const tz = set.tz[i]!;
  const rx = set.rx[i]!;
  const rz = set.rz[i]!;
  const hA = set.hAlong[i]!;
  const hL = set.hAcross[i]!;
  let best = 0;
  for (let k = 0; k < CIRCLES; k++) {
    const off = (k / (CIRCLES - 1) - 0.5) * 2 * hs;
    const dx = p.x + b.fx * off - cx;
    const dz = p.z + b.fz * off - cz;
    const a = dx * tx + dz * tz;
    const l = dx * rx + dz * rz;
    const ca = clamp(a, -hA, hA);
    const cl = clamp(l, -hL, hL);
    const ea = a - ca;
    const el = l - cl;
    let depth: number;
    let na: number;
    let nl: number;
    let pa = ca;
    let pl = cl;
    if (ea === 0 && el === 0) {
      // circle centre inside the box: leave through the nearest face
      const da = hA - Math.abs(a);
      const dl = hL - Math.abs(l);
      if (da < dl) {
        na = a >= 0 ? 1 : -1;
        nl = 0;
        depth = da + R;
        pa = na * hA;
      } else {
        na = 0;
        nl = l >= 0 ? 1 : -1;
        depth = dl + R;
        pl = nl * hL;
      }
    } else {
      const d2 = ea * ea + el * el;
      if (d2 >= R * R) continue;
      const d = Math.sqrt(d2);
      depth = R - d;
      na = ea / d;
      nl = el / d;
    }
    if (depth > best) {
      best = depth;
      contact.nx = na * tx + nl * rx;
      contact.nz = na * tz + nl * rz;
      contact.x = cx + pa * tx + pl * rx;
      contact.z = cz + pa * tz + pl * rz;
    }
  }
  contact.depth = best;
  return best;
}
