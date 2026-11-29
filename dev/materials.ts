/*
 * Materials preview. URL parameters:
 *   view=swatch|swatchA..D|cliff|cliffNear|waterline|quay|industrial|moss|cliffWide|
 *        seabed|mosaicTop|underwater|shelf|instances|instancesNear|batched|atlas
 *   quality=ultra|high|medium|low   mrt=1 (render through the shared MRT scene pass)
 *   buffer=normal|emissive|metalrough|ao (with mrt=1)   t=<frozen time, s>   storm=1
 *   atlas: set=<name>[,<name>] channel=albedo|rough|normal|ao|metal  tiles=<n>
 *   webgl=1 (force the WebGL2 backend)   shaders=1 (report shader sizes)   timing=1 (pipeline log)
 *   dry=1 (disable water effects, for A/B)   lifecycle=1 (bake + dispose a second library, report leaks)
 *   view=wall: kinds=<a,b,..> yaw=<deg> wy=<water height> offset=x,y,z pw=<panel m> h=<height m>
 *   csm=1 (3-cascade CSM, fade on)   spots=<n> (shadowed spot lights): sampler budget check with shaders=1
 *   busy=1 (render a loading screen during the bake)   seams=1 (read maps back, check wrap edges)
 */
import * as THREE from 'three/webgpu';
import {
  emissive, metalness, mrt, normalView, output, pass, roughness, texture, uv, vec2, vec3, vec4, float, int,
} from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { createForgeMaterialLibrary, type ForgeMaterialLibrary } from '../src/rendering/ProceduralPBRForge';
import {
  SET_NAMES, UTILITY_LAYERS, estimateTextureBytes, utilitySizeFor, type SetName,
} from '../src/rendering/forge/sets';
import type { QualityPreset } from '../src/core/types';
import { cliffScene, instanceScene, seabedScene, swatchScene, wallScene, type DevScene } from './materials-scenes';
import type { MaterialKind } from '../src/core/contracts';

const params = new URLSearchParams(location.search);
const view = params.get('view') ?? 'swatch';
const quality = (params.get('quality') ?? 'high') as QualityPreset;
const useMrt = params.get('mrt') === '1';
const buffer = params.get('buffer');
const frozen = params.has('t') ? Number(params.get('t')) : null;
const storm = params.get('storm') === '1';
const w = window as unknown as { __ready?: boolean; __stats?: unknown; __lib?: ForgeMaterialLibrary };

