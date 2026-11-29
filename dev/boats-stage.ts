/**
 * Shared studio rig for dev/boats.html (single craft) and dev/boats-sheet.html (all 9 on a grid).
 * Dev tooling only: nothing in src/ imports this.
 *
 * Provides: renderer + scene + camera, dusk-gradient background, PMREM studio environment (strip lights),
 * camera-relative key/rim lights, a cheap reflective water plane (TSL `reflector`), optional bloom through
 * `RenderPipeline` + `BloomNode`, camera framing, a morph spring and boat statistics.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, uniform, positionLocal, positionWorld, cameraPosition,
  normalize, dot, mix, smoothstep, pow, exp, max, clamp, cos, reflect, reflector, pass,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { BoatVisualFrame, IBoatVisual } from '../src/core/contracts';

export const DEG = Math.PI / 180;

// ───────────────────────────── query helpers ─────────────────────────────

export function readNumber(q: URLSearchParams, key: string, def: number, lo: number, hi: number): number {
  const raw = q.get(key);
  if (raw === null || raw === '') return def;
  const v = Number(raw);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
}

export function readFlag(q: URLSearchParams, key: string, def: boolean): boolean {
  const raw = q.get(key);
  if (raw === null || raw === '') return def;
  return !(raw === '0' || raw === 'false' || raw === 'off' || raw === 'no');
}

export function clampNum(v: unknown, lo: number, hi: number, def: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
}

export type BackendChoice = 'auto' | 'webgl' | 'webgpu';

export function readBackend(q: URLSearchParams): BackendChoice {
  const b = q.get('backend');
  return b === 'webgl' || b === 'webgpu' ? b : 'auto';
}

// ───────────────────────────── views ─────────────────────────────

export type ViewName = 'front' | 'side' | 'rear' | 'top' | 'three4';
export const VIEW_NAMES: readonly ViewName[] = ['front', 'side', 'rear', 'top', 'three4'];

/** az: degrees from the bow (-Z) toward starboard (+X); el: degrees above the horizon (90 = straight down, bow up). */
export interface ViewDef { az: number; el: number }

export const SINGLE_VIEWS: Readonly<Record<ViewName, ViewDef>> = {
  front: { az: 0, el: 7 },
  side: { az: 90, el: 3.5 },
  rear: { az: 180, el: 8 },
  top: { az: 0, el: 90 },
  three4: { az: 38, el: 22 },
};

/** Contact sheets look down more steeply so that the rows of boats do not hide each other. */
export const SHEET_VIEWS: Readonly<Record<ViewName, ViewDef>> = {
  front: { az: 0, el: 26 },
  side: { az: 90, el: 22 },
  rear: { az: 180, el: 26 },
  top: { az: 0, el: 90 },
  three4: { az: 38, el: 30 },
};

export function parseView(v: unknown, def: ViewName): ViewName {
  return (VIEW_NAMES as readonly string[]).includes(String(v)) ? (v as ViewName) : def;
}

// ───────────────────────────── camera framing ─────────────────────────────

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _d = new THREE.Vector3();
const _up = new THREE.Vector3();
const _p = new THREE.Vector3();

function viewBasis(azRad: number, elRad: number): void {
  // _d = unit vector from the target toward the camera; _up = camera up; _f = forward; _r = right.
  const ce = Math.cos(elRad);
  _d.set(Math.sin(azRad) * ce, Math.sin(elRad), -Math.cos(azRad) * ce);
  if (elRad >= 89 * DEG) _up.set(Math.sin(azRad), 0, -Math.cos(azRad)); // top view: bow toward the top of the screen
  else _up.set(0, 1, 0);
  _f.copy(_d).negate();
  _r.crossVectors(_f, _up).normalize();
  _u.crossVectors(_r, _f);
}

/** Smallest camera distance (along the view direction) that keeps every point inside +-margin of the frame. */
function fitDistanceAt(
  points: readonly THREE.Vector3[], target: THREE.Vector3, azRad: number, elRad: number,
  tanV: number, tanH: number, mx: number, my: number,
): number {
  viewBasis(azRad, elRad);
  let dist = 1;
  for (const pt of points) {
    _p.copy(pt).sub(target);
    const x = Math.abs(_p.dot(_r));
    const y = Math.abs(_p.dot(_u));
    const z = _p.dot(_f); // depth offset toward the far side
    dist = Math.max(dist, x / (mx * tanH) - z, y / (my * tanV) - z);
  }
  return dist;
}

