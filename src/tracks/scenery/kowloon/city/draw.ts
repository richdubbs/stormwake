/**
 * Modelling on the city material: boxes, cylinders, beams, free quads and wall ribbons whose UVs are METRES, each stamped with an
 * atlas layer and a paint (./material). The same calls work into the static kit (the course's merged chunks) and into a private
 * builder that becomes one mesh (animated and catastrophe-gated props).
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext } from '../../kit/types';
import { L, type LayerId } from './atlas';
import { CITY_ATTRIBUTE, cityCode, cityDetailMaterial, cityMaterial, type PaintName } from './material';

export { L } from './atlas';
export type { LayerId } from './atlas';
export type { PaintName } from './material';

export type P3 = readonly [number, number, number];

const _up = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const _z = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _s = new THREE.Matrix4();

/** A member is a box whose two short sides are at most this (m) and whose long side is at least MEMBER_ASPECT times them. */
const MEMBER_MAX_M = 0.4;
const MEMBER_ASPECT = 3.5;
/** Members whose two short sides are at most this (m) are drawn as three-sided bars (a wider limit on high, medium and low). */
const PRISM_MAX_M = 0.2;
/** The bar's cross-section, anticlockwise: a flat side and an edge opposite, as wide and as deep as the square it replaces. */
const BAR: ReadonlyArray<readonly [number, number]> = [[-0.5, -0.5], [0.5, -0.5], [0, 0.5]];

/**
 * The unit box under `m`. A thin member (a rail, a strut, a post, a long thin ledge) leaves out the two end faces along its long
 * axis: eight triangles instead of twelve, and the open ends are too small to be seen; the thinnest are three-sided bars of six,
 * which at their size cannot be told from square ones. Everything else is the whole box.
 */
export function leanBox(b: GeoBuilder, m: THREE.Matrix4, prismMax = PRISM_MAX_M): void {
  const e = m.elements;
  const size = [Math.hypot(e[0]!, e[1]!, e[2]!), Math.hypot(e[4]!, e[5]!, e[6]!), Math.hypot(e[8]!, e[9]!, e[10]!)];
  const long = size[0]! >= size[1]! && size[0]! >= size[2]! ? 0 : size[1]! >= size[2]! ? 1 : 2;
  const u = (long + 1) % 3; const v = (long + 2) % 3;
  const short = Math.max(size[u]!, size[v]!);
  if (short > MEMBER_MAX_M || size[long]! < short * MEMBER_ASPECT) { b.box(m); return; }
  if (short <= prismMax) {
    for (let f = 0; f < 3; f++) {
      const p = BAR[f]!; const q = BAR[(f + 1) % 3]!;
      for (let i = 0; i < 4; i++) {
        const c = i % 2 === 0 ? p : q;
        _quad[i * 3 + u] = c[0]; _quad[i * 3 + v] = c[1]; _quad[i * 3 + long] = i < 2 ? -0.5 : 0.5;
      }
      b.grid(2, 2, _quad, {}, m);
    }
    return;
  }
  for (const [n, t] of [[u, v], [v, u]] as const) {
    for (const side of [-0.5, 0.5]) {
      for (let i = 0; i < 4; i++) {
        _quad[i * 3 + n] = side;
        _quad[i * 3 + t] = i % 2 === 0 ? -0.5 : 0.5;
        _quad[i * 3 + long] = i < 2 ? -0.5 : 0.5;
      }
      // front of the grid = (column step) x (row step) = unit(t) x unit(long) = +-unit(n); flip when it points into the box
      const sign = (t + 1) % 3 === long ? 1 : -1;
      b.grid(2, 2, _quad, { flip: sign * side < 0 }, m);
    }
  }
}
const _quad = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

function stamp(b: GeoBuilder, layer: LayerId, paint: PaintName): GeoBuilder {
  b.waterY = cityCode(layer, paint);
  b.uvScale = 1;
  return b;
}