const shaderStats: { label: string; chars: number; samples: number; textures: number; samplers: number }[] = [];
const pipelineLog: string[] = [];
if (params.get('timing') === '1' && typeof GPUDevice !== 'undefined') {
  const proto = GPUDevice.prototype;
  const originalAsync = proto.createRenderPipelineAsync;
  proto.createRenderPipelineAsync = async function (d: GPURenderPipelineDescriptor) {
    // three reuses its descriptor objects, so read the label before awaiting.
    const name = (d.fragment?.module.label || d.label || '').replace('fragment_', '');
    const a = performance.now();
    const r = await originalAsync.call(this, d);
    pipelineLog.push(`${name} issued@${a.toFixed(0)} done@${performance.now().toFixed(0)} took ${(performance.now() - a).toFixed(0)}`);
    return r;
  };
}
if (params.get('shaders') === '1' && typeof GPUDevice !== 'undefined') {
  const proto = GPUDevice.prototype;
  const original = proto.createShaderModule;
  proto.createShaderModule = function (d: GPUShaderModuleDescriptor) {
    if (d.label?.startsWith('fragment')) {
      shaderStats.push({
        label: d.label, chars: d.code.length, samples: (d.code.match(/textureSample[A-Za-z]*\(/g) ?? []).length,
        textures: (d.code.match(/var\s+\w+\s*:\s*texture_(?!storage)/g) ?? []).length,
        samplers: (d.code.match(/var\s+\w+\s*:\s*sampler/g) ?? []).length,
      });
      const dump = params.get('dump');
      if (dump && d.label.endsWith(dump)) (window as unknown as { __wgsl?: string }).__wgsl = d.code;
    }
    return original.call(this, d);
  };
}

async function main(): Promise<void> {
  const renderer = new THREE.WebGPURenderer({ antialias: !useMrt, forceWebGL: params.get('webgl') === '1' });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = Number(params.get('exposure') ?? (storm ? 1.1 : 0.68));
  renderer.shadowMap.enabled = true;
  document.body.appendChild(renderer.domElement);
  await renderer.init();

  // ?timing=1 also measures how long compileAsync spends waiting on animation frames.
  const yields = { count: 0, waitMs: 0 };
  const nativeRaf = window.requestAnimationFrame.bind(window);
  if (params.get('timing') === '1') {
    window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      const a = performance.now();
      return nativeRaf((t) => {
        yields.count++;
        yields.waitMs += performance.now() - a;
        cb(t);
      });
    };
  }
  // ?busy=1 renders an animated "loading screen" on the same renderer while the bake is in flight.
  const busy = params.get('busy') === '1' ? loadingScreen(renderer) : null;
  const tCreate = performance.now();
  const lib = createForgeMaterialLibrary(renderer, quality);
  const tSync = performance.now() - tCreate;
  await lib.ready;
  const readyMs = performance.now() - tCreate;
  const targetRestored = renderer.getRenderTarget() === null && renderer.getMRT() === null;
  const busyFrames = busy?.stop();
  w.__lib = lib;
  const backend = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';

  const stats: Record<string, unknown> = {
    backend, quality, view, mrt: useMrt,
    createSyncMs: +tSync.toFixed(1),
    readyMs: +readyMs.toFixed(1),
    forge: lib.timings && Object.fromEntries(Object.entries(lib.timings).map(([k, v]) => [k, +v.toFixed(1)])),
    textureMB: +(estimateTextureBytes(quality) / 1048576).toFixed(1),
    createdAt: +tCreate.toFixed(0),
    busyFrames,
    targetRestored,
  };
  if (pipelineLog.length) stats.pipelines = [...pipelineLog];
  if (params.get('timing') === '1') stats.rafDuringBake = { count: yields.count, waitMs: +yields.waitMs.toFixed(0) };
  w.__stats = stats;
  const hud = document.getElementById('hud')!;
  const nav = document.getElementById('nav')!;
  for (const v of ['swatch', 'cliff', 'waterline', 'industrial', 'seabed', 'underwater', 'instances', 'atlas']) {
    const a = document.createElement('a');
    const q = new URLSearchParams(params);
    q.set('view', v);
    a.href = `?${q}`;
    a.textContent = v;
    nav.appendChild(a);
  }
  const hudText = `forge ${backend} ${quality}  ready ${readyMs.toFixed(0)} ms${useMrt ? '  [MRT pass]' : ''}${buffer ? `  buffer=${buffer}` : ''}`;

  if (params.get('seams') === '1') stats.seams = await seamCheck(renderer, lib);
  if (params.get('luminance') === '1') stats.luminance = await luminanceCheck(renderer, lib);

  if (view === 'atlas') {
    renderAtlas(renderer, lib);
    hud.textContent = `${hudText}\natlas channel=${params.get('channel') ?? 'albedo'}`;
    await new Promise((r) => setTimeout(r, 400));
    w.__ready = true;
    return;
  }

  // ── Lighting: Solaris-like late afternoon (or Ironvale storm). ──
  const scene = new THREE.Scene();
  const elevation = THREE.MathUtils.degToRad(storm ? 14 : 34);
  const rigYaw = Number(params.get('yaw') ?? 0);
  const azimuth = THREE.MathUtils.degToRad(Number(params.get('az') ?? 32) + rigYaw);
  const sunDir = new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
  const sky = new SkyMesh();
  sky.scale.setScalar(4500);
  sky.turbidity.value = 3.2;
  sky.rayleigh.value = 1.65;
  sky.mieCoefficient.value = 0.004;
  sky.mieDirectionalG.value = 0.82;
  sky.sunPosition.value.copy(sunDir);
  sky.cloudCoverage.value = 0;
  const pmrem = new THREE.PMREMGenerator(renderer);
  if (storm) {
    scene.background = new THREE.Color(0x1a2433);
    const dome = new THREE.Scene();
    dome.background = new THREE.Color(0x4a6585);
    scene.environment = pmrem.fromScene(dome).texture;
    scene.environmentIntensity = 0.8;
  } else {
    sky.showSunDisc.value = 0; // the directional light is the sun; no double specular in the probe
    const envScene = new THREE.Scene();
    envScene.add(sky);
    scene.environment = pmrem.fromScene(envScene, 0, 1, 10000).texture;
    scene.environmentIntensity = Number(params.get('env') ?? 0.24);
    envScene.remove(sky);
    sky.showSunDisc.value = 1;
    scene.add(sky);
  }
  const sun = new THREE.DirectionalLight(storm ? 0x8fa6c8 : 0xfff0d4, storm ? 1.1 : 4.2);
  sun.position.copy(sunDir).multiplyScalar(120);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -55;
  sun.shadow.camera.right = sun.shadow.camera.top = 55;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 320;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);
  if (params.get('csm') === '1') {
    sun.shadow.mapSize.set(1024, 1024);
    const csm = new CSMShadowNode(sun, { cascades: 3, maxFar: 550, mode: 'custom', customSplitsCallback: (_n: number, _near: number, _far: number, target: number[]) => target.push(35 / 550, 140 / 550, 1) });
    csm.fade = true; // as in the pipeline package's SkySunRig
    (sun.shadow as unknown as { shadowNode: unknown }).shadowNode = csm;
  }
  for (let i = 0; i < Number(params.get('spots') ?? 0); i++) {
    const spot = new THREE.SpotLight(0xff9b26, 900, 90, 0.7, 0.5, 2);
    spot.position.set(-30 + i * 22, 18, 14);
    spot.target.position.set(-30 + i * 22, 0, -4);
    spot.castShadow = true;
    spot.shadow.mapSize.set(512, 512);
    scene.add(spot, spot.target);
  }

  const family = view.startsWith('wall') ? 'wall' : view.startsWith('swatch') ? 'swatch'
    : ['cliff', 'cliffNear', 'waterline', 'quay', 'industrial', 'moss', 'cliffWide'].includes(view) ? 'cliff'
      : ['instances', 'instancesNear', 'batched'].includes(view) ? 'instances' : 'seabed';
  const waterY = Number(params.get('wy') ?? 0);
  const offset = (params.get('offset')?.split(',').map(Number) ?? [0, 0, 0]) as [number, number, number];
  const dev: DevScene = family === 'wall'
    ? wallScene(lib, {
      yawDeg: rigYaw, waterY, offset,
      kinds: (params.get('kinds')?.split(',') ?? ['limestone', 'mossRock', 'darkConcrete', 'paintedSteel']) as MaterialKind[],
      panelWidth: Number(params.get('pw') ?? 12), height: Number(params.get('h') ?? 17),
    })
    : family === 'swatch' ? swatchScene(lib) : family === 'cliff' ? cliffScene(lib)
      : family === 'instances' ? instanceScene(lib) : seabedScene(lib);
  scene.add(dev.group);
  const spec = dev.views[view] ?? Object.values(dev.views)[0];
  if (family === 'wall') {
    sun.target.position.set(...spec.target);
    sun.position.copy(sunDir).multiplyScalar(160).add(sun.target.position);
    scene.add(sun.target);
  }
  const camera = new THREE.PerspectiveCamera(spec.fov ?? 50, innerWidth / innerHeight, 0.2, 6000);
  camera.position.set(...spec.position);
  const target = new THREE.Vector3(...spec.target);
  camera.lookAt(target);
  if (params.has('cam')) {
    const c = params.get('cam')!.split(',').map(Number);
    camera.position.set(c[0], c[1], c[2]);
    target.set(c[3], c[4], c[5]);
    camera.lookAt(target);
  }
  orbit(camera, target, renderer.domElement);

  lib.setCaustics(Number(params.get('caustics') ?? 1), 14);

  let post: THREE.RenderPipeline | null = null;
  if (useMrt) {
    // The shared render contract of the final game.
    const scenePass = pass(scene, camera);
    scenePass.setMRT(mrt({ output, emissive, normal: normalView, metalrough: vec2(metalness, roughness) }));
    post = new THREE.RenderPipeline(renderer);
    const colour = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const normals = scenePass.getTextureNode('normal');
    if (buffer === 'normal') post.outputNode = vec4(normals.rgb.mul(0.5).add(0.5), 1);
    else if (buffer === 'emissive') post.outputNode = vec4(scenePass.getTextureNode('emissive').rgb, 1);
    else if (buffer === 'metalrough') post.outputNode = vec4(scenePass.getTextureNode('metalrough').xy, 0, 1);
    else {
      const gtao = ao(depth, normals, camera);
      gtao.resolutionScale = 0.5;
      gtao.radius.value = 0.5;
      const occlusion = gtao.getTextureNode().r;
      if (buffer === 'ao') post.outputNode = vec4(vec3(occlusion), 1);
      else {
        const glow = bloom(scenePass.getTextureNode('emissive'), 0.5, 0.5, 0.0);
        post.outputNode = vec4(colour.rgb.mul(occlusion).add(glow.rgb), 1);
      }
    }
    if (buffer && buffer !== 'ao') {
      renderer.toneMapping = THREE.NoToneMapping;
    }
  }

  const labelEls = dev.labels.map((l) => {
    const el = document.createElement('div');
    el.className = 'label';
    el.textContent = l.text;
    document.body.appendChild(el);
    return { el, at: l.at };
  });
  const projected = new THREE.Vector3();
  const placeLabels = () => {
    for (const { el, at } of labelEls) {
      projected.copy(at).project(camera);
      el.style.left = `${((projected.x + 1) / 2) * innerWidth}px`;
      el.style.top = `${((1 - projected.y) / 2) * innerHeight}px`;
      el.style.display = projected.z < 1 ? '' : 'none';
    }
  };

  let frame = 0;
  const start = performance.now();
  const draw = () => {
    const t = frozen ?? (performance.now() - start) / 1000 + 2;
    lib.update(t, sunDir);
    dev.animate?.(t);
    placeLabels();
    if (post) post.render();
    else renderer.render(scene, camera);
  };

  // Twice: the first pass may create three's own lazily-built globals (e.g. the BRDF lookup table).
  if (params.get('lifecycle') === '1') stats.lifecycle = [await lifecycleCheck(renderer), await lifecycleCheck(renderer)];

  const tCompile = performance.now();
  await renderer.compileAsync(scene, camera);
  stats.sceneCompileMs = +(performance.now() - tCompile).toFixed(1);

  renderer.setAnimationLoop(() => {
    draw();
    frame++;
    if (frame === 12) {
      stats.drawCalls = renderer.info.render.drawCalls;
      stats.triangles = renderer.info.render.triangles;
      stats.gpuTextures = renderer.info.memory.textures;
      if (shaderStats.length) stats.shaders = shaderStats.filter((s) => s.samples > 0);
      hud.textContent = `${hudText}\nbake: compile ${lib.timings?.compileMs.toFixed(0)} ms, submit ${lib.timings?.submitMs.toFixed(0)} ms, gpu ${lib.timings?.gpuDrainMs.toFixed(0)} ms   textures ${stats.textureMB} MB`;
      w.__ready = true;
    }
  });
}

