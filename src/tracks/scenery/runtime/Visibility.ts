/**
 * VisibilityManager: distance (and optional frustum) hiding of scenery without per-frame allocation.
 *
 * An entry is a bounding region + a cull distance + the object to hide:
 *  - STATIC regions (kit chunks): world sphere + tight AABB precomputed; distance is measured to the box.
 *  - OBJECT regions (animated parts): a LOCAL sphere transformed by the object's `matrixWorld` every update, so a part
 *    that moves (a falling barge, a rocking yacht) keeps its region as long as the sphere covers its extent in its own
 *    frame. INSTANCED meshes (flocks, boats, crowds) are judged by their NEAREST instance every update: a flock on the
 *    other side of the bay costs nothing, and the mesh is hidden when no instance is inside the frustum.
 * `update` sets the hidden/shown state with a small hysteresis band. Objects are hidden by clearing their layer mask
 * (`layers.mask = 0`), NOT `visible`: modules keep toggling `visible` for their own reasons (modes, catastrophe phases)
 * and the two never fight. Kit chunks (owned here) use `visible`. Entries may also carry a `shadowDist`: beyond it the
 * object stops casting shadows (it keeps drawing). NOFC entries (frustumCulled === false and no shadow casting) are
 * additionally hidden when their sphere is outside the camera frustum.
 */
import * as THREE from 'three/webgpu';

const HYST = 0.04; // show again at cull * (1 - HYST)

const _pv = new THREE.Matrix4();

export interface RegionOptions {
  /** Hide when the camera is farther than this from the region surface. */
  cullDist: number;
  /** First object stops casting shadows beyond this distance (0 = leave castShadow alone). */
  shadowDist?: number;
}

export interface StaticRegion extends RegionOptions {
  x: number; y: number; z: number; radius: number;
  /** Tight AABB (min xyz, max xyz); distance is then measured to the box. */
  box?: readonly [number, number, number, number, number, number];
}

export interface ObjectRegion extends RegionOptions {
  /** Local sphere (object space). */
  cx: number; cy: number; cz: number; radius: number;
  /** Instanced mesh whose instances move: recompute the local sphere from the instance matrices. */
  instanced?: THREE.InstancedMesh;
  /** Hide by frustum too (for objects three does not cull: frustumCulled === false). */
  frustum?: boolean;
  /** Apparent size (m) of an object the draw governor may drop when the view is crowded (0 / absent: never governed). */
  governSize?: number;
}

const len3 = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);
const max3 = (a: number, b: number, c: number): number => (a > b ? (a > c ? a : c) : (b > c ? b : c));
/** Largest axis scale of a matrix (column lengths). */
const scaleOf = (e: ArrayLike<number>): number => max3(len3(e[0]!, e[1]!, e[2]!), len3(e[4]!, e[5]!, e[6]!), len3(e[8]!, e[9]!, e[10]!));

const enum Kind { Static = 0, Object = 1 }

export class VisibilityManager {
  private n = 0;
  private cap = 0;
  private kind: Uint8Array = new Uint8Array(0);
  private cx: Float32Array = new Float32Array(0); // static: world centre, object: local centre
  private cy: Float32Array = new Float32Array(0);
  private cz: Float32Array = new Float32Array(0);
  private cr: Float32Array = new Float32Array(0);
  private box: Float32Array = new Float32Array(0); // 6 per entry, NaN min.x = none
  private cull: Float32Array = new Float32Array(0);
  private shadow: Float32Array = new Float32Array(0);
  private state: Uint8Array = new Uint8Array(0); // 1 = shown by distance/frustum
  private flags: Uint8Array = new Uint8Array(0); // 1 frustum, 2 layers, 4 castBase
  private readonly obj: THREE.Object3D[] = [];
  private readonly inst: Array<THREE.InstancedMesh | null> = [];
  private readonly layerMask: number[] = [];
  private _hidden = 0;
  /**
   * Observer cameras: above this world height (a plan / overview / debug camera far over the course, never a gameplay or
   * flyover camera) every cull distance is multiplied by `observerScale`, so tools still see the whole course.
   */
  observerAltitude = Infinity;
  observerScale = 20;
  private rangeScale = 1;
  /**
   * Draw governor: among governed entries (small / decorative objects) that pass distance and frustum, only the `governMax`
   * with the largest apparent size stay (entries bigger than `governPx` pixels are never dropped and keep their slot).
   * 0 = off. Entries already shown get a 25 % bonus so the cut does not flicker.
   */
  governMax = 0;
  governPx = 60;
  pixelsPerRadian = 900;
  private gsize: Float32Array = new Float32Array(0);
  private dist: Float32Array = new Float32Array(0);
  private score: Float32Array = new Float32Array(0);
  private want: Uint8Array = new Uint8Array(0);
  private readonly topIdx = new Int32Array(128);
  private readonly topScore = new Float32Array(128);
  /** Camera position of the running update (a typed array: passing doubles around would box them). */
  private readonly cp = new Float64Array(3);
  /** Scratch results of scanInstances (nearest distance, any instance in the frustum). */
  private readonly sv = new Float64Array(2);
  /** The six frustum planes (a, b, c, d) of the running update. */
  private readonly fp = new Float64Array(24);
  private frame = 0;
  /** Instanced entries: geometry bounding sphere (cx, cy, cz, r) per entry. */
  private gs: Float32Array = new Float32Array(0);

