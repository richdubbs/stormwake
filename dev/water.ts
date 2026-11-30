/**
 * Water test bench.
 *
 *   /dev/water.html?track=solaris|ironvale&view=calm|storm|wake|wakehigh|waterfall|horizon|seam|
 *                   event|refract|spillway&quality=ultra|high|medium|low
 *   mrt=1        render through pass() + MRT (spec contract) with bloom on top
 *   mrt=2        the same with the pipeline's blended MRT layout plus three's SSR
 *   show=normal|metalrough|emissive   view an MRT attachment (mrt=1 or 2)
 *   debug=1..6   water shading term: foam, fresnel, body, reflection, normal, refraction
 *   bed=0        no seabed or cliffs (judges the ribbon / horizon seam on its own)
 *   flash=0.8    hold a lightning flash (setFlash)
 *   t=12         seconds simulated before the first frame        freeze=1  stop the clock after it
 *   ui=1         stats panel     reservoir=1  lift the plateau to +72 m     fog=scene  scene fog
 *   stress=3000  hammer the SWE for N frames and report stability
 *   verify=0     skip the GPU/CPU height verification
 *   webgl=1      force the WebGL2 fallback (water builds its compute-free low path)
 *
 * Keys: R ring, B bore, I splash impulse, 1-8 views.
 */
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { createTrackSample, type QualityPreset, type WaveEventSpec } from '../src/core/types';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';
import { verifyMacroHeights, type HeightVerification } from '../src/water/WaterDiagnostics';
import { createWaterSystem } from '../src/water/WaterSystem';
import { SWE_GEOMETRY_GAIN } from '../src/water/MasterWaterShader';
import { sunDirectionFromSpec } from '../src/water/WaterTextures';
import {
  DevFleet, VIEWS, createDevLayout, createDevSky, createDevTerrain, placeViewCamera,
} from './water-scene';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T = TSL as any;

const params = new URLSearchParams(location.search);
const trackId = params.get('track') === 'ironvale' ? 'ironvale' : 'solaris';
const quality = (params.get('quality') ?? 'high') as QualityPreset;
const mrtMode = Number(params.get('mrt') ?? 0);
const showBuffer = params.get('show');
const preroll = Number(params.get('t') ?? 9);
const freeze = params.get('freeze') === '1';
const showUi = params.get('ui') === '1';
const reservoir = params.get('reservoir') === '1';
const stressFrames = Number(params.get('stress') ?? 0);
const verify = params.get('verify') !== '0' && params.get('webgl') !== '1';
const sceneFog = params.get('fog') === 'scene';

declare global {
  interface Window {
    __ready?: boolean;
    __stats: Record<string, unknown>;
  }
}
window.__ready = false;
window.__stats = {};

const viewName = params.get('view') ?? 'calm';

