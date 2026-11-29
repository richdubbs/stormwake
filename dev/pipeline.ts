/** Pipeline package harness. Parameters are documented in dev/pipeline.html. */
import * as THREE from 'three/webgpu';
import {
  emissive, float, Fn, fract, metalness, mrt, normalView, output, pass, renderOutput, roughness, select,
  uv, vec2, vec3, vec4,
} from 'three/tsl';
import { EventBus } from '../src/core/EventBus';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import type { PlayableTrackId, QualityPreset } from '../src/core/types';
import { createRendererPipeline } from '../src/rendering/RendererPipeline';
import { createSkyNoiseTexture } from '../src/rendering/SkyNoise';
import { buildIronvale, buildSolaris, type Stage } from './pipelineStage';

// other dev pages declare window.__ready too, so no global augmentation here
const harness = window as unknown as {
  __ready?: boolean;
  __report?: Record<string, unknown>;
  __pipeline?: unknown;
};

const q = new URLSearchParams(location.search);
const flag = (name: string) => q.get(name) === '1';
const num = (name: string, fallback: number) => (q.has(name) ? Number(q.get(name)) : fallback);

const trackId = (q.get('track') === 'ironvale' ? 'ironvale' : 'solaris') as PlayableTrackId;
const quality = (q.get('quality') ?? 'ultra') as QualityPreset;
const mode = flag('mrt') ? 'mrt' : flag('direct') ? 'direct' : 'full';
const freeze = flag('freeze');
const readyFrames = num('frames', 100);

const log = (...parts: unknown[]) =>
  console.log('[smoke]', ...parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))));

const bus = new EventBus();
let strikes = 0;
bus.on('lightning', () => strikes++);

const container = document.getElementById('app')!;
const hud = document.getElementById('hud')!;
if (q.get('hud') === '0') hud.style.display = 'none';

// simulate a browser without WebGPU so the real detection path is exercised
if (flag('nogpu')) Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });

const t0 = performance.now();
const pipeline = await createRendererPipeline(container, {
  quality, resolutionScale: num('res', 1), bus, forceWebGL: flag('webgl'),
});
harness.__pipeline = pipeline;
const renderer = pipeline.renderer;
const noise = createSkyNoiseTexture(256, 99);

const build = (id: PlayableTrackId): Stage => (id === 'solaris' ? buildSolaris(noise) : buildIronvale(noise));
const stage = build(trackId);
const environment = TRACK_BY_ID[trackId].environment;
// &empty=1 strips the scenery, so stats() shows the pipeline's own draw-call cost
if (flag('empty')) {
  for (const child of [...stage.scene.children]) child.removeFromParent();
}

const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.3, 7000);
const viewName = q.get('view') ?? 'chase';
const [eye, target, fov] = stage.views[viewName] ?? stage.views['chase']!;
camera.position.copy(eye);
camera.fov = flag('speed') ? Math.min(100, fov + 14) : fov;
camera.updateProjectionMatrix();
camera.lookAt(target);

// either order must work
if (flag('viewfirst')) pipeline.setView(stage.scene, camera);
pipeline.applyEnvironment(stage.scene, environment);
pipeline.setView(stage.scene, camera);

// diagnostic multipliers for isolating one term at a time: &gr=0 &bl=0 &haze=0 &ssr=0 &ao=0
{
  const tune = pipeline as unknown as {
    godrayBase: number;
    uniforms: Record<'bloomStrength' | 'ssrStrength' | 'aoStrength', { value: number }>;
    atmosphere: Record<'heightDensity' | 'glow', { value: number }> & { far: { value: number } };
  };
  tune.godrayBase *= num('gr', 1);
  tune.uniforms.bloomStrength.value *= num('bl', 1);
  tune.uniforms.ssrStrength.value *= num('ssr', 1);
  tune.uniforms.aoStrength.value *= num('ao', 1);
  tune.atmosphere.heightDensity.value *= num('haze', 1);
  tune.atmosphere.glow.value *= num('haze', 1);
  if (num('haze', 1) === 0) tune.atmosphere.far.value = 1e7;
}
if (flag('photo')) {
  pipeline.setPhoto({
    fov, roll: -0.04, depthOfField: true,
    focusDistance: eye.distanceTo(stage.boatPosition), aperture: num('aperture', 0.7), exposure: 1,
  });
}

