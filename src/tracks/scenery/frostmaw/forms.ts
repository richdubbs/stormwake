/**
 * FROSTMAW FJORD heavy forms: the pieces the cave mouths, the icicle veils, the buttresses and the outcrops are put together from.
 * Everything is deterministic in the seed (or random source) handed in, and merges into the builder given.
 *
 *  crag     a stratified, flat-faceted mass that steps in bed by bed (so snow lies on its steps), leaning, with a broken summit;
 *  pendant  a ragged flat-faceted mass hanging from its root to an off-centre point (the broken ice and rock of a ceiling);
 *  lobe     a knobbly column of fused ice, swelling and necking down its length, ending in a blunt tip or spreading into a foot
 *           where it reaches the water;
 *  drape    several lobes of very different length and girth run together under a lumpy root;
 *  cluster  a bunch of icicles with one or two big ones among many small.
 */
import * as THREE from 'three/webgpu';
import { createRng } from '../../../core/math';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import { boulder, facets, icicleAt } from './shapes';

const TAU = Math.PI * 2;
const IDENTITY = new THREE.Matrix4();

type V = [number, number, number];

export interface CragSpec {
  x: number;
  z: number;
  /** Foot and summit heights (world y), `y1` the higher. */
  y0: number;
  y1: number;
  /** Half axes at the foot before the ragged noise (which reaches about 1.45 times these), `rx` along the yawed x axis. */
  rx: number;
  rz: number;
  yaw: number;
  seed: number;
  layers?: number;
  sides?: number;
  /** Drift of the summit from over the foot, world metres. */
  leanX?: number;
  leanZ?: number;
  /** Moves every vertex before it is built (to keep a mass out of a place it may not stand in). */
  fit?: (p: [number, number, number]) => void;
}

/** The ragged multiple of `rx` / `rz` no vertex of a crag reaches beyond. */
export const CRAG_REACH = 1.45;

/** A stratified faceted mass: uneven beds, each stepping in over the one below, ribbed up its sides, with an off-centre summit. */
export function crag(g: GeoBuilder, c: CragSpec): void {
  const rnd = createRng(c.seed >>> 0);
  const layers = c.layers ?? 4;
  const sides = c.sides ?? 8;
  const h = c.y1 - c.y0;
  const cs = Math.cos(c.yaw);
  const sn = Math.sin(c.yaw);
  const a0 = rnd() * TAU;
  const angle = Array.from({ length: sides }, (_, i) => a0 + ((i + (rnd() - 0.5) * 0.75) / sides) * TAU);
  // buttress ribs running up the whole mass
  const rib = Array.from({ length: sides }, () => 0.7 + rnd() * 0.55);
  const tiltAt = rnd() * TAU;
  const tilt = (rnd() - 0.3) * Math.min(h * 0.07, Math.min(c.rx, c.rz) * 0.55);
  const thick = Array.from({ length: layers }, () => 0.45 + rnd() * rnd() * 1.4);
  const total = thick.reduce((a, b) => a + b, 0);
  const cuts = [0];
  let sum = 0;
  for (const t of thick) { sum += t; cuts.push((sum / total) * 0.9); }
  const lx = c.leanX ?? 0;
  const lz = c.leanZ ?? 0;
  const ring = (t: number, rad: number, per: readonly number[], ox: number, oz: number): V[] => {
    const lean = Math.pow(Math.max(0, t), 1.35);
    return angle.map((a, i) => {
      const m = Math.min(CRAG_REACH, rad * rib[i]! * per[i]!);
      const px = Math.cos(a) * c.rx * m + ox * c.rx;
      const pz = Math.sin(a) * c.rz * m + oz * c.rz;
      const y = c.y0 + h * t + (t > 0 ? Math.cos(a - tiltAt) * tilt + (rnd() - 0.5) * h * 0.025 : 0);
      const p: V = [c.x + cs * px + sn * pz + lx * lean, y, c.z - sn * px + cs * pz + lz * lean];
      c.fit?.(p);
      return p;
    });
  };
  const rings: V[][] = [];
  let r = 1;
  for (let k = 0; k < layers; k++) {
    const per = Array.from({ length: sides }, () => 0.84 + rnd() * 0.32);
    const ox = (rnd() - 0.5) * 0.2;
    const oz = (rnd() - 0.5) * 0.2;
    const top = r * (0.9 + rnd() * 0.13);
    rings.push(ring(cuts[k]!, r, per, ox, oz), ring(cuts[k + 1]!, top, per, ox, oz));
    // the step in to the next bed
    r = top * (0.66 + rnd() * 0.24);
  }
  const out: number[] = [];
  const tri = (a: V, b: V, d: V): void => { out.push(...a, ...b, ...d); };
  for (let k = 0; k + 1 < rings.length; k++) {
    const lo = rings[k]!;
    const hi = rings[k + 1]!;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      tri(lo[i]!, hi[j]!, lo[j]!);
      tri(lo[i]!, hi[i]!, hi[j]!);
    }
  }
  const last = rings[rings.length - 1]!;
  const peak: V = [c.x + lx + (rnd() - 0.5) * c.rx * 0.5, c.y1, c.z + lz + (rnd() - 0.5) * c.rz * 0.5];
  c.fit?.(peak);
  for (let i = 0; i < sides; i++) tri(last[i]!, peak, last[(i + 1) % sides]!);
  facets(g, IDENTITY, out);
}

