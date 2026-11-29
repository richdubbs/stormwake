/**
 * GeoBuilder: accumulates transformed procedural geometry into ONE growing buffer set so that
 * thousands of props merge into a handful of draw calls. No THREE.BufferGeometry per prop.
 *
 *  - Every primitive is transformed by a Matrix4 (use `xf(...)` to make one) and carries smooth or
 *    flat normals as appropriate.
 *  - UVs are box-projected from WORLD position so texel density is uniform (1 uv = 1/uvScale m,
 *    default 4 m) whatever the primitive's size. Terrain materials are triplanar and ignore them.
 *  - `waterY` is written to the float vertex attribute `aWaterY` for every vertex appended after it
 *    is set (the terrain material needs it: local water surface height, -1000 = never near water).
 *
 * Conventions: unit boxes are centred on the origin; cylinders/cones/lathes stand on local y = 0.
 * Winding is counter-clockwise seen from outside (front faces); `grid` documents its own.
 */
import * as THREE from 'three/webgpu';

class FloatBuf {
  a: Float32Array;
  n = 0;
  constructor(cap: number) { this.a = new Float32Array(cap); }
  ensure(extra: number): void {
    if (this.n + extra <= this.a.length) return;
    let cap = this.a.length * 2;
    while (cap < this.n + extra) cap *= 2;
    const next = new Float32Array(cap);
    next.set(this.a.subarray(0, this.n));
    this.a = next;
  }
}

