/**
 * STORMWAKE full-stack tracks harness: OUR scenery (src/tracks, the real buildTrackRuntime + getTrackLayout) rendered
 * with the REAL forge material library, the REAL render pipeline (sky / CSM / fog node / MRT post) and the REAL water
 * system, assembled the way src/app/World.ts + Stage.ts do it, without touching src/app.
 *
 *   dev/tracks-full.html?track=solaris|ironvale&view=overview|s:<n>|b:<br>:<s>|lm:<name>|sector:<name>|flyover|cam:...
 *
 * Layers (degrade on failure, the page reports which one it reached in window.__layer and window.__layerFailures):
 *   c  forge + our runtime + RendererPipeline + real WaterSystem   (default; on WebGL2 the water uses its `low` path)
 *   b  forge + our runtime + RendererPipeline + stand-in water ribbon (dev/tracks-water.ts)
 *   a  forge + our runtime + stand-in water + the harness's own sky/fog/sun, plain renderer.render()   (no post)
 * `layer=a|b|c` picks the highest layer to try. A layer that THROWS while building is dropped to the next lower one;
 * one that only logs shader errors is NOT: compare two runs (layer=c vs layer=b) to localise a problem.
 *
 * All the dev/tracks.html parameters work (see dev/tracks-README.md): view, lap, cat, catT, mode, gate, time, run,
 * live, quality, destroyed, taken, hazardsGone, world, hud, warm. `materials` is ignored (always the forge).
 * `fog` (distance multiplier, 0 = none, default 1 and 0 for the overview) works in every layer. Layer a only: shadows, exp,
 * sun, amb, sea, water, waterAlpha, bob, pr (the pipeline owns those in b/c).
 * Extra parameters of this page:
 *   layer=a|b|c   highest layer to try (default c)
 *   webgl=1       force the WebGL2 backend even when a WebGPU adapter exists
 *   vfx=1         also build the real VFX system (mist volumes, spray) and drive it
 *   lens=1        keep rain droplets on the lens (default 0: cleared every frame so screenshots show the scenery)
 *   res=<0.6..1.25> pipeline resolution scale
 *   compile=0     skip pipeline.compile() (faster boot, shaders compile on the first frame instead)
 *   debug=<n>     water.uniforms.debugView (layer c)
 *
 * Globals for automation: __ready, __errors, __warnings, __stats, __layer, __layerFailures, __timings, __setView(spec),
 * __setParams(obj), __frame(n), __info(), __viewList(), __audit(), __drawList(), __world(), __scene, __camera.
 */
import * as THREE from 'three/webgpu';
import type { ITrackRuntime, WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createTrackSample, type PlayableTrackId, type TrackLayout } from '../src/core/types';
import { createVFXSystem, type IStormVFXSystem } from '../src/rendering/GPUVFXSystem';
import { createForgeMaterialLibrary, type ForgeMaterialLibrary } from '../src/rendering/ProceduralPBRForge';
import { createRendererPipeline, type RendererPipeline } from '../src/rendering/RendererPipeline';
import type { AtmosphereUniforms } from '../src/rendering/WeatherFog';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';
import { createWaterSystem, type WaterSystem } from '../src/water/WaterSystem';
import { auditScene, imageStats, type AuditReport, type ImageStats } from './tracks-full-audit';
import { loadMeta, type TrackMeta } from './tracks-data';
import { createEnvironment, type EnvRig } from './tracks-env';
import { createParams, parseQuery, REBUILD_KEYS, setParam, type ParamKey, type Params } from './tracks-params';
import { resolveView, type ResolvedView, type ViewCtx } from './tracks-views';
import { createStandInWater, type WaterRig } from './tracks-water';
import { applyWorldParams, createWorld, tickWorld } from './tracks-world';

// ───────────────────────── page-specific parameters ─────────────────────────

type Layer = 'a' | 'b' | 'c';
const FULL_DEFAULTS = { layer: 'c', webgl: false, vfx: false, lens: false, res: 1, compile: true, debug: 0 };
type FullParams = typeof FULL_DEFAULTS;
const full: FullParams = { ...FULL_DEFAULTS };
const truthy = (raw: unknown): boolean => {
  const s = String(raw).toLowerCase();
  return !(s === '0' || s === 'false' || s === 'off' || s === 'no' || s === '');
};
function setFull(key: string, raw: unknown): boolean {
  if (!(key in FULL_DEFAULTS)) return false;
  const k = key as keyof FullParams;
  const def = FULL_DEFAULTS[k];
  const t = full as unknown as Record<string, unknown>;
  if (typeof def === 'boolean') t[k] = truthy(raw);
  else if (typeof def === 'number') { const v = Number(raw); if (Number.isFinite(v)) t[k] = v; }
  else {
    const s = String(raw).toLowerCase();
    if (k === 'layer' && (s === 'a' || s === 'b' || s === 'c')) t[k] = s;
  }
  return true;
}