/**
 * Creates, uses and disposes extra libraries and reports GPU texture counts, including a dispose()
 * that arrives while the bake is still running.
 */
async function lifecycleCheck(renderer: THREE.WebGPURenderer): Promise<Record<string, unknown>> {
  const before = renderer.info.memory.textures;
  const lib = createForgeMaterialLibrary(renderer, 'low');
  await lib.ready;
  const scene = new THREE.Scene();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.setAttribute('aWaterY', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count), 1));
  scene.add(new THREE.Mesh(geometry, lib.terrain('mossRock')), new THREE.Mesh(geometry, lib.surface('hazard')));
  scene.add(new THREE.Mesh(geometry, lib.emissive('#ff9b26', 3)), new THREE.DirectionalLight(0xffffff, 2));
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
  camera.position.set(0, 0, 4);
  const target = new THREE.RenderTarget(64, 64);
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  const during = renderer.info.memory.textures;
  lib.dispose();
  lib.dispose(); // must be idempotent
  target.dispose();
  geometry.dispose();
  const after = renderer.info.memory.textures;
  let threwAfterDispose = false;
  try {
    lib.surface('marble');
  } catch {
    threwAfterDispose = true;
  }
  const early = createForgeMaterialLibrary(renderer, 'low');
  early.dispose();
  await early.ready;
  return { before, during, after, afterEarlyDispose: renderer.info.memory.textures, threwAfterDispose };
}

