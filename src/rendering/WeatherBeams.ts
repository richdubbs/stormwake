/**
 * Floodlight beams slicing through rain mist (spec 4.4): analytic single scattering of point and
 * spot lights along the view ray, clipped by scene depth, evaluated in a half-res pass.
 *
 * Opt-in per light: set `light.userData.volumetric = 1` (the number scales the beam) on any
 * PointLight or SpotLight in the view scene. The pipeline collects flagged lights in setView() and
 * compile() (call refreshVolumetricLights() after adding more). Each frame the eight that matter
 * most to the camera are uploaded; with none flagged the pass idles and costs nothing.
 *
 * Integration uses equiangular samples, which cancel the 1/r^2 term exactly, so a handful of taps
 * resolve both the glow around a lamp and the shape of a spot cone without banding.
 */
import * as THREE from 'three/webgpu';
import {
  atan, dot, float, Fn, getViewPosition, If, length, max, min, mix, select, smoothstep, sqrt, tan,
  uniform, uniformArray, uv, vec3, vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { EnvironmentSpec } from '../core/types';

// three's TSL typings are far stricter than the runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

export const MAX_ACTIVE_BEAMS = 8;
const MAX_REGISTERED = 128;
const SAMPLES = 10;
/** Longest view path integrated, m. Beyond this the range haze has taken over. */
const MAX_PATH = 170;
const DEFAULT_RANGE = 60;
const MAX_RANGE = 90;

type BeamLight = THREE.PointLight | THREE.SpotLight;

function strengthOf(light: THREE.Object3D): number {
  const v = (light.userData as { volumetric?: unknown }).volumetric;
  if (v === true) return 1;
  return typeof v === 'number' && v > 0 ? v : 0;
}

export class VolumetricBeams {
  /** xyz view-space position, w range. */
  private readonly positionData = Array.from({ length: MAX_ACTIVE_BEAMS }, () => new THREE.Vector4());
  /** rgb colour x intensity, w cosine of the outer cone angle. */
  private readonly colorData = Array.from({ length: MAX_ACTIVE_BEAMS }, () => new THREE.Vector4());
  /** xyz view-space axis, w cosine of the inner cone angle. */
  private readonly axisData = Array.from({ length: MAX_ACTIVE_BEAMS }, () => new THREE.Vector4(0, 0, -1, -1.5));

  readonly positions: N = uniformArray(this.positionData);
  readonly colors: N = uniformArray(this.colorData);
  readonly axes: N = uniformArray(this.axisData);
  readonly count = uniform(0, 'int');
  /** Scattering coefficient of the rain mist. */
  readonly density = uniform(0.008);

  private readonly lights: BeamLight[] = [];
  private scene: THREE.Object3D | null = null;
  private readonly bestIndex = new Int32Array(MAX_ACTIVE_BEAMS + 1);
  private readonly bestScore = new Float64Array(MAX_ACTIVE_BEAMS + 1);
  private readonly world = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private active = 0;

  get activeCount(): number { return this.active; }
  get registeredCount(): number { return this.lights.length; }

  configure(env: EnvironmentSpec): void {
    // clear air still carries a little spray; a downpour makes the shafts solid
    this.density.value = 0.0016 + env.rain * 0.0043;
  }

  /** Gather every flagged light of `scene`. Allocates: call at load time, not per frame. */
  collect(scene: THREE.Object3D): number {
    this.lights.length = 0;
    this.scene = scene;
    scene.traverse((o) => {
      const l = o as BeamLight;
      const supported = (l as THREE.PointLight).isPointLight === true || (l as THREE.SpotLight).isSpotLight === true;
      if (supported && strengthOf(l) > 0 && this.lights.length < MAX_REGISTERED) this.lights.push(l);
    });
    return this.lights.length;
  }

  clear(): void {
    this.lights.length = 0;
    this.scene = null;
    this.active = 0;
    this.count.value = 0;
  }

  /** Visible, and still attached to the scene it was collected from. */
  private isLive(light: THREE.Object3D): boolean {
    let o: THREE.Object3D | null = light;
    while (o) {
      if (!o.visible) return false;
      if (o === this.scene) return true;
      o = o.parent;
    }
    return false;
  }

  /** Pick and upload the beams for this frame. `camera.matrixWorld` must be current. */
  update(camera: THREE.Camera): void {
    const lights = this.lights;
    let kept = 0;
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i]!;
      if (!(light.intensity > 0.001) || !this.isLive(light)) continue;
      const range = Math.min(light.distance > 0 ? light.distance : DEFAULT_RANGE, MAX_RANGE);
      this.view.setFromMatrixPosition(light.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      // the whole lit sphere is behind the camera, or too far to survive the haze
      if (this.view.z > range) continue;
      const d2 = this.view.lengthSq();
      if (d2 > (MAX_PATH + range) * (MAX_PATH + range)) continue;
      const score = (light.intensity * strengthOf(light)) / (d2 + 150);
      // insertion into the short best-first list (one spare slot gives the cut-off score)
      let at = kept;
      while (at > 0 && this.bestScore[at - 1]! < score) at--;
      if (at > MAX_ACTIVE_BEAMS) continue;
      for (let k = Math.min(kept, MAX_ACTIVE_BEAMS); k > at; k--) {
        this.bestScore[k] = this.bestScore[k - 1]!;
        this.bestIndex[k] = this.bestIndex[k - 1]!;
      }
      this.bestScore[at] = score;
      this.bestIndex[at] = i;
      if (kept <= MAX_ACTIVE_BEAMS) kept++;
    }

    const n = Math.min(kept, MAX_ACTIVE_BEAMS);
    const cutoff = kept > MAX_ACTIVE_BEAMS ? this.bestScore[MAX_ACTIVE_BEAMS]! : 0;
    for (let slot = 0; slot < n; slot++) {
      const light = lights[this.bestIndex[slot]!]!;
      // the weakest picks fade out as they approach the cut-off, so selection never pops
      const fade = cutoff > 0 ? Math.min(1, Math.max(0, this.bestScore[slot]! / cutoff - 1) * 2) : 1;
      const gain = light.intensity * strengthOf(light) * fade;
      const range = Math.min(light.distance > 0 ? light.distance : DEFAULT_RANGE, MAX_RANGE);
      this.world.setFromMatrixPosition(light.matrixWorld);
      this.view.copy(this.world).applyMatrix4(camera.matrixWorldInverse);
      this.positionData[slot]!.set(this.view.x, this.view.y, this.view.z, range);

      let cosOuter = -2;
      let cosInner = -1.5;
      const axis = this.axisData[slot]!;
      const spot = light as THREE.SpotLight;
      if (spot.isSpotLight === true) {
        this.target.setFromMatrixPosition(spot.target.matrixWorld).sub(this.world)
          .transformDirection(camera.matrixWorldInverse);
        cosOuter = Math.cos(spot.angle);
        cosInner = Math.cos(spot.angle * (1 - Math.max(0.05, spot.penumbra)));
        axis.set(this.target.x, this.target.y, this.target.z, cosInner);
      } else {
        axis.set(0, 0, -1, cosInner);
      }
      this.colorData[slot]!.set(light.color.r * gain, light.color.g * gain, light.color.b * gain, cosOuter);
    }
    this.active = n;
    this.count.value = n;
  }
}

