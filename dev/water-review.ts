/**
 * Adversarial checks for the water package. Each one tries to break something and reports numbers
 * in window.__stats; none of them needs a human to look at a picture.
 *
 *   /dev/water-review.html?test=holes   downward rays must never miss the water (magenta backdrop)
 *   test=nan      grazing views into a float target: NaN / Inf / pure black water pixels
 *   test=agree    GPU vs CPU macro height at large sim times with all 12 wakes and 12 events live
 *   test=swe      several simulated minutes of hostile input to the ripple solver, plus wrap checks
 *   test=seam     height steps across the ripple grid's wrap lines against steps elsewhere
 *   test=leak     live GPU buffers and textures across quality switches and rebuilds
 *   test=alloc    exposes window.__review.updates(n) for heap-allocation sampling
 *   &track=solaris|ironvale  &quality=ultra|high|medium|low  &reservoir=1  &minutes=6
 */
import * as THREE from 'three/webgpu';
import { BOATS } from '../src/boats/boatCatalog';
import { createRng } from '../src/core/math';
import { createBoatState } from '../src/core/state';
import { createTrackSample, MAX_BOATS, type BoatState, type QualityPreset } from '../src/core/types';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { MAX_WAVE_EVENTS, WAKE_INTERVAL, WAKE_NODES, WaterField } from '../src/water/AnalyticalWaves';
import { verifyMacroHeights } from '../src/water/WaterDiagnostics';
import { createWaterSystem, type WaterSystem } from '../src/water/WaterSystem';
import { sunDirectionFromSpec } from '../src/water/WaterTextures';
import { DevFleet, createDevLayout, createDevSky, createDevTerrain } from './water-scene';

const params = new URLSearchParams(location.search);
const test = params.get('test') ?? 'holes';
const trackId = params.get('track') === 'ironvale' ? 'ironvale' : 'solaris';
const quality = (params.get('quality') ?? 'high') as QualityPreset;
const reservoir = params.get('reservoir') === '1';

declare global {
  interface Window {
    __ready?: boolean;
    __stats: Record<string, unknown>;
    __review?: Record<string, (...args: number[]) => unknown>;
  }
}
window.__ready = false;
window.__stats = {};

// ── Live GPU object accounting (installed before the device exists) ───────
const live = { buffers: new Set<object>(), textures: new Set<object>(), bufferBytes: 0 };
const described = new WeakMap<object, string>();
function installGpuAccounting(): void {
  const proto = (globalThis as unknown as { GPUDevice?: { prototype: Record<string, unknown> } })
    .GPUDevice?.prototype;
  if (!proto) return;
  const wrap = (name: 'createBuffer' | 'createTexture', set: Set<object>): void => {
    const original = proto[name] as (this: unknown, d: { size: number }) => { destroy(): void };
    proto[name] = function patched(this: unknown, descriptor: { size: number }) {
      const object = original.call(this, descriptor);
      const d = descriptor as unknown as { label?: string; size: unknown; format?: string };
      described.set(object, `${d.label ?? ''} ${d.format ?? ''} ${JSON.stringify(d.size)}`);
      set.add(object);
      const bytes = name === 'createBuffer' ? descriptor.size : 0;
      live.bufferBytes += bytes;
      const destroy = object.destroy.bind(object);
      object.destroy = () => {
        if (set.delete(object)) live.bufferBytes -= bytes;
        destroy();
      };
      return object;
    };
  };
  wrap('createBuffer', live.buffers);
  wrap('createTexture', live.textures);
}

