/**
 * Offscreen WebGPU render check for the tracks scenery (no canvas present, so it works on the container's software
 * WebGPU adapter where presenting to a canvas loses the device). Builds the REAL forge materials + buildTrackRuntime for a
 * track, renders chase views into a RenderTarget, reads the pixels back and reports shader / pipeline errors.
 *   window.__check.render({ track, s, quality, w, h, time, lap }) -> { png, errors, backend, draw, tris }
 */
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import type { PlayableTrackId, QualityPreset } from '../src/core/types';
import { createForgeMaterialLibrary } from '../src/rendering/ProceduralPBRForge';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';

const errors: string[] = [];
const origError = console.error;
console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ').slice(0, 600)); origError(...a); };
const origWarn = console.warn;
console.warn = (...a: unknown[]) => { const t = a.map(String).join(' '); if (/shader|wgsl|pipeline|compile|valid/i.test(t)) errors.push('W: ' + t.slice(0, 600)); origWarn(...a); };

const renderer = new THREE.WebGPURenderer({ antialias: false });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
await renderer.init();
const backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';

interface Req { track: PlayableTrackId; s: number; quality?: QualityPreset; w?: number; h?: number; time?: number; lap?: number; u?: number; h2?: number }
interface World { track: PlayableTrackId; quality: QualityPreset; scene: THREE.Scene; runtime: ReturnType<typeof buildTrackRuntime>; spline: TrackSpline }
let current: World | null = null;
let materials: Awaited<ReturnType<typeof createForgeMaterialLibrary>> | null = null;
let rt: THREE.RenderTarget | null = null;

async function ensure(track: PlayableTrackId, quality: QualityPreset): Promise<World> {
  if (current && current.track === track && current.quality === quality) return current;
  if (current) { current.runtime.dispose(); current = null; }
  materials?.dispose?.();
  materials = createForgeMaterialLibrary(renderer, quality);
  await materials.ready;
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const runtime = buildTrackRuntime({ layout, spline, materials, quality, bus: new EventBus() });
  const scene = new THREE.Scene();
  const env = TRACK_BY_ID[track].environment;
  scene.background = new THREE.Color(env.fogColor);
  scene.fog = new THREE.FogExp2(env.fogColor, 0.0016);
  const sun = new THREE.DirectionalLight(0xfff1dd, 2.4);
  sun.position.set(-200, 260, 140);
  scene.add(sun, new THREE.HemisphereLight(0xbcd4ff, 0x445566, 0.9));
  scene.add(runtime.group);
  // stand-in sea: a big flat plane at water level so the scenery has something to sit on
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0x0b4a5a, roughness: 0.3 }));
  sea.position.y = -0.05;
  scene.add(sea);
  current = { track, quality, scene, runtime, spline };
  return current;
}

async function render(r: Req): Promise<{ png: string; errors: string[]; backend: string; draw: number; tris: number }> {
  errors.length = 0;
  const w = r.w ?? 640, h = r.h ?? 360;
  const world = await ensure(r.track, r.quality ?? 'high');
  const { spline, scene, runtime } = world;
  const cam = new THREE.PerspectiveCamera(60, w / h, 0.5, 6000);
  const p = new THREE.Vector3(), t = new THREE.Vector3();
  spline.positionAt(0, r.s - 28, r.u ?? 0, r.h2 ?? 7, p);
  spline.positionAt(0, r.s + 60, 0, 2, t);
  cam.position.copy(p);
  cam.lookAt(t);
  cam.updateMatrixWorld();
  runtime.update(1 / 60, r.time ?? 3, cam, null);
  runtime.update(1 / 60, (r.time ?? 3) + 1 / 60, cam, null);
  if (!rt || rt.width !== w || rt.height !== h) {
    rt?.dispose();
    rt = new THREE.RenderTarget(w, h, { type: THREE.UnsignedByteType, samples: 1 });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
  }
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h)) as Uint8Array;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  const img = ctx.createImageData(w, h);
  let lit = 0;
  for (let y = 0; y < h; y++) {
    const sy = backend === 'webgpu' ? y : h - 1 - y;
    img.data.set(px.subarray(sy * w * 4, (sy + 1) * w * 4), y * w * 4);
  }
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i]! + img.data[i + 1]! + img.data[i + 2]! > 30) lit++;
  ctx.putImageData(img, 0, 0);
  const png = c.toDataURL('image/png');
  const info = renderer.info.render;
  void lit;
  return { png, errors: [...errors], backend, draw: info.calls, tris: info.triangles };
}

(window as unknown as { __check: unknown }).__check = { render, backend };
(window as unknown as { __ready: boolean }).__ready = true;
