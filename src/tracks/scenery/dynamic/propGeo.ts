/**
 * Shared helpers for the gameplay-prop modules (ramps, obstacles, destructibles, gates, curtains,
 * boosters). Build-time only: nothing here is called per frame.
 *
 *  - LFrame:  a local frame (world position + yaw/pitch/roll) so props are modelled in their own
 *             coordinates and merged into world space by composing matrices.
 *  - Sink:    "where does this geometry go": KitSink routes into the shared SceneKit chunks (static
 *             props), GroupSink builds a THREE.Group of per-material meshes (toggled / animated props).
 *  - Geometry helpers that GeoBuilder lacks: noise rock blobs, flat-shaded frusta, ellipse tubes,
 *             ribbons with strip UVs.
 *  - Owned:   disposal bookkeeping (own geometries/materials, geometry-only for fx objects).
 */
import * as THREE from 'three/webgpu';
import { mx_noise_float, positionWorld, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import type { MaterialKind, MaterialLibrary } from '../../../core/contracts';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { SceneKit } from '../kit/SceneKit';
import { fbm3 } from '../kit/noise';

// ───────────────────────────── local frames ─────────────────────────────

export class LFrame {
  readonly base = new THREE.Matrix4();
  private readonly loc = new THREE.Matrix4();
  private readonly out = new THREE.Matrix4();

  constructor(x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0) {
    xf(x, y, z, 1, 1, 1, yaw, pitch, roll, this.base);
  }

  /** base * local(translate, scale, yaw/pitch/roll). Returns a shared scratch matrix: use it immediately. */
  m(
    lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0,
  ): THREE.Matrix4 {
    xf(lx, ly, lz, sx, sy, sz, yaw, pitch, roll, this.loc);
    return this.out.multiplyMatrices(this.base, this.loc);
  }

  /** base * an arbitrary local matrix (scratch result). */
  mm(local: THREE.Matrix4): THREE.Matrix4 {
    return this.out.multiplyMatrices(this.base, local);
  }

  point(lx: number, ly: number, lz: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(lx, ly, lz).applyMatrix4(this.base);
  }
}

// ───────────────────────────── sinks ─────────────────────────────

/** Where a prop's geometry goes. waterY feeds the terrain materials' wet-shoreline band. */
export interface Sink {
  surface(kind: MaterialKind, castShadow?: boolean): GeoBuilder;
  terrain(kind: MaterialKind, waterY: number): GeoBuilder;
  emissive(color: string, intensity: number): GeoBuilder;
  custom(material: THREE.Material, castShadow?: boolean): GeoBuilder;
}

/** Static props: merged into the shared per-material spatial chunks. (x, z) only picks the chunk. */
export class KitSink implements Sink {
  constructor(private readonly kit: SceneKit, public x: number, public z: number) {}
  surface(kind: MaterialKind, castShadow = true): GeoBuilder { return this.kit.surface(kind, this.x, this.z, castShadow); }
  terrain(kind: MaterialKind, waterY: number): GeoBuilder {
    const b = this.kit.terrain(kind, this.x, this.z);
    b.waterY = waterY;
    return b;
  }
  emissive(color: string, intensity: number): GeoBuilder { return this.kit.emissive(color, intensity, this.x, this.z); }
  custom(material: THREE.Material, castShadow = false): GeoBuilder { return this.kit.custom(material, this.x, this.z, castShadow); }
}

interface GroupBucket {
  builder: GeoBuilder;
  material: THREE.Material;
  terrain: boolean;
  cast: boolean;
}

/** Props that must be toggled/animated: per-material meshes in a Group (world coordinates unless moved). */
export class GroupSink implements Sink {
  private readonly buckets = new Map<string, GroupBucket>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  triangles = 0;

  constructor(private readonly materials: MaterialLibrary, private readonly castShadow = true) {}

  private get(key: string, make: () => THREE.Material, terrain: boolean, cast: boolean): GeoBuilder {
    let b = this.buckets.get(key);
    if (!b) {
      b = { builder: new GeoBuilder(), material: make(), terrain, cast };
      this.buckets.set(key, b);
    }
    return b.builder;
  }

  surface(kind: MaterialKind, castShadow = true): GeoBuilder {
    return this.get(`s:${kind}:${castShadow ? 1 : 0}`, () => this.materials.surface(kind), false, castShadow);
  }
  terrain(kind: MaterialKind, waterY: number): GeoBuilder {
    const b = this.get(`t:${kind}`, () => this.materials.terrain(kind), true, true);
    b.waterY = waterY;
    return b;
  }
  emissive(color: string, intensity: number): GeoBuilder {
    return this.get(`e:${color}:${intensity}`, () => this.materials.emissive(color, intensity), false, false);
  }
  custom(material: THREE.Material, castShadow = false): GeoBuilder {
    return this.get(`c:${material.uuid}:${castShadow ? 1 : 0}`, () => material, false, castShadow);
  }

  /** Build the meshes into a new Group and clear the builders. */
  flush(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const b of this.buckets.values()) {
      if (b.builder.triangleCount === 0) continue;
      const geo = b.builder.build(b.terrain);
      const mesh = new THREE.Mesh(geo, b.material);
      mesh.castShadow = this.castShadow && b.cast;
      mesh.receiveShadow = true;
      mesh.name = `${name}:${b.material.name || b.material.type}`;
      group.add(mesh);
      this.geometries.push(geo);
      this.triangles += b.builder.triangleCount;
      b.builder.clear();
    }
    this.buckets.clear();
    return group;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.geometries.length = 0;
  }
}