// ───────────────────────── globals ─────────────────────────

interface FullStats {
  drawCalls: number;
  triangles: number;
  meshes: number;
  instances: number;
  geometries: number;
  textures: number;
  frameMs: number;
  backend: string;
  layer: Layer;
  waterDraws: number;
  beams: { active: number; registered: number } | null;
  image: ImageStats | null;
}

interface FullWindow {
  __ready: boolean;
  __errors: string[];
  __warnings: string[];
  __stats: FullStats;
  __layer: Layer;
  __layerFailures: string[];
  __timings: Record<string, number>;
  __buildError: string | null;
  __setView: (spec: string) => Record<string, unknown>;
  __setParams: (obj: Record<string, unknown>) => Promise<void>;
  __frame: (n?: number) => Promise<FullStats>;
  __info: () => Record<string, unknown>;
  __viewList: (n?: number, landmarks?: boolean) => string[];
  __audit: () => AuditReport;
  __pick: (x: number, y: number, all?: boolean) => Record<string, unknown>[];
  __terrainCheck: (clearance?: number, roof?: number) => Record<string, unknown>;
  __drawList: () => Record<string, unknown>[];
  __world: () => Record<string, unknown> | null;
  __scene: THREE.Scene | null;
  __camera: THREE.PerspectiveCamera;
  __pipeline: RendererPipeline | null;
  __water: WaterSystem | null;
  __materials: ForgeMaterialLibrary | null;
  __runtime: ITrackRuntime | null;
}
// Not a global augmentation: other dev pages declare their own __ready/__info and would clash.
const W = window as unknown as FullWindow;

W.__ready = false;
W.__errors = [];
W.__warnings = [];
W.__layer = 'c';
W.__layerFailures = [];
W.__timings = {};
W.__buildError = null;
W.__scene = null;
W.__pipeline = null;
W.__water = null;
W.__materials = null;
W.__runtime = null;
W.__stats = {
  drawCalls: 0, triangles: 0, meshes: 0, instances: 0, geometries: 0, textures: 0, frameMs: 0, backend: '?', layer: 'c',
  waterDraws: 0, beams: null, image: null,
};

{
  const fmt = (args: unknown[]): string => args.map((a) => (a instanceof Error ? a.stack ?? a.message : String(a))).join(' ');
  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...args: unknown[]): void => { W.__errors.push(fmt(args)); origError(...args); };
  console.warn = (...args: unknown[]): void => { W.__warnings.push(fmt(args)); origWarn(...args); };
  window.addEventListener('error', (e) => W.__errors.push(`error: ${e.message}`));
  window.addEventListener('unhandledrejection', (e) => W.__errors.push(`unhandledrejection: ${String(e.reason)}`));
}

const hudEl = document.getElementById('hud') as HTMLPreElement;
const fatalEl = document.getElementById('fatal') as HTMLDivElement;
const container = document.getElementById('app') as HTMLDivElement;
function fatal(msg: string): void {
  fatalEl.style.display = 'block';
  fatalEl.textContent = msg;
  console.error(msg);
}
const errText = (e: unknown): string => (e instanceof Error ? e.stack ?? e.message : String(e));

// ───────────────────────── state ─────────────────────────

const params: Params = createParams();
// Same camera numbers as src/app/Stage.ts (the post graph is keyed on one camera object).
params.near = 0.4;
params.far = 14000;
params.warm = 2;
{
  const q = new URLSearchParams(location.search);
  const own: [string, string][] = [];
  for (const [k, v] of q) if (!setFull(k, v)) own.push([k, v]);
  const rest = new URLSearchParams(own);
  parseQuery(rest.toString(), params);
}
hudEl.style.display = params.hud ? 'block' : 'none';

interface Rig {
  id: PlayableTrackId;
  layout: TrackLayout;
  spline: TrackSpline;
  meta: TrackMeta;
  field: WaterField;
  scene: THREE.Scene;
  runtime: ITrackRuntime;
  water: WaterSystem | null;
  standIn: WaterRig | null;
  env: EnvRig | null;
  vfx: IStormVFXSystem | null;
  world: WorldState;
  buildMs: number;
  /** The layer THIS rig reached (c needs the real water). */
  layer: Layer;
  /** The pipeline's atmosphere as applyEnvironment left it, to scale with `fog=`. */
  atmosphere: { near: number; far: number; heightDensity: number; glow: number } | null;
}

const bus = new EventBus();
const camera = new THREE.PerspectiveCamera(66, innerWidth / innerHeight, params.near, params.far);
let renderer!: THREE.WebGPURenderer;
let pipeline: RendererPipeline | null = null;
let materials: ForgeMaterialLibrary | null = null;
let rig: Rig | null = null;
let view: ResolvedView | null = null;
let busy: Promise<unknown> = Promise.resolve();
let orbitActive = false;
let liveRunning = false;
const projSample = createTrackSample();
const focus = new THREE.Vector3();
const sunDir = new THREE.Vector3(0.3, 0.6, -0.74).normalize();
const sunCol = new THREE.Color(1, 1, 1);
let lastFrameMs = 0;
let lastMainS = -1;
let currentLayer: Layer = 'c';

const sleepFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
/**
 * The renderer's own animation loop advances `nodeFrame.frameId` once per requestAnimationFrame tick, and r187 runs a
 * FRAME-type updateBefore (the MRT scene pass, the water's framebuffer copies) at most once per frameId. So every frame
 * we draw must be in a different tick, or only the output quad is drawn (stats read "1 draw"). Timer fallback: hidden
 * tabs never fire rAF.
 */
const nextTick = (): Promise<void> => new Promise((r) => {
  const timer = setTimeout(r, 250);
  requestAnimationFrame(() => { clearTimeout(timer); r(); });
});
const markFailure = (layer: Layer, what: string, e: unknown): void => {
  const msg = `layer ${layer}: ${what}: ${errText(e).split('\n').slice(0, 4).join(' | ')}`;
  W.__layerFailures.push(msg);
  console.error('[tracks-full] ' + msg);
};

// ───────────────────────── build ─────────────────────────

function disposeRig(): void {
  if (!rig) return;
  const r = rig;
  rig = null;
  W.__runtime = null; W.__water = null; W.__scene = null;
  try { r.vfx?.dispose(); } catch (e) { console.error('[tracks-full] vfx.dispose failed', e); }
  try { r.runtime.dispose(); } catch (e) { console.error('[tracks-full] runtime.dispose failed', e); }
  try { r.water?.dispose(); } catch (e) { console.error('[tracks-full] water.dispose failed', e); }
  r.standIn?.dispose();
  r.env?.dispose();
  r.scene.clear();
}

async function ensureMaterials(): Promise<void> {
  if (materials && materials.quality === params.quality) return;
  const t0 = performance.now();
  const old = materials;
  materials = null;
  old?.dispose();
  const lib = createForgeMaterialLibrary(renderer, params.quality);
  await lib.ready;
  materials = lib;
  W.__materials = lib;
  W.__timings['forgeMs'] = Math.round(performance.now() - t0);
  W.__timings['forgeBakeMs'] = Math.round(lib.timings?.totalMs ?? -1);
}

async function loadTrack(): Promise<void> {
  disposeRig();
  const id = params.track;
  const entry = TRACK_BY_ID[id];
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const field = new WaterField(spline, entry.waves);
  const meta = loadMeta(id);
  const scene = new THREE.Scene();
  scene.name = id;
  await ensureMaterials();
  const mats = materials!;

  // ── our runtime ──
  W.__buildError = null;
  const t1 = performance.now();
  let runtime: ITrackRuntime;
  try {
    runtime = buildTrackRuntime({ layout, spline, materials: mats, quality: params.quality, bus });
  } catch (e) {
    W.__buildError = `buildTrackRuntime threw: ${errText(e)}`;
    console.error('[tracks-full] ' + W.__buildError);
    throw e;
  }
  const buildMs = Math.round(performance.now() - t1);
  W.__timings['sceneryMs'] = buildMs;
  scene.add(runtime.group);
  runtime.setMode(params.mode);

  // ── water ──
  let layer: Layer = currentLayer;
  let water: WaterSystem | null = null;
  let standIn: WaterRig | null = null;
  if (layer === 'c') {
    const t2 = performance.now();
    try {
      water = createWaterSystem({
        renderer, quality: params.quality, spline, field, optics: entry.optics, environment: entry.environment,
      });
      await water.init();
      scene.add(water.group);
      W.__timings['waterMs'] = Math.round(performance.now() - t2);
    } catch (e) {
      markFailure('c', 'createWaterSystem/init threw, falling back to the stand-in ribbon', e);
      try { water?.dispose(); } catch { /* already broken */ }
      water = null;
      layer = 'b';
    }
  }
  if (layer !== 'c') {
    standIn = createStandInWater({
      spline, optics: entry.optics, id, alpha: params.waterAlpha, ribbon: params.water, sea: params.sea,
    });
    scene.add(standIn.group);
  }

  // ── atmosphere ──
  let env: EnvRig | null = null;
  let vfx: IStormVFXSystem | null = null;
  if (pipeline) {
    // exactly src/app/Stage.ts activate()
    pipeline.applyEnvironment(scene, entry.environment);
    pipeline.setView(scene, camera);
    pipeline.clearLensWater();
    sunDir.copy(pipeline.sunDirection);
    sunCol.copy(pipeline.sunColor);
    mats.setCaustics(entry.optics.causticStrength, entry.optics.causticDepth);
    if (water) {
      water.setSun(pipeline.sunDirection, pipeline.sunColor, entry.environment.sunIntensity);
      water.setEnvironmentMap(pipeline.environmentMap());
      water.uniforms.debugView.value = full.debug;
    }
    if (full.vfx) {
      try {
        vfx = createVFXSystem(renderer, params.quality);
        await vfx.init();
        scene.add(vfx.group);
        vfx.setEnvironment(entry.environment);
        vfx.setFoamTint(entry.optics.foamColor);
        vfx.setMistVolumes(runtime.mistVolumes);
        vfx.setSun(pipeline.sunDirection, pipeline.sunColor, entry.environment.sunIntensity);
      } catch (e) {
        markFailure(layer, 'createVFXSystem/init threw, continuing without VFX', e);
        vfx = null;
      }
    }
  } else {
    env = createEnvironment({
      scene, renderer, env: entry.environment, optics: entry.optics,
      ambientBoost: params.amb >= 0 ? params.amb : entry.environment.storm ? 3.5 : 2, shadows: params.shadows, exposure: params.exp,
    });
    sunDir.copy(env.toSun);
    mats.setCaustics(entry.optics.causticStrength, entry.optics.causticDepth);
  }

  const atm = pipeline ? atmosphereOf(pipeline) : null;
  rig = {
    id, layout, spline, meta, field, scene, runtime, water, standIn, env, vfx, world: createWorld(layout), buildMs, layer,
    atmosphere: atm ? { near: atm.near.value as number, far: atm.far.value as number, heightDensity: atm.heightDensity.value as number, glow: atm.glow.value as number } : null,
  };
  W.__runtime = runtime; W.__water = water; W.__scene = scene; W.__layer = layer;
  W.__pipeline = pipeline;

  // Everything is built: compile once, behind the "loading screen", like App.ts does after a course change.
  if (pipeline && full.compile) {
    const t3 = performance.now();
    applyAll(0);
    try {
      await pipeline.compile();
    } catch (e) {
      markFailure(layer, 'pipeline.compile threw', e);
    }
    W.__timings['compileMs'] = Math.round(performance.now() - t3);
  }
}

