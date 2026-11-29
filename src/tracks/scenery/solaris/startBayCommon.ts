/**
 * Start Bay (Marina Promenade) shared helpers: local frames, the static-geometry router, flat quads and struts,
 * terrain sampling that tolerates holes, and the dispose bookkeeping used by the animated families.
 *
 * Every static builder of the start bay is anchored in ONE spatial chunk per material (`CHUNK_X/CHUNK_Z`): the whole bay
 * is 420 m long, so one bucket per material keeps the builder count small. (The kit may re-partition triangles by
 * centroid at flush; nothing here depends on the anchor.)
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import { xf, type GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, TrackFrame } from '../kit/types';

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
/** World position that selects the (single) chunk of every start-bay builder. */
export const CHUNK_X = -60;
export const CHUNK_Z = -200;

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** A local coordinate frame: model in local metres (x right, y up, -z forward), merge by composing with `base`. */
export class Frame {
  readonly base = new THREE.Matrix4();
  private readonly loc = new THREE.Matrix4();
  private readonly out = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();

  constructor(
    public x = 0, public y = 0, public z = 0, public yaw = 0, public pitch = 0, public roll = 0,
  ) {
    xf(x, y, z, 1, 1, 1, yaw, pitch, roll, this.base);
  }

  /** base * local(translate, scale, yaw/pitch/roll). Scratch matrix: use immediately. */
  m(
    lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0,
  ): THREE.Matrix4 {
    xf(lx, ly, lz, sx, sy, sz, yaw, pitch, roll, this.loc);
    return this.out.multiplyMatrices(this.base, this.loc);
  }

  /** base * an arbitrary local matrix (scratch). */
  mm(local: THREE.Matrix4): THREE.Matrix4 { return this.out.multiplyMatrices(this.base, local); }

  /** World position of a local point (scratch vector unless `out`). */
  p(lx: number, ly: number, lz: number, out: THREE.Vector3 = this.v): THREE.Vector3 {
    return out.set(lx, ly, lz).applyMatrix4(this.base);
  }
}

