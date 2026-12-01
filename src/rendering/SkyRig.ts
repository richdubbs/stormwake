/**
 * The skies and the image-based lighting captured from them.
 *
 *  - sunny: Three's SkyMesh (Preetham) wrapped with an exposure/saturation trim, the shared
 *    atmosphere haze at the horizon, a sea-bounce lower hemisphere and a clamped solar disc
 *    (the raw disc is ~60 000 and overflows half-float targets, which turns bloom into NaN).
 *  - storm: a TSL cloud dome - three parallax cloud decks from a tileable noise texture,
 *    pseudo self-shadowing, a twilight slit under the deck, horizon rain curtains, and
 *    lightning that lights the clouds from inside with an optional forked bolt.
 *  - nebula: SkyNebula.ts, the music-reactive course's sky, built only when an environment asks for
 *    it with skyStyle 'nebula'.
 *
 * All are depth-pinned to the far plane and drawn last among opaques, and all use
 * `colorNode` (never `fragmentNode`) so they work directly and inside the MRT scene pass.
 */
import * as THREE from 'three/webgpu';
import {
  abs, atan, cameraPosition, clamp, cos, dot, exp, float, floor, Fn, If, max, min, mix, modelViewProjection,
  normalize, positionWorld, pow, smoothstep, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import type { Node } from 'three/webgpu';
import type { EnvironmentSpec } from '../core/types';
import { AtmosphereUniforms, atmosphereColor } from './WeatherFog';
import { createSkyNoiseTexture } from './SkyNoise';
import { SkyNebula, isNebulaSky } from './SkyNebula';
import type { TripUniforms } from './trip/TripUniforms';

// three's TSL typings reject several valid conversions (uniform colour -> vec3 and friends).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const SKY_SCALE = 4000;
const ENV_SIZE = 256;

export class SkyRig {
  readonly sunny: SkyMesh;
  readonly storm: THREE.Mesh;
  readonly noise: THREE.DataTexture;
  /** The dome selected by the last configure(). */
  active: THREE.Mesh;

  private readonly sunnyUniforms = {
    intensity: uniform(0.4),
    saturation: uniform(1.34),
    haze: uniform(0.72),
    hazeSharpness: uniform(19),
    ground: uniform(new THREE.Color('#0d3b46')),
    groundMix: uniform(1),
    maxRadiance: uniform(26),
  };

  private readonly stormUniforms = {
    time: uniform(0),
    wind: uniform(new THREE.Vector2(0.8, 0.6)),
    deep: uniform(new THREE.Color()),
    mid: uniform(new THREE.Color()),
    lit: uniform(new THREE.Color()),
    twilight: uniform(new THREE.Color()),
    ground: uniform(new THREE.Color()),
    sunDirection: uniform(new THREE.Vector3(0, 0.1, -1).normalize()),
    flash: uniform(0),
    flashDirection: uniform(new THREE.Vector3(0.3, 0.6, -0.7).normalize()),
    flashColor: uniform(new THREE.Color('#bcd4ff')),
    boltSeed: uniform(0.3),
    bolt: uniform(0),
  };

  private readonly envScene = new THREE.Scene();
  private pmrem: THREE.PMREMGenerator | null = null;
  private envTarget: THREE.CubeRenderTarget | null = null;
  private envKey = '';
  private nebulaSky: SkyNebula | null = null;
  private nebulaDetail = true;
  private trip: TripUniforms | null = null;

  constructor(private readonly atmosphere: AtmosphereUniforms) {
    this.noise = createSkyNoiseTexture();
    this.sunny = this.buildSunny();
    this.storm = this.buildStorm();
    this.active = this.sunny;
  }

  /** The nebula dome, or null while no environment has asked for it. */
  get nebula(): SkyNebula | null {
    return this.nebulaSky;
  }

  /** Live trip uniforms for the nebula sky (the other skies ignore them). null makes it neutral. */
  setTrip(trip: TripUniforms | null): void {
    this.trip = trip;
    this.nebulaSky?.setTrip(trip);
  }

  private buildSunny(): SkyMesh {
    const sky = new SkyMesh();
    const u = this.sunnyUniforms;
    const base = sky.material.colorNode as unknown as Node<'vec4'>;
    const atmosphere = this.atmosphere;
    sky.material.colorNode = Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition)).toVar();
      const raw = vec4(base).rgb.mul(u.intensity).toVar();
      const lum = dot(raw, vec3(0.2126, 0.7152, 0.0722));
      const c = max(mix(vec3(lum), raw, u.saturation), vec3(0)).toVar();
      // dissolve the horizon into the same haze the scene fog uses
      const h = exp(max(dir.y, 0).mul(u.hazeSharpness).negate()).mul(u.haze);
      c.assign(mix(c, atmosphereColor(atmosphere, dir), h));
      const below = smoothstep(0.0, 0.09, dir.y.negate()).mul(u.groundMix);
      c.assign(mix(c, vec3(u.ground as Loose), below));
      return vec4(min(c, vec3(u.maxRadiance)), 1);
    })();
    sky.cloudCoverage.value = 0.34;
    sky.cloudDensity.value = 0.55;
    sky.cloudElevation.value = 0.6;
    sky.cloudScale.value = 0.00022;
    sky.cloudSpeed.value = 0.000012;
    this.prepareDome(sky);
    sky.name = 'StormwakeSunSky';
    return sky;
  }

  private buildStorm(): THREE.Mesh {
    const u = this.stormUniforms;
    const atmosphere = this.atmosphere;
    const noise = texture(this.noise);
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = 'StormDome';
    material.vertexNode = Fn(() => {
      const p = (modelViewProjection as Loose).toVar();
      p.z.assign(p.w);
      return p;
    })();

    material.colorNode = Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition)).toVar();
      const el = dir.y;
      const t = u.time;
      const wind = vec2(u.wind as Loose);

      // cloud-plane projection, compressed toward the horizon
      const p = dir.xz.div(max(el, 0).add(0.17)).toVar();
      const warp = vec2(
        noise.sample(p.mul(0.043).add(wind.mul(t.mul(0.0015)))).g,
        noise.sample(p.mul(0.043).add(vec2(0.37, 0.61)).sub(wind.mul(t.mul(0.0011)))).r,
      ).sub(0.5).toVar();

      const uvA = p.mul(0.082).add(warp.mul(0.2)).add(wind.mul(t.mul(0.0032))).toVar();
      const uvB = p.mul(0.213).add(warp.mul(0.36)).add(wind.mul(t.mul(0.0095))).toVar();
      const A = noise.sample(uvA).toVar();
      const B = noise.sample(uvB).toVar();
      const detail = noise.sample(p.mul(0.57).add(warp.mul(0.7)).add(wind.mul(t.mul(0.018)))).a.toVar();

      const density = A.r.mul(0.6).add(B.r.mul(0.3)).add(detail.mul(0.1)).add(A.b.sub(0.4).mul(0.16)).toVar();
      const thick = smoothstep(0.36, 0.7, density).toVar();

      // pseudo self-shadow: compare with the density a little way toward the hidden sun
      const toSun = normalize(vec2(u.sunDirection.x, u.sunDirection.z).add(vec2(0.0001, 0)));
      const aL = noise.sample(uvA.add(toSun.mul(0.03))).toVar();
      const bL = noise.sample(uvB.add(toSun.mul(0.045))).r;
      const densityL = aL.r.mul(0.6).add(bL.mul(0.3)).add(detail.mul(0.1)).add(aL.b.sub(0.4).mul(0.16));
      const rimLight = clamp(density.sub(densityL).mul(7).add(0.32), 0, 1).toVar();

      const col = mix(vec3(u.mid as Loose), vec3(u.deep as Loose), thick).toVar();
      col.addAssign(vec3(u.lit as Loose).mul(rimLight.mul(rimLight)).mul(float(1).sub(thick.mul(0.55))).mul(0.85));
      // ragged scud: dark torn bellies passing under the bright gaps
      const scud = smoothstep(0.56, 0.78, B.r.mul(0.65).add(detail.mul(0.35)));
      col.assign(mix(col, vec3(u.deep as Loose).mul(0.62), scud.mul(0.75)));
      col.mulAssign(A.b.mul(0.55).add(0.74));
      // bruised hue drift between violet and sea-green
      col.mulAssign(mix(vec3(1.08, 0.95, 1.13), vec3(0.9, 1.05, 1.02), clamp(warp.x.mul(2.2).add(0.5), 0, 1)));
      col.mulAssign(mix(float(1), float(0.62), smoothstep(0.25, 0.85, el)));

      // twilight break under the deck, around the occluded sun
      const flat = normalize(dir.xz.add(vec2(0.00001, 0)));
      const azimuthal = max(dot(flat, toSun), 0);
      const band = el.sub(0.085).add(warp.y.mul(0.09)).div(0.058);
      const slit = pow(azimuthal, 3.0).mul(exp(band.mul(band).negate())).mul(float(1).sub(thick.mul(0.72)));
      col.addAssign(vec3(u.twilight as Loose).mul(slit));
      col.addAssign(vec3(u.twilight as Loose).mul(pow(azimuthal, 14.0)).mul(rimLight).mul(smoothstep(0.45, 0.02, el)).mul(0.28));

      // curtains of rain hanging from the deck toward the horizon
      const az = atan(dir.x, dir.z).toVar();
      const az01 = az.mul(1 / (Math.PI * 2));
      const shaftUV = vec2(az01.mul(7).add(el.mul(0.9)).add(t.mul(0.0016)), el.mul(0.22).add(0.13));
      const shaft = noise.sample(shaftUV).level(float(1)).a.mul(0.6)
        .add(noise.sample(vec2(az01.mul(17).add(el.mul(2.4)), 0.71)).level(float(1)).a.mul(0.4));
      const curtain = smoothstep(0.5, 0.74, shaft).mul(float(1).sub(smoothstep(0.03, 0.24, el)));
      col.assign(mix(col, vec3(atmosphere.color as Loose).mul(0.55), curtain.mul(0.75)));

      // sheet lightning: thin cloud glows from inside, thick bellies stay in silhouette
      const flashDir = vec3(u.flashDirection as Loose);
      const prox = max(dot(dir, flashDir), 0);
      const spread = pow(prox, 14.0).mul(2.6).add(pow(prox, 3.0).mul(0.55)).add(0.07);
      const structure = float(1).sub(thick).mul(0.75).add(rimLight.mul(1.15))
        .add(A.b.mul(B.r).mul(0.9)).add(detail.sub(0.5).mul(0.35)).max(0.04);
      col.addAssign(vec3(u.flashColor as Loose).mul(u.flash.mul(spread).mul(structure).mul(1.35)));

      // forked cloud-to-ground bolt under the brightest part of the sheet
      If(u.bolt.mul(u.flash).greaterThan(0.06), () => {
        const flashAz = atan(flashDir.x, flashDir.z);
        const raw = az.sub(flashAz).add(Math.PI);
        const wrapped = raw.sub(floor(raw.div(Math.PI * 2)).mul(Math.PI * 2)).sub(Math.PI);
        const dx = wrapped.mul(cos(el));
        const path = (y: Node<'float'>, s: number) =>
          noise.sample(vec2(y.mul(1.35).add(u.boltSeed).add(s), u.boltSeed.mul(3.1))).level(float(0)).r.sub(0.5).mul(0.2)
            .add(noise.sample(vec2(y.mul(5.2).add(u.boltSeed.mul(7)), u.boltSeed.add(0.27).add(s))).level(float(0)).a.sub(0.5).mul(0.045));
        const main = abs(dx.sub(path(el, 0)));
        const reach = smoothstep(0.4, 0.3, el).mul(smoothstep(-0.015, 0.012, el));
        const core = exp(main.mul(-950));
        const halo = exp(main.mul(-75)).mul(0.1);
        const forkTop = float(0.23);
        const fork = abs(dx.sub(path(forkTop, 0)).sub(forkTop.sub(el).mul(0.85)).sub(path(el.mul(1.7), 0.43).sub(path(forkTop.mul(1.7), 0.43))));
        const forkMask = smoothstep(0.232, 0.22, el).mul(smoothstep(0.055, 0.13, el));
        const bolt = core.mul(reach).add(halo.mul(reach)).add(exp(fork.mul(-1500)).mul(forkMask).mul(0.55));
        col.addAssign(vec3(u.flashColor as Loose).mul(bolt.mul(smoothstep(0.08, 0.55, u.flash)).mul(16)));
      });

      const haze = exp(max(el, 0).mul(-15)).mul(0.9);
      col.assign(mix(col, atmosphereColor(atmosphere, dir), haze));
      const below = smoothstep(0.0, 0.12, el.negate());
      col.assign(mix(col, vec3(u.ground as Loose), below));
      return vec4(min(max(col, vec3(0)), vec3(24)), 1);
    })();

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    material.side = THREE.BackSide;
    material.depthWrite = false;
    material.fog = false;
    this.prepareDome(mesh);
    mesh.name = 'StormwakeStormSky';
    return mesh;
  }

  private prepareDome(mesh: THREE.Mesh): void {
    mesh.scale.setScalar(SKY_SCALE);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    // after the other opaques: only uncovered pixels pay for the sky shader
    mesh.renderOrder = 1e6;
  }

  /**
   * Select and tune the dome for an environment. Does not add it to a scene.
   * @param detail the nebula's fourth noise fetch
   */
  configure(env: EnvironmentSpec, sunDirection: THREE.Vector3, detail = true): void {
    if (isNebulaSky(env)) {
      if (this.nebulaSky && this.nebulaDetail !== detail) {
        this.nebulaSky.dispose();
        this.nebulaSky = null;
      }
      this.nebulaDetail = detail;
      this.nebulaSky ??= new SkyNebula({ noise: this.noise, atmosphere: this.atmosphere, trip: this.trip, detail });
      this.nebulaSky.configure(env, sunDirection);
      this.active = this.nebulaSky.mesh;
    } else if (env.storm) {
      const u = this.stormUniforms;
      const tint = new THREE.Color(env.skyTint);
      const ambient = new THREE.Color(env.ambientColor);
      u.deep.value.copy(tint).multiplyScalar(0.55);
      u.mid.value.copy(tint).lerp(ambient, 0.5).multiplyScalar(1.15);
      u.lit.value.copy(ambient).lerp(new THREE.Color('#9fb2c8'), 0.45).multiplyScalar(0.8);
      u.twilight.value.set('#b98a63').multiplyScalar(0.85);
      u.ground.value.set(env.fogColor).multiplyScalar(0.35);
      u.sunDirection.value.copy(sunDirection);
      this.active = this.storm;
    } else {
      const s = this.sunny;
      s.turbidity.value = env.sky.turbidity;
      s.rayleigh.value = env.sky.rayleigh;
      s.mieCoefficient.value = env.sky.mieCoefficient;
      s.mieDirectionalG.value = env.sky.mieDirectionalG;
      s.sunPosition.value.copy(sunDirection);
      this.sunnyUniforms.ground.value.set('#0e4250').multiplyScalar(0.8);
      this.active = this.sunny;
    }
  }

  /** Every dome built so far. */
  private domes(): THREE.Mesh[] {
    return this.nebulaSky ? [this.sunny, this.storm, this.nebulaSky.mesh] : [this.sunny, this.storm];
  }

  /** Put the active dome into `scene` (and take every other one out). */
  attach(scene: THREE.Scene): void {
    for (const dome of this.domes()) if (dome !== this.active) dome.removeFromParent();
    if (this.active.parent !== scene) scene.add(this.active);
  }

  detach(): void {
    for (const dome of this.domes()) dome.removeFromParent();
  }

  update(time: number): void {
    this.stormUniforms.time.value = time;
    const nebula = this.nebulaSky;
    if (nebula && this.active === nebula.mesh) nebula.update(time);
  }

  /** Keep the dome centred on the viewer so it never clips however far the course runs. */
  follow(cameraWorldPosition: THREE.Vector3): void {
    this.active.position.copy(cameraWorldPosition);
    this.active.updateMatrixWorld();
  }

  setFlash(envelope: number, direction: THREE.Vector3, boltSeed: number, boltVisible: boolean): void {
    const u = this.stormUniforms;
    u.flash.value = envelope;
    if (envelope > 0) {
      u.flashDirection.value.copy(direction);
      u.boltSeed.value = boltSeed;
      u.bolt.value = boltVisible ? 1 : 0;
    }
  }

  /**
   * Prefiltered environment map of the active sky (solar disc hidden: the sun is a real light).
   * One render target is reused, so switching tracks does not allocate and `texture` identity
   * stays stable for materials that captured it.
   */
  captureEnvironment(renderer: THREE.WebGPURenderer, key: string): THREE.Texture {
    if (this.envTarget && key === this.envKey) return this.envTarget.texture;
    this.pmrem ??= new THREE.PMREMGenerator(renderer);
    const dome = this.active;
    const parent = dome.parent;
    const position = dome.position.clone();
    const sunDisc = this.sunny.showSunDisc.value;
    const flash = this.stormUniforms.flash.value;
    const haze = this.sunnyUniforms.haze.value;
    this.sunny.showSunDisc.value = 0;
    this.stormUniforms.flash.value = 0;
    this.sunnyUniforms.haze.value = haze * 0.8;
    // reflections show a still, neutral nebula, whatever the live trip is doing
    const releaseNebula = this.nebulaSky && dome === this.nebulaSky.mesh ? this.nebulaSky.holdNeutral() : null;
    dome.position.set(0, 0, 0);
    this.envScene.add(dome);
    dome.updateMatrixWorld();
    const previousTarget = renderer.getRenderTarget();
    const previousMRT = renderer.getMRT();
    renderer.setMRT(null);
    const result = this.pmrem.fromScene(this.envScene, 0, 1, SKY_SCALE * 2, {
      size: ENV_SIZE,
      renderTarget: this.envTarget ?? undefined,
    }) as unknown as THREE.CubeRenderTarget;
    this.envTarget = result;
    this.envKey = key;
    renderer.setRenderTarget(previousTarget);
    renderer.setMRT(previousMRT);
    this.sunny.showSunDisc.value = sunDisc;
    this.stormUniforms.flash.value = flash;
    this.sunnyUniforms.haze.value = haze;
    releaseNebula?.();
    this.envScene.remove(dome);
    dome.position.copy(position);
    parent?.add(dome);
    dome.updateMatrixWorld();
    return result.texture;
  }

  environmentTexture(): THREE.Texture | null {
    return this.envTarget?.texture ?? null;
  }

  dispose(): void {
    this.detach();
    this.sunny.geometry.dispose();
    this.sunny.material.dispose();
    this.storm.geometry.dispose();
    (this.storm.material as THREE.Material).dispose();
    this.nebulaSky?.dispose();
    this.nebulaSky = null;
    this.noise.dispose();
    this.envTarget?.dispose();
    this.envTarget = null;
    this.pmrem?.dispose();
    this.pmrem = null;
  }
}
