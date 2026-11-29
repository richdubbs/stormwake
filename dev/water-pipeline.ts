/**
 * Integration check: the water inside the real render pipeline (its sky, lights, scene fog node,
 * PMREM environment, MRT scene pass and post graph). This is the wiring the app should use.
 *
 *   /dev/water-pipeline.html?track=solaris|ironvale&view=<see VIEWS>&quality=high&t=9&strike=1
 */
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import type { QualityPreset, WaveEventSpec } from '../src/core/types';
import { createTrackSample } from '../src/core/types';
import { createRendererPipeline } from '../src/rendering/RendererPipeline';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';
import { createWaterSystem } from '../src/water/WaterSystem';
import {
  DevFleet, VIEWS, createDevLayout, createDevTerrain, placeViewCamera,
} from './water-scene';

const params = new URLSearchParams(location.search);
const trackId = params.get('track') === 'ironvale' ? 'ironvale' : 'solaris';
const quality = (params.get('quality') ?? 'high') as QualityPreset;
const viewName = params.get('view') ?? 'wake';
const view = VIEWS[viewName] ?? VIEWS.wake!;
const preroll = Number(params.get('t') ?? 9);
const strike = params.get('strike') === '1';

declare global {
  interface Window {
    __ready?: boolean;
    __stats: Record<string, unknown>;
  }
}
window.__ready = false;

async function main(): Promise<void> {
  const entry = TRACK_BY_ID[trackId];
  const layout = createDevLayout({ reservoir: params.get('reservoir') === '1' });
  const spline = new TrackSpline(layout.branches);
  const field = new WaterField(spline, entry.waves);
  const bus = new EventBus();
  const pipeline = await createRendererPipeline(document.getElementById('app')!, {
    quality, resolutionScale: 1, bus,
  });
  const renderer = pipeline.renderer;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, 14000);
  pipeline.applyEnvironment(scene, entry.environment);
  // bed=0 removes the stand-in seabed and cliffs.
  if (params.get('bed') !== '0') scene.add(createDevTerrain(spline, layout, entry.environment.storm));

  const water = createWaterSystem({
    renderer, quality, spline, field, optics: entry.optics, environment: entry.environment,
  });
  await water.init();
  water.setSun(pipeline.sunDirection, pipeline.sunColor, entry.environment.sunIntensity);
  water.setEnvironmentMap(pipeline.environmentMap());
  water.uniforms.debugView.value = Number(params.get('debug') ?? 0);
  scene.add(water.group);

  const fleet = new DevFleet(spline, field, Number(params.get('s') ?? view.focusS), preroll);
  for (const v of fleet.visuals) scene.add(v);
  const focus = new THREE.Vector3();
  const placeCamera = (): void => placeViewCamera(camera, view, spline, fleet.boats[0]!);

  const device = (renderer.backend as unknown as { device: GPUDevice }).device;
  let gpuErrors = 0;
  device.addEventListener('uncapturederror', (event) => {
    gpuErrors++;
    console.error(`WebGPU: ${(event as GPUUncapturedErrorEvent).error.message}`);
  });

  const ahead = createTrackSample();
  const spawn = (shape: 'ring' | 'bore', now: number, distance: number): void => {
    const s = fleet.s0(0) + distance;
    spline.sampleAt(0, s, 0, ahead);
    const ring: WaveEventSpec = {
      shape: 'ring', x: ahead.cx, z: ahead.cz, baseY: ahead.y, dirX: 0, dirZ: 0, speed: 17,
      amplitude: 3.4, width: 3.6, halfSpan: 120, duration: 7, delay: 0,
    };
    field.addEvent(shape === 'ring' ? ring : {
      shape: 'bore', x: ahead.cx, z: ahead.cz, baseY: ahead.y, dirX: -ahead.tx, dirZ: -ahead.tz,
      speed: 15, amplitude: 2.4, width: 2.8, halfSpan: 34, duration: 9, delay: 0,
    }, now);
  };

  const dt = 1 / 60;
  const steps = Math.round(preroll * 60);
  for (let i = 0; i < steps; i++) {
    fleet.step(dt);
    if (view.events && i === steps - 126) spawn('ring', fleet.time, 46);
    if (view.events && i === steps - 156) spawn('bore', fleet.time, 118);
    focus.copy(fleet.boats[0]!.position);
    placeCamera();
    if (i > steps - 480) water.update(dt, fleet.time, camera, focus, fleet.boats);
    if (i % 30 === 29) await device.queue.onSubmittedWorkDone();
  }
  placeCamera();
  pipeline.setView(scene, camera);
  water.update(dt, fleet.time, camera, focus, fleet.boats);
  await pipeline.compile();

  const frozen = fleet.time;
  const render = (frameDt: number): void => {
    placeCamera();
    water.update(frameDt, frozen, camera, focus, fleet.boats);
    water.setFlash(pipeline.flash());
    pipeline.update(1 / 60, frozen, focus);
    pipeline.render();
  };
  const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
  for (let i = 0; i < 30; i++) {
    await nextFrame();
    render(0);
  }
  if (strike) {
    pipeline.triggerLightning(0.8);
    for (let i = 0; i < 3; i++) {
      await nextFrame();
      render(0);
    }
  }
  await device.queue.onSubmittedWorkDone();
  window.__stats = {
    view: viewName, track: trackId, quality, pipeline: pipeline.stats(), water: water.stats(),
    flash: pipeline.flash(), gpuErrors,
  };
  window.__ready = true;
  console.log(`[smoke] water-pipeline ready ${viewName} ${trackId}`);
}

main().catch((error: unknown) => {
  console.error(String((error as Error)?.stack ?? error));
});
