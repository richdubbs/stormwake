/** Smoke page for the scenery FxLibrary: every effect in one small scene (WebGPU or the WebGL2 fallback). */
import * as THREE from 'three/webgpu';
import { createFxLibrary } from '../src/tracks/scenery/kit/fxImpl';
import { qualityScale } from '../src/tracks/scenery/kit/types';
import type { QualityPreset } from '../src/core/types';

const win = window as unknown as Record<string, unknown>;

const params = new URLSearchParams(location.search);
const quality = (params.get('q') ?? 'ultra') as QualityPreset;
const T = Number(params.get('t') ?? '3.4');

const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(1);
document.body.appendChild(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color('#6fb4d8');
scene.fog = new THREE.Fog('#9ed6ee', 120, 900);
const hemi = new THREE.HemisphereLight('#bfe4ff', '#35506a', 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff0d4', 3);
sun.position.set(-40, 60, 30);
scene.add(sun);

const water = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 400),
  new THREE.MeshStandardNodeMaterial({ color: '#0a5e7a', roughness: 0.3 }),
);
water.rotation.x = -Math.PI / 2;
scene.add(water);

const fx = createFxLibrary(qualityScale(quality));

// cliff wall behind the waterfalls
const rock = new THREE.Mesh(new THREE.BoxGeometry(80, 40, 6), new THREE.MeshStandardNodeMaterial({ color: '#8a7a66', roughness: 0.9 }));
rock.position.set(-14, 20, -4);
scene.add(rock);

// waterfalls: single sheet + stepped
const w1 = fx.waterfall({ width: 14, height: 36 });
w1.position.set(-30, 36, -0.5);
scene.add(w1);
const w2 = fx.waterfall({ width: 16, height: 36, steps: 4, bow: 3, foam: 0.7 });
w2.position.set(-8, 36, -0.5);
scene.add(w2);
const w3 = fx.waterfall({ width: 8, height: 24, tint: '#8fe9f0', foam: 0.3 });
w3.position.set(10, 24, -0.5);
scene.add(w3);

// mist at the base of the first waterfall
const m1 = fx.mist({ radius: 8, height: 18, density: 1 });
m1.position.set(-30, 0, 3);
scene.add(m1);
const m2 = fx.mist({ radius: 8, height: 18, density: 1 });
m2.position.set(-8, 0, 7);
scene.add(m2);

// rainbow arc
const rb = fx.rainbowArc({ radius: 12, thickness: 4, intensity: 1.1 });
rb.position.set(-18, 6, 14);
scene.add(rb);

const rb2 = new THREE.Mesh(new THREE.TorusGeometry(9, 0.8, 6, 48, Math.PI), fx.rainbow(0.9));
rb2.position.set(4, 6, 12);
scene.add(rb2);

// beams: gold beacon + cyan shaft + warm cone
const b1 = fx.beam({ radiusBottom: 0.9, radiusTop: 0.9, height: 160, color: '#ffd000', intensity: 3.5, flicker: 0.1 });
b1.position.set(26, 0, 6);
scene.add(b1);
const b2 = fx.beam({ radiusBottom: 1.5, radiusTop: 6, height: 40, color: '#ffa840', intensity: 2.2, flicker: 0.25 });
b2.position.set(36, 0, 14);
scene.add(b2);

// flames
for (let i = 0; i < 3; i++) {
  const f = fx.flame({ height: 4 + i, width: 1.6, color: i === 2 ? '#3aa0ff' : '#ff7a1a', intensity: 1.8 });
  f.position.set(44 + i * 3, 0.2, 4);
  scene.add(f);
}

// banners
const banners = [];
for (let i = 0; i < 9; i++) {
  banners.push({
    x: -40 + i * 4.4, y: 12, z: 22, yaw: 0, width: 3.4, height: 8,
    colorA: i % 2 ? '#17c4e0' : '#e6b422', colorB: '#ffffff', stripes: 5, flutter: 1,
  });
}
const cl = fx.clothBatch(banners);
scene.add(cl);
const bar = new THREE.Mesh(new THREE.BoxGeometry(42, 0.5, 0.5), new THREE.MeshStandardNodeMaterial({ color: '#17191d' }));
bar.position.set(-22, 12.2, 22);
scene.add(bar);
const single = fx.cloth({ width: 4, height: 6, colorA: '#e6b422', colorB: '#17191d', stripes: 7, flutter: 1.3 });
single.position.set(30, 10, 22);
scene.add(single);

// pulse strips
const strip = new THREE.Mesh(new THREE.BoxGeometry(24, 0.3, 0.6), fx.pulseStrip('#ff9b26', 0.6, 3));
strip.position.set(40, 1.2, 22);
const sp = strip.geometry.getAttribute('uv');
for (let i = 0; i < sp.count; i++) sp.setX(i, sp.getX(i) * 3);
scene.add(strip);

const cam = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.5, 2000);
const VIEWS: Record<string, [number[], number[]]> = {
  all: [[6, 16, 78], [2, 14, 0]],
  falls: [[-14, 14, 48], [-14, 14, 0]],
  flames: [[46, 4, 18], [46, 3, 4]],
  cloth: [[-6, 8, 44], [-6, 8, 22]],
  beam: [[22, 6, 40], [30, 20, 6]],
  strip: [[40, 4, 32], [40, 1, 22]],
};
const [cp, ct] = VIEWS[params.get('view') ?? 'all'] ?? VIEWS.all!;
cam.position.set(cp![0]!, cp![1]!, cp![2]!);
cam.lookAt(ct![0]!, ct![1]!, ct![2]!);
fx.update(T, cam);
for (let i = 0; i < 3; i++) await renderer.renderAsync(scene, cam);

const info = {
  backend: renderer.backend.constructor.name,
  calls: renderer.info.render.calls,
  triangles: renderer.info.render.triangles,
};
win.__info = info;
console.log('[smoke]', JSON.stringify(info));
win.__ready = true;