export interface CameraRig {
  target: THREE.Vector3;
  /** World-space points the frame must contain (already rotated into world space). */
  points: readonly THREE.Vector3[];
  view: ViewDef;
  /** Extra azimuth, radians (turntable + user drag). */
  orbit: number;
  userEl: number;
  /** true: keep the distance constant for every azimuth (turntable). */
  sweep: boolean;
  zoom: number;
  /** Frame fill, 0..1, horizontal / vertical. */
  fillX: number;
  fillY: number;
  /** Re-aim so the projected point cloud is centred (contact sheet); `bottomPad` keeps that fraction (NDC, 0..1) free at the bottom for labels. */
  autoCenter?: boolean;
  bottomPad?: number;
}

const _t = new THREE.Vector3();

export function placeCamera(camera: THREE.PerspectiveCamera, rig: CameraRig): number {
  const tanV = Math.tan(camera.fov * DEG * 0.5);
  const tanH = tanV * camera.aspect;
  const top = rig.view.el >= 89;
  const az = rig.view.az * DEG + rig.orbit;
  const el = top ? Math.PI / 2 : THREE.MathUtils.clamp(rig.view.el * DEG + rig.userEl, -3 * DEG, 88 * DEG);
  const pad = rig.autoCenter ? (rig.bottomPad ?? 0) : 0;
  const fillY = rig.fillY - pad * 0.5;
  _t.copy(rig.target);
  let dist = 1;
  const iterations = rig.autoCenter ? 4 : 1;
  for (let it = 0; it < iterations; it++) {
    if (rig.sweep) {
      dist = 1;
      for (let i = 0; i < 12; i++) {
        dist = Math.max(dist, fitDistanceAt(rig.points, _t, az + i * (Math.PI / 6), el, tanV, tanH, rig.fillX, fillY));
      }
    } else {
      dist = fitDistanceAt(rig.points, _t, az, el, tanV, tanH, rig.fillX, fillY);
    }
    dist /= Math.max(0.05, rig.zoom);
    if (!rig.autoCenter) break;
    // project the cloud with the current pose and move the aim point so that its bounding box is centred
    viewBasis(az, el);
    let minX = 1e9; let maxX = -1e9; let minY = 1e9; let maxY = -1e9;
    for (const pt of rig.points) {
      _p.copy(pt).sub(_t);
      const z = _p.dot(_f) + dist;
      const nx = _p.dot(_r) / (z * tanH);
      const ny = _p.dot(_u) / (z * tanV);
      if (nx < minX) minX = nx; if (nx > maxX) maxX = nx;
      if (ny < minY) minY = ny; if (ny > maxY) maxY = ny;
    }
    const dx = (minX + maxX) * 0.5;
    const dy = (minY + maxY) * 0.5 - pad * 0.5;
    if (Math.abs(dx) < 0.003 && Math.abs(dy) < 0.003) break;
    _t.addScaledVector(_r, dx * dist * tanH).addScaledVector(_u, dy * dist * tanV);
  }
  viewBasis(az, el);
  camera.position.copy(_t).addScaledVector(_d, dist);
  camera.up.copy(_up);
  camera.lookAt(_t);
  camera.updateMatrixWorld(true);
  return dist;
}

/** The 8 corners of a box, rotated about Y by `yaw` and moved to (cx, cz). Writes into `out` starting at `at`. */
export function boxCorners(
  out: THREE.Vector3[], at: number, hw: number, y0: number, y1: number, hl: number, yaw: number, cx: number, cz: number,
): void {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  let i = at;
  for (const sx of [-1, 1]) for (const sy of [y0, y1]) for (const sz of [-1, 1]) {
    const lx = sx * hw;
    const lz = sz * hl;
    out[i++].set(cx + lx * c + lz * s, sy, cz - lx * s + lz * c);
  }
}

export function makePoints(n: number): THREE.Vector3[] {
  return Array.from({ length: n }, () => new THREE.Vector3());
}

