/**
 * CALDERA ABYSS geometry kit: the shapes the course's rock and steel are made of. Basalt is FACETED (flat-shaded hexagonal columns
 * with slanted and broken tops, faceted boulders), never smooth cylinders and spheres. Build time only.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';

// ───────────────────────────── unit shapes (made once) ─────────────────────────────

const flat = (verts: number[]): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.computeVertexNormals(); // non-indexed: flat facets
  return g;
};

/** Top heights of the six corners per column variant: nearly flat, slanted, broken, stepped. */
const TOPS: ReadonlyArray<readonly number[]> = [
  [1, 0.985, 1, 0.99, 1, 0.98],
  [1.04, 1.02, 0.97, 0.93, 0.95, 1.0],
  [1.0, 0.9, 0.965, 0.88, 1.015, 0.93],
  [0.99, 1.0, 0.995, 0.91, 0.9, 0.915],
];
export const COLUMN_VARIANTS = TOPS.length;

let columns: THREE.BufferGeometry[] | null = null;
/** Unit hexagonal columns: radius 1, base on y = 0 (no bottom cap), top about y = 1; 16 triangles. */
function columnGeos(): THREE.BufferGeometry[] {
  if (columns) return columns;
  columns = TOPS.map((top) => {
    const v: number[] = [];
    const ang = (k: number): number => (k / 6) * Math.PI * 2;
    // a slight entasis; the uneven corners fold each top into its own planes of light
    const ring = (k: number, y: number, r: number): [number, number, number] => [Math.cos(ang(k)) * r, y, Math.sin(ang(k)) * r];
    for (let k = 0; k < 6; k++) {
      const n = (k + 1) % 6;
      const a = ring(k, 0, 1.05);
      const b = ring(n, 0, 1.05);
      const c = ring(n, top[n]!, 0.94);
      const d = ring(k, top[k]!, 0.94);
      v.push(...a, ...c, ...b, ...a, ...d, ...c);
    }
    // the crown: a fan from one corner
    for (let k = 1; k < 5; k++) v.push(...ring(0, top[0]!, 0.94), ...ring(k + 1, top[k + 1]!, 0.94), ...ring(k, top[k]!, 0.94));
    return flat(v);
  });
  return columns;
}

let lumps: THREE.BufferGeometry[] | null = null;
/** Faceted boulders of radius about 1 (flat shaded, flattened a little underneath). */
function lumpGeos(): THREE.BufferGeometry[] {
  if (lumps) return lumps;
  lumps = [0, 1, 2, 3].map((seed) => {
    const base = new THREE.IcosahedronGeometry(1, 0);
    const p = base.getAttribute('position');
    const v: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const n = fbm3(x * 2.3 + seed * 5.3, y * 2.3 + seed, z * 2.3 - seed * 2.1, 3);
      const r = 0.52 + n * 1.0;
      v.push(x * r, (y < 0 ? y * 0.7 : y) * r, z * r);
    }
    base.dispose();
    return flat(v);
  });
  return lumps;
}

let spikes: THREE.BufferGeometry[] | null = null;
/** Faceted spikes of radius 1 and length 1 hanging DOWN from y = 0 (stalactites, teeth): a knobbly neck, a crooked point. */
function spikeGeos(): THREE.BufferGeometry[] {
  if (spikes) return spikes;
  spikes = [0, 1, 2].map((seed) => {
    const rings: ReadonlyArray<readonly [number, number]> = [[0, 1.0], [-0.42, 0.56 + seed * 0.07], [-1, 0]];
    const v: number[] = [];
    const at = (k: number, r: number): [number, number, number] => {
      const a = (k / 6) * Math.PI * 2 + r * 0.7;
      const [y, w] = rings[r]!;
      const j = w * (0.82 + 0.36 * fbm3(k * 1.7 + seed * 3, r * 2.3, seed, 2));
      const bend = y * y * (seed - 1) * 0.16;
      return [Math.cos(a) * j + bend, y, Math.sin(a) * j];
    };
    for (let r = 0; r < rings.length - 1; r++) {
      for (let k = 0; k < 6; k++) {
        const a = at(k, r);
        const b = at((k + 1) % 6, r);
        const c = at((k + 1) % 6, r + 1);
        const d = at(k, r + 1);
        v.push(...a, ...b, ...c);
        if (r + 1 < rings.length - 1) v.push(...a, ...c, ...d);
      }
    }
    return flat(v);
  });
  return spikes;
}

