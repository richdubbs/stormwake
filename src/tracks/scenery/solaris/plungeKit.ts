/**
 * Shared helpers for the Solaris Spillway Plunge sector (plunge*.ts): track stations along the main line,
 * profile sweeps (masonry runs that follow the spline), arch rings, rock blobs, owned-resource bookkeeping
 * and the small TSL / instancing utilities used by the animated pieces. Build-time only.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import { marbleAt } from './colonnadeMarble';
import type { FoamBatch, WaterBatch } from './plungeWater';

export const MAIN = 0;
export const TAU = Math.PI * 2;
export const HALF_PI = Math.PI / 2;

/** All the spillway's marble merges into one kit chunk (anchored mid-canal), so it costs one draw call. */
export function plungeMarble(ctx: BuildContext): GeoBuilder {
  const c = ctx.frame(MAIN, 3520, 0);
  return marbleAt(ctx, c.x, c.z);
}

/** One station of the main line: centre, both channel edges (banked water height) and the local axes. */
export interface Stn {
  s: number;
  x: number; y: number; z: number;
  rx: number; rz: number;
  tx: number; ty: number; tz: number;
  yaw: number;
  hw: number;
  /** Water height at the left (-1) / right (+1) channel edge. */
  yL: number; yR: number;
}

export function makeStations(ctx: BuildContext, s0: number, s1: number, ds: number): Stn[] {
  const n = Math.max(2, Math.ceil((s1 - s0) / ds) + 1);
  const out: Stn[] = [];
  for (let i = 0; i < n; i++) {
    const s = s0 + ((s1 - s0) * i) / (n - 1);
    const c = ctx.frame(MAIN, s, 0);
    const hw = c.halfWidth;
    out.push({
      s, x: c.x, y: c.y, z: c.z, rx: c.rx, rz: c.rz, tx: c.tx, ty: c.ty, tz: c.tz, yaw: c.yaw, hw,
      yL: ctx.frame(MAIN, s, -hw).y, yR: ctx.frame(MAIN, s, hw).y,
    });
  }
  return out;
}

/** Single station at distance s. */
export function stationAt(ctx: BuildContext, s: number): Stn {
  return makeStations(ctx, s, s + 1e-3, 1)[0]!;
}

/** World x of the point `du` metres beyond the channel edge on `side` (du < 0 is inside the channel). */
export const edgeX = (st: Stn, side: number, du: number): number => st.x + st.rx * side * (st.hw + du);
export const edgeZ = (st: Stn, side: number, du: number): number => st.z + st.rz * side * (st.hw + du);
export const edgeY = (st: Stn, side: number): number => (side < 0 ? st.yL : st.yR);

/**
 * Sweep a cross-section polyline along the stations i0..i1 on one side of the channel. `prof` = [du, dy, ...]:
 * du metres outward from the channel edge, dy metres above the edge water. List it CLOCKWISE in the (du, dy) plane
 * (up the inner face, outward over the top, down the outer face) for the right side; the left side is its mirror
 * image and is wound automatically. Every profile segment becomes its own flat strip (crisp edges).
 * `water` writes the per-vertex wet-line height (terrain materials).
 */
export function sweep(
  b: GeoBuilder, stns: readonly Stn[], i0: number, i1: number, side: 1 | -1, prof: readonly number[], water = false,
): void {
  const rows = i1 - i0 + 1;
  if (rows < 2) return;
  const np = prof.length / 2;
  for (let k = 0; k + 1 < np; k++) {
    const pts = new Float32Array(rows * 2 * 3);
    const wy = water ? new Float32Array(rows * 2) : undefined;
    for (let r = 0; r < rows; r++) {
      const st = stns[i0 + r]!;
      const ey = edgeY(st, side);
      for (let c = 0; c < 2; c++) {
        const du = prof[(k + c) * 2]!;
        const dy = prof[(k + c) * 2 + 1]!;
        const o = (r * 2 + c) * 3;
        pts[o] = edgeX(st, side, du);
        pts[o + 1] = ey + dy;
        pts[o + 2] = edgeZ(st, side, du);
        if (wy) wy[r * 2 + c] = ey;
      }
    }
    b.grid(rows, 2, pts, wy ? { flip: side < 0, waterYs: wy } : { flip: side < 0 });
  }
}