let time = num('t', 3.2);
stage.update(time);
await pipeline.compile();
log('compiled in ms', Math.round(performance.now() - t0), 'backend', pipeline.isWebGPU ? 'webgpu' : 'webgl2');

// ── alternate render paths, used to prove the materials work without the post graph ──
let renderFrame: () => void = () => pipeline.render();
const internals = pipeline as unknown as {
  sky: { follow(p: THREE.Vector3): void };
  rig: { syncCascades(c: THREE.PerspectiveCamera): void } | null;
  lightning: { age: number; value: number; boltVisible: boolean };
  lens: { sim: { activeCount: number; sheet: number } };
};

if (mode === 'direct') {
  renderFrame = () => {
    internals.rig?.syncCascades(camera);
    internals.sky.follow(camera.position);
    renderer.info.reset();
    renderer.render(stage.scene, camera);
  };
} else if (mode === 'mrt') {
  // exactly the shared render contract
  const scenePass = pass(stage.scene, camera);
  scenePass.setMRT(mrt({ output, emissive, normal: normalView, metalrough: vec2(metalness, roughness) }));
  const beauty = scenePass.getTextureNode('output');
  const em = scenePass.getTextureNode('emissive');
  const nrm = scenePass.getTextureNode('normal');
  const mr = scenePass.getTextureNode('metalrough');
  const bare = new THREE.RenderPipeline(renderer);
  bare.outputColorTransform = false;
  bare.outputNode = Fn(() => {
    const st = uv();
    const main = renderOutput(beauty);
    const inner = vec2(fract(st.x.mul(3)), st.y.div(0.26)); // insets along the top
    const insetEmissive = renderOutput(vec4(em.sample(inner).rgb, 1));
    const insetNormal = vec4(nrm.sample(inner).rgb.mul(0.5).add(0.5), 1);
    const insetMR = vec4(vec3(mr.sample(inner).r, mr.sample(inner).g, float(0)), 1);
    const column = st.x.mul(3).floor();
    const inset = select(column.lessThan(1), insetEmissive, select(column.lessThan(2), insetNormal, insetMR));
    return select(st.y.lessThan(0.26), inset, main);
  })() as unknown as THREE.Node<'vec4'>;
  renderFrame = () => {
    internals.rig?.syncCascades(camera);
    internals.sky.follow(camera.position);
    renderer.info.reset();
    bare.render();
  };
}

// ── frame loop ──
let frame = 0;
let last = performance.now();
let lensClock = 0;
const focus = stage.boatPosition;

function holdFlash(): void {
  // aim the discharge into view and pin the envelope near its peak for the screenshot
  const forward = camera.getWorldDirection(new THREE.Vector3());
  pipeline.triggerLightning(1, Math.atan2(forward.x, forward.z) + num('boltaz', 0.22));
  internals.lightning.boltVisible = q.get('bolt') !== '0';
  internals.lightning.age = -1;
  internals.lightning.value = num('flashlevel', 0.9);
}

function step(dt: number): void {
  if (!freeze) time += dt;
  if (flag('speed')) pipeline.setSpeedEffects(1, 1);
  if (flag('lens')) {
    if (freeze) {
      if (frame === readyFrames - 62) pipeline.addLensWater(num('lensAmt', 0.5));
      if (frame === readyFrames - 24) pipeline.addLensWater(0.22);
    } else {
      lensClock -= dt;
      if (lensClock <= 0) {
        pipeline.addLensWater(0.45);
        lensClock = 2.4;
      }
    }
  }
  if (flag('drench') && frame === readyFrames - 14) pipeline.addLensWater(1);
  if (flag('flash') && frame === readyFrames - 4) holdFlash();
  stage.update(time);
  pipeline.update(dt, time, focus);
}

// &stress=1: an outside script (reviewer harness) pauses the page loop and drives the pipeline
let driven = false;
if (flag('stress')) {
  let cached: { stage: Stage; env: typeof environment }[] | null = null;
  Object.assign(window, {
    __stage: stage,
    __camera: camera,
    __pause: (on: boolean) => { driven = on; },
    __stages: () => {
      const otherId = trackId === 'solaris' ? 'ironvale' : 'solaris';
      cached ??= [
        { stage, env: environment },
        { stage: build(otherId), env: TRACK_BY_ID[otherId].environment },
      ];
      return cached;
    },
  });
}