export interface PendantSpec {
  x: number;
  z: number;
  /** Where it is rooted and where its point hangs (world y). */
  top: number;
  bottom: number;
  rx: number;
  rz: number;
  yaw: number;
  seed: number;
  sides?: number;
}

/** A ragged hanging mass: broad at the root, drawn in unevenly to an off-centre point, flat-faceted like broken ice. */
export function pendant(g: GeoBuilder, o: PendantSpec): void {
  const rnd = createRng(o.seed >>> 0);
  const sides = o.sides ?? 7;
  const cs = Math.cos(o.yaw);
  const sn = Math.sin(o.yaw);
  const depth = o.top - o.bottom;
  const driftX = (rnd() - 0.5) * 0.9;
  const driftZ = (rnd() - 0.5) * 0.9;
  const a0 = rnd() * TAU;
  const angle = Array.from({ length: sides }, (_, i) => a0 + ((i + (rnd() - 0.5) * 0.8) / sides) * TAU);
  const steps: ReadonlyArray<readonly [number, number]> = [[0, 1], [0.3, 0.82], [0.56, 0.56], [0.8, 0.3]];
  const rings = steps.map(([t, r]) => angle.map((a): V => {
    const m = r * (0.62 + rnd() * 0.76);
    const px = Math.cos(a) * o.rx * m + driftX * o.rx * t;
    const pz = Math.sin(a) * o.rz * m + driftZ * o.rz * t;
    return [o.x + cs * px + sn * pz, o.top - depth * t + (t > 0 ? (rnd() - 0.5) * depth * 0.22 : 0), o.z - sn * px + cs * pz];
  }));
  const out: number[] = [];
  for (let k = 0; k + 1 < rings.length; k++) {
    const hi = rings[k]!;
    const lo = rings[k + 1]!;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      out.push(...lo[i]!, ...hi[j]!, ...lo[j]!, ...lo[i]!, ...hi[i]!, ...hi[j]!);
    }
  }
  const last = rings[rings.length - 1]!;
  const point: V = [o.x + cs * driftX * o.rx + sn * driftZ * o.rz, o.bottom, o.z - sn * driftX * o.rx + cs * driftZ * o.rz];
  for (let i = 0; i < sides; i++) out.push(...last[i]!, ...last[(i + 1) % sides]!, ...point);
  facets(g, IDENTITY, out);
}