/** The pipeline keeps its atmosphere uniforms private; dev/pipeline.ts reaches them the same way (`haze=`). */
function atmosphereOf(p: RendererPipeline): AtmosphereUniforms {
  return (p as unknown as { atmosphere: AtmosphereUniforms }).atmosphere;
}

/** Scale the scene fog: 1 = the catalog look, 0 = none, 2 = twice as far. Pipeline layers only (they own the fog). */
function applyFog(mul: number): void {
  if (!rig || !pipeline || !rig.atmosphere) return;
  const a = atmosphereOf(pipeline);
  const b = rig.atmosphere;
  if (mul <= 0) {
    a.far.value = 1e8; a.near.value = b.near; a.heightDensity.value = 0; a.glow.value = 0;
  } else {
    a.near.value = b.near * mul; a.far.value = b.far * mul; a.heightDensity.value = b.heightDensity / mul; a.glow.value = b.glow;
  }
}

// ───────────────────────── views ─────────────────────────

function viewCtx(r: Rig): ViewCtx {
  return {
    spline: r.spline, layout: r.layout, sectors: r.meta.sectors, landmarks: r.meta.landmarks,
    aspect: camera.aspect,
    flyover: (t, p, tg) => r.runtime.flyover(t, p, tg),
  };
}

function applyView(): void {
  if (!rig) return;
  view = resolveView(params.view, viewCtx(rig), {
    back: params.back, up: params.up, side: params.side, look: params.look, lookUp: params.lookUp,
    dist: params.dist, alt: params.alt, tilt: params.tilt, t: params.t, fov: params.fov,
  });
  camera.fov = view.fov;
  camera.near = params.near;
  camera.far = Math.max(params.far, view.position.distanceTo(view.target) * 2.6);
  camera.up.copy(view.upVec);
  camera.position.copy(view.position);
  camera.lookAt(view.target);
  camera.aspect = innerWidth / Math.max(1, innerHeight);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  focus.copy(view.target);
  const fogMul = params.fog >= 0 ? params.fog : view.kind === 'overview' ? 0 : 1;
  applyFog(fogMul);
  if (rig.env) {
    rig.env.setFog(fogMul);
    rig.env.setExposure(params.exp);
    rig.env.setSun(params.sun);
  }
  rig.spline.project(camera.position.x, camera.position.y, camera.position.z, null, projSample);
  lastMainS = projSample.mainS;
}

function applyWorld(): void {
  if (!rig) return;
  const mainS = view && view.s >= 0 && view.branch === 0 ? view.s : lastMainS;
  applyWorldParams(rig.world, rig.layout, params, Math.max(0, mainS));
  if (params.gateAuto) tickWorld(rig.world, rig.layout, params, 0);
  rig.runtime.setMode(params.mode);
  rig.standIn?.setBob(params.bob);
  rig.standIn?.setTime(rig.world.time);
}

