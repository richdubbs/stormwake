/**
 * The broken ice under the icebreaker's stem and along her forward waterline: thick broken pieces of the sheet with jagged
 * outlines and lumpy backs, tipped every way, jammed up under both sides of the spoon bow and shouldered aside in clumps with
 * open water between, and much smaller brash (some of it barely awash) through the gaps. Matte snow lies where a back is
 * nearly level; broken faces are blue green. Drawn with the ship's own paint, in the ship's own frame.
 *
 * THE COLLIDED LINE. The boats are stopped by the layout's barge circles and by nothing else, so no ice stands out past them:
 * ahead of the first circle's centre every corner stays within that circle, aft of it within the row's flank toward the lane,
 * give or take ICE_REACH. Where a boat is stopped there is something to be stopped by, and what is drawn outside that, a boat
 * would sail through.
 */
import * as THREE from 'three/webgpu';
import type { Hull } from './shipHull';
import { COAT, type Coat } from './shipPaint';
import { clamp, type Layer, type V, type Yard } from './shipYard';

/** One of the layout's collision circles under the ship, in her own frame. */
export interface IceCircle { x: number; z: number; r: number }

/** How far past the circles a corner of ice may stand (m). */
export const ICE_REACH = 0.25;

interface Plate {
  x: number; y: number; z: number;
  /** Half size across, the stretch along the plate's own length, and the thickness. */
  r: number; long: number; thick: number;
  yaw: number; pitch: number; roll: number;
  /** Lies barely above the water: dark and wet instead of snowed. */
  awash?: boolean;
  /** Carries a second, smaller slab of old snow on its back. */
  capped?: boolean;
}