// ───────────────────────────── disposal bookkeeping ─────────────────────────────

/**
 * Tracks what a module created. `dispose` removes tracked objects from their parents, disposes geometry
 * of everything tracked (also inside fx objects) and the materials/geometries registered explicitly.
 * Library and fx materials are never disposed here.
 */
export class Owned {
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly objects: THREE.Object3D[] = [];
  private readonly sinks: GroupSink[] = [];

  material<T extends THREE.Material>(m: T): T { this.materials.push(m); return m; }
  geometry<T extends THREE.BufferGeometry>(g: T): T { this.geometries.push(g); return g; }
  sink<T extends GroupSink>(s: T): T { this.sinks.push(s); return s; }
  /** Track (and optionally attach) an object; its geometry is disposed with the module. */
  object<T extends THREE.Object3D>(o: T, parent?: THREE.Object3D): T {
    if (parent) parent.add(o);
    this.objects.push(o);
    return o;
  }

  dispose(): void {
    for (const o of this.objects) {
      o.removeFromParent();
      o.traverse((c) => {
        const g = (c as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (g) g.dispose();
      });
    }
    for (const g of this.geometries) g.dispose();
    for (const s of this.sinks) s.dispose();
    for (const m of this.materials) m.dispose();
    this.objects.length = 0;
    this.geometries.length = 0;
    this.sinks.length = 0;
    this.materials.length = 0;
  }
}

// ───────────────────────────── geometry helpers ─────────────────────────────

/** Flat-shaded frustum / prism standing on local y = 0 (rBottom == rTop gives an n-gon prism). */
export function flatCyl(
  g: GeoBuilder, m: THREE.Matrix4, rBottom: number, rTop: number, h: number, seg = 8, caps = true,
): GeoBuilder {
  const geo = new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, !caps);
  geo.translate(0, h / 2, 0);
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals();
  g.add(flat, m);
  geo.dispose();
  flat.dispose();
  return g;
}

export interface BlobOptions {
  seed: number;
  seg?: number;
  rings?: number;
  /** Radial displacement amplitude (fraction of the radius). */
  amp?: number;
  freq?: number;
  /** Horizontal strata ripple (fraction). */
  strata?: number;
  /** Segment multiplier (QualityScale.detail); default 1. */
  detail?: number;
}

