/**
 * Articulated rig. Every craft is a set of PARTS (a tree, root = 0). Each part carries a morph motion
 * (rotation about a pivot, slide, scale), a stagger window inside the 0..1 morph, an easing curve and
 * optional continuous spin / steer articulation. The CPU evaluates one rest->current matrix per part
 * per frame; the GPU applies `matrices[aPart]` to every vertex (see boatMaterials.ts), and the same
 * matrices move the anchors, so the visual and the nozzle anchors always agree.
 *
 * Authoring rules: geometry is always built in the REST (stowed) pose. `pivot` is in rest coordinates.
 * A child's motion is expressed in rest coordinates too; composition is parent * child.
 */
import * as THREE from 'three/webgpu';
import type { V3 } from './spline';

export type PartId = number;
export const ROOT: PartId = 0;
export const MAX_PARTS = 16;
/** Upper bound on any part's effective spin rate (rad/s), to keep rotors readable instead of strobing. */
export const MAX_SPIN_RATE = 14;

export type Ease = 'smooth' | 'out' | 'in' | 'linear';

export interface PartOpts {
  name: string;
  parent?: PartId;
  /** Rest-pose hinge / scale origin. */
  pivot?: V3;
  /** Rotation at morph = 1 (axis in rest frame, angle in radians). */
  axis?: V3;
  angle?: number;
  /** Translation at morph = 1 (metres, rest frame). */
  slide?: V3;
  /** Scale about the pivot at morph = 1. */
  scale?: V3;
  /** Stagger window [start, end] within the 0..1 morph. Default [0, 1]. */
  window?: readonly [number, number];
  ease?: Ease;
  /** Continuous rotation about `axis` through the pivot, rad/s at full gain. Applied BEFORE the morph. */
  spin?: { axis: V3; rate: number };
  /** Articulation driven by steering input: rotation about `axis` of `angle` at steer = +1. */
  steer?: { axis: V3; angle: number };
}

export interface RigPart {
  name: string;
  parent: PartId;
  pivot: THREE.Vector3;
  axis: THREE.Vector3;
  angle: number;
  slide: THREE.Vector3;
  scale: THREE.Vector3;
  t0: number;
  t1: number;
  ease: Ease;
  spinAxis: THREE.Vector3 | null;
  spinRate: number;
  steerAxis: THREE.Vector3 | null;
  steerAngle: number;
  /** True when the morph moves this part (rotation, slide or scale). Pure spinners are not morph parts. */
  morphs: boolean;
  /** Filled at finalize: largest displacement of any of the part's vertices at morph = 1 (metres). */
  maxDisplacement: number;
  /** Rest-pose bounding sphere centre / radius of the part's geometry (all groups), for tests & anchors. */
  restCentre: THREE.Vector3;
  restRadius: number;
  vertexCount: number;
}

const _q = new THREE.Quaternion();
const _qs = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _s = new THREE.Matrix4();

export function easeCurve(kind: Ease, l: number): number {
  switch (kind) {
    case 'smooth': return l * l * (3 - 2 * l);
    case 'out': { const k = 1 - l; return 1 - k * k * k; }
    case 'in': return l * l * l;
    default: return l;
  }
}

/** Per-part motion phase: staggered window + easing; morph above 1 (spring overshoot) adds linearly. */
export function partPhase(morph: number, t0: number, t1: number, ease: Ease): number {
  const m = morph < 0 ? 0 : morph;
  const mm = m > 1 ? 1 : m;
  const over = m > 1 ? m - 1 : 0;
  let l = (mm - t0) / Math.max(1e-6, t1 - t0);
  l = l < 0 ? 0 : l > 1 ? 1 : l;
  return easeCurve(ease, l) + over;
}

export class Rig {
  readonly parts: RigPart[] = [];
  /** rest -> current, boat space, indexed by part id. Always MAX_PARTS long (padded with identity): the shader's
   *  uniform array has a fixed size, so every object must present the same length. */
  readonly matrices: THREE.Matrix4[] = Array.from({ length: MAX_PARTS }, () => new THREE.Matrix4());
  private readonly local: THREE.Matrix4[] = Array.from({ length: MAX_PARTS }, () => new THREE.Matrix4());
  private readonly spinAngle = new Float32Array(MAX_PARTS);

  constructor() {
    this.addPart({ name: 'root' });
  }

