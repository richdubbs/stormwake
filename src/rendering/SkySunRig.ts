/**
 * The key light and ambient skylight: one directional "sun" with cascaded shadow maps
 * (CSMShadowNode; 0-35, 35-140, 140-550 m) plus a hemisphere light. During a lightning flash the
 * same light is re-aimed along the discharge, so the whole gorge throws hard temporary shadows.
 *
 * CSMShadowNode binds to the camera that first compiles a lit material and builds its cascade
 * lights once. So the rig outlives track switches: it is moved between scenes and retargeted to
 * new cameras in place (rebuilding it would give the lights new ids and recompile every lit
 * material). Only a change of shadow resolution replaces it: resizing live cascade maps in r187
 * leaves bind groups pointing at destroyed depth textures. It also re-splits whenever the
 * camera's FOV or aspect moves (speed FOV warp).
 *
 * cascadeShadows() lends the cascade maps to the water (HIGH QUALITY sun shadows).
 */
import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import type { EnvironmentSpec, QualityPreset } from '../core/types';
import { withExtremeKnobs } from '../core/quality';
import { smoothstep } from '../core/math';

export interface ShadowConfig {
  mapSize: number;
  /** Far edge of each cascade, m. */
  splits: readonly number[];
}

export const SHADOW_CONFIG: Record<QualityPreset, ShadowConfig> = {
  extreme: { mapSize: 2048, splits: [35, 140, 550] }, // = ultra
  ultra: { mapSize: 2048, splits: [35, 140, 550] },
  high: { mapSize: 1536, splits: [35, 140, 550] },
  medium: { mapSize: 1024, splits: [35, 140, 550] },
  // Same cascade count on every preset (changing it would recompile all lit materials);
  // `low` just reaches less far, so the far cascade holds fewer casters.
  low: { mapSize: 768, splits: [30, 90, 240] },
};

/** The preset's shadow setup, with HIGH QUALITY's knobs applied. Resolved at call time. */
export function shadowConfigFor(quality: QualityPreset): ShadowConfig {
  return withExtremeKnobs<ShadowConfig>(quality, SHADOW_CONFIG[quality], { shadowRes: { mapSize: 3072 } });
}

const NO_SHADOWS: readonly THREE.DirectionalLightShadow[] = Object.freeze([]);

/** Fill `target` with CSMShadowNode break fractions (of min(camera.far, maxFar)). */
export function cascadeBreaks(splits: readonly number[], far: number, target: number[]): number[] {
  target.length = 0;
  const maxFar = splits[splits.length - 1]!;
  const reach = Math.max(1, Math.min(far, maxFar));
  let previous = 0;
  for (let i = 0; i < splits.length; i++) {
    const last = i === splits.length - 1;
    // keep breaks strictly increasing even if the camera far plane is short
    const f = last ? 1 : Math.min(Math.max(splits[i]! / reach, previous + 0.02), 1 - 0.02 * (splits.length - 1 - i));
    target.push(f);
    previous = f;
  }
  return target;
}

const NORMAL_BIAS = [0.035, 0.11, 0.36];
const RADIUS = [2.2, 1.6, 1.1];
const LIGHT_DISTANCE = 220;
/** Grazing storm sun would smear shadows across the whole gorge; the key light stays above this. */
const MIN_KEY_ELEVATION_SIN = Math.sin((14 * Math.PI) / 180);

const FLASH_COLOR = new THREE.Color('#d6e4ff');
/** Spec 6, track 2: sheet lightning peaks at intensity 7.5. */
export const FLASH_PEAK_INTENSITY = 7.5;
/** Above this envelope the key light is aimed along the discharge. */
const STRIKE_ON = 0.015;
/** Envelope below which the discharge light fades to black, ready to hand back. */
const STRIKE_FULL = 0.11;
/** Time the key light takes to come back after a strike, s. */
const KEY_RECOVERY = 0.55;
/** The cascades are fitted to the camera FOV rounded up to this step, degrees. */
const FOV_STEP = 9;
/** How far the FOV must fall below a step before the cascades tighten again. */
const FOV_HYSTERESIS = 2;

/**
 * FOV the cascades should be fitted to. Re-fitting changes the shadow texel size, which makes
 * every shadow edge crawl, and the speed FOV warp moves the FOV on most frames. So the fit uses a
 * coarse step above the real FOV (never below it: that would cut shadows at the screen edges)
 * and only steps back down after a clear drop.
 */
export function cascadeFov(fov: number, current: number): number {
  const up = Math.ceil((fov + 0.25) / FOV_STEP) * FOV_STEP;
  if (current <= 0 || fov > current || up > current) return up;
  return fov < current - FOV_STEP - FOV_HYSTERESIS ? up : current;
}