/** Extents (half width, height, half length) of a craft used for framing: spec based, widened by the real geometry. */
export function measureFitBox(visual: IBoatVisual): { hw: number; hh: number; hl: number } {
  const spec = visual.spec;
  const hl = spec.length * 0.5 * 1.04;
  let hw = Math.max(spec.beam * 0.5 * 1.15, 1.1);
  let hh = Math.max(spec.length * 0.17, 1.4);
  try {
    const f: BoatVisualFrame = {
      dt: 1 / 60, time: 0, morph: 0, overdrive: false, fuel01: 0.7, wetness: 0, steer: 0, throttle: 0.5, airborne: false, speed01: 0.5,
    };
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    for (const m of [0, 1.1]) {
      f.morph = m;
      f.overdrive = m > 0.5;
      for (let i = 0; i < 4; i++) { f.time += f.dt; visual.update(f); }
      visual.root.updateMatrixWorld(true);
      tmp.makeEmpty().expandByObject(visual.root);
      box.union(tmp);
    }
    if (!box.isEmpty()) {
      hw = THREE.MathUtils.clamp(Math.max(Math.abs(box.min.x), Math.abs(box.max.x)) * 1.05, hw, spec.beam * 1.9);
      hh = THREE.MathUtils.clamp(box.max.y * 1.1, hh, spec.length * 0.3);
    }
  } catch (e) {
    console.warn('measureFitBox: falling back to spec extents', e);
  }
  return { hw, hh, hl };
}

// ───────────────────────────── morph spring ─────────────────────────────

/** Under-damped spring used by anim=1 (omega ~28 rad/s, zeta ~0.45); the result is clamped to the game's 1.12 ceiling. */
export class MorphSpring {
  x = 0;
  v = 0;
  target = 0;
  private timer = 0;
  constructor(public omega = 28, public zeta = 0.45, public period = 1.6) {}

  reset(x: number): void { this.x = x; this.v = 0; this.target = 1; this.timer = 0; }

  step(dt: number): number {
    this.timer += dt;
    while (this.timer >= this.period) { this.timer -= this.period; this.target = this.target > 0.5 ? 0 : 1; }
    const h = 1 / 240;
    let left = Math.min(dt, 0.1);
    const w2 = this.omega * this.omega;
    const c = 2 * this.zeta * this.omega;
    while (left > 1e-6) {
      const s = Math.min(h, left);
      this.v += (-w2 * (this.x - this.target) - c * this.v) * s;
      this.x += this.v * s;
      left -= s;
    }
    // hard stops at the game's limits (0 stowed, 1.12 overshoot ceiling)
    if (this.x > 1.12) { this.x = 1.12; this.v = Math.min(this.v, 0); }
    if (this.x < 0) { this.x = 0; this.v = Math.max(this.v, 0); }
    return this.x;
  }
}

export function makeFrame(): BoatVisualFrame {
  return {
    dt: 1 / 60, time: 0, morph: 0, overdrive: false, fuel01: 0.7, wetness: 0.3, steer: 0, throttle: 0.5, airborne: false, speed01: 0.6,
  };
}

// ───────────────────────────── statistics ─────────────────────────────

export interface BoatStats { meshes: number; drawCalls: number; triangles: number; materials: number; objects: number }

/** Draw calls / triangles of the visible hierarchy under `root` for ONE pass (the studio renders it twice: mirror + main). */
export function boatStats(root: THREE.Object3D | null | undefined): BoatStats {
  const out: BoatStats = { meshes: 0, drawCalls: 0, triangles: 0, materials: 0, objects: 0 };
  if (!root) return out;
  const mats = new Set<THREE.Material>();
  root.traverseVisible((o) => {
    out.objects++;
    const m = o as THREE.Mesh;
    if (!(m.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) || !m.geometry) return;
    const geo = m.geometry;
    const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1;
    const perVert = (m as THREE.Mesh).isMesh ? 3 : 1;
    const index = geo.index;
    const count = index ? index.count : (geo.attributes.position?.count ?? 0);
    const mat = m.material;
    out.meshes++;
    if (Array.isArray(mat)) {
      for (const mm of mat) mats.add(mm);
      const groups = geo.groups.length ? geo.groups : [{ start: 0, count, materialIndex: 0 }];
      for (const g of groups) {
        const gm = mat[g.materialIndex ?? 0];
        if (!gm || !gm.visible) continue;
        out.drawCalls++;
        out.triangles += (Math.min(g.count, count) / perVert) * inst;
      }
    } else {
      mats.add(mat);
      out.drawCalls++;
      out.triangles += (count / perVert) * inst;
    }
  });
  out.materials = mats.size;
  return out;
}

// ───────────────────────────── HUD / waiting helpers ─────────────────────────────

export function makeHud(): HTMLDivElement {
  const el = document.createElement('div');
  el.id = 'hud';
  el.style.cssText = [
    'position:fixed', 'left:12px', 'top:10px', 'z-index:5', 'pointer-events:none',
    'font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace', 'color:#e9f3ff', 'letter-spacing:.02em',
    'background:rgba(6,12,22,.55)', 'border:1px solid rgba(160,200,255,.22)', 'border-radius:6px', 'padding:6px 9px',
    'text-shadow:0 1px 2px rgba(0,0,0,.8)', 'white-space:pre',
  ].join(';');
  document.body.appendChild(el);
  return el;
}