/** Cross-section of a blade (x, z): its -x side is one flat face from z -0.55 to 0.55, for a crack to lie on. */
const BLADE_SECTION = [[-1, -0.55], [-1, 0.55], [-0.15, 1], [0.75, 0.62], [0.9, -0.4], [0.05, -1]] as const;
/** The share of the section left at height t (0..1) of a blade. */
export const bladeScale = (t: number): number => (t < 0.55 ? 1.05 - 0.2 * (t / 0.55) : 0.85 - 0.45 * Math.min(1, (t - 0.55) / 0.45));
/** Top heights of the six corners per blade variant: chisels and broken points. */
const BLADE_TOPS: ReadonlyArray<readonly number[]> = [
  [1.0, 0.86, 0.8, 0.72, 0.84, 0.94], [0.84, 1.0, 0.92, 0.7, 0.66, 0.74], [0.95, 0.9, 1.0, 0.86, 0.72, 0.78], [0.78, 0.8, 0.88, 1.0, 0.9, 0.82],
];
/** Unit blades of fractured glass: base on y = 0 (no bottom cap), top about y = 1; flat shaded. `ridged` breaks the flat face into
 *  two fractured planes meeting along a crooked spine (for blades whose face is looked at and carries no crack). */
function bladeGeo(top: readonly number[], seed: number, ridged: boolean): THREE.BufferGeometry {
  type P = [number, number, number];
  const v: number[] = [];
  const ring = (k: number, r: number): P => {
    const y = r === 0 ? 0 : r === 1 ? 0.55 : top[k]!;
    let s = r === 2 ? 0.4 + 0.12 * fbm3(k * 1.9 + seed * 4, 1.3, seed, 2) : bladeScale(y);
    // the other faces step in and out at the waist: no two of them lie in one plane
    if (r === 1 && k > 1) s *= 0.82 + 0.36 * fbm3(k * 2.7 - seed * 1.3, 4.1, seed * 2, 2);
    return [BLADE_SECTION[k]![0] * s, y, BLADE_SECTION[k]![1] * s];
  };
  const spine = (r: number): P => {
    const a = ring(0, r);
    const b = ring(1, r);
    const out = r === 0 ? 1.04 : r === 1 ? 1.24 : 1.1;
    const lean = ((seed % 2 ? 1 : -1) * [0.12, -0.2, 0.1][r]!);
    return [Math.min(a[0], b[0]) * out, (a[1] + b[1]) / 2 + [0, -0.09 + seed * 0.05, 0.04][r]!, (a[2] + b[2]) / 2 + lean * bladeScale(r * 0.4)];
  };
  const quad = (a: P, b: P, c: P, d: P): void => { v.push(...a, ...b, ...c, ...a, ...c, ...d); };
  for (let k = 0; k < 6; k++) {
    const n = (k + 1) % 6;
    for (let r = 0; r < 2; r++) {
      if (ridged && k === 0) {
        quad(ring(0, r), spine(r), spine(r + 1), ring(0, r + 1));
        quad(spine(r), ring(1, r), ring(1, r + 1), spine(r + 1));
      } else quad(ring(k, r), ring(n, r), ring(n, r + 1), ring(k, r + 1));
    }
  }
  for (let k = 1; k < 5; k++) v.push(...ring(0, 2), ...ring(k, 2), ...ring(k + 1, 2));
  if (ridged) v.push(...ring(0, 2), ...spine(2), ...ring(1, 2));
  return flat(v);
}

let blades: THREE.BufferGeometry[] | null = null;
function bladeGeos(): THREE.BufferGeometry[] {
  blades ??= BLADE_TOPS.map((top, seed) => bladeGeo(top, seed, false));
  return blades;
}
let shards: THREE.BufferGeometry[] | null = null;
function shardGeos(): THREE.BufferGeometry[] {
  shards ??= BLADE_TOPS.map((top, seed) => bladeGeo(top, seed, true));
  return shards;
}