function tick(): void {
  if (driven) {
    requestAnimationFrame(tick);
    return;
  }
  const now = performance.now();
  const dt = freeze ? 1 / 60 : Math.min(0.05, (now - last) / 1000);
  last = now;
  // the final frames hold still so screenshots catch a settled image
  const settled = freeze && frame > readyFrames;
  step(settled ? 0 : dt);
  renderFrame();
  frame++;
  if (frame % 20 === 0 && hud.style.display !== 'none') {
    const s = pipeline.stats();
    hud.textContent =
      `${trackId} · ${quality} · ${mode} · ${s.backend}\n` +
      `fps ${s.fps.toFixed(0)}  draws ${s.drawCalls}  tris ${(s.triangles / 1000).toFixed(0)}k  drops ${pipeline.lensDroplets}`;
  }
  if (frame === readyFrames + 2) void finish();
  requestAnimationFrame(tick);
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function captureCheck(): Promise<Record<string, number>> {
  const url = await pipeline.capture();
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 36;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, 64, 36);
  const data = g.getImageData(0, 0, 64, 36).data;
  let sum = 0;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    const l = data[i]! * 0.2126 + data[i + 1]! * 0.7152 + data[i + 2]! * 0.0722;
    sum += l;
    max = Math.max(max, l);
  }
  return { width: img.width, height: img.height, bytes: url.length, meanLuma: sum / (64 * 36), maxLuma: max };
}

const memory = () => {
  const m = renderer.info.memory;
  return {
    geometries: m.geometries, textures: m.textures, renderTargets: m.renderTargets, attributes: m.attributes,
    uniformBuffers: m.uniformBuffers, programs: m.programs, totalMB: +(m.total / 1048576).toFixed(1),
  };
};

/** Switch tracks, views and quality repeatedly; GPU object counts must stay flat. */
async function leakCheck(): Promise<Record<string, unknown>> {
  const other = build(trackId === 'solaris' ? 'ironvale' : 'solaris');
  const stages = [stage, other];
  const envs = [environment, TRACK_BY_ID[trackId === 'solaris' ? 'ironvale' : 'solaris'].environment];
  const samples: unknown[] = [];
  const cycles = num('cycles', 12);
  for (let i = 0; i < cycles; i++) {
    const k = (i + 1) % 2;
    const s = stages[k]!;
    pipeline.applyEnvironment(s.scene, envs[k]!);
    pipeline.setView(s.scene, camera);
    if (q.get('leakq') !== '0') {
      if (i % 4 === 1) pipeline.setQuality('medium');
      if (i % 4 === 3) pipeline.setQuality(quality);
    }
    // repeated calls with unchanged arguments must be harmless too
    pipeline.applyEnvironment(s.scene, envs[k]!);
    pipeline.setView(s.scene, camera);
    for (let f = 0; f < 4; f++) {
      await nextFrame();
      s.update(time);
      pipeline.update(1 / 60, time, s.boatPosition);
      pipeline.render();
    }
    samples.push({ i, quality: pipeline.quality, ...memory() });
  }
  return { samples };
}

async function bench(): Promise<Record<string, number>> {
  const frames: number[] = [];
  let previous = performance.now();
  for (let i = 0; i < 150; i++) {
    await nextFrame();
    const now = performance.now();
    frames.push(now - previous);
    previous = now;
  }
  frames.sort((a, b) => a - b);
  return {
    medianMs: +frames[75]!.toFixed(2), p95Ms: +frames[142]!.toFixed(2),
  };
}

async function finish(): Promise<void> {
  const report: Record<string, unknown> = {
    backend: pipeline.isWebGPU ? 'webgpu' : 'webgl2',
    mode, quality, track: trackId,
    features: pipeline.features,
    stats: pipeline.stats(),
    memory: memory(),
    lensDroplets: pipeline.lensDroplets,
    flash: pipeline.flash(),
    lightningEvents: strikes,
  };
  if (flag('capture')) report['capture'] = await captureCheck();
  if (flag('bench')) report['bench'] = await bench();
  if (flag('leak')) report['leak'] = await leakCheck();
  if (flag('dispose')) {
    const before = memory();
    pipeline.dispose();
    report['dispose'] = { before, after: memory(), canvasRemoved: !container.querySelector('canvas') };
    renderFrame = () => {};
  }
  harness.__report = report;
  harness.__ready = true;
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  pipeline.resize(innerWidth, innerHeight);
});

requestAnimationFrame(tick);