/**
 * Noise-displaced unit blob (radius ~1) — rocks, boulders, reef lumps. Transform with m for size/pose.
 * Rows run bottom pole to top pole, smooth normals.
 */
export function rockBlob(g: GeoBuilder, m: THREE.Matrix4, o: BlobOptions): GeoBuilder {
  const det = o.detail ?? 1;
  const seg = Math.max(6, Math.round((o.seg ?? 10) * det));
  const rings = Math.max(4, Math.round((o.rings ?? 6) * det));
  const amp = o.amp ?? 0.28;
  const freq = o.freq ?? 1.4;
  const strata = o.strata ?? 0.05;
  const so = o.seed * 7.13;
  const pts = new Float32Array((rings + 1) * (seg + 1) * 3);
  for (let j = 0; j <= rings; j++) {
    const phi = Math.PI * (1 - j / rings);
    const uy = Math.cos(phi);
    const sr = Math.sin(phi);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const ux = sr * Math.cos(a);
      const uz = sr * Math.sin(a);
      const n = fbm3(ux * freq + so, uy * freq + so * 0.37, uz * freq - so * 0.61, 3);
      const r = (1 + amp * (n - 0.5) * 2) * (1 + strata * Math.sin(uy * 7 + so));
      const k = (j * (seg + 1) + i) * 3;
      pts[k] = ux * r;
      pts[k + 1] = uy * r;
      pts[k + 2] = uz * r;
    }
  }
  return g.grid(rings + 1, seg + 1, pts, { closeCols: true, flip: true }, m);
}

/**
 * Tube of radius r around the ellipse (a along X, b along Y) in the local XY plane (ring axis +Z).
 * Used for rib rings, flanges and neon hoops.
 */
export function ellipseTube(
  g: GeoBuilder, m: THREE.Matrix4, a: number, b: number, r: number, seg = 28, segr = 6,
  arc0 = 0, arc1 = Math.PI * 2,
): GeoBuilder {
  const rows = segr + 1;
  const cols = seg + 1;
  const pts = new Float32Array(rows * cols * 3);
  const closed = Math.abs(arc1 - arc0 - Math.PI * 2) < 1e-6;
  for (let i = 0; i < rows; i++) {
    const be = (i / segr) * Math.PI * 2;
    const cb = Math.cos(be);
    const sb = Math.sin(be);
    for (let j = 0; j < cols; j++) {
      const t = arc0 + (j / seg) * (arc1 - arc0);
      const ct = Math.cos(t);
      const st = Math.sin(t);
      const nl = Math.hypot(b * ct, a * st) || 1;
      const nx = (b * ct) / nl;
      const ny = (a * st) / nl;
      const k = (i * cols + j) * 3;
      pts[k] = a * ct + r * cb * nx;
      pts[k + 1] = b * st + r * cb * ny;
      pts[k + 2] = r * sb;
    }
  }
  return g.grid(rows, cols, pts, { closeCols: closed }, m);
}

/**
 * Vertical band (arc of a cylinder shell) between heights y0..y1 at radius r over the angular range
 * a0..a1 (radians, +X toward +Z), facing outward. Used for hazard sectors, collars and stains.
 */
export function bandArc(
  g: GeoBuilder, m: THREE.Matrix4, r: number, y0: number, y1: number, a0: number, a1: number, seg = 6,
): GeoBuilder {
  const pts = new Float32Array(2 * (seg + 1) * 3);
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j <= seg; j++) {
      const a = a0 + ((a1 - a0) * j) / seg;
      const k = (i * (seg + 1) + j) * 3;
      pts[k] = Math.cos(a) * r;
      pts[k + 1] = i === 0 ? y0 : y1;
      pts[k + 2] = Math.sin(a) * r;
    }
  }
  return g.grid(2, seg + 1, pts, { flip: true }, m);
}

const _up = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _l = new THREE.Matrix4();
const _o = new THREE.Matrix4();

