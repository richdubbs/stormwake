/**
 * LightPool: a FIXED set of real THREE lights (a few SpotLights + a few PointLights, 8 at most) that
 * follows the camera through thousands of registered emitters, and feeds the render pipeline's volumetric
 * beams (src/rendering/WeatherBeams.ts).
 *
 * UNITS (read this before calibrating a lamp)
 *   Three r187 is physically based: PointLight and SpotLight `intensity` is CANDELA, decay = 2, and the
 *   irradiance a lamp puts on a surface facing it at distance r is  E = intensity / r^2  (a spot's cone only
 *   masks that, it never concentrates it: a spot and a point of the same candela light a wall equally inside the
 *   cone). For orientation, the sun is E ~ 4.2 on Solaris and 0.9 on Ironvale, the sky ambient 0.9 / 1.3. So:
 *       intensity = E_wanted * r_ref^2
 *   Starting points that read well against those:
 *       emissive strip / small signal lamp ........  40 -  120 cd   distance  10 -  20 m
 *       village / quay lantern ....................  120 -  400 cd   distance  25 -  45 m
 *       sodium floodlight tower (amber) ........... 1500 - 4500 cd   distance  90 - 140 m
 *       rotating alarm beacon (pulse 0..1) ........  500 - 1500 cd   distance  45 -  70 m
 *       turbine / cave glow (cyan, turquoise) .....  300 -  900 cd   distance  30 -  60 m
 *       brazier / flame .......................... 200 - 600 cd (use pulse for flicker) distance 18 - 35 m
 *   SPOT sources (`spot: { dx, dy, dz, angle, penumbra? }`, angle = cone HALF angle in radians):
 *       floodlight (tower, wall flood, gantry) .... 1500 - 4500 cd, half angle 22 - 30 deg (0.38 - 0.52 rad),
 *                                                   penumbra 0.3 - 0.5, distance 90 - 140 m, volumetric 1
 *       tunnel / yard lamp aimed at the lane ...... 500 -  1200 cd, half angle 35 - 45 deg, distance 40 - 60 m
 *       skylight god-ray (down the shaft) ......... 1200 - 2500 cd (E ~ 1.5 - 3 on water 28 m below), half angle
 *                                                   8 - 14 deg, distance = drop + 15 m, volumetric 1
 *   `distance` is the cut-off radius (smooth falloff to zero there). The beam pass clamps it to 90 m. A source
 *   is only eligible while the camera is within `distance + MARGIN` of it.
 *
 * COMPOSITION (fixed per quality, <= 8 real lights; the number or type of lights never changes at runtime,
 * because that would recompile every lit shader):
 *       ultra / high  4 spot + 3 point  (7)
 *       medium        3 spot + 3 point  (6)
 *       low           2 spot + 2 point  (4)
 *   Floodlights, tunnel lamps, skylights and wall floods are the lights that make a shaft, so they own the spot
 *   slots; everything else (strips, braziers, beacons, lanterns) shares the point slots. A spot source that is
 *   among the nearest spot sources but has no spot slot may take an otherwise unwanted point slot (as an
 *   omnidirectional light, no beam); real point sources outrank it.
 *
 * BEHAVIOUR
 *   - `add()` is build-time only and stores plain numbers in typed arrays (no THREE objects per source).
 *   - `update(dt, time, camera)` runs every frame with ZERO allocation. Eligible sources are ranked by
 *     `intensity * (1 + volumetric) / (d^2 + 150)` (the pipeline's own relevance measure: with equal lamps this
 *     is simply "nearest first"), a source that already holds a slot ranks 30 % higher (hysteresis, no
 *     thrash), and a slot fades in/out over ~0.25 s (no popping).
 *   - Unused lights stay `visible = true` with intensity 0 so the shader never recompiles.
 *   - SpotLight targets are children of their light (so they are in the scene, under the pool's parent) and only
 *     change when a slot takes a new source.
 *
 * VOLUMETRIC BEAMS (`light.userData.volumetric`, collected by the pipeline in setView()/compile())
 *   - Spot slots are flagged from construction (1) and carry the served source's `volumetric` (default 1) every
 *     frame, never below VOLUMETRIC_FLOOR (a floor keeps the light in the pipeline's list, its strength is then
 *     invisible).
 *   - Point slots are flagged (at the floor) as soon as ANY registered point source asks for a beam, and carry
 *     that source's strength while serving it. A pool without volumetric point sources leaves them unflagged.
 */