async function main(): Promise<void> {
  const entry = TRACK_BY_ID[trackId];
  const env = entry.environment;
  const layout = createDevLayout({ reservoir });
  const spline = new TrackSpline(layout.branches);
  const field = new WaterField(spline, entry.waves);

  const forceWebGL = params.get('webgl') === '1';
  const renderer = new THREE.WebGPURenderer({
    antialias: false, powerPreference: 'high-performance', forceWebGL,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = env.exposure * (env.storm ? 1.15 : 1);
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  if (!forceWebGL && !(renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
    console.error('water dev page: WebGPU backend unavailable');
  }

  const scene = new THREE.Scene();
  const sky = createDevSky(env);
  scene.background = sky;
  scene.environment = sky;
  scene.environmentIntensity = env.storm ? 1.1 : 0.85;
  const sunDirection = sunDirectionFromSpec(env);
  const sun = new THREE.DirectionalLight(env.sunColor, env.sunIntensity * 0.75);
  sun.position.copy(sunDirection).multiplyScalar(200);
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(env.ambientColor, '#2c2418', env.ambientIntensity * 0.5));
  if (sceneFog) scene.fog = new THREE.Fog(env.fogColor, env.fogNear, env.fogFar);
  // bed=0 removes the stand-in seabed and cliffs, to judge the ribbon / horizon seam by itself.
  if (params.get('bed') !== '0') scene.add(createDevTerrain(spline, layout, env.storm));
  // bg=magenta makes any gap in the water surface impossible to miss.
  if (params.get('bg') === 'magenta') scene.background = new THREE.Color(1, 0, 1);

  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, 14000);

  const t0 = performance.now();
  let water = createWaterSystem({
    renderer, quality, spline, field, optics: entry.optics, environment: env,
  });
  await water.init();
  const initMs = performance.now() - t0;
  water.setSun(sunDirection, new THREE.Color(env.sunColor), env.sunIntensity);
  water.uniforms.debugView.value = Number(params.get('debug') ?? 0);
  const flash = Number(params.get('flash') ?? 0);
  water.setFlash(flash);
  if (flash > 0) renderer.toneMappingExposure *= 1 + flash * 0.25;
  water.setEnvironmentMap(sky);
  scene.add(water.group);

  let viewKey = VIEWS[viewName] ? viewName : 'calm';
  let view = VIEWS[viewKey]!;
  const focusS = Number(params.get('s') ?? view.focusS);
  const fleet = new DevFleet(spline, field, focusS, preroll);
  for (const v of fleet.visuals) scene.add(v);

  const placeCamera = (): void => placeViewCamera(camera, view, spline, fleet.boats[0]!);

  // ── Events and splashes ──────────────────────────────────────────────
  const ahead = createTrackSample();
  const spawnRing = (now: number, distance = 42): void => {
    const s = fleet.s0(0) + distance;
    spline.sampleAt(0, s, -4, ahead);
    const x = ahead.cx + ahead.rx * -4;
    const z = ahead.cz + ahead.rz * -4;
    const spec: WaveEventSpec = {
      shape: 'ring', x, z, baseY: ahead.y, dirX: 0, dirZ: 0, speed: 17, amplitude: 3.4,
      width: 3.6, halfSpan: 120, duration: 7, delay: 0,
    };
    field.addEvent(spec, now);
    water.addImpulse(x, z, 9, 1.1);
  };
  const spawnBore = (now: number, distance = 95): void => {
    const s = fleet.s0(0) + distance;
    spline.sampleAt(0, s, 0, ahead);
    field.addEvent({
      shape: 'bore', x: ahead.cx, z: ahead.cz, baseY: ahead.y, dirX: -ahead.tx, dirZ: -ahead.tz,
      speed: 15, amplitude: 2.4, width: 2.8, halfSpan: 34, duration: 9, delay: 0,
    }, now);
  };
  let nextSplash = 1.3;
  let splashIndex = 0;
  const splashes = (now: number): void => {
    if (now < nextSplash) return;
    nextSplash = now + 1.35;
    const boat = fleet.boats[1 + (splashIndex++ % (fleet.boats.length - 1))]!;
    water.addImpulse(boat.position.x, boat.position.z, 3.4, 0.75);
  };

  const focus = new THREE.Vector3();
  let simTime = 0;
  const advance = (dt: number): void => {
    simTime += dt;
    fleet.step(dt);
    simTime = fleet.time;
    splashes(simTime);
    focus.copy(fleet.boats[0]!.position);
  };

  // ── Pipeline: direct, or the shared MRT contract ─────────────────────
  let renderFrame: () => void = () => renderer.render(scene, camera);
  if (mrtMode > 0) {
    const scenePass = T.pass(scene, camera);
    if (mrtMode === 1) {
      scenePass.setMRT(T.mrt({
        output: T.output, emissive: T.emissive, normal: T.normalView,
        metalrough: T.vec2(T.metalness, T.roughness),
      }));
    } else {
      const node = T.mrt({
        output: T.output,
        emissive: T.vec4(T.emissive, T.output.a),
        normal: T.vec4(T.normalView, T.output.a),
        metalrough: T.vec4(T.metalness, T.roughness, 0, T.output.a),
      });
      for (const name of ['emissive', 'normal', 'metalrough']) {
        node.setBlendMode(name, new THREE.BlendMode(THREE.MaterialBlending));
      }
      scenePass.setMRT(node);
    }
    const colour = scenePass.getTextureNode('output');
    const emissiveNode = scenePass.getTextureNode('emissive');
    const normalNode = scenePass.getTextureNode('normal');
    const mrNode = scenePass.getTextureNode('metalrough');
    const depthNode = scenePass.getTextureNode('depth');
    const pipeline = new THREE.RenderPipeline(renderer);
    let composite = colour;
    if (mrtMode === 2) {
      const reflection = ssr(colour, depthNode, normalNode, {
        metalnessNode: mrNode.r, roughnessNode: mrNode.g, camera,
      }) as unknown as { maxDistance: { value: number }; thickness: { value: number }; getTextureNode(): unknown };
      reflection.maxDistance.value = 40;
      reflection.thickness.value = 1;
      const hit = reflection.getTextureNode() as { rgb: unknown };
      composite = T.vec4(colour.rgb.add(hit.rgb), 1);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const glow = (bloom as any)(emissiveNode.add(T.max(composite.sub(1.1), 0).mul(0.5)), 0.4, 0.45, 0.0);
    pipeline.outputNode = composite.add(glow);
    if (showBuffer === 'normal') pipeline.outputNode = T.vec4(normalNode.rgb.mul(0.5).add(0.5), 1);
    if (showBuffer === 'metalrough') pipeline.outputNode = T.vec4(mrNode.r, mrNode.g, 0, 1);
    if (showBuffer === 'emissive') pipeline.outputNode = T.vec4(emissiveNode.rgb, 1);
    if (showBuffer) pipeline.outputColorTransform = false;
    renderFrame = () => pipeline.render();
  }

  // ── Deterministic pre-roll so wakes, foam and ripples have history ───
  // Absent on the WebGL2 fallback (?webgl=1), where there is nothing to wait for.
  const gpu = (renderer.backend as unknown as { device?: GPUDevice }).device;
  let gpuError = 0;
  gpu?.addEventListener('uncapturederror', (event) => {
    gpuError++;
    console.error(`WebGPU: ${(event as GPUUncapturedErrorEvent).error.message}`);
  });
  const gpuIdle = async (): Promise<void> => {
    await gpu?.queue.onSubmittedWorkDone();
  };
  const dt = 1 / 60;
  const prerollSteps = Math.round(preroll * 60);
  const ringAt = prerollSteps - Math.round(2.1 * 60);
  const boreAt = prerollSteps - Math.round(2.6 * 60);
  for (let i = 0; i < prerollSteps; i++) {
    advance(dt);
    if (view.events && i === ringAt) spawnRing(simTime, 46);
    if (view.events && i === boreAt) spawnBore(simTime, 118);
    placeCamera();
    // Only the last few seconds matter to the GPU state; skipping earlier compute saves time.
    if (i > prerollSteps - 60 * 8) water.update(dt, simTime, camera, focus, fleet.boats);
    if (i % 30 === 29) await gpuIdle();
  }
  water.update(dt, simTime, camera, focus, fleet.boats);
  await renderer.compileAsync(scene, camera);

  const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
  const step = (frameDt: number): void => {
    if (!freeze) advance(frameDt);
    placeCamera();
    water.update(freeze ? 0 : frameDt, simTime, camera, focus, fleet.boats);
    renderFrame();
  };
  // A few warm-up frames: PMREM, pipelines and mipmaps settle.
  const saveTime = simTime;
  for (let i = 0; i < 12; i++) {
    await nextFrame();
    placeCamera();
    water.update(0, saveTime, camera, focus, fleet.boats);
    renderFrame();
  }
  await gpuIdle();

  // Frame pacing sample (indicative only: the GPU is shared while packages are built).
  // The fleet keeps moving here, so the ripple solver sees realistic input.
  renderer.info.autoReset = true;
  let frames = 0;
  let updateMs = 0;
  const startFrames = performance.now();
  while (frames < 24) {
    await nextFrame();
    if (!freeze) advance(1 / 60);
    placeCamera();
    const before = performance.now();
    water.update(freeze ? 0 : 1 / 60, simTime, camera, focus, fleet.boats);
    updateMs += performance.now() - before;
    renderFrame();
    frames++;
  }
  await gpuIdle();
  const frameMs = (performance.now() - startFrames) / frames;
  const statsTime = simTime;
  const info = renderer.info as unknown as { render: { drawCalls: number; triangles: number } };

  const stats: Record<string, unknown> = {
    view: viewKey,
    track: trackId,
    quality,
    mrt: mrtMode,
    initMs: Math.round(initMs),
    frameMsApprox: Number(frameMs.toFixed(1)),
    waterUpdateCpuMs: Number((updateMs / frames).toFixed(2)),
    renderer: { drawCalls: info.render.drawCalls, triangles: info.render.triangles },
    water: water.stats(),
  };

  if (verify) {
    // A copy of the wave field with extra live events, so the picture on screen is unaffected.
    const probe = new WaterField(spline, entry.waves);
    const results: HeightVerification[] = [];
    for (let pass = 0; pass < 2; pass++) {
      probe.clear();
      field.wakes.forEach((trail, i) => {
        const copy = probe.wakes[i]!;
        copy.head = trail.head;
        copy.count = trail.count;
        trail.nodes.forEach((n, k) => Object.assign(copy.nodes[k]!, n));
      });
      field.events.forEach((e, i) => Object.assign(probe.events[i]!, e));
      const at = statsTime + pass * 0.31;
      const lead = fleet.boats[0]!.position;
      probe.addEvent({
        shape: 'ring', x: lead.x + 6, z: lead.z - 12, baseY: lead.y, dirX: 0, dirZ: 0, speed: 19,
        amplitude: 4, width: 4, halfSpan: 160, duration: 8, delay: 0,
      }, at - 1.4);
      probe.addEvent({
        shape: 'bore', x: lead.x, z: lead.z + 40, baseY: lead.y, dirX: 0, dirZ: -1, speed: 16,
        amplitude: 3, width: 3, halfSpan: 40, duration: 9, delay: 0,
      }, at - 2.2);
      results.push(await verifyMacroHeights(water, renderer, spline, probe, at, 8000));
    }
    stats.heightVerification = results;
    if (water.fft) stats.fftDetail = await water.fft.readDetailStats(renderer);
    if (water.swe) {
      const swe = await water.swe.readStats(renderer);
      stats.swe = swe;
      // What the vertex shader actually adds from the ripple layer (gain and clamp applied).
      stats.sweVertexAmplitude = {
        p999: Math.min(0.3, swe.p999Height * SWE_GEOMETRY_GAIN),
        max: Math.min(0.3, swe.maxAbsHeight * SWE_GEOMETRY_GAIN),
      };
    }
    // Put the real field back on the GPU.
    water.update(0, statsTime, camera, focus, fleet.boats);
    renderFrame();
  }

  if (stressFrames > 0 && water.swe) {
    // Worst case: longest allowed frame step, large splashes everywhere, boats teleport-free.
    const swe = water.swe;
    const worst: number[] = [0, 0, 0];
    let finite = true;
    for (let i = 0; i < stressFrames; i++) {
      advance(1 / 30);
      for (let k = 0; k < 3; k++) {
        const b = fleet.boats[(i + k) % fleet.boats.length]!;
        if ((i + k * 7) % 11 === 0) swe.addImpulse(b.position.x + k * 4, b.position.z - k * 3, 2 + k * 5, k === 1 ? -1.2 : 1.2);
      }
      swe.update(renderer, simTime, i % 97 === 0 ? 0.5 : 1 / 30, focus, fleet.boats);
      if (i % 40 === 39) await gpuIdle();
      if (i % 500 === 499 || i === stressFrames - 1) {
        const s = await swe.readStats(renderer);
        worst[0] = Math.max(worst[0]!, s.maxAbsHeight);
        worst[1] = Math.max(worst[1]!, s.maxAbsVelocity);
        worst[2] = Math.max(worst[2]!, s.maxFoam);
        finite &&= s.finite;
        console.log(`[smoke] stress frame ${i + 1}: h=${s.maxAbsHeight.toFixed(3)} u=${s.maxAbsVelocity.toFixed(3)} foam=${s.maxFoam.toFixed(3)} rms=${s.rmsHeight.toFixed(4)}`);
      }
    }
    // Then let it rest with no sources: the energy must drain away.
    const idle = fleet.boats.map((b) => ({ ...b, airborne: true }));
    for (let i = 0; i < 600; i++) {
      swe.update(renderer, simTime + i / 60, 1 / 60, focus, idle);
      if (i % 40 === 39) await gpuIdle();
    }
    const rest = await swe.readStats(renderer);
    const held = fleet.boats.map((b) => ({ ...b, speed: 0, throttle: 1, airborne: false }));
    swe.reset();
    for (let i = 0; i < 900; i++) {
      swe.update(renderer, simTime + 40 + i / 60, 1 / 60, focus, held);
      if (i % 40 === 39) await gpuIdle();
    }
    const gridHold = await swe.readStats(renderer);
    stats.sweStress = {
      gridHoldFullThrottle15s: gridHold,
      frames: stressFrames, simSeconds: stressFrames / 30, maxAbsHeight: worst[0],
      maxAbsVelocity: worst[1], maxFoam: worst[2], finite, after10sRest: rest,
    };
  }

  if (params.get('lifecycle') === '1') {
    // What the app does over a session: quality changes, environment swaps, track reloads.
    const frames = async (count: number): Promise<void> => {
      for (let i = 0; i < count; i++) {
        await nextFrame();
        step(1 / 60);
      }
      await gpuIdle();
    };
    const memory = (): Record<string, number> => {
      const m = (renderer.info as unknown as { memory: Record<string, number> }).memory;
      return {
        textures: m.textures!, geometries: m.geometries!, storageAttributes: m.storageAttributes!,
        megabytes: Math.round(m.total! / 1048576),
      };
    };
    await frames(6);
    const log: Record<string, unknown>[] = [{ step: 'start', ...memory() }];
    for (const q of ['low', 'medium', 'ultra', 'high', 'low', 'high'] as QualityPreset[]) {
      water.setQuality(q);
      await frames(8);
      log.push({ step: `quality ${q}`, draws: water.stats().drawCalls, ...memory() });
    }
    water.setEnvironmentMap(null);
    await frames(6);
    water.setEnvironmentMap(sky);
    await frames(6);
    log.push({ step: 'environment null then sky', ...memory() });
    for (let cycle = 0; cycle < 3; cycle++) {
      water.dispose();
      water = createWaterSystem({
        renderer, quality, spline, field, optics: entry.optics, environment: env,
      });
      await water.init();
      water.setSun(sunDirection, new THREE.Color(env.sunColor), env.sunIntensity);
      water.setEnvironmentMap(sky);
      scene.add(water.group);
      await frames(10);
      log.push({ step: `rebuild ${cycle + 1}`, ...memory() });
    }
    stats.lifecycle = log;
  }

  stats.gpuErrors = gpuError;
  window.__stats = stats;
  window.__ready = true;
  console.log(`[smoke] water ready ${viewKey} ${trackId} ${quality} mrt=${mrtMode}`);

  const panel = document.getElementById('panel')!;
  panel.hidden = !showUi;
  if (showUi) panel.textContent = JSON.stringify(stats, null, 1).slice(0, 2600);

  addEventListener('keydown', (e) => {
    if (e.key === 'r') spawnRing(simTime);
    if (e.key === 'b') spawnBore(simTime);
    if (e.key === 'i') {
      const b = fleet.boats[0]!;
      water.addImpulse(b.position.x, b.position.z, 5, 1);
    }
    const names = Object.keys(VIEWS);
    const n = Number(e.key);
    if (n >= 1 && n <= names.length) {
      viewKey = names[n - 1]!;
      view = VIEWS[viewKey]!;
    }
  });
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });
  let last = performance.now();
  let liveEvent = 0;
  const loop = (now: number): void => {
    const frameDt = Math.min(1 / 30, Math.max(0, (now - last) / 1000));
    last = now;
    if (!freeze && view.events && simTime > liveEvent) {
      if (liveEvent > 0) {
        spawnRing(simTime);
        spawnBore(simTime);
      }
      liveEvent = simTime + 9;
    }
    step(frameDt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

main().catch((error: unknown) => {
  console.error(String((error as Error)?.stack ?? error));
});