export class SkySunRig {
  readonly sun: THREE.DirectionalLight;
  readonly hemisphere: THREE.HemisphereLight;
  readonly csm: CSMShadowNode;
  /** Cascade far edges; mutated in place so the split callback sees quality changes. */
  private readonly splits: number[];
  private readonly sunColor = new THREE.Color();
  private readonly ambientColor = new THREE.Color();
  private readonly groundColor = new THREE.Color();
  private readonly keyDirection = new THREE.Vector3(0, 1, 0);
  private readonly direction = new THREE.Vector3();
  private sunIntensity = 1;
  private ambientIntensity = 1;
  /** 0 right after a strike .. 1 key light fully back. */
  private keyReturn = 1;
  private tuned = false;
  private lastFov = -1;
  private lastAspect = -1;
  private lastNear = -1;
  private lastFar = -1;
  private shadowList: readonly THREE.DirectionalLightShadow[] = NO_SHADOWS;

  constructor(quality: QualityPreset) {
    const config = shadowConfigFor(quality);
    const sun = new THREE.DirectionalLight(0xffffff, 1);
    sun.name = 'StormwakeSun';
    sun.castShadow = true;
    sun.shadow.mapSize.set(config.mapSize, config.mapSize);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 1500;
    sun.shadow.bias = -0.00006;
    sun.shadow.normalBias = NORMAL_BIAS[0]!;
    sun.shadow.radius = RADIUS[0]!;
    const splits = (this.splits = [...config.splits]);
    this.csm = new CSMShadowNode(sun, {
      cascades: splits.length,
      maxFar: splits[splits.length - 1]!,
      mode: 'custom',
      customSplitsCallback: (_n: number, _near: number, far: number, target: number[]) => {
        cascadeBreaks(splits, far, target);
      },
      lightMargin: 320,
    });
    this.csm.fade = true;
    (sun.shadow as unknown as { shadowNode: unknown }).shadowNode = this.csm;
    this.sun = sun;
    this.hemisphere = new THREE.HemisphereLight(0xffffff, 0x202020, 1);
    this.hemisphere.name = 'StormwakeSkylight';
  }

  /** Camera the cascades are bound to, once a lit material has compiled. */
  get boundCamera(): THREE.Camera | null {
    return this.csm.camera as THREE.Camera | null;
  }

  attach(scene: THREE.Scene): void {
    if (this.sun.parent === scene) return;
    this.detach();
    scene.add(this.sun, this.sun.target, this.hemisphere);
  }

  /** Take the lights (and CSM's helper lights, which it re-parents next frame) out of the scene. */
  detach(): void {
    this.sun.removeFromParent();
    this.sun.target.removeFromParent();
    this.hemisphere.removeFromParent();
    for (const light of this.cascadeLights()) {
      light.removeFromParent();
      light.target.removeFromParent();
    }
  }

  /** Point the cascades at another view camera without rebuilding. */
  bindCamera(camera: THREE.PerspectiveCamera): void {
    if (this.csm.camera === null || this.csm.camera === camera) return;
    this.csm.camera = camera;
    this.lastFov = -1;
    this.syncCascades(camera);
  }

  /** True when `quality` needs different shadow maps, which means a new rig. */
  needsRebuildFor(quality: QualityPreset): boolean {
    return shadowConfigFor(quality).mapSize !== this.sun.shadow.mapSize.width;
  }

  /**
   * The cascades' shadow objects, near to far. Empty until a lit material has compiled and built them.
   * The same array every call, so it is safe to read each frame.
   */
  cascadeShadows(): readonly THREE.DirectionalLightShadow[] {
    const lights = this.cascadeLights();
    if (lights.length !== this.shadowList.length) this.shadowList = lights.map((light) => light.shadow);
    return this.shadowList;
  }

  /** Apply the cascade reach of a preset with the same map size. */
  setReach(quality: QualityPreset): void {
    const splits = shadowConfigFor(quality).splits;
    for (let i = 0; i < splits.length; i++) this.splits[i] = splits[i]!;
    this.csm.maxFar = splits[splits.length - 1]!;
    this.lastFov = -1; // force a re-split
  }

  private cascadeLights(): (THREE.Object3D & { target: THREE.Object3D; shadow: THREE.DirectionalLightShadow })[] {
    return this.csm.lights as unknown as (THREE.Object3D & {
      target: THREE.Object3D; shadow: THREE.DirectionalLightShadow;
    })[];
  }