// ───────────────────────────── palette ─────────────────────────────

const lin = (hex: string): THREE.Color => new THREE.Color(hex);
const c3 = (hex: string, gain = 1) => { const c = lin(hex); return vec3(c.r * gain, c.g * gain, c.b * gain); };

/** Direction toward the low dusk sun: port-bow quarter, 5 degrees up. Outside the frame of every preset view, its glow still lights the sky. */
export const SUN_DIR = new THREE.Vector3(-0.7, 0.085, -0.7).normalize();

/** Sky colour for a world direction node: dusk-blue zenith, violet mid, warm horizon band, dark water below. */
function skyColor(dir: THREE.Node<'vec3'>) {
  const h = dir.y;
  const t = clamp(h, 0, 1);
  const horizon = c3('#ff9d5c', 1.55);
  const band = c3('#e07a8e', 0.72);
  const mid = c3('#2f4fa0', 0.95);
  const upper = c3('#142a66', 0.9);
  const zenith = c3('#070d2e', 0.9);
  let col = mix(horizon, band, smoothstep(0.0, 0.035, t));
  col = mix(col, mid, smoothstep(0.03, 0.22, t));
  col = mix(col, upper, smoothstep(0.2, 0.55, t));
  col = mix(col, zenith, smoothstep(0.5, 1.0, t));
  const below = c3('#0a2f3c', 0.9);
  col = mix(col, below, smoothstep(0.0, 0.35, h.negate()));
  const sd = max(dot(dir, vec3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z)), 0);
  const sun = pow(sd, 700).mul(5).add(pow(sd, 36).mul(0.55)).add(pow(sd, 5).mul(0.22));
  return col.add(c3('#ffd2a1').mul(sun));
}

// ───────────────────────────── studio environment (PMREM) ─────────────────────────────

function buildEnvironment(renderer: THREE.WebGPURenderer): THREE.Texture {
  const env = new THREE.Scene();

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(120, 48, 24),
    Object.assign(new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide }), {
      colorNode: Fn(() => vec4(skyColor(normalize(positionLocal)), 1))(),
    }),
  );
  env.add(dome);

  const strip = (hex: string, gain: number, w: number, h: number, x: number, y: number, z: number): void => {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    m.colorNode = c3(hex, gain);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    env.add(mesh);
  };
  // Overhead softbox, two tall side strips (cool port, warm starboard), long horizon strips fore and aft.
  strip('#fff4e6', 1.7, 46, 46, 0, 62, 0);
  strip('#bcd6ff', 6.5, 7, 34, -52, 14, -6);
  strip('#ffd9aa', 5.5, 7, 34, 52, 14, -10);
  strip('#e8f2ff', 4.2, 80, 3.2, 0, 9, 55);
  strip('#ffe2c0', 3.6, 80, 3.2, 0, 7, -58);
  strip('#ffffff', 3.2, 18, 2.4, 30, 38, 28);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.012, 0.1, 400);
  pmrem.dispose();
  env.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
  });
  return rt.texture;
}

// ───────────────────────────── water ─────────────────────────────

interface Ripple { dx: number; dz: number; k: number; w: number; a: number }
const RIPPLES: readonly Ripple[] = [
  { dx: 0.80, dz: 0.60, k: 1.9, w: 1.35, a: 0.020 },
  { dx: -0.50, dz: 0.87, k: 3.1, w: 1.75, a: 0.012 },
  { dx: 0.20, dz: -0.98, k: 5.0, w: 2.30, a: 0.006 },
  { dx: -0.93, dz: -0.36, k: 8.0, w: 3.00, a: 0.0028 },
  { dx: 0.64, dz: -0.77, k: 12.5, w: 3.8, a: 0.0012 },
];

export interface Water {
  mesh: THREE.Mesh;
  target: THREE.Object3D;
  uTime: THREE.UniformNode<'float', number>;
  uPool: THREE.UniformNode<'float', number>;
  /** Distance from the camera at which the water starts to blend into the horizon colour. */
  uFarStart: THREE.UniformNode<'float', number>;
  dispose(): void;
}