  addPart(o: PartOpts): PartId {
    if (this.parts.length >= MAX_PARTS) throw new Error(`rig: more than ${MAX_PARTS} parts`);
    const parent = o.parent ?? ROOT;
    if (this.parts.length > 0 && parent >= this.parts.length) throw new Error('rig: parent must be defined first');
    const win = o.window ?? [0, 1];
    const hasRot = !!o.axis && Math.abs(o.angle ?? 0) > 1e-6;
    const hasSlide = !!o.slide && (Math.abs(o.slide[0]) + Math.abs(o.slide[1]) + Math.abs(o.slide[2])) > 1e-6;
    const hasScale = !!o.scale && (Math.abs(o.scale[0] - 1) + Math.abs(o.scale[1] - 1) + Math.abs(o.scale[2] - 1)) > 1e-6;
    const part: RigPart = {
      name: o.name,
      parent,
      pivot: new THREE.Vector3(...(o.pivot ?? [0, 0, 0])),
      axis: new THREE.Vector3(...(o.axis ?? [0, 1, 0])).normalize(),
      angle: o.angle ?? 0,
      slide: new THREE.Vector3(...(o.slide ?? [0, 0, 0])),
      scale: new THREE.Vector3(...(o.scale ?? [1, 1, 1])),
      t0: win[0],
      t1: win[1],
      ease: o.ease ?? 'smooth',
      spinAxis: o.spin ? new THREE.Vector3(...o.spin.axis).normalize() : null,
      spinRate: o.spin?.rate ?? 0,
      steerAxis: o.steer ? new THREE.Vector3(...o.steer.axis).normalize() : null,
      steerAngle: o.steer?.angle ?? 0,
      morphs: hasRot || hasSlide || hasScale,
      maxDisplacement: 0,
      restCentre: new THREE.Vector3(),
      restRadius: 0,
      vertexCount: 0,
    };
    this.parts.push(part);
    return this.parts.length - 1;
  }

  /**
   * Evaluate all matrices. `spinGain` scales continuous spin (0 = stopped), `dt` advances spin angles.
   * No allocations.
   */
  evaluate(morph: number, steer: number, spinGain: number, dt: number): void {
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      const M = this.matrices[i];
      if (i === ROOT) { M.identity(); continue; }
      const e = p.morphs ? partPhase(morph, p.t0, p.t1, p.ease) : 0;
      const hasSpin = p.spinAxis !== null && p.spinRate !== 0;
      const hasSteer = p.steerAxis !== null && p.steerAngle !== 0 && steer !== 0;
      // cap the effective rate (rad/s): faster than ~14 rad/s aliases against the blade spacing at 60 fps (wagon-wheel)
      if (hasSpin) this.spinAngle[i] += Math.max(-MAX_SPIN_RATE, Math.min(MAX_SPIN_RATE, p.spinRate * spinGain)) * dt;
      if (e === 0 && !hasSpin && !hasSteer) {
        M.copy(this.matrices[p.parent]);
        continue;
      }
      const L = this.local[i];
      // T(pivot + slide*e)
      L.makeTranslation(p.pivot.x + p.slide.x * e, p.pivot.y + p.slide.y * e, p.pivot.z + p.slide.z * e);
      // rotation: morph * steer * spin
      if (p.angle !== 0 && e !== 0) _q.setFromAxisAngle(p.axis, p.angle * e); else _q.identity();
      if (hasSteer) { _qs.setFromAxisAngle(p.steerAxis as THREE.Vector3, p.steerAngle * steer); _q.multiply(_qs); }
      if (hasSpin) { _qp.setFromAxisAngle(p.spinAxis as THREE.Vector3, this.spinAngle[i]); _q.multiply(_qp); }
      _m1.makeRotationFromQuaternion(_q);
      L.multiply(_m1);
      if (e !== 0 && (p.scale.x !== 1 || p.scale.y !== 1 || p.scale.z !== 1)) {
        _s.makeScale(1 + (p.scale.x - 1) * e, 1 + (p.scale.y - 1) * e, 1 + (p.scale.z - 1) * e);
        L.multiply(_s);
      }
      L.multiply(_m2.makeTranslation(-p.pivot.x, -p.pivot.y, -p.pivot.z));
      M.multiplyMatrices(this.matrices[p.parent], L);
    }
  }

  /** Rest-pose point -> current pose, using the last evaluate(). */
  transformPoint(part: PartId, rest: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(rest).applyMatrix4(this.matrices[part]);
  }

  /** Rotate a rest-pose direction into the current pose. */
  transformDirection(part: PartId, rest: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(rest).transformDirection(this.matrices[part]);
  }

  get morphPartCount(): number {
    let n = 0;
    for (const p of this.parts) if (p.morphs) n++;
    return n;
  }

  /** Dispose-less reset of spin state (used by tests). */
  resetSpin(): void { this.spinAngle.fill(0); }
}
