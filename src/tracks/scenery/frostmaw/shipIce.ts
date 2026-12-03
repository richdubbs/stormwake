/**
 * The broken ice under the icebreaker's stem and along her forward waterline: a few wide, thin plates with jagged outlines,
 * shingled two and three deep and riding up against the stem, in irregular clumps with open water between, and much smaller
 * brash (some of it barely awash) scattered through the gaps. Matte snow lies on the plates' backs; their broken edges are blue
 * green. Drawn with the ship's own paint, in the ship's own frame.
 *
 * Everything stays inside the layout's barge circles (about 0.37 beam off the centre line) and inside the ship's footprint:
 * where a boat is stopped, there is something to be stopped by, and nothing reaches further into the lane than that.
 */
import * as THREE from 'three/webgpu';
import type { Hull } from './shipHull';
import { COAT, type Coat } from './shipPaint';
import { clamp, type Layer, type V, type Yard } from './shipYard';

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

export function bowIce(y: Yard, hull: Hull): void {
  const rnd = y.rnd;
  const edge = 0.365 * hull.beam; // the barge circles' radius about the centre line
  const front = -hull.L / 2 + 0.2;
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();

  const plate = (layer: Layer, p: Plate, sides: number): void => {
    q.setFromEuler(e.set(p.pitch, p.yaw, p.roll, 'YXZ'));
    const place = (lx: number, ly: number, lz: number): V => {
      v.set(lx, ly, lz).applyQuaternion(q);
      return [clamp(p.x + v.x, -edge, edge), p.y + v.y, Math.max(front, p.z + v.z)];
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
    const top = outline.map(([x, z]) => place(x * 0.95, t * 0.5 + (rnd() - 0.5) * t * 0.22, z * 0.95));
    const waist = outline.map(([x, z]) => place(x * (0.99 + rnd() * 0.1), (rnd() - 0.62) * t * 0.5, z * (0.99 + rnd() * 0.1)));
    const keel = outline.map(([x, z]) => place(x * 0.8, -t * 0.5, z * 0.8));
    const back: Coat = p.awash ? COAT.floeWet : COAT.floeTop;
    const crown = place((rnd() - 0.5) * p.r * 0.35, t * 0.5 + p.r * 0.045 * rnd(), (rnd() - 0.5) * p.r * 0.35);
    const upper: V[] = [];
    const broken: V[] = [];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      upper.push(crown, top[j]!, top[i]!);
      broken.push(top[i]!, top[j]!, waist[j]!, top[i]!, waist[j]!, waist[i]!);
      // the underside only matters on a plate big enough to be tipped up into view
      if (layer === 'shell' && y.tier > 0) broken.push(waist[i]!, waist[j]!, keel[j]!, waist[i]!, keel[j]!, keel[i]!);
    }
    y.faces(layer, back, upper);
    y.faces(layer, p.awash ? COAT.floeWet : COAT.floeEdge, broken);
    if (!p.capped || y.tier < 2) return;
    // the snow it carried, a lumpy second layer set back from the break
    const dx = (rnd() - 0.5) * p.r * 0.3; const dz = (rnd() - 0.5) * p.r * 0.3;
    const lid = outline.map(([x, z]) => {
      const s = 0.5 + rnd() * 0.24;
      return [x * s + dx, z * s + dz] as const;
    });
    const foot = lid.map(([x, z]) => place(x * 1.12, t * 0.5 - 0.02, z * 1.12));
    const head = lid.map(([x, z]) => place(x, t * 0.5 + 0.09 + rnd() * 0.09, z));
    const peak = place(dx, t * 0.5 + 0.2 + rnd() * 0.08, dz);
    const snow: V[] = [];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      snow.push(peak, head[j]!, head[i]!, head[i]!, head[j]!, foot[j]!, head[i]!, foot[j]!, foot[i]!);
    }
    y.faces(layer, COAT.floeTop, snow);
  };

  const big = (p: Omit<Plate, 'thick' | 'long'> & { long?: number; thick?: number }): void => {
    // about six wide to one thick
    plate('shell', { ...p, long: p.long ?? 0.74 + rnd() * 0.2, thick: p.thick ?? p.r * 0.3 }, y.tier === 2 ? 11 : y.tier === 1 ? 8 : 6);
  };

  const stem = hull.zStem(0);
  const half = (z: number): number => (z > stem ? hull.half(hull.uAt(z, 0), 0) : 0);

  // shingled plates the spoon bow has ridden up onto and broken
  big({ x: -0.2, y: 0.1, z: stem - 2.9, r: 1.75, yaw: 0.35, pitch: -0.1, roll: 0.05, capped: true });
  big({ x: -1.35, y: 0.52, z: stem - 1.35, r: 2.05, yaw: 0.2, pitch: -0.42, roll: 0.17, capped: true });
  big({ x: 1.75, y: 0.4, z: stem - 0.55, r: 1.85, yaw: -0.45, pitch: -0.3, roll: -0.3, capped: true });
  big({ x: 0.35, y: 1.06, z: stem - 0.75, r: 1.35, yaw: 0.9, pitch: -0.74, roll: -0.1 });
  big({ x: -0.55, y: 1.5, z: stem + 0.15, r: 0.95, yaw: -0.7, pitch: -0.86, roll: 0.24 });

  // the pack shouldered aside down both bows, in clumps: a plate leaning up the plating, another shingled over it, one outside
  for (const side of [-1, 1]) {
    const lean = (roll: number): number => -side * roll;
    const clumps: Array<{ at: number; r: number; roll: number; shingle: boolean; skirt: boolean }> = [
      { at: 3.4, r: 1.8, roll: 0.4, shingle: true, skirt: true },
      { at: 9.4, r: 1.55, roll: 0.34, shingle: true, skirt: side < 0 },
      { at: 15.8, r: 1.15, roll: 0.2, shingle: side > 0, skirt: false },
    ];
    for (const c of clumps) {
      const z = stem + c.at + (rnd() - 0.5) * 1.5;
      const hw = half(z);
      const r = c.r * (0.9 + rnd() * 0.2);
      big({ x: side * Math.min(hw + r * 0.58, edge - r * 0.72), y: 0.3 + rnd() * 0.18, z, r, yaw: rnd() * 6.3, pitch: (rnd() - 0.5) * 0.26, roll: lean(c.roll + rnd() * 0.1), capped: true });
      if (c.shingle) {
        const s = r * (0.62 + rnd() * 0.14);
        big({ x: side * Math.min(hw + s * 0.55, edge - s), y: 0.78 + rnd() * 0.22, z: z + 0.9 + rnd() * 0.8, r: s, yaw: rnd() * 6.3, pitch: -0.15 - rnd() * 0.25, roll: lean(0.58 + rnd() * 0.18) });
      }
      if (c.skirt) {
        const s = 1.05 + rnd() * 0.3;
        big({ x: side * Math.min(hw + 2.5, edge - s * 0.8), y: 0.06 + rnd() * 0.08, z: z - 1.5 - rnd(), r: s, yaw: rnd() * 6.3, pitch: (rnd() - 0.5) * 0.16, roll: lean(0.05 + rnd() * 0.12), thick: s * 0.24 });
      }
    }
    // turned chunks wedged against the plating between the clumps
    for (const [at, r] of [[6.4, 0.78], [7.7, 0.55], [12.6, 0.72]] as const) {
      const z = stem + at + (rnd() - 0.5) * 0.9;
      big({ x: side * Math.min(half(z) + r * 0.5, edge - r), y: 0.14 + rnd() * 0.22, z, r, yaw: rnd() * 6.3, pitch: (rnd() - 0.5) * 0.6, roll: lean(0.45 + rnd() * 0.35), thick: r * 0.42 });
    }
    // one last turned slab well aft
    if (side < 0) big({ x: -(half(stem + 22) + 0.55), y: 0.12, z: stem + 22.5, r: 0.85, yaw: rnd() * 6.3, pitch: 0.12, roll: 0.3 });
  }

  // brash: crumbs of every size through the gaps and out ahead, many of them barely awash
  const bits = y.tier === 2 ? 62 : 0;
  for (let i = 0; i < bits; i++) {
    const t = rnd();
    const z = i < bits * 0.26 ? stem - 4.4 + t * 4.6 : stem + t * t * 21;
    const side = rnd() < 0.5 ? -1 : 1;
    const hw = half(z);
    const r = 0.16 + rnd() * rnd() * 0.56;
    const x = z <= stem + 0.6 ? (rnd() - 0.5) * (4.4 + (stem - z)) : side * (hw + 0.1 + rnd() * Math.max(0.2, edge - hw - r));
    const awash = rnd() < 0.34;
    plate('trim', {
      x: clamp(x, -edge + r * 0.5, edge - r * 0.5), y: awash ? -0.01 + rnd() * 0.09 : 0.1 + rnd() * 0.26, z, r, long: 0.7 + rnd() * 0.4,
      thick: awash ? 0.12 : r * 0.46, yaw: rnd() * 6.3, pitch: (rnd() - 0.5) * (awash ? 0.2 : 0.85), roll: (rnd() - 0.5) * (awash ? 0.2 : 0.85), awash,
    }, 6);
  }
}
