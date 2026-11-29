/**
 * LightPool: a FIXED set of real THREE.PointLights that follows the camera through thousands of
 * registered emitters.
 *
 * UNITS (read this before calibrating a lamp)
 *   Three r187 is physically based: PointLight.intensity is candela, decay = 2, and the irradiance a
 *   lamp puts on a surface facing it at distance r is  E = intensity / r^2.  For orientation, the sun
 *   is E ~ 4.2 on Solaris and 0.9 on Ironvale, the sky ambient 0.9 / 1.3. So:
 *       intensity = E_wanted * r_ref^2
 *   Starting points that read well against those:
 *       emissive strip / small signal lamp ........  40 -  120 cd   distance  10 -  20 m
 *       village / quay lantern ....................  120 -  400 cd   distance  25 -  45 m
 *       sodium floodlight tower (amber) ........... 1500 - 4500 cd   distance  90 - 140 m
 *       rotating alarm beacon (pulse 0..1) ........  500 - 1500 cd   distance  45 -  70 m
 *       turbine / cave glow (cyan, turquoise) .....  300 -  900 cd   distance  30 -  60 m
 *       brazier / flame .......................... 200 - 600 cd (use pulse for flicker) distance 18 - 35 m
 *   `distance` is the cut-off radius (smooth falloff to zero there). A source is only eligible while the
 *   camera is within `distance + MARGIN` of it.
 *
 * BEHAVIOUR
 *   - `add()` is build-time only and stores plain numbers in typed arrays (no THREE objects per source).
 *   - `update(dt, time, camera)` runs every frame with ZERO allocation: it keeps the nearest `maxLights`
 *     eligible sources by an insertion-sorted tiny array, keeps a source in its slot while it stays
 *     selected (no thrash), fades slots in/out over ~0.25 s (no popping), and evaluates `pulse(time)`.
 *   - Unused lights stay `visible = true` with intensity 0 so the shader never recompiles.
 */
import * as THREE from 'three/webgpu';
import type { LightPool, LightSource } from '../kit/types';

export const LIGHT_MARGIN = 12;
const FADE_RATE = 4; // 1 / seconds: full fade in 0.25 s

const _cam = new THREE.Vector3();

export class RuntimeLightPool implements LightPool {
  readonly maxLights: number;
  /** Total registered emitters (diagnostics). */
  get count(): number { return this.n; }
  /** Slots currently emitting (level > 0), diagnostics. */
  get activeCount(): number {
    let c = 0;
    for (let i = 0; i < this.maxLights; i++) if (this.slotSrc[i]! >= 0) c++;
    return c;
  }
  readonly lights: THREE.PointLight[] = [];

  private readonly sources: LightSource[] = [];
  private n = 0;
  private cap = 256;
  private px: Float32Array = new Float32Array(256);
  private py: Float32Array = new Float32Array(256);
  private pz: Float32Array = new Float32Array(256);
  private reach2: Float32Array = new Float32Array(256); // (distance + margin)^2
  private cr: Float32Array = new Float32Array(256);
  private cg: Float32Array = new Float32Array(256);
  private cb: Float32Array = new Float32Array(256);

  // Selection scratch (fixed size, reused every frame).
  private readonly selIdx: Int32Array;
  private readonly selD: Float32Array;
  private readonly slotSrc: Int32Array;
  private readonly slotLevel: Float32Array;