  get count(): number { return this.n; }
  /** Entries currently hidden (diagnostics). */
  get hiddenCount(): number { return this._hidden; }

  private grow(): void {
    const cap = Math.max(64, this.cap * 2);
    const f = (a: Float32Array, k = 1): Float32Array => { const b = new Float32Array(cap * k); b.set(a); return b; };
    const u = (a: Uint8Array): Uint8Array => { const b = new Uint8Array(cap); b.set(a); return b; };
    this.cx = f(this.cx); this.cy = f(this.cy); this.cz = f(this.cz); this.cr = f(this.cr); this.gs = f(this.gs, 4);
    this.box = f(this.box, 6); this.cull = f(this.cull); this.shadow = f(this.shadow);
    this.kind = u(this.kind); this.state = u(this.state); this.flags = u(this.flags); this.want = u(this.want);
    this.gsize = f(this.gsize); this.dist = f(this.dist); this.score = f(this.score);
    this.cap = cap;
  }

  private alloc(o: THREE.Object3D, r: RegionOptions, kind: Kind, flags: number): number {
    if (this.n === this.cap) this.grow();
    const i = this.n++;
    this.kind[i] = kind;
    this.cull[i] = r.cullDist;
    this.shadow[i] = r.shadowDist ?? 0;
    this.state[i] = 1;
    this.box[i * 6] = Number.NaN;
    this.obj.push(o);
    this.inst.push(null);
    this.layerMask.push(o.layers.mask);
    const casting = (o as THREE.Mesh).castShadow ? 4 : 0;
    this.flags[i] = flags | casting;
    return i;
  }

  /** Register a static chunk (kit mesh; toggled with `visible`). */
  addStatic(mesh: THREE.Object3D, s: StaticRegion): number {
    const i = this.alloc(mesh, s, Kind.Static, 0);
    this.cx[i] = s.x; this.cy[i] = s.y; this.cz[i] = s.z; this.cr[i] = s.radius;
    if (s.box) for (let k = 0; k < 6; k++) this.box[i * 6 + k] = s.box[k]!;
    return i;
  }

  /** Register an animated / placed object (hidden through its layer mask). */
  addObject(o: THREE.Object3D, r: ObjectRegion): number {
    const i = this.alloc(o, r, Kind.Object, 2 | (r.frustum && !(o as THREE.Mesh).castShadow ? 1 : 0));
    this.cx[i] = r.cx; this.cy[i] = r.cy; this.cz[i] = r.cz; this.cr[i] = r.radius;
    this.gsize[i] = r.governSize ?? 0;
    if (r.instanced) {
      this.inst[i] = r.instanced;
      const geo = r.instanced.geometry;
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      const g = geo.boundingSphere!;
      this.gs[i * 4] = g.center.x; this.gs[i * 4 + 1] = g.center.y; this.gs[i * 4 + 2] = g.center.z; this.gs[i * 4 + 3] = g.radius;
      this.refreshInstanced(i);
    }
    return i;
  }