// ───────────────────────────── placing ─────────────────────────────

/** A blade of glass placed by a full matrix (unit height and radius). */
export function blade(g: GeoBuilder, m: THREE.Matrix4, variant = 0): void {
  const geos = bladeGeos();
  g.add(geos[((variant % geos.length) + geos.length) % geos.length]!, m);
}

/** The same with its broad face split along a spine (6 triangles dearer). */
export function shard(g: GeoBuilder, m: THREE.Matrix4, variant = 0): void {
  const geos = shardGeos();
  g.add(geos[((variant % geos.length) + geos.length) % geos.length]!, m);
}

/** A spike hanging from (x, y, z): radius r at the root, `len` metres long. */
export function spike(g: GeoBuilder, x: number, y: number, z: number, r: number, len: number, variant = 0, yaw = 0, tilt = 0): void {
  const geos = spikeGeos();
  g.add(geos[((variant % geos.length) + geos.length) % geos.length]!, xf(x, y, z, r, len, r, yaw, tilt));
}

/** A basalt column from (x, y, z): radius r, height h, `variant` picks the top, `tx` / `tz` lean it (radians). */
export function column(g: GeoBuilder, x: number, y: number, z: number, r: number, h: number, variant = 0, yaw = 0, tx = 0, tz = 0): void {
  const geos = columnGeos();
  g.add(geos[((variant % geos.length) + geos.length) % geos.length]!, xf(x, y, z, r, h, r, yaw, tx, tz));
}

/**
 * A tall column broken into `drums` stacked pieces, each turned a little and slimmer than the one under it, so no face of it runs
 * unbroken from the water to the sky. The lean presets keep it in one piece. (A drum must stay under 0.895 of the one below, or its
 * open foot would overhang that crown.)
 */
export function jointed(g: GeoBuilder, x: number, y: number, z: number, r: number, h: number, variant: number, yaw: number, drums: number): void {
  const n = coarse > 1.5 ? 1 : Math.max(1, drums);
  let foot = 0;
  let w = r;
  for (let i = 0; i < n; i++) {
    const top = i === n - 1 ? h : (h * (i + 1 + (((variant + i) % 3) - 1) * 0.22)) / n;
    const sunk = i === 0 ? 0 : 0.18;
    column(g, x, y + foot - sunk, z, w, top - foot + sunk, i === n - 1 ? variant : 0, yaw + i * 0.37);
    foot = top;
    w *= 0.885;
  }
}

/** The same, placed by a full matrix (for arch voussoirs and fallen columns). */
export function columnM(g: GeoBuilder, m: THREE.Matrix4, variant = 0): void {
  const geos = columnGeos();
  g.add(geos[((variant % geos.length) + geos.length) % geos.length]!, m);
}

const _q = new THREE.Quaternion();
const _qy = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** A column lying from point a toward point b (its base at a, its crown at b), radius r. */
export function columnBetween(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, variant = 0, twist = 0): void {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length();
  if (len < 1e-4) return;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  _qy.setFromAxisAngle(_up, twist);
  _q.multiply(_qy);
  _m.compose(_p.set(ax, ay, az), _q, _s.set(r, len, r));
  columnM(g, _m, variant);
}

/** A fractured blade of glass from point a to its broken point at b: `rx` and `rz` are the half widths of its two ways at the root. */
export function shardBetween(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, rx: number, rz: number, variant = 0, twist = 0): void {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length();
  if (len < 1e-4) return;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  _qy.setFromAxisAngle(_up, twist);
  _q.multiply(_qy);
  _m.compose(_p.set(ax, ay, az), _q, _s.set(rx, len, rz));
  shard(g, _m, variant);
}

/** A round pipe / strut from a to b (radius r); `capped` closes its ends (struts and pipes that end in something need none). */
export function pipe(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, seg = 6, rTop = r, capped = false): void {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length();
  if (len < 1e-4) return;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  _m.compose(_p.set(ax, ay, az), _q, _s.set(1, 1, 1));
  g.cyl(_m, r, rTop, len, coarse > 1.3 ? Math.max(3, seg - (seg > 8 ? 4 : 2)) : seg, capped ? 'both' : 'none');
}

