/**
 * The music-reactive course's sky and post wiring: SkyRig's third dome, the pipeline's trip mode, and the proof that
 * the course draws NOTHING over the screen: its lens shader in the real post graph is the other courses' shader.
 * The graph is built to WGSL and GLSL with three's node builders on a renderer that is never initialised. That is
 * NOT a GPU compile and cannot see rendered output.
 */
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import {
  CHROMA_MAX, FOLD_MAX, MAX_BLOOM_GAIN, MAX_EXPOSURE_GAIN, MAX_PRISM_ALPHA, MAX_SATURATION, NEUTRAL_TRIP_EFFECTS,
  WARP_MAX, createTripEffects,
} from '../src/core/flashSafety';
import type { EnvironmentSpec } from '../src/core/types';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import {
  createPostGraph, featuresForQuality, PostUniforms, ScenePassCache, type PostGraph,
} from '../src/rendering/PostEffectsTSL';
import { RendererPipeline } from '../src/rendering/RendererPipeline';
import { SkyRig } from '../src/rendering/SkyRig';
import { PostTripUniforms } from '../src/rendering/trip/PostTrip';
import { TripUniforms } from '../src/rendering/trip/TripUniforms';
import { AtmosphereUniforms } from '../src/rendering/WeatherFog';
import { VolumetricBeams } from '../src/rendering/WeatherBeams';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** The real hook, except while a test asks for a trip course that adds a fringe of its own. */
const hook = vi.hoisted(() => ({ ownFringe: false }));
vi.mock('../src/rendering/trip/PostTrip', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/rendering/trip/PostTrip')>();
  return {
    ...real,
    tripChromaNode: (...args: Parameters<typeof real.tripChromaNode>) =>
      (hook.ownFringe ? args[1].add(0.002) : real.tripChromaNode(...args)),
  };
});

const SYN = TRACK_BY_ID.synesthesia.environment;
const SOLARIS = TRACK_BY_ID.solaris.environment;
const IRONVALE = TRACK_BY_ID.ironvale.environment;
const DT = 1 / 60;
const SUN = new THREE.Vector3(0, 0.3, -1).normalize();