function step(dt: number): void {
  if (!rig || !materials) return;
  const w = rig.world;
  camera.updateMatrixWorld();
  rig.runtime.update(dt, w.time, camera, params.world ? w : null);
  materials.update(w.time, sunDir);
  rig.standIn?.setTime(w.time);
  if (rig.water && pipeline) {
    rig.water.setFlash(pipeline.flash());
    rig.water.update(dt, w.time, camera, focus, []);
  }
  if (rig.vfx) {
    rig.vfx.setRain(rig.id === 'ironvale' ? TRACK_BY_ID[rig.id].environment.rain : 0);
    rig.vfx.update(dt, w.time, camera, [], [], rig.field);
  }
  if (pipeline) {
    pipeline.update(dt, w.time, focus);
    if (!full.lens) pipeline.clearLensWater();
  } else {
    rig.env?.update(camera, focus, camera.far);
  }
}

function applyAll(warm: number): void {
  applyWorld();
  applyView();
  for (let i = 0; i < warm; i++) step(1 / 30);
}

// ───────────────────────── rendering ─────────────────────────

interface BackendLike {
  gl?: { finish(): void };
  device?: { queue: { onSubmittedWorkDone(): Promise<void> } };
}

async function gpuSync(): Promise<void> {
  const b = renderer.backend as unknown as BackendLike;
  if (b.gl) b.gl.finish();
  else if (b.device) await b.device.queue.onSubmittedWorkDone();
}

function drawFrame(): void {
  if (pipeline) {
    pipeline.render();
  } else {
    renderer.info.reset();
    renderer.render(rig!.scene, camera);
  }
}

function collectStats(image: ImageStats | null): FullStats {
  let meshes = 0;
  let instances = 0;
  rig?.scene.traverseVisible((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    meshes++;
    const im = o as THREE.InstancedMesh;
    if (im.isInstancedMesh) instances += im.count;
  });
  const info = renderer.info;
  const s: FullStats = {
    drawCalls: info.render.drawCalls,
    triangles: info.render.triangles,
    meshes, instances,
    geometries: info.memory.geometries,
    textures: info.memory.textures,
    frameMs: Math.round(lastFrameMs * 10) / 10,
    backend: renderer.backend.constructor.name === 'WebGLBackend' ? 'webgl2' : 'webgpu',
    layer: rig?.layer ?? currentLayer,
    waterDraws: rig?.water?.stats().drawCalls ?? 0,
    beams: pipeline ? pipeline.volumetricLights : null,
    image,
  };
  W.__stats = s;
  return s;
}

function updateHud(s: FullStats): void {
  if (!params.hud || !rig) return;
  const w = rig.world;
  hudEl.textContent =
    `${TRACK_BY_ID[rig.id].name}  ${params.quality}  ${s.backend}  layer ${rig.layer}${W.__layerFailures.length ? ' (degraded)' : ''}  errs ${W.__errors.length}\n` +
    `view ${view?.label ?? params.view}  main s ${lastMainS >= 0 ? lastMainS.toFixed(0) : '-'}  cam ${camera.position.x.toFixed(0)},${camera.position.y.toFixed(0)},${camera.position.z.toFixed(0)}\n` +
    `draws ${s.drawCalls} (water ${s.waterDraws})  tris ${s.triangles.toLocaleString('en-US')}  meshes ${s.meshes}  inst ${s.instances}` +
    `${s.beams ? `  beams ${s.beams.active}/${s.beams.registered}` : ''}\n` +
    `mode ${w.mode}  lap ${w.leaderLap}  t ${w.time.toFixed(1)}  build ${rig.buildMs} ms  frame ${s.frameMs} ms`;
}

async function renderFrames(n: number): Promise<FullStats> {
  if (!rig) throw new Error('tracks-full: no track loaded');
  let image: ImageStats | null = null;
  for (let i = 0; i < n; i++) {
    await nextTick();
    if (params.run) tickWorld(rig.world, rig.layout, params, 1 / 60);
    step(1 / 60);
    const t0 = performance.now();
    drawFrame();
    // pixel stats must be read in the same task as the draw (the canvas is cleared when it is presented)
    if (i === n - 1) image = imageStats(renderer.domElement);
    await gpuSync();
    lastFrameMs = performance.now() - t0;
  }
  const s = collectStats(image);
  updateHud(s);
  return s;
}

/** Serialise frame()/setParams() so automation cannot interleave a rebuild with a render. */
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const p = busy.then(fn, fn);
  busy = p.catch(() => undefined);
  return p;
}

// ───────────────────────── live mode ─────────────────────────

