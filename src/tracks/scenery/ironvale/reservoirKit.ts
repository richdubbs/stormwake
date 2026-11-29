/**
 * Shared helpers for the Ironvale upper-reservoir sector (reservoir*.ts):
 *
 *  - LatticeBatch + createLatticeMaterial: steel lattice faces (X-braced truss, ladders, chain-link, trash racks) as
 *    flat alpha-tested panels whose bracing pattern is drawn by a TSL node material from per-vertex cell coordinates.
 *    A whole 80 m crane leg costs 8 triangles; members keep a minimum width of ~1 pixel so the lattice never
 *    flickers away at range. The material is a CLONE of a library surface (so the PBR forge look carries over).
 *  - tube(): tapered n-gon member between two points (chords, masts, cables).
 *  - Rig: routes static geometry into the shared SceneKit chunks by material kind.
 *  - ChannelGuard: plan-view distance to the nearest water edge of every branch (keeps scenery out of the lanes).
 *  - small maths helpers.
 */
import * as THREE from 'three/webgpu';
import { abs, attribute, float, fract, fwidth, max, min, step } from 'three/tsl';
import type { MaterialKind } from '../../../core/contracts';
import { createTrackSample } from '../../../core/types';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import type { LFrame } from '../dynamic/propGeo';

export const TAU = Math.PI * 2;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth01 = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// ───────────────────────────── routing ─────────────────────────────

/**
 * Where the next static prop goes: the kit bucket (material x 400 m chunk) at the rig's (x, z). The sector deliberately
 * uses only seven surface kinds and two emissive looks (every extra material is one more draw per 400 m chunk), so
 * the kinds the geometry code asks for are folded onto that set.
 */
const KIND_MAP: Partial<Record<MaterialKind, MaterialKind>> = {
  plaster: 'concrete', yachtWhite: 'concrete', limestone: 'concrete', terracotta: 'rustSteel', bronze: 'rustSteel', brass: 'rustSteel',
  titanium: 'paintedSteel', rubber: 'carbon', glass: 'carbon',
};

export class Rig {
  constructor(readonly ctx: BuildContext, public x = 0, public z = 0) {}
  at(x: number, z: number): this { this.x = x; this.z = z; return this; }
  /** Static surface geometry (every bucket casts shadows: no separate no-shadow buckets, to keep the draw count down). */
  g(kind: MaterialKind, _castShadow = true): GeoBuilder {
    return this.ctx.kit.surface(KIND_MAP[kind] ?? kind, this.x, this.z, true);
  }
  /** Emissive geometry: red aviation/warning lights or amber sodium/lamp light (two shared materials). */
  e(color: string, _intensity: number): GeoBuilder {
    return color.toLowerCase().startsWith('#ff2') ? this.ctx.kit.emissive('#ff2a1a', 4.5, this.x, this.z) : this.ctx.kit.emissive('#ffb23a', 3.2, this.x, this.z);
  }
}

// ───────────────────────────── lattice panels ─────────────────────────────

/** 0 = X-braced truss, 1 = ladder (rails + rungs), 2 = chain-link fence, 3 = trash rack (vertical bars + ribs). */
export type LatticeMode = 0 | 1 | 2 | 3;

export interface PanelOpts {
  mode?: LatticeMode;
  /** Member thickness in metres (default 0.22). */
  member?: number;
  /** Tint multiplier at the p00-p10 edge and at the p01-p11 edge (corrosion gradient). */
  lo?: number;
  hi?: number;
  /** Per-channel tint multipliers (default grey). */
  r?: number; g?: number; b?: number;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n = new THREE.Vector3();

export class LatticeBatch {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly lat: number[] = [];
  private readonly mode: number[] = [];
  private readonly uvs: number[] = [];
  private readonly idx: number[] = [];
  private geometry: THREE.BufferGeometry | null = null;

  get triangleCount(): number { return this.idx.length / 3; }