  /** Recompute an instanced entry's local sphere from its instance matrices (allocation-free). */
  private refreshInstanced(i: number): void {
    const im = this.inst[i];
    if (!im) return;
    const count = im.count;
    const a = im.instanceMatrix.array;
    const geo = im.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const gs = geo.boundingSphere!;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let rr = 0;
    for (let k = 0; k < count; k++) {
      const o = k * 16;
      const sc = max3(len3(a[o]!, a[o + 1]!, a[o + 2]!), len3(a[o + 4]!, a[o + 5]!, a[o + 6]!), len3(a[o + 8]!, a[o + 9]!, a[o + 10]!));
      // sphere centre of the instance (geometry sphere centre transformed)
      const gx = gs.center.x, gy = gs.center.y, gz = gs.center.z;
      const px = a[o]! * gx + a[o + 4]! * gy + a[o + 8]! * gz + a[o + 12]!;
      const py = a[o + 1]! * gx + a[o + 5]! * gy + a[o + 9]! * gz + a[o + 13]!;
      const pz = a[o + 2]! * gx + a[o + 6]! * gy + a[o + 10]! * gz + a[o + 14]!;
      const r = gs.radius * sc;
      if (px - r < minX) minX = px - r; if (px + r > maxX) maxX = px + r;
      if (py - r < minY) minY = py - r; if (py + r > maxY) maxY = py + r;
      if (pz - r < minZ) minZ = pz - r; if (pz + r > maxZ) maxZ = pz + r;
      if (r > rr) rr = r;
    }
    if (count === 0 || minX === Infinity) { this.cr[i] = 0; this.cx[i] = 0; this.cy[i] = -1e6; this.cz[i] = 0; return; }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
    this.cx[i] = cx; this.cy[i] = cy; this.cz[i] = cz;
    this.cr[i] = len3(maxX - minX, maxY - minY, maxZ - minZ) / 2;
  }

  /** Distance from (px,py,pz) to static entry i's region (0 inside). */
  private staticDistance(i: number, px: number, py: number, pz: number): number {
    if (!Number.isNaN(this.box[i * 6]!)) {
      const b = i * 6;
      const dx = max3(this.box[b]! - px, 0, px - this.box[b + 3]!);
      const dy = max3(this.box[b + 1]! - py, 0, py - this.box[b + 4]!);
      const dz = max3(this.box[b + 2]! - pz, 0, pz - this.box[b + 5]!);
      return len3(dx, dy, dz);
    }
    const dd = len3(px - this.cx[i]!, py - this.cy[i]!, pz - this.cz[i]!) - this.cr[i]!;
    return dd > 0 ? dd : 0;
  }

  /** Distance from the point to entry i (object entries use the current matrixWorld). */
  distanceTo(i: number, px: number, py: number, pz: number): number {
    if (this.kind[i] === Kind.Static) return this.staticDistance(i, px, py, pz);
    const e = this.obj[i]!.matrixWorld.elements;
    const lx = this.cx[i]!, ly = this.cy[i]!, lz = this.cz[i]!;
    const wx = e[0]! * lx + e[4]! * ly + e[8]! * lz + e[12]!;
    const wy = e[1]! * lx + e[5]! * ly + e[9]! * lz + e[13]!;
    const wz = e[2]! * lx + e[6]! * ly + e[10]! * lz + e[14]!;
    const dd = len3(px - wx, py - wy, pz - wz) - this.cr[i]! * scaleOf(e);
    return dd > 0 ? dd : 0;
  }

  /** Whether entry i is currently shown by the manager. */
  isShown(i: number): boolean { return this.state[i] === 1; }
  object(i: number): THREE.Object3D { return this.obj[i]!; }
  radius(i: number): number { return this.cr[i]!; }
  cullDistance(i: number): number { return this.cull[i]!; }