import * as THREE from 'three/webgpu';
import type { QualityPreset } from '../../../core/types';
import type { LightPool, LightSource } from '../kit/types';

export const LIGHT_MARGIN = 12;
/** Hard cap on real lights in the scene (the integrator's budget). */
export const MAX_REAL_LIGHTS = 8;
/** Smallest `userData.volumetric` a collected light carries: keeps it registered, contributes nothing visible. */
export const VOLUMETRIC_FLOOR = 0.001;

const FADE_RATE = 4; // 1 / seconds: full fade in 0.25 s
const RANK_SOFT = 150; // m^2 added to d^2 when ranking (matches WeatherBeams)
const HOLD_BONUS = 1.3; // a source that already holds a slot ranks this much higher
const FALLBACK_RANK = 0.5; // a spot source competing for a POINT slot ranks this much lower
const TARGET_LEN = 10; // m, spot target distance along the aim (only the direction matters)
const MAX_SPOT_ANGLE = 1.45; // < pi / 2
const DEFAULT_PENUMBRA = 0.35;

export interface LightPoolConfig {
  readonly spots: number;
  readonly points: number;
}

/** Real lights per quality (see COMPOSITION above). */
export const LIGHT_POOL_BY_QUALITY: Readonly<Record<QualityPreset, LightPoolConfig>> = {
  extreme: { spots: 4, points: 3 }, // = ultra
  ultra: { spots: 4, points: 3 },
  high: { spots: 4, points: 3 },
  medium: { spots: 3, points: 3 },
  low: { spots: 2, points: 2 },
};

export function lightPoolConfig(quality: QualityPreset): LightPoolConfig {
  return LIGHT_POOL_BY_QUALITY[quality];
}

const _cam = new THREE.Vector3();

/** The score being inserted. Passed through a typed array: a double argument to a call that is not inlined is boxed. */
const _score = new Float64Array(1);

/** Insert (idx, _score[0]) into a descending ranked list of capacity `cap` holding `n` entries; returns the new length. */
function insertRanked(ids: Int32Array, scores: Float64Array, n: number, cap: number, idx: number): number {
  const score = _score[0]!;
  let k = n < cap ? n : cap - 1;
  while (k > 0 && scores[k - 1]! < score) {
    scores[k] = scores[k - 1]!;
    ids[k] = ids[k - 1]!;
    k--;
  }
  scores[k] = score;
  ids[k] = idx;
  return n < cap ? n + 1 : n;
}

function contains(ids: Int32Array, n: number, idx: number): boolean {
  for (let k = 0; k < n; k++) if (ids[k] === idx) return true;
  return false;
}

export class RuntimeLightPool implements LightPool {
  /** Total real lights (spot + point slots). */
  readonly maxLights: number;
  readonly spotSlots: number;
  readonly pointSlots: number;
  /** Total registered emitters (diagnostics). */
  get count(): number { return this.n; }
  /** Slots currently emitting or fading (they hold a source), diagnostics. */
  get activeCount(): number {
    let c = 0;
    for (let i = 0; i < this.maxLights; i++) if (this.slotSrc[i]! >= 0) c++;
    return c;
  }
  /** Spot slots currently holding a source, diagnostics. */
  get activeSpots(): number {
    let c = 0;
    for (let i = 0; i < this.spotSlots; i++) if (this.slotSrc[i]! >= 0) c++;
    return c;
  }
  /** Registered emitters per kind (diagnostics). */
  get spotSourceCount(): number { return this.nSpot; }
  /** Every real light: the spot slots first, then the point slots. */
  readonly lights: Array<THREE.SpotLight | THREE.PointLight> = [];
  readonly spotLights: THREE.SpotLight[] = [];
  readonly pointLights: THREE.PointLight[] = [];
  /** Spot targets (each a child of its light, so part of the scene). */
  readonly targets: THREE.Object3D[] = [];