async function main(): Promise<void> {
  installGpuAccounting();
  const entry = TRACK_BY_ID[trackId];
  const env = entry.environment;
  const layout = createDevLayout({ reservoir });
  // flat=1 drops every channel to sea level: nothing can then be seen from underneath.
  if (params.get('flat') === '1') {
    for (const branch of layout.branches) for (const point of branch.points) point.y = 0;
  }
  const spline = new TrackSpline(layout.branches);
  const field = new WaterField(spline, entry.waves);

  const renderer = new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = env.exposure;
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  const device = (renderer.backend as unknown as { device: GPUDevice }).device;
  let gpuErrors = 0;
  device.addEventListener('uncapturederror', (event) => {
    gpuErrors++;
    console.error(`WebGPU: ${(event as GPUUncapturedErrorEvent).error.message}`);
  });
  const idle = (): Promise<undefined> => device.queue.onSubmittedWorkDone();

  const sky = createDevSky(env, 512, 256);
  const scene = new THREE.Scene();
  scene.background = sky;
  scene.environment = sky;
  const sunDirection = sunDirectionFromSpec(env);
  const sun = new THREE.DirectionalLight(env.sunColor, env.sunIntensity * 0.75);
  sun.position.copy(sunDirection).multiplyScalar(200);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, 14000);

  const makeWater = async (preset: QualityPreset): Promise<WaterSystem> => {
    const water = createWaterSystem({
      renderer, quality: preset, spline, field, optics: entry.optics, environment: env,
    });
    await water.init();
    water.setSun(sunDirection, new THREE.Color(env.sunColor), env.sunIntensity);
    water.setEnvironmentMap(sky);
    scene.add(water.group);
    return water;
  };

  const stats: Record<string, unknown> = { test, track: trackId, quality, reservoir };
  const q = createTrackSample();
  const focus = new THREE.Vector3();
  const rng = createRng(1234);

  const target = new THREE.RenderTarget(640, 360, { type: THREE.FloatType, depthBuffer: true });
  const renderFloat = async (): Promise<Float32Array> => {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    return (await renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height)) as Float32Array;
  };
  camera.aspect = target.width / target.height;

  if (test === 'holes') {
    // Water only, on a magenta backdrop. Any ray that must reach the sea and shows magenta is a gap.
    const water = await makeWater(quality);
    const magenta = new THREE.Color(1, 0, 1);
    scene.background = magenta;
    const sea = water.seaLevel;
    const fleet = new DevFleet(spline, field, 700, 4);
    const ray = new THREE.Vector3();
    let views = 0;
    let badViews = 0;
    let badPixels = 0;
    let worst = { pixels: 0, view: '' };
    const badList: { bad: number; x: number; y: number; z: number; h: number; back: number }[] = [];
    const worstCamera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, 14000);
    let worstTime = 0;
    const points: [number, number, number][] = [];
    for (let b = 0; b < spline.branchCount; b++) {
      const length = spline.length(b);
      for (let s = 15; s < length; s += length / (b === 0 ? 24 : 5)) {
        for (const side of [-1, 1]) {
          spline.sampleAt(b, s, 0, q);
          spline.sampleAt(b, s, side * (q.halfWidth + 9), q);
          if (q.y > sea + 3) continue;
          points.push([q.cx + q.rx * side * (q.halfWidth + 9), q.y, q.cz + q.rz * side * (q.halfWidth + 9)]);
        }
      }
    }
    const heights = [6, 40, 120];
    for (let i = 0; i < points.length; i++) {
      const [px, py, pz] = points[i]!;
      const h = heights[i % heights.length]!;
      for (const back of [h * 3, h * 9]) {
        const angle = rng() * Math.PI * 2;
        camera.position.set(px + Math.cos(angle) * back, py + h, pz + Math.sin(angle) * back);
        camera.lookAt(px, py, pz);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        focus.set(camera.position.x, py, camera.position.z);
        water.update(1 / 60, 20 + i * 0.37, camera, focus, fleet.boats);
        const pixels = await renderFloat();
        let bad = 0;
        const stride = pixels.length / (target.width * target.height);
        for (let y = 0; y < target.height; y++) {
          for (let x = 0; x < target.width; x++) {
            // Read-back rows run top to bottom in WebGPU.
            ray.set(((x + 0.5) / target.width) * 2 - 1, 1 - ((y + 0.5) / target.height) * 2, 0.5)
              .unproject(camera).sub(camera.position).normalize();
            if (ray.y >= 0) continue;
            const reach = (camera.position.y - (sea - 2.5)) / -ray.y;
            if (reach > 1800) continue;
            const o = (y * target.width + x) * stride;
            if (pixels[o]! > 0.9 && pixels[o + 1]! < 0.05 && pixels[o + 2]! > 0.9) bad++;
          }
        }
        views++;
        if (bad > 0) {
          badViews++;
          badList.push({ bad, x: Math.round(px), y: +py.toFixed(2), z: Math.round(pz), h, back });
          badPixels += bad;
          if (bad > worst.pixels) {
            worst = { pixels: bad, view: `p=${[px, py, pz].map(Math.round)} h=${h} back=${back}` };
            worstCamera.position.copy(camera.position);
            worstCamera.quaternion.copy(camera.quaternion);
            worstTime = 20 + i * 0.37;
          }
        }
      }
      if (i % 10 === 9) await idle();
    }
    badList.sort((a, b) => b.bad - a.bad);
    stats.holes = { views, badViews, badPixels, worst, top: badList.slice(0, 12) };
    // Leave the worst view on the canvas for the screenshot.
    worstCamera.updateMatrixWorld();
    focus.set(worstCamera.position.x, sea, worstCamera.position.z);
    water.uniforms.debugView.value = Number(params.get('debug') ?? 0);
    if (params.get('hide') === 'horizon') water.group.getObjectByName('water.horizon')!.visible = false;
    water.update(1 / 60, worstTime, worstCamera, focus, fleet.boats);
    renderer.render(scene, worstCamera);
  }

  if (test === 'nan') {
    const water = await makeWater(quality);
    scene.add(createDevTerrain(spline, layout, env.storm));
    const fleet = new DevFleet(spline, field, 900, 6);
    for (let i = 0; i < 240; i++) {
      fleet.step(1 / 60);
      focus.copy(fleet.boats[0]!.position);
      water.update(1 / 60, fleet.time, camera, focus, fleet.boats);
      if (i % 30 === 29) await idle();
    }
    // Events on top, including degenerate ones.
    field.addEvent({ shape: 'ring', x: focus.x, z: focus.z, baseY: focus.y, dirX: 0, dirZ: 0, speed: 0, amplitude: 6, width: 0.2, halfSpan: 80, duration: 30, delay: 0 }, fleet.time - 1);
    water.addImpulse(focus.x, focus.z, 12, 1.2);
    let nan = 0;
    let negative = 0;
    let black = 0;
    let checked = 0;
    let views = 0;
    let worstBlack = { pixels: 0, view: '' };
    for (let i = 0; i < 90; i++) {
      const s = rng() * spline.mainLength;
      spline.sampleAt(0, s, 0, q);
      const u = (rng() * 2 - 1) * (q.halfWidth + 8);
      spline.sampleAt(0, s, u, q);
      const x = i % 3 === 0 ? focus.x + (rng() - 0.5) * 20 : q.cx + q.rx * u;
      const z = i % 3 === 0 ? focus.z + (rng() - 0.5) * 20 : q.cz + q.rz * u;
      const baseY = i % 3 === 0 ? focus.y : q.y;
      const lift = [0.25, 0.6, 1.4, 3.5][i % 4]!;
      camera.position.set(x, baseY + 2.2 + lift, z);
      const toSun = i % 2 === 0;
      const az = toSun ? Math.atan2(sunDirection.z, sunDirection.x) + (rng() - 0.5) : rng() * Math.PI * 2;
      camera.lookAt(x + Math.cos(az) * 40, baseY + 2.2 + lift - rng() * 3, z + Math.sin(az) * 40);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      water.setFlash(i % 7 === 0 ? 1 : 0);
      water.update(1 / 60, fleet.time + i * 0.05, camera, focus, fleet.boats);
      const pixels = await renderFloat();
      views++;
      let here = 0;
      for (let o = 0; o < pixels.length; o += 4) {
        const r = pixels[o]!;
        const g = pixels[o + 1]!;
        const b = pixels[o + 2]!;
        checked++;
        if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) nan++;
        else if (r < 0 || g < 0 || b < 0) negative++;
        else if (r + g + b < 1e-5) here++;
      }
      black += here;
      if (here > worstBlack.pixels) worstBlack = { pixels: here, view: `i=${i} lift=${lift} s=${Math.round(s)}` };
    }
    stats.nan = { views, checkedPixels: checked, nanOrInf: nan, negative, pureBlack: black, worstBlack };

    // Hostile caller: NaN clock, NaN focus, a blown-up boat, NaN splashes, wake nodes and events.
    // The water has to look the same afterwards, and no persistent buffer may keep a NaN.
    camera.position.set(focus.x, focus.y + 14, focus.z + 40);
    camera.lookAt(focus.x, focus.y, focus.z - 40);
    camera.updateMatrixWorld();
    water.setFlash(0);
    const poisoned = fleet.boats.map((b) => ({ ...b, position: b.position.clone(), quaternion: b.quaternion.clone() }));
    poisoned[0]!.position.x = Number.NaN;
    poisoned[1]!.speed = Number.NaN;
    poisoned[2]!.quaternion.set(Number.NaN, 0, 0, 1);
    field.wakes[1]!.nodes[field.wakes[1]!.head]!.x = Number.NaN;
    field.addEvent({ shape: 'ring', x: focus.x, z: focus.z, baseY: focus.y, dirX: 0, dirZ: 0, speed: Number.NaN, amplitude: 2, width: 3, halfSpan: 40, duration: 5, delay: 0 }, fleet.time);
    water.addImpulse(Number.NaN, focus.z, 4, 1);
    water.setFlash(Number.NaN);
    const nowhere = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
    for (let i = 0; i < 20; i++) {
      water.update(i % 3 === 0 ? Number.NaN : 1 / 60, i % 4 === 0 ? Number.NaN : fleet.time + i / 60, camera, nowhere, poisoned);
    }
    water.update(1 / 60, fleet.time + 0.5, camera, nowhere, poisoned);
    const after = await renderFloat();
    let bad = 0;
    for (let o = 0; o < after.length; o += 4) {
      if (!Number.isFinite(after[o]! + after[o + 1]! + after[o + 2]!)) bad++;
    }
    const detail = water.fft ? await water.fft.readDetailStats(renderer) : null;
    const ripple = water.swe ? await water.swe.readStats(renderer) : null;
    stats.hostileInput = {
      nanPixels: bad, fftRms: detail ? detail.combinedRms : null, sweFinite: ripple ? ripple.finite : null,
      activeTrails: water.stats().activeWakeTrails, flash: water.uniforms.flash.value,
    };
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  if (test === 'agree') {
    const water = await makeWater(quality);
    const results: Record<string, unknown>[] = [];
    // Times far past any race, including values where float32 would have lost whole milliseconds.
    for (const epoch of [3.5, 601.25, 3599.9, 3600.4, 86_400.77, 1_000_000.125]) {
      const probe = new WaterField(spline, entry.waves);
      // 12 crossing wake trails clustered on one stretch, one with a teleport, speeds to 110 m/s.
      for (let b = 0; b < MAX_BOATS; b++) {
        const s0 = 880 + (b % 4) * 14;
        const speed = 20 + b * 8;
        for (let k = 0; k < WAKE_NODES + 3; k++) {
          const t = epoch - (WAKE_NODES + 2 - k) * (WAKE_INTERVAL + 0.004) - (b % 3) * 0.2;
          const back = (epoch - t) * speed;
          const weave = Math.sin(k * 0.35 + b) * (3 + (b % 5));
          spline.sampleAt(0, s0 - back, (b - 6) * 3.6 + weave, q);
          probe.recordWake(
            b, q.cx + q.rx * q.u, q.y, q.cz + q.rz * q.u, q.tx, q.tz, speed, 2.2 + (b % 4), 0.7 + (b % 3) * 0.35, t,
          );
        }
      }
      probe.wakes[5]!.nodes[(probe.wakes[5]!.head + WAKE_NODES - 9) % WAKE_NODES]!.x += 200;
      for (let e = 0; e < MAX_WAVE_EVENTS; e++) {
        spline.sampleAt(0, 840 + e * 11, (e % 5) * 7 - 14, q);
        probe.addEvent({
          shape: e % 2 ? 'bore' : 'ring', x: q.cx + q.rx * q.u, z: q.cz + q.rz * q.u, baseY: q.y,
          dirX: -q.tx, dirZ: -q.tz, speed: 9 + e * 2, amplitude: 1 + (e % 4), width: 2.5 + (e % 3) * 2,
          halfSpan: 30 + e * 14, duration: 9, delay: 0,
        }, epoch - 0.15 - (e % 6) * 0.9);
      }
      const r = await verifyMacroHeights(water, renderer, spline, probe, epoch, 12000);
      results.push({
        epoch, samples: r.samples, maxErrorMm: +(r.maxError * 1000).toFixed(2), p99Mm: +(r.p99Error * 1000).toFixed(3),
        wakeSamples: r.wakeSamples, wakeMaxMm: +(r.wakeMaxError * 1000).toFixed(2), maxWake: +r.maxWakeHeight.toFixed(2),
        eventSamples: r.eventSamples, eventMaxMm: +(r.eventMaxError * 1000).toFixed(2), maxEvent: +r.maxEventHeight.toFixed(2),
        meshP99Cm: +(r.meshInterpolation.p99 * 100).toFixed(1), meshMaxCm: +(r.meshInterpolation.max * 100).toFixed(1),
        trails: water.macroData.trailCount, events: water.macroData.eventCount,
      });
      await idle();
    }
    stats.agree = results;
    // The FFT buffers only exist on the GPU once the system has run a frame.
    water.update(1 / 60, 12, camera, focus, []);
    if (water.fft) stats.fftDetail = await water.fft.readDetailStats(renderer);
  }

  if (test === 'swe') {
    const water = await makeWater(quality);
    const swe = water.swe;
    if (!swe) throw new Error('swe test needs a preset with the ripple solver');
    const minutes = Number(params.get('minutes') ?? 6);
    const boats: BoatState[] = Array.from({ length: MAX_BOATS }, (_, i) => {
      const b = createBoatState(i, BOATS[i % BOATS.length]!);
      b.immersion = 0.7;
      return b;
    });
    const heading = new THREE.Euler(0, 0, 0, 'YXZ');
    const centre = new THREE.Vector3();
    let time = 5000;
    let simSeconds = 0;
    let frame = 0;
    let nextReport = 30;
    let s = 0;
    const series: Record<string, number | boolean>[] = [];
    const worst = { h: 0, u: 0, foam: 0 };
    let finite = true;
    while (simSeconds < minutes * 60) {
      // Frame times from 240 Hz to 20 Hz, with stalls, pauses and one long hitch now and then.
      const dice = rng();
      const dt = dice < 0.01 ? 0 : dice < 0.015 ? 0.6 : dice < 0.45 ? 1 / 60 : dice < 0.65 ? 1 / 240 : dice < 0.85 ? 1 / 30 : 1 / 20;
      time += dt;
      simSeconds += Math.min(dt, 1 / 30);
      s += 70 * dt;
      spline.sampleAt(0, s, Math.sin(s * 0.011) * 18, q);
      centre.set(q.cx + q.rx * q.u, q.y, q.cz + q.rz * q.u);
      if (rng() < 0.002) centre.x += (rng() - 0.5) * 900; // respawn / camera cut
      for (let i = 0; i < boats.length; i++) {
        const b = boats[i]!;
        const lag = i * 9 - 40;
        spline.sampleAt(0, s + lag, ((i % 5) - 2) * 7 + Math.sin(time * 1.3 + i) * 5, q);
        b.position.set(q.cx + q.rx * q.u, q.y, q.cz + q.rz * q.u);
        heading.set(0, Math.atan2(-q.tx, -q.tz), 0);
        b.quaternion.setFromEuler(heading);
        b.speed = i % 4 === 0 ? 0 : 20 + i * 8; // some held at full throttle on one spot
        if (i % 4 === 0) b.position.set(centre.x + i * 3, q.y, centre.z - i * 2);
        b.throttle = i % 4 === 0 ? 1.3 : rng();
        b.airborne = rng() < 0.05;
      }
      if (rng() < 0.12) {
        const n = rng() < 0.1 ? 24 : 1; // bursts overflow the 16-slot queue
        for (let k = 0; k < n; k++) {
          swe.addImpulse(centre.x + (rng() - 0.5) * 120, centre.z + (rng() - 0.5) * 120,
            rng() * 40 - 2, (rng() - 0.5) * 8);
        }
      }
      swe.update(renderer, time, dt, centre, boats);
      frame++;
      if (frame % 40 === 0) await idle();
      if (simSeconds >= nextReport) {
        nextReport += 30;
        const r = await swe.readStats(renderer);
        finite &&= r.finite;
        worst.h = Math.max(worst.h, r.maxAbsHeight);
        worst.u = Math.max(worst.u, r.maxAbsVelocity);
        worst.foam = Math.max(worst.foam, r.maxFoam);
        series.push({
          t: Math.round(simSeconds), maxH: +r.maxAbsHeight.toFixed(3), rms: +r.rmsHeight.toFixed(4),
          p999: +r.p999Height.toFixed(3), maxU: +r.maxAbsVelocity.toFixed(3), foam: +r.maxFoam.toFixed(3),
          finite: r.finite,
        });
        console.log(`[smoke] swe t=${Math.round(simSeconds)}s h=${r.maxAbsHeight.toFixed(3)} rms=${r.rmsHeight.toFixed(4)} u=${r.maxAbsVelocity.toFixed(2)} finite=${r.finite}`);
      }
    }
    stats.swe = { frames: frame, simSeconds: Math.round(simSeconds), finite, worst, series };

    // Poisoned input: one boat and one splash full of NaN / Infinity must not enter the grid.
    boats[1]!.speed = Number.NaN;
    boats[2]!.position.x = Number.NaN;
    boats[3]!.throttle = Number.POSITIVE_INFINITY;
    swe.addImpulse(Number.NaN, centre.z, 5, 1);
    swe.addImpulse(centre.x, centre.z, Number.NaN, 1);
    swe.addImpulse(centre.x, centre.z, 5, Number.NaN);
    for (let i = 0; i < 60; i++) {
      time += 1 / 60;
      swe.update(renderer, time, 1 / 60, centre, boats);
    }
    const poisoned = await swe.readStats(renderer);
    // A NaN focus must not move or poison the window either.
    const nowhere = new THREE.Vector3(Number.NaN, 0, 0);
    swe.update(renderer, time + 1 / 60, 1 / 60, nowhere, []);
    stats.poisoned = {
      finite: poisoned.finite, maxH: poisoned.maxAbsHeight,
      centreFiniteAfterNaNFocus: Number.isFinite(swe.center.x) && Number.isFinite(swe.center.y),
    };

    // Rest: with no input all energy has to drain away.
    swe.reset();
    swe.addImpulse(centre.x + 3, centre.z, 8, 1.2);
    for (let i = 0; i < 90; i++) {
      time += 1 / 60;
      swe.update(renderer, time, 1 / 60, centre, []);
    }
    const ringing = await swe.readStats(renderer);
    // Scroll the window 400 m away and straight back: the old ripples must be gone (new cells clear).
    const away = centre.clone();
    away.x += 400;
    time += 1 / 60;
    swe.update(renderer, time, 1 / 60, away, []);
    time += 1 / 60;
    swe.update(renderer, time, 1 / 60, centre, []);
    const returned = await swe.readStats(renderer);
    stats.leadingEdge = { beforeLeaving: ringing.maxAbsHeight, afterReturning: returned.maxAbsHeight };

    // Frame-rate independence: the same splash after the same 2 s at 30, 60 and 240 Hz.
    const rate: Record<string, number> = {};
    for (const hz of [30, 60, 144, 240]) {
      swe.reset();
      swe.addImpulse(centre.x, centre.z, 7, 1);
      for (let i = 0; i < hz * 2; i++) {
        time += 1 / hz;
        swe.update(renderer, time, 1 / hz, centre, []);
        if (i % 60 === 59) await idle();
      }
      const r = await swe.readStats(renderer);
      rate[`rms@${hz}Hz`] = +(r.rmsHeight * 1000).toFixed(3);
    }
    stats.frameRate = rate;
  }

  if (test === 'seam') {
    // The solver's grid wraps: storage column 0 sits next to column N-1 somewhere inside the window.
    // Waves must cross that line as they cross any other, however far the window has scrolled.
    const water = await makeWater(quality);
    const swe = water.swe;
    if (!swe) throw new Error('seam test needs a preset with the ripple solver');
    const n = swe.size;
    const cell = 160 / n;
    const attr = (swe as unknown as { stateAttr: THREE.StorageBufferAttribute }).stateAttr;
    const centre = new THREE.Vector3(3.7, 0, -41.2);
    let time = 100;
    const rows: Record<string, number>[] = [];
    for (let round = 0; round < 6; round++) {
      // Scroll diagonally at racing speed with splashes dropped all round the boat.
      for (let i = 0; i < 150; i++) {
        time += 1 / 60;
        centre.x += 55 / 60;
        centre.z -= 37 / 60;
        if (i % 6 === 0) swe.addImpulse(centre.x + (rng() - 0.5) * 70, centre.z + (rng() - 0.5) * 70, 2 + rng() * 5, rng() < 0.5 ? 1 : -1);
        swe.update(renderer, time, 1 / 60, centre, []);
        if (i % 40 === 39) await idle();
      }
      const state = new Float32Array(await renderer.getArrayBufferAsync(attr));
      const h = (i: number, j: number): number => state[(j * n + i) * 4]!;
      const originI = Math.floor(centre.x / cell) - n / 2;
      const originJ = Math.floor(centre.z / cell) - n / 2;
      const local = (k: number, origin: number): number => (((k - origin) % n) + n) % n;
      const inner = (l: number): boolean => l > n * 0.12 && l < n * 0.88;
      let across = 0;
      let acrossN = 0;
      let elsewhere = 0;
      let elsewhereN = 0;
      for (let j = 0; j < n; j++) {
        if (!inner(local(j, originJ))) continue;
        // Column wrap (n-1 | 0) and row wrap, wherever they lie well inside the window.
        if (inner(local(0, originI))) { across += Math.abs(h(0, j) - h(n - 1, j)); acrossN++; }
        for (let i = 1; i < n; i += 7) {
          if (!inner(local(i, originI))) continue;
          elsewhere += Math.abs(h(i, j) - h(i - 1, j));
          elsewhereN++;
        }
      }
      for (let i = 0; i < n; i++) {
        if (!inner(local(i, originI)) || !inner(local(0, originJ))) continue;
        across += Math.abs(h(i, 0) - h(i, n - 1));
        acrossN++;
      }
      rows.push({
        wrapStepMm: acrossN ? +((across / acrossN) * 1000).toFixed(3) : -1, wrapSamples: acrossN,
        typicalStepMm: +((elsewhere / Math.max(1, elsewhereN)) * 1000).toFixed(3),
      });
    }
    stats.seam = rows;
  }

  if (test === 'leak') {
    const fleet = new DevFleet(spline, field, 700, 4);
    camera.position.set(0, 12, 40);
    camera.lookAt(0, 0, -80);
    camera.updateMatrixWorld();
    const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));
    let water: WaterSystem | null = null;
    const frames = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        await nextFrame();
        fleet.step(1 / 60);
        focus.copy(fleet.boats[0]!.position);
        water?.update(1 / 60, fleet.time, camera, focus, fleet.boats);
        renderer.render(scene, camera);
      }
      await idle();
    };
    const log: Record<string, unknown>[] = [];
    let baseline = new Set<string>();
    const textureList = (): string[] => [...live.textures].map((t) => described.get(t) ?? '?');
    const record = (step: string): void => {
      const memory = (renderer.info as unknown as { memory: Record<string, number> }).memory;
      log.push({
        step, gpuBuffers: live.buffers.size, gpuTextures: live.textures.size,
        bufferMB: +(live.bufferBytes / 1048576).toFixed(2), threeTextures: memory.textures,
        threeGeometries: memory.geometries,
      });
    };
    await frames(4);
    record('empty scene');
    baseline = new Set(textureList());
    for (let cycle = 1; cycle <= 4; cycle++) {
      water = await makeWater(quality);
      await frames(8);
      record(`cycle ${cycle} alive`);
      water.dispose();
      water = null;
      await frames(4);
      record(`cycle ${cycle} disposed`);
    }
    water = await makeWater('high');
    await frames(8);
    record('quality: start high');
    for (let round = 1; round <= 3; round++) {
      for (const preset of ['low', 'medium', 'ultra', 'high'] as QualityPreset[]) {
        water.setQuality(preset);
        await frames(6);
      }
      record(`quality round ${round} (back at high)`);
    }
    // Switching twice with no frame in between must not strand the first set of resources.
    for (let i = 0; i < 3; i++) {
      water.setQuality('low');
      water.setQuality('high');
    }
    await frames(8);
    record('quality thrash without frames');
    water.dispose();
    water = null;
    await frames(4);
    record('final disposed');
    stats.leak = log;
    stats.survivingTextures = textureList().filter((t) => !baseline.has(t));
  }

  if (test === 'alloc') {
    const water = await makeWater(quality);
    const fleet = new DevFleet(spline, field, 700, 4);
    let time = fleet.time;
    camera.position.set(0, 6, 20);
    camera.lookAt(0, 0, -80);
    camera.updateProjectionMatrix();
    for (let i = 0; i < 30; i++) {
      fleet.step(1 / 60);
      focus.copy(fleet.boats[0]!.position);
      water.update(1 / 60, fleet.time, camera, focus, fleet.boats);
    }
    time = fleet.time;
    window.__review = {
      updates: async (n: number) => {
        const start = performance.now();
        for (let i = 0; i < n; i++) {
          time += 1 / 60;
          focus.x += 0.6;
          camera.position.x += 0.6;
          camera.updateMatrixWorld();
          water.update(1 / 60, time, camera, focus, fleet.boats);
          if (i % 50 === 49) await idle();
        }
        return (performance.now() - start) / n;
      },
    };
  }

  await idle();
  stats.gpuErrors = gpuErrors;
  window.__stats = stats;
  window.__ready = true;
  console.log(`[smoke] review ${test} done`);
}

main().catch((error: unknown) => {
  console.error(String((error as Error)?.stack ?? error));
});
