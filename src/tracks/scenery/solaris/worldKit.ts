/**
 * Shared helpers of the Solaris WORLD module (the archipelago, the horizon and the life around the track):
 * disposal bookkeeping, vertex-coloured geometry merging for the animated boats / gulls / sails, a cheap
 * distance-to-course field and a small spatial hash.
 */
import * as THREE from 'three/webgpu';
import type { TrackSpline } from '../../TrackSpline';

/** Collects what the module creates so `dispose()` is one call. Never holds MaterialLibrary materials. */
export class Owner {
  readonly geometries: THREE.BufferGeometry[] = [];
  readonly materials: THREE.Material[] = [];
  readonly objects: THREE.Object3D[] = [];
  private disposed = false;

  geo<T extends THREE.BufferGeometry>(g: T): T { this.geometries.push(g); return g; }
  mat<T extends THREE.Material>(m: T): T { this.materials.push(m); return m; }
  obj<T extends THREE.Object3D>(o: T, parent?: THREE.Object3D): T {
    this.objects.push(o);
    if (parent) parent.add(o);
    return o;
  }

  get isDisposed(): boolean { return this.disposed; }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const o of this.objects) {
      o.removeFromParent();
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    }
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.objects.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
  }
}

export interface ColoredPart {
  geo: THREE.BufferGeometry;
  /** sRGB hex colour; stored as a linear vertex colour. */
  color: string;
  /** Optional per-vertex 0..1 mask written to the `aMask` attribute (e.g. 1 on the tintable hull of a boat). */
  mask?: number;
}

const _c = /*@__PURE__*/ new THREE.Color();

/**
 * Merge indexed position/normal geometries into ONE geometry with a per-vertex `color` attribute (position,
 * normal, color, index only). The part geometries are disposed. Used by the animated families so that a boat,
 * a gull or a windmill rotor is a single instanced draw with several colours.
 */