  /**
   * Quad a (bottom-left) b (bottom-right) c (top-right) d (top-left), world space. u runs a->b in `nu` cells,
   * v runs a->d in `nv` cells. Front face = (b-a) x (d-a); the material is double sided anyway.
   */
  quadWorld(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, nu: number, nv: number, o: PanelOpts = {}): void {
    const mode = o.mode ?? 0;
    const member = o.member ?? 0.22;
    const cellW = Math.max(0.05, a.distanceTo(b) / Math.max(1, nu));
    const cellH = Math.max(0.05, a.distanceTo(d) / Math.max(1, nv));
    const tu = clamp(member / (2 * cellW), 0.01, 0.45);
    const tv = clamp(member / (2 * cellH), 0.01, 0.45);
    _e1.subVectors(b, a);
    _e2.subVectors(d, a);
    _n.crossVectors(_e1, _e2);
    const l = _n.length() || 1;
    _n.multiplyScalar(1 / l);
    const base = this.pos.length / 3;
    const lo = o.lo ?? 0.8;
    const hi = o.hi ?? 1;
    const cr = o.r ?? 1;
    const cg = o.g ?? 1;
    const cb = o.b ?? 1;
    const corners: Array<[THREE.Vector3, number, number, number]> = [[a, 0, 0, lo], [b, nu, 0, lo], [c, nu, nv, hi], [d, 0, nv, hi]];
    for (const [p, cu, cv, t] of corners) {
      this.pos.push(p.x, p.y, p.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      this.col.push(cr * t, cg * t, cb * t);
      this.lat.push(cu, cv, tu, tv);
      this.mode.push(mode);
      // box-projected UV from world position (1 uv = 4 m) in case the library material samples uv
      const ax = Math.abs(_n.x);
      const ay = Math.abs(_n.y);
      const az = Math.abs(_n.z);
      if (ay >= ax && ay >= az) this.uvs.push(p.x * 0.25, p.z * 0.25);
      else if (ax >= az) this.uvs.push(p.z * 0.25, p.y * 0.25);
      else this.uvs.push(p.x * 0.25, p.y * 0.25);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Same in the local space of `F` (points given as x,y,z triples). */
  panel(
    F: LFrame, a: readonly [number, number, number], b: readonly [number, number, number],
    c: readonly [number, number, number], d: readonly [number, number, number], nu: number, nv: number, o: PanelOpts = {},
  ): void {
    F.point(a[0], a[1], a[2], _a);
    F.point(b[0], b[1], b[2], _b);
    F.point(c[0], c[1], c[2], _c);
    F.point(d[0], d[1], d[2], _d);
    this.quadWorld(_a, _b, _c, _d, nu, nv, o);
  }

  /** Mesh for this batch (null if empty). The caller adds it to the scene and calls dispose() with the module. */
  build(material: THREE.Material, name: string): THREE.Mesh | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aLat', new THREE.Float32BufferAttribute(this.lat, 4));
    g.setAttribute('aMode', new THREE.Float32BufferAttribute(this.mode, 1));
    g.setIndex(this.pos.length / 3 < 65535 ? new THREE.Uint16BufferAttribute(this.idx, 1) : new THREE.Uint32BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    this.geometry = g;
    const mesh = new THREE.Mesh(g, material);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  dispose(): void {
    this.geometry?.dispose();
    this.geometry = null;
  }
}

/**
 * Clone of a library surface turned into the lattice material: per-vertex tint, double sided, alpha-tested by the
 * procedural pattern. The caller owns (disposes) the clone; the library material and its textures are untouched.
 */
export function createLatticeMaterial(base: THREE.Material, name: string): THREE.Material {
  const m = base.clone() as THREE.MeshStandardNodeMaterial;
  m.name = name;
  m.side = THREE.DoubleSide;
  m.vertexColors = true;
  m.transparent = false;
  m.alphaTest = 0.5;
  // thin lattice members catch no environment light: keep them readable (steel is not a mirror at this scale)
  if (typeof m.metalness === 'number') m.metalness = Math.min(m.metalness, 0.15);
  if (typeof m.roughness === 'number') m.roughness = Math.max(m.roughness, 0.7);

  const lat = attribute('aLat', 'vec4');
  const mode = attribute('aMode', 'float');
  const fu = fract(lat.x);
  const fv = fract(lat.y);
  // members never thinner than ~1.1 pixel: the lattice degrades into a solid mass instead of aliasing away
  const px = max(fwidth(lat.x), 0.0001);
  const py = max(fwidth(lat.y), 0.0001);
  const tu = max(abs(lat.z), px.mul(1.1));
  const tv = max(abs(lat.w), py.mul(1.1));
  const tm = tu.add(tv).mul(0.75);

  const edgesU = max(step(fu, tu), step(float(1).sub(fu), tu));
  const edgesV = max(step(fv, tv), step(float(1).sub(fv), tv));
  const diag = max(step(abs(fu.sub(fv)), tm), step(abs(fu.add(fv).sub(1)), tm));
  const truss = max(max(diag, edgesU), edgesV);
  const ladder = max(edgesU, step(abs(fv.sub(0.5)), tv));
  const fine = tm.mul(0.42);
  const fence = max(max(step(abs(fu.sub(fv)), fine), step(abs(fu.add(fv).sub(1)), fine)), edgesV);
  const rack = max(step(fu, tu.mul(1.6)), max(edgesV, step(abs(fv.sub(0.5)), tv.mul(0.7))));
  const sel = (i: number) => step(abs(mode.sub(i)), 0.5);
  const mask = min(float(1), truss.mul(sel(0)).add(ladder.mul(sel(1))).add(fence.mul(sel(2))).add(rack.mul(sel(3))));
  m.opacityNode = mask;
  return m;
}

// ───────────────────────────── members ─────────────────────────────

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _l = new THREE.Matrix4();
const _o = new THREE.Matrix4();

/** Tapered n-gon member from (ax, ay, az) to (bx, by, bz) given in the space of `base`. */
export function tube(
  g: GeoBuilder, base: THREE.Matrix4, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  rA: number, rB: number, seg = 4, caps: 'both' | 'top' | 'bottom' | 'none' = 'none',
): void {
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  if (len < 1e-5) return;
  _q.setFromUnitVectors(_up, _dir.multiplyScalar(1 / len));
  _l.compose(_p.set(ax, ay, az), _q, _one);
  g.cyl(_o.multiplyMatrices(base, _l), rA, rB, len, seg, caps);
}

/** Thin triangular member (6 triangles) between two points of the space of `base`; `t` is its approximate thickness. */
export function bar(g: GeoBuilder, base: THREE.Matrix4, ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number): void {
  tube(g, base, ax, ay, az, bx, by, bz, t * 0.6, t * 0.6, 3, 'none');
}

/** Cross-section frame of a beam from a to b (local space): unit side and up vectors. */
function beamFrame(a: readonly [number, number, number], b: readonly [number, number, number], hint: readonly [number, number, number]): {
  dir: THREE.Vector3; side: THREE.Vector3; up: THREE.Vector3;
} {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
  const h = new THREE.Vector3(hint[0], hint[1], hint[2]);
  if (Math.abs(dir.dot(h)) > 0.98) h.set(1, 0, 0);
  const side = new THREE.Vector3().crossVectors(dir, h).normalize();
  const up = new THREE.Vector3().crossVectors(side, dir).normalize();
  return { dir, side, up };
}

export interface BeamOpts extends PanelOpts {
  /** Real chord members at the four corners (kit builder) with this radius. */
  chords?: GeoBuilder;
  chordR?: number;
  /** Which faces to draw (default all four): top, bottom, left, right. */
  faces?: readonly [boolean, boolean, boolean, boolean];
}

/**
 * Box-section lattice beam from a to b (local space of F) with cross-section width x height at each end
 * (width along `side` = dir x hint, height along `up`). `bays` X-braced cells along the length.
 */
export function latticeBeam(
  L: LatticeBatch, F: LFrame, a: readonly [number, number, number], b: readonly [number, number, number],
  hint: readonly [number, number, number], wa: number, ha: number, wb: number, hb: number, bays: number, o: BeamOpts = {},
): void {
  const { side, up } = beamFrame(a, b, hint);
  const P = (end: 0 | 1, sx: number, sy: number): [number, number, number] => {
    const e = end === 0 ? a : b;
    const w = end === 0 ? wa : wb;
    const h = end === 0 ? ha : hb;
    return [
      e[0] + side.x * sx * w / 2 + up.x * sy * h / 2,
      e[1] + side.y * sx * w / 2 + up.y * sy * h / 2,
      e[2] + side.z * sx * w / 2 + up.z * sy * h / 2,
    ];
  };
  const faces = o.faces ?? [true, true, true, true];
  // top (sy=+1), bottom (sy=-1), left (sx=-1), right (sx=+1)
  if (faces[0]) L.panel(F, P(0, -1, 1), P(1, -1, 1), P(1, 1, 1), P(0, 1, 1), bays, 1, o);
  if (faces[1]) L.panel(F, P(0, -1, -1), P(1, -1, -1), P(1, 1, -1), P(0, 1, -1), bays, 1, o);
  if (faces[2]) L.panel(F, P(0, -1, -1), P(1, -1, -1), P(1, -1, 1), P(0, -1, 1), bays, 1, o);
  if (faces[3]) L.panel(F, P(0, 1, -1), P(1, 1, -1), P(1, 1, 1), P(0, 1, 1), bays, 1, o);
  if (o.chords) {
    const r = o.chordR ?? 0.16;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const p0 = P(0, sx, sy);
        const p1 = P(1, sx, sy);
        tube(o.chords, F.base, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], r, r, 4, 'none');
      }
    }
  }
}

// ───────────────────────────── channel guard ─────────────────────────────

/**
 * Plan-view clearance to the nearest water edge of every branch (samples every ~6 m, kept in a 100 m grid so a query
 * only visits the 3 x 3 neighbouring cells). Distances beyond ~100 m are reported as 100+, which is all callers need.
 */
export class ChannelGuard {
  private static readonly CELL = 100;
  private readonly x: number[] = [];
  private readonly y: number[] = [];
  private readonly z: number[] = [];
  private readonly hw: number[] = [];
  private readonly grid = new Map<number, number[]>();