  constructor(parent: THREE.Object3D, maxLights = 6) {
    this.maxLights = maxLights;
    this.selIdx = new Int32Array(maxLights);
    this.selD = new Float32Array(maxLights);
    this.slotSrc = new Int32Array(maxLights).fill(-1);
    this.slotLevel = new Float32Array(maxLights);
    for (let i = 0; i < maxLights; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 1, 2);
      l.name = `trackLight${i}`;
      l.castShadow = false;
      l.visible = true;
      parent.add(l);
      this.lights.push(l);
    }
  }

  add(source: LightSource): LightSource {
    if (this.n === this.cap) this.grow();
    const i = this.n++;
    const c = new THREE.Color(source.color);
    this.px[i] = source.x;
    this.py[i] = source.y;
    this.pz[i] = source.z;
    const reach = source.distance + LIGHT_MARGIN;
    this.reach2[i] = reach * reach;
    this.cr[i] = c.r;
    this.cg[i] = c.g;
    this.cb[i] = c.b;
    this.sources.push(source);
    return source;
  }

  private grow(): void {
    const cap = this.cap * 2;
    const g = (a: Float32Array): Float32Array => { const b = new Float32Array(cap); b.set(a); return b; };
    this.px = g(this.px); this.py = g(this.py); this.pz = g(this.pz); this.reach2 = g(this.reach2);
    this.cr = g(this.cr); this.cg = g(this.cg); this.cb = g(this.cb);
    this.cap = cap;
  }

  /** Per-frame refresh. Allocation-free. */
  update(dt: number, time: number, camera: THREE.Object3D): void {
    camera.getWorldPosition(_cam);
    const cx = _cam.x;
    const cy = _cam.y;
    const cz = _cam.z;
    const maxN = this.maxLights;
    const selIdx = this.selIdx;
    const selD = this.selD;
    let sc = 0;
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const dx = this.px[i]! - cx;
      const dy = this.py[i]! - cy;
      const dz = this.pz[i]! - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > this.reach2[i]!) continue;
      if (sc === maxN && d2 >= selD[maxN - 1]!) continue;
      // insertion into the small sorted list
      let k = sc < maxN ? sc : maxN - 1;
      while (k > 0 && selD[k - 1]! > d2) {
        selD[k] = selD[k - 1]!;
        selIdx[k] = selIdx[k - 1]!;
        k--;
      }
      selD[k] = d2;
      selIdx[k] = i;
      if (sc < maxN) sc++;
    }

    const step = Math.min(1, dt * FADE_RATE);
    // 1. slots whose source is no longer selected fade out and free themselves
    for (let s = 0; s < maxN; s++) {
      const src = this.slotSrc[s]!;
      if (src < 0) continue;
      let keep = false;
      for (let k = 0; k < sc; k++) if (selIdx[k] === src) { keep = true; break; }
      if (keep) {
        this.slotLevel[s] = Math.min(1, this.slotLevel[s]! + step);
      } else {
        const lv = this.slotLevel[s]! - step;
        if (lv <= 0) { this.slotLevel[s] = 0; this.slotSrc[s] = -1; } else this.slotLevel[s] = lv;
      }
    }
    // 2. newly selected sources claim a free slot (nearest first)
    for (let k = 0; k < sc; k++) {
      const idx = selIdx[k]!;
      let has = false;
      let free = -1;
      for (let s = 0; s < maxN; s++) {
        const src = this.slotSrc[s]!;
        if (src === idx) { has = true; break; }
        if (src < 0 && free < 0) free = s;
      }
      if (!has && free >= 0) {
        this.slotSrc[free] = idx;
        this.slotLevel[free] = step; // starts fading in this frame
      }
    }
    // 3. write the lights
    for (let s = 0; s < maxN; s++) {
      const light = this.lights[s]!;
      const src = this.slotSrc[s]!;
      if (src < 0) {
        light.intensity = 0;
        continue;
      }
      const def = this.sources[src]!;
      const pulse = def.pulse ? def.pulse(time) : 1;
      light.position.set(this.px[src]!, this.py[src]!, this.pz[src]!);
      light.color.setRGB(this.cr[src]!, this.cg[src]!, this.cb[src]!);
      light.distance = def.distance;
      light.intensity = def.intensity * (pulse > 0 ? pulse : 0) * this.slotLevel[s]!;
    }
  }

  dispose(): void {
    for (const l of this.lights) {
      l.removeFromParent();
      l.dispose();
    }
    this.lights.length = 0;
    this.sources.length = 0;
    this.n = 0;
  }
}
