/**
 * Single-craft dev studio.  dev/boats.html?boat=<id>&morph=<0..1.12>&livery=<0|1|2|3>&view=<front|side|rear|top|three4>
 *
 *   boat       valkyrie | ironclad | sunrunner | barracuda | trident | corsair | spectre | kraken | phantom | manta
 *   morph      0..1.12 (overdrive transformation)           livery  0..2 factory, 3 = iridescent gold champion (gold=true)
 *   view       front (bow toward camera) | side (starboard) | rear | top (bow up) | three4 (front three-quarter, 22 deg up)
 *   detail     hero | rival                                  od      0|1 overdrive flag (default morph > 0.5)
 *   fuel       0..1 (0.7)   wet 0..1 (0.3)   throttle 0..1 (od ? 1 : 0.5)   speed 0..1 (0.6)
 *   spin       extra boat yaw in degrees                     turntable 0|1 (default 1 unless `view` is given)
 *   bloom      0|1 (1)      anim 0|1 (spring oscillation 0 -> 1 -> 0, omega 28, zeta 0.45, retarget every 1.6 s)
 *   zoom       framing multiplier (1)    t  fixed sim time in seconds (default: running clock)
 *   omega 28 / zeta 0.45 / period 1.6   spring constants of anim=1 (zeta ~0.54 gives an unclamped 1.12 peak)
 *   overlay    0|1 (1)      res pixel-ratio multiplier (1)    exposure (1)    backend  auto|webgl|webgpu
 *   keys: [ ] previous/next boat, M toggle morph, T turntable, drag = orbit, wheel = zoom
 *
 * Automation: window.__studio = { ready, set(params), params, stats(), visual }, window.__ready = true after the first frames.
 */
import * as THREE from 'three/webgpu';
import { createBoatVisual } from '../src/boats/BoatMeshBuilder';
import { CRAFT_OVERRIDES, getCraft } from '../src/boats/crafts';
import { meshCraft, parseObj, rigCraft } from '../src/boats/crafts/meshCraft';
import { BOATS, BOAT_BY_ID } from '../src/boats/boatCatalog';
import type { BoatId } from '../src/core/types';
import type { BoatVisualFrame, IBoatVisual } from '../src/core/contracts';
import {
  DEG, SINGLE_VIEWS, MorphSpring, boatStats, boxCorners, clampNum, createStage, makeFrame, makeHud, makePoints,
  measureFitBox, parseView, placeCamera, readBackend, readFlag, readNumber, waitFrames,
} from './boats-stage';
import type { BoatStats, FrameInfo, ViewName } from './boats-stage';

export interface StudioParams {
  boat: BoatId;
  morph: number;
  livery: number;
  view: ViewName;
  detail: 'hero' | 'rival';
  /** null = automatic (morph > 0.5) */
  od: 0 | 1 | null;
  fuel: number;
  wet: number;
  /** null = automatic (od ? 1 : 0.5) */
  throttle: number | null;
  spin: number;
  turntable: boolean;
  bloom: boolean;
  anim: boolean;
  speed: number;
  /** fixed simulation time in seconds, null = running clock */
  time: number | null;
  overlay: boolean;
  zoom: number;
  res: number;
  exposure: number;
}

export interface StudioStats extends FrameInfo {
  frames: number;
  /** One pass over the visible craft hierarchy (the studio draws it twice per frame: mirror + main). */
  boat: BoatStats;
}

export interface StudioApi {
  ready: Promise<void>;
  set(params: Partial<StudioParams>): Promise<void>;
  readonly params: StudioParams;
  stats(): StudioStats;
  readonly visual: IBoatVisual | null;
  /** The preallocated frame most recently fed to visual.update() (morph, overdrive, ...). */
  readonly frame: BoatVisualFrame;
  /** Debug access to the studio camera / scene / renderer (valid after `ready`). */
  readonly camera: THREE.PerspectiveCamera;
  readonly scene: THREE.Scene;
  readonly renderer: THREE.WebGPURenderer;
}

declare global {
  interface Window { __studio?: StudioApi; __ready?: boolean }
}

const TURN_RATE = 0.32; // rad/s
const TARGET_Y = 0.3;

function parseBoat(v: unknown): BoatId {
  return typeof v === 'string' && v in BOAT_BY_ID ? (v as BoatId) : 'valkyrie';
}