/** A faceted boulder of radii (rx, ry, rz) centred on (x, y, z). */
export function boulder(g: GeoBuilder, x: number, y: number, z: number, rx: number, ry: number, rz: number, variant = 0, yaw = 0, tilt = 0): void {
  const geos = lumpGeos();
  g.add(geos[((variant % geos.length) + geos.length) % geos.length]!, xf(x, y, z, rx, ry, rz, yaw, tilt));
}

/**
 * How much thicker (so fewer) the clustered columns are on this build, and how much longer the pieces of a lava crack: a few per
 * cent on the rich presets (the course's triangle budget), a good deal on the lean ones. Set when a build starts (fxKit).
 */
let coarse = 1;
export function setRockCoarseness(quality: string): void {
  coarse = quality === 'low' ? 2.17 : quality === 'medium' ? 1.73 : quality === 'high' ? 1.26 : 1.16;
}
export const rockCoarseness = (): number => coarse;
/** Count of loose blocks and teeth on this build, from the count asked for. */
export const fewer = (n: number): number => Math.max(1, Math.round(n / (coarse * coarse)));

export interface ClusterOptions {
  /** Radius of one column (m). */
  col?: number;
  /** Height of the outermost columns as a share of the centre's. */
  taper?: number;
  /** Random height jitter share. */
  jitter?: number;
  /** Squash of the footprint along the yaw's right axis. */
  squash?: number;
  yaw?: number;
  /** Skip a column (world x, z). */
  skip?: (x: number, z: number) => boolean;
  /**
   * Something stands ON this cluster (a bowl, a lantern): the columns within the middle third reach exactly H plus this much,
   * flat topped, so nothing it carries ever hangs over a gap.
   */
  crown?: number;
}

/**
 * A bundle of jointed hexagonal columns: a hex-packed footprint of radius R around (cx, cz), standing from `base`, the tallest
 * about `H` metres, shorter toward the rim, every top different. Returns how many columns it set.
 */
export function cluster(g: GeoBuilder, cx: number, base: number, cz: number, R: number, H: number, rnd: () => number, o: ClusterOptions = {}): number {
  const r = (o.col ?? Math.max(0.55, R * 0.34)) * coarse;
  const taper = o.taper ?? 0.45;
  const jitter = o.jitter ?? 0.3;
  const yaw = o.yaw ?? 0;
  const squash = o.squash ?? 1;
  const dx = r * 1.74;
  const dz = r * 1.5;
  let n = 0;
  const rows = Math.ceil(R / dz);
  for (let i = -rows; i <= rows; i++) {
    const off = (i & 1) * dx * 0.5;
    const cols = Math.ceil(R / dx) + 1;
    for (let j = -cols; j <= cols; j++) {
      const lx = (j * dx + off) * squash;
      const lz = i * dz;
      const d = Math.hypot(j * dx + off, lz) / Math.max(0.01, R);
      if (d > 1.02) continue;
      const x = cx + lx * Math.cos(yaw) + lz * Math.sin(yaw);
      const z = cz - lx * Math.sin(yaw) + lz * Math.cos(yaw);
      if (o.skip?.(x, z)) continue;
      let h = H * (1 - (1 - taper) * Math.pow(Math.min(1, d), 1.4)) * (1 - jitter * rnd());
      let v = Math.floor(rnd() * COLUMN_VARIANTS);
      const crowned = o.crown !== undefined && d <= 0.36;
      if (crowned) { h = H + o.crown!; v = 0; }
      column(g, x, base, z, r * (0.9 + rnd() * 0.2), h, v, yaw + (rnd() - 0.5) * 0.5, (rnd() - 0.5) * (crowned ? 0.008 : 0.045), (rnd() - 0.5) * (crowned ? 0.008 : 0.045));
      n++;
    }
  }
  // (a footprint too small or too skipped to hold a middle column still gets the one that carries the load)
  if (o.crown !== undefined && !o.skip?.(cx, cz)) { column(g, cx, base, cz, r * 1.05, H + o.crown, 0, yaw); n++; }
  return n;
}