  configure(env: EnvironmentSpec, sunDirection: THREE.Vector3): void {
    this.sunColor.set(env.sunColor);
    this.sunIntensity = env.sunIntensity;
    this.keyReturn = 1;
    this.keyDirection.copy(sunDirection);
    if (this.keyDirection.y < MIN_KEY_ELEVATION_SIN) {
      const flat = Math.hypot(this.keyDirection.x, this.keyDirection.z) || 1;
      const k = Math.sqrt(1 - MIN_KEY_ELEVATION_SIN * MIN_KEY_ELEVATION_SIN) / flat;
      this.keyDirection.set(this.keyDirection.x * k, MIN_KEY_ELEVATION_SIN, this.keyDirection.z * k);
    }
    this.ambientColor.set(env.ambientColor);
    // Skylight comes mostly from the PMREM; the hemisphere term is the fill under it.
    this.ambientIntensity = env.ambientIntensity * (env.storm ? 2.15 : 0.42);
    if (env.storm) this.groundColor.set(env.fogColor).multiplyScalar(0.55);
    else this.groundColor.set('#7d6c50').multiplyScalar(0.85);
  }

  /**
   * @param flash lightning envelope 0..1
   *
   * There is one light for two directions, so a swap must happen while it is dark: otherwise
   * every shadow visibly jumps. A strike starts bright (the flash hides the swap); as it dies the
   * light fades to zero before pointing back, then the key light eases in again.
   */
  update(
    focus: THREE.Vector3, camera: THREE.PerspectiveCamera | null,
    flash: number, flashDirection: THREE.Vector3, dt = 0,
  ): void {
    const sun = this.sun;
    const striking = flash > STRIKE_ON;
    this.direction.copy(striking ? flashDirection : this.keyDirection);
    sun.position.copy(focus).addScaledVector(this.direction, LIGHT_DISTANCE);
    sun.target.position.copy(focus);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();

    if (striking) {
      const k = Math.min(1, flash * 2.5);
      sun.color.copy(this.sunColor).lerp(FLASH_COLOR, k);
      sun.intensity = (this.sunIntensity + (FLASH_PEAK_INTENSITY - this.sunIntensity) * flash)
        * smoothstep(STRIKE_ON, STRIKE_FULL, flash);
      this.keyReturn = 0;
      this.hemisphere.color.copy(this.ambientColor).lerp(FLASH_COLOR, k * 0.6);
      // only a little extra fill: ambient light is what washes the strike's shadows out
      this.hemisphere.intensity = this.ambientIntensity + flash * 0.6;
    } else {
      this.keyReturn = Math.min(1, this.keyReturn + dt / KEY_RECOVERY);
      sun.color.copy(this.sunColor);
      sun.intensity = this.sunIntensity * smoothstep(0, 1, this.keyReturn);
      this.hemisphere.color.copy(this.ambientColor);
      this.hemisphere.intensity = this.ambientIntensity + flash * 0.6;
    }
    this.hemisphere.groundColor.copy(this.groundColor);

    if (camera) this.syncCascades(camera);
  }

  /** Re-split when the projection changes enough, and tune the per-cascade bias once. */
  syncCascades(camera: THREE.PerspectiveCamera): void {
    const csm = this.csm;
    if (csm.camera !== camera || csm.lights.length === 0) return;
    if (!this.tuned) {
      const lights = this.cascadeLights();
      for (let i = 0; i < lights.length; i++) {
        const shadow = lights[i]!.shadow;
        shadow.bias = -0.00006;
        shadow.normalBias = NORMAL_BIAS[Math.min(i, NORMAL_BIAS.length - 1)]!;
        shadow.radius = RADIUS[Math.min(i, RADIUS.length - 1)]!;
      }
      this.tuned = true;
    }
    const fitFov = cascadeFov(camera.fov, this.lastFov);
    if (
      fitFov !== this.lastFov || Math.abs(camera.aspect - this.lastAspect) > 0.004 ||
      camera.near !== this.lastNear || camera.far !== this.lastFar
    ) {
      this.lastFov = fitFov;
      this.lastAspect = camera.aspect;
      this.lastNear = camera.near;
      this.lastFar = camera.far;
      // CSMShadowNode fits to the camera's own projection, so lend it the stepped FOV
      const fov = camera.fov;
      camera.fov = fitFov;
      csm.updateFrustums();
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  dispose(): void {
    const csm = this.csm as unknown as { _shadowNodes: { dispose(): void }[] };
    // CSMShadowNode.dispose() only unparents its helper lights; free each cascade's map too.
    for (const node of csm._shadowNodes) node.dispose();
    for (const light of this.cascadeLights()) light.shadow.dispose();
    this.detach();
    this.csm.dispose();
    this.sun.shadow.dispose();
    this.sun.dispose();
    this.hemisphere.dispose();
  }
}