function paramsFromQuery(q: URLSearchParams): StudioParams {
  const hasView = q.has('view');
  return {
    boat: parseBoat(q.get('boat')),
    morph: readNumber(q, 'morph', 0, 0, 1.12),
    livery: Math.round(readNumber(q, 'livery', 0, 0, 3)),
    view: parseView(q.get('view'), 'three4'),
    detail: q.get('detail') === 'rival' ? 'rival' : 'hero',
    od: q.has('od') ? (readFlag(q, 'od', false) ? 1 : 0) : null,
    fuel: readNumber(q, 'fuel', 0.7, 0, 1),
    wet: readNumber(q, 'wet', 0.3, 0, 1),
    throttle: q.has('throttle') ? readNumber(q, 'throttle', 0.5, 0, 1) : null,
    spin: readNumber(q, 'spin', 0, -3600, 3600),
    turntable: readFlag(q, 'turntable', !hasView),
    bloom: readFlag(q, 'bloom', true),
    anim: readFlag(q, 'anim', false),
    speed: readNumber(q, 'speed', 0.6, 0, 1),
    time: q.has('t') ? readNumber(q, 't', 0, 0, 1e6) : null,
    overlay: readFlag(q, 'overlay', true),
    zoom: readNumber(q, 'zoom', 1, 0.2, 5),
    res: readNumber(q, 'res', 1, 0.25, 2),
    exposure: readNumber(q, 'exposure', 1, 0.2, 3),
  };
}

const q = new URLSearchParams(location.search);
const params = paramsFromQuery(q);

let resolveReady!: () => void;
let rejectReady!: (e: unknown) => void;
const ready = new Promise<void>((res, rej) => { resolveReady = res; rejectReady = rej; });
ready.catch(() => { /* reported via console.error below */ });

let visual: IBoatVisual | null = null;
let frames = 0;
let lastInfo: FrameInfo = { drawCalls: 0, triangles: 0, frameCalls: 0, backend: 'webgl2', bloomActive: false };

const api: StudioApi = {
  ready,
  set: (p) => setParams(p),
  params,
  stats: () => ({ ...lastInfo, frames, boat: boatStats(visual?.root) }),
  get visual() { return visual; },
  get frame() { return frame; },
  get camera() { return stage.camera; },
  get scene() { return stage.scene; },
  get renderer() { return stage.renderer; },
};
window.__studio = api;

type Stage = Awaited<ReturnType<typeof createStage>>;
let stage: Stage;

const frame = makeFrame();
const spring = new MorphSpring(readNumber(q, 'omega', 28, 5, 80), readNumber(q, 'zeta', 0.45, 0.1, 2), readNumber(q, 'period', 1.6, 0.3, 10));
const target = new THREE.Vector3(0, TARGET_Y, 0);
const fit = { hw: 1.6, hh: 1.6, hl: 4.5 };
const fitPoints = makePoints(8);
let orbit = 0;
let userAz = 0;
let userEl = 0;
let userZoom = 1;
let simTime = 0;
let lastReal = performance.now() / 1000;
let hud: HTMLDivElement;
let hudText = '';

function currentMorph(): number { return params.anim ? spring.x : params.morph; }
function currentOd(): boolean {
  if (params.od !== null) return params.od === 1;
  return params.anim ? spring.target > 0.5 : currentMorph() > 0.5;
}

function feed(dt: number, time: number): void {
  const od = currentOd();
  frame.dt = dt;
  frame.time = time;
  frame.morph = currentMorph();
  frame.overdrive = od;
  frame.fuel01 = params.fuel;
  frame.wetness = params.wet;
  frame.steer = 0;
  frame.throttle = params.throttle ?? (od ? 1 : 0.5);
  frame.airborne = false;
  frame.speed01 = params.speed;
  visual?.update(frame);
}

/** Lets any internal smoothing inside the visual converge on the current parameters. */
function settle(): void {
  if (!visual) return;
  const t0 = params.time ?? simTime;
  for (let i = 0; i < 40; i++) feed(1 / 60, Math.max(0, t0 - (39 - i) / 60)); // ends exactly at t0 so time never runs backwards
}

function disposeBoat(): void {
  if (!visual) return;
  stage.scene.remove(visual.root);
  try { visual.dispose(); } catch (e) { console.error('visual.dispose() threw:', e); }
  visual = null;
}