  /** Update from a camera (its world matrices should be current; the frustum test uses them). */
  update(camera: THREE.Camera): void {
    camera.updateWorldMatrix(true, false);
    const e = camera.matrixWorld.elements;
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    // frustum planes (Gribb-Hartmann), normalised, in a typed array: three's Frustum would box its arguments every call
    const m = _pv.elements;
    const q = this.fp;
    let o = 0;
    for (let k = 0; k < 2; k++) {
      for (let sgn = -1; sgn <= 1; sgn += 2) {
        const a = m[3]! + sgn * m[k]!, b = m[7]! + sgn * m[4 + k]!, c = m[11]! + sgn * m[8 + k]!, d = m[15]! + sgn * m[12 + k]!;
        const inv = 1 / Math.sqrt(a * a + b * b + c * c);
        q[o] = a * inv; q[o + 1] = b * inv; q[o + 2] = c * inv; q[o + 3] = d * inv;
        o += 4;
      }
    }
    // far / near: row3 - row2 (far) and row3 + row2 (near, WebGL) or row2 (near, WebGPU); reversed depth swaps them
    const reversed = (camera as THREE.PerspectiveCamera).reversedDepth === true;
    const gpu = camera.coordinateSystem === THREE.WebGPUCoordinateSystem;
    for (let pass = 0; pass < 2; pass++) {
      const far = (pass === 0) !== reversed;
      let a: number, b: number, c: number, d: number;
      if (far) { a = m[3]! - m[2]!; b = m[7]! - m[6]!; c = m[11]! - m[10]!; d = m[15]! - m[14]!; }
      else if (gpu && !reversed) { a = m[2]!; b = m[6]!; c = m[10]!; d = m[14]!; }
      else if (reversed) { a = m[3]! - m[2]!; b = m[7]! - m[6]!; c = m[11]! - m[10]!; d = m[15]! - m[14]!; }
      else { a = m[3]! + m[2]!; b = m[7]! + m[6]!; c = m[11]! + m[10]!; d = m[15]! + m[14]!; }
      const inv = 1 / Math.sqrt(a * a + b * b + c * c);
      q[o] = a * inv; q[o + 1] = b * inv; q[o + 2] = c * inv; q[o + 3] = d * inv;
      o += 4;
    }
    this.cp[0] = e[12]!; this.cp[1] = e[13]!; this.cp[2] = e[14]!;
    this.run(true);
  }

  /** Distance-only update from a position (tests). */
  updateAt(px: number, py: number, pz: number): void {
    this.cp[0] = px; this.cp[1] = py; this.cp[2] = pz;
    this.run(false);
  }

  /**
   * Nearest instance (surface distance) and whether any instance is inside the frustum, for instanced entry i; results in `sv`.
   * Instances are taken at their own matrices (they move), the mesh's own matrixWorld is applied as translation + uniform scale.
   */
  private scanInstances(i: number, frustum: boolean): void {
    const im = this.inst[i]!;
    const a = im.instanceMatrix.array;
    const n = im.count;
    const w = im.matrixWorld.elements;
    const ws = Math.sqrt(w[0]! * w[0]! + w[1]! * w[1]! + w[2]! * w[2]!);
    const gx = this.gs[i * 4]!, gy = this.gs[i * 4 + 1]!, gz = this.gs[i * 4 + 2]!, gr = this.gs[i * 4 + 3]!;
    const px = this.cp[0]!, py = this.cp[1]!, pz = this.cp[2]!;
    const fp = this.fp;
    let best = Infinity;
    let any = 0;
    for (let k = 0; k < n; k++) {
      const o = k * 16;
      const x = (a[o]! * gx + a[o + 4]! * gy + a[o + 8]! * gz + a[o + 12]!) * ws + w[12]!;
      const y = (a[o + 1]! * gx + a[o + 5]! * gy + a[o + 9]! * gz + a[o + 13]!) * ws + w[13]!;
      const z = (a[o + 2]! * gx + a[o + 6]! * gy + a[o + 10]! * gz + a[o + 14]!) * ws + w[14]!;
      const s0 = a[o]! * a[o]! + a[o + 1]! * a[o + 1]! + a[o + 2]! * a[o + 2]!;
      const s1 = a[o + 4]! * a[o + 4]! + a[o + 5]! * a[o + 5]! + a[o + 6]! * a[o + 6]!;
      const s2 = a[o + 8]! * a[o + 8]! + a[o + 9]! * a[o + 9]! + a[o + 10]! * a[o + 10]!;
      const r = gr * Math.sqrt(s0 > s1 ? (s0 > s2 ? s0 : s2) : (s1 > s2 ? s1 : s2)) * ws;
      const ex = px - x, ey = py - y, ez = pz - z;
      const d = Math.sqrt(ex * ex + ey * ey + ez * ez) - r;
      if (d < best) best = d;
      if (frustum && any === 0) {
        let inside = true;
        for (let q = 0; q < 24; q += 4) {
          if (fp[q]! * x + fp[q + 1]! * y + fp[q + 2]! * z + fp[q + 3]! < -(r + 2)) { inside = false; break; }
        }
        if (inside) any = 1;
      }
    }
    this.sv[0] = n === 0 ? Infinity : (best > 0 ? best : 0);
    this.sv[1] = !frustum ? 1 : any;
  }

