/**
 * Offscreen render check. window.__check.render({boat, morph, view, detail, livery, od, w, h}) -> PNG data URL.
 * Renders with studio-ish lighting into a RenderTarget and reads the pixels back, so it works with the REAL WebGPU backend
 * even where presenting to a canvas is impossible (cloud container). Also reports shader / pipeline errors.
 */
import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createBoatVisual } from '../src/boats/BoatMeshBuilder';
import { BOAT_BY_ID } from '../src/boats/boatCatalog';
import type { BoatId } from '../src/core/types';
import type { BoatVisualFrame } from '../src/core/contracts';

interface Req {
  boat: BoatId; morph: number; view: string; detail: 'hero' | 'rival'; livery: number; od: boolean; w: number; h: number; time?: number;
  /** camera yaw around the boat (degrees), distance multiplier, and look-at point for close-ups */
  spin?: number; zoom?: number; look?: [number, number, number]; fov?: number;
}

const renderer = new THREE.WebGPURenderer({ antialias: false });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
await renderer.init();
const backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a3d58);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
const key = new THREE.DirectionalLight(0xfff0dd, 2.2);
key.position.set(-6, 9, 5);
scene.add(key);
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
  new THREE.MeshStandardNodeMaterial({ color: 0x0b2a44, roughness: 0.25, metalness: 0.2 }),
);
water.position.y = -0.02;
scene.add(water);
const cam = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 500);

const f: BoatVisualFrame = { dt: 1 / 60, time: 2, morph: 0, overdrive: false, fuel01: 0.7, wetness: 0.3, steer: 0, throttle: 0.8, airborne: false, speed01: 0.6 };
const errors: string[] = [];
const origError = console.error;
console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ').slice(0, 400)); origError(...a); };

function place(view: string, L: number, r: Req): void {
  const d = L * 1.35 * (r.zoom ?? 1);
  const t = new THREE.Vector3(...(r.look ?? [0, 0.4, 0]));
  const p: Record<string, [number, number, number]> = {
    three4: [d * 0.62, d * 0.4, -d * 0.62], side: [d * 1.0, d * 0.12, 0], front: [0, d * 0.2, -d * 1.0],
    rear: [0, d * 0.25, d * 1.0], top: [0.001, d * 1.2, 0.001],
  };
  const v = p[view] ?? p.three4;
  const sp = ((r.spin ?? 0) * Math.PI) / 180;
  const cs = Math.cos(sp), sn = Math.sin(sp);
  cam.position.set(t.x + v[0] * cs - v[2] * sn, t.y + v[1] - 0.4 * 0 , t.z + v[0] * sn + v[2] * cs);
  cam.fov = r.fov ?? 32;
  cam.up.set(0, 1, view === 'top' ? -1 : 0);
  cam.lookAt(t);
}

let rt: THREE.RenderTarget | null = null;
async function render(r: Req): Promise<{ png: string; errors: string[]; backend: string; draw: number }> {
  errors.length = 0;
  const spec = BOAT_BY_ID[r.boat];
  const v = createBoatVisual(spec, { livery: Math.min(2, r.livery), gold: r.livery === 3, detail: r.detail });
  scene.add(v.root);
  f.morph = r.morph; f.overdrive = r.od; f.time = r.time ?? 2; f.throttle = r.od ? 1 : 0.5;
  for (let i = 0; i < 20; i++) { f.time += 1 / 60; v.update(f); }
  cam.aspect = r.w / r.h; cam.updateProjectionMatrix();
  place(r.view, spec.length, r);
  cam.updateProjectionMatrix();
  if (!rt || rt.width !== r.w || rt.height !== r.h) {
    rt?.dispose();
    rt = new THREE.RenderTarget(r.w, r.h, { type: THREE.UnsignedByteType, samples: 1 });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
  }
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, r.w, r.h)) as Uint8Array;
  const c = document.createElement('canvas');
  c.width = r.w; c.height = r.h;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  const img = ctx.createImageData(r.w, r.h);
  for (let y = 0; y < r.h; y++) { // readback rows are bottom-up on WebGL, top-down on WebGPU: detect via backend
    const sy = backend === 'webgpu' ? y : r.h - 1 - y;
    img.data.set(px.subarray(sy * r.w * 4, (sy + 1) * r.w * 4), y * r.w * 4);
  }
  ctx.putImageData(img, 0, 0);
  const png = c.toDataURL('image/png');
  const draw = renderer.info.render.calls;
  scene.remove(v.root);
  v.dispose();
  return { png, errors: [...errors], backend, draw };
}

(window as unknown as { __check: unknown }).__check = { render, backend };
(window as unknown as { __ready: boolean }).__ready = true;