function buildBoat(): void {
  disposeBoat();
  const spec = BOAT_BY_ID[params.boat];
  const gold = params.livery === 3;
  try {
    visual = createBoatVisual(spec, { livery: gold ? 0 : params.livery, gold, detail: params.detail });
  } catch (e) {
    console.error(`createBoatVisual(${params.boat}) threw:`, e);
    visual = null;
    return;
  }
  stage.scene.add(visual.root);
  const box = measureFitBox(visual);
  fit.hw = box.hw; fit.hh = box.hh; fit.hl = box.hl;
  const wide = Math.max(fit.hw, spec.beam * 0.5);
  stage.water.uPool.value = Math.max(7, spec.length * 1.15 + wide * 0.4);
  settle();
}

async function compile(): Promise<void> {
  try {
    await Promise.race([
      stage.renderer.compileAsync(stage.scene, stage.camera),
      new Promise<void>((r) => setTimeout(r, 20000)),
    ]);
  } catch (e) {
    console.error('compileAsync failed:', e);
  }
}

async function setParams(p: Partial<StudioParams>): Promise<void> {
  await ready;
  const prev = { ...params };
  if (p.boat !== undefined) params.boat = parseBoat(p.boat);
  if (p.morph !== undefined) params.morph = clampNum(p.morph, 0, 1.12, params.morph);
  if (p.livery !== undefined) params.livery = Math.round(clampNum(p.livery, 0, 3, params.livery));
  if (p.view !== undefined) params.view = parseView(p.view, params.view);
  if (p.detail !== undefined) params.detail = p.detail === 'rival' ? 'rival' : 'hero';
  if (p.od !== undefined) params.od = p.od === null ? null : (Number(p.od) ? 1 : 0);
  if (p.fuel !== undefined) params.fuel = clampNum(p.fuel, 0, 1, params.fuel);
  if (p.wet !== undefined) params.wet = clampNum(p.wet, 0, 1, params.wet);
  if (p.throttle !== undefined) params.throttle = p.throttle === null ? null : clampNum(p.throttle, 0, 1, 0.5);
  if (p.spin !== undefined) params.spin = clampNum(p.spin, -3600, 3600, params.spin);
  if (p.speed !== undefined) params.speed = clampNum(p.speed, 0, 1, params.speed);
  if (p.time !== undefined) params.time = p.time === null ? null : clampNum(p.time, 0, 1e6, 0);
  if (p.zoom !== undefined) params.zoom = clampNum(p.zoom, 0.2, 5, params.zoom);
  if (p.overlay !== undefined) params.overlay = !!p.overlay;
  if (p.bloom !== undefined) params.bloom = !!p.bloom;
  if (p.anim !== undefined) params.anim = !!p.anim;
  if (p.exposure !== undefined) params.exposure = clampNum(p.exposure, 0.2, 3, params.exposure);
  if (p.res !== undefined) params.res = clampNum(p.res, 0.25, 2, params.res);
  // an explicit view without an explicit turntable means "fixed camera"
  params.turntable = p.turntable !== undefined ? !!p.turntable : (p.view !== undefined ? false : params.turntable);

  if (params.turntable !== prev.turntable || p.view !== undefined) orbit = 0;
  userAz = 0; userEl = 0; userZoom = 1;
  if (params.bloom !== prev.bloom) stage.setBloom(params.bloom);
  if (params.exposure !== prev.exposure) stage.setExposure(params.exposure);
  if (params.res !== prev.res) stage.setRes(params.res);
  if (params.anim && !prev.anim) spring.reset(params.morph);
  if (!params.anim && prev.anim) spring.x = params.morph;

  const rebuild = params.boat !== prev.boat || params.livery !== prev.livery || params.detail !== prev.detail;
  if (rebuild) { buildBoat(); await compile(); } else settle();
  await waitFrames(() => frames, 3);
}

function updateCamera(dt: number): void {
  if (params.turntable) orbit = (orbit + dt * TURN_RATE) % (Math.PI * 2);
  const yaw = params.spin * DEG;
  boxCorners(fitPoints, 0, fit.hw, -0.15, fit.hh, fit.hl, yaw, 0, 0);
  placeCamera(stage.camera, {
    target, points: fitPoints, view: SINGLE_VIEWS[params.view], orbit: orbit + userAz, userEl,
    sweep: params.turntable, zoom: params.zoom * userZoom, fillX: 0.9, fillY: 0.8,
  });
  stage.updateLights(target);
}