/** Talus: a scatter of faceted blocks around (x, y, z) within radius R. */
export function talus(g: GeoBuilder, x: number, y: number, z: number, R: number, count: number, size: number, rnd: () => number): void {
  const n = fewer(count);
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const d = Math.sqrt(rnd()) * R;
    const s = size * (0.45 + rnd() * 0.8);
    boulder(g, x + Math.cos(a) * d, y + s * 0.15, z + Math.sin(a) * d, s, s * (0.55 + rnd() * 0.4), s * (0.7 + rnd() * 0.6), i, rnd() * 6, (rnd() - 0.5) * 0.7);
  }
}

// ───────────────────────────── steel ─────────────────────────────

/** A four-legged lattice mast between two points, `w0` wide at a and `w1` at b, in `bays` bays; legs `t`, braces 0.45 t. */
export function mast(g: GeoBuilder, a: readonly [number, number, number], b: readonly [number, number, number], w0: number, w1: number, bays: number, t: number): void {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = dir.length();
  if (len < 1e-3) return;
  dir.divideScalar(len);
  const side = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0).cross(dir).normalize();
  const fwd = new THREE.Vector3().crossVectors(dir, side).normalize();
  const at = (k: number, f: number): [number, number, number] => {
    const w = (w0 + (w1 - w0) * f) / 2;
    const sx = k === 0 || k === 3 ? -w : w;
    const sz = k < 2 ? -w : w;
    return [a[0] + dir.x * len * f + side.x * sx + fwd.x * sz, a[1] + dir.y * len * f + side.y * sx + fwd.y * sz, a[2] + dir.z * len * f + side.z * sx + fwd.z * sz];
  };
  for (let i = 0; i < bays; i++) {
    const f0 = i / bays;
    const f1 = (i + 1) / bays;
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      const p0 = at(k, f0);
      const p1 = at(k, f1);
      const q0 = at(n, f0);
      const q1 = at(n, f1);
      pipe(g, ...p0, ...p1, t * 0.5, 5);
      pipe(g, ...p1, ...q1, t * 0.28, 4);
      if ((i + k) % 2 === 0) pipe(g, ...p0, ...q1, t * 0.22, 4);
      else pipe(g, ...q0, ...p1, t * 0.22, 4);
    }
  }
}

// ───────────────────────────── grouped meshes ─────────────────────────────

/**
 * Geometry that must be moved or shown and hidden: one builder per material, flushed into a Group. Every geometry carries
 * `aWaterY` (the rock materials read it), set per builder with `of(material, waterY)`.
 */
export class MatBatch {
  private readonly map = new Map<THREE.Material, GeoBuilder>();
  readonly geometries: THREE.BufferGeometry[] = [];

  of(material: THREE.Material, waterY = -1000): GeoBuilder {
    let b = this.map.get(material);
    if (!b) { b = new GeoBuilder(); this.map.set(material, b); }
    b.waterY = waterY;
    return b;
  }

  flush(name: string, castShadow: boolean): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [material, b] of this.map) {
      if (b.triangleCount === 0) continue;
      // only the rock looks read the water height (their wet foot and tide line); nothing else needs the attribute
      const geo = b.build(material.name.startsWith('caldera:rock'));
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = `${name}:${material.name || material.type}`;
      mesh.castShadow = castShadow && !/emissive|caldera:glow/i.test(material.name);
      mesh.receiveShadow = true;
      group.add(mesh);
      this.geometries.push(geo);
    }
    this.map.clear();
    return group;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.geometries.length = 0;
  }
}

/** Attach a flushed group to the runtime root and register a part that owns it (and drives it, if given). */
export function ownGroup(ctx: BuildContext, batch: MatBatch, group: THREE.Group, update?: (dt: number, time: number) => void, parent: THREE.Object3D = ctx.root): void {
  parent.add(group);
  ctx.addDynamic({
    update(dt, time): void { update?.(dt, time); },
    dispose(): void { group.removeFromParent(); batch.dispose(); },
  });
}