/** Slim box stretched between two local points (box cross-section t x t2, long axis a->b). */
export function strut(
  g: GeoBuilder, F: Frame | null, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  t: number, t2 = t,
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.asin(Math.max(-1, Math.min(1, dy / len)));
  const loc = xf((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, t, t2, len, yaw, pitch, 0, _loc);
  g.box(F ? F.mm(loc) : loc);
}
const _loc = new THREE.Matrix4();

/** Flat quad a,b,c,d (CCW seen from the front), local points transformed by F.base (or none). */
export function quad(
  g: GeoBuilder, F: Frame | null,
  ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
): void {
  _q4[0] = ax; _q4[1] = ay; _q4[2] = az; _q4[3] = bx; _q4[4] = by; _q4[5] = bz;
  _q4[6] = dx; _q4[7] = dy; _q4[8] = dz; _q4[9] = cx; _q4[10] = cy; _q4[11] = cz;
  g.grid(2, 2, _q4, {}, F ? F.base : undefined);
}
const _q4 = new Float32Array(12);

/**
 * Flat rectangle on a vertical face whose outward horizontal normal is (nx, nz): centred at (cx, cy, cz) with width w
 * (along the face) and height h, pushed out by `off`. Seen from outside the rectangle is front-facing.
 */
export function facade(
  g: GeoBuilder, F: Frame | null, nx: number, nz: number,
  cx: number, cy: number, cz: number, w: number, h: number, off = 0.02,
): void {
  // viewer's right = up x n = (nz, 0, -nx)
  const tx = nz;
  const tz = -nx;
  const hx = (w / 2) * tx;
  const hz = (w / 2) * tz;
  const ox = cx + nx * off;
  const oz = cz + nz * off;
  quad(g, F,
    ox - hx, cy - h / 2, oz - hz, ox + hx, cy - h / 2, oz + hz,
    ox + hx, cy + h / 2, oz + hz, ox - hx, cy + h / 2, oz - hz);
}

/** Arch-topped opening profile (CCW from +Z) for `prism`: width w, straight height hs, then a semicircle. */
export function archProfile(w: number, hs: number, seg = 6): number[] {
  const r = w / 2;
  const p: number[] = [-r, 0, r, 0, r, hs];
  for (let i = 1; i < seg; i++) {
    const a = (i / seg) * Math.PI;
    p.push(r * Math.cos(a), hs + r * Math.sin(a));
  }
  p.push(-r, hs);
  return p;
}

/** Router of the start bay's static geometry. */
export class Env {
  readonly kit: BuildContext['kit'];
  readonly q: BuildContext['q'];
  /** Count multiplier (ultra 1 ... low 0.3). */
  readonly dens: number;
  /** Segment multiplier. */
  readonly det: number;
  private readonly tmp = {} as TrackFrame;

  constructor(readonly ctx: BuildContext) {
    this.kit = ctx.kit;
    this.q = ctx.q;
    this.dens = ctx.q.density;
    this.det = ctx.q.detail;
  }

  /** Static builder of a material in the start bay's single chunk (one draw call per material). */
  g(kind: MaterialKind): GeoBuilder { return this.kit.surface(kind, CHUNK_X, CHUNK_Z, true); }
  e(color: string, intensity: number): GeoBuilder { return this.kit.emissive(color, intensity, CHUNK_X, CHUNK_Z); }
  rng(salt: string): () => number { return this.ctx.rng(`startBay:${salt}`); }

  /** Frame on the main line (scratch object reused between calls: copy what you need). */
  at(s: number, u = 0, h = 0): TrackFrame { return this.ctx.frame(0, s, u, h, this.tmp); }
  /** Half width of the channel at main s. */
  hw(s: number): number { return this.at(s).halfWidth; }
  /** Water surface height (world y) on the centre line at s. */
  water(s: number): number { return this.at(s).cy; }

  /** Terrain height at world (x, z); NaN where the terrain pass has no surface. */
  ground(x: number, z: number): number {
    const h = this.ctx.ground.heightAt(x, z);
    return h < -900 ? Number.NaN : h;
  }
}

/** Min / mean / max of the valid terrain heights over a w x d oriented rectangle (3x3 .. 5x5 samples). */
export interface GroundStats { min: number; max: number; mean: number; n: number }
export function groundStats(
  env: Env, x: number, z: number, yaw: number, w: number, d: number, nx = 4, nz = 4, out: GroundStats = { min: 0, max: 0, mean: 0, n: 0 },
): GroundStats {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  let mn = Infinity;
  let mx = -Infinity;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const lx = (nx === 1 ? 0 : i / (nx - 1) - 0.5) * w;
      const lz = (nz === 1 ? 0 : j / (nz - 1) - 0.5) * d;
      // local (lx, lz) rotated by yaw about +Y (positive turns left)
      const wx = x + lx * c + lz * s;
      const wz = z - lx * s + lz * c;
      const h = env.ground(wx, wz);
      if (h !== h) continue;
      if (h < mn) mn = h;
      if (h > mx) mx = h;
      sum += h;
      n++;
    }
  }
  out.min = n ? mn : Number.NaN;
  out.max = n ? mx : Number.NaN;
  out.mean = n ? sum / n : Number.NaN;
  out.n = n;
  return out;
}

/** Create-and-track bookkeeping for one animated family. Library materials are never registered here. */
export class Keep {
  readonly geos: THREE.BufferGeometry[] = [];
  readonly mats: THREE.Material[] = [];
  readonly objs: THREE.Object3D[] = [];
  private done = false;
  geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }
  mat<T extends THREE.Material>(m: T): T { this.mats.push(m); return m; }
  obj<T extends THREE.Object3D>(o: T, parent?: THREE.Object3D): T { if (parent) parent.add(o); this.objs.push(o); return o; }
  dispose(): void {
    if (this.done) return;
    this.done = true;
    for (const o of this.objs) {
      o.removeFromParent();
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    }
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.objs.length = 0; this.geos.length = 0; this.mats.length = 0;
  }
}

/** Marks an object subtree as non-solid for geometry queries (flames, pennants, glow). */
export function nonSolid<T extends THREE.Object3D>(o: T): T {
  o.userData['nonSolid'] = true;
  return o;
}

/** One placed cliff villa (build-time record; tests assert grounding and density from it). */
export interface VillaRecord {
  x: number; z: number; s: number; k: number; w: number; d: number;
  /** floor level, foundation bottom, lowest / highest terrain sample under the footprint (world y) */
  floorY: number; baseY: number; groundMin: number; groundMax: number; row: number;
}

/** Introspection of the last build (diagnostics and tests only; never read by the game). */
export const startBayReport: { villas: VillaRecord[]; yachts: number; spots: number } = { villas: [], yachts: 0, spots: 0 };