/** In-scattered radiance along the view ray of each pixel, with `samples` taps per lamp. */
export function createBeamNode(
  beams: VolumetricBeams, depthTex: N, projectionInverse: N, samples = SAMPLES,
): Node {
  return Fn(() => {
    const st = uv();
    const depth = depthTex.sample(st).r.toVar();
    const viewPosition = getViewPosition(st, depth, projectionInverse).toVar();
    const distance = max(length(viewPosition), 0.001);
    const ray = viewPosition.div(distance).toVar();
    const reach = select(depth.greaterThanEqual(0.9999999), float(MAX_PATH), min(distance, MAX_PATH)).toVar();
    const total = vec3(0).toVar();

    for (let i = 0; i < MAX_ACTIVE_BEAMS; i++) {
      If((beams.count as N).greaterThan(i), () => {
        const light = beams.positions.element(i).toVar();
        const along = dot(ray, light.xyz).toVar();
        const miss2 = max(dot(light.xyz, light.xyz).sub(along.mul(along)), 0).toVar();
        const range = light.w;
        If(miss2.lessThan(range.mul(range)), () => {
          const colour = beams.colors.element(i).toVar();
          const axis = beams.axes.element(i).toVar();
          // softened core: a lamp is not a mathematical point
          const miss = sqrt(miss2.add(0.8)).toVar();
          const from = atan(along.negate().div(miss)).toVar();
          const to = atan(reach.sub(along).div(miss)).toVar();
          const sum = float(0).toVar();
          for (let k = 0; k < samples; k++) {
            const t = along.add(miss.mul(tan(mix(from, to, (k + 0.5) / samples))));
            const offset = ray.mul(t).sub(light.xyz).toVar();
            const r = max(length(offset), 0.001);
            const window = max(float(1).sub(r.mul(r).div(range.mul(range))), 0);
            const cone = smoothstep(colour.w, axis.w, dot(offset.div(r), axis.xyz));
            sum.addAssign(window.mul(window).mul(cone));
          }
          total.addAssign(colour.rgb.mul(sum.div(samples)).mul(to.sub(from).div(miss)));
        });
      });
    }

    // isotropic phase function, 1 / (4 pi)
    return vec4(total.mul(beams.density).mul(0.0796), 1);
  })() as unknown as Node;
}