  private run(useFrustum: boolean): void {
    const px = this.cp[0]!, py = this.cp[1]!, pz = this.cp[2]!;
    this.rangeScale = py > this.observerAltitude ? this.observerScale : 1;
    const range = this.rangeScale;
    this.frame++;
    let hidden = 0;
    const box = this.box;
    const sv = this.sv;
    for (let i = 0; i < this.n; i++) {
      const fl = this.flags[i]!;
      // distance from the camera to the entry (inlined: a function returning a double would box it every call)
      let d: number;
      let wx = 0, wy = 0, wz = 0, sc = 1; // object entries: world centre and scale (the frustum test reuses them)
      let anyIn = true; // instanced entries: at least one instance inside the frustum
      if (this.inst[i] !== null) {
        this.scanInstances(i, useFrustum && (fl & 1) !== 0);
        d = sv[0]!;
        anyIn = sv[1]! > 0;
      } else if (this.kind[i] === Kind.Static) {
        const b = i * 6;
        if (!Number.isNaN(box[b]!)) {
          const ax = box[b]! - px, bx = px - box[b + 3]!;
          const ay = box[b + 1]! - py, by = py - box[b + 4]!;
          const az = box[b + 2]! - pz, bz = pz - box[b + 5]!;
          const dx = ax > bx ? (ax > 0 ? ax : 0) : (bx > 0 ? bx : 0);
          const dy = ay > by ? (ay > 0 ? ay : 0) : (by > 0 ? by : 0);
          const dz = az > bz ? (az > 0 ? az : 0) : (bz > 0 ? bz : 0);
          d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        } else {
          const ex = px - this.cx[i]!, ey = py - this.cy[i]!, ez = pz - this.cz[i]!;
          d = Math.sqrt(ex * ex + ey * ey + ez * ez) - this.cr[i]!;
          if (d < 0) d = 0;
        }
      } else {
        const e = this.obj[i]!.matrixWorld.elements;
        const lx = this.cx[i]!, ly = this.cy[i]!, lz = this.cz[i]!;
        wx = e[0]! * lx + e[4]! * ly + e[8]! * lz + e[12]!;
        wy = e[1]! * lx + e[5]! * ly + e[9]! * lz + e[13]!;
        wz = e[2]! * lx + e[6]! * ly + e[10]! * lz + e[14]!;
        const s0 = e[0]! * e[0]! + e[1]! * e[1]! + e[2]! * e[2]!;
        const s1 = e[4]! * e[4]! + e[5]! * e[5]! + e[6]! * e[6]!;
        const s2 = e[8]! * e[8]! + e[9]! * e[9]! + e[10]! * e[10]!;
        sc = Math.sqrt(s0 > s1 ? (s0 > s2 ? s0 : s2) : (s1 > s2 ? s1 : s2));
        const ex = px - wx, ey = py - wy, ez = pz - wz;
        d = Math.sqrt(ex * ex + ey * ey + ez * ez) - this.cr[i]! * sc;
        if (d < 0) d = 0;
      }
      const c = this.cull[i]! * range;
      const was = this.state[i] === 1;
      let show = was ? d <= c : d <= c * (1 - HYST);
      if (show && !anyIn) show = false;
      else if (show && useFrustum && (fl & 1) !== 0 && this.inst[i] === null) {
        const r = this.cr[i]! * sc + 2;
        const fp = this.fp;
        for (let k = 0; k < 24; k += 4) {
          if (fp[k]! * wx + fp[k + 1]! * wy + fp[k + 2]! * wz + fp[k + 3]! < -r) { show = false; break; }
        }
      }
      this.dist[i] = d;
      this.want[i] = show ? 1 : 0;
      if (this.governMax > 0 && this.gsize[i]! > 0 && show) {
        // governed entries must also be inside the frustum to take a slot (three culls them itself when they are drawn)
        let inFr = anyIn;
        if (inFr && !(useFrustum && (fl & 1) !== 0) && this.inst[i] === null) {
          const r = this.cr[i]! * sc + 2;
          const fp = this.fp;
          for (let k = 0; k < 24; k += 4) if (fp[k]! * wx + fp[k + 1]! * wy + fp[k + 2]! * wz + fp[k + 3]! < -r) { inFr = false; break; }
        }
        if (inFr || !useFrustum) {
          const px2 = (this.gsize[i]! * this.pixelsPerRadian) / (d + 5);
          this.score[i] = px2 > this.governPx ? 1e9 : (px2 / this.governPx) * (was ? 1.25 : 1);
        } else this.score[i] = -1; // not in view: no slot taken, nothing to govern
      } else this.score[i] = -1;
    }
    // draw governor: exempt entries (big on screen) always stay and take slots; the rest compete for the slots left
    if (this.governMax > 0) {
      let exempt = 0;
      for (let i = 0; i < this.n; i++) if (this.score[i]! >= 1e8) exempt++;
      const N = Math.min(this.governMax - exempt, 127);
      let cnt = 0;
      const ti = this.topIdx, ts = this.topScore;
      for (let i = 0; i < this.n; i++) {
        const sc2 = this.score[i]!;
        if (sc2 < 0 || sc2 >= 1e8 || N <= 0) continue;
        if (cnt < N) {
          let j = cnt++;
          while (j > 0 && ts[j - 1]! < sc2) { ts[j] = ts[j - 1]!; ti[j] = ti[j - 1]!; j--; }
          ts[j] = sc2; ti[j] = i;
        } else if (sc2 > ts[N - 1]!) {
          let j = N - 1;
          while (j > 0 && ts[j - 1]! < sc2) { ts[j] = ts[j - 1]!; ti[j] = ti[j - 1]!; j--; }
          ts[j] = sc2; ti[j] = i;
        }
      }
      for (let i = 0; i < this.n; i++) {
        const sc2 = this.score[i]!;
        if (sc2 < 0 || sc2 >= 1e8) continue;
        let keep = false;
        for (let j = 0; j < cnt; j++) if (ti[j] === i) { keep = true; break; }
        if (!keep) this.want[i] = 0;
      }
    }
    for (let i = 0; i < this.n; i++) {
      const fl = this.flags[i]!;
      const show = this.want[i] === 1;
      const was = this.state[i] === 1;
      if (show !== was) {
        this.state[i] = show ? 1 : 0;
        const o = this.obj[i]!;
        if ((fl & 2) !== 0) o.layers.mask = show ? this.layerMask[i]! : 0;
        else o.visible = show;
      }
      if (!show) hidden++;
      const sd = this.shadow[i]!;
      if (sd > 0 && (fl & 4) !== 0) {
        const m = this.obj[i] as THREE.Mesh;
        const cast = show && this.dist[i]! <= sd;
        if (m.castShadow !== cast) m.castShadow = cast;
      }
    }
    this._hidden = hidden;
  }

  /** Show every registered object again and restore shadow flags (tests, dispose). */
  reset(): void {
    for (let i = 0; i < this.n; i++) {
      const o = this.obj[i]!;
      this.state[i] = 1;
      if ((this.flags[i]! & 2) !== 0) o.layers.mask = this.layerMask[i]!;
      else o.visible = true;
      if (this.shadow[i]! > 0) (o as THREE.Mesh).castShadow = (this.flags[i]! & 4) !== 0;
    }
    this._hidden = 0;
  }

  dispose(): void {
    this.obj.length = 0;
    this.inst.length = 0;
    this.layerMask.length = 0;
    this.n = 0;
  }
}