beforeAll(() => {
  // SMAA loads its lookup textures through Image
  vi.stubGlobal('Image', class { src = ''; onload: (() => void) | null = null; });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

// ───────────────────────────── sky ─────────────────────────────

describe('SkyRig nebula dome', () => {
  const domes = (scene: THREE.Scene): string[] => scene.children.map((child) => child.name);

  /** A SkyRig whose environment capture records what the nebula shows while it is being captured. */
  function capture(sky: SkyRig): { renderer: THREE.WebGPURenderer; seen: { gain: number; warpDrive: number }[] } {
    const seen: { gain: number; warpDrive: number }[] = [];
    (sky as Any).pmrem = {
      fromScene: () => {
        const state = sky.nebula?.state();
        if (state) seen.push({ gain: state.gain, warpDrive: state.warpDrive });
        return { texture: new THREE.Texture(), dispose() {} };
      },
      dispose() {},
    };
    const renderer = { getRenderTarget: () => null, getMRT: () => null, setMRT() {}, setRenderTarget() {} };
    return { renderer: renderer as unknown as THREE.WebGPURenderer, seen };
  }

  it('is built only when a course asks, and exactly one dome is ever in the scene', () => {
    expect(SYN.skyStyle).toBe('nebula');
    const sky = new SkyRig(new AtmosphereUniforms());
    const scene = new THREE.Scene();
    for (const env of [SOLARIS, IRONVALE]) {
      sky.configure(env, SUN);
      sky.attach(scene);
    }
    expect(sky.nebula).toBeNull();
    expect(domes(scene)).toEqual(['StormwakeStormSky']);
    const order: [EnvironmentSpec, string][] = [
      [SYN, 'StormwakeNebulaSky'], [SOLARIS, 'StormwakeSunSky'], [SYN, 'StormwakeNebulaSky'],
      [IRONVALE, 'StormwakeStormSky'], [SYN, 'StormwakeNebulaSky'],
    ];
    for (const [env, name] of order) {
      sky.configure(env, SUN);
      sky.attach(scene);
      expect(domes(scene)).toEqual([name]);
      expect(sky.active.name).toBe(name);
    }
    const mesh = sky.nebula!.mesh;
    sky.configure(SYN, SUN);
    expect(sky.nebula!.mesh).toBe(mesh);
    sky.detach();
    expect(scene.children).toHaveLength(0);
    sky.dispose();
    expect(sky.nebula).toBeNull();
  });

  it('captures reflections with a neutral nebula, then returns to the live trip', () => {
    const sky = new SkyRig(new AtmosphereUniforms());
    const trip = new TripUniforms();
    sky.setTrip(trip); // before the dome exists
    sky.configure(SYN, SUN);
    trip.uGlow.value = 1.04;
    trip.uPulse.value = 0.1;
    trip.uBass.value = 0.8;
    sky.update(3);
    const live = sky.nebula!.state();
    expect(live.gain).toBeCloseTo(1.04, 6); // the slow governed glow only: the sky adds no pulse of its own
    expect(live.warpDrive).toBeCloseTo(0.8, 6);

    const { renderer, seen } = capture(sky);
    sky.captureEnvironment(renderer, 'syn');
    expect(seen).toEqual([{ gain: 1, warpDrive: 0 }]);
    expect(sky.nebula!.state().gain).toBeCloseTo(live.gain, 6);

    sky.setTrip(null);
    expect(sky.nebula!.state().gain).toBe(1);
    sky.dispose();
  });

  it('leaves the nebula alone while another sky is up', () => {
    const sky = new SkyRig(new AtmosphereUniforms());
    const trip = new TripUniforms();
    sky.setTrip(trip);
    sky.configure(SYN, SUN);
    sky.configure(SOLARIS, SUN);
    trip.uBass.value = 0.7;
    sky.update(1);
    expect(sky.nebula!.state().warpDrive).toBe(0);
    sky.dispose();
  });
});

// ───────────────────────────── pipeline ─────────────────────────────

function fakeRenderer(): Any {
  return {
    backend: { isWebGPUBackend: true },
    shadowMap: {}, info: { autoReset: true, reset() {}, render: { drawCalls: 0, triangles: 0 } },
    domElement: { style: {}, remove() {} },
    toneMapping: 0, toneMappingExposure: 1, outputColorSpace: '',
    setPixelRatio() {}, setSize() {}, getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720),
    onDeviceLost() {}, onError() {}, dispose() {},
  };
}

describe('pipeline trip mode', () => {
  const keys: string[] = [];
  beforeAll(() => {
    vi.spyOn(SkyRig.prototype, 'captureEnvironment').mockImplementation((_renderer, key) => {
      keys.push(key);
      return new THREE.Texture();
    });
  });
  afterAll(() => {
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    keys.length = 0;
  });

  function setup() {
    const pipeline = new RendererPipeline(fakeRenderer(),
      { appendChild() {}, clientWidth: 1280, clientHeight: 720 } as unknown as HTMLElement,
      { quality: 'high', resolutionScale: 1, bus: new EventBus() });
    const camera = new THREE.PerspectiveCamera();
    const scenes = new Map<EnvironmentSpec, THREE.Scene>();
    /** Exactly what Stage.activate does. */
    const load = (env: EnvironmentSpec): THREE.Scene => {
      let scene = scenes.get(env);
      if (!scene) scenes.set(env, (scene = new THREE.Scene()));
      pipeline.applyEnvironment(scene, env);
      pipeline.setView(scene, camera);
      return scene;
    };
    const graph = (): PostGraph => (pipeline as Any).graph;
    return { pipeline, load, graph };
  }

  it('sets its trip build flag for the nebula course only', () => {
    const { pipeline, load, graph } = setup();
    load(SOLARIS);
    const plain = { ...pipeline.features };
    expect(plain.trip).toBeUndefined();
    expect(pipeline.tripMode).toBe(false);
    const scene = load(SYN);
    expect(pipeline.tripMode).toBe(true);
    expect(pipeline.features).toEqual({ ...plain, trip: true });
    expect(graph().scene).toBe(scene);
    // the flag belongs to the pipeline's owner; with it set, the shader is still the plain one (see below)
    pipeline.setTripMode(false);
    expect(pipeline.features!.trip).toBe(true);
    load(IRONVALE);
    expect(pipeline.features).toEqual(plain);
    pipeline.dispose();
  });

  it('honours an explicit request and drops it when another course loads', () => {
    const { pipeline, load } = setup();
    load(SOLARIS);
    pipeline.setTripMode(true);
    expect(pipeline.features!.trip).toBe(true);
    pipeline.setTripMode(false);
    expect(pipeline.features!.trip).toBeUndefined();
    pipeline.setTripMode(true);
    load(IRONVALE);
    expect(pipeline.features!.trip).toBeUndefined();
    pipeline.dispose();
  });

  it('keeps the trip steps through quality and photo rebuilds', () => {
    const { pipeline, load } = setup();
    load(SYN);
    pipeline.setQuality('low');
    expect(pipeline.features).toMatchObject({ trip: true, bloom: 'light' });
    pipeline.setPhoto({ fov: 60, roll: 0, depthOfField: true, focusDistance: 10, aperture: 0.5, exposure: 1 });
    expect(pipeline.features).toMatchObject({ trip: true, dof: true });
    pipeline.dispose();
  });

  it('offers SSR off as this course\'s fallback without touching the other courses', () => {
    const { pipeline, load } = setup();
    load(SYN);
    expect(pipeline.features!.ssr).toBe(true);
    pipeline.setTripMode(true, { ssr: false });
    expect(pipeline.features!.ssr).toBe(false);
    load(SOLARIS);
    expect(pipeline.features!.ssr).toBe(true);
    load(SYN);
    expect(pipeline.features!.ssr).toBe(false);
    pipeline.dispose();
  });

  it('disposes every replaced graph over 20 course switches and keeps the same scene passes', () => {
    const dispose = vi.spyOn(THREE.RenderPipeline.prototype, 'dispose');
    const { pipeline, load, graph } = setup();
    const built = new Set<PostGraph>();
    for (let i = 0; i < 20; i++) {
      load(i % 2 === 0 ? SOLARIS : SYN);
      built.add(graph());
    }
    expect(built.size).toBe(20);
    expect(dispose).toHaveBeenCalledTimes(19);
    expect(new Set([...built].map((g) => g.scenePass)).size).toBe(1);
    pipeline.dispose();
    expect(dispose).toHaveBeenCalledTimes(20);
    dispose.mockRestore();
  });

  it('keeps every screen value neutral, whatever the governor or the intensity sends', () => {
    const { pipeline, load } = setup();
    load(SYN);
    const focus = new THREE.Vector3();
    const wild = {
      ...createTripEffects(), exposureGain: MAX_EXPOSURE_GAIN, bloomGain: MAX_BLOOM_GAIN, prismAlpha: MAX_PRISM_ALPHA,
      foldMix: FOLD_MAX, chroma: CHROMA_MAX, warp: WARP_MAX, hueRad: 2, saturation: MAX_SATURATION, pulse: 0.8,
    };
    for (const reduce of [false, true]) {
      pipeline.setTripEffects(wild, reduce);
      for (let i = 0; i < 240; i++) pipeline.update(DT, i * DT, focus);
      expect(pipeline.tripValues).toEqual({ ...NEUTRAL_TRIP_EFFECTS });
    }
    // the course gets no exposure or bloom of its own beyond its environment's, and never more bloom than Solaris
    const uniforms = (pipeline as Any).uniforms;
    expect(uniforms.exposure.value).toBeLessThanOrEqual(SYN.exposure);
    const bloom = uniforms.bloomStrength.value as number;
    load(SOLARIS);
    expect(bloom).toBeLessThanOrEqual(uniforms.bloomStrength.value as number);
    expect(SYN.bloom.threshold).toBeGreaterThanOrEqual(SOLARIS.bloom.threshold);
    expect(SYN.bloom.radius).toBeLessThanOrEqual(SOLARIS.bloom.radius);
    expect(SYN.grade.tint).toBe('#ffffff');
    pipeline.dispose();
  });

  it('never lets lightning reach the nebula course', () => {
    const { pipeline, load } = setup();
    load({ ...SYN, lightning: true });
    pipeline.triggerLightning(1);
    expect(pipeline.flash()).toBe(0);
    for (let i = 0; i < 60 * 30; i++) pipeline.update(DT, i * DT, new THREE.Vector3());
    expect(pipeline.flash()).toBe(0);
    load(IRONVALE);
    pipeline.triggerLightning(1);
    expect(pipeline.flash()).toBeGreaterThan(0);
    pipeline.dispose();
  });

  it('lights and captures the nebula sky as its own kind of environment', () => {
    const { pipeline, load } = setup();
    const floor = (): number => (pipeline as Any).uniforms.skyBloomFloor.value;
    const scene = load(SYN);
    expect(scene.environmentIntensity).toBe(1);
    expect(floor()).toBe(0.9);
    expect((pipeline as Any).sky.nebula).not.toBeNull();
    const trip = new TripUniforms();
    pipeline.setTrip(trip);
    trip.uGlow.value = 1.04;
    pipeline.update(DT, 1, new THREE.Vector3());
    expect((pipeline as Any).sky.nebula.state().gain).toBeCloseTo(1.04, 6);
    load({ ...SYN, skyStyle: undefined });
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
    expect(load(SOLARIS).environmentIntensity).toBe(0.78);
    expect(floor()).toBe(3.6);
    expect(load(IRONVALE).environmentIntensity).toBe(1.5);
    expect(floor()).toBe(1.4);
    pipeline.dispose();
  });
});

// ───────────────────────────── the graph's shaders ─────────────────────────────

/** A renderer that is never initialised, stubbed just enough for the node builders. */
function stubRenderer(webgl: boolean): Any {
  const canvas = {
    style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {},
  };
  const renderer: Any = new THREE.WebGPURenderer({ canvas: canvas as Any, forceWebGL: webgl });
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => false;
  renderer.backend.compatibilityMode = false;
  renderer.backend.extensions = { has: () => false, get: () => null };
  renderer.backend.gl = { getParameter: () => 16 };
  renderer._bindings = { getSharedBindGroup: (g: Any) => g };
  renderer.backend.utils = renderer.backend.utils ?? {};
  renderer.backend.utils.getTextureSampleData = () => ({ samples: 1, primarySamples: 1, isMSAA: false });
  renderer.backend.utils.getPreferredCanvasFormat = () => 'bgra8unorm';
  const target = new THREE.RenderTarget(1280, 720, { samples: 0 });
  renderer.getRenderTarget = () => target;
  renderer.backend.device = { features: new Set(), limits: { maxUniformBufferBindingSize: 65536 } };
  renderer.backend.hasFeature = () => false;
  return renderer;
}

function buildLensPass(graph: PostGraph, webgl: boolean): { code: string; nodes: Any[]; problems: string[] } {
  const renderer = stubRenderer(webgl);
  const material = new THREE.NodeMaterial();
  material.fragmentNode = graph.lensPass.node;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  const problems: string[] = [];
  const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
  const spies = [vi.spyOn(console, 'error').mockImplementation(collect),
    vi.spyOn(console, 'warn').mockImplementation(collect)];
  try {
    const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
    const builder = new Builder(mesh, renderer);
    builder.scene = new THREE.Scene();
    builder.camera = new THREE.PerspectiveCamera();
    builder.material = material;
    builder.fogNode = null;
    builder.environmentNode = null;
    builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
    renderer._currentRenderContext = builder.renderContext;
    builder.build();
    return { code: builder.fragmentShader, nodes: Array.from(builder.nodes as Iterable<Any>), problems };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe('post graph', () => {
  function makeGraph(webgl: boolean, trip: PostTripUniforms | null, uniforms = new PostUniforms()): PostGraph {
    const features = featuresForQuality('high', !webgl);
    if (trip) features.trip = true;
    return createPostGraph({
      renderer: stubRenderer(webgl), passes: new ScenePassCache(), scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(), features, uniforms, lensTexture: new THREE.Texture(),
      noiseTexture: new THREE.DataTexture(new Uint8Array(4), 1, 1), beams: new VolumetricBeams(),
      trip: trip ?? undefined,
    });
  }

  /**
   * The lens shader as text that can be compared: identifiers renumbered in order of appearance, and the no-op
   * statements the pipeline's hooks leave behind (a value assigned to itself, a zero offset added) removed.
   */
  function canonical(code: string): string {
    const lines = code.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('//'))
      .map((line) => line.replace(/ \+ vec2(<f32>)?\( 0(\.0)?, 0(\.0)? \)/g, ''))
      .filter((line) => !/^([A-Za-z_]\w*) = \1;$/.test(line))
      .filter((line) => !/^([A-Za-z_]\w*) = \( \1 \);$/.test(line))
      .filter((line) => !/^(\w+) = \( \1 \+ vec2(<f32>)?\( 0(\.0)?, 0(\.0)? \) \);$/.test(line));
    const names = new Map<string, string>();
    return lines.join('\n').replace(/\b(nodeVar|nodeUniform|nodeVarying|NodeBuffer_|nodeAttribute)(\d+)(_sampler)?\b/g,
      (_all, kind: string, id: string, sampler: string | undefined) => {
        const key = kind + id;
        if (!names.has(key)) names.set(key, kind + names.size);
        return names.get(key)! + (sampler ?? '');
      });
  }

  const count = (code: string, pattern: RegExp): number => (code.match(pattern) ?? []).length;

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: with the trip flag, the lens shader is the other courses\' shader', (_name, webgl) => {
    const plain = makeGraph(webgl, null);
    const base = buildLensPass(plain, webgl);
    plain.dispose();
    const flagged = makeGraph(webgl, new PostTripUniforms());
    const trip = buildLensPass(flagged, webgl);
    flagged.dispose();
    expect(base.problems).toEqual([]);
    expect(trip.problems).toEqual([]);
    // no texture sample, loop, branch or uniform more: nothing is layered, folded, warped or graded
    for (const pattern of [/textureSample\w*\(/g, /\btexture(Lod|Grad)?\(/g, /\bfor \(/g, /\bif \(/g, /var<uniform>/g,
      /uniform\s+\w+\s+\w+;/g, /texture_2d/g]) {
      expect(count(trip.code, pattern), String(pattern)).toBe(count(base.code, pattern));
    }
    expect(canonical(trip.code)).toBe(canonical(base.code));
  });

  it('draws nothing over the screen: the screen-layer sources are gone', () => {
    for (const file of ['src/rendering/trip/RaceScreen.ts', 'src/rendering/trip/TripScreen.ts',
      'src/rendering/trip/dmt/screen.ts']) expect(existsSync(file), file).toBe(false);
  });

  it('idles the coarse blur pass on this course exactly as on the others', () => {
    const uniforms = new PostUniforms();
    // speed blur, fringe, whether the lens pass reads the coarse blur (and so whether it has to run)
    const frames = [[0, 0, false], [0.2, 0, true], [0, 0.002, true], [0.0002, 0.0002, false], [0, 0, false]] as const;
    for (const trip of [new PostTripUniforms(), null]) {
      const graph = makeGraph(false, trip, uniforms);
      const coarse = buildLensPass(graph, false).nodes.find((node) => node.isRTTNode && node.name === 'speedBlur');
      for (const [speedBlur, chroma, runs] of frames) {
        uniforms.speedBlur.value = speedBlur;
        uniforms.chroma.value = chroma;
        graph.prepare();
        expect(coarse.autoUpdate, `${trip ? 'trip' : 'plain'} ${speedBlur} ${chroma}`).toBe(runs);
      }
      graph.dispose();
    }
  });

  it('never idles it under a trip fringe that prepare() cannot see', () => {
    hook.ownFringe = true;
    try {
      const graph = makeGraph(false, new PostTripUniforms());
      const coarse = buildLensPass(graph, false).nodes.find((node) => node.isRTTNode && node.name === 'speedBlur');
      graph.prepare();
      expect(coarse.autoUpdate).toBe(true);
      graph.dispose();
    } finally {
      hook.ownFringe = false;
    }
  });
});
