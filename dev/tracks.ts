/**
 * STORMWAKE tracks harness: renders the scenery runtime (src/tracks/buildTrackRuntime.ts) for visual QA.
 * See dev/tracks-README.md for every URL parameter and example commands.
 *
 *   dev/tracks.html?track=solaris|ironvale&view=overview|s:<mainS>|b:<branch>:<s>|lm:<name>|sector:<name>|flyover|cam:x,y,z,tx,ty,tz
 *
 * Globals for automation: __ready, __buildMs, __errors, __stats, __setView(spec), __setParams(obj), __frame(n),
 * __info(), __viewList(n).
 */
import * as THREE from 'three/webgpu';
import type { ITrackRuntime, MaterialLibrary, TrackRuntimeOptions, WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample, type PlayableTrackId, type QualityPreset, type TrackLayout } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { loadMeta, type TrackMeta } from './tracks-data';
import { createEnvironment, type EnvRig } from './tracks-env';
import { createParams, parseQuery, REBUILD_KEYS, setParam, type ParamKey, type Params } from './tracks-params';
import { buildStubRuntime } from './tracks-stub';
import { resolveView, type ResolvedView, type ViewCtx } from './tracks-views';
import { createStandInWater, type WaterRig } from './tracks-water';
import { applyWorldParams, createWorld, tickWorld } from './tracks-world';

// ───────────────────────── optional modules (other packages) ─────────────────────────

type RuntimeModule = { buildTrackRuntime: (o: TrackRuntimeOptions) => ITrackRuntime };
type ForgeModule = { createForgeMaterialLibrary: (r: THREE.WebGPURenderer, q: QualityPreset) => MaterialLibrary };
// import.meta.glob tolerates a missing file (empty map), so the harness works before those packages land.
const runtimeLoaders = import.meta.glob<RuntimeModule>('../src/tracks/buildTrackRuntime.ts');
const forgeLoaders = import.meta.glob<ForgeModule>('../src/rendering/ProceduralPBRForge.ts');

// ───────────────────────── globals ─────────────────────────

interface HarnessStats {
  drawCalls: number;
  sceneryDrawCalls: number;
  harnessDrawCalls: number;
  triangles: number;
  meshes: number;
  instances: number;
  geometries: number;
  textures: number;
  frameMs: number;
  backend: string;
}

interface HarnessWindow {
  __ready: boolean;
  __buildMs: number;
  __importMs: number;
  __errors: string[];
  __stats: HarnessStats;
  __stub: boolean;
  __buildError: string | null;
  __setView: (spec: string) => Record<string, unknown>;
  __setParams: (obj: Record<string, unknown>) => Promise<void>;
  __frame: (n?: number) => Promise<HarnessStats>;
  __info: () => Record<string, unknown>;
  __viewList: (n?: number, landmarks?: boolean) => string[];
  __drawList: () => Record<string, unknown>[];
  __world: () => Record<string, unknown> | null;
  __scene: THREE.Scene;
  __camera: THREE.PerspectiveCamera;
}
// Not a global augmentation: other dev pages (tracks-fx.ts) declare their own __ready/__info and would clash.
const W = window as unknown as HarnessWindow;

W.__ready = false;
W.__buildMs = -1;
W.__importMs = -1;
W.__errors = [];
W.__stub = false;
W.__buildError = null;
W.__stats = {
  drawCalls: 0, sceneryDrawCalls: 0, harnessDrawCalls: 0, triangles: 0, meshes: 0, instances: 0,
  geometries: 0, textures: 0, frameMs: 0, backend: '?',
};

{
  const origError = console.error.bind(console);
  console.error = (...args: unknown[]): void => {
    W.__errors.push(args.map((a) => (a instanceof Error ? a.stack ?? a.message : String(a))).join(' '));
    origError(...args);
  };
  window.addEventListener('error', (e) => W.__errors.push(`error: ${e.message}`));
  window.addEventListener('unhandledrejection', (e) => W.__errors.push(`unhandledrejection: ${String(e.reason)}`));
}