function createWater(reflScale: number): Water {
  const refl = reflector({ resolutionScale: reflScale });
  refl.target.rotateX(-Math.PI / 2);

  const uTime = uniform(0);
  const uPool = uniform(11); // radius of the lighter "studio pool" under the boat(s), m
  const uFarStart = uniform(190);

  const px = positionWorld.x;
  const pz = positionWorld.z;
  let gx: THREE.Node<'float'> = float(0);
  let gz: THREE.Node<'float'> = float(0);
  for (const r of RIPPLES) {
    const phase = px.mul(r.dx * r.k).add(pz.mul(r.dz * r.k)).add(uTime.mul(r.w));
    const c = cos(phase).mul(r.a * r.k);
    gx = gx.add(c.mul(r.dx));
    gz = gz.add(c.mul(r.dz));
  }
  // fade ripples with distance from the camera to avoid shimmer / aliasing near the horizon
  const dx = positionWorld.x.sub(cameraPosition.x);
  const dz = positionWorld.z.sub(cameraPosition.z);
  const camDist = dx.mul(dx).add(dz.mul(dz)).sqrt();
  const near = mix(float(1), float(0.05), smoothstep(6, 40, camDist));
  gx = gx.mul(near);
  gz = gz.mul(near);

  refl.uvNode = refl.uvNode!.add(vec2(gx, gz).mul(0.3));

  const V = normalize(cameraPosition.sub(positionWorld));
  const N = normalize(vec3(gx.negate(), 1, gz.negate()));
  const cosT = clamp(dot(N, V), 0, 1);
  const f0 = float(0.26);
  const fres = f0.add(float(1).sub(f0).mul(pow(float(1).sub(cosT), 5)));

  const r2 = px.mul(px).add(pz.mul(pz));
  const pool = exp(r2.negate().div(uPool.mul(uPool).mul(2)));
  const body = mix(c3('#05222d'), c3('#0f6070'), pool.mul(0.85));

  const R = reflect(V.negate(), N);
  const sunGlint = pow(max(dot(R, vec3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z)), 0), 900).mul(4);

  let col = mix(body, refl.rgb.mul(1.08), clamp(fres, 0, 1));
  col = col.add(c3('#ffe3bf').mul(sunGlint));
  // blend into the horizon colour far away so that the plane edge never shows
  const far = smoothstep(uFarStart, uFarStart.add(330), positionWorld.xz.sub(cameraPosition.xz).length());
  col = mix(col, skyColor(normalize(vec3(dx, 0.0005, dz))), far);

  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = vec4(col, 1);
  material.fog = false;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400, 1, 1), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.frustumCulled = false;
  mesh.name = 'studioWater';

  return {
    mesh, target: refl.target, uTime, uPool, uFarStart,
    dispose() { mesh.geometry.dispose(); material.dispose(); refl.dispose(); },
  };
}

// ───────────────────────────── stage ─────────────────────────────

export interface StageOptions {
  container: HTMLElement;
  backend: BackendChoice;
  /** Pixel-ratio multiplier on top of devicePixelRatio (capped at 2). */
  res: number;
  bloom: boolean;
  exposure: number;
  /** MSAA on the main target (default true). */
  aa?: boolean;
  /** Mirror resolution scale (default 0.6). */
  reflScale?: number;
  /** Vertical field of view in degrees (default 32). */
  fov?: number;
}

export interface FrameInfo { drawCalls: number; triangles: number; frameCalls: number; backend: 'webgpu' | 'webgl2'; bloomActive: boolean }

export interface Stage {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  water: Water;
  backend: 'webgpu' | 'webgl2';
  setBloom(on: boolean): void;
  setExposure(v: number): void;
  setRes(v: number): void;
  /** Aim the lights relative to the camera (call after the camera was placed). */
  updateLights(target: THREE.Vector3): void;
  resize(): void;
  /** Renders one frame and returns the renderer.info totals of that frame (mirror pass + scene + post included). */
  render(time: number): FrameInfo;
  dispose(): void;
}

