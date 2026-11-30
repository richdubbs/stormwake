/**
 * Stand-in atmosphere for the tracks harness: sky gradient dome, fog, sun (DirectionalLight), hemisphere
 * ambient and tone mapping, all derived from the catalog EnvironmentSpec. The real sky / CSM / PMREM live in
 * the pipeline package; this only has to make the scenery readable for visual QA.
 *
 * SUN AZIMUTH CONVENTION (harness choice): compass style, measured CLOCKWISE seen from above, 0 = toward -Z
 * (the way the boats travel at the start), 90 = +X (starboard). Direction TO the sun:
 *     (sin az * cos el, sin el, -cos az * cos el)
 * so Solaris az 145 puts the sun behind (+Z) and to the right (+X) of boats heading -Z. Ironvale az 250
 * puts it to the left and slightly behind.
 */
import * as THREE from 'three/webgpu';
import { dot, float, mix, normalize, positionLocal, pow, saturate, smoothstep, uniform } from 'three/tsl';
import type { EnvironmentSpec, WaterOptics } from '../src/core/types';

const DEG = Math.PI / 180;

export interface EnvRig {
  readonly group: THREE.Group;
  readonly sun: THREE.DirectionalLight;
  readonly toSun: THREE.Vector3;
  /** fogMul: distance multiplier, 0 = no fog. */
  setFog(fogMul: number): void;
  setExposure(mult: number): void;
  /** Multiplier on the catalog sun intensity. */
  setSun(mult: number): void;
  setShadows(on: boolean): void;
  /** Re-centre the dome on the camera and the sun/shadow frustum on the focus point. */
  update(camera: THREE.Camera, focus: THREE.Vector3, far: number): void;
  dispose(): void;
}

export interface EnvOptions {
  scene: THREE.Scene;
  renderer: THREE.WebGPURenderer;
  env: EnvironmentSpec;
  optics: WaterOptics;
  ambientBoost: number;
  shadows: boolean;
  exposure: number;
}

export function sunDirection(env: EnvironmentSpec, out = new THREE.Vector3()): THREE.Vector3 {
  const az = env.sunAzimuthDeg * DEG;
  const el = env.sunElevationDeg * DEG;
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
}

export function createEnvironment(o: EnvOptions): EnvRig {
  const { scene, renderer, env } = o;
  const group = new THREE.Group();
  group.name = 'harness-env';
  const toSun = sunDirection(env);

  // Tone mapping like the catalog exposure (the real pipeline grades in a post graph; ACES is a close stand-in).
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const baseExposure = env.exposure;
  renderer.toneMappingExposure = baseExposure * o.exposure;

  // Fog + background: the horizon colour of the dome IS the fog colour so distance fades seamlessly.
  const fogColor = new THREE.Color(env.fogColor);
  const fog = new THREE.Fog(fogColor, env.fogNear, env.fogFar);
  scene.fog = fog;
  scene.background = fogColor.clone();

  // Sky dome (TSL gradient + sun glow). Not fogged, no depth.
  const uHorizon = uniform(fogColor.clone());
  const zenithCol = new THREE.Color(env.skyTint);
  if (!env.storm) zenithCol.multiplyScalar(0.85);
  const uZenith = uniform(zenithCol);
  const uFog = uniform(fogColor.clone());
  const uSunDir = uniform(toSun.clone());
  const sunCol = new THREE.Color(env.sunColor).multiplyScalar(env.storm ? 0.5 : 1.2);
  const uSun = uniform(sunCol);
  const dir = normalize(positionLocal);
  const h = dir.y;
  let sky = mix(uHorizon, uZenith, pow(saturate(h), 0.55));
  sky = mix(sky, uFog, float(1).sub(smoothstep(-0.25, 0.03, h)));
  const sd = saturate(dot(dir, uSunDir));
  sky = sky.add(uSun.mul(pow(sd, 90).mul(0.9).add(pow(sd, 7).mul(env.storm ? 0.05 : 0.22)).add(pow(sd, 900).mul(4))));
  const domeMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false });
  domeMat.colorNode = sky;
  domeMat.fog = false;
  const domeGeo = new THREE.SphereGeometry(1, 48, 24);
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.name = 'harness-sky';
  dome.renderOrder = -1000;
  dome.frustumCulled = false;
  group.add(dome);

  // Sun + shadows.
  const sun = new THREE.DirectionalLight(new THREE.Color(env.sunColor), env.sunIntensity);
  sun.name = 'harness-sun';
  sun.position.copy(toSun).multiplyScalar(600);
  sun.target.name = 'harness-sun-target';
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -220; sc.right = 220; sc.top = 220; sc.bottom = -220; sc.near = 1; sc.far = 1400;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  group.add(sun, sun.target);

  // Ambient: hemisphere (sky = ambientColor, ground = water-bounce tint).
  const ground = new THREE.Color(o.optics.shallowColor).multiplyScalar(0.35);
  const hemi = new THREE.HemisphereLight(new THREE.Color(env.ambientColor), ground, env.ambientIntensity * o.ambientBoost);
  hemi.name = 'harness-hemi';
  group.add(hemi);

  scene.add(group);

  const setShadows = (on: boolean): void => {
    renderer.shadowMap.enabled = on;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    sun.castShadow = on;
  };
  setShadows(o.shadows);

  return {
    group, sun, toSun,
    setFog(mul: number): void {
      if (mul <= 0) {
        scene.fog = null;
      } else {
        fog.near = env.fogNear * mul;
        fog.far = env.fogFar * mul;
        scene.fog = fog;
      }
    },
    setExposure(mult: number): void {
      renderer.toneMappingExposure = baseExposure * mult;
    },
    setShadows,
    setSun(mult: number): void {
      sun.intensity = env.sunIntensity * mult;
    },
    update(camera: THREE.Camera, focus: THREE.Vector3, far: number): void {
      dome.position.copy(camera.position);
      dome.scale.setScalar(Math.max(500, far * 0.85));
      dome.updateMatrixWorld();
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(toSun, 650);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
    },
    dispose(): void {
      scene.remove(group);
      scene.fog = null;
      domeGeo.dispose();
      domeMat.dispose();
      sun.shadow.dispose();
      hemi.dispose();
      sun.dispose();
    },
  };
}
