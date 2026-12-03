/**
 * FROSTMAW FJORD modelling shapes: flat-faceted ice and rock (shards, seracs, boulders, floe slabs) built into GeoBuilders, so
 * every one of them merges into a few draws. All are deterministic in the random source handed to them.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';

const TAU = Math.PI * 2;

/** Append flat-shaded triangles (xyz triples, nine numbers per triangle), transformed by `m`. */
export function facets(g: GeoBuilder, m: THREE.Matrix4, tris: readonly number[]): void {
  if (tris.length === 0) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(tris as number[], 3));
  geo.computeVertexNormals();
  g.add(geo, m);
  geo.dispose();
}

type V = [number, number, number];

function tri(out: number[], a: V, b: V, c: V): void { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); }

/**
 * A broken faceted prism standing on local y = 0: an irregular `sides`-gon of radius `rb`, a waist, a ragged shoulder of radius
 * `rt` and an off-centre peak at height `h`. The serac, the ice pillar, the crystal and the sea stack of the course.
 */
export function shard(
  g: GeoBuilder, m: THREE.Matrix4, rb: number, rt: number, h: number, sides: number, rnd: () => number, jitter = 0.28, bands = 2,
): void {
  const rings: V[][] = [];
  const a0 = rnd() * TAU;
  const phases = Array.from({ length: sides }, () => (rnd() - 0.5) * (TAU / sides) * 0.7);
  for (let k = 0; k <= bands; k++) {
    const t = k / bands;
    const ring: V[] = [];
    const swell = k === 0 ? 1 : 1 + (rnd() - 0.5) * 0.34;
    const dx = (rnd() - 0.5) * rb * 0.3 * t;
    const dz = (rnd() - 0.5) * rb * 0.3 * t;
    for (let i = 0; i < sides; i++) {
      const a = a0 + (i / sides) * TAU + phases[i]!;
      const r = (rb + (rt - rb) * t) * swell * (1 + (rnd() - 0.5) * 2 * jitter);
      const y = k === 0 ? 0 : h * (t * 0.86) * (1 + (rnd() - 0.5) * (k === bands ? 0.3 : 0.16));
      ring.push([Math.cos(a) * r + dx, y, Math.sin(a) * r + dz]);
    }
    rings.push(ring);
  }
  const out: number[] = [];
  for (let k = 0; k < bands; k++) {
    const lo = rings[k]!; const hi = rings[k + 1]!;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      tri(out, lo[i]!, hi[j]!, lo[j]!);
      tri(out, lo[i]!, hi[i]!, hi[j]!);
    }
  }
  const top = rings[bands]!;
  const peak: V = [(rnd() - 0.5) * rt, h, (rnd() - 0.5) * rt];
  for (let i = 0; i < sides; i++) tri(out, top[i]!, peak, top[(i + 1) % sides]!);
  facets(g, m, out);
}

/** An irregular floe slab: a ragged polygon of radius ~`r`, `th` thick, its top slightly domed, sitting on local y = 0. */
export function floeSlab(g: GeoBuilder, m: THREE.Matrix4, r: number, th: number, sides: number, rnd: () => number): void {
  const top: V[] = [];
  const foot: V[] = [];
  const a0 = rnd() * TAU;
  for (let i = 0; i < sides; i++) {
    const a = a0 + (i / sides) * TAU + (rnd() - 0.5) * (TAU / sides) * 0.8;
    const rr = r * (0.68 + rnd() * 0.45);
    top.push([Math.cos(a) * rr * 0.93, th * (0.8 + rnd() * 0.3), Math.sin(a) * rr * 0.93]);
    foot.push([Math.cos(a) * rr * 1.04, 0, Math.sin(a) * rr * 1.04]);
  }
  const crown: V = [(rnd() - 0.5) * r * 0.4, th * (1.08 + rnd() * 0.18), (rnd() - 0.5) * r * 0.4];
  const keel: V = [0, -th * 0.5, 0];
  const out: number[] = [];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    tri(out, top[i]!, crown, top[j]!);
    tri(out, foot[i]!, top[j]!, foot[j]!);
    tri(out, foot[i]!, top[i]!, top[j]!);
    tri(out, keel, foot[i]!, foot[j]!);
  }
  facets(g, m, out);
}

let ico: THREE.BufferGeometry | null = null;
let pebble: THREE.BufferGeometry | null = null;

/**
 * A faceted boulder: an icosphere pushed about by noise, radius ~1 (scale it with `m`). A small one (no half axis over 1.9 m)
 * has 20 faces, a big one 80.
 */
export function boulder(g: GeoBuilder, m: THREE.Matrix4, seed: number, amp = 0.4): void {
  const e = m.elements;
  const size = Math.max(Math.hypot(e[0]!, e[1]!, e[2]!), Math.hypot(e[4]!, e[5]!, e[6]!), Math.hypot(e[8]!, e[9]!, e[10]!));
  const p = (size > 1.9 ? (ico ??= new THREE.IcosahedronGeometry(1, 1)) : (pebble ??= new THREE.IcosahedronGeometry(1, 0))).getAttribute('position');
  const out: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i);
    const k = 1 + amp * (fbm3(x * 1.35 + seed, y * 1.35 - seed * 0.37, z * 1.35 + seed * 0.71, 3) - 0.5) * 2.2;
    out.push(x * k, y * k, z * k);
  }
  facets(g, m, out);
}

/** A hanging icicle: thick end at the origin of `m`, tip `len` below, `sides` faces. */
export function icicleAt(g: GeoBuilder, x: number, y: number, z: number, r: number, len: number, sides = 4, lean = 0, yaw = 0): void {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI + lean, yaw, 0, 'YXZ')), new THREE.Vector3(1, 1, 1),
  );
  g.cyl(m, r, 0.015, len, sides, 'none');
}