/**
 * Arch ring in a local frame (X across the span, Y up, Z depth), transformed by m: soffit barrel + both face
 * annuli. cx/spring = centre of the semicircle, rIn/rOut = intrados/extrados radii.
 */
export function archRing(
  b: GeoBuilder, m: THREE.Matrix4, cx: number, spring: number, rIn: number, rOut: number, depth: number, seg: number,
  faces = true, a0 = 0, a1 = Math.PI, opts: { faceB?: GeoBuilder; back?: boolean } = {},
): void {
  const n = Math.max(4, seg);
  const h = depth / 2;
  const sof = new Float32Array((n + 1) * 2 * 3);
  const fr = new Float32Array((n + 1) * 2 * 3);
  for (let j = 0; j <= n; j++) {
    const a = a0 + ((a1 - a0) * j) / n;
    const c = Math.cos(a);
    const s = Math.sin(a);
    for (let k = 0; k < 2; k++) {
      const o = (j * 2 + k) * 3;
      sof[o] = cx + c * rIn; sof[o + 1] = spring + s * rIn; sof[o + 2] = k === 0 ? -h : h;
      const r = k === 0 ? rIn : rOut;
      fr[o] = cx + c * r; fr[o + 1] = spring + s * r; fr[o + 2] = h;
    }
  }
  b.grid(n + 1, 2, sof, {}, m);
  if (faces) {
    (opts.faceB ?? b).grid(n + 1, 2, fr, {}, m);
    if (opts.back !== false) {
      const bk = fr.slice();
      for (let j = 0; j <= n; j++) for (let k = 0; k < 2; k++) bk[(j * 2 + k) * 3 + 2] = -h;
      b.grid(n + 1, 2, bk, { flip: true }, m);
    }
  }
}

/** Noise-displaced unit blob (rocks, boulders). Rows run from the bottom pole to the top pole. */
export function blob(
  b: GeoBuilder, m: THREE.Matrix4, seed: number, seg = 8, rings = 5, amp = 0.3, freq = 1.3, strata = 0.04,
): void {
  const pts = new Float32Array((rings + 1) * (seg + 1) * 3);
  const so = seed * 7.13;
  for (let j = 0; j <= rings; j++) {
    const phi = Math.PI * (1 - j / rings);
    const uy = Math.cos(phi);
    const sr = Math.sin(phi);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      const ux = sr * Math.cos(a);
      const uz = sr * Math.sin(a);
      const n = fbm3(ux * freq + so, uy * freq + so * 0.37, uz * freq - so * 0.61, 3);
      const r = (1 + amp * (n - 0.5) * 2) * (1 + strata * Math.sin(uy * 7 + so));
      const k = (j * (seg + 1) + i) * 3;
      pts[k] = ux * r; pts[k + 1] = uy * r; pts[k + 2] = uz * r;
    }
  }
  b.grid(rings + 1, seg + 1, pts, { closeCols: true, flip: true }, m);
}

/** Local frame (world position + yaw/pitch/roll) so props are modelled in their own coordinates. */
export class LF {
  readonly base = new THREE.Matrix4();
  private readonly loc = new THREE.Matrix4();
  private readonly out = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();
  constructor(x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0) { xf(x, y, z, 1, 1, 1, yaw, pitch, roll, this.base); }
  set(x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0): this { xf(x, y, z, 1, 1, 1, yaw, pitch, roll, this.base); return this; }
  /** base * local transform. Returns a shared scratch matrix: use immediately. */
  m(lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
    xf(lx, ly, lz, sx, sy, sz, yaw, pitch, roll, this.loc);
    return this.out.multiplyMatrices(this.base, this.loc);
  }
  /** World position of a local point (shared scratch vector). */
  p(lx: number, ly: number, lz: number): THREE.Vector3 { return this.v.set(lx, ly, lz).applyMatrix4(this.base); }
}

/** Disposal bookkeeping for everything this sector creates (never the shared material library or fx materials). */
export class Owner {
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly objs: THREE.Object3D[] = [];
  private readonly unsubs: Array<() => void> = [];
  geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }
  mat<T extends THREE.Material>(m: T): T { this.mats.push(m); return m; }
  on(u: () => void): void { this.unsubs.push(u); }
  obj<T extends THREE.Object3D>(o: T, parent?: THREE.Object3D): T {
    if (parent) parent.add(o);
    this.objs.push(o);
    return o;
  }
  dispose(): void {
    for (const u of this.unsubs) u();
    for (const o of this.objs) {
      o.removeFromParent();
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    }
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.unsubs.length = 0; this.objs.length = 0; this.geos.length = 0; this.mats.length = 0;
  }
}