function installOrbit(): void {
  if (orbitActive) return;
  orbitActive = true;
  const el = renderer.domElement;
  const off = new THREE.Vector3();
  const sph = new THREE.Spherical();
  const reorient = (): void => {
    off.setFromSpherical(sph);
    camera.position.copy(focus).add(off);
    camera.up.set(0, 1, 0);
    camera.lookAt(focus);
  };
  const read = (): void => { off.copy(camera.position).sub(focus); sph.setFromVector3(off); };
  let drag = false; let lx = 0; let ly = 0;
  el.addEventListener('pointerdown', (e) => { drag = true; lx = e.clientX; ly = e.clientY; read(); el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointerup', () => { drag = false; });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    sph.theta -= (e.clientX - lx) * 0.006;
    sph.phi = Math.min(3.1, Math.max(0.05, sph.phi - (e.clientY - ly) * 0.006));
    lx = e.clientX; ly = e.clientY;
    reorient();
  });
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    read();
    sph.radius = Math.max(2, sph.radius * Math.exp(e.deltaY * 0.001));
    reorient();
  }, { passive: false });
}

async function liveLoop(): Promise<void> {
  if (liveRunning) return;
  liveRunning = true;
  installOrbit();
  let last = performance.now();
  for (;;) {
    await sleepFrame();
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!rig) continue;
    if (params.run) tickWorld(rig.world, rig.layout, params, dt);
    step(dt);
    drawFrame();
    updateHud(collectStats(null));
  }
}

// ───────────────────────── automation API ─────────────────────────

function describeView(): Record<string, unknown> {
  return {
    view: view?.label ?? params.view,
    kind: view?.kind,
    position: [camera.position.x, camera.position.y, camera.position.z].map((v) => Math.round(v * 10) / 10),
    target: [focus.x, focus.y, focus.z].map((v) => Math.round(v * 10) / 10),
    mainS: Math.round(lastMainS * 10) / 10,
    fov: camera.fov,
  };
}

const baseline: Params = { ...params };
const viewOverrides = new Set<ParamKey>();

W.__setView = (spec: string): Record<string, unknown> => {
  const [head = 'overview', ...extra] = spec.split('&');
  const target = params as unknown as Record<string, unknown>;
  for (const k of viewOverrides) target[k] = baseline[k];
  params.gateAuto = baseline.gateAuto;
  viewOverrides.clear();
  params.view = head;
  for (const kv of extra) {
    const eq = kv.indexOf('=');
    if (eq <= 0) continue;
    const key = kv.slice(0, eq);
    const val = decodeURIComponent(kv.slice(eq + 1));
    if (key in FULL_DEFAULTS) { setFull(key, val); continue; }
    if ((REBUILD_KEYS as readonly string[]).includes(key)) {
      console.warn(`[tracks-full] "${key}" needs a rebuild: use __setParams({${key}: ...}) instead of a view extra`);
      continue;
    }
    if (setParam(params, key, val)) viewOverrides.add(key as ParamKey);
  }
  applyAll(params.warm);
  return describeView();
};

W.__setParams = (obj: Record<string, unknown>): Promise<void> => queued(async () => {
  let rebuild = false;
  const prevTrack = params.track;
  for (const [k, v] of Object.entries(obj)) {
    if (k in FULL_DEFAULTS) {
      if (k === 'layer') console.warn('[tracks-full] layer is fixed at page load: reload with ?layer=');
      else setFull(k, v);
      continue;
    }
    const before = (params as unknown as Record<string, unknown>)[k];
    const ok = setParam(params, k, v);
    if (ok) {
      (baseline as unknown as Record<string, unknown>)[k] = (params as unknown as Record<string, unknown>)[k];
      viewOverrides.delete(k as ParamKey);
    }
    // `materials` is ignored here (always the forge); a layer-a-only look parameter would need a rebuild too, but only
    // in layer a (the pipeline owns those in b and c).
    const layerAOnly = ['shadows', 'pr', 'sea', 'water', 'waterAlpha', 'amb'].includes(k);
    const needs = (REBUILD_KEYS as readonly string[]).includes(k) && k !== 'materials' && (!layerAOnly || currentLayer !== 'c');
    if (ok && needs && before !== (params as unknown as Record<string, unknown>)[k]) rebuild = true;
  }
  hudEl.style.display = params.hud ? 'block' : 'none';
  if (params.track !== prevTrack && !('view' in obj)) params.view = 'overview';
  if (rebuild || !rig) await loadTrack();
  applyAll(params.warm);
});

W.__frame = (n = 1): Promise<FullStats> => queued(() => renderFrames(Math.max(1, Math.floor(n))));