function loadingScreen(renderer: THREE.WebGPURenderer): { stop(): number } {
  const scene = new THREE.Scene();
  const material = new THREE.MeshStandardNodeMaterial({ color: 0x00d4c8 });
  const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.8, 0.25, 96, 16), material);
  scene.add(knot, new THREE.HemisphereLight(0xffffff, 0x223344, 3));
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 20);
  camera.position.z = 4;
  const own = new THREE.RenderTarget(256, 256);
  let frames = 0;
  let live = true;
  const tick = () => {
    if (!live) return;
    knot.rotation.y += 0.05;
    // Alternate between the canvas and a private target: both disturb renderer state.
    renderer.setRenderTarget(frames % 2 ? own : null);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    frames++;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return {
    stop() {
      live = false;
      own.dispose();
      return frames;
    },
  };
}

/** Minimal drag-to-orbit, wheel-to-zoom (the OrbitControls addon pulls in a second copy of three). */
function orbit(camera: THREE.PerspectiveCamera, target: THREE.Vector3, dom: HTMLElement): void {
  const offset = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
  const apply = () => {
    camera.position.setFromSpherical(offset).add(target);
    camera.lookAt(target);
  };
  let dragging = false;
  dom.addEventListener('pointerdown', () => (dragging = true));
  addEventListener('pointerup', () => (dragging = false));
  addEventListener('pointermove', (e) => {
    if (!dragging) return;
    offset.theta -= e.movementX * 0.005;
    offset.phi = THREE.MathUtils.clamp(offset.phi - e.movementY * 0.005, 0.08, 3.0);
    apply();
  });
  dom.addEventListener('wheel', (e) => {
    offset.radius *= Math.exp(e.deltaY * 0.001);
    apply();
  });
}