export function bowIce(y: Yard, hull: Hull, row: ReadonlyArray<IceCircle>): void {
  const rnd = y.rnd;
  const edge = 0.365 * hull.beam; // the barge circles' radius about the centre line
  const front = -hull.L / 2 + 0.2;
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();

  const circles = [...row].sort((a, b) => a.z - b.z); // bow first (-Z)
  const first = circles[0];
  /** The furthest toward the lane (-X) the ice may stand at z, aft of the first circle's centre. */
  const flank = (z: number): number => {
    if (!first) return -edge;
    let i = 0;
    while (i < circles.length - 2 && z > circles[i + 1]!.z) i++;
    const a = circles[i]!; const b = circles[Math.min(circles.length - 1, i + 1)]!;
    const t = clamp((z - a.z) / (b.z - a.z || 1), 0, 1);
    return Math.max(-edge, a.x + (b.x - a.x) * t - (a.r + (b.r - a.r) * t) - ICE_REACH);
  };
  /** The nearest place to (x, z) that is `inside` metres within the collided water. */
  const hold = (x: number, z: number, inside = 0): [number, number] => {
    let at = Math.max(front, z);
    let to = x;
    if (first && at < first.z) {
      const dx = x - first.x; const dz = at - first.z;
      const d = Math.hypot(dx, dz);
      const most = Math.max(0, first.r + ICE_REACH - inside);
      if (d > most) { to = first.x + (dx * most) / d; at = first.z + (dz * most) / d; }
    } else to = Math.max(to, flank(at) + inside);
    return [clamp(to, -edge, edge), at];
  };

  const plate = (layer: Layer, p: Plate, sides: number): void => {
    q.setFromEuler(e.set(p.pitch, p.yaw, p.roll, 'YXZ'));
    // the whole piece is first shifted in until most of it lies within the line; stray corners are broken off at it
    const [cx, cz] = hold(p.x, p.z, p.r * 0.72);
    const place = (lx: number, ly: number, lz: number): V => {
      v.set(lx, ly, lz).applyQuaternion(q);
      const [x, z] = hold(cx + v.x, cz + v.z);
      return [x, p.y + v.y, z];
    };
    // a jagged outline: uneven corners, and now and then a bite out of it
    const outline: Array<[number, number]> = [];
    for (let i = 0; i < sides; i++) {
      const a = ((i + rnd() * 0.62) / sides) * Math.PI * 2;
      let k = 0.76 + rnd() * 0.42;
      if (rnd() < 0.16) k *= 0.66;
      outline.push([Math.cos(a) * p.r * k, Math.sin(a) * p.r * k * p.long]);
    }
    const t = p.thick;
    const top = outline.map(([x, z]) => place(x * 0.95, t * 0.5 + (rnd() - 0.5) * t * 0.46, z * 0.95));
    const waist = outline.map(([x, z]) => place(x * (0.99 + rnd() * 0.1), (rnd() - 0.62) * t * 0.5, z * (0.99 + rnd() * 0.1)));
    const keel = outline.map(([x, z]) => place(x * 0.8, -t * 0.5, z * 0.8));
    const back: Coat = p.awash ? COAT.floeWet : COAT.floeTop;
    const crown = place((rnd() - 0.5) * p.r * 0.6, t * 0.5 + p.r * (rnd() * 0.2 - 0.05), (rnd() - 0.5) * p.r * 0.6);
    const upper: V[] = [];
    const broken: V[] = [];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      upper.push(crown, top[j]!, top[i]!);
      broken.push(top[i]!, top[j]!, waist[j]!, top[i]!, waist[j]!, waist[i]!);
      // the underside only matters on a piece big enough to be tipped up into view
      if (layer === 'shell' && y.tier > 0) broken.push(waist[i]!, waist[j]!, keel[j]!, waist[i]!, keel[j]!, keel[i]!);
    }
    y.faces(layer, back, upper);
    y.faces(layer, p.awash ? COAT.floeWet : COAT.floeEdge, broken);
    if (!p.capped || y.tier < 2) return;
    // the old snow it carried: a small drift, off to one side of the back
    const dx = (rnd() - 0.5) * p.r * 0.5; const dz = (rnd() - 0.5) * p.r * 0.5;
    const lid = outline.map(([x, z]) => {
      const s = 0.34 + rnd() * 0.24;
      return [x * s + dx, z * s + dz] as const;
    });
    const foot = lid.map(([x, z]) => place(x * 1.14, t * 0.5 - 0.03, z * 1.14));
    const head = lid.map(([x, z]) => place(x, t * 0.5 + 0.07 + rnd() * 0.14, z));
    const peak = place(dx, t * 0.5 + 0.18 + rnd() * 0.2, dz);
    const snow: V[] = [];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      snow.push(peak, head[j]!, head[i]!, head[i]!, head[j]!, foot[j]!, head[i]!, foot[j]!, foot[i]!);
    }
    y.faces(layer, COAT.floeTop, snow);
  };

  const big = (p: Omit<Plate, 'thick' | 'long'> & { long?: number; thick?: number }): void => {
    // a broken piece of a metre sheet: two and a half wide to one thick
    plate('shell', { ...p, long: p.long ?? 0.66 + rnd() * 0.26, thick: p.thick ?? p.r * (0.38 + rnd() * 0.12) }, y.tier === 2 ? 11 : y.tier === 1 ? 8 : 6);
  };

  const stem = hull.zStem(0);
  const half = (z: number): number => (z > stem ? hull.half(hull.uAt(z, 0), 0) : 0);

  // the pieces she has ridden down and broken, jammed up under both sides of the spoon bow
  big({ x: -0.25, y: 0.08, z: stem - 0.8, r: 1.05, yaw: 0.35, pitch: -0.3, roll: 0.22, capped: true });
  big({ x: -1.75, y: 0.44, z: stem + 0.3, r: 1.35, yaw: 0.2, pitch: -0.52, roll: 0.42, capped: true });
  big({ x: 1.85, y: 0.32, z: stem + 0.5, r: 1.3, yaw: -0.45, pitch: -0.36, roll: -0.5, capped: true });
  big({ x: 1.05, y: 0.72, z: stem - 0.45, r: 0.85, yaw: 0.9, pitch: -0.68, roll: -0.42 });
  big({ x: -1.0, y: 0.98, z: stem + 0.05, r: 0.78, yaw: -0.7, pitch: -0.72, roll: 0.55 });
  big({ x: 1.35, y: 0.06, z: stem - 0.75, r: 0.62, yaw: 2.1, pitch: 0.34, roll: -0.28, thick: 0.34 });

  // the pack shouldered aside down both bows, in clumps: a piece leaning up the plating, another shingled over it, one outside
  for (const side of [-1, 1]) {
    const lean = (roll: number): number => -side * roll;
    const clumps: Array<{ at: number; r: number; roll: number; shingle: boolean; skirt: boolean }> = [
      { at: 3.4, r: 1.55, roll: 0.46, shingle: true, skirt: true },
      { at: 9.4, r: 1.3, roll: 0.42, shingle: true, skirt: side > 0 },
      { at: 15.8, r: 1.0, roll: 0.34, shingle: side > 0, skirt: false },
    ];
    for (const c of clumps) {
      const z = stem + c.at + (rnd() - 0.5) * 1.5;
      const hw = half(z);
      const r = c.r * (0.9 + rnd() * 0.2);
      big({ x: side * Math.min(hw + r * 0.58, edge - r * 0.72), y: 0.3 + rnd() * 0.18, z, r, yaw: rnd() * 6.3, pitch: (rnd() - 0.5) * 0.5, roll: lean(c.roll + rnd() * 0.2), capped: true });
      if (c.shingle) {
        const s = r * (0.58 + rnd() * 0.14);
        big({ x: side * Math.min(hw + s * 0.55, edge - s), y: 0.74 + rnd() * 0.26, z: z + 0.9 + rnd() * 0.8, r: s, yaw: rnd() * 6.3, pitch: -0.2 - rnd() * 0.35, roll: lean(0.62 + rnd() * 0.24) });
      }
      if (c.skirt) {
        const s = 0.78 + rnd() * 0.26;
        big({ x: side * Math.min(hw + 2.4, edge - s * 0.8), y: 0.05 + rnd() * 0.1, z: z - 1.5 - rnd(), r: s, yaw: rnd() * 6.3, pitch: (rnd() - 0.5) * 0.52, roll: lean(0.1 + rnd() * 0.3) });
      }
    }
    // turned chunks wedged against the plating between the clumps
    for (const [at, r] of [[6.4, 0.72], [7.7, 0.52], [12.6, 0.66]] as const) {
      const z = stem + at + (rnd() - 0.5) * 0.9;
      big({ x: side * Math.min(half(z) + r * 0.5, edge - r), y: 0.14 + rnd() * 0.22, z, r, yaw: rnd() * 6.3, pitch: (rnd() - 0.5) * 0.7, roll: lean(0.45 + rnd() * 0.35), thick: r * 0.52 });
    }
  }

  // brash: crumbs of every size through the gaps and under the stem, many of them barely awash
  const bits = y.tier === 2 ? 62 : 0;
  const ahead = first ? first.z - first.r - ICE_REACH : stem - 1.5;
  for (let i = 0; i < bits; i++) {
    const t = rnd();
    const under = i < bits * 0.26;
    const z = under ? ahead + 0.15 + t * (stem + 0.6 - ahead) : stem + t * t * 21;
    const side = rnd() < 0.5 ? -1 : 1;
    const hw = half(z);
    const r = 0.14 + rnd() * rnd() * 0.46;
    const room = side < 0 ? -flank(z) : edge;
    const x = under ? (rnd() - 0.5) * 2 * Math.max(0.4, Math.min(edge, 1.6 + (z - ahead) * 1.7) - r) : side * (hw + 0.1 + rnd() * Math.max(0.2, room - hw - r));
    const awash = rnd() < 0.34;
    plate('trim', {
      x, y: awash ? -0.01 + rnd() * 0.09 : 0.1 + rnd() * 0.26, z, r, long: 0.7 + rnd() * 0.4,
      thick: awash ? 0.12 : r * 0.62, yaw: rnd() * 6.3, pitch: (rnd() - 0.5) * (awash ? 0.2 : 0.95), roll: (rnd() - 0.5) * (awash ? 0.2 : 0.95), awash,
    }, 6);
  }
}