W.__info = (): Record<string, unknown> => {
  if (!rig) return {};
  const r = rig;
  return {
    track: r.id,
    layer: r.layer,
    layerFailures: W.__layerFailures,
    backend: renderer.backend.constructor.name === 'WebGLBackend' ? 'webgl2' : 'webgpu',
    quality: params.quality,
    timings: W.__timings,
    buildError: W.__buildError,
    mainLength: Math.round(r.spline.mainLength),
    branches: Array.from({ length: r.spline.branchCount }, (_, b) => {
      const i = r.spline.branchInfo(b);
      return { index: b, name: i.name, kind: i.kind, length: Math.round(i.length), entryMainS: Math.round(i.entryMainS), exitMainS: Math.round(i.exitMainS) };
    }),
    sectors: r.meta.sectors.map((s) => ({ name: s.name, branch: s.branch, s0: s.s0, s1: s.s1 })),
    landmarks: r.meta.landmarks.map((l) => l.name),
    water: r.water ? r.water.stats() : null,
    seaLevel: r.water?.seaLevel ?? null,
    pipeline: pipeline ? { quality: pipeline.quality, features: pipeline.features, isWebGPU: pipeline.isWebGPU, volumetric: pipeline.volumetricLights } : null,
    forge: materials ? { quality: materials.quality, timings: materials.timings } : null,
    mist: r.runtime.mistVolumes.length,
    flyoverPeriod: (r.runtime as { flyoverPeriod?: number }).flyoverPeriod ?? null,
  };
};

W.__viewList = (n = 10, landmarks = false): string[] => {
  if (!rig) return ['overview'];
  const list = ['overview'];
  if (rig.meta.sectors.length > 0) for (const s of rig.meta.sectors) list.push(`sector:${s.name}`);
  else {
    const L = rig.spline.mainLength;
    for (let i = 0; i < n; i++) list.push(`s:${Math.round(((i + 0.5) / n) * L)}`);
  }
  if (landmarks) for (const l of rig.meta.landmarks) list.push(`lm:${l.name}`);
  return list;
};

W.__audit = (): AuditReport => {
  if (!rig) throw new Error('no track loaded');
  return auditScene(rig.scene);
};

/** What is under screenshot pixel (x, y)? Nearest hits first: mesh, material, distance, world point, face normal, aWaterY. */
W.__pick = (x: number, y: number, all = false): Record<string, unknown>[] => {
  if (!rig) return [];
  camera.updateMatrixWorld(true);
  const rc = new THREE.Raycaster();
  const w = renderer.domElement.clientWidth || innerWidth;
  const h = renderer.domElement.clientHeight || innerHeight;
  rc.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1), camera);
  const hits = rc.intersectObjects(rig.scene.children, true);
  return hits.slice(0, all ? 12 : 4).map((hit) => {
    const m = hit.object as THREE.Mesh;
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const wy = m.geometry?.attributes['aWaterY'] as THREE.BufferAttribute | undefined;
    const f = hit.face;
    const r2 = (v: number): number => Math.round(v * 100) / 100;
    let aWaterY: number | null = null;
    if (wy && f) aWaterY = r2(wy.getX(f.a));
    // the hit triangle's world-space corners (merged kit meshes are baked in world space, matrixWorld is identity)
    let tri: number[][] | null = null;
    const pos = m.geometry?.attributes['position'] as THREE.BufferAttribute | undefined;
    if (f && pos && !(m as THREE.InstancedMesh).isInstancedMesh) {
      const v = new THREE.Vector3();
      tri = [f.a, f.b, f.c].map((i) => { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); return [r2(v.x), r2(v.y), r2(v.z)]; });
    }
    return {
      triangle: tri,
      name: m.name || '(unnamed)', material: mat?.name || mat?.type, distance: r2(hit.distance),
      point: [r2(hit.point.x), r2(hit.point.y), r2(hit.point.z)],
      faceNormal: f ? [r2(f.normal.x), r2(f.normal.y), r2(f.normal.z)] : null,
      aWaterY, castShadow: m.castShadow, receiveShadow: m.receiveShadow, instanceId: hit.instanceId ?? null,
    };
  });
};

/**
 * Static check of every forge `terrain` mesh against the channel water: vertices that lie INSIDE a channel (|u| < half width
 * minus a margin) but ABOVE its calm water level (poking out of the racing lane: z-fight / dry spots in the water), and
 * vertices within `clearance` m below the surface (wave troughs expose them). Terrain above `roof` m over the water is
 * a tunnel roof / bridge deck and is ignored.
 */
