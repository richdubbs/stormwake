/**
 * VisibilityManager: distance (and optional frustum) hiding of scenery without per-frame allocation.
 *
 * An entry is a bounding region + a cull distance + the object to hide:
 *  - STATIC regions (kit chunks): world sphere + tight AABB precomputed; distance is measured to the box.
 *  - OBJECT regions (animated parts): a LOCAL sphere transformed by the object's `matrixWorld` every update, so a part
 *    that moves (a falling barge, an orbiting flock, a rocking yacht) keeps its region as long as the sphere covers
 *    its extent in its own frame. Instanced meshes recompute their sphere from the instance matrices every `refresh`
 *    updates (a rotating subset per frame), because instances move on their own.
 * `update` sets the hidden/shown state with a small hysteresis band. Objects are hidden by clearing their layer mask
 * (`layers.mask = 0`), NOT `visible`: modules keep toggling `visible` for their own reasons (modes, catastrophe phases)
 * and the two never fight. Kit chunks (owned here) use `visible`. Entries may also carry a `shadowDist`: beyond it the
 * object stops casting shadows (it keeps drawing). NOFC entries (frustumCulled === false and no shadow casting) are
 * additionally hidden when their sphere is outside the camera frustum.
 */
import * as THREE from 'three/webgpu';

const HYST = 0.04; // show again at cull * (1 - HYST)

const _pv = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _sphere = new THREE.Sphere();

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
}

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
  private frame = 0;
  /** Instanced regions are refreshed every `refresh` updates (rotating subset). */
  refresh = 8;

  get count(): number { return this.n; }
  /** Entries currently hidden (diagnostics). */
  get hiddenCount(): number { return this._hidden; }

  private grow(): void {
    const cap = Math.max(64, this.cap * 2);
    const f = (a: Float32Array, k = 1): Float32Array => { const b = new Float32Array(cap * k); b.set(a); return b; };
    const u = (a: Uint8Array): Uint8Array => { const b = new Uint8Array(cap); b.set(a); return b; };
    this.cx = f(this.cx); this.cy = f(this.cy); this.cz = f(this.cz); this.cr = f(this.cr);
    this.box = f(this.box, 6); this.cull = f(this.cull); this.shadow = f(this.shadow);
    this.kind = u(this.kind); this.state = u(this.state); this.flags = u(this.flags);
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
    if (r.instanced) { this.inst[i] = r.instanced; this.refreshInstanced(i); }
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
      const sc = Math.max(Math.hypot(a[o]!, a[o + 1]!, a[o + 2]!), Math.hypot(a[o + 4]!, a[o + 5]!, a[o + 6]!), Math.hypot(a[o + 8]!, a[o + 9]!, a[o + 10]!));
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
    this.cr[i] = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
  }

  /** Distance from (px,py,pz) to static entry i's region (0 inside). */
  private staticDistance(i: number, px: number, py: number, pz: number): number {
    if (!Number.isNaN(this.box[i * 6]!)) {
      const b = i * 6;
      const dx = Math.max(this.box[b]! - px, 0, px - this.box[b + 3]!);
      const dy = Math.max(this.box[b + 1]! - py, 0, py - this.box[b + 4]!);
      const dz = Math.max(this.box[b + 2]! - pz, 0, pz - this.box[b + 5]!);
      return Math.hypot(dx, dy, dz);
    }
    return Math.max(0, Math.hypot(px - this.cx[i]!, py - this.cy[i]!, pz - this.cz[i]!) - this.cr[i]!);
  }

  /** Distance from the point to entry i (object entries use the current matrixWorld). */
  distanceTo(i: number, px: number, py: number, pz: number): number {
    if (this.kind[i] === Kind.Static) return this.staticDistance(i, px, py, pz);
    const e = this.obj[i]!.matrixWorld.elements;
    const lx = this.cx[i]!, ly = this.cy[i]!, lz = this.cz[i]!;
    const wx = e[0]! * lx + e[4]! * ly + e[8]! * lz + e[12]!;
    const wy = e[1]! * lx + e[5]! * ly + e[9]! * lz + e[13]!;
    const wz = e[2]! * lx + e[6]! * ly + e[10]! * lz + e[14]!;
    const s = Math.max(Math.hypot(e[0]!, e[1]!, e[2]!), Math.hypot(e[4]!, e[5]!, e[6]!), Math.hypot(e[8]!, e[9]!, e[10]!));
    return Math.max(0, Math.hypot(px - wx, py - wy, pz - wz) - this.cr[i]! * s);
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
    _frustum.setFromProjectionMatrix(_pv, camera.coordinateSystem);
    this.run(e[12]!, e[13]!, e[14]!, true);
  }

  /** Distance-only update from a position (tests). */
  updateAt(px: number, py: number, pz: number): void { this.run(px, py, pz, false); }

  private run(px: number, py: number, pz: number, useFrustum: boolean): void {
    this.frame++;
    let hidden = 0;
    const refresh = Math.max(1, this.refresh);
    const phase = this.frame % refresh;
    for (let i = 0; i < this.n; i++) {
      const fl = this.flags[i]!;
      if (this.inst[i] !== null && (i % refresh) === phase) this.refreshInstanced(i);
      const d = this.distanceTo(i, px, py, pz);
      const c = this.cull[i]!;
      const was = this.state[i] === 1;
      let show = was ? d <= c : d <= c * (1 - HYST);
      if (show && useFrustum && (fl & 1) !== 0) {
        const o = this.obj[i]!;
        const e = o.matrixWorld.elements;
        const lx = this.cx[i]!, ly = this.cy[i]!, lz = this.cz[i]!;
        _sphere.center.set(
          e[0]! * lx + e[4]! * ly + e[8]! * lz + e[12]!, e[1]! * lx + e[5]! * ly + e[9]! * lz + e[13]!, e[2]! * lx + e[6]! * ly + e[10]! * lz + e[14]!,
        );
        _sphere.radius = this.cr[i]! * Math.max(Math.hypot(e[0]!, e[1]!, e[2]!), Math.hypot(e[4]!, e[5]!, e[6]!), Math.hypot(e[8]!, e[9]!, e[10]!)) + 2;
        if (!_frustum.intersectsSphere(_sphere)) show = false;
      }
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
        const cast = show && d <= sd;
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