/** Instance placement for the shared fx sheets (waterfalls, mist, rainbows). */
export interface Place {
  x: number; y: number; z: number;
  yaw?: number; pitch?: number; roll?: number;
  sx?: number; sy?: number; sz?: number;
}

/**
 * ONE InstancedMesh that re-uses an fx mesh's geometry and material (so a whole family of falls / mist columns /
 * rainbows costs one draw call). The fx library owns the geometry and material: they are NOT disposed here.
 */
export function instancedFx(
  owner: Owner, parent: THREE.Object3D, src: THREE.Mesh, list: readonly Place[], name: string,
): THREE.InstancedMesh | null {
  if (list.length === 0) return null;
  const mesh = new THREE.InstancedMesh(src.geometry, src.material, list.length);
  mesh.name = name;
  const m = new THREE.Matrix4();
  list.forEach((p, i) => {
    xf(p.x, p.y, p.z, p.sx ?? 1, p.sy ?? 1, p.sz ?? 1, p.yaw ?? 0, p.pitch ?? 0, p.roll ?? 0, m);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = src.renderOrder;
  mesh.computeBoundingSphere();
  owner.obj(mesh, parent);
  return mesh;
}

/** Highest surface among a few probes around a point (cheap footprint test against the terrain heightfield). */
export function groundMax(ctx: BuildContext, x: number, z: number, r: number): number {
  let h = ctx.ground.heightAt(x, z);
  h = Math.max(h, ctx.ground.heightAt(x + r, z), ctx.ground.heightAt(x - r, z), ctx.ground.heightAt(x, z + r), ctx.ground.heightAt(x, z - r));
  return h;
}

export function groundMin(ctx: BuildContext, x: number, z: number, r: number): number {
  const probe = (px: number, pz: number): number => {
    const g = ctx.ground.heightAt(px, pz);
    return g < -900 ? 1000 : g;
  };
  return Math.min(probe(x, z), probe(x + r, z), probe(x - r, z), probe(x, z + r), probe(x, z - r));
}

/** u (metres beyond the edge, outward) where the terrain first reaches world height `y`, scanning outward. */
export function faceOffset(ctx: BuildContext, st: Stn, side: 1 | -1, y: number, maxOut = 40, step = 0.5): number {
  for (let du = 0; du <= maxOut; du += step) {
    const g = ctx.ground.heightAt(edgeX(st, side, du), edgeZ(st, side, du));
    if (g >= y) return du;
  }
  return maxOut;
}

/** Index of the station nearest to distance s. */
export function stnIndex(stns: readonly Stn[], s: number): number {
  const s0 = stns[0]!.s;
  const s1 = stns[stns.length - 1]!.s;
  return Math.max(0, Math.min(stns.length - 1, Math.round(((s - s0) / (s1 - s0)) * (stns.length - 1))));
}

/** Placement lists for the shared animated fx families (soft mist columns, rainbows); each list becomes ONE instanced draw. */
export interface FallSets {
  /** Soft mist columns (fx.mist class, 8 m radius x 28 m tall, scaled). */
  mist: Place[];
  /** Spray rainbow arcs. */
  rainbow: Place[];
}

export function newFallSets(): FallSets {
  return { mist: [], rainbow: [] };
}

/** What every sub-builder of the sector shares. */
export interface Sector {
  ctx: BuildContext;
  owner: Owner;
  falls: FallSets;
  /** Every cascade, spill, jet, chute and the stepped whitewater sheet: one merged mesh, one material. */
  water: WaterBatch;
  /** Foam strips and splash patches: one merged mesh. */
  foam: FoamBatch;
}

/** Cumulative-weight picker: index chosen from a weight list by r in [0, 1). */
export function pick(weights: readonly number[], r: number): number {
  let sum = 0;
  for (const w of weights) sum += w;
  let t = r * sum;
  for (let i = 0; i < weights.length; i++) {
    t -= weights[i]!;
    if (t <= 0) return i;
  }
  return weights.length - 1;
}