W.__terrainCheck = (clearance = 0.25, roof = 6): Record<string, unknown> => {
  if (!rig) return {};
  const out = createTrackSample();
  const v = new THREE.Vector3();
  const per: Record<string, { verts: number; above: number; shallow: number; worst: number; at: number[] | null; branch: number; low: number; lowAt: number[] | null }> = {};
  let total = 0; let above = 0; let shallow = 0; let low = 0;
  rig.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m === undefined) return;
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    if (!mat?.name.startsWith('forge:terrain:')) return;
    const pos = m.geometry.attributes['position'] as THREE.BufferAttribute;
    const rec = per[m.name] ?? (per[m.name] = { verts: 0, above: 0, shallow: 0, worst: 0, at: null, branch: -1, low: 0, lowAt: null });
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      rig!.spline.project(v.x, v.y, v.z, null, out);
      const inside = Math.abs(out.u) < out.halfWidth - 0.4;
      if (!inside) continue;
      const water = out.y; // calm level incl. banking at (s,u); terrain never reaches |u| = hw so bank is the channel's own
      const dy = v.y - water;
      total++; rec.verts++;
      if (dy > 0.02 && dy < roof) {
        above++; rec.above++;
        // 'low': within 1.5 m over the water AND clear of the channel edge (>1.5 m in): a lane obstruction, not a leaning wall
        if (dy < 1.5 && Math.abs(out.u) < out.halfWidth - 1.5) { low++; rec.low++; rec.lowAt ??= [Math.round(v.x), Math.round(v.y * 10) / 10, Math.round(v.z), Math.round(out.u * 10) / 10, Math.round(out.s)]; }
        if (dy > rec.worst) { rec.worst = Math.round(dy * 100) / 100; rec.at = [Math.round(v.x), Math.round(v.y * 10) / 10, Math.round(v.z)]; rec.branch = out.branch; }
      } else if (dy <= 0.02 && dy > -clearance) { shallow++; rec.shallow++; }
    }
  });
  const rows = Object.entries(per).filter(([, r]) => r.above > 0 || r.shallow > 0).sort((a, b) => b[1].low - a[1].low).slice(0, 25);
  return { insideChannelVerts: total, aboveWater: above, laneObstruction: low, shallowBelowClearance: shallow, meshes: Object.fromEntries(rows) };
};

W.__drawList = (): Record<string, unknown>[] => {
  const frustum = new THREE.Frustum();
  frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const list: Record<string, unknown>[] = [];
  rig?.scene.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (m.frustumCulled && !frustum.intersectsObject(m)) return;
    const idx = m.geometry.index;
    const count = idx ? idx.count : (m.geometry.attributes.position?.count ?? 0);
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const im = m as THREE.InstancedMesh;
    list.push({
      name: o.name || '(unnamed)', parent: o.parent?.name ?? '', tris: Math.round((count / 3) * (im.isInstancedMesh ? im.count : 1)),
      instances: im.isInstancedMesh ? im.count : 1, material: mat?.name || mat?.type || '?', transparent: !!mat?.transparent,
    });
  });
  return list.sort((a, b) => (b.tris as number) - (a.tris as number));
};

W.__world = (): Record<string, unknown> | null => {
  if (!rig) return null;
  const w = rig.world;
  return {
    time: w.time, mode: w.mode, leaderLap: w.leaderLap, leaderMainS: Math.round(w.leaderMainS),
    catastrophes: w.catastrophes.map((c) => ({ ...c })), gateOpen: Array.from(w.gateOpen), destroyed: Array.from(w.destroyed),
  };
};
W.__camera = camera;

// ───────────────────────── boot ─────────────────────────

async function boot(): Promise<void> {
  const t0 = performance.now();
  let layer: Layer = full.layer as Layer;
  if (layer !== 'a') {
    try {
      pipeline = await createRendererPipeline(container, {
        quality: params.quality, resolutionScale: full.res, bus, forceWebGL: full.webgl,
      });
      renderer = pipeline.renderer;
      W.__timings['pipelineMs'] = Math.round(performance.now() - t0);
    } catch (e) {
      markFailure(layer, 'createRendererPipeline threw, falling back to layer a (no pipeline)', e);
      pipeline = null;
      layer = 'a';
    }
  }
  if (!pipeline) {
    layer = 'a';
    renderer = new THREE.WebGPURenderer({ antialias: false, forceWebGL: full.webgl });
    renderer.setPixelRatio(params.pr);
    renderer.setSize(innerWidth, innerHeight);
    container.appendChild(renderer.domElement);
    await renderer.init();
  }
  currentLayer = layer;
  W.__pipeline = pipeline;

  await loadTrack();
  applyAll(params.warm);
  const s = await renderFrames(1);
  window.addEventListener('resize', () => {
    if (pipeline) pipeline.resize(innerWidth, innerHeight);
    else renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / Math.max(1, innerHeight);
    camera.updateProjectionMatrix();
    if (!liveRunning) void queued(() => renderFrames(1));
  });
  W.__ready = true;
  console.log(`[smoke] tracks-full ready: ${params.track} ${params.quality} layer=${rig?.layer} backend=${s.backend} ` +
    `scenery=${rig?.buildMs}ms forge=${W.__timings['forgeMs']}ms draws=${s.drawCalls} tris=${s.triangles} errors=${W.__errors.length} failures=${W.__layerFailures.length}`);
  if (params.live || params.run) void liveLoop();
}

boot().catch((e: unknown) => {
  fatal(`tracks-full harness failed to boot:\n${errText(e)}`);
  W.__ready = true; // let automation proceed to the error report instead of timing out
});