  constructor(ctx: BuildContext, step = 6) {
    const sample = createTrackSample();
    for (let b = 0; b < ctx.spline.branchCount; b++) {
      const len = b === 0 ? ctx.spline.mainLength : ctx.spline.length(b);
      for (let s = 0; s <= len; s += step) {
        ctx.spline.sampleAt(b, s, 0, sample);
        const i = this.x.length;
        this.x.push(sample.cx); this.y.push(sample.cy); this.z.push(sample.cz); this.hw.push(sample.halfWidth);
        // register in every cell the water edge can reach into (half width + a 100 m query radius stays within one neighbour ring)
        const key = this.key(Math.floor(sample.cx / ChannelGuard.CELL), Math.floor(sample.cz / ChannelGuard.CELL));
        let list = this.grid.get(key);
        if (!list) this.grid.set(key, (list = []));
        list.push(i);
      }
    }
  }

  private key(cx: number, cz: number): number { return (cx + 4096) * 8192 + (cz + 4096); }

  /** Distance from (x, z) to the nearest water edge (negative inside a channel). Samples whose water is > 45 m away vertically are ignored. */
  clearance(x: number, z: number, y = Number.NaN): number {
    let best = 100;
    const cx = Math.floor(x / ChannelGuard.CELL);
    const cz = Math.floor(z / ChannelGuard.CELL);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const list = this.grid.get(this.key(cx + i, cz + j));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const n = list[k]!;
          if (!Number.isNaN(y) && Math.abs(this.y[n]! - y) > 45) continue;
          const d = Math.hypot(this.x[n]! - x, this.z[n]! - z) - this.hw[n]!;
          if (d < best) best = d;
        }
      }
    }
    return best;
  }
}

/** Ground height with the "no surface" sentinel mapped to NaN. */
export function groundAt(ctx: BuildContext, x: number, z: number): number {
  const h = ctx.ground.heightAt(x, z);
  return h < -900 ? Number.NaN : h;
}