/** A closed square pyramid of six triangles: base 1 x 1 at y = 0, point at y = 1, flat shaded. */
const PYRAMID = ((): THREE.BufferGeometry => {
  const c: ReadonlyArray<P3> = [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 0, -0.5], [-0.5, 0, -0.5]];
  const tip: P3 = [0, 1, 0];
  const tris: P3[] = [];
  for (let i = 0; i < 4; i++) tris.push(c[i]!, c[(i + 1) % 4]!, tip);
  tris.push(c[0]!, c[2]!, c[1]!, c[0]!, c[3]!, c[2]!);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  g.computeVertexNormals();
  return g;
})();

/** A lit cap on a post: a pyramid with its base `s` square centred at (x, y, z) and its point `h` above. */
export function pyramidAt(b: GeoBuilder, x: number, y: number, z: number, s: number, h: number, yaw = 0): void {
  b.add(PYRAMID, xf(x, y, z, s, h, s, yaw));
}

/** `leanBox` with the arguments of GeoBuilder.boxAt (the lit strips and lamps of the emissive layer). */
export function leanAt(b: GeoBuilder, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void {
  leanBox(b, xf(x, y, z, sx, sy, sz, yaw, pitch, roll));
}

/** A small part: a thin member up to this long (m), or anything whose longest side is under TINY_M. */
const DETAIL_LONG_M = 5;
const TINY_M = 1;

/** Boxes smaller than this in every direction (m) are not drawn at all: on high and up, on medium, on low. */
const SKIP_M = [0, 0.36, 0.5] as const;
/** The widest member drawn as a three-sided bar: extreme and ultra, high, medium, low (m). */
const PRISM_M = { extreme: PRISM_MAX_M, ultra: PRISM_MAX_M, high: 0.33, medium: 0.36, low: 0.36 } as const;
const longest = (m: THREE.Matrix4): number => { const e = m.elements; return Math.max(Math.hypot(e[0]!, e[1]!, e[2]!), Math.hypot(e[4]!, e[5]!, e[6]!), Math.hypot(e[8]!, e[9]!, e[10]!)); };

/** Whether the unit box under `m` is a small part: it goes into the detail layer, which drops out with distance. */
function isDetail(m: THREE.Matrix4): boolean {
  const e = m.elements;
  const a = Math.hypot(e[0]!, e[1]!, e[2]!); const b = Math.hypot(e[4]!, e[5]!, e[6]!); const c = Math.hypot(e[8]!, e[9]!, e[10]!);
  const long = Math.max(a, b, c);
  const mid = a + b + c - long - Math.min(a, b, c);
  return long < TINY_M || (mid <= MEMBER_MAX_M && long <= DETAIL_LONG_M);
}

const SIGN_LAYERS: readonly LayerId[] = [L.signs, L.signsB, L.signsC];

/**
 * Which cells a sign board shows. Every board takes one of the three sign layers and a whole-cell shift of its own from the place
 * where it hangs, so that neighbours never carry the same run of characters (deterministic: no random source).
 */
function scatterSign(a: P3, uv: readonly [number, number, number, number]): [LayerId, readonly [number, number, number, number]] {
  const key = Math.floor(a[0] * 5.3) * 73856093 ^ Math.floor(a[1] * 3.1) * 19349663 ^ Math.floor(a[2] * 4.7) * 83492791;
  const h = Math.imul(key | 0, 0x9e3779b1) >>> 8;
  const du = (h >> 2) & 3; const dv = (h >> 4) & 3;
  return [SIGN_LAYERS[(h >> 7) % 3]!, [uv[0] + du, uv[1] + dv, uv[2] + du, uv[3] + dv]];
}

export class Draw {
  /** `lite`: 0 on high and up; 1 on medium (coarser rounds, plainer fittings, no tiny ones); 2 on low (coarser again). */
  constructor(
    private readonly source: (x: number, z: number) => GeoBuilder, private readonly small: (x: number, z: number) => GeoBuilder = source,
    readonly lite: 0 | 1 | 2 = 0, private readonly bar: number = PRISM_MAX_M,
  ) {}

  /** The builder for geometry near (x, z) stamped with `layer` in `paint`. UVs of boxes and cylinders are world metres. */
  at(layer: LayerId, paint: PaintName, x: number, z: number): GeoBuilder {
    return stamp(this.source(x, z), layer, paint);
  }

  private place(layer: LayerId, paint: PaintName, x: number, z: number, m: THREE.Matrix4): void {
    if (this.lite && longest(m) < SKIP_M[this.lite]) return;
    leanBox(stamp((isDetail(m) ? this.small : this.source)(x, z), layer, paint), m, this.bar);
  }

  box(layer: LayerId, paint: PaintName, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void {
    this.place(layer, paint, x, z, xf(x, y, z, sx, sy, sz, yaw, pitch, roll));
  }

  /** A unit box under an arbitrary matrix (local frames of modelled props); (x, z) only picks the chunk. */
  boxM(layer: LayerId, paint: PaintName, m: THREE.Matrix4): void {
    this.place(layer, paint, m.elements[12]!, m.elements[14]!, m);
  }

  /** Cylinder standing on (x, y, z). */
  cyl(layer: LayerId, paint: PaintName, x: number, y: number, z: number, rBottom: number, rTop: number, h: number, seg = 8, caps: 'both' | 'top' | 'bottom' | 'none' = 'top'): void {
    const r = Math.max(rBottom, rTop);
    if (this.lite) { seg = Math.min(seg, r < 0.6 ? 5 : 6); if (r < 0.12) caps = 'none'; }
    else if (r < 0.6 && this.bar > PRISM_MAX_M) seg = Math.min(seg, 6);
    const detail = (r <= 0.2 && h <= 12) || (r <= 0.6 && h <= 0.7);
    stamp((detail ? this.small : this.source)(x, z), layer, paint).cylAt(x, y, z, rBottom, rTop, h, seg, caps);
  }

  /** A square-section member from a to b: `w` wide, `h` thick. */
  beam(layer: LayerId, paint: PaintName, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h = w): void {
    _d.set(bx - ax, by - ay, bz - az);
    const len = _d.length();
    if (len < 1e-4) return;
    _z.copy(_d).multiplyScalar(1 / len);
    _x.crossVectors(Math.abs(_z.y) > 0.999 ? _x.set(1, 0, 0) : _up, _z).normalize();
    _y.crossVectors(_z, _x);
    _m.makeBasis(_x, _y, _z).setPosition((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2).multiply(_s.makeScale(w, h, len));
    this.place(layer, paint, (ax + bx) / 2, (az + bz) / 2, _m);
  }

  /**
   * One flat quad with its own UVs: a bottom-left, b bottom-right, c top-left, d top-right as seen from the side `face` points to.
   * uv = [u0, v0, u1, v1] in metres (a gets (u0, v0), d gets (u1, v1)).
   */
  quad(layer: LayerId, paint: PaintName, a: P3, b: P3, c: P3, d: P3, face: P3, uv: readonly [number, number, number, number]): void {
    if (layer === L.signs) [layer, uv] = scatterSign(a, uv);
    const g = this.at(layer, paint, a[0], a[2]);
    const e1x = b[0] - a[0]; const e1y = b[1] - a[1]; const e1z = b[2] - a[2];
    const e2x = c[0] - a[0]; const e2y = c[1] - a[1]; const e2z = c[2] - a[2];
    const flip = (e1y * e2z - e1z * e2y) * face[0] + (e1z * e2x - e1x * e2z) * face[1] + (e1x * e2y - e1y * e2x) * face[2] < 0;
    g.grid(2, 2, [a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]], { flip });
    const r = g.raw();
    const k = (r.vertices - 4) * 2;
    r.uv[k] = uv[0]; r.uv[k + 1] = uv[1]; r.uv[k + 2] = uv[2]; r.uv[k + 3] = uv[1];
    r.uv[k + 4] = uv[0]; r.uv[k + 5] = uv[3]; r.uv[k + 6] = uv[2]; r.uv[k + 7] = uv[3];
  }

  /**
   * A vertical rectangle: bottom centre (x, y, z), `w` wide, `h` tall, facing the unit horizontal normal (nx, nz). `u0, v0` are the
   * UVs of its lower left corner as seen from the front (so signs are never mirrored); UVs advance by `k` per metre (glyph units).
   */
  panel(layer: LayerId, paint: PaintName, x: number, y: number, z: number, nx: number, nz: number, w: number, h: number, u0 = 0, v0 = 0, k = 1): void {
    // the viewer's right when looking against the normal
    const hx = nz * w * 0.5; const hz = -nx * w * 0.5;
    this.quad(layer, paint, [x - hx, y, z - hz], [x + hx, y, z + hz], [x - hx, y + h, z - hz], [x + hx, y + h, z + hz], [nx, 0, nz], [u0, v0, u0 + w * k, v0 + h * k]);
  }

  /** A horizontal quad (a roof, a deck slab): centre, half extents along `yaw`; faces up. */
  top(layer: LayerId, paint: PaintName, x: number, y: number, z: number, sx: number, sz: number, yaw = 0): void {
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    const p = (lx: number, lz: number): P3 => [x + lx * c + lz * s, y, z - lx * s + lz * c];
    this.quad(layer, paint, p(-sx / 2, sz / 2), p(sx / 2, sz / 2), p(-sx / 2, -sz / 2), p(sx / 2, -sz / 2), [0, 1, 0], [0, 0, sx, sz]);
  }
}

export const liteOf = (ctx: BuildContext): 0 | 1 | 2 => (ctx.q.quality === 'low' ? 2 : ctx.q.quality === 'medium' ? 1 : 0);

/** A small lamp globe: a sphere on high and up, a block turned on the diagonal on medium and low (12 triangles; the glare does the rest). */
export function ball(b: GeoBuilder, lite: 0 | 1 | 2, x: number, y: number, z: number, rx: number, ry: number, rz: number, seg: number, rings: number): void {
  if (lite) b.boxAt(x, y, z, rx * 1.5, ry * 1.6, rz * 1.5, Math.PI / 4);
  else b.sphereAt(x, y, z, rx, ry, rz, rx < 0.45 ? Math.min(seg, 6) : seg, rx < 0.45 ? Math.min(rings, 3) : rings);
}

/** Draws into the course's static chunks (structures and small parts under separate material identities). */
export function staticDraw(ctx: BuildContext): Draw {
  const m = cityMaterial(ctx); const detail = cityDetailMaterial(ctx);
  return new Draw((x, z) => ctx.kit.customTerrain(m, x, z, false), (x, z) => ctx.kit.customTerrain(detail, x, z, false), liteOf(ctx), PRISM_M[ctx.q.quality]);
}

/** The geometry of a private builder drawn on the city material: its paint codes under the material's own attribute name. */
export function cityGeometry(builder: GeoBuilder): THREE.BufferGeometry {
  const geo = builder.build(true);
  geo.setAttribute(CITY_ATTRIBUTE, geo.getAttribute('aWaterY'));
  geo.deleteAttribute('aWaterY');
  return geo;
}

/** Draws into a private builder: `build(name)` makes the one mesh of it (null when nothing was drawn). The caller owns its geometry. */
export function looseDraw(ctx: BuildContext): { draw: Draw; builder: GeoBuilder; build(name: string): THREE.Mesh | null } {
  const material = cityMaterial(ctx);
  const builder = new GeoBuilder();
  return {
    draw: new Draw(() => builder, undefined, liteOf(ctx) ? 1 : 0, PRISM_M[ctx.q.quality]),
    builder,
    build(name: string): THREE.Mesh | null {
      if (builder.triangleCount === 0) return null;
      const geo = cityGeometry(builder);
      builder.clear();
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = name;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      return mesh;
    },
  };
}

/** Matrix of a unit box placed in a local frame given as a base matrix (scratch result: use at once). */
const _loc = new THREE.Matrix4();
const _out = new THREE.Matrix4();
export function local(base: THREE.Matrix4, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
  xf(x, y, z, sx, sy, sz, yaw, pitch, roll, _loc);
  return _out.multiplyMatrices(base, _loc);
}

export const DEFAULT_LAYER: LayerId = L.plain;