const hudEl = document.getElementById('hud') as HTMLPreElement;
const fatalEl = document.getElementById('fatal') as HTMLDivElement;
function fatal(msg: string): void {
  fatalEl.style.display = 'block';
  fatalEl.textContent = msg;
  console.error(msg);
}

// ───────────────────────── state ─────────────────────────

const params: Params = parseQuery(location.search, createParams());
hudEl.style.display = params.hud ? 'block' : 'none';

interface Rig {
  id: PlayableTrackId;
  layout: TrackLayout;
  spline: TrackSpline;
  meta: TrackMeta;
  materials: MaterialLibrary;
  runtime: ITrackRuntime;
  env: EnvRig;
  water: WaterRig;
  world: WorldState;
  stub: boolean;
  buildMs: number;
}

const bus = new EventBus();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.5, 9000);
let renderer: THREE.WebGPURenderer;
let rig: Rig | null = null;
let view: ResolvedView | null = null;
let orbitActive = false;
let busy: Promise<unknown> = Promise.resolve();
const projSample = createTrackSample();
const focus = new THREE.Vector3();
let lastFrameMs = 0;
let lastMainS = -1;

const sleepFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

// ───────────────────────── build ─────────────────────────

async function makeMaterials(): Promise<MaterialLibrary> {
  if (params.materials === 'forge') {
    const loader = Object.values(forgeLoaders)[0];
    if (loader) {
      const mod = await loader();
      return mod.createForgeMaterialLibrary(renderer, params.quality);
    }
    console.warn('[tracks] materials=forge requested but src/rendering/ProceduralPBRForge.ts does not exist; using flat');
  } else if (params.materials !== 'flat') {
    console.warn(`[tracks] unknown materials "${params.materials}", using flat`);
  }
  return createFlatMaterialLibrary();
}

function disposeRig(): void {
  if (!rig) return;
  try { scene.remove(rig.runtime.group); rig.runtime.dispose(); } catch (e) { console.error('[tracks] runtime.dispose failed', e); }
  scene.remove(rig.water.group);
  rig.water.dispose();
  rig.env.dispose();
  rig.materials.dispose();
  rig = null;
}

