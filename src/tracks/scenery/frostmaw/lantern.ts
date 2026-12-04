/**
 * FROSTMAW FJORD's lamp: a faceted ice-light in a small steel cage under a peaked cap (snow settles on the cap by itself). One
 * shape for the wall lamps, the bank posts, the ramp lips, the gates and the harbor, so a light always reads as a lamp.
 */
import { xf, type GeoBuilder } from '../kit/GeoBuilder';

export interface LanternParts { frame: GeoBuilder; glow: GeoBuilder; /** The low presets: no cage bars. */ lite?: boolean }

/** A lantern centred on (x, y, z): the glass is `r` in radius and about 2.1 r tall, cage and cap around it. */
export function lantern(p: LanternParts, x: number, y: number, z: number, r: number, yaw = 0): void {
  p.glow.cyl(xf(x, y - r * 1.05, z, 1, 1, 1, yaw), r * 0.55, r, r * 0.95, 5, 'bottom');
  p.glow.cyl(xf(x, y - r * 0.1, z, 1, 1, 1, yaw), r, r * 0.5, r * 1.15, 5, 'top');
  if (p.lite !== true) {
    // the bars are flat strips facing out: the ones behind are hidden by the glass, and there are many lanterns
    for (let k = 0; k < 3; k++) {
      const a = yaw + (k / 3) * Math.PI * 2 + 0.5;
      const cx = x + Math.cos(a) * r * 1.07; const cz = z + Math.sin(a) * r * 1.07;
      const tx = Math.sin(a) * r * 0.13; const tz = -Math.cos(a) * r * 0.13;
      const lo = y - r * 1.12; const hi = y + r * 1.13;
      p.frame.grid(2, 2, [cx - tx, lo, cz - tz, cx + tx, lo, cz + tz, cx - tx, hi, cz - tz, cx + tx, hi, cz + tz]);
    }
  }
  p.frame.cyl(xf(x, y + r * 1.05, z), r * 1.42, r * 0.08, r * 0.8, 5, 'bottom');
}
