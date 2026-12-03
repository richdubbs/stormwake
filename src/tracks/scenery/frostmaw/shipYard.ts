/**
 * The shipwright's toolbox: everything the icebreaker modules draw with, in the ship's own frame (local -Z is the bow, y over
 * the water). All of it goes into merged static geometry in a few paint buckets per ship: `shell` for the big shapes and the
 * ship's lights, which must read from half a kilometre, `fit` for the fittings, and on ultra / high `trim` for the crumbs
 * (icicles, rail posts, ropes, hands, studs), one mesh per ship that leaves the frame while they are still too small to miss.
 * Lit panes and lamps are coats too.
 */
import * as THREE from 'three/webgpu';
import type { LFrame } from '../dynamic/propGeo';
import { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { COAT, type Coat } from './shipPaint';

export type V = readonly [number, number, number];
export type Layer = 'shell' | 'fit' | 'trim';

export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
export const lerp3 = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const dist = (a: V, b: V): number => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
export const norm = (a: V): V => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
export const smooth = (x: number): number => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** Right and up of a surface facing `n` (right as seen by someone looking at it). */
export function faceBasis(n: V): { r: V; u: V } {
  const r: V = Math.abs(n[1]) > 0.95 ? [1, 0, 0] : norm(cross([0, 1, 0], n));
  return { r, u: norm(cross(n, r)) };
}

/** The lit coats: warm cabins, whiter work rooms and the dim ones, and the lamps. */
export const GLOW = {
  cabin: COAT.winCabin,
  dim: COAT.winDim,
  work: COAT.winWork,
  bridge: COAT.winBridge,
  lamp: COAT.lamp,
  amber: COAT.amber,
  port: COAT.port,
  starboard: COAT.starboard,
  pad: COAT.pad,
} as const;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** How much of the ship a preset draws: 2 ultra and high (everything), 1 medium, 0 low. */
export const shipTier = (detail: number): 0 | 1 | 2 => (detail >= 0.8 ? 2 : detail >= 0.6 ? 1 : 0);

export class Yard {
  /** 2: ultra and high (everything); 1: medium; 0: low. */
  readonly tier: 0 | 1 | 2;
  private readonly discs = new Map<number, THREE.BufferGeometry>();
  private readonly crumbs = new GeoBuilder();

  constructor(
    readonly ctx: BuildContext, readonly F: LFrame, readonly ox: number, readonly oz: number,
    private readonly shellMat: THREE.Material, private readonly fitMat: THREE.Material,
    readonly rnd: () => number,
  ) {
    this.tier = shipTier(ctx.q.detail);
  }

  /** The builder of a layer, set to a coat. Use it at once: the coat belongs to the next primitive only. */
  g(layer: Layer, coat: Coat): GeoBuilder {
    // the lower presets hold the course to its static chunk limit: their crumbs ride with the fittings
    const b = layer === 'trim' && this.tier === 2 ? this.crumbs : this.ctx.kit.customTerrain(layer === 'shell' ? this.shellMat : this.fitMat, this.ox, this.oz);
    b.waterY = coat;
    return b;
  }

  /** The crumbs as one geometry in world space (null when the preset keeps them with the fittings). */
  trim(): THREE.BufferGeometry | null {
    return this.crumbs.vertexCount > 0 ? this.crumbs.build(true) : null;
  }

  /** Segment count scaled by the preset, never under `min`. */
  seg(n: number, min = 4): number {
    return Math.max(min, Math.round(n * (this.tier === 2 ? 1 : this.tier === 1 ? 0.7 : 0.55)));
  }

  world(p: V): THREE.Vector3 {
    return this.F.point(p[0], p[1], p[2], new THREE.Vector3());
  }

  // ───────────────────────────── primitives ─────────────────────────────

  box(layer: Layer, coat: Coat, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void {
    this.g(layer, coat).box(this.F.m(x, y, z, sx, sy, sz, yaw, pitch, roll));
  }

  /** A cylinder / frustum standing on (x, y, z). */
  cyl(
    layer: Layer, coat: Coat, x: number, y: number, z: number, r0: number, r1: number, h: number, seg = 10,
    caps: 'both' | 'top' | 'bottom' | 'none' = 'top', yaw = 0, pitch = 0, roll = 0,
  ): void {
    this.g(layer, coat).cyl(this.F.m(x, y, z, 1, 1, 1, yaw, pitch, roll), r0, r1, h, seg, caps);
  }

  private along(a: V, b: V): THREE.Matrix4 | null {
    _y.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _y.length();
    if (len < 1e-4) return null;
    _y.divideScalar(len);
    _q.setFromUnitVectors(UP, _y);
    _m.compose(_p.set(a[0], a[1], a[2]), _q, _s.set(1, 1, 1));
    return this.F.mm(_m);
  }

  /** A round member from a to b (radius r0 at a, r1 at b). */
  strut(layer: Layer, coat: Coat, a: V, b: V, r0: number, r1 = r0, seg = 4, caps: 'both' | 'top' | 'bottom' | 'none' = 'none'): void {
    const m = this.along(a, b);
    if (m) this.g(layer, coat).cyl(m, r0, r1, dist(a, b), seg, caps);
  }

  /** A rectangular member from a to b: `w` across, `h` thick. */
  bar(layer: Layer, coat: Coat, a: V, b: V, w: number, h: number): void {
    _z.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _z.length();
    if (len < 1e-4) return;
    _z.divideScalar(len);
    if (Math.abs(_z.y) > 0.98) _x.set(1, 0, 0); else _x.crossVectors(UP, _z).normalize();
    _y.crossVectors(_z, _x).normalize();
    _x.crossVectors(_y, _z);
    _m.makeBasis(_x.multiplyScalar(w), _y.multiplyScalar(h), _z.multiplyScalar(len));
    _m.setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    this.g(layer, coat).box(this.F.mm(_m));
  }

  /** A lofted sheet: rows of equal length. The front faces (colDir x rowDir). */
  sheet(layer: Layer, coat: Coat, rows: ReadonlyArray<readonly V[]>, closed = false, flip = false): void {
    this.mesh(this.g(layer, coat), rows, closed, flip);
  }

  private mesh(b: GeoBuilder, rows: ReadonlyArray<readonly V[]>, closed: boolean, flip: boolean): void {
    const cols = rows[0]!.length + (closed ? 1 : 0);
    const pts = new Float32Array(rows.length * cols * 3);
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < cols; c++) pts.set(rows[r]![c % rows[r]!.length]!, (r * cols + c) * 3);
    }
    b.grid(rows.length, cols, pts, { closeCols: closed, flip }, this.F.base);
  }

  /** Corners counter-clockwise as seen from the front. */
  quad(layer: Layer, coat: Coat, a: V, b: V, c: V, d: V): void {
    this.mesh(this.g(layer, coat), [[a, b], [d, c]], false, false);
  }

  /** A rectangle on a surface facing n, centred at c. */
  panel(layer: Layer, coat: Coat, c: V, n: V, w: number, h: number): void {
    const [a, b, d, e] = this.corners(c, n, w, h);
    this.quad(layer, coat, a, b, d, e);
  }

  /** A lit pane: in the shell layer, so the ship's lights carry as far as she does. */
  litPanel(glow: Coat, c: V, n: V, w: number, h: number): void {
    this.panel('shell', glow, c, n, w, h);
  }

  private corners(c: V, n: V, w: number, h: number): [V, V, V, V] {
    const { r, u } = faceBasis(n);
    const at = (sx: number, sy: number): V => [
      c[0] + r[0] * sx * w * 0.5 + u[0] * sy * h * 0.5, c[1] + r[1] * sx * w * 0.5 + u[1] * sy * h * 0.5,
      c[2] + r[2] * sx * w * 0.5 + u[2] * sy * h * 0.5,
    ];
    return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
  }

  /** Two concentric rings of points facing n, each lifted its own distance off c (a bevel). */
  private ringRows(c: V, n: V, r0: number, r1: number, seg: number, off0 = 0, off1 = off0): V[][] {
    const { r, u } = faceBasis(n);
    const ring = (rad: number, off: number): V[] => {
      const out: V[] = [];
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2 + Math.PI / seg;
        const x = Math.cos(a) * rad; const y = Math.sin(a) * rad;
        out.push([c[0] + r[0] * x + u[0] * y + n[0] * off, c[1] + r[1] * x + u[1] * y + n[1] * off, c[2] + r[2] * x + u[2] * y + n[2] * off]);
      }
      return out;
    };
    return [ring(r0, off0), ring(r1, off1)];
  }

  /** A flat ring (or disc, with a tiny r0) facing n. */
  ring(layer: Layer, coat: Coat, c: V, n: V, r0: number, r1: number, seg: number): void {
    this.mesh(this.g(layer, coat), this.ringRows(c, n, r0, r1, seg), true, true);
  }

  litDisc(glow: Coat, c: V, n: V, radius: number, seg: number): void {
    this.disc('shell', glow, c, n, radius, seg);
  }

  /** A whole disc facing n: a clean fan, `seg` triangles. */
  disc(layer: Layer, coat: Coat, c: V, n: V, radius: number, seg: number): void {
    let unit = this.discs.get(seg);
    if (!unit) {
      unit = new THREE.CircleGeometry(1, seg);
      this.discs.set(seg, unit);
    }
    const { r, u } = faceBasis(n);
    const k = norm(n);
    _m.makeBasis(_x.set(r[0] * radius, r[1] * radius, r[2] * radius), _y.set(u[0] * radius, u[1] * radius, u[2] * radius), _z.set(k[0], k[1], k[2]));
    _m.setPosition(c[0], c[1], c[2]);
    this.g(layer, coat).add(unit, this.F.mm(_m));
  }

  /**
   * A flat plate of any outline lying on a surface facing n: `profile` is [x0, y0, x1, y1, ...] in the surface's own right / up
   * (metres from c), extruded from `from` to `to` metres proud of c.
   */
  plate(layer: Layer, coat: Coat, c: V, n: V, profile: ReadonlyArray<number>, from: number, to: number): void {
    const { r, u } = faceBasis(n);
    const k = norm(n);
    const mid = (from + to) / 2;
    _m.makeBasis(_x.set(r[0], r[1], r[2]), _y.set(u[0], u[1], u[2]), _z.set(k[0], k[1], k[2]));
    _m.setPosition(c[0] + k[0] * mid, c[1] + k[1] * mid, c[2] + k[2] * mid);
    this.g(layer, coat).prism(this.F.mm(_m), profile, to - from);
  }

  /** A torus centred at c whose axis points along `axis` (tyres, lifebuoys, hand wheels, coiled hawsers). */
  torus(layer: Layer, coat: Coat, c: V, axis: V, radius: number, tube: number, segR = 14, segr = 6, arc = Math.PI * 2): void {
    const k = norm(axis);
    _q.setFromUnitVectors(UP, _z.set(k[0], k[1], k[2]));
    _m.compose(_p.set(c[0], c[1], c[2]), _q, _s.set(1, 1, 1));
    this.g(layer, coat).torus(this.F.mm(_m), radius, tube, segR, segr, arc);
  }

  /** Flat triangles, three corners each (gussets, the broken faces of ice): every face keeps its own hard normal. */
  faces(layer: Layer, coat: Coat, corners: readonly V[]): void {
    const pos = new Float32Array(corners.length * 3);
    const nor = new Float32Array(corners.length * 3);
    for (let i = 0; i + 2 < corners.length; i += 3) {
      const a = corners[i]!; const b = corners[i + 1]!; const c = corners[i + 2]!;
      const n = norm(cross(sub(b, a), sub(c, a)));
      pos.set(a, i * 3); pos.set(b, i * 3 + 3); pos.set(c, i * 3 + 6);
      for (let k = 0; k < 3; k++) nor.set(n, (i + k) * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    this.g(layer, coat).add(geo, this.F.base);
    geo.dispose();
  }

  /** A vertical prism over a footprint [x, z] pairs (any winding) from y0 to y1. */
  prism(layer: Layer, coat: Coat, outline: ReadonlyArray<readonly [number, number]>, y0: number, y1: number): void {
    const profile: number[] = [];
    for (const [x, z] of outline) profile.push(x, -z);
    // the profile is drawn in XY and extruded along Z: lay it down (pitch -90 degrees turns +Y into -Z and +Z into +Y)
    this.g(layer, coat).prism(this.F.m(0, (y0 + y1) / 2, 0, 1, 1, 1, 0, -Math.PI / 2), profile, y1 - y0);
  }

  sphere(layer: Layer, coat: Coat, x: number, y: number, z: number, rx: number, ry = rx, rz = rx, seg = 12, rings = 7, phi0 = 0, phi1 = Math.PI): void {
    this.g(layer, coat).sphere(this.F.m(x, y, z, rx, ry, rz), seg, rings, phi0, phi1);
  }

  lamp(glow: Coat, p: V, r: number): void {
    this.sphere('shell', glow, p[0], p[1], p[2], r, r, r, 6, 4);
  }

  // ───────────────────────────── fittings ─────────────────────────────

  /**
   * A framed window on a wall: the dark reveal proud of the wall, the lit (or dark) pane inside it and, on the higher
   * presets, a lintel that casts the recess. `lit` null = a dark pane.
   */
  window(c: V, n: V, w: number, h: number, lit: Coat | null, lintel = true): void {
    this.panel('fit', COAT.dark, add(c, mul(n, 0.035)), n, w + 0.22, h + 0.22);
    if (lit !== null) this.litPanel(lit, add(c, mul(n, 0.065)), n, w, h);
    else this.panel('fit', COAT.glass, add(c, mul(n, 0.065)), n, w, h);
    if (this.tier < 2 || !lintel) return;
    const { r, u } = faceBasis(n);
    const top = add(add(c, mul(u, h / 2 + 0.17)), mul(n, 0.13));
    this.bar('fit', COAT.white, add(top, mul(r, -w / 2 - 0.14)), add(top, mul(r, w / 2 + 0.14)), 0.24, 0.08);
    this.panel('fit', COAT.dark, add(c, mul(n, 0.078)), n, 0.05, h); // the mullion
  }

  /** A round port: a raised bevelled bezel in the hull's red, a bright inner ring and the pane inside it. */
  porthole(c: V, n: V, r: number, lit: Coat | null): void {
    const seg = this.tier === 2 ? 10 : this.tier === 1 ? 8 : 6;
    this.mesh(this.g('fit', COAT.red), this.ringRows(c, n, r * 1.78, r * 1.4, seg, 0.01, 0.13), true, true);
    this.mesh(this.g('fit', COAT.grey), this.ringRows(c, n, r * 1.4, r * 1.02, seg, 0.13, 0.065), true, true);
    // the pane is what the eye reads as round, and its fan is cheap: give it more sides than its bezel
    const round = this.tier === 2 ? 16 : seg;
    if (lit !== null) this.litDisc(lit, add(c, mul(n, 0.072)), n, r * 1.09, round);
    else this.disc('fit', COAT.glass, add(c, mul(n, 0.072)), n, r * 1.09, round);
  }

  /** A guard rail along a path of deck points: posts and rails, 1.05 m high. */
  rail(path: readonly V[], opts: { height?: number; coat?: Coat; closed?: boolean } = {}): void {
    const h = opts.height ?? 1.05;
    const coat = opts.coat ?? COAT.grey;
    const pts = opts.closed ? [...path, path[0]!] : path;
    const spacing = this.tier === 2 ? 1.75 : this.tier === 1 ? 3.6 : 5.5;
    const levels = this.tier === 2 ? [h, h * 0.52] : [h];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!; const b = pts[i + 1]!;
      const len = dist(a, b);
      if (len < 0.05) continue;
      const n = Math.max(1, Math.round(len / spacing));
      for (let k = 0; k < n; k++) {
        const p = lerp3(a, b, k / n);
        this.strut('trim', coat, p, [p[0], p[1] + h, p[2]], 0.045, 0.045, 3);
      }
      for (const y of levels) this.strut(y === h ? 'fit' : 'trim', coat, [a[0], a[1] + y, a[2]], [b[0], b[1] + y, b[2]], y === h ? 0.055 : 0.03, y === h ? 0.055 : 0.03, 3);
    }
    if (!opts.closed) {
      const p = pts[pts.length - 1]!;
      this.strut('trim', coat, p, [p[0], p[1] + h, p[2]], 0.045, 0.045, 3);
    }
  }

  /**
   * Icicles along the edge a-b: tight clusters hanging from a lumpy lip of rime, with long bare stretches between. `spacing`
   * sets how far apart the clusters tend to lie, `longest` the longest icicle, `chance` how many of the places grow one.
   * `bare` draws nothing but takes the same random draws (a face with no lip to hang from; everything built after it keeps
   * its look). `on` places a point at fraction t of the real lip where that is not the straight edge a-b (the sheer strake
   * round the bow); the clumps are still sized, and the draws counted, along a-b.
   */
  icicles(a: V, b: V, spacing: number, longest: number, chance = 0.75, bare = false, on?: (t: number) => V): void {
    if (this.tier === 0) return;
    const wide = this.tier === 2 ? 1 : 3.2;
    const len = dist(a, b);
    const at = on ?? ((t: number): V => lerp3(a, b, t));
    for (let d = this.rnd() * spacing * 9; d < len;) {
      const run = Math.min(len - d, 0.28 + this.rnd() * this.rnd() * 1.5);
      if (this.rnd() <= chance && run > 0.18) {
        const from = d / len; const to = (d + run) / len;
        this.icicleCluster(at(from), at(to), longest, bare, dist(lerp3(a, b, from), lerp3(a, b, to)));
      }
      d += run + spacing * (3.5 + this.rnd() * 15) * wide;
    }
  }

  /**
   * One clump: the crust along p-q and the icicles it has grown, longest near the middle. A stub that would grow only an icicle
   * or two is left off: on its own it reads as something stuck to the plating.
   */
  icicleCluster(p: V, q: V, longest: number, bare = false, run = dist(p, q)): void {
    if (this.tier === 0) return;
    const seg = this.tier === 2 ? 4 : 3;
    const knobs = Math.max(2, Math.round(run / 0.36));
    const crust: Array<[Coat, V, V, number, number]> = [];
    const spikes: Array<[V, V, number]> = [];
    let prev = p;
    let thick = 0.025;
    for (let i = 1; i <= knobs; i++) {
      const at = lerp3(p, q, i / knobs);
      const next: V = [at[0] + (this.rnd() - 0.5) * 0.06, at[1] - this.rnd() * 0.13, at[2] + (this.rnd() - 0.5) * 0.06];
      const t = i === knobs ? 0.012 : i % 2 === 0 ? 0.018 + this.rnd() * 0.025 : 0.04 + this.rnd() * 0.05;
      crust.push([this.rnd() < 0.35 ? COAT.rime : COAT.ice, prev, next, thick, t]);
      prev = next;
      thick = t;
    }
    const gap = (this.tier === 2 ? 1 : 2.2) / Math.max(run, 0.01);
    for (let x = this.rnd() * 0.08 * gap; x < 1; x += (0.07 + this.rnd() * this.rnd() * 0.2) * gap) {
      const middle = 1 - Math.abs(x * 2 - 1) * 0.6;
      const k = this.rnd();
      const l = 0.1 + k * k * longest * 1.3 * middle;
      const top = lerp3(p, q, x);
      const lean = this.rnd() - 0.5;
      spikes.push([[top[0], top[1] - 0.03, top[2]], [top[0] + lean * l * 0.07, top[1] - 0.03 - l, top[2] + (this.rnd() - 0.5) * l * 0.07],
        0.022 + l * (0.03 + this.rnd() * 0.07)]);
    }
    if (bare || spikes.length < (this.tier === 2 ? 4 : 2)) return;
    for (const [coat, a, b, r0, r1] of crust) this.strut('trim', coat, a, b, r0, r1, seg + 1);
    for (const [a, b, r] of spikes) this.strut('trim', COAT.ice, a, b, r, 0.004, seg);
  }

  /** A short taut lashing or net strand: a crumb. */
  rope(a: V, b: V, r: number, coat: Coat = COAT.black): void {
    if (this.tier === 0) return;
    this.strut('trim', coat, a, b, r, r, 3);
  }

  /** A wire from a to b (stays, halyards, crane falls), sagging by `sag` metres. */
  wire(a: V, b: V, r = 0.035, sag = 0, coat: Coat = COAT.dark): void {
    if (this.tier === 0) return;
    const n = sag > 0 && this.tier === 2 ? 5 : 1;
    let prev = a;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const p = lerp3(a, b, t);
      const q: V = [p[0], p[1] - sag * 4 * t * (1 - t), p[2]];
      this.strut('fit', coat, prev, q, r, r, 3);
      prev = q;
    }
  }

  /** A shaded floodlight on a bracket, facing `n`. */
  floodlight(p: V, n: V, size = 0.55): void {
    const d = norm(n);
    this.bar('fit', COAT.dark, sub(p, mul(d, size * 0.5)), add(p, mul(d, size * 0.12)), size * 1.25, size * 0.8);
    this.litPanel(GLOW.lamp, add(p, mul(d, size * 0.13)), d, size, size * 0.56);
  }
}