export interface LobeSpec {
  x: number;
  z: number;
  top: number;
  bottom: number;
  /** Radius at the root. */
  r: number;
  seed: number;
  waterY: number;
  rows?: number;
  seg?: number;
  /** It reaches the water and spreads into a foot there (otherwise it ends in a blunt tip). */
  foot?: boolean;
  /** Radius along the yawed z axis as a share of the one along x. */
  squash?: number;
  yaw?: number;
  /** Drift of the lower end, world metres. */
  leanX?: number;
  leanZ?: number;
}

/** A knobbly column of fused ice from `top` down to `bottom`. */
export function lobe(g: GeoBuilder, o: LobeSpec): void {
  const rows = o.rows ?? 8;
  const seg = o.seg ?? 7;
  const cols = seg + 1;
  const length = Math.max(0.2, o.top - o.bottom);
  const cs = Math.cos(o.yaw ?? 0);
  const sn = Math.sin(o.yaw ?? 0);
  const squash = o.squash ?? 1;
  const pts = new Float32Array(rows * cols * 3);
  const wy = new Float32Array(rows * cols).fill(o.waterY);
  for (let i = 0; i < rows; i++) {
    // row 0 is the lower end; d runs from 0 at the root to 1 at the lower end
    const t = i / (rows - 1);
    const d = 1 - t;
    let shape: number;
    if (o.foot) {
      const flare = Math.max(0, (d - 0.68) / 0.32);
      shape = 1.06 - 0.42 * Math.sin(Math.PI * Math.min(1, d * 1.15)) + flare * flare * 0.24;
    } else {
      // a long taper to a blunt, rounded end: the drip points hang from it
      const end = Math.max(0, (d - 0.8) / 0.2);
      shape = i === 0 ? 0.1 : (1 - 0.46 * d) * Math.sqrt(Math.max(0.12, 1 - end * end * 0.85));
    }
    // knots: it swells and necks all the way down
    const knot = 0.66 + 0.68 * fbm3(o.seed * 1.31, t * length * 0.52, o.seed * 0.17, 2) + 0.2 * Math.sin(t * length * 3.1 + o.seed * 5.1);
    const lean = d * d;
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * TAU;
      const n = fbm3(Math.cos(a) * 1.9 + o.seed, t * length * 0.31 + o.seed * 0.7, Math.sin(a) * 1.9 - o.seed, 3);
      // flutes running down it
      const flute = 1 + 0.17 * Math.sin(a * 3 + o.seed * 2.7 + t * 1.8);
      const rr = o.r * shape * (i === 0 && !o.foot ? 1 : knot) * (0.55 + n * 0.9) * flute;
      const lx = Math.cos(a) * rr;
      const lz = Math.sin(a) * rr * squash;
      const k = (i * cols + j) * 3;
      pts[k] = o.x + cs * lx + sn * lz + (o.leanX ?? 0) * lean;
      pts[k + 1] = o.bottom + length * t + (i > 0 && i < rows - 1 ? (n - 0.5) * Math.min(0.8, length * 0.12) : 0);
      pts[k + 2] = o.z - sn * lx + cs * lz + (o.leanZ ?? 0) * lean;
    }
  }
  g.grid(rows, cols, pts, { closeCols: true, flip: true, waterYs: wy });
}

export interface DrapeSpec {
  /** Middle of the root line, world. */
  x: number;
  z: number;
  /** Unit direction along the drape (world xz). */
  ax: number;
  az: number;
  width: number;
  /** Height of the root (world y) at `t` metres along from the middle. */
  top: (t: number) => number;
  /** The lowest the longest lobe reaches (world y). */
  low: number;
  /** Reaches the water: the heaviest lobes stand in it on spread feet. */
  foot?: boolean;
  /** Girth of a typical lobe (radius, m) and how far the lobes stagger across the drape. */
  radius: number;
  depth: number;
  seed: number;
  waterY: number;
  rows?: number;
  seg?: number;
}