export async function createStage(opts: StageOptions): Promise<Stage> {
  const renderer = new THREE.WebGPURenderer({
    antialias: opts.aa !== false,
    forceWebGL: opts.backend === 'webgl',
    powerPreference: 'high-performance',
  });
  renderer.info.autoReset = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = opts.exposure;
  let res = opts.res;
  const applyPixelRatio = () => renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1) * res);
  applyPixelRatio();
  renderer.setSize(window.innerWidth, window.innerHeight);
  const canvas = renderer.domElement;
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block';
  opts.container.appendChild(canvas);
  await renderer.init();
  const backend: 'webgpu' | 'webgl2' = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(opts.fov ?? 32, window.innerWidth / window.innerHeight, 0.1, 3000);

  // background: direction-based dusk gradient (also what the mirror reflects)
  scene.backgroundNode = Fn(() => skyColor(normalize(positionLocal)))();

  const envTex = buildEnvironment(renderer);
  scene.environment = envTex;
  scene.environmentIntensity = 0.9;

  const key = new THREE.DirectionalLight(0xffd8b0, 2.3);
  const rim = new THREE.DirectionalLight(0x8fb8ff, 2.0);
  const fill = new THREE.DirectionalLight(0xbfd6ff, 0.55);
  scene.add(key, key.target, rim, rim.target, fill, fill.target);

  const water = createWater(opts.reflScale ?? 0.6);
  scene.add(water.mesh, water.target);

  // post: scene pass + bloom (HDR values above 1 glow), tone mapping applied by the pipeline output
  let pipeline: THREE.RenderPipeline | null = null;
  let bloomWanted = opts.bloom;
  let bloomBroken = false;
  const buildPipeline = (): void => {
    try {
      const scenePass = pass(scene, camera);
      const colorTex = scenePass.getTextureNode('output');
      const glow = bloom(colorTex, 0.28, 0.5, 1.3);
      pipeline = new THREE.RenderPipeline(renderer);
      pipeline.outputNode = colorTex.add(glow);
    } catch (e) {
      console.error('bloom pipeline setup failed, rendering without bloom:', e);
      bloomBroken = true;
      pipeline = null;
    }
  };
  if (bloomWanted) buildPipeline();

  const _right = new THREE.Vector3();
  const _toCam = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);

  const stage: Stage = {
    renderer, scene, camera, water, backend,
    setBloom(on) {
      bloomWanted = on;
      if (on && !pipeline && !bloomBroken) buildPipeline();
    },
    setExposure(v) { renderer.toneMappingExposure = v; },
    setRes(v) { res = v; applyPixelRatio(); renderer.setSize(window.innerWidth, window.innerHeight); },
    updateLights(target) {
      // camera-relative rig: every view gets a warm key from the camera's front-right-above and a cool rim from behind-left
      water.uFarStart.value = Math.max(190, camera.position.distanceTo(target) * 1.7);
      camera.getWorldDirection(_fwd);
      _fwd.y = 0;
      if (_fwd.lengthSq() < 1e-4) { _fwd.copy(camera.up).setY(0).negate(); }
      _fwd.normalize();
      _right.crossVectors(_fwd, Y).normalize();
      _toCam.copy(_fwd).negate();
      key.position.copy(target).addScaledVector(_right, 6).addScaledVector(Y, 9).addScaledVector(_toCam, 5);
      key.target.position.copy(target);
      rim.position.copy(target).addScaledVector(_right, -8).addScaledVector(Y, 4).addScaledVector(_toCam, -9);
      rim.target.position.copy(target);
      fill.position.copy(target).addScaledVector(_right, -5).addScaledVector(Y, 2).addScaledVector(_toCam, 7);
      fill.target.position.copy(target);
    },
    resize() {
      renderer.setSize(window.innerWidth, window.innerHeight);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
    },
    render(time) {
      water.uTime.value = time;
      renderer.info.reset();
      let usedBloom = false;
      if (bloomWanted && pipeline && !bloomBroken) {
        try { pipeline.render(); usedBloom = true; } catch (e) {
          console.error('bloom render failed, falling back to plain render:', e);
          bloomBroken = true;
          pipeline = null;
          renderer.info.reset();
        }
      }
      if (!usedBloom) renderer.render(scene, camera);
      const r = renderer.info.render;
      return { drawCalls: r.drawCalls, triangles: r.triangles, frameCalls: r.frameCalls, backend, bloomActive: usedBloom };
    },
    dispose() {
      pipeline?.dispose();
      water.dispose();
      envTex.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
  window.addEventListener('resize', () => stage.resize());
  return stage;
}

/** Resolves after `n` rendered frames (counted by the caller through `frameCounter()`). */
export function waitFrames(frameCounter: () => number, n: number, timeoutMs = 30000): Promise<void> {
  const start = frameCounter();
  const t0 = performance.now();
  return new Promise((resolve) => {
    const tick = (): void => {
      if (frameCounter() - start >= n || performance.now() - t0 > timeoutMs) { resolve(); return; }
      setTimeout(tick, 8);
    };
    tick();
  });
}