class IndexBuf {
  a: Uint32Array;
  n = 0;
  constructor(cap: number) { this.a = new Uint32Array(cap); }
  push3(x: number, y: number, z: number): void {
    if (this.n + 3 > this.a.length) {
      const next = new Uint32Array(this.a.length * 2);
      next.set(this.a.subarray(0, this.n));
      this.a = next;
    }
    this.a[this.n++] = x;
    this.a[this.n++] = y;
    this.a[this.n++] = z;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _nm = new THREE.Matrix3();

/**
 * Compose a transform: translate, scale (uniform if only sx given), rotate by yaw (about +Y, positive
 * turns LEFT, like boats), pitch (about +X) and roll (about +Z) in YXZ order.
 * Returns a shared scratch matrix valid until the next call: pass `out` to keep it.
 */
export function xf(
  x: number, y: number, z: number, sx = 1, sy = sx, sz = sx,
  yaw = 0, pitch = 0, roll = 0, out: THREE.Matrix4 = _m,
): THREE.Matrix4 {
  _e.set(pitch, yaw, roll, 'YXZ');
  _q.setFromEuler(_e);
  return out.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}

export interface GridOptions {
  /** Columns wrap around (tubes, arches, rings). */
  closeCols?: boolean;
  /** Reverse the winding / normals. */
  flip?: boolean;
  /** Per-vertex aWaterY (rows*cols) instead of the builder's constant. */
  waterYs?: ArrayLike<number>;
  /** Flat shading (duplicated normals per quad is NOT done: normals are smooth). Reserved. */
  smooth?: boolean;
  /**
   * ADDITIVE (tracks/terrain): emit only rows r0..r1 (inclusive) but compute normals from the whole grid,
   * so ribbon segments split at chunk borders keep seamless lighting.
   */
  emitRows?: readonly [number, number];
  /** ADDITIVE (tracks/terrain): quads for which this returns true (row, col of the quad's first vertex) are omitted. */
  skipQuad?: (row: number, col: number) => boolean;
}

export class GeoBuilder {
  /** aWaterY for subsequently appended vertices. */
  waterY = -1000;
  /** uv units per metre of the world-space projection. */
  uvScale = 0.25;

  private readonly pos = new FloatBuf(3 * 1024);
  private readonly nrm = new FloatBuf(3 * 1024);
  private readonly uvs = new FloatBuf(2 * 1024);
  private readonly wy = new FloatBuf(1024);
  private readonly idx = new IndexBuf(3 * 1024);
  private count = 0;
  private mark = 0;
  private xm = new THREE.Matrix4();

  get vertexCount(): number { return this.count; }
  get triangleCount(): number { return this.idx.n / 3; }

  // ───────────────────────────── low level ─────────────────────────────

  private begin(m: THREE.Matrix4): void {
    this.mark = this.count;
    this.xm.copy(m);
    _nm.getNormalMatrix(this.xm);
  }

  /** Append one vertex given in LOCAL space; the current transform is applied. Returns its index. */
  private vtx(lx: number, ly: number, lz: number, nx: number, ny: number, nz: number, waterY = this.waterY): number {
    const e = this.xm.elements;
    const ne = _nm.elements;
    this.pos.ensure(3);
    this.nrm.ensure(3);
    this.uvs.ensure(2);
    this.wy.ensure(1);
    const px = e[0]! * lx + e[4]! * ly + e[8]! * lz + e[12]!;
    const py = e[1]! * lx + e[5]! * ly + e[9]! * lz + e[13]!;
    const pz = e[2]! * lx + e[6]! * ly + e[10]! * lz + e[14]!;
    let wx = ne[0]! * nx + ne[3]! * ny + ne[6]! * nz;
    let wyy = ne[1]! * nx + ne[4]! * ny + ne[7]! * nz;
    let wz = ne[2]! * nx + ne[5]! * ny + ne[8]! * nz;
    const l = Math.hypot(wx, wyy, wz);
    // sector:integration: a degenerate input normal (lathe poles, zero-length prism edges, flattened scales) used to stay (0,0,0);
    // the forge's triplanar weights divide by the sum of |n|^4, so one zero normal became a NaN texel (black dot / bloom seed).
    if (l < 1e-9) { wx = 0; wyy = 1; wz = 0; } else { wx /= l; wyy /= l; wz /= l; }
    const i = this.count++;
    this.pos.a[this.pos.n++] = px; this.pos.a[this.pos.n++] = py; this.pos.a[this.pos.n++] = pz;
    this.nrm.a[this.nrm.n++] = wx; this.nrm.a[this.nrm.n++] = wyy; this.nrm.a[this.nrm.n++] = wz;
    this.uvs.n += 2;
    this.wy.a[this.wy.n++] = waterY;
    return i;
  }

  private tri(a: number, b: number, c: number): void { this.idx.push3(a, b, c); }

  /** World-box-projected UVs for everything appended since begin(). */
  private end(): void {
    const sc = this.uvScale;
    for (let i = this.mark; i < this.count; i++) {
      const x = this.pos.a[i * 3]!;
      const y = this.pos.a[i * 3 + 1]!;
      const z = this.pos.a[i * 3 + 2]!;
      const ax = Math.abs(this.nrm.a[i * 3]!);
      const ay = Math.abs(this.nrm.a[i * 3 + 1]!);
      const az = Math.abs(this.nrm.a[i * 3 + 2]!);
      let u: number;
      let v: number;
      if (ay >= ax && ay >= az) { u = x; v = z; } else if (ax >= az) { u = z; v = y; } else { u = x; v = y; }
      this.uvs.a[i * 2] = u * sc;
      this.uvs.a[i * 2 + 1] = v * sc;
    }
    this.uvs.n = this.count * 2;
  }

  // ───────────────────────────── primitives ─────────────────────────────

  /** Unit cube centred on the origin (flat-shaded), transformed by m. */
  box(m: THREE.Matrix4): this {
    this.begin(m);
    for (let f = 0; f < BOX_FACES.length; f += 9) {
      const nx = BOX_FACES[f]!; const ny = BOX_FACES[f + 1]!; const nz = BOX_FACES[f + 2]!;
      const ux = BOX_FACES[f + 3]!; const uy = BOX_FACES[f + 4]!; const uz = BOX_FACES[f + 5]!;
      const vx = BOX_FACES[f + 6]!; const vy = BOX_FACES[f + 7]!; const vz = BOX_FACES[f + 8]!;
      const base = this.count;
      for (let k = 0; k < 4; k++) {
        const a = BOX_CORNERS[k * 2]!;
        const b = BOX_CORNERS[k * 2 + 1]!;
        this.vtx(
          nx * 0.5 + ux * 0.5 * a + vx * 0.5 * b, ny * 0.5 + uy * 0.5 * a + vy * 0.5 * b,
          nz * 0.5 + uz * 0.5 * a + vz * 0.5 * b, nx, ny, nz,
        );
      }
      this.tri(base, base + 1, base + 2);
      this.tri(base, base + 2, base + 3);
    }
    this.end();
    return this;
  }

  /** Box centred at (x,y,z) with sizes sx,sy,sz and a yaw/pitch/roll. */
  boxAt(x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): this {
    return this.box(xf(x, y, z, sx, sy, sz, yaw, pitch, roll));
  }

  /**
   * Cylinder / cone frustum from local y = 0 (radius rBottom) to y = h (radius rTop), smooth sides.
   * caps: 'both' | 'top' | 'bottom' | 'none'.
   */
  cyl(m: THREE.Matrix4, rBottom: number, rTop: number, h: number, seg = 12, caps: 'both' | 'top' | 'bottom' | 'none' = 'both'): this {
    this.begin(m);
    const slant = (rBottom - rTop) / (h || 1);
    const rows: number[] = [];
    for (const [y, r] of [[0, rBottom], [h, rTop]] as const) {
      const row = this.count;
      rows.push(row);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        this.vtx(c * r, y, s * r, c, slant, s);
      }
    }
    for (let i = 0; i < seg; i++) {
      const a = rows[0]! + i;
      const b = a + 1;
      const d = rows[1]! + i;
      const c = d + 1;
      this.tri(a, c, b);
      this.tri(a, d, c);
    }
    const cap = (y: number, r: number, up: boolean): void => {
      if (r <= 1e-6) return;
      const centre = this.vtx(0, y, 0, 0, up ? 1 : -1, 0);
      const first = this.count;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        this.vtx(Math.cos(a) * r, y, Math.sin(a) * r, 0, up ? 1 : -1, 0);
      }
      for (let i = 0; i < seg; i++) {
        if (up) this.tri(centre, first + i + 1, first + i);
        else this.tri(centre, first + i, first + i + 1);
      }
    };
    if (caps === 'both' || caps === 'top') cap(h, rTop, true);
    if (caps === 'both' || caps === 'bottom') cap(0, rBottom, false);
    this.end();
    return this;
  }