async function loadTrack(): Promise<void> {
  disposeRig();
  const id = params.track;
  const entry = TRACK_BY_ID[id];
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const meta = loadMeta(id);

  const env = createEnvironment({
    scene, renderer, env: entry.environment, optics: entry.optics, ambientBoost: params.amb >= 0 ? params.amb : entry.environment.storm ? 3.5 : 2,
    shadows: params.shadows, exposure: params.exp,
  });
  const water = createStandInWater({
    spline, optics: entry.optics, id, alpha: params.waterAlpha, ribbon: params.water, sea: params.sea,
  });
  scene.add(water.group);

  const materials = await makeMaterials();
  await materials.ready;

  let stub = false;
  let runtime: ITrackRuntime | null = null;
  let buildMs = -1;
  W.__buildError = null;
  const opts: TrackRuntimeOptions = { layout, spline, materials, quality: params.quality, bus };
  const loader = Object.values(runtimeLoaders)[0];
  if (loader) {
    const t0 = performance.now();
    let mod: RuntimeModule | null = null;
    try {
      mod = await loader();
    } catch (e) {
      W.__buildError = `import failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`;
      console.error('[tracks] could not import src/tracks/buildTrackRuntime.ts', e);
    }
    W.__importMs = Math.round(performance.now() - t0);
    if (mod) {
      const t1 = performance.now();
      try {
        runtime = mod.buildTrackRuntime(opts);
      } catch (e) {
        W.__buildError = `buildTrackRuntime threw: ${e instanceof Error ? e.stack ?? e.message : String(e)}`;
        console.error('[tracks] buildTrackRuntime threw', e);
      }
      buildMs = Math.round(performance.now() - t1);
    }
  } else {
    W.__buildError = 'src/tracks/buildTrackRuntime.ts does not exist yet';
    console.warn('[tracks] ' + W.__buildError + ' (using the debug stub runtime)');
  }
  if (!runtime) {
    stub = true;
    const t1 = performance.now();
    runtime = buildStubRuntime(opts);
    if (buildMs < 0) buildMs = Math.round(performance.now() - t1);
  }
  scene.add(runtime.group);
  runtime.setMode(params.mode);

  rig = { id, layout, spline, meta, materials, runtime, env, water, world: createWorld(layout), stub, buildMs };
  W.__buildMs = buildMs;
  W.__stub = stub;
  if (!stub) {
    // The real runtime might add its own lights / fog; the harness never touches them.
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
  const spec = params.view;
  view = resolveView(spec, viewCtx(rig), {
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
  rig.env.setFog(fogMul);
  rig.env.setExposure(params.exp);
  rig.env.setSun(params.sun);
  rig.spline.project(camera.position.x, camera.position.y, camera.position.z, null, projSample);
  lastMainS = projSample.mainS;
}

function applyWorld(): void {
  if (!rig) return;
  const mainS = view && view.s >= 0 && view.branch === 0 ? view.s : lastMainS;
  applyWorldParams(rig.world, rig.layout, params, Math.max(0, mainS));
  if (params.gateAuto) tickWorld(rig.world, rig.layout, params, 0);
  rig.runtime.setMode(params.mode);
  rig.water.setBob(params.bob);
  rig.water.setTime(rig.world.time);
}

function step(dt: number): void {
  if (!rig) return;
  rig.runtime.update(dt, rig.world.time, camera, params.world ? rig.world : null);
  rig.materials.update(rig.world.time, rig.env.toSun);
  rig.water.setTime(rig.world.time);
  rig.env.update(camera, focus, camera.far);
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

function collectStats(): HarnessStats {
  let meshes = 0;
  let instances = 0;
  let harness = 1; // the tone-mapping / output-colour-space quad that WebGPURenderer draws last
  scene.traverseVisible((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    if (o.name.startsWith('harness-')) { harness++; return; }
    meshes++;
    const im = o as THREE.InstancedMesh;
    if (im.isInstancedMesh) instances += im.count;
  });
  const info = renderer.info;
  const s: HarnessStats = {
    drawCalls: info.render.drawCalls,
    harnessDrawCalls: harness,
    sceneryDrawCalls: Math.max(0, info.render.drawCalls - harness),
    triangles: info.render.triangles,
    meshes, instances,
    geometries: info.memory.geometries,
    textures: info.memory.textures,
    frameMs: Math.round(lastFrameMs * 10) / 10,
    backend: renderer.backend.constructor.name === 'WebGLBackend' ? 'webgl2' : 'webgpu',
  };
  W.__stats = s;
  return s;
}

function updateHud(s: HarnessStats): void {
  if (!params.hud || !rig) return;
  const catName = TRACK_BY_ID[rig.id].name;
  const w = rig.world;
  hudEl.textContent =
    `${catName}  ${params.quality}  ${s.backend}${rig.stub ? '  [STUB RUNTIME]' : ''}\n` +
    `view ${view?.label ?? params.view}  main s ${lastMainS >= 0 ? lastMainS.toFixed(0) : '-'}  cam ${camera.position.x.toFixed(0)},${camera.position.y.toFixed(0)},${camera.position.z.toFixed(0)}\n` +
    `draws ${s.drawCalls} (scenery ${s.sceneryDrawCalls})  tris ${s.triangles.toLocaleString('en-US')}  meshes ${s.meshes}  inst ${s.instances}\n` +
    `mode ${w.mode}  lap ${w.leaderLap}  t ${w.time.toFixed(1)}  gate ${w.gateOpen.length ? w.gateOpen[0]!.toFixed(1) : '-'}  build ${rig.buildMs} ms  frame ${s.frameMs} ms`;
}

async function renderFrames(n: number): Promise<HarnessStats> {
  if (!rig) throw new Error('tracks harness: no track loaded');
  for (let i = 0; i < n; i++) {
    if (params.run) tickWorld(rig.world, rig.layout, params, 1 / 60);
    step(1 / 60);
    await renderer.compileAsync(scene, camera);
    const t0 = performance.now();
    renderer.info.reset();
    renderer.render(scene, camera);
    await gpuSync();
    lastFrameMs = performance.now() - t0;
  }
  const s = collectStats();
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

/** Tiny orbit rig for live mode (OrbitControls imports 'three', which would load a second Three copy). */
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
  const read = (): void => {
    off.copy(camera.position).sub(focus);
    sph.setFromVector3(off);
  };
  let drag = false;
  let lx = 0;
  let ly = 0;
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

let liveRunning = false;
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
    renderer.info.reset();
    renderer.render(scene, camera);
    collectStats();
    updateHud(W.__stats);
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

// Parameters given as `&extras` of a __setView spec apply to that view only: they revert to the baseline (page-load
// values, or whatever __setParams last set) on the next __setView, so shot scripts are order-independent.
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
    if ((REBUILD_KEYS as readonly string[]).includes(key)) {
      console.warn(`[tracks] "${key}" needs a rebuild: use __setParams({${key}: ...}) instead of a view extra`);
      continue;
    }
    if (setParam(params, key, decodeURIComponent(kv.slice(eq + 1)))) viewOverrides.add(key as ParamKey);
  }
  applyAll(params.warm);
  return describeView();
};

W.__setParams = (obj: Record<string, unknown>): Promise<void> => queued(async () => {
  let rebuild = false;
  const prevTrack = params.track;
  for (const [k, v] of Object.entries(obj)) {
    const before = (params as unknown as Record<string, unknown>)[k];
    const ok = setParam(params, k, v);
    if (ok) {
      (baseline as unknown as Record<string, unknown>)[k] = (params as unknown as Record<string, unknown>)[k];
      viewOverrides.delete(k as ParamKey);
    }
    if (ok && (REBUILD_KEYS as readonly string[]).includes(k as ParamKey)
      && before !== (params as unknown as Record<string, unknown>)[k]) rebuild = true;
  }
  hudEl.style.display = params.hud ? 'block' : 'none';
  // a view like sector:<name> belongs to the previous track's layout
  if (params.track !== prevTrack && !('view' in obj)) params.view = 'overview';
  if (rebuild || !rig) await loadTrack();
  applyAll(params.warm);
});

W.__frame = (n = 1): Promise<HarnessStats> => queued(() => renderFrames(Math.max(1, Math.floor(n))));

W.__info = (): Record<string, unknown> => {
  if (!rig) return {};
  return {
    track: rig.id,
    stub: rig.stub,
    buildMs: rig.buildMs,
    buildError: W.__buildError,
    mainLength: Math.round(rig.spline.mainLength),
    branches: Array.from({ length: rig.spline.branchCount }, (_, b) => {
      const i = rig!.spline.branchInfo(b);
      return { index: b, name: i.name, kind: i.kind, length: Math.round(i.length), entryMainS: Math.round(i.entryMainS), exitMainS: Math.round(i.exitMainS) };
    }),
    sectors: rig.meta.sectors.map((s) => ({ name: s.name, branch: s.branch, s0: s.s0, s1: s.s1 })),
    landmarks: rig.meta.landmarks.map((l) => l.name),
    sectorExport: rig.meta.sectorExport,
    landmarkExport: rig.meta.landmarkExport,
    flyoverPeriod: (rig.runtime as { flyoverPeriod?: number }).flyoverPeriod ?? null,
    seaY: rig.water.seaY,
    waterMinY: rig.water.minY,
    layoutCounts: {
      pickups: rig.layout.pickups.length, ramps: rig.layout.ramps.length, obstacles: rig.layout.obstacles.length,
      destructibles: rig.layout.destructibles.length, rings: rig.layout.rings.length, hazards: rig.layout.hazards.length,
      gates: rig.layout.gates.length, curtains: rig.layout.curtains.length, tunnels: rig.layout.tunnels.length,
      catastrophes: rig.layout.catastrophes.length,
    },
  };
};

/** Default list of views for screenshot scripts: overview + one per sector (or evenly spaced s: views). */
W.__viewList = (n = 10, landmarks = false): string[] => {
  if (!rig) return ['overview'];
  const list = ['overview'];
  if (rig.meta.sectors.length > 0) {
    for (const s of rig.meta.sectors) list.push(`sector:${s.name}`);
  } else {
    const L = rig.spline.mainLength;
    for (let i = 0; i < n; i++) list.push(`s:${Math.round(((i + 0.5) / n) * L)}`);
  }
  if (landmarks) for (const l of rig.meta.landmarks) list.push(`lm:${l.name}`);
  return list;
};

/** Meshes that would be drawn this frame (visible + inside the frustum), biggest first: find what costs draw calls. */
W.__drawList = (): Record<string, unknown>[] => {
  const frustum = new THREE.Frustum();
  frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const list: Record<string, unknown>[] = [];
  scene.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (m.frustumCulled && !frustum.intersectsObject(m)) return;
    const idx = m.geometry.index;
    const count = idx ? idx.count : (m.geometry.attributes.position?.count ?? 0);
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const im = m as THREE.InstancedMesh;
    list.push({
      name: o.name || '(unnamed)', parent: o.parent?.name ?? '', tris: Math.round((count / 3) * (im.isInstancedMesh ? im.count : 1)),
      instances: im.isInstancedMesh ? im.count : 1, material: mat?.name || mat?.type || '?',
      transparent: !!mat?.transparent,
    });
  });
  return list.sort((a, b) => (b.tris as number) - (a.tris as number));
};
/** Plain snapshot of the WorldState the runtime is being fed (for checking the QA parameters). */
W.__world = (): Record<string, unknown> | null => {
  if (!rig) return null;
  const w = rig.world;
  return {
    time: w.time, mode: w.mode, leaderLap: w.leaderLap, leaderMainS: Math.round(w.leaderMainS),
    catastrophes: w.catastrophes.map((c) => ({ ...c })),
    gateOpen: Array.from(w.gateOpen), destroyed: Array.from(w.destroyed),
    pickupsTaken: w.pickupReadyAt.reduce((n, v) => n + (v > w.time ? 1 : 0), 0),
    hazardsSpent: w.hazardReadyAt.reduce((n, v) => n + (v > w.time ? 1 : 0), 0),
    passedToRuntime: params.world,
  };
};
W.__scene = scene;
W.__camera = camera;

// ───────────────────────── boot ─────────────────────────

async function boot(): Promise<void> {
  renderer = new THREE.WebGPURenderer({ antialias: false });
  renderer.setPixelRatio(params.pr);
  renderer.setSize(innerWidth, innerHeight);
  document.body.appendChild(renderer.domElement);
  await renderer.init();

  await loadTrack();
  applyAll(params.warm);
  const s = await renderFrames(1);
  window.addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / Math.max(1, innerHeight);
    camera.updateProjectionMatrix();
    if (!liveRunning) void queued(() => renderFrames(1));
  });
  W.__ready = true;
  console.log(`[smoke] tracks ready: ${params.track} ${params.quality} backend=${s.backend} stub=${rig?.stub} build=${rig?.buildMs}ms draws=${s.drawCalls} tris=${s.triangles}`);
  if (params.live || params.run) void liveLoop();
}

boot().catch((e: unknown) => {
  fatal(`tracks harness failed to boot:\n${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  W.__ready = true; // let automation proceed to the error report instead of timing out
});