/** Lobes of very different length run together into one thick hanging drape, one side of it much the heavier. */
export function drape(g: GeoBuilder, o: DrapeSpec): void {
  const rnd = createRng(o.seed >>> 0);
  const yaw = Math.atan2(-o.az, o.ax);
  const nx = -o.az;
  const nz = o.ax;
  const count = Math.max(1, Math.round(o.width / (o.radius * 1.35)));
  const heavy = (rnd() - 0.5) * 0.9;
  const main = Math.min(count - 1, Math.max(0, Math.round((heavy + 0.5) * (count - 1))));
  for (let k = 0; k < count; k++) {
    const at = count === 1 ? 0 : (k / (count - 1) - 0.5) * Math.max(0, o.width - o.radius * 1.4) + (rnd() - 0.5) * o.radius * 0.7;
    const near = 1 - Math.min(1, Math.abs(at / Math.max(1, o.width) - heavy) * 1.15);
    const share = k === main ? 1 : Math.max(0.12, near * 0.75 + (rnd() - 0.35) * 0.6);
    const top = o.top(at) + 0.3;
    const stands = o.foot === true && (k === main || (share > 0.66 && rnd() < 0.7));
    const bottom = stands ? o.low : top - Math.max(0.7, (top - o.low) * Math.min(o.foot ? 0.72 : 1, share));
    const r = o.radius * (0.55 + rnd() * 0.6) * (0.72 + share * 0.56);
    const z = (rnd() - 0.5) * o.depth;
    lobe(g, {
      x: o.x + o.ax * at + nx * z, z: o.z + o.az * at + nz * z, top, bottom, r, seed: o.seed * 0.13 + k * 7.7, waterY: o.waterY,
      rows: o.rows ?? (top - bottom > 6 ? 11 : top - bottom > 3 ? 8 : 6), seg: o.seg ?? 7, foot: stands, squash: 0.7 + rnd() * 0.5, yaw: yaw + (rnd() - 0.5) * 0.8,
      leanX: o.ax * (rnd() - 0.5) * 0.7, leanZ: o.az * (rnd() - 0.5) * 0.7,
    });
    if (!stands && rnd() < 0.7) {
      icicleAt(g, o.x + o.ax * at + nx * z + (rnd() - 0.5) * r * 0.6, bottom + 0.35, o.z + o.az * at + nz * z + (rnd() - 0.5) * r * 0.6, 0.1 + r * 0.14, 0.5 + rnd() * rnd() * Math.max(0.2, Math.min(2.4, bottom - o.low + 0.8)), 4);
    }
  }
  // the root: lumps of ice the lobes grow out of
  const lumps = Math.max(1, Math.round(o.width / 3.4));
  for (let k = 0; k < lumps; k++) {
    const at = ((k + 0.5) / lumps - 0.5) * o.width + (rnd() - 0.5) * 1.2;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(o.x + o.ax * at, o.top(at) + 0.1, o.z + o.az * at),
      new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.4, yaw + (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.4, 'YXZ')),
      new THREE.Vector3((o.width / lumps) * (0.6 + rnd() * 0.3), 0.75 + rnd() * 0.65, o.radius * 0.9 + o.depth * 0.4),
    );
    boulder(g, m, o.seed + k * 13.1, 0.42);
  }
}

/**
 * A bunch of icicles round (x, y, z), spread `spread` metres along (ax, az): one or two big ones among many small, none reaching
 * below `floor`.
 */
export function cluster(
  g: GeoBuilder, x: number, y: number, z: number, ax: number, az: number, count: number, spread: number, longest: number, floor: number,
  rnd: () => number,
): void {
  const lead = Math.floor(rnd() * count);
  for (let k = 0; k < count; k++) {
    const t = (rnd() - 0.5) * spread;
    const want = k === lead ? longest : longest * (0.12 + rnd() * rnd() * 0.7);
    const top = y + (rnd() - 0.5) * 0.35;
    const len = Math.min(want, top - floor);
    if (len < 0.3) continue;
    const off = (rnd() - 0.5) * 0.9;
    icicleAt(g, x + ax * t - az * off, top + 0.2, z + az * t + ax * off, 0.08 + len * 0.085 + (k === lead ? 0.12 : 0), len + 0.2, k === lead ? 6 : 4, (rnd() - 0.5) * 0.1, rnd() * 6);
  }
}