function updateHud(): void {
  hud.style.display = params.overlay ? 'block' : 'none';
  if (!params.overlay) return;
  const spec = BOAT_BY_ID[params.boat];
  const text =
    `${spec.name}  ${spec.hull} / ${spec.cls}\n` +
    `morph ${currentMorph().toFixed(2)}  od ${currentOd() ? 1 : 0}  view ${params.view}${params.turntable ? '*' : ''}\n` +
    `livery ${params.livery}${params.livery === 3 ? ' gold' : ''}  ${params.detail}  ${stage.backend}${lastInfo.bloomActive ? '+bloom' : ''}`;
  if (text !== hudText) { hudText = text; hud.textContent = text; }
}

let failed = false;
function tick(nowMs: number): void {
  requestAnimationFrame(tick);
  if (failed) return;
  const real = nowMs / 1000;
  const realDt = Math.min(0.05, Math.max(0, real - lastReal));
  lastReal = real;
  const fixed = params.time !== null;
  const dt = fixed ? 1 / 60 : realDt;
  simTime = fixed ? (params.time as number) : simTime + dt;
  if (params.anim) spring.step(dt);
  try {
    if (visual) {
      visual.root.rotation.y = params.spin * DEG;
      feed(dt, simTime);
    }
    updateCamera(dt);
    lastInfo = stage.render(simTime);
    updateHud();
  } catch (e) {
    failed = true;
    console.error('studio frame failed:', e);
    rejectReady(e);
    return;
  }
  frames++;
}

function installControls(): void {
  let drag = false;
  let lx = 0;
  let ly = 0;
  const el = stage.renderer.domElement;
  el.addEventListener('pointerdown', (e) => { drag = true; lx = e.clientX; ly = e.clientY; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointerup', () => { drag = false; });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    userAz -= (e.clientX - lx) * 0.006;
    userEl += (e.clientY - ly) * 0.004;
    lx = e.clientX; ly = e.clientY;
  });
  el.addEventListener('wheel', (e) => { userZoom = Math.min(4, Math.max(0.25, userZoom * Math.exp(-e.deltaY * 0.001))); e.preventDefault(); }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.key === '[' || e.key === ']') {
      const i = BOATS.findIndex((b) => b.id === params.boat);
      const next = BOATS[(i + (e.key === ']' ? 1 : BOATS.length - 1)) % BOATS.length];
      void setParams({ boat: next.id });
    } else if (e.key === 'm' || e.key === 'M') {
      void setParams({ morph: params.morph > 0.5 ? 0 : 1, anim: false });
    } else if (e.key === 't' || e.key === 'T') {
      void setParams({ turntable: !params.turntable });
    }
  });
}

async function main(): Promise<void> {
  hud = makeHud();
  stage = await createStage({ container: document.body, backend: readBackend(q), res: params.res, bloom: params.bloom, exposure: params.exposure,
    aa: readFlag(q, 'aa', true), reflScale: readNumber(q, 'refl', 0.6, 0.2, 1) });
  if (params.anim) spring.reset(params.morph);
  // ?model=<path of an OBJ under the project>: show that mesh as the chosen boat (see src/boats/crafts/meshCraft.ts).
  // With &rig=<rig JSON> the rig, nozzles and anchors come from the model too (a boat made entirely in Blender).
  const model = q.get('model');
  if (model) {
    const load = async (path: string): Promise<string> => {
      const res = await fetch(`/${path.replace(/^\/+/, '')}`);
      const text = await res.text();
      if (!res.ok || text.startsWith('<')) throw new Error(`not found: ${path}`);
      return text;
    };
    const text = await load(model);
    const rig = q.get('rig');
    CRAFT_OVERRIDES[params.boat] = rig ? rigCraft(JSON.parse(await load(rig)), parseObj(text)) : meshCraft(getCraft(params.boat), text);
  }
  buildBoat();
  await compile();
  installControls();
  requestAnimationFrame(tick);
  await waitFrames(() => frames, 3);
  window.__ready = true;
  resolveReady();
  console.log(`[studio] ready backend=${stage.backend} boat=${params.boat} bloom=${lastInfo.bloomActive}`);
}

main().catch((e) => {
  console.error('studio init failed:', e);
  rejectReady(e);
});