  private readonly sources: LightSource[] = [];
  private n = 0;
  private nSpot = 0;
  private cap = 256;
  private px: Float32Array = new Float32Array(256);
  private py: Float32Array = new Float32Array(256);
  private pz: Float32Array = new Float32Array(256);
  private reach2: Float32Array = new Float32Array(256); // (distance + margin)^2
  private cr: Float32Array = new Float32Array(256);
  private cg: Float32Array = new Float32Array(256);
  private cb: Float32Array = new Float32Array(256);
  private weight: Float32Array = new Float32Array(256); // intensity * (1 + volumetric)
  private vol: Float32Array = new Float32Array(256); // beam strength
  private dirX: Float32Array = new Float32Array(256);
  private dirY: Float32Array = new Float32Array(256);
  private dirZ: Float32Array = new Float32Array(256);
  private cone: Float32Array = new Float32Array(256); // half angle
  private soft: Float32Array = new Float32Array(256); // penumbra
  private isSpot: Uint8Array = new Uint8Array(256);
  private held: Uint8Array = new Uint8Array(256); // slots currently holding the source

  // Selection scratch (fixed size, reused every frame).
  private readonly spIdx: Int32Array;
  private readonly spScore: Float64Array;
  private readonly ptIdx: Int32Array;
  private readonly ptScore: Float64Array;
  private readonly mgIdx: Int32Array;
  private readonly slotSrc: Int32Array;
  private readonly slotLevel: Float32Array;
  /** The source whose cone angle / penumbra the slot's SpotLight currently carries. */
  private readonly slotApplied: Int32Array;
  /** What an idle/non-beam point slot carries in userData.volumetric (0 until a point source asks for a beam). */
  private pointFlag = 0;
  private fadeStep = 0;

  /**
   * @param config `{ spots, points }`, or a plain number = that many POINT lights and no spots (the legacy
   *   shape). Totals above MAX_REAL_LIGHTS are trimmed from the point side.
   */
  constructor(parent: THREE.Object3D, config: number | LightPoolConfig = LIGHT_POOL_BY_QUALITY.high) {
    const c: LightPoolConfig = typeof config === 'number' ? { spots: 0, points: config } : config;
    const spots = Math.min(MAX_REAL_LIGHTS, Math.max(0, Math.floor(c.spots)));
    const points = Math.min(MAX_REAL_LIGHTS - spots, Math.max(0, Math.floor(c.points)));
    this.spotSlots = spots;
    this.pointSlots = points;
    this.maxLights = spots + points;
    const spCap = Math.max(1, spots + points);
    this.spIdx = new Int32Array(spCap);
    this.spScore = new Float64Array(spCap);
    this.ptIdx = new Int32Array(Math.max(1, points));
    this.ptScore = new Float64Array(Math.max(1, points));
    this.mgIdx = new Int32Array(Math.max(1, points));
    this.slotSrc = new Int32Array(this.maxLights).fill(-1);
    this.slotLevel = new Float32Array(this.maxLights);
    this.slotApplied = new Int32Array(this.maxLights).fill(-1);

    for (let i = 0; i < spots; i++) {
      const l = new THREE.SpotLight(0xffffff, 0, 1, 0.5, DEFAULT_PENUMBRA, 2);
      l.name = `trackSpot${i}`;
      l.castShadow = false;
      l.visible = true;
      l.userData.volumetric = 1; // collected by the pipeline from the start; the number follows the source
      // the target is a CHILD of its light: part of the scene graph (the beam pass and the shader read its matrixWorld),
      // moves with the light, and does not show up as a direct child of the runtime group
      l.target.name = `trackSpotTarget${i}`;
      l.target.position.set(0, -TARGET_LEN, 0);
      l.add(l.target);
      parent.add(l);
      this.spotLights.push(l);
      this.targets.push(l.target);
      this.lights.push(l);
    }
    for (let i = 0; i < points; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 1, 2);
      l.name = `trackLight${i}`;
      l.castShadow = false;
      l.visible = true;
      l.userData.volumetric = 0;
      parent.add(l);
      this.pointLights.push(l);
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
    const spot = source.spot;
    if (spot) {
      const l = Math.hypot(spot.dx, spot.dy, spot.dz);
      this.dirX[i] = l > 1e-6 ? spot.dx / l : 0;
      this.dirY[i] = l > 1e-6 ? spot.dy / l : -1;
      this.dirZ[i] = l > 1e-6 ? spot.dz / l : 0;
      this.cone[i] = Math.min(MAX_SPOT_ANGLE, Math.max(0.02, spot.angle));
      this.soft[i] = Math.min(1, Math.max(0, spot.penumbra ?? DEFAULT_PENUMBRA));
      this.isSpot[i] = 1;
      this.nSpot++;
    }
    const vol = Math.max(0, source.volumetric ?? (spot ? 1 : 0));
    this.vol[i] = vol;
    this.weight[i] = Math.max(0, source.intensity) * (1 + vol);
    if (!spot && vol > 0 && this.pointFlag === 0) {
      // a point source wants a beam: flag the point slots now so the pipeline collects them
      this.pointFlag = VOLUMETRIC_FLOOR;
      for (const p of this.pointLights) p.userData.volumetric = VOLUMETRIC_FLOOR;
    }
    this.sources.push(source);
    return source;
  }

