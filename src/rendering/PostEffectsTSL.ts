/**
 * The post-processing graph (spec 4.4). One MRT scene pass feeds:
 *
 *   scene (output, emissive, normal, metalrough, depth)
 *     -> half-res GTAO + depth-aware blur                    (ultra)
 *     -> half-res SSR on a calmed water normal, Fresnel weighted (ultra, high)
 *     -> quarter-res sun shafts, two radial passes           (ultra, high, medium)
 *     -> half-res floodlight beams in rain mist (WeatherBeams.ts, only while lights are flagged)
 *     -> HDR composite
 *     -> soft-knee HDR bloom with an emissive boost
 *     -> [photo-mode depth of field]
 *     -> coarse radial blur (idle unless speed effects are on)
 *     -> lens: fine speed blur + chromatic fringe, drench sheet, water droplets, bloom
 *     -> AgX (with a per-track look), grade, vignette, dither, sRGB
 *     -> SMAA or FXAA
 *
 * PostUniforms outlive graph rebuilds, so quality / track / camera changes keep their values.
 *
 * MUSIC-REACTIVE COURSE: with features.trip and a PostTripUniforms, the steps of trip/PostTrip.ts are added to
 * the lens pass (warp, fringe cap, kaleidoscope fold, bloom gain, neutral prism, exposure gain, then hue
 * rotation and the red clamp after AgX). They are build-time branches: without the flag the graph is unchanged.
 */