/** Box of cross-section t x t spanning point a to point b, both given in the space of `base`. */
export function strut(
  g: GeoBuilder, base: THREE.Matrix4, ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number,
): void {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length();
  if (len < 1e-5) return;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  _l.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(t, len, t));
  g.box(_o.multiplyMatrices(base, _l));
}

/** Polygon profile of a chevron band (apex up) of horizontal half-width hw, rise hh, band thickness t. */
export function chevronProfile(hw: number, hh: number, t: number): number[] {
  return [-hw, 0, 0, hh, hw, 0, hw, t, 0, hh + t, -hw, t];
}

/** Octagon-ish regular polygon profile (CCW) of circumradius r with n sides. */
export function ngonProfile(r: number, n: number, rot = 0): number[] {
  const p: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    p.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  return p;
}

/** Accumulates ribbons (strips with strip UVs: u = metres along * uScale, v = 0..1 across) into one geometry. */
export class RibbonBatch {
  private readonly pos: number[] = [];
  private readonly uvs: number[] = [];
  private readonly idx: number[] = [];

  get triangleCount(): number { return this.idx.length / 3; }

  /**
   * points / sides are xyz triples; `sides` is the HALF-width offset vector at each point (so the strip
   * spans p - side .. p + side). u0 offsets the u coordinate.
   */
  add(points: ArrayLike<number>, sides: ArrayLike<number>, uScale = 1, u0 = 0): this {
    const n = points.length / 3;
    const base = this.pos.length / 3;
    let along = 0;
    for (let i = 0; i < n; i++) {
      const px = points[i * 3]!; const py = points[i * 3 + 1]!; const pz = points[i * 3 + 2]!;
      if (i > 0) {
        along += Math.hypot(px - points[(i - 1) * 3]!, py - points[(i - 1) * 3 + 1]!, pz - points[(i - 1) * 3 + 2]!);
      }
      const sx = sides[i * 3]!; const sy = sides[i * 3 + 1]!; const sz = sides[i * 3 + 2]!;
      this.pos.push(px - sx, py - sy, pz - sz, px + sx, py + sy, pz + sz);
      const u = u0 + along * uScale;
      this.uvs.push(u, 0, u, 1);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    return this;
  }

  /** Finish. Returns null when empty. Normals are recomputed from the surface. */
  build(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setIndex(this.idx.length / 3 > 21000 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

// ───────────────────────────── shared TSL materials ─────────────────────────────

/** A float TSL uniform the owning module advances once per frame (shared by all of its materials). */
export type TimeUniform = THREE.UniformNode<'float', number>;
export const timeUniform = (): TimeUniform => uniform(0);

/**
 * Animated white-water foam for ribbons (uv.y across the strip, noise in world space). Translucent,
 * double sided, no depth write. The caller owns (disposes) the material and advances `uTime`.
 */
export function createFoamMaterial(uTime: TimeUniform, strength = 0.9): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.name = 'prop-foam';
  const p = positionWorld;
  const t = uTime;
  const n1 = mx_noise_float(vec3(p.x.mul(0.9), p.z.mul(0.9), t.mul(0.5)));
  const n2 = mx_noise_float(vec3(p.x.mul(2.9), p.z.mul(2.9), t.mul(1.1).add(5.0)));
  const f = n1.mul(0.6).add(n2.mul(0.4)).mul(0.5).add(0.5);
  const v = uv().y;
  const edge = smoothstep(0.0, 0.3, v).mul(smoothstep(0.65, 1.0, v).oneMinus());
  m.colorNode = vec3(0.94, 0.985, 1.0);
  m.opacityNode = smoothstep(0.36, 0.7, f).mul(edge).mul(strength);
  return m;
}

/** Deterministic small hash in [0,1) from an integer (for per-prop variation). */
export function hash01(i: number): number {
  let h = Math.imul(i + 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export const TAU = Math.PI * 2;