/**
 * Reads every baked map back and compares the texel step across each wrap edge with every interior
 * step. A visible seam would stand far above the interior's 99th percentile (ratio > 1).
 */
async function seamCheck(renderer: THREE.WebGPURenderer, lib: ForgeMaterialLibrary): Promise<Record<string, unknown>> {
  let worst = 0;
  let worstAt = '';
  let worstVsMax = 0;
  let worstVsMaxAt = '';
  let liftSteps: number[] = [];
  const perSet: Record<string, number> = {};
  const utilitySize = utilitySizeFor(lib.quality);
  const utilityTarget = (lib.utilityTexture as THREE.Texture & { renderTarget: THREE.RenderTarget }).renderTarget;
  const maps = [
    ...SET_NAMES.flatMap((name) => {
      const { target, size } = lib.textureSet(name);
      return [0, 1].map((index) => ({ name: name as string, label: index === 0 ? 'albedo' : 'packed', target, size, index, layer: 0 }));
    }),
    ...Object.entries(UTILITY_LAYERS).map(([name, layer]) => ({
      name: `utility:${name}`, label: 'layer', target: utilityTarget, size: utilitySize, index: 0, layer,
    })),
  ];
  for (const { name, label, target, size, index, layer } of maps) {
    let setWorst = perSet[name] ?? 0;
    {
      const px = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, size, size, index, layer)) as Uint8Array;
      for (const axis of ['x', 'y'] as const) {
        // Mean absolute step (all four channels) between line i-1 and line i; line 0 is the wrap edge.
        const steps = new Float64Array(size);
        for (let i = 0; i < size; i++) {
          const j = (i + size - 1) % size;
          let sum = 0;
          for (let k = 0; k < size; k++) {
            const a = (axis === 'x' ? k * size + i : i * size + k) * 4;
            const b = (axis === 'x' ? k * size + j : j * size + k) * 4;
            for (let c = 0; c < 4; c++) sum += Math.abs(px[a + c] - px[b + c]);
          }
          steps[i] = sum / (size * 4);
        }
        const interior = Array.from(steps.subarray(1)).sort((a, b) => a - b);
        const p99 = interior[Math.floor(interior.length * 0.99)];
        // A floor of one 8-bit level keeps flat channels from producing meaningless ratios.
        const ratio = steps[0] / Math.max(p99, 1);
        const sharpest = steps[0] / Math.max(interior[interior.length - 1], 1);
        if (sharpest > worstVsMax) {
          worstVsMax = sharpest;
          worstVsMaxAt = `${name} ${label} ${axis}`;
        }
        if (name === 'concrete' && index === 1 && axis === 'y') {
          // The four formwork lift seams: the wrap edge must match the three interior ones.
          liftSteps = [0, 1, 2, 3].map((q) => +steps[(q * size) / 4].toFixed(2));
        }
        setWorst = Math.max(setWorst, ratio);
        if (ratio > worst) {
          worst = ratio;
          worstAt = `${name} ${label} ${axis}`;
        }
      }
    }
    perSet[name] = +setWorst.toFixed(2);
  }
  return {
    worstRatio: +worst.toFixed(3), worstAt,
    worstVsSharpestInterior: +worstVsMax.toFixed(3), worstVsSharpestInteriorAt: worstVsMaxAt,
    concreteLiftSeamSteps: liftSteps, perSet,
  };
}