import * as THREE from 'three/webgpu';
import {
  abs, atan, clamp, cos, dot, emissive, exp, float, floor, Fn, fract, getViewPosition, If, interleavedGradientNoise,
  length, log2,
  Loop, luminance, mat3, max, metalness, min, mix, mrt, normalView, normalize, output, pass,
  perspectiveDepthToViewZ, pow, roughness, rtt, screenCoordinate, screenSize, select, sin, smoothstep,
  sRGBTransferOETF, step, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import type { Node } from 'three/webgpu';
import { baseQuality, withExtremeKnobs } from '../core/quality';
import type { QualityPreset } from '../core/types';
import {
  tripBloomNode, tripChromaNode, tripExposureNode, tripFoldNode, tripGradeNode, tripPrismNode, tripWarpOffsetNode,
  type PostTripUniforms,
} from './trip/PostTrip';
import { createBeamNode, type VolumetricBeams } from './WeatherBeams';

// The TSL typings are far stricter than the runtime; graph wiring below uses this loose alias.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

export interface PostFeatures {
  ao: boolean;
  ssr: boolean;
  godrays: boolean;
  bloom: 'full' | 'light';
  aa: 'smaa' | 'fxaa' | 'none';
  /** Coarse taps along the speed blur (first pass). */
  blurTaps: number;
  /** Fine taps that fill the gaps between coarse taps (lens pass). */
  blurFineTaps: number;
  /** Half-res analytic floodlight beams. */
  beams: boolean;
  chroma: boolean;
  /** Photo-mode depth of field. */
  dof: boolean;
  /** SSR: buffer scale (the calm-normal target follows it), march quality 0..1, reach m, blur kernel 1..3. */
  ssrScale: number;
  ssrQuality: number;
  ssrDistance: number;
  ssrBlur: number;
  /** GTAO: buffer scale (its blur targets follow it) and samples. */
  aoScale: number;
  aoSamples: number;
  /** Samples per floodlight beam. */
  beamSamples: number;
  /** Adds the music-reactive course's post steps. Set by the pipeline, never by a quality preset. */
  trip?: boolean;
}

export function featuresForQuality(quality: QualityPreset, isWebGPU: boolean, depthOfField = false): PostFeatures {
  // HIGH QUALITY needs WebGPU: on the fallback it builds exactly what HIGH builds.
  const preset: QualityPreset = quality === 'extreme' && !isWebGPU ? 'high' : quality;
  // 'extreme' takes ULTRA's row here; its knobs are applied at the end.
  const base = baseQuality(preset);
  const f: PostFeatures = {
    ao: base === 'ultra',
    ssr: base === 'ultra' || base === 'high',
    godrays: base !== 'low',
    bloom: base === 'low' ? 'light' : 'full',
    aa: base === 'ultra' || base === 'high' ? 'smaa' : 'fxaa',
    blurTaps: base === 'ultra' ? 8 : base === 'high' ? 7 : base === 'medium' ? 6 : 5,
    blurFineTaps: base === 'ultra' ? 6 : base === 'high' ? 5 : 4,
    beams: base !== 'low',
    chroma: base !== 'low',
    dof: depthOfField,
    ssrScale: 0.5,
    ssrQuality: 0.58,
    ssrDistance: 38,
    ssrBlur: 2,
    aoScale: 0.5,
    aoSamples: 16,
    beamSamples: 10,
  };
  if (!isWebGPU) {
    // The WebGL2 fallback keeps the look (bloom, shafts, lens) and drops the ray-marched effects.
    f.ao = false;
    f.ssr = false;
    f.aa = 'fxaa';
    f.blurTaps = Math.min(f.blurTaps, 6);
    f.blurFineTaps = 4;
  }
  return withExtremeKnobs<PostFeatures>(preset, f, {
    // 0.6 of the supersampled frame is 0.75 of the screen: sharper reflections at about 1.4x Ultra's SSR pixels
    ssr: { ssrScale: 0.6 },
    polish: { blurTaps: 12, blurFineTaps: 8, beamSamples: 16 },
  });
}

/** Every artist-facing and per-frame value of the graph. */
export class PostUniforms {
  readonly exposure = uniform(1);
  readonly saturation = uniform(1.15);
  readonly contrast = uniform(1.15);
  /** Display-space multiplicative grade tint. */
  readonly tint = uniform(new THREE.Vector3(1, 1, 1));
  readonly vignette = uniform(0.26);

  readonly bloomStrength = uniform(0.48);
  readonly bloomRadius = uniform(0.52);
  readonly bloomThreshold = uniform(0.92);
  /** Extra bloom energy for the emissive MRT channel, on top of the colour high-pass. */
  readonly bloomEmissive = uniform(0.55);
  /** Sky luminance below this does not bloom. */
  readonly skyBloomFloor = uniform(3.2);

  readonly aoStrength = uniform(1);
  readonly ssrStrength = uniform(1);
  /** 0 while no floodlight is flagged; the beam texture is stale and must not show then. */
  readonly beamStrength = uniform(0);

  readonly sunScreen = uniform(new THREE.Vector2(0.5, 0.2));
  readonly godrayColor = uniform(new THREE.Color(1, 0.9, 0.75));
  readonly godrayAmount = uniform(0);

  readonly speedBlur = uniform(0);
  readonly chroma = uniform(0);
  readonly sheet = uniform(0);
  readonly sheetAge = uniform(0);
  readonly aspect = uniform(16 / 9);

  readonly fogNear = uniform(320);
  readonly fogFar = uniform(3200);

  readonly focusDistance = uniform(12);
  readonly focalLength = uniform(12);
  readonly bokehScale = uniform(2);
}

export interface PostGraph {
  readonly features: PostFeatures;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly scenePass: N;
  readonly pipeline: THREE.RenderPipeline;
  /** The lens and display transform pass (diagnostics and headless shader tests). */
  readonly lensPass: N;
  /**
   * Point the scene pass at another scene seen by the same camera. Nothing in the post chain
   * depends on the scene, so a track switch compiles no new post pipelines.
   */
  retarget(scene: THREE.Scene): void;
  /** Call before every pipeline.render(): idles the passes whose effect is currently off. */
  prepare(): void;
  dispose(): void;
}

export interface PostGraphOptions {
  renderer: THREE.WebGPURenderer;
  /** Scene passes, owned by the pipeline for its whole life (see ScenePassCache). */
  passes: ScenePassCache;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  features: PostFeatures;
  uniforms: PostUniforms;
  lensTexture: THREE.Texture;
  noiseTexture: THREE.Texture;
  beams: VolumetricBeams;
  /** The governed effect values. Used only while features.trip is set. */
  trip?: PostTripUniforms;
}

/**
 * `normalView` for the MRT, but safe on geometry without normals (points, lines, VFX quads),
 * which would otherwise raise a TSL "attribute not found" warning.
 */
const sceneNormal = Fn((builder: N) => {
  const geometry = builder.geometry;
  const material = builder.material;
  const has = !geometry || geometry.hasAttribute('normal') || material?.flatShading || material?.normalNode;
  return has ? normalView : vec3(0, 0, 1);
});

/**
 * The shared MRT contract. Auxiliary targets blend with the material (alpha = output alpha) so
 * transparent spray and mist fade into the normal / emissive buffers instead of stamping them.
 */
export function createSceneMRT(): N {
  const node: N = mrt({
    output,
    emissive: vec4(emissive, (output as N).a),
    normal: vec4(sceneNormal() as N, (output as N).a),
    metalrough: vec4(metalness, roughness, 0, (output as N).a),
  });
  for (const name of ['emissive', 'normal', 'metalrough']) {
    node.setBlendMode(name, new THREE.BlendMode(THREE.MaterialBlending));
  }
  return node;
}

/**
 * The MRT scene passes outlive graph rebuilds, one per attachment layout. This matters twice
 * over in r187:
 *  - render contexts are keyed on `mrt.id`, so a fresh MRT node per rebuild makes every scene
 *    material build (and keep) another render object;
 *  - `viewportDepthTexture` (used by water) clones a framebuffer texture for every new render
 *    target it meets and never frees it.
 * Either one leaks on each track switch if the pass is recreated.
 */
export class ScenePassCache {
  private readonly passes = new Map<boolean, N>();

  /** @param auxiliary whether the normal and metalrough targets exist (AO / SSR). */
  get(auxiliary: boolean, scene: THREE.Scene, camera: THREE.PerspectiveCamera): N {
    let node = this.passes.get(auxiliary);
    if (!node) {
      node = pass(scene, camera) as N;
      node.setMRT(createSceneMRT());
      // request order defines attachment order
      node.getTextureNode('output');
      node.getTextureNode('depth');
      node.getTextureNode('emissive');
      if (auxiliary) {
        node.getTextureNode('normal');
        node.getTextureNode('metalrough');
        node.getTexture('metalrough').type = THREE.UnsignedByteType;
      }
      this.passes.set(auxiliary, node);
    }
    this.retarget(scene, camera);
    // give back the other layout's GPU memory; the object (and so its identity) is kept
    this.passes.get(!auxiliary)?.renderTarget.dispose();
    return node;
  }

  /**
   * Point every cached pass at the current scene. The idle layout is updated too, otherwise it
   * would keep a finished track's whole scene graph reachable.
   */
  retarget(scene: THREE.Scene, camera?: THREE.PerspectiveCamera): void {
    for (const node of this.passes.values()) {
      node.scene = scene;
      if (camera) node.camera = camera;
    }
  }

  dispose(): void {
    for (const node of this.passes.values()) node.dispose();
    this.passes.clear();
  }
}

// ───────────────────────── tone mapping ─────────────────────────

/**
 * Three's AgX transform with an ASC-CDL style "look" applied in AgX log space, where saturation
 * and contrast behave like a film grade instead of clipping (base AgX alone reads washed out).
 */
const agxLook = Fn(([color, exposure, saturation, contrast]: N[]) => {
  const toRec2020 = mat3(
    vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.088), vec3(0.0433, 0.0113, 0.8956));
  const fromRec2020 = mat3(
    vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const inset = mat3(
    vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const outset = mat3(
    vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  const minEv = -12.47393;
  const maxEv = 4.026069;

  const c = (vec3(color) as N).mul(exposure).toVar();
  c.assign(inset.mul(toRec2020.mul(c)));
  c.assign(log2(max(c, 1e-10)));
  c.assign(clamp(c.sub(minEv).div(maxEv - minEv), 0, 1));
  const x2 = c.mul(c).toVar();
  const x4 = x2.mul(x2).toVar();
  c.assign(x4.mul(x2).mul(15.5)
    .sub(x4.mul(c).mul(40.14))
    .add(x4.mul(31.96))
    .sub(x2.mul(c).mul(6.868))
    .add(x2.mul(0.4298))
    .add(c.mul(0.1191))
    .sub(0.00232));
  // look
  c.assign(pow(max(c, vec3(0)), vec3(contrast)));
  const luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c.assign(vec3(luma).add(c.sub(luma).mul(saturation)));
  c.assign(outset.mul(c));
  c.assign(pow(max(c, vec3(0)), vec3(2.2)));
  c.assign(fromRec2020.mul(c));
  return clamp(c, 0, 1);
});

// ───────────────────────── graph ─────────────────────────

export function createPostGraph(options: PostGraphOptions): PostGraph {
  const { renderer, scene, camera, features, uniforms: u } = options;
  const trip = features.trip === true ? options.trip ?? null : null;
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(node: T): T => {
    disposables.push(node);
    return node;
  };

  const auxiliary = features.ao || features.ssr;
  let activeScene = scene;
  const idlers: (() => void)[] = [];
  /** Render `node` only while `active()`; its texture is stale otherwise, so never sample it then. */
  const idleWhen = (node: N, active: () => boolean): void => {
    idlers.push(() => { node.autoUpdate = active(); });
  };
  const scenePass: N = options.passes.get(auxiliary, scene, camera);
  const colorTex: N = scenePass.getTextureNode('output');
  const depthTex: N = scenePass.getTextureNode('depth');
  const emissiveTex: N = scenePass.getTextureNode('emissive');
  const normalTex: N = auxiliary ? scenePass.getTextureNode('normal') : null;
  const mrTex: N = auxiliary ? scenePass.getTextureNode('metalrough') : null;

  const projectionInverse: N = uniform(camera.projectionMatrixInverse);
  const near: N = uniform(camera.near).onRenderUpdate(() => camera.near);
  const far: N = uniform(camera.far).onRenderUpdate(() => camera.far);
  const isSky = (depth: N): N => depth.greaterThanEqual(0.9999999);
  const viewZ = (depth: N): N => perspectiveDepthToViewZ(depth, near, far);

  // ── GTAO, half resolution, with a separable depth-aware blur over its 5x5 noise tile ──
  let aoResult: N = null;
  if (features.ao) {
    const aoNode: N = own(ao(depthTex, normalTex, camera) as N);
    aoNode.resolutionScale = features.aoScale;
    aoNode.radius.value = 2.8;
    aoNode.thickness.value = 2.4;
    aoNode.scale.value = 1.7;
    aoNode.samples.value = features.aoSamples;

    const blurPass = (source: N, dx: number, dy: number): N => Fn(() => {
      const st = uv();
      const texel = vec2(dx, dy).div(screenSize);
      const centre = viewZ(depthTex.sample(st).r).toVar();
      const sharp = float(1).div(centre.negate().mul(0.018).add(0.12));
      const sum = float(0).toVar();
      const weights = float(0).toVar();
      const gauss = [0.42, 0.78, 1, 0.78, 0.42];
      for (let i = -2; i <= 2; i++) {
        const at = st.add(texel.mul(i));
        const w = exp(abs(viewZ(depthTex.sample(at).r).sub(centre)).mul(sharp).negate()).mul(gauss[i + 2]!).add(0.0001);
        sum.addAssign(source.sample(at).r.mul(w));
        weights.addAssign(w);
      }
      return vec4(sum.div(weights), 0, 0, 1);
    })();
    const blurTarget = (): N => ({ resolutionScale: features.aoScale, depthBuffer: false });
    const blurH: N = own(rtt(blurPass(aoNode.getTextureNode(), 1, 0), null, null, blurTarget()) as N);
    const blurV: N = own(rtt(blurPass(blurH, 0, 1), null, null, blurTarget()) as N);
    blurH.name = 'aoBlurH';
    blurV.name = 'aoBlurV';
    aoResult = blurV;
  }

  // ── SSR, half resolution. Reflectivity: metals, plus glossy (wet) dielectrics ──
  let ssrTex: N = null;
  if (features.ssr) {
    const metal = mrTex.r;
    const rough = mrTex.g;
    const lit = step(0.02, rough); // unlit materials leave roughness 0: they never reflect
    const polishedMetal = metal.mul(float(1).sub(smoothstep(0.2, 0.62, rough)));
    const wet = float(1).sub(smoothstep(0.1, 0.42, rough)).mul(0.72);
    const reflectivity = max(polishedMetal, wet).mul(lit);
    // A half-res, single-ray SSR on pixel-sized ripples sends neighbouring rays all over the
    // place and breaks thin lamps into a cloud of dots. On near-level, water-rough pixels it
    // therefore traces against a low-passed, calmed normal: long waves still bend the
    // reflection into wavy streaks, and the fine sparkle comes from the material's own
    // specular. Mirrors and puddles (roughness < 0.062) and walls keep their true normal.
    const worldUpView: N = uniform(new THREE.Vector3(0, 1, 0)).onRenderUpdate((_frame: N, node: N) => {
      (node.value as THREE.Vector3).set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
    });
    const calmNormal = Fn(() => {
      const st = uv();
      const n = normalize(normalTex.sample(st).rgb).toVar();
      const r = mrTex.sample(st).g.toVar();
      const level = smoothstep(0.78, 0.94, dot(n, worldUpView));
      const water = smoothstep(0.062, 0.095, r).mul(float(1).sub(smoothstep(0.2, 0.3, r)));
      const amount = level.mul(water).toVar();
      const result = n.toVar();
      If(amount.greaterThan(0.01), () => {
        // golden-angle disc low-pass of the ripples, wider across than down, so reflections
        // keep their vertical wobble but lose the pixel noise
        const radius = vec2(float(0.017).div(u.aspect), 0.007);
        const sum = n.toVar();
        for (let i = 0; i < 12; i++) {
          const angle = i * 2.39996;
          const reach = Math.sqrt((i + 0.5) / 12);
          sum.addAssign(normalTex.sample(st.add(vec2(Math.cos(angle) * reach, Math.sin(angle) * reach).mul(radius))).rgb);
        }
        const calm: N = normalize(mix(normalize(sum) as N, worldUpView as N, 0.55) as N);
        result.assign(normalize(mix(n as N, calm, amount) as N));
      });
      return vec4(result as N, 1);
    })();
    // (render target names become WGSL identifiers: no spaces)
    const ssrNormal: N = own(rtt(calmNormal, null, null,
      { resolutionScale: features.ssrScale, depthBuffer: false }) as N);
    ssrNormal.name = 'ssrNormal';
    const ssrNode: N = own(ssr(colorTex, depthTex, ssrNormal, {
      metalnessNode: reflectivity,
      // Only drives the blur mip (lod = r^2 * 5). Puddles and mirrors stay crisp; rippled water
      // and rougher surfaces take about one mip, which hides half-res ray-march speckle.
      roughnessNode: clamp(mix(float(0.2), float(0.52), smoothstep(0.065, 0.13, rough)).add(max(rough.sub(0.2), 0)), 0, 1),
      camera,
    }) as N);
    ssrNode.resolutionScale = features.ssrScale;
    // Reach is measured from the reflecting plane. Taller / farther things come from the PMREM;
    // marching further only turns thin distant lamps into dotted noise.
    ssrNode.maxDistance.value = features.ssrDistance;
    ssrNode.thickness.value = 1.1;
    ssrNode.quality.value = features.ssrQuality;
    ssrNode.blurQuality = features.ssrBlur;
    ssrTex = ssrNode.getTextureNode();
  }

  // ── Sun shafts: sky mask radially smeared toward the sun at quarter resolution ──
  let raysTex: N = null;
  if (features.godrays) {
    const sun = u.sunScreen;
    const aspectVec = (): N => vec2(u.aspect, 1);
    const occlusion = (p: N): N => {
      const d = p.sub(sun).mul(aspectVec());
      const falloff = exp(dot(d, d).mul(-7.5));
      const inside = step(0, p.x).mul(step(p.x, 1)).mul(step(0, p.y)).mul(step(p.y, 1));
      return select(isSky(depthTex.sample(p).level(0).r), falloff, float(0)).mul(inside);
    };
    const TAPS = 26;
    const REACH = 0.9;
    const first = Fn(() => {
      const st = uv();
      const delta = sun.sub(st).mul(REACH / TAPS).toVar();
      const p = st.add(delta.mul(interleavedGradientNoise(screenCoordinate.xy))).toVar();
      const sum = float(0).toVar();
      const weight = float(1).toVar();
      const total = float(0).toVar();
      Loop(TAPS, () => {
        sum.addAssign(occlusion(p).mul(weight));
        total.addAssign(weight);
        weight.mulAssign(0.945);
        p.addAssign(delta);
      });
      return vec4(sum.div(total), 0, 0, 1);
    })();
    const raysA: N = own(rtt(first, null, null, { resolutionScale: 0.25, depthBuffer: false }) as N);
    raysA.name = 'sunShaftsA';
    const second = Fn(() => {
      const st = uv();
      const delta = sun.sub(st).mul(REACH / TAPS / 5);
      const sum = float(0).toVar();
      for (let i = 0; i < 6; i++) sum.addAssign(raysA.sample(st.add(delta.mul(i))).level(0).r);
      return vec4(sum.div(6), 0, 0, 1);
    })();
    const raysB: N = own(rtt(second, null, null, { resolutionScale: 0.25, depthBuffer: false }) as N);
    raysB.name = 'sunShaftsB';
    raysTex = raysB;
    const shaftsOn = (): boolean => (u.godrayAmount as N).value > 0.001;
    idleWhen(raysA, shaftsOn);
    idleWhen(raysB, shaftsOn);
  }

  // ── Floodlight beams through rain mist: analytic single scattering, half resolution ──
  let beamTex: N = null;
  if (features.beams) {
    const beamNode: N = own(rtt(createBeamNode(options.beams, depthTex, projectionInverse, features.beamSamples),
      null, null, { resolutionScale: 0.5, depthBuffer: false }) as N);
    beamNode.name = 'floodBeams';
    beamTex = beamNode;
    idleWhen(beamNode, () => options.beams.activeCount > 0);
  }

  // ── HDR composite ──
  const compositeNode = Fn(() => {
    const st = uv();
    const sceneColor = colorTex.sample(st);
    const depth = depthTex.sample(st).r.toVar();
    const sky = isSky(depth);
    const position = getViewPosition(st, depth, projectionInverse).toVar();
    const distance = length(position);
    // min() then max() also washes NaN / Inf from any material before it reaches bloom
    const color = max(min(sceneColor.rgb, vec3(96)), vec3(0)).toVar();

    if (aoResult) {
      const raw = clamp(aoResult.sample(st).r, 0, 1);
      const occl = mix(float(1), raw, u.aoStrength);
      // AO belongs to indirect light: back it off on sunlit, emissive and hazed pixels.
      const lum = luminance(color).max(0.0001);
      const direct = smoothstep(0.3, 1.5, lum).mul(0.62);
      const glow = clamp(luminance(emissiveTex.sample(st).rgb).div(lum), 0, 1);
      const hazed = smoothstep(130, 320, distance);
      const k = mix(occl, float(1), max(direct, max(glow, hazed)));
      color.mulAssign(select(sky, float(1), k));
    }

    if (ssrTex) {
      const n = normalize(normalTex.sample(st).rgb);
      const view = normalize(position.negate());
      const nv = clamp(dot(n, view), 0, 1);
      const fresnel = pow(float(1).sub(nv), 4).mul(0.94).add(0.06);
      const metal = mrTex.sample(st).r;
      const weight = mix(clamp(fresnel.mul(1.9).add(0.12), 0, 1), float(1), metal);
      const hazed = float(1).sub(smoothstep(u.fogNear, u.fogFar.mul(0.6), distance));
      const hit = max(ssrTex.rgb, vec3(0));
      // soft firefly clamp that keeps hue
      const reflection = hit.div(luminance(hit).mul(1 / 7).add(1));
      color.addAssign(select(sky, vec3(0), reflection.mul(weight).mul(hazed).mul(u.ssrStrength)));
    }

    if (raysTex) {
      If(u.godrayAmount.greaterThan(0.001), () => {
        const shafts = raysTex.sample(st).r;
        // Only paths with a clear run of bright sky toward the sun read as beams; the weak tail
        // far from the sun would just lay a milky veil over the whole frame.
        const beam = shafts.mul(smoothstep(0.05, 0.55, shafts));
        // Screen-space occlusion only shows rays where silhouettes are fine. A slow angular
        // variation round the sun (5 whole noise tiles per turn: seamless) separates them.
        const fromSun = st.sub(u.sunScreen).mul(vec2(u.aspect, 1));
        const bearing = atan(fromSun.y, fromSun.x).mul(5 / (Math.PI * 2));
        const streak = texture(options.noiseTexture, vec2(bearing, 0.37)).level(float(0)).a;
        const rays = beam.mul(mix(float(0.5), float(1.5), smoothstep(0.3, 0.72, streak)));
        // Shaft light is scattered ALONG the view path, so near geometry collects little.
        const path = select(sky, float(0.3), mix(float(0.1), float(1), smoothstep(12, 190, distance)));
        color.addAssign(vec3(u.godrayColor as N).mul(rays.mul(u.godrayAmount).mul(path)));
      });
    }

    if (beamTex) {
      If(u.beamStrength.greaterThan(0.001), () => {
        color.addAssign(beamTex.sample(st).rgb.mul(u.beamStrength));
      });
    }

    return vec4(color, 1);
  })();
  const composite: N = own(rtt(compositeNode, null, null, { depthBuffer: false }) as N);
  composite.name = 'hdrComposite';

  // ── Bloom ──
  const bloomInput = Fn(() => {
    const st = uv();
    const color = min(composite.sample(st).rgb, vec3(14)).toVar();
    const depth = depthTex.sample(st).r;
    // The hazy sky around the sun is huge in area and well over threshold: fed raw it veils the
    // whole frame. Only what rises above `skyFloor` (the disc, lightning) halates.
    const lum = luminance(color).max(0.0001);
    const aboveFloor = max(lum.sub(u.skyBloomFloor), 0).div(lum);
    color.mulAssign(select(isSky(depth), aboveFloor, float(1)));
    const distance = viewZ(depth).negate();
    const clear = float(1).sub(smoothstep(u.fogNear, u.fogFar.mul(0.5), distance).mul(0.9));
    const glow = min(emissiveTex.sample(st).rgb, vec3(14)).mul(u.bloomEmissive).mul(clear);
    return vec4(color.add(max(glow, vec3(0))), 1);
  })();
  const bloomNode: N = own(bloom(bloomInput as N, u.bloomStrength as N, u.bloomRadius as N, u.bloomThreshold as N) as N);
  bloomNode.highPassFn = Fn(({ input, threshold }: N) => {
    const lum = luminance(input.rgb);
    const knee = threshold.mul(0.5);
    const soft = clamp(lum.sub(threshold).add(knee), 0, knee.mul(2));
    const quad = soft.mul(soft).div(knee.mul(4).add(0.0001));
    const w = max(quad, lum.sub(threshold)).div(max(lum, 0.0001));
    return vec4(input.rgb.mul(w), 1);
  });
  if (features.bloom === 'light') bloomNode.setResolutionScale(0.25);
  const bloomTex: N = bloomNode.getTextureNode();

  // ── Photo-mode depth of field ──
  let hdr: N = composite;
  if (features.dof) {
    const dofNode: N = own(dof(composite, scenePass.getViewZNode(), u.focusDistance, u.focalLength, u.bokehScale) as N);
    hdr = own(rtt(dofNode, null, null, { depthBuffer: false }) as N);
    hdr.name = 'dofResolve';
  }

  // ── Speed blur, pass 1 ──
  // Centre-weighted radial smear. This pass takes coarse taps over the whole smear and the lens
  // pass fills the gaps with fine ones: coarse x fine samples with no jitter (jittered taps read
  // as a screen-door dither on dark walls and as dotted rainbows on bright glints).
  const blurCentre = vec2(0.5, 0.53);
  const smearAt = (centred: N): N => {
    const radial = length(centred.mul(vec2(u.aspect, 1)));
    return centred.mul(u.speedBlur.mul(smoothstep(0.16, 0.98, radial)).mul(0.075));
  };
  const coarseBlur = Fn(() => {
    const st = uv();
    const smear = smearAt(st.sub(blurCentre)).toVar();
    const sum = vec3(0).toVar();
    for (let i = 0; i < features.blurTaps; i++) {
      sum.addAssign(hdr.sample(st.sub(smear.mul(i / features.blurTaps))).level(0).rgb);
    }
    return vec4(sum.div(features.blurTaps), 1);
  })();
  const coarse: N = own(rtt(coarseBlur, null, null, { depthBuffer: false }) as N);
  coarse.name = 'speedBlur';
  // The lens pass samples this only while speedBlur + fringe is above the threshold. On a trip course the fringe is
  // whatever the hook returns: if that is ever more than the speed fringe, prepare() cannot tell, so never idle.
  const lensFringe: N = trip ? tripChromaNode(trip, u.chroma) : u.chroma;
  const speedFringeOnly = lensFringe === u.chroma;
  idleWhen(coarse, () => !speedFringeOnly || (u.speedBlur as N).value + (u.chroma as N).value > 0.0005);

  // ── Lens + display transform ──
  const lensTex: N = texture(options.lensTexture);
  const noiseTex: N = texture(options.noiseTexture);
  const TAPS = features.blurFineTaps;
  const SHEET_TAPS = 8;

  const finalNode = Fn(() => {
    const st = uv().toVar();

    // Drench: a water film sheeting off the glass, clearing from the top down. Broad rolling
    // lenses (coarse noise mips) with vertical runs, plus defocus where the film is thick.
    const sheetOffset = vec2(0).toVar();
    const sheetGlint = float(0).toVar();
    const sheetAmount = float(0).toVar();
    If(u.sheet.greaterThan(0.001), () => {
      // Analytic waves with noise-warped phase. (Differencing the 8-bit noise texture instead
      // shows its texel grid as horizontal banding.)
      const q = vec2(st.x.mul(u.aspect), st.y.sub(u.sheetAge.mul(0.62))).toVar();
      const warp = noiseTex.sample(q.mul(vec2(0.42, 0.3))).level(float(1.5)).rg.toVar();
      const runs = noiseTex.sample(vec2(q.x.mul(1.9), q.y.mul(0.22).add(0.37))).level(float(2)).r.toVar();
      const bend = vec2(
        sin(q.x.mul(23).add(warp.x.mul(13)).add(sin(q.y.mul(8.5).add(warp.y.mul(5))).mul(1.7))).mul(0.62)
          .add(sin(q.x.mul(55).add(warp.y.mul(19)).add(q.y.mul(6))).mul(0.26))
          .add(runs.sub(0.5).mul(1.4)),
        sin(q.y.mul(18).add(warp.y.mul(14)).add(sin(q.x.mul(11).add(warp.x.mul(7))).mul(2.1))).mul(0.55)
          .add(sin(q.y.mul(38).add(q.x.mul(15)).add(warp.x.mul(17))).mul(0.24)),
      );
      const front = u.sheetAge.mul(1.15).sub(0.3);
      const wetMask = smoothstep(front.sub(0.3), front.add(0.16), st.y.add(runs.sub(0.5).mul(0.6)));
      // The middle of the screen clears first and bends least: the racer still has to steer.
      const clearView = mix(float(0.5), float(1), smoothstep(0.08, 0.6, length(st.sub(0.5).mul(vec2(u.aspect, 1)))));
      const amount = u.sheet.mul(wetMask).mul(clearView).toVar();

      // Rivulets running down the glass: wandering threads, each a thin cylindrical lens with
      // bright edges, that surge and thin out as they fall.
      const lane = q.x.mul(8.5).add(warp.x.mul(1.7)).add(sin(st.y.mul(11).add(warp.y.mul(9))).mul(0.13)).toVar();
      const column: N = floor(lane);
      const pick = noiseTex.sample(vec2(column.add(0.5).mul(0.173), 0.11)).level(float(0)).rg.toVar();
      const across = fract(lane).sub(pick.x.mul(0.4).add(0.3)).div(pick.y.mul(0.14).add(0.1)).toVar();
      const fall: N = st.y.mul(0.85).sub((u.sheetAge as N).mul(pick.x.add(0.7).mul(1.1)));
      const along: N = vec2(column.mul(0.311).add(0.2), fall);
      const flow: N = noiseTex.sample(along).level(float(1)).r;
      const surge: N = smoothstep(0.3, 0.72, flow);
      const thread = float(1).sub(smoothstep(0.55, 1, abs(across))).mul(surge).mul(amount).toVar();

      sheetAmount.assign(amount);
      sheetOffset.assign(bend.mul(vec2(0.016, 0.018)).mul(amount)
        .add(vec2(clamp(across, -1, 1).mul(-0.019).div(u.aspect), 0).mul(thread)));
      const crest = smoothstep(0.6, 0.9, warp.x.mul(0.55).add(runs.mul(0.45))).mul(amount);
      const edge = smoothstep(0.45, 0.8, across.negate()).mul(thread);
      sheetGlint.assign(crest.mul(0.7).add(edge.mul(1.6)));
    });

    const base = st.add(sheetOffset).toVar();
    // trip 1: swirl and tunnel waves, outside the steering centre only
    if (trip) base.addAssign(tripWarpOffsetNode(trip, st, u.aspect));
    const centred = base.sub(blurCentre).toVar();
    const radial = length(centred.mul(vec2(u.aspect, 1))).toVar();
    const color = vec3(0).toVar();

    // Speed: centre-weighted radial blur with a split red / blue edge.
    // trip 2: the fringe is lensFringe (above), through its hook on a trip course
    If(u.speedBlur.add(lensFringe).greaterThan(0.0005), () => {
      const smear = smearAt(centred).toVar();
      const fringe = centred.mul(lensFringe.mul(2.2).mul(smoothstep(0.08, 0.7, radial))).toVar();
      const sum = vec3(0).toVar();
      for (let i = 0; i < TAPS; i++) {
        // the fine taps cover exactly one coarse step
        const p = base.sub(smear.mul(i / (TAPS * features.blurTaps)));
        if (features.chroma) {
          sum.addAssign(vec3(
            coarse.sample(p.add(fringe)).level(0).r,
            coarse.sample(p).level(0).g,
            coarse.sample(p.sub(fringe)).level(0).b,
          ));
        } else {
          sum.addAssign(coarse.sample(p).level(0).rgb);
        }
      }
      color.assign(sum.div(TAPS));
    }).Else(() => {
      color.assign(hdr.sample(base).level(0).rgb);
    });

    If(sheetAmount.greaterThan(0.01), () => {
      // golden-angle spiral: enough taps that fine detail defocuses instead of ghosting
      const radius = vec2(float(0.0068).div(u.aspect), 0.0068).mul(sheetAmount);
      const turn = interleavedGradientNoise(screenCoordinate.xy).mul(6.2831853);
      const soft = vec3(0).toVar();
      for (let i = 0; i < SHEET_TAPS; i++) {
        const angle = turn.add(i * 2.39996);
        const reach = Math.sqrt((i + 0.5) / SHEET_TAPS);
        soft.addAssign(hdr.sample(base.add(vec2(cos(angle), sin(angle)).mul(radius.mul(reach)))).level(0).rgb);
      }
      color.assign(mix(color, soft.div(SHEET_TAPS), clamp(sheetAmount.mul(2.2), 0, 0.85)));
    });

    // trip 3: six-sector kaleidoscope fold at the edges
    if (trip) color.assign(tripFoldNode(trip, color, base, u.aspect, (at: N) => hdr.sample(at).level(0).rgb));

    // trip 4: governed bloom gain
    const bloomSample: N = bloomTex.sample(base).level(0).rgb;
    const halo = ((trip ? tripBloomNode(trip, bloomSample) : bloomSample) as N).toVar();
    color.addAssign(halo);
    color.addAssign(color.mul(0.5).add(0.06).mul(sheetGlint.mul(0.42)));

    // Droplets beaded on the lens.
    const drops = lensTex.sample(st).level(0).toVar();
    If(drops.a.greaterThan(0.004), () => {
      const cover = drops.a;
      const offset = drops.rg.div(cover).toVar();
      const rim = clamp(drops.b.div(cover), 0, 1).toVar();
      const p = (base.add(offset) as N).clamp(0.002, 0.998).toVar();
      const s = vec2(0.0019, 0.0027);
      const seen = hdr.sample(p).level(0).rgb.mul(0.4)
        .add(hdr.sample(p.add(s)).level(0).rgb.mul(0.2))
        .add(hdr.sample(p.add(s.mul(vec2(-1, 0.35)))).level(0).rgb.mul(0.2))
        .add(hdr.sample(p.add(s.mul(vec2(0.25, -1)))).level(0).rgb.mul(0.2)).toVar();
      const gathered = bloomTex.sample(p).level(0).rgb.toVar();
      // drops gather light: they pick up bloom from whatever they focus
      const body = seen.mul(1.07).add(gathered.mul(rim.mul(0.9).add(0.9))).toVar();

      // outward direction on screen (y down); the refraction offset points inward
      const toward = vec2(offset.x.mul(u.aspect).negate(), offset.y.negate()).toVar();
      const outward = toward.div(max(length(toward), 0.00001)).toVar();
      const slope = rim.mul(0.96);
      const normal = vec3(outward.mul(slope), float(1).sub(slope.mul(slope)).max(0.02).sqrt()).toVar();

      // total internal reflection darkens the shoulder, strongest toward the top
      const shadow = smoothstep(0.55, 0.98, rim).mul(max(outward.y.negate(), 0).mul(0.45).add(0.3));
      body.mulAssign(float(1).sub(shadow));

      const ambient = luminance(halo.add(gathered)).add(luminance(seen)).mul(0.5);
      // focused crescent along the lower edge
      const crescent = smoothstep(0.45, 0.82, rim).mul(float(1).sub(smoothstep(0.86, 1, rim))).mul(max(outward.y, 0));
      body.addAssign(seen.add(gathered.mul(1.6)).add(ambient.mul(0.25)).mul(crescent.mul(0.95)));

      // sky glint, upper left
      const half = normalize(vec3(-0.42, -0.6, 0.68));
      const spec = pow(max(dot(normal, half), 0), 70).mul(smoothstep(0.22, 0.6, rim));
      body.addAssign(vec3(ambient.mul(2.4).add(0.12)).add(gathered.mul(2)).mul(spec));
      // and a hairline of light on the very edge so beads read against dark water and sky
      const hair = smoothstep(0.82, 0.93, rim).mul(float(1).sub(smoothstep(0.95, 1, rim)));
      body.addAssign(vec3(ambient.mul(0.22).add(0.012)).mul(hair));

      color.assign(mix(color, body, cover));
    });

    // trip 5: brightness-neutral prism and the soft Reduce Flashing rim
    if (trip) color.assign(tripPrismNode(trip, color, st, u.aspect));
    // trip 6: governed exposure gain, kept apart from the track's exposure uniform
    const exposure: N = trip ? tripExposureNode(trip, u.exposure) : u.exposure;
    const mapped = agxLook(max(color, vec3(0)), exposure, u.saturation, u.contrast) as N;
    // trip 7: hue rotation in linear light, then the red clamp as the last chromatic operation
    const display = sRGBTransferOETF((trip ? tripGradeNode(trip, mapped) : mapped) as N) as N;
    const graded = display.mul(u.tint).toVar();
    const shade = uv().sub(0.5).mul(vec2(u.aspect.mul(0.62), 1.05));
    graded.mulAssign(float(1).sub(smoothstep(0.34, 1.02, length(shade)).mul(u.vignette)));
    graded.addAssign(interleavedGradientNoise(screenCoordinate.xy.add(17)).sub(0.5).div(255));
    return vec4((graded as N).clamp(0, 1), 1);
  })();

  const display: N = own(rtt(finalNode, null, null, { type: THREE.UnsignedByteType, depthBuffer: false }) as N);
  display.name = 'lensDisplay';

  let outputNode: N = display;
  if (features.aa === 'smaa') outputNode = own(smaa(display) as N);
  else if (features.aa === 'fxaa') outputNode = fxaa(display) as N;

  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = outputNode as Node<'vec4'>;

  return {
    features,
    get scene() { return activeScene; },
    camera,
    scenePass,
    pipeline,
    lensPass: display,
    retarget(next: THREE.Scene) {
      activeScene = next;
      scenePass.scene = next;
    },
    prepare() {
      for (let i = 0; i < idlers.length; i++) idlers[i]!();
    },
    dispose() {
      for (let i = disposables.length - 1; i >= 0; i--) disposables[i]!.dispose();
      disposables.length = 0;
      pipeline.dispose();
    },
  };
}