export function mergeColored(parts: readonly ColoredPart[]): THREE.BufferGeometry {
  let vc = 0;
  let ic = 0;
  for (const p of parts) {
    vc += p.geo.getAttribute('position').count;
    ic += p.geo.getIndex()!.count;
  }
  const pos = new Float32Array(vc * 3);
  const nor = new Float32Array(vc * 3);
  const col = new Float32Array(vc * 3);
  const mask = parts.some((p) => p.mask !== undefined) ? new Float32Array(vc) : null;
  const idx = new Uint32Array(ic);
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const gp = p.geo.getAttribute('position');
    const gn = p.geo.getAttribute('normal');
    const gi = p.geo.getIndex()!;
    _c.set(p.color);
    for (let i = 0; i < gp.count; i++) {
      const o = (vo + i) * 3;
      pos[o] = gp.getX(i); pos[o + 1] = gp.getY(i); pos[o + 2] = gp.getZ(i);
      nor[o] = gn.getX(i); nor[o + 1] = gn.getY(i); nor[o + 2] = gn.getZ(i);
      col[o] = _c.r; col[o + 1] = _c.g; col[o + 2] = _c.b;
      if (mask) mask[vo + i] = p.mask ?? 0;
    }
    for (let i = 0; i < gi.count; i++) idx[io + i] = vo + gi.getX(i);
    vo += gp.count;
    io += gi.count;
    p.geo.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (mask) g.setAttribute('aMask', new THREE.BufferAttribute(mask, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/**
 * Distance from any point to the nearest channel edge of any branch (metres, < 0 inside a channel), sampled from a
 * 48 m grid of exact distances (bilinear lookup): O(1) per query, error well under 30 m, which is all the island and
 * boat-path placement needs.
 */
export class CourseField {
  private readonly xs: Float32Array;
  private readonly zs: Float32Array;
  private readonly hw: Float32Array;
  private readonly grid: Float32Array;
  private readonly gx0: number;
  private readonly gz0: number;
  private readonly gn: number;
  private static readonly CELL = 48;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;

  constructor(spline: TrackSpline, stride = 6, reach = 5400) {
    const xs: number[] = [];
    const zs: number[] = [];
    const hw: number[] = [];
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (let b = 0; b < spline.branchCount; b++) {
      const nodes = spline.samples(b);
      for (let i = 0; i < nodes.length; i += stride) {
        const n = nodes[i]!;
        xs.push(n.x); zs.push(n.z); hw.push(n.w);
        minX = Math.min(minX, n.x - n.w); maxX = Math.max(maxX, n.x + n.w);
        minZ = Math.min(minZ, n.z - n.w); maxZ = Math.max(maxZ, n.z + n.w);
      }
    }
    this.xs = Float32Array.from(xs);
    this.zs = Float32Array.from(zs);
    this.hw = Float32Array.from(hw);
    this.minX = minX; this.maxX = maxX; this.minZ = minZ; this.maxZ = maxZ;
    const cell = CourseField.CELL;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    this.gn = Math.ceil((reach * 2) / cell) + 1;
    this.gx0 = cx - reach;
    this.gz0 = cz - reach;
    this.grid = new Float32Array(this.gn * this.gn);
    for (let j = 0; j < this.gn; j++) {
      for (let i = 0; i < this.gn; i++) this.grid[j * this.gn + i] = this.exact(this.gx0 + i * cell, this.gz0 + j * cell);
    }
  }

  get centerX(): number { return (this.minX + this.maxX) / 2; }
  get centerZ(): number { return (this.minZ + this.maxZ) / 2; }

  private exact(x: number, z: number): number {
    let best = Infinity;
    const { xs, zs, hw } = this;
    for (let i = 0; i < xs.length; i++) {
      const dx = x - xs[i]!;
      const dz = z - zs[i]!;
      const d = Math.sqrt(dx * dx + dz * dz) - hw[i]!;
      if (d < best) best = d;
    }
    return best;
  }

  dist(x: number, z: number): number {
    const cell = CourseField.CELL;
    const fx = (x - this.gx0) / cell;
    const fz = (z - this.gz0) / cell;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= this.gn - 1 || j >= this.gn - 1) return this.exact(x, z);
    const tx = fx - i;
    const tz = fz - j;
    const g = this.grid;
    const n = this.gn;
    const a = g[j * n + i]! * (1 - tx) + g[j * n + i + 1]! * tx;
    const b = g[(j + 1) * n + i]! * (1 - tx) + g[(j + 1) * n + i + 1]! * tx;
    return a * (1 - tz) + b * tz;
  }
}

/** Spatial hash of circles (x, z, r) for spacing tests. */
export class CircleGrid {
  private readonly map = new Map<number, number[]>();
  private xs: number[] = [];
  private zs: number[] = [];
  private rs: number[] = [];

  constructor(private readonly cell: number) {}

  get count(): number { return this.xs.length; }

  private key(ix: number, iz: number): number { return (ix + 32768) * 65536 + (iz + 32768); }

  add(x: number, z: number, r: number): void {
    const id = this.xs.length;
    this.xs.push(x); this.zs.push(z); this.rs.push(r);
    this.map.set(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)), [
      ...(this.map.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell))) ?? []), id,
    ]);
  }

  /** True when a circle (x, z, r) overlaps any stored circle (needs r + other.r + gap > distance). */
  hits(x: number, z: number, r: number, gap = 0): boolean {
    const reach = Math.ceil((r + 24 + gap) / this.cell);
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    for (let ix = cx - reach; ix <= cx + reach; ix++) {
      for (let iz = cz - reach; iz <= cz + reach; iz++) {
        const list = this.map.get(this.key(ix, iz));
        if (!list) continue;
        for (const id of list) {
          const d = Math.hypot(x - this.xs[id]!, z - this.zs[id]!);
          if (d < r + this.rs[id]! + gap) return true;
        }
      }
    }
    return false;
  }

  /** Distance to the nearest stored circle centre within `maxD`, or Infinity. */
  nearest(x: number, z: number, maxD: number): number {
    const reach = Math.ceil(maxD / this.cell);
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best = Infinity;
    for (let ix = cx - reach; ix <= cx + reach; ix++) {
      for (let iz = cz - reach; iz <= cz + reach; iz++) {
        const list = this.map.get(this.key(ix, iz));
        if (!list) continue;
        for (const id of list) {
          const d = Math.hypot(x - this.xs[id]!, z - this.zs[id]!);
          if (d < best) best = d;
        }
      }
    }
    return best <= maxD ? best : Infinity;
  }
}

/** Deterministic phase in [0, 2PI) for index i. */
export function phaseOf(i: number, salt = 0): number {
  let h = Math.imul(i + 1 + salt * 977, 2654435761);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return ((h >>> 0) / 4294967296) * Math.PI * 2;
}

/** Coarse occupancy raster (default 40 m cells) of everything boats and gulls must keep clear of: land, the course. */
export class LandRaster {
  private readonly data: Uint8Array;

  constructor(readonly x0: number, readonly z0: number, readonly step: number, readonly n: number) {
    this.data = new Uint8Array(n * n);
  }

  mark(x: number, z: number): void {
    const i = Math.round((x - this.x0) / this.step);
    const j = Math.round((z - this.z0) / this.step);
    if (i >= 0 && j >= 0 && i < this.n && j < this.n) this.data[j * this.n + i] = 1;
  }

  has(x: number, z: number): boolean {
    const i = Math.round((x - this.x0) / this.step);
    const j = Math.round((z - this.z0) / this.step);
    return i >= 0 && j >= 0 && i < this.n && j < this.n && this.data[j * this.n + i] === 1;
  }

  /** Any occupied cell within `margin` of (x, z) (5 probes). */
  near(x: number, z: number, margin: number): boolean {
    return this.has(x, z) || this.has(x + margin, z) || this.has(x - margin, z) || this.has(x, z + margin) || this.has(x, z - margin);
  }
}