/** Mean linear luminance of every baked albedo (the values recorded in forge/sets.ts). */
async function luminanceCheck(renderer: THREE.WebGPURenderer, lib: ForgeMaterialLibrary): Promise<Record<string, number>> {
  const linear = Float64Array.from({ length: 256 }, (_, i) => {
    const v = i / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  const out: Record<string, number> = {};
  for (const name of SET_NAMES) {
    const { target, size } = lib.textureSet(name);
    const px = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, size, size, 0)) as Uint8Array;
    let sum = 0;
    for (let i = 0; i < size * size * 4; i += 4) {
      sum += 0.2126 * linear[px[i]] + 0.7152 * linear[px[i + 1]] + 0.0722 * linear[px[i + 2]];
    }
    out[name] = +(sum / (size * size)).toFixed(3);
  }
  return out;
}

/** Draws baked textures straight to the screen, each repeated to expose seams. */
function renderAtlas(renderer: THREE.WebGPURenderer, lib: ForgeMaterialLibrary): void {
  renderer.toneMapping = THREE.NoToneMapping;
  const wanted = (params.get('set')?.split(',') ?? [...SET_NAMES, ...Object.keys(UTILITY_LAYERS)]) as string[];
  const channel = params.get('channel') ?? 'albedo';
  const tiles = Number(params.get('tiles') ?? (wanted.length > 2 ? 1 : 2));
  const colsN = wanted.length === 1 ? 1 : wanted.length === 2 ? 2 : 5;
  const rowsN = Math.ceil(wanted.length / colsN);
  const cell = Math.floor(Math.min(innerWidth / colsN, innerHeight / rowsN));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, innerWidth, innerHeight, 0, -1, 1);
  const x0 = (innerWidth - cell * colsN) / 2;
  const y0 = (innerHeight - cell * rowsN) / 2;
  wanted.forEach((name, i) => {
    const layer = (UTILITY_LAYERS as Record<string, number | undefined>)[name];
    let colour: unknown;
    let sizeLabel: number;
    if (layer === undefined) {
      const set = lib.textureSet(name as SetName);
      const a = texture(set.albedo, uv().mul(tiles));
      const b = texture(set.packed, uv().mul(tiles));
      colour = channel === 'albedo' ? a.rgb
        : channel === 'rough' ? vec3(a.a)
          : channel === 'normal' ? vec3(b.rg, float(1))
            : channel === 'ao' ? vec3(b.b)
              : channel === 'metal' ? vec3(b.a) : b.rgb;
      sizeLabel = set.size;
    } else {
      colour = texture(lib.utilityTexture, uv().mul(tiles)).depth(int(layer)).rgb;
      sizeLabel = utilitySizeFor(lib.quality);
    }
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = vec4(colour as THREE.Node<'vec3'>, 1);
    const size = cell - (wanted.length > 2 ? 4 : 8);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
    plane.position.set(x0 + (i % colsN) * cell + cell / 2, innerHeight - (y0 + Math.floor(i / colsN) * cell + cell / 2), 0);
    scene.add(plane);
    if (wanted.length > 1) {
      const el = document.createElement('div');
      el.className = 'label';
      el.textContent = `${name} ${sizeLabel}`;
      el.style.left = `${plane.position.x}px`;
      el.style.top = `${innerHeight - plane.position.y - size / 2 + 2}px`;
      document.body.appendChild(el);
    }
  });
  renderer.render(scene, camera);
  renderer.setAnimationLoop(() => renderer.render(scene, camera));
}

main().catch((e) => {
  console.error(String((e as Error).stack || e));
  document.getElementById('hud')!.textContent = String(e);
});