  /** Cylinder standing on (x, y, z). */
  cylAt(x: number, y: number, z: number, rBottom: number, rTop: number, h: number, seg = 12, caps: 'both' | 'top' | 'bottom' | 'none' = 'both'): this {
    return this.cyl(xf(x, y, z), rBottom, rTop, h, seg, caps);
  }

  /**
   * Unit sphere (radius 1) with optional polar range [phi0, phi1] in radians (0 = top pole, PI = bottom),
   * so a dome is phi 0..PI/2. Transform by m to make ellipsoids.
   */
  sphere(m: THREE.Matrix4, seg = 14, rings = 9, phi0 = 0, phi1 = Math.PI): this {
    this.begin(m);
    const rowStart: number[] = [];
    for (let j = 0; j <= rings; j++) {
      const phi = phi0 + (j / rings) * (phi1 - phi0);
      const y = Math.cos(phi);
      const r = Math.sin(phi);
      rowStart.push(this.count);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        this.vtx(x, y, z, x, y, z);
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < seg; i++) {
        const up = rowStart[j]! + i;
        const lo = rowStart[j + 1]! + i;
        // upper ring = "top", lower ring = "bottom" of the quad (same orientation as cyl sides)
        this.tri(lo, up + 1, lo + 1);
        this.tri(lo, up, up + 1);
      }
    }
    this.end();
    return this;
  }

  sphereAt(x: number, y: number, z: number, rx: number, ry = rx, rz = rx, seg = 14, rings = 9): this {
    return this.sphere(xf(x, y, z, rx, ry, rz), seg, rings);
  }

  /** Torus lying in the local XZ plane (axis +Y) with major radius R and tube radius r. */
  torus(m: THREE.Matrix4, R: number, r: number, segR = 24, segr = 8, arc = Math.PI * 2): this {
    const rows = segr + 1;
    const cols = segR + 1;
    const pts = new Float32Array(rows * cols * 3);
    for (let i = 0; i < rows; i++) {
      const b = (i / segr) * Math.PI * 2;
      for (let j = 0; j < cols; j++) {
        const a = (j / segR) * arc;
        const rr = R + r * Math.cos(b);
        const k = (i * cols + j) * 3;
        pts[k] = Math.cos(a) * rr;
        pts[k + 1] = r * Math.sin(b);
        pts[k + 2] = Math.sin(a) * rr;
      }
    }
    return this.grid(rows, cols, pts, { closeCols: arc >= Math.PI * 2 - 1e-6, flip: true }, m);
  }

  /**
   * Surface of revolution about local +Y. profile = [r0,y0, r1,y1, ...] bottom to top (smooth normals).
   * Close the ends yourself by starting/finishing at r = 0.
   */
  lathe(m: THREE.Matrix4, profile: ArrayLike<number>, seg = 14): this {
    const n = profile.length / 2;
    const pts = new Float32Array(n * (seg + 1) * 3);
    for (let i = 0; i < n; i++) {
      const r = profile[i * 2]!;
      const y = profile[i * 2 + 1]!;
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        const k = (i * (seg + 1) + j) * 3;
        pts[k] = Math.cos(a) * r;
        pts[k + 1] = y;
        pts[k + 2] = Math.sin(a) * r;
      }
    }
    return this.grid(n, seg + 1, pts, { closeCols: true, flip: true }, m);
  }

  /**
   * Prism: a 2D profile polygon [x0,y0, x1,y1, ...] (CCW seen from +Z) extruded along Z by `depth`
   * (centred on z = 0). Flat-shaded; handles concave outlines. Gables, wedges, I-beams, arches' sections.
   */
  prism(m: THREE.Matrix4, profile: ArrayLike<number>, depth: number): this {
    this.begin(m);
    const n = profile.length / 2;
    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(profile[i * 2]!, profile[i * 2 + 1]!));
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = contour[i]!;
      const b = contour[(i + 1) % n]!;
      area += a.x * b.y - b.x * a.y;
    }
    const ccw = area > 0;
    const tris = THREE.ShapeUtils.triangulateShape(contour.map((v) => v.clone()), []);
    const h = depth / 2;
    for (const front of [true, false]) {
      const z = front ? h : -h;
      const base = this.count;
      for (let i = 0; i < n; i++) this.vtx(contour[i]!.x, contour[i]!.y, z, 0, 0, front ? 1 : -1);
      for (const t of tris) {
        const [a, b, c] = t as [number, number, number];
        // triangulateShape may return either orientation; force CCW seen from +Z for the front cap.
        const cr = (contour[b]!.x - contour[a]!.x) * (contour[c]!.y - contour[a]!.y) -
          (contour[b]!.y - contour[a]!.y) * (contour[c]!.x - contour[a]!.x);
        const frontOrder = cr > 0 ? [a, b, c] : [a, c, b];
        if (front) this.tri(base + frontOrder[0]!, base + frontOrder[1]!, base + frontOrder[2]!);
        else this.tri(base + frontOrder[0]!, base + frontOrder[2]!, base + frontOrder[1]!);
      }
    }
    for (let i = 0; i < n; i++) {
      const a = contour[i]!;
      const b = contour[(i + 1) % n]!;
      let nx = b.y - a.y;
      let ny = -(b.x - a.x);
      if (!ccw) { nx = -nx; ny = -ny; }
      const l = Math.hypot(nx, ny) || 1;
      nx /= l; ny /= l;
      const v0 = this.vtx(a.x, a.y, -h, nx, ny, 0);
      const v1 = this.vtx(b.x, b.y, -h, nx, ny, 0);
      const v2 = this.vtx(b.x, b.y, h, nx, ny, 0);
      const v3 = this.vtx(a.x, a.y, h, nx, ny, 0);
      if (ccw) { this.tri(v0, v1, v2); this.tri(v0, v2, v3); } else { this.tri(v0, v2, v1); this.tri(v0, v3, v2); }
    }
    this.end();
    return this;
  }

  /**
   * Wedge ramp: footprint 1 x 1 centred on the origin, rising linearly along local -Z from 0 (at +Z)
   * to 1 (at -Z). Scale it to width/height/length. Flat shaded, closed.
   */
  wedge(m: THREE.Matrix4): this {
    this.begin(m);
    const A = [-0.5, 0, 0.5]; const B = [0.5, 0, 0.5]; // approach edge (water level)
    const C = [0.5, 0, -0.5]; const D = [-0.5, 0, -0.5]; // base of the lip
    const E = [-0.5, 1, -0.5]; const F = [0.5, 1, -0.5]; // lip edge
    this.flat(0, 1, 1, [A, B, F, E]); // sloped deck
    this.flat(0, 0, -1, [D, C, F, E]); // back wall
    this.flat(0, -1, 0, [A, B, C, D]); // underside
    this.flat(1, 0, 0, [B, C, F]);
    this.flat(-1, 0, 0, [A, D, E]);
    this.end();
    return this;
  }

  /** Flat polygon (3 or 4 verts) with a given outward normal; winding is corrected automatically. */
  private flat(nx: number, ny: number, nz: number, v: number[][]): void {
    const l = Math.hypot(nx, ny, nz) || 1;
    const x = nx / l; const y = ny / l; const z = nz / l;
    const [a, b, c] = [v[0]!, v[1]!, v[2]!];
    const cx = (b[1]! - a[1]!) * (c[2]! - a[2]!) - (b[2]! - a[2]!) * (c[1]! - a[1]!);
    const cy = (b[2]! - a[2]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[2]! - a[2]!);
    const cz = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
    const ordered = cx * x + cy * y + cz * z >= 0 ? v : [...v].reverse();
    const base = this.count;
    for (const p of ordered) this.vtx(p[0]!, p[1]!, p[2]!, x, y, z);
    for (let i = 1; i + 1 < ordered.length; i++) this.tri(base, base + i, base + i + 1);
  }

  /**
   * Loft a rows x cols grid of positions (xyz triples, row-major) into a smooth surface. The FRONT face
   * is the direction (colDir x rowDir). `m` (optional) transforms the points. Normals are smooth.
   */
  grid(rows: number, cols: number, points: ArrayLike<number>, opts: GridOptions = {}, m: THREE.Matrix4 = IDENTITY): this {
    this.begin(m);
    const closed = opts.closeCols === true;
    const flip = opts.flip === true;
    const base = this.count;
    const r0 = opts.emitRows ? Math.max(0, opts.emitRows[0]) : 0;
    const r1 = opts.emitRows ? Math.min(rows - 1, opts.emitRows[1]) : rows - 1;
    const skip = opts.skipQuad;
    const P = (i: number, j: number, c: number): number => points[(i * cols + j) * 3 + c]!;
    for (let i = r0; i <= r1; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(rows - 1, i + 1);
      for (let j = 0; j < cols; j++) {
        let j0 = j - 1;
        let j1 = j + 1;
        if (closed) {
          // the last column duplicates the first: step over the seam
          if (j0 < 0) j0 = cols - 2;
          if (j1 > cols - 1) j1 = 1;
        } else {
          j0 = Math.max(0, j0);
          j1 = Math.min(cols - 1, j1);
        }
        const cx = P(i, j1, 0) - P(i, j0, 0);
        const cy = P(i, j1, 1) - P(i, j0, 1);
        const cz = P(i, j1, 2) - P(i, j0, 2);
        const rx = P(i1, j, 0) - P(i0, j, 0);
        const ry = P(i1, j, 1) - P(i0, j, 1);
        const rz = P(i1, j, 2) - P(i0, j, 2);
        let nx = cy * rz - cz * ry;
        let ny = cz * rx - cx * rz;
        let nz = cx * ry - cy * rx;
        if (flip) { nx = -nx; ny = -ny; nz = -nz; }
        const l = Math.hypot(nx, ny, nz);
        if (l < 1e-9) { nx = 0; ny = 1; nz = 0; } else { nx /= l; ny /= l; nz /= l; }
        const wyv = opts.waterYs ? opts.waterYs[i * cols + j]! : this.waterY;
        this.vtx(P(i, j, 0), P(i, j, 1), P(i, j, 2), nx, ny, nz, wyv);
      }
    }
    for (let i = r0; i < r1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        if (skip && skip(i, j)) continue;
        const a = base + (i - r0) * cols + j;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (flip) { this.tri(a, c, b); this.tri(b, c, d); } else { this.tri(a, b, c); this.tri(b, d, c); }
      }
    }
    this.end();
    return this;
  }

  /** Copy an existing BufferGeometry (position required; normal/uv optional) transformed by m. */
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4 = IDENTITY): this {
    this.begin(m);
    const pos = geo.getAttribute('position');
    const nor = geo.getAttribute('normal');
    const base = this.count;
    for (let i = 0; i < pos.count; i++) {
      this.vtx(
        pos.getX(i), pos.getY(i), pos.getZ(i),
        nor ? nor.getX(i) : 0, nor ? nor.getY(i) : 1, nor ? nor.getZ(i) : 0,
      );
    }
    const index = geo.getIndex();
    if (index) for (let i = 0; i < index.count; i += 3) this.tri(base + index.getX(i), base + index.getX(i + 1), base + index.getX(i + 2));
    else for (let i = 0; i < pos.count; i += 3) this.tri(base + i, base + i + 1, base + i + 2);
    this.end();
    return this;
  }

  // ───────────────────────────── output ─────────────────────────────

  /**
   * ADDITIVE (tracks/budget): read-only views of the accumulated buffers (valid until the next primitive is appended),
   * used by SceneKit's flush-time spatial split. Arrays are longer than `vertices` / `indices`: only those prefixes are data.
   */
  raw(): { vertices: number; indices: number; pos: Float32Array; nrm: Float32Array; uv: Float32Array; wy: Float32Array; idx: Uint32Array } {
    return { vertices: this.count, indices: this.idx.n, pos: this.pos.a, nrm: this.nrm.a, uv: this.uvs.a, wy: this.wy.a, idx: this.idx.a };
  }

  /** Final geometry. terrain=true adds the float attribute aWaterY required by MaterialLibrary.terrain(). */
  build(terrain: boolean): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.a.slice(0, this.count * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.a.slice(0, this.count * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uvs.a.slice(0, this.count * 2), 2));
    if (terrain) g.setAttribute('aWaterY', new THREE.BufferAttribute(this.wy.a.slice(0, this.count), 1));
    const ia = this.idx.a.subarray(0, this.idx.n);
    g.setIndex(new THREE.BufferAttribute(this.count < 65536 ? Uint16Array.from(ia) : ia.slice(), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  clear(): void {
    this.pos.n = 0; this.nrm.n = 0; this.uvs.n = 0; this.wy.n = 0; this.idx.n = 0; this.count = 0;
  }
}

const IDENTITY = new THREE.Matrix4();
// nx ny nz  ux uy uz  vx vy vz (u x v = n; corners -u-v, +u-v, +u+v, -u+v are CCW seen from outside)
const BOX_FACES = [
  1, 0, 0, 0, 1, 0, 0, 0, 1, -1, 0, 0, 0, 0, 1, 0, 1, 0,
  0, 1, 0, 0, 0, 1, 1, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1,
  0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0,
];
const BOX_CORNERS = [-1, -1, 1, -1, 1, 1, -1, 1];