  private grow(): void {
    const cap = this.cap * 2;
    const g = (a: Float32Array): Float32Array => { const b = new Float32Array(cap); b.set(a); return b; };
    const u = (a: Uint8Array): Uint8Array => { const b = new Uint8Array(cap); b.set(a); return b; };
    this.px = g(this.px); this.py = g(this.py); this.pz = g(this.pz); this.reach2 = g(this.reach2);
    this.cr = g(this.cr); this.cg = g(this.cg); this.cb = g(this.cb);
    this.weight = g(this.weight); this.vol = g(this.vol);
    this.dirX = g(this.dirX); this.dirY = g(this.dirY); this.dirZ = g(this.dirZ);
    this.cone = g(this.cone); this.soft = g(this.soft);
    this.isSpot = u(this.isSpot); this.held = u(this.held);
    this.cap = cap;
  }

  /** Per-frame refresh. Allocation-free. */
  update(dt: number, time: number, camera: THREE.Object3D): void {
    camera.getWorldPosition(_cam);
    const cx = _cam.x;
    const cy = _cam.y;
    const cz = _cam.z;
    const S = this.spotSlots;
    const P = this.pointSlots;
    const spCap = S + P; // spot candidates beyond the spot slots may fall back to a point slot
    const spIdx = this.spIdx;
    const spScore = this.spScore;
    const ptIdx = this.ptIdx;
    const ptScore = this.ptScore;
    const mgIdx = this.mgIdx;
    let spN = 0;
    let ptN = 0;

    // 1. rank every eligible source (spot sources and point sources in separate short lists)
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const dx = this.px[i]! - cx;
      const dy = this.py[i]! - cy;
      const dz = this.pz[i]! - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > this.reach2[i]!) continue;
      const score = (this.weight[i]! / (d2 + RANK_SOFT)) * (this.held[i]! > 0 ? HOLD_BONUS : 1);
      if (this.isSpot[i] === 1) {
        if (spCap === 0 || (spN === spCap && score <= spScore[spCap - 1]!)) continue;
        _score[0] = score;
        spN = insertRanked(spIdx, spScore, spN, spCap, i);
      } else {
        if (P === 0 || (ptN === P && score <= ptScore[P - 1]!)) continue;
        _score[0] = score;
        ptN = insertRanked(ptIdx, ptScore, ptN, P, i);
      }
    }
    // point candidates = the point sources plus the spot overflow (ranked lower), best P of both
    let mgN = 0;
    {
      let a = 0;
      let b = S;
      while (mgN < P) {
        const hasA = a < ptN;
        const hasB = b < spN;
        if (!hasA && !hasB) break;
        if (hasA && (!hasB || ptScore[a]! >= spScore[b]! * FALLBACK_RANK)) mgIdx[mgN++] = ptIdx[a++]!;
        else mgIdx[mgN++] = spIdx[b++]!;
      }
    }
    const spSel = spN < S ? spN : S;

    const step = Math.min(1, dt * FADE_RATE);
    this.fadeStep = step; // (a field, not an argument: see _score)
    const slots = this.maxLights;
    // 2. slots whose source is no longer selected (for their kind) fade out and free themselves
    for (let s = 0; s < slots; s++) {
      const src = this.slotSrc[s]!;
      if (src < 0) continue;
      const keep = s < S ? contains(spIdx, spSel, src) : contains(mgIdx, mgN, src);
      if (keep) {
        this.slotLevel[s] = Math.min(1, this.slotLevel[s]! + step);
      } else {
        const lv = this.slotLevel[s]! - step;
        if (lv <= 0) {
          this.slotLevel[s] = 0;
          this.slotSrc[s] = -1;
          this.held[src] = this.held[src]! - 1;
        } else this.slotLevel[s] = lv;
      }
    }
    // 3. newly selected sources claim a free slot of their kind (best first)
    for (let k = 0; k < spSel; k++) this.claim(spIdx[k]!, 0, S);
    for (let k = 0; k < mgN; k++) this.claim(mgIdx[k]!, S, slots);

    // 4. write the lights
    for (let s = 0; s < slots; s++) {
      const src = this.slotSrc[s]!;
      const spot = s < S;
      const light = spot ? this.spotLights[s]! : this.pointLights[s - S]!;
      if (src < 0) {
        light.intensity = 0;
        continue;
      }
      const def = this.sources[src]!;
      const pulse = def.pulse ? def.pulse(time) : 1;
      const x = this.px[src]!;
      const y = def.moving ? def.y : this.py[src]!;
      const z = this.pz[src]!;
      // direct field writes: calls such as Vector3.set(x, y, z) / Color.setRGB(r, g, b) box their double arguments
      const lp = light.position;
      lp.x = x;
      lp.y = y;
      lp.z = z;
      const lc = light.color;
      lc.r = this.cr[src]!;
      lc.g = this.cg[src]!;
      lc.b = this.cb[src]!;
      light.distance = def.distance;
      light.intensity = def.intensity * (pulse > 0 ? pulse : 0) * this.slotLevel[s]!;
      if (spot) {
        const sl = light as THREE.SpotLight;
        if (this.slotApplied[s] !== src) {
          // (only when the slot changes source: every store to SpotLight.angle / .penumbra allocates a heap number)
          this.slotApplied[s] = src;
          sl.angle = this.cone[src]!;
          sl.penumbra = this.soft[src]!;
          const tp = sl.target.position; // light-local: the aim direction, 10 m out
          tp.x = this.dirX[src]! * TARGET_LEN;
          tp.y = this.dirY[src]! * TARGET_LEN;
          tp.z = this.dirZ[src]! * TARGET_LEN;
        }
        const v = this.vol[src]!;
        sl.userData.volumetric = v > VOLUMETRIC_FLOOR ? v : VOLUMETRIC_FLOOR;
      } else {
        // a spot source that fell back to a point slot lights only: its beam is a cone, not a glow
        const v = this.isSpot[src] === 1 ? 0 : this.vol[src]!;
        light.userData.volumetric = v > VOLUMETRIC_FLOOR ? v : this.pointFlag;
      }
      // the pipeline reads matrixWorld (light and, for a spot, its child target) before the scene pass refreshes it
      light.updateMatrixWorld();
    }
  }

  /** Give source `idx` a free slot in [from, to) unless one of them already serves it. */
  private claim(idx: number, from: number, to: number): void {
    let free = -1;
    for (let s = from; s < to; s++) {
      const src = this.slotSrc[s]!;
      if (src === idx) return;
      if (src < 0 && free < 0) free = s;
    }
    if (free < 0) return;
    this.slotSrc[free] = idx;
    this.slotLevel[free] = this.fadeStep; // starts fading in this frame
    this.held[idx] = this.held[idx]! + 1;
  }

  dispose(): void {
    for (const l of this.lights) {
      l.removeFromParent();
      l.dispose();
    }
    this.lights.length = 0;
    this.spotLights.length = 0;
    this.pointLights.length = 0;
    this.targets.length = 0;
    this.sources.length = 0;
    this.n = 0;
    this.nSpot = 0;
    this.slotSrc.fill(-1);
    this.slotApplied.fill(-1);
    this.slotLevel.fill(0);
  }
}
