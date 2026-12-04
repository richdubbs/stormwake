/**
 * Scenery BUDGET tests (draw calls and triangles in view, static re-chunking, distance visibility).
 *
 *  - SceneKit partition: triangles follow where they ARE (not where a module anchored them), shadow flags fold, emissive
 *    geometry shares one palette material, every chunk has a tight bounding sphere, nothing is lost or NaN.
 *  - VisibilityManager: camera near / far toggles visibility and shadows, hysteresis, layer masks leave `visible` alone,
 *    instanced regions follow their instances, frustum hiding of un-culled meshes, no per-frame allocation.
 *  - Both real runtimes at every quality (flat material library, headless): mesh and triangle totals, tight chunks, the
 *    chase-view numbers (a camera 12 m behind / 5 m above the main line looking 60 m ahead, every 100 m) with the same
 *    counting rules as the renderer, medium/low smaller than high, cosmetic families dropped on medium/low.
 *  - HIGH QUALITY: Ultra's scenery with the view-distance knobs.
 * The measured numbers are printed (`budget:` lines); the asserted limits are the achieved numbers plus ~12 % so a
 * regression shows. Product budget (round 2): high median <= 55 and p95 <= 85 draws, medium p95 <= 85 draws and <= 350k triangles p95:
 * see the "Where the budget stands" section of dev/tracks-README.md.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { EXTREME_KNOBS, setExtremeKnobOverride } from '../src/core/quality';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { PlayableTrackId, QualityPreset } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { SceneKit, type ChunkPartition } from '../src/tracks/scenery/kit/SceneKit';
import { chaseCamera, countView, findMergeCandidates, summarize } from '../src/tracks/scenery/runtime/budget';
import { budgetConfig, budgetOverrides, cosmeticDrops } from '../src/tracks/scenery/runtime/budgetConfig';
import { apparentSize, applyBudgetPass, classifyObject, objectCull } from '../src/tracks/scenery/runtime/BudgetPass';
import { SplinePartition } from '../src/tracks/scenery/runtime/ChunkPartition';
import { createChunkPlanner } from '../src/tracks/scenery/runtime/ChunkPlanner';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { mergeStaticMeshes } from '../src/tracks/scenery/runtime/StaticMerge';
import { meanView, viewSamples } from '../src/tracks/scenery/runtime/viewModel';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { VisibilityManager } from '../src/tracks/scenery/runtime/Visibility';
import { activeCourseIds } from './support/courses';

const T = 240_000;
// Solaris, Ironvale and Synesthesia; frostmaw, kowloon and caldera once they are playable or listed in STORMWAKE_READY
const IDS: PlayableTrackId[] = activeCourseIds();
const QUALITIES: QualityPreset[] = ['extreme', 'ultra', 'high', 'medium', 'low'];

interface NodeProcess {
  memoryUsage(): { heapUsed: number };
  getBuiltinModule?: (id: string) => unknown;
}
const nodeProcess = (globalThis as unknown as { process: NodeProcess }).process;
const heapUsed = (): number => nodeProcess.memoryUsage().heapUsed;

function exposeGc(): (() => void) | null {
  const direct = (globalThis as unknown as { gc?: () => void }).gc;
  if (direct) return direct;
  try {
    const v8 = nodeProcess.getBuiltinModule?.('node:v8') as { setFlagsFromString(f: string): void } | undefined;
    const vm = nodeProcess.getBuiltinModule?.('node:vm') as { runInNewContext(code: string): unknown } | undefined;
    if (!v8 || !vm) return null;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc');
    return typeof gc === 'function' ? (gc as () => void) : null;
  } catch {
    return null;
  }
}

// ───────────────────────────── SceneKit partition ─────────────────────────────

/** Cells of 100 m along x; x >= 1000 is "far". */
const gridPartition: ChunkPartition = {
  classify: (x) => (x >= 1000 ? 1000 + Math.floor((x - 1000) / 500) : Math.floor(x / 100)),
  order: (id) => (id >= 1000 ? 100_000 + (id - 1000) * 500 : id * 100 + 50),
  cellName: (id) => `c${id}`,
  isFar: (id) => id >= 1000,
};

function triCentroidsX(mesh: THREE.Mesh): number[] {
  const g = mesh.geometry;
  const p = g.getAttribute('position');
  const idx = g.getIndex()!;
  const out: number[] = [];
  for (let i = 0; i < idx.count; i += 3) out.push((p.getX(idx.getX(i)) + p.getX(idx.getX(i + 1)) + p.getX(idx.getX(i + 2))) / 3);
  return out;
}

describe('SceneKit partition', () => {
  const lib = createFlatMaterialLibrary();
  afterAll(() => lib.dispose());

  it('re-assigns triangles to the cell they are in, whatever anchor the module used, and loses nothing', () => {
    const kit = new SceneKit(lib, { partition: gridPartition, grouping: { minChunkTris: 1, maxSpan: 100, maxGap: 150, foldTriangles: 0, emissivePalette: false } });
    // every box is "anchored" at x = 0 but stands at x = 50, 150, 250 ... (one module anchor for the whole lap)
    for (let i = 0; i < 6; i++) kit.surface('marble', 0, 0).boxAt(50 + i * 100, 1, 0, 2, 2, 2);
    kit.surface('timber', 0, 0).boxAt(1050, 1, 0, 2, 2, 2);
    const group = new THREE.Group();
    const stats = kit.flush(group);
    expect(stats.triangles).toBe(7 * 12);
    const marble = kit.chunks.filter((c) => c.label === 'surface:marble');
    expect(marble.length).toBeGreaterThanOrEqual(3); // span 100 m: several chunks, not one anchor mesh
    for (const c of marble) {
      const xs = triCentroidsX(c.mesh);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(110);
    }
    expect(kit.chunks.filter((c) => c.label === 'surface:timber')).toHaveLength(1);
    kit.dispose();
  });

  it('packs neighbouring cells of one material until a chunk is big enough', () => {
    const kit = new SceneKit(lib, { partition: gridPartition, grouping: { minChunkTris: 60, maxSpan: 1000, maxGap: 300, emissivePalette: false } });
    for (let i = 0; i < 10; i++) kit.surface('limestone', i * 100, 0).boxAt(50 + i * 100, 1, 0, 2, 2, 2); // 12 tris per cell
    kit.flush(new THREE.Group());
    const sizes = kit.chunks.map((c) => c.triangles);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(120);
    expect(sizes.every((n) => n >= 60)).toBe(true); // 5 cells x 12 tris each
    expect(kit.chunks).toHaveLength(2);
    kit.dispose();
  });

  it('puts every emissive colour into ONE palette mesh with per-vertex colour, and folds tiny shadow minorities', () => {
    const kit = new SceneKit(lib, { partition: gridPartition, grouping: { minChunkTris: 1000, maxSpan: 5000, maxGap: 5000, foldTriangles: 100 } });
    kit.emissive('#ff0000', 2, 0, 0).boxAt(50, 1, 0, 1, 1, 1);
    kit.emissive('#00ff00', 5, 0, 0).boxAt(60, 1, 0, 1, 1, 1);
    kit.emissive('#0000ff', 1, 0, 0).boxAt(70, 1, 0, 1, 1, 1);
    for (let i = 0; i < 20; i++) kit.surface('marble', 0, 0, true).boxAt(10 + i, 1, 0, 1, 1, 1);
    kit.surface('marble', 0, 0, false).boxAt(80, 1, 0, 1, 1, 1); // one thin non-caster among 20 casters
    const group = new THREE.Group();
    kit.flush(group);
    const emissive = kit.chunks.filter((c) => c.label === 'emissive');
    expect(emissive).toHaveLength(1);
    const col = emissive[0]!.mesh.geometry.getAttribute('color');
    expect(col.count).toBe(3 * 24);
    const seen = new Set<string>();
    for (let i = 0; i < col.count; i++) seen.add(`${col.getX(i).toFixed(3)},${col.getY(i).toFixed(3)},${col.getZ(i).toFixed(3)}`);
    expect(seen.size).toBe(3);
    expect([...seen].some((s) => Number(s.split(',')[1]) > 4)).toBe(true); // 5 x green(1) = 5
    const marble = kit.chunks.filter((c) => c.label === 'surface:marble');
    expect(marble).toHaveLength(1); // the lone non-caster was folded into the casting mesh
    expect(marble[0]!.triangles).toBe(21 * 12);
    expect(marble[0]!.castShadow).toBe(true);
    kit.dispose();
  });

  it('routes far-field surface triangles to one vertex-coloured material when farPalette is on', () => {
    const kit = new SceneKit(lib, { partition: gridPartition, grouping: { minChunkTris: 1000, maxSpan: 1e6, maxGap: 1e6, farPalette: true, emissivePalette: false } });
    kit.surface('plaster', 0, 0).boxAt(50, 1, 0, 2, 2, 2);
    kit.surface('plaster', 0, 0).boxAt(1200, 1, 0, 2, 2, 2);
    kit.terrain('rock', 0, 0).boxAt(1300, 0, 0, 20, 2, 20);
    kit.terrain('rock', 0, 0).boxAt(60, 0, 0, 20, 2, 20);
    kit.flush(new THREE.Group());
    const far = kit.chunks.filter((c) => c.label === 'far');
    expect(far).toHaveLength(1);
    expect(far[0]!.triangles).toBe(24);
    expect(far[0]!.mesh.geometry.getAttribute('color')).toBeDefined();
    expect(kit.chunks.filter((c) => c.label === 'surface:plaster')[0]!.triangles).toBe(12);
    expect(kit.chunks.filter((c) => c.label === 'terrain:rock')[0]!.triangles).toBe(12);
    kit.dispose();
  });

  it('without a partition it keeps the legacy one-mesh-per-material-and-cell behaviour', () => {
    const kit = new SceneKit(lib, { chunk: 100 });
    kit.surface('marble', 5, 0).boxAt(5, 1, 0, 1, 1, 1);
    kit.surface('marble', 505, 0).boxAt(505, 1, 0, 1, 1, 1);
    expect(kit.flush(new THREE.Group()).meshes).toBe(2);
    kit.dispose();
  });
});

// ───────────────────────────── VisibilityManager ─────────────────────────────

function boxMesh(x: number, y: number, z: number, size = 2, cast = false): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshBasicMaterial());
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.updateMatrixWorld(true);
  return m;
}

describe('VisibilityManager', () => {
  it('hides static chunks beyond their cull distance and shows them again (with hysteresis), near and far', () => {
    const vis = new VisibilityManager();
    const m = boxMesh(0, 0, 0);
    vis.addStatic(m, { x: 0, y: 0, z: 0, radius: 10, box: [-10, -10, -10, 10, 10, 10], cullDist: 500 });
    vis.updateAt(0, 0, 100);
    expect(m.visible).toBe(true);
    vis.updateAt(0, 0, 509); // 499 m from the box
    expect(m.visible).toBe(true);
    vis.updateAt(0, 0, 520); // 510 m
    expect(m.visible).toBe(false);
    vis.updateAt(0, 0, 505); // 495 m: inside the cull distance but inside the hysteresis band (500 x 0.96 = 480)
    expect(m.visible).toBe(false);
    vis.updateAt(0, 0, 480); // 470 m
    expect(m.visible).toBe(true);
    expect(vis.hiddenCount).toBe(0);
  });

  it('toggles object regions through the layer mask and leaves `visible` to the module', () => {
    const vis = new VisibilityManager();
    const m = boxMesh(0, 0, 300);
    const layersBefore = m.layers.mask;
    vis.addObject(m, { cx: 0, cy: 0, cz: 0, radius: 1.5, cullDist: 200 });
    const cam = new THREE.PerspectiveCamera();
    vis.updateAt(0, 0, 0);
    expect(m.layers.mask).toBe(0);
    expect(m.layers.test(cam.layers)).toBe(false);
    expect(m.visible).toBe(true);
    m.visible = false; // a module hides it for its own reasons; the manager must not show it again
    vis.updateAt(0, 0, 250);
    expect(m.layers.mask).toBe(layersBefore);
    expect(m.visible).toBe(false);
    // a moving object keeps its region: the region follows matrixWorld
    m.visible = true;
    m.position.set(0, 0, -2000);
    m.updateMatrixWorld(true);
    vis.updateAt(0, 0, 250);
    expect(m.layers.mask).toBe(0);
    vis.reset();
    expect(m.layers.mask).toBe(layersBefore);
  });

  it('stops casting shadows beyond shadowDist but keeps drawing', () => {
    const vis = new VisibilityManager();
    const m = boxMesh(0, 0, 0, 2, true);
    vis.addStatic(m, { x: 0, y: 0, z: 0, radius: 1.7, cullDist: 1000, shadowDist: 100 });
    vis.updateAt(0, 0, 50);
    expect(m.castShadow).toBe(true);
    vis.updateAt(0, 0, 400);
    expect(m.castShadow).toBe(false);
    expect(m.visible).toBe(true);
    vis.updateAt(0, 0, 60);
    expect(m.castShadow).toBe(true);
  });

  it('follows the instances of an InstancedMesh and hides it when empty, and hides un-culled meshes outside the frustum', () => {
    const vis = new VisibilityManager();
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 4);
    im.frustumCulled = false;
    const mat = new THREE.Matrix4();
    for (let i = 0; i < 4; i++) im.setMatrixAt(i, mat.makeTranslation(1000 + i, 0, 0));
    im.updateMatrixWorld(true);
    vis.addObject(im, { cx: 0, cy: 0, cz: 0, radius: 0, cullDist: 300, instanced: im, frustum: true });
    vis.updateAt(0, 0, 0);
    expect(im.layers.mask).toBe(0); // 1000 m away
    for (let i = 0; i < 4; i++) im.setMatrixAt(i, mat.makeTranslation(50 + i, 0, 0)); // the flock flew over
    im.instanceMatrix.needsUpdate = true;
    vis.updateAt(0, 0, 0);
    expect(im.layers.mask).not.toBe(0);
    im.count = 0;
    vis.updateAt(0, 0, 0);
    expect(im.layers.mask).toBe(0);
    im.count = 4;
    // frustum: a camera looking down -Z does not see something behind it
    const cam = new THREE.PerspectiveCamera(60, 1, 0.5, 2000);
    cam.position.set(0, 0, 0);
    cam.updateMatrixWorld(true);
    vis.update(cam); // flock at +x 50..53: outside a 60 degree frustum looking along -z
    expect(im.layers.mask).toBe(0);
    cam.lookAt(60, 0, 0);
    cam.updateMatrixWorld(true);
    vis.update(cam);
    expect(im.layers.mask).not.toBe(0);
  });

  it('an observer camera far above the course sees everything (cull distances are widened)', () => {
    const vis = new VisibilityManager();
    const m = boxMesh(0, 0, 0);
    vis.addStatic(m, { x: 0, y: 0, z: 0, radius: 10, box: [-10, -10, -10, 10, 10, 10], cullDist: 500 });
    vis.observerAltitude = 300;
    vis.updateAt(0, 200, 2000); // not an observer: hidden
    expect(m.visible).toBe(false);
    vis.updateAt(0, 400, 2000); // observer: 20 x the range
    expect(m.visible).toBe(true);
    vis.updateAt(0, 200, 2000);
    expect(m.visible).toBe(false);
  });

  it('allocates nothing per update', () => {
    const gc = exposeGc();
    if (!gc) return;
    const vis = new VisibilityManager();
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 5000);
    const parent = new THREE.Group();
    for (let i = 0; i < 400; i++) {
      const m = boxMesh((i % 20) * 150, 0, Math.floor(i / 20) * 150, 4, i % 3 === 0);
      parent.add(m);
      if (i % 2 === 0) vis.addStatic(m, { x: m.position.x, y: 0, z: m.position.z, radius: 3.5, box: [m.position.x - 2, -2, m.position.z - 2, m.position.x + 2, 2, m.position.z + 2], cullDist: 900, shadowDist: 300 });
      else vis.addObject(m, { cx: 0, cy: 0, cz: 0, radius: 3.5, cullDist: 900, frustum: true, ...(i % 4 === 1 ? { governSize: 3 } : {}) });
    }
    vis.governMax = 25; // the draw governor runs in the allocation check too
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 64);
    vis.addObject(im, { cx: 0, cy: 0, cz: 0, radius: 0, cullDist: 600, instanced: im, frustum: true });
    parent.updateMatrixWorld(true);
    const frame = (f: number): void => {
      cam.position.set(300 + (f % 4000) * 0.4, 20, 500 + (f % 700));
      cam.lookAt(1500, 0, -200);
      cam.updateMatrixWorld(true);
      vis.update(cam);
    };
    const camOnlyFrame = (f: number): void => {
      cam.position.set(300 + (f % 4000) * 0.4, 20, 500 + (f % 700));
      cam.lookAt(1500, 0, -200);
      cam.updateMatrixWorld(true);
    };
    for (let f = 0; f < 6000; f++) { frame(f); camOnlyFrame(f); }
    const bytesPerFrame = (run: (f: number) => void): number => {
      const per: number[] = [];
      for (let chunk = 0; chunk < 5; chunk++) {
        gc();
        const h0 = heapUsed();
        for (let f = 0; f < 3000; f++) run(f + chunk * 3000);
        per.push((heapUsed() - h0) / 3000);
      }
      per.sort((a, b) => a - b);
      return per[2]!;
    };
    // the camera moves of the test itself (lookAt & co.) allocate a little: measure them and subtract
    const cameraOnly = bytesPerFrame(camOnlyFrame);
    const managed = bytesPerFrame(frame) - cameraOnly;
    let sink = 0;
    const leaky = bytesPerFrame((f) => { sink += new THREE.Matrix4().elements[0]! + f; frame(f); });
    expect(sink).toBeGreaterThan(0);
    // eslint-disable-next-line no-console
    console.log(`budget: visibility update ${managed.toFixed(1)} B/frame for ${vis.count} entries (control, one Matrix4 per frame: ${leaky.toFixed(1)})`);
    expect(leaky - cameraOnly).toBeGreaterThan(100);
    expect(managed).toBeLessThan(40);
  }, T);
});

describe('object classes', () => {
  const cfg = budgetConfig('solaris', 'high');
  it('gives big waterfalls the whole fog range and decorative effects a short one', () => {
    const basic = new THREE.MeshBasicMaterial({ transparent: true });
    expect(classifyObject('fx:mist', basic)).toBe('fx');
    expect(classifyObject('plunge:sheet', basic)).toBe('water');
    expect(classifyObject('grotto-beams', basic)).toBe('beam');
    expect(classifyObject('destructible:2:pier', new THREE.MeshBasicMaterial())).toBe('gameplay');
    expect(classifyObject('startBay:yacht0:hull', new THREE.MeshBasicMaterial())).toBe('solid');
    expect(objectCull('fx', 300, cfg)).toBeLessThanOrEqual(cfg.fxCull);
    expect(objectCull('water', 250, cfg)).toBeGreaterThan(objectCull('solid', 10, cfg));
    const thread = new THREE.PlaneGeometry(0.7, 41);
    const sheet = new THREE.PlaneGeometry(40, 20);
    expect(apparentSize(thread)).toBeLessThan(apparentSize(sheet) / 3); // a thin water thread is not as visible as its height says
    expect(objectCull('solid', 0.3, cfg)).toBeGreaterThanOrEqual(250);
    expect(objectCull('gameplay', 1, cfg)).toBeGreaterThanOrEqual(450);
  });
});

// ───────────────────────────── HIGH QUALITY ('extreme') ─────────────────────────────

describe('HIGH QUALITY scenery', () => {
  afterEach(() => setExtremeKnobOverride(null));

  const VIEW_KEYS = [
    'pixelFloor', 'objectPixelFloor', 'minChunkCull', 'emissiveCull', 'governMax', 'fxCull', 'beamCull', 'gameplayCull',
    'gameplayMinCull', 'shadowDist', 'minCasterTris', 'cullScale',
  ] as const;

  it.each(IDS)('%s: farView and farTexture are separate overrides on top of Ultra', (id) => {
    const ultra = budgetConfig(id, 'ultra');
    expect(ultra.cullScale).toBe(1);
    for (const q of ['high', 'medium', 'low'] as const) expect(budgetConfig(id, q).cullScale).toBe(1);

    setExtremeKnobOverride(EXTREME_KNOBS);
    expect(budgetConfig(id, 'extreme')).toEqual(ultra);

    setExtremeKnobOverride(['farTexture']); // farView alone
    const far = budgetConfig(id, 'extreme');
    expect(far).toMatchObject({
      pixelFloor: 0.6, objectPixelFloor: 14, minChunkCull: 700, emissiveCull: 1400, governMax: 14, gameplayMinCull: 700,
      shadowDist: 450, minCasterTris: 2000, cullScale: 1.5, farPalette: true,
    });
    for (const key of ['fxCull', 'beamCull', 'gameplayCull'] as const) expect(far[key]).toBeGreaterThanOrEqual(ultra[key]);
    // everything that is not view distance is Ultra's
    for (const key of Object.keys(ultra) as Array<keyof typeof ultra>) {
      if (!(VIEW_KEYS as readonly string[]).includes(key)) expect(far[key], key).toEqual(ultra[key]);
    }

    setExtremeKnobOverride(EXTREME_KNOBS.filter((k) => k !== 'farTexture'));
    expect(budgetConfig(id, 'extreme')).toEqual({ ...ultra, farPalette: false });
    setExtremeKnobOverride(null); // shipped: both
    expect(budgetConfig(id, 'extreme')).toEqual({ ...far, farPalette: false });
    expect(budgetConfig(id, 'ultra')).toEqual(ultra); // knobs never reach the four old presets
  });

  it.each(IDS)('%s: builds Ultra\'s geometry, lights and mist; with the knobs off also its meshes', (id) => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const build = (quality: QualityPreset): { meshes: number; triangles: number; lights: number; real: number; mist: string } => {
      const materials = createFlatMaterialLibrary();
      const runtime = buildTrackRuntime({ layout, spline, materials, quality, bus: new EventBus() });
      const pool = (runtime as unknown as { lights: { count: number; maxLights: number } }).lights;
      const out = { ...totals(runtime.group), lights: pool.count, real: pool.maxLights, mist: JSON.stringify(runtime.mistVolumes) };
      runtime.dispose();
      materials.dispose();
      return out;
    };
    const ultra = build('ultra');
    setExtremeKnobOverride(EXTREME_KNOBS);
    expect(build('extreme')).toEqual(ultra);
    setExtremeKnobOverride([]); // every knob on: only budget, material and visibility choices may differ
    const full = build('extreme');
    expect({ ...full, meshes: 0 }).toEqual({ ...ultra, meshes: 0 });
  }, T);
});

// ───────────────────────────── the real runtimes ─────────────────────────────

interface Limits {
  /** Kit meshes (static chunks), all meshes under the runtime group. */
  kitMeshes: number;
  meshes: number;
  /** Total triangles of everything in the group (static + dynamic). */
  triangles: number;
  /** Chase views: median / p95 of scenery draws and triangles. */
  drawsMedian: number;
  drawsP95: number;
  trisMedian: number;
  trisP95: number;
}

/** Achieved + ~10 % after the final module wave (new custom fx materials, hero barge hull, destructible clusters: see dev/tracks-README.md): raise only with a written reason. Numbers: `budget:` lines of this test. Medium triangles p95: <= 350k. */
/**
 * 'extreme' (HIGH QUALITY) builds Ultra's geometry with the farView knob: the longer view distance draws more of it per
 * view (measured: median / p95 draws +13 / +17 on Solaris, +7 / +12 on Ironvale, -1 / +1 on Synesthesia, whose far
 * chunks farTexture folds into the textured terrain, so it also builds two fewer static chunks than Ultra).
 */
/**
 * The product limits for a new course (docs/tracks/more-tracks/BRIEF.md section 6): the highest of what the finished courses
 * measure per field, with the median draws held to the ride's pass of 65 (AC-28) and medium p95 triangles at most 350k. They
 * stay as the CEILING that no course may pass without a written, bounded exception (FROSTMAW_CEILING, CALDERA_CEILING);
 * each course below carries its own tightened entry.
 */
const NEW_COURSE_LIMITS: Record<QualityPreset, Limits> = {
  extreme: { kitMeshes: 60, meshes: 260, triangles: 920000, drawsMedian: 65, drawsP95: 120, trisMedian: 790000, trisP95: 820000 },
  ultra: { kitMeshes: 60, meshes: 260, triangles: 920000, drawsMedian: 65, drawsP95: 101, trisMedian: 775000, trisP95: 800000 },
  high: { kitMeshes: 60, meshes: 260, triangles: 810000, drawsMedian: 65, drawsP95: 98, trisMedian: 680000, trisP95: 705000 },
  medium: { kitMeshes: 120, meshes: 340, triangles: 525000, drawsMedian: 65, drawsP95: 100, trisMedian: 280000, trisP95: 350000 },
  low: { kitMeshes: 100, meshes: 330, triangles: 450000, drawsMedian: 60, drawsP95: 95, trisMedian: 230000, trisP95: 282000 },
};

/**
 * Entries of the three new courses, set by the integrator after stages 1 and 2 to about 10 % over what each measured (the
 * `budget:` lines of this test; flat materials, no water / sky / particles; whole course: sectors, hidden routes, shared
 * gameplay visuals). Kit chunks and the median draws are never above the product ceiling above; the mesh count of Kowloon
 * (265 to 329) is above the ceiling at extreme, ultra and high because about 90 of its meshes are the shared fragments of
 * 20 breakables and about 40 the shared ramp / obstacle / fx visuals (market stalls, bus wrecks, the railcar): written reason.
 * Measured (kit, meshes, total triangles k, draws median/p95, view triangles k median/p95):
 *   frostmaw extreme 33 239 917 62/89 672/763, ultra 33 240 917 52/81 659/754, high 32 239 828 51/80 588/674,
 *            medium 92 293 527 48/71 170/240, low 87 288 457 44/64 144/198
 * Frostmaw's triangle limits were raised twice for its art overhaul (the owner asked for every part of the course to be reviewed
 * and remodelled), to about 3 % over the numbers of the time. First: fracture columns in the glacier faces on high and above,
 * broken ice and rock in the hidden routes and on the quay, meltwater currents. Second: the walls' outcrops, gullies and hoods,
 * the vault's broken headland, the remodelled falls, ramps, calving, pillars, buoys and lock gate. They were re-based once more
 * when that overhaul was merged with the remodelled ships (reason above FROSTMAW_LIMITS). Draw calls stay inside the earlier
 * limits; the total triangles are ABOVE the product ceiling above at high, medium and low (FROSTMAW_CEILING bounds it).
 *   kowloon  extreme 36 265 684 59/118 595/653, ultra 37 269 684 49/87 588/650, high 37 269 595 49/87 507/566,
 *            medium 95 327 429 51/89 156/239, low 93 329 355 44/74 125/187
 *   caldera  extreme 29 214 580 57/80 502/525, ultra 32 220 580 49/64 499/519, high 30 218 500 49/63 424/446,
 *            medium 112 300 358 48/62 142/167, low 97 299 314 40/56 131/155
 */
// Frostmaw's triangle ceilings (and nothing else of the row) rose when the two icebreakers were remodelled from a few flat boxes
// into real ships (scenery/frostmaw/ship*.ts: lofted hulls, decks, rails, rows of framed windows, cranes, masts, boats,
// helideck, icicles): totals extreme / ultra 612k -> 632k, high 516k -> 545k, medium 351k -> 363k; low unchanged.
// They rose once more, modestly, for the finishing pass on the owner's sample ship (framed cabin and freeing ports, the broken
// ice under the bow now in the ship's own paint instead of the course's pale ice, the towing notch, snow drifts, deck cargo,
// the helicopter and the hands on deck): totals extreme / ultra 632k -> 644k (the course share frostmaw-budget.test.ts holds),
// high 545k -> 560k, and the medium p95 view 179k -> 185k (medium draws each ship as one chunk, so the whole of it counts
// wherever it is in the frame; ultra and high put the crumbs in a mesh that leaves the frame at 260 m). Low is unchanged.
// Measured then (extreme / ultra, high, medium, low): totals 638k, 551k, 359k, 308k; p95 view medium 182k.
// RE-BASED after the art overhaul was merged with those ships. The art of both sides is kept as built, so the triangle fields
// (and nothing else of the row) moved to what the merged course measures plus about 2 %; extreme and ultra totals stop at the
// product figure, 0.3 % over the measurement, and the low median view did not need raising. The art overhaul on its own already
// measured 837k (extreme / ultra), 749k, 489k and 430k in total, over the earlier limits (its last rounds were not re-measured);
// the ships add about 80k at high and above, 38k on medium and 27k on low. Measured merged: totals 917k / 917k, 828k, 527k,
// 457k; view median / p95 672k/763k, 659k/754k, 588k/674k, 170k/240k, 144k/198k.
// There is next to no room left: new geometry on this course has to be paid for by trimming other geometry.
const FROSTMAW_LIMITS: Record<QualityPreset, Limits> = {
  extreme: { kitMeshes: 48, meshes: 264, triangles: 920000, drawsMedian: 65, drawsP95: 106, trisMedian: 685000, trisP95: 779000 },
  ultra: { kitMeshes: 48, meshes: 270, triangles: 920000, drawsMedian: 62, drawsP95: 95, trisMedian: 672000, trisP95: 769000 },
  high: { kitMeshes: 48, meshes: 270, triangles: 845000, drawsMedian: 62, drawsP95: 95, trisMedian: 600000, trisP95: 687000 },
  medium: { kitMeshes: 120, meshes: 340, triangles: 537000, drawsMedian: 58, drawsP95: 90, trisMedian: 173000, trisP95: 245000 },
  low: { kitMeshes: 100, meshes: 330, triangles: 466000, drawsMedian: 52, drawsP95: 74, trisMedian: 145000, trisP95: 202000 },
};
/**
 * KOWLOON, raised after the art overhaul the owner asked for (every building, vehicle and the freighter remodelled as detailed
 * objects on one textured city material in place of flat boxes, and a modelled waterfront and wharf where there was empty water
 * and bare ground): triangles up by about 30 % in total, up to the product ceiling and never over it. Draws stay where they
 * were. The two city layers are cut into spans on high and up (runtime/budgetConfig COURSE_SPANS) so that the median view stays
 * near the old figure; that is why there are more, smaller static chunks. To fit the ceiling, thin members are three-sided bars
 * and the lower presets carry plainer lamps, lanterns and fittings. Set about 3 % over what was measured, or at the ceiling.
 * Measured after the fourth art round (static kit meshes, meshes, thousand triangles, draws median/p95, view thousands
 * median/p95), with no limit raised: that round's roofs, houses and fittings are paid for by a coarser terrain cross-section.
 *   extreme 52 269 908 56/106 620/769, ultra 52 278 908 48/80 614/763, high 55 281 810 47/79 533/658,
 *   medium 89 306 523 46/77 228/338, low 86 303 442 43/67 168/238
 * There is next to no room left: new geometry on this course has to be paid for by trimming other geometry.
 * RE-BASED at high and medium (total triangles only) when the ramp and doorway fixes were merged with this art: the doorways of
 * the culvert, the alley and the monorail gap are 60 m windows, not 79 (layouts/secretMouth.ts), so about 18 m more of the main
 * loop's wall is built and dressed beside each: +3.4k triangles at high, +2.5k on medium. Measured merged: high 813k, medium 526k,
 * ABOVE the product ceiling by under half a percent (KOWLOON_CEILING below bounds it). The art is kept as built.
 * The medium median view went from 229k to 230k when the second ramp round (moved ramps, solid flanks, a wider atrium roof
 * and skylight) was merged with this art: measured 229.2k, far under the product ceiling for a view.
 */
const KOWLOON_LIMITS: Record<QualityPreset, Limits> = {
  extreme: { kitMeshes: 59, meshes: 270, triangles: 920000, drawsMedian: 63, drawsP95: 116, trisMedian: 650000, trisP95: 790000 },
  ultra: { kitMeshes: 59, meshes: 278, triangles: 920000, drawsMedian: 55, drawsP95: 90, trisMedian: 645000, trisP95: 785000 },
  high: { kitMeshes: 60, meshes: 282, triangles: 815000, drawsMedian: 53, drawsP95: 88, trisMedian: 562000, trisP95: 690000 },
  medium: { kitMeshes: 102, meshes: 320, triangles: 528000, drawsMedian: 53, drawsP95: 86, trisMedian: 230000, trisP95: 342000 },
  low: { kitMeshes: 94, meshes: 312, triangles: 450000, drawsMedian: 48, drawsP95: 74, trisMedian: 185000, trisP95: 252000 },
};
// Caldera raised after round 1 of its art overhaul, which replaced the course's drum-and-box shapes (the owner could not tell what
// they were) with faceted hexagonal basalt: columnar arches, sea stacks, doorway columns, volcano cones, a real harbour and rig.
// Draws and chunk counts did not grow; the triangles did, and stay under the ceiling above at every preset (measured: kit, meshes,
// total k, draws median/p95, view k median/p95: extreme 17 224 843 51/72 751/778, ultra 18 227 843 45/62 739/765,
// high 20 229 768 45/62 665/693, medium 75 281 496 46/68 238/344, low 76 300 440 44/66 185/275).
// Round 2 (the second art review) raised the whole-lap total of extreme and ultra by 15k (1.7 %) and extreme's p95 view by 6k:
// the volcanoes have gullied flanks, broken rims, a shoulder cone and draped crater lava; the whirlpool has its converging foam
// arms and a wall broken by buttresses, lava pours and vents. Paid for in part by coarser rock, curtains, falls, cracks and geyser
// jets. Every figure stays under the ceiling above; the five volcanoes are separate meshes on high and up (a few draws more).
// (Measured after round 2, same columns: extreme 18 229 887 54/75 784/816, ultra 22 233 887 46/65 756/789,
// high 22 233 792 47/65 673/704, medium 74 278 502 46/67 244/347, low 73 293 420 45/65 184/281.)
// Round 3 raised only the median view of extreme (785k to 790k) and high (678k to 680k), both to the ceiling above: the ramps are
// ropey lava with their own relief, the toppled rig lies as a burning wreck, the Geyser Ledge bank, the vault's exit wall and the
// foot of the cave and rig-route walls are columns and fallen rock where they were smooth sheets. Paid for in part by leaner
// lantern heads, ash drifts, volcano cones and edge studs.
// (Measured after round 3: extreme 18 233 892 54/73 786/815, ultra 22 237 892 47/65 760/790, high 22 237 796 47/65 679/705,
// medium 74 282 505 47/67 243/349, low 73 297 423 46/66 185/281.)
// The last pass raised only extreme's 95th view (816k to 819k, ceiling 820k): the lava of the whirlpool wall now pours from the
// rim between levees onto fans of fallen rock. Paid for in part by coarser cones, the stubs of the lesser magma posts on high
// and fewer fan blocks on low. (Measured: extreme 18 233 894 54/73 788/817, ultra 22 237 894 47/65 762/792,
// high 22 237 795 47/65 679/704, medium 74 282 506 47/67 244/350, low 73 297 424 46/66 186/282.)
// Round 4 (the art director still asked "what is that?" at the ramps, the barriers, the lap-2 rig wreck, the Great Geyser's foot,
// the booster arrows and walls that were smooth sheets) raised the triangle limits only: about 12 % on total triangles (4 % on
// low) and up to 12 % on view triangles, which puts them ABOVE the product ceiling above (CALDERA_CEILING below bounds it). What the
// triangles bought: bedded relief on the bare walls, humped flows with levees and broken fronts for ramps, open girder work for
// the fallen derrick, a stepped sinter foot and column bundles, rock under the lamps, the far crater slope, churned foam riding
// the swell. Draws, meshes and static chunks did not need raising; the new triangles are small facets and soft foam grids.
// (Measured after round 4: extreme 18 235 989 55/78 852/884, ultra 22 239 989 49/68 821/852, high 22 239 886 49/68 730/758,
// medium 72 280 563 49/71 275/386, low 74 299 459 48/68 196/293.)
const CALDERA_LIMITS: Record<QualityPreset, Limits> = {
  extreme: { kitMeshes: 32, meshes: 236, triangles: 1005000, drawsMedian: 63, drawsP95: 88, trisMedian: 865000, trisP95: 898000 },
  ultra: { kitMeshes: 36, meshes: 242, triangles: 1005000, drawsMedian: 54, drawsP95: 71, trisMedian: 835000, trisP95: 866000 },
  high: { kitMeshes: 34, meshes: 240, triangles: 900000, drawsMedian: 54, drawsP95: 70, trisMedian: 742000, trisP95: 772000 },
  medium: { kitMeshes: 120, meshes: 330, triangles: 573000, drawsMedian: 53, drawsP95: 74, trisMedian: 280000, trisP95: 393000 },
  low: { kitMeshes: 100, meshes: 330, triangles: 468000, drawsMedian: 48, drawsP95: 72, trisMedian: 200000, trisP95: 298000 },
};

/** Frostmaw's written exception to the product ceiling (reason above FROSTMAW_LIMITS): total triangles at high, medium and low only. */
const FROSTMAW_CEILING: Record<QualityPreset, Limits> = {
  ...NEW_COURSE_LIMITS,
  high: { ...NEW_COURSE_LIMITS.high, triangles: 850000 },
  medium: { ...NEW_COURSE_LIMITS.medium, triangles: 540000 },
  low: { ...NEW_COURSE_LIMITS.low, triangles: 470000 },
};

/** Caldera's written exception to the product ceiling (reason above CALDERA_LIMITS): triangles only, and bounded here. */
const CALDERA_CEILING: Record<QualityPreset, Limits> = {
  extreme: { ...NEW_COURSE_LIMITS.extreme, triangles: 1010000, trisMedian: 870000, trisP95: 900000 },
  ultra: { ...NEW_COURSE_LIMITS.ultra, triangles: 1010000, trisMedian: 840000, trisP95: 870000 },
  high: { ...NEW_COURSE_LIMITS.high, triangles: 905000, trisMedian: 745000, trisP95: 775000 },
  medium: { ...NEW_COURSE_LIMITS.medium, triangles: 575000, trisP95: 395000 },
  low: { ...NEW_COURSE_LIMITS.low, triangles: 470000, trisP95: 300000 },
};

/** Kowloon's written exception to the product ceiling (reason above KOWLOON_LIMITS): total triangles at high and medium only. */
const KOWLOON_CEILING: Record<QualityPreset, Limits> = {
  ...NEW_COURSE_LIMITS,
  high: { ...NEW_COURSE_LIMITS.high, triangles: 815000 },
  medium: { ...NEW_COURSE_LIMITS.medium, triangles: 530000 },
};

const LIMITS: Record<PlayableTrackId, Record<QualityPreset, Limits>> = {
  frostmaw: FROSTMAW_LIMITS,
  kowloon: KOWLOON_LIMITS,
  caldera: CALDERA_LIMITS,
  // Solaris Cove art pass (limits raised by at most 10 %, was: triangles 870k/870k/720k/482k, kit meshes 38/38/38/112,
  // view triangles as before the pass): the white box villas, bare sand spit, flat grey aqueduct niches, bare flume slab
  // and faceted islands became painted houses, a quayside town, modelled masonry, planting and per-pixel course materials
  // (paint, ground cover, island skin; each is one more mesh in the cells it reaches, most of all on Medium).
  solaris: {
    extreme: { kitMeshes: 40, meshes: 204, triangles: 920000, drawsMedian: 81, drawsP95: 116, trisMedian: 785000, trisP95: 840000 },
    ultra: { kitMeshes: 40, meshes: 215, triangles: 920000, drawsMedian: 72, drawsP95: 100, trisMedian: 775000, trisP95: 830000 },
    high: { kitMeshes: 40, meshes: 215, triangles: 780000, drawsMedian: 71, drawsP95: 100, trisMedian: 645000, trisP95: 698000 },
    medium: { kitMeshes: 123, meshes: 300, triangles: 510000, drawsMedian: 68, drawsP95: 100, trisMedian: 255000, trisP95: 320000 },
    low: { kitMeshes: 88, meshes: 268, triangles: 412000, drawsMedian: 56, drawsP95: 78, trisMedian: 228000, trisP95: 276000 },
  },
  ironvale: {
    extreme: { kitMeshes: 37, meshes: 247, triangles: 918000, drawsMedian: 69, drawsP95: 120, trisMedian: 782000, trisP95: 814000 },
    ultra: { kitMeshes: 39, meshes: 253, triangles: 918000, drawsMedian: 62, drawsP95: 101, trisMedian: 772000, trisP95: 800000 },
    high: { kitMeshes: 37, meshes: 251, triangles: 810000, drawsMedian: 62, drawsP95: 98, trisMedian: 676000, trisP95: 703000 },
    medium: { kitMeshes: 116, meshes: 337, triangles: 525000, drawsMedian: 64, drawsP95: 99, trisMedian: 275000, trisP95: 349000 },
    low: { kitMeshes: 98, meshes: 327, triangles: 448000, drawsMedian: 52, drawsP95: 86, trisMedian: 222000, trisP95: 281000 },
  },
  // Flat materials, no water / sky / particles. The rebuilt ride (docs/tracks/synesthesia-ride-design.md): nine interior
  // rooms, the half-pipe, jellyfish, belly, tower, crypt and counter set pieces, nine more water ribbons, the neon art set.
  // Tightened after stage 3 (the art has landed) to about 10-12 % over what then measured (extreme, ultra, high, medium,
  // low): static chunks 5/5/5/23/14, meshes 156/156/156/174/164, triangles total 433k/433k/371k/237k/193k, draws median
  // 59/53/53/58/53 and p95 107/82/82/90/86, view triangles median 314k/307k/265k/127k/106k and p95 381k/359k/305k/164k/148k.
  // Interiors are culled by distance (src/tracks/scenery/synesthesia/interiors/kit.ts), so draws and view triangles stay a
  // chase view's worth. The product limits of AC-28 (median draws at most 65, at most 800k triangles) hold with room: the old
  // light course was 24 / 27 draws median and 350k triangles. Raise only with a written reason.
  synesthesia: {
    extreme: { kitMeshes: 8, meshes: 172, triangles: 477000, drawsMedian: 65, drawsP95: 118, trisMedian: 346000, trisP95: 420000 },
    ultra: { kitMeshes: 8, meshes: 172, triangles: 477000, drawsMedian: 59, drawsP95: 91, trisMedian: 338000, trisP95: 395000 },
    high: { kitMeshes: 8, meshes: 172, triangles: 408000, drawsMedian: 59, drawsP95: 91, trisMedian: 292000, trisP95: 336000 },
    medium: { kitMeshes: 26, meshes: 192, triangles: 261000, drawsMedian: 64, drawsP95: 100, trisMedian: 140000, trisP95: 181000 },
    low: { kitMeshes: 16, meshes: 181, triangles: 213000, drawsMedian: 59, drawsP95: 95, trisMedian: 117000, trisP95: 163000 },
  },
};

interface Measured {
  q: QualityPreset;
  kitMeshes: number;
  meshes: number;
  triangles: number;
  draws: { median: number; p95: number; max: number };
  tris: { median: number; p95: number; max: number };
  casters: { median: number; max: number };
}

const results = new Map<string, Measured[]>();

function totals(root: THREE.Object3D): { meshes: number; triangles: number } {
  let meshes = 0;
  let triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    const n = (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
    triangles += n * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  return { meshes, triangles };
}

describe.each(IDS)('%s budget', (id) => {
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const measured: Measured[] = [];
  results.set(id, measured);

  it.each(QUALITIES)('%s: static chunks are tight and finite, totals and chase views within budget', (q) => {
    const materials = createFlatMaterialLibrary();
    const runtime = buildTrackRuntime({ layout, spline, materials, quality: q, bus: new EventBus() }) as TrackRuntime;
    runtime.setMode('arcade');
    const group = runtime.group;
    const t = totals(group);
    const chunks = runtime.staticChunks;
    // Synesthesia has few static chunks, and extreme folds its far ones into the terrain: 5 of them.
    expect(chunks.length).toBeGreaterThan(id === 'synesthesia' ? 4 : 5);

    // every kit chunk: finite attributes, a bounding sphere that holds every vertex and is tight against the AABB
    for (const c of chunks) {
      const g = c.mesh.geometry;
      const pos = g.getAttribute('position');
      const bs = g.boundingSphere!;
      expect(Number.isFinite(bs.radius) && Number.isFinite(bs.center.x + bs.center.y + bs.center.z), c.mesh.name).toBe(true);
      let maxD = 0;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        if (!Number.isFinite(x + y + z)) throw new Error(`${c.mesh.name}: NaN position`);
        maxD = Math.max(maxD, Math.hypot(x - bs.center.x, y - bs.center.y, z - bs.center.z));
      }
      expect(maxD, `${c.mesh.name} sphere holds its vertices`).toBeLessThanOrEqual(bs.radius * 1.001 + 1e-3);
      const half = Math.hypot(c.max.x - c.min.x, c.max.y - c.min.y, c.max.z - c.min.z) / 2;
      expect(bs.radius, `${c.mesh.name} sphere is tight against its box`).toBeLessThanOrEqual(half * 1.02 + 0.5);
      for (const name of ['normal', 'uv', 'aWaterY', 'color']) {
        const a = g.getAttribute(name);
        if (!a) continue;
        for (let i = 0; i < a.array.length; i++) if (!Number.isFinite(a.array[i]!)) throw new Error(`${c.mesh.name}: NaN ${name}`);
      }
      expect(c.triangles).toBeGreaterThan(0);
    }

    // chase views like the harness / game: 12 m behind, 5 m above, 60 m ahead, every 100 m of the main line
    const draws: number[] = []; const tris: number[] = []; const casters: number[] = [];
    for (let s = 50; s < spline.mainLength - 20; s += 100) {
      const cam = chaseCamera(spline, s);
      for (let k = 0; k < 2; k++) runtime.update(1 / 30, 60, cam, null);
      group.updateMatrixWorld(true);
      const v = countView(group, cam);
      draws.push(v.draws); tris.push(v.triangles); casters.push(v.casterDraws);
    }
    const d = summarize(draws); const tr = summarize(tris); const cs = summarize(casters);
    measured.push({ q, kitMeshes: chunks.length, meshes: t.meshes, triangles: t.triangles, draws: d, tris: tr, casters: { median: cs.median, max: cs.max } });
    const L = LIMITS[id][q];
    expect(chunks.length).toBeLessThanOrEqual(L.kitMeshes);
    expect(t.meshes).toBeLessThanOrEqual(L.meshes);
    expect(t.triangles).toBeLessThanOrEqual(L.triangles);
    expect(d.median).toBeLessThanOrEqual(L.drawsMedian);
    expect(d.p95).toBeLessThanOrEqual(L.drawsP95);
    expect(tr.median).toBeLessThanOrEqual(L.trisMedian);
    expect(tr.p95).toBeLessThanOrEqual(L.trisP95);
    for (const v of [...draws, ...tris]) expect(Number.isFinite(v)).toBe(true);
    runtime.dispose();
    materials.dispose();
  }, T);

  it('cuts draws and triangles as the preset drops, and drops the cosmetic families on medium and low', () => {
    const by = new Map(measured.map((m) => [m.q, m]));
    if (by.size < QUALITIES.length) return; // single-test runs
    const hi = by.get('high')!; const md = by.get('medium')!; const lo = by.get('low')!; const ul = by.get('ultra')!;
    expect(ul.triangles).toBeGreaterThanOrEqual(hi.triangles);
    expect(hi.triangles).toBeGreaterThan(md.triangles);
    expect(md.triangles).toBeGreaterThanOrEqual(lo.triangles);
    const ex = by.get('extreme')!;
    expect(ex.triangles).toBe(ul.triangles); // the same geometry: HIGH QUALITY only draws it from farther away
    // medium splits heavy materials into more chunks to hold its 350k triangle budget, which costs a few draws over high
    expect(md.draws.median).toBeLessThanOrEqual(hi.draws.median + 8);
    expect(lo.draws.median).toBeLessThanOrEqual(md.draws.median);
    expect(md.tris.median).toBeLessThan(hi.tris.median);
    expect(lo.casters.max).toBeLessThanOrEqual(1);
    // eslint-disable-next-line no-console
    console.log(`budget: ${id} (draws median/p95/max, tris median/p95 k, casters median)\n` + measured.map((m) =>
      `  ${m.q.padEnd(6)} static ${String(m.kitMeshes).padStart(3)} meshes ${String(m.meshes).padStart(3)} tris total ${Math.round(m.triangles / 1000)}k | ` +
      `draws ${m.draws.median}/${m.draws.p95}/${m.draws.max} | tris ${Math.round(m.tris.median / 1000)}k/${Math.round(m.tris.p95 / 1000)}k | casters ${m.casters.median}`).join('\n'));
  });

  it('hides the cosmetic families on medium and low (they stay built, never drawn)', () => {
    for (const q of ['medium', 'low'] as QualityPreset[]) {
      const materials = createFlatMaterialLibrary();
      const runtime = buildTrackRuntime({ layout, spline, materials, quality: q, bus: new EventBus() });
      const drops = cosmeticDrops(q);
      let dropped = 0;
      const cam = new THREE.PerspectiveCamera();
      runtime.group.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh || !drops.some((re) => re.test(o.name))) return;
        dropped++;
        expect(o.layers.test(cam.layers), `${o.name} on ${q}`).toBe(false);
      });
      // Synesthesia has no cosmetic families: its decorative life is instanced and shader-driven
      if (id !== 'synesthesia') expect(dropped).toBeGreaterThan(0);
      runtime.dispose();
      materials.dispose();
    }
    expect(cosmeticDrops('high')).toHaveLength(0);
    expect(cosmeticDrops('low').length).toBeGreaterThan(cosmeticDrops('medium').length);
  }, T);

  it('the camera near / far toggles the real scenery: far chunks are hidden, near ones shown, and nothing leaks into the next view', () => {
    const materials = createFlatMaterialLibrary();
    const runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() }) as TrackRuntime;
    const vis = runtime.visibility!;
    const sparse = id === 'synesthesia'; // a handful of static chunks: open water, no towns or cliffs
    expect(vis.count).toBeGreaterThan(sparse ? 15 : 50);
    const camA = chaseCamera(spline, 100);
    runtime.update(1 / 60, 10, camA, null);
    const shownA = new Set<number>();
    for (let i = 0; i < vis.count; i++) if (vis.isShown(i)) shownA.add(i);
    // 100 m: every static chunk whose box is within its cull distance is shown, every other hidden
    const e = camA.matrixWorld.elements;
    let checked = 0;
    for (let i = 0; i < vis.count; i++) {
      if (!vis.object(i).name.startsWith('kit:')) continue; // static chunks: distance only (objects may also be outside the frustum)
      const d = vis.distanceTo(i, e[12]!, e[13]!, e[14]!);
      if (d < vis.cullDistance(i) * 0.9) { expect(vis.isShown(i)).toBe(true); checked++; }
      if (d > vis.cullDistance(i) * 1.1) expect(vis.isShown(i)).toBe(false);
    }
    // (caldera's rock is one material the whole lap round, so the planner keeps it in few large chunks)
    expect(checked).toBeGreaterThan(sparse ? 1 : id === 'caldera' ? 12 : 20);
    // the far end of the lap hides something that was shown near the start, and vice versa
    const camB = chaseCamera(spline, spline.mainLength * 0.55);
    for (let k = 0; k < 3; k++) runtime.update(1 / 60, 10, camB, null);
    let changed = 0;
    for (let i = 0; i < vis.count; i++) if (vis.isShown(i) !== shownA.has(i)) changed++;
    expect(changed).toBeGreaterThan(5);
    // distance only: objects never hide the very thing the camera stands next to
    const cx = camB.matrixWorld.elements;
    for (let i = 0; i < vis.count; i++) if (vis.object(i).name.startsWith('kit:') && vis.distanceTo(i, cx[12]!, cx[13]!, cx[14]!) < 30) expect(vis.isShown(i)).toBe(true);
    runtime.dispose();
    materials.dispose();
  }, T);

  it('gameplay layer: mode-hidden groups (rings, hazards) and pre-impact catastrophe groups cost zero draws', () => {
    const materials = createFlatMaterialLibrary();
    const runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() }) as TrackRuntime;
    const world = {
      time: 10, mode: 'arcade' as const, leaderLap: 1, leaderMainS: 0,
      pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
      hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1), catastrophes: [],
    };
    const drawsOf = (re: RegExp): number => {
      let n = 0;
      for (let s = 50; s < spline.mainLength - 20; s += 150) {
        const cam = chaseCamera(spline, s);
        for (let k = 0; k < 10; k++) runtime.update(1 / 30, 10 + k / 30, cam, world);
        runtime.group.updateMatrixWorld(true);
        n += countView(runtime.group, cam, (o) => re.test(o.name)).draws;
      }
      return n;
    };
    const rings = /^rings:/;
    const hazards = /^hazards:/;
    const aftermath = /^(obstacle|ramp):\d+:(wreck|barge|railcar)/;
    const alwaysHazards = layout.hazards.some((h) => (h as { always?: boolean }).always === true); // e.g. Ironvale's fuel drums
    runtime.setMode('arcade');
    expect(drawsOf(rings)).toBe(0);
    if (!alwaysHazards) expect(drawsOf(hazards)).toBe(0);
    expect(drawsOf(aftermath)).toBe(0); // phase 0: the aftermath is not there yet
    runtime.setMode('gauntlet');
    expect(drawsOf(rings)).toBe(0);
    if (layout.hazards.length > 0) expect(drawsOf(hazards)).toBeGreaterThan(0);
    runtime.setMode('slalom');
    if (!alwaysHazards) expect(drawsOf(hazards)).toBe(0);
    if (layout.rings.length > 0) expect(drawsOf(rings)).toBeGreaterThan(0);
    runtime.dispose();
    materials.dispose();
  }, T);

  it('reports what could still be merged (same material instance, same attribute layout, not instanced)', () => {
    const materials = createFlatMaterialLibrary();
    const runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() }) as TrackRuntime;
    const kit = new Set<THREE.Object3D>(runtime.staticChunks.map((c) => c.mesh));
    const found = findMergeCandidates(runtime.group, (o) => kit.has(o));
    // eslint-disable-next-line no-console
    console.log(`budget: ${id} merge candidates (same material + layout): ` + found.slice(0, 8).map((c) => `${c.count} x ${c.material} [${c.names.slice(0, 3).join(', ')}]`).join('; '));
    for (const c of found) expect(c.count).toBeGreaterThan(1);
    runtime.dispose();
    materials.dispose();
  }, T);
});

describe('budget pass wiring', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);

  it('farView stretches only the cull distances a module set by hand, never one the merge pass derived', () => {
    for (const [quality, scale] of [['ultra', 1], ['extreme', 1.5]] as const) {
      const materials = createFlatMaterialLibrary();
      const parts = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
      const part = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
      const hand = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
      const derived = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
      const far = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
      hand.userData.cullDist = 400;
      derived.userData.cullDist = 400;
      derived.userData.cullDerived = true;
      far.userData.cullDist = 9000; // beyond the fog distance already: never shortened
      parts.root.add(part, hand, derived, far);
      parts.ctx.addDynamic({ update() {}, dispose() {}, bounds: { x: 0, y: 0, z: 0, radius: 5, cullDist: 120, objects: [part] } });
      parts.kit.flush(parts.root);
      parts.budget.merge = false;
      const vis = applyBudgetPass(parts);
      const cull = (o: THREE.Object3D): number => {
        for (let i = 0; i < vis.count; i++) if (vis.object(i) === o) return vis.cullDistance(i);
        throw new Error('not registered');
      };
      expect(cull(part)).toBe(120 * scale);
      expect(cull(hand)).toBe(400 * scale);
      expect(cull(derived)).toBe(400);
      expect(cull(far)).toBe(9000);
      parts.kit.dispose();
      parts.fx.dispose();
      materials.dispose();
    }
  });

  it('DynamicPart.bounds overrides the automatic region of its objects', () => {
    const materials = createFlatMaterialLibrary();
    const parts = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
    const other = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
    other.position.set(10, 0, 0);
    parts.root.add(mesh, other);
    parts.ctx.addDynamic({ update() {}, dispose() {}, bounds: { x: 4000, y: 0, z: 0, radius: 5, cullDist: 123, objects: [mesh] } });
    parts.kit.flush(parts.root);
    const vis = applyBudgetPass(parts);
    let found = -1; let auto = -1;
    for (let i = 0; i < vis.count; i++) { if (vis.object(i) === mesh) found = i; if (vis.object(i) === other) auto = i; }
    expect(found).toBeGreaterThanOrEqual(0);
    expect(vis.cullDistance(found)).toBe(123);
    expect(vis.radius(found)).toBeCloseTo(5, 3);
    expect(auto).toBeGreaterThanOrEqual(0);
    expect(vis.cullDistance(auto)).toBeGreaterThanOrEqual(250); // automatic: from its own size
    vis.updateAt(0, 0, 0); // the explicit region sits 4 km away: hidden although the mesh itself is at the origin
    expect(vis.isShown(found)).toBe(false);
    expect(vis.isShown(auto)).toBe(true);
    parts.kit.dispose();
    parts.fx.dispose();
    materials.dispose();
  });

  it('forces one pass for transparent double-sided materials and keeps opaque ones alone', () => {
    const materials = createFlatMaterialLibrary();
    const parts = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    const sheet = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide });
    const solid = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    parts.root.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sheet), new THREE.Mesh(new THREE.PlaneGeometry(2, 2), solid));
    parts.kit.flush(parts.root);
    applyBudgetPass(parts);
    expect(sheet.forceSinglePass).toBe(true);
    expect(solid.forceSinglePass).toBe(false);
    parts.kit.dispose();
    parts.fx.dispose();
    materials.dispose();
  });

  it('enabled:false restores the pre-budget behaviour (anchor chunks, no regions)', () => {
    budgetOverrides.enabled = false;
    try {
      const materials = createFlatMaterialLibrary();
      const runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() }) as TrackRuntime;
      expect(runtime.visibility!.count).toBe(0);
      expect(runtime.staticChunks.length).toBeGreaterThan(150); // one mesh per (material, 400 m XZ cell)
      runtime.dispose();
      materials.dispose();
    } finally {
      delete budgetOverrides.enabled;
    }
  }, T);
});

describe('static merge (fx palettes, staticness sweep, view-model chunking)', () => {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);

  function setup(): { parts: ReturnType<typeof createBuildContext>; materials: ReturnType<typeof createFlatMaterialLibrary> } {
    const materials = createFlatMaterialLibrary();
    const parts = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    return { parts, materials };
  }
  const done = (parts: ReturnType<typeof createBuildContext>, materials: ReturnType<typeof createFlatMaterialLibrary>): void => {
    parts.kit.dispose();
    parts.fx.dispose();
    materials.dispose();
  };
  const triangles = (m: THREE.Mesh): number => m.geometry.getIndex()!.count / 3;

  it('fx palette variants: different tints / flows share one variant, parameters ride in vertex attributes', () => {
    const { parts, materials } = setup();
    const a = parts.fx.waterfall({ width: 4, height: 10, tint: '#ff0000', flow: 1.2, foam: 0.3, opacity: 0.5 });
    const b = parts.fx.waterfall({ width: 8, height: 20, tint: '#00ff00', flow: 0.7, foam: 0.9, opacity: 0.9 });
    expect(a.material).not.toBe(b.material);
    const ia = parts.fx.mergeInfo!(a.material as THREE.Material)!;
    const ib = parts.fx.mergeInfo!(b.material as THREE.Material)!;
    expect(ia.variant).toBe(ib.variant);
    expect(ia.kind).toBe('waterfall');
    expect(ia.attributes.aFxP).toEqual([1.2, 0.3, 0.5, expect.any(Number)]);
    expect(ib.attributes.aFxP![0]).toBe(0.7);
    expect(ia.attributes.aFxC).toHaveLength(3);
    expect(ia.local || ia.origin).toBe(false); // the waterfall shader has no object-space input
    const beam = parts.fx.beam({ radiusBottom: 1, radiusTop: 3, height: 20, color: '#ffcc66', intensity: 2 });
    const bi = parts.fx.mergeInfo!(beam.material as THREE.Material)!;
    expect(bi.local && bi.origin).toBe(true); // angle around its own axis and a per-object phase
    expect(parts.fx.mergeInfo!(new THREE.MeshBasicMaterial())).toBeNull();
    const cloth = parts.fx.cloth({ width: 3, height: 2, colorA: '#fff', colorB: '#000' });
    expect(parts.fx.mergeInfo!(cloth.material as THREE.Material)!.identityOnly).toBe(true);
    done(parts, materials);
  });

  it('merges proven-static fx meshes (baked world transform, palette variant, same triangles) and leaves the moving and the hidden ones alone', () => {
    const { parts, materials } = setup();
    const staticMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < 12; i++) {
      const f = parts.ctx.frame(0, 80 + i * 25, 28, 3);
      const m = parts.fx.waterfall({ width: 6, height: 15, tint: i % 2 ? '#a0f0ff' : '#c4f5f2', flow: 1 + (i % 3) * 0.2 });
      m.position.set(f.x, f.y, f.z);
      m.rotation.y = i * 0.3;
      parts.root.add(m);
      staticMeshes.push(m);
    }
    const mover = parts.fx.waterfall({ width: 6, height: 15 });
    const hidden = parts.fx.waterfall({ width: 6, height: 15 });
    parts.root.add(mover, hidden);
    mover.position.set(0, 0, 0);
    let swing = 0;
    parts.ctx.addDynamic({
      update(_dt, time) { swing = time; mover.position.x = 100 + Math.sin(swing) * 3; },
      setMode(mode) { hidden.visible = mode === 'gauntlet'; },
      dispose() {},
    });
    const before = staticMeshes.reduce((n, m) => n + triangles(m), 0);
    const stats = mergeStaticMeshes(parts, new Set());
    expect(stats.sweepError).toBeUndefined();
    expect(stats.proven).toBeGreaterThanOrEqual(12);
    expect(stats.rejected['changed in the sweep']).toBeGreaterThanOrEqual(2); // the mover and the mode-hidden one
    for (const m of staticMeshes) expect(m.parent, 'merged originals are detached').toBeNull();
    expect(mover.parent).toBe(parts.root);
    expect(hidden.parent).toBe(parts.root);
    const merged: THREE.Mesh[] = [];
    parts.root.traverse((o) => { if (o.name.startsWith('merged:fx:waterfall')) merged.push(o as THREE.Mesh); });
    expect(merged.length).toBeGreaterThanOrEqual(1);
    expect(merged.length).toBeLessThan(staticMeshes.length);
    expect(merged.reduce((n, m) => n + triangles(m), 0)).toBe(before);
    const variant = parts.fx.mergeInfo!(staticMeshes[0]!.material as THREE.Material)!.variant;
    for (const m of merged) {
      expect(m.material).toBe(variant);
      expect(m.geometry.getAttribute('aFxP')).toBeDefined();
      expect(m.geometry.getAttribute('aFxC')).toBeDefined();
      expect(m.geometry.getAttribute('aWf')).toBeDefined(); // the waterfall's own attribute survives
      const pos = m.geometry.getAttribute('position');
      const bs = m.geometry.boundingSphere!;
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
        expect(Math.hypot(pos.getX(i) - bs.center.x, pos.getY(i) - bs.center.y, pos.getZ(i) - bs.center.z)).toBeLessThanOrEqual(bs.radius + 1e-3);
      }
    }
    // every member keeps its OWN parameters (not the first member's): flows 1, 1.2 and 1.4 and two tints all survive
    const flows = new Set<number>();
    const tints = new Set<string>();
    for (const m of merged) {
      const p = m.geometry.getAttribute('aFxP');
      const c = m.geometry.getAttribute('aFxC');
      for (let i = 0; i < p.count; i++) { flows.add(Math.round(p.getX(i) * 100) / 100); tints.add(`${c.getX(i).toFixed(3)},${c.getY(i).toFixed(3)},${c.getZ(i).toFixed(3)}`); }
    }
    expect([...flows].sort()).toEqual([1, 1.2, 1.4]);
    expect(tints.size).toBe(2);
    // a baked vertex equals the original vertex through the original matrix: the first static waterfall's first vertex
    const probe = staticMeshes[0]!;
    probe.updateMatrixWorld(true);
    const op = probe.geometry.getAttribute('position');
    const expected = new THREE.Vector3(op.getX(0), op.getY(0), op.getZ(0)).applyMatrix4(probe.matrixWorld);
    let found = false;
    for (const m of merged) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count && !found; i++) if (Math.hypot(pos.getX(i) + m.position.x - expected.x, pos.getY(i) + m.position.y - expected.y, pos.getZ(i) + m.position.z - expected.z) < 1e-3) found = true;
    }
    expect(found).toBe(true);
    done(parts, materials);
  });

  it('never merges event-driven gameplay objects or meshes that read their own transform (non-identity, unknown material)', () => {
    const { parts, materials } = setup();
    const custom = new THREE.MeshBasicNodeMaterial();
    const a = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), custom);
    const b = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), custom);
    a.position.set(5, 1, 5); // non-identity world matrix + unknown material: positionLocal could matter
    b.name = 'checkpoint:holo:veil';
    parts.root.add(a, b);
    const stats = mergeStaticMeshes(parts, new Set());
    expect(a.parent).toBe(parts.root);
    expect(b.parent).toBe(parts.root);
    expect(stats.rejected['transform']).toBeGreaterThanOrEqual(1);
    expect(stats.rejected['event-driven']).toBeGreaterThanOrEqual(1);
    custom.dispose();
    done(parts, materials);
  });

  it('kit: every fx.pulseStrip drawn through kit.custom() shares ONE palette mesh set with per-vertex colour / speed / intensity', () => {
    const { parts, materials } = setup();
    parts.kit.setPulsePalette(parts.fx.pulsePalette!());
    parts.kit.setPartition(parts.partition, { minChunkTris: 1e9, maxSpan: 1e9, maxGap: 1e9 });
    const m1 = parts.fx.pulseStrip('#ff0000', 1, 2);
    const m2 = parts.fx.pulseStrip('#00ff00', 3, 4);
    const f = parts.ctx.frame(0, 300, 0, 3);
    parts.kit.custom(m1, f.x, f.z).boxAt(f.x, f.y, f.z, 1, 1, 1);
    parts.kit.custom(m2, f.x + 5, f.z).boxAt(f.x + 5, f.y, f.z, 1, 1, 1);
    const group = new THREE.Group();
    parts.kit.flush(group);
    const pal = parts.kit.chunks.filter((c) => c.label === 'pulse');
    expect(pal).toHaveLength(1);
    const g = pal[0]!.mesh.geometry;
    expect(g.getAttribute('aPulse')).toBeDefined();
    const speeds = new Set<number>();
    for (let i = 0; i < g.getAttribute('aPulse').count; i++) speeds.add(g.getAttribute('aPulse').getX(i));
    expect([...speeds].sort()).toEqual([1, 3]);
    expect(kitMaterialNames(parts.kit.chunks)).not.toContain('fx:pulseStrip:legacy');
    done(parts, materials);
  });

  it('draw governor: only the N largest-looking small objects stay, big ones are never dropped, no flicker at the cut', () => {
    const vis = new VisibilityManager();
    vis.governMax = 3;
    vis.governPx = 80;
    const small: THREE.Mesh[] = [];
    for (let i = 0; i < 8; i++) {
      const m = boxMesh(0, 0, -50 - i * 40, 2); // farther = smaller on screen
      small.push(m);
      vis.addObject(m, { cx: 0, cy: 0, cz: 0, radius: 1.5, cullDist: 1000, governSize: 2 });
    }
    const big = boxMesh(0, 0, -500, 40);
    vis.addObject(big, { cx: 0, cy: 0, cz: 0, radius: 30, cullDist: 1000, governSize: 40 });
    vis.updateAt(0, 0, 0);
    const shown = small.filter((m) => m.layers.mask !== 0);
    expect(big.layers.mask).not.toBe(0); // 40 m at 500 m = 72 px: exempt, takes a slot
    expect(shown.length).toBe(2); // 3 slots: the big one + the 2 nearest
    expect(shown).toEqual([small[0], small[1]]);
    // an exempt object keeps its slot; the cut moves smoothly with the camera and hysteresis keeps the last choice
    vis.updateAt(0, 0, -45);
    vis.updateAt(0, 0, -46);
    const again = small.filter((m) => m.layers.mask !== 0);
    expect(again.length).toBe(2);
    vis.governMax = 0;
    vis.updateAt(0, 0, 0);
    expect(small.every((m) => m.layers.mask !== 0)).toBe(true);
  });

  it('view model + chunk planner: a sparse material gets local chunks only when that draws less; a ubiquitous one stays whole', () => {
    const views = viewSamples(spline, 100);
    expect(views.length).toBeGreaterThan(20);
    const cfg = budgetConfig('solaris', 'high');
    const plan = createChunkPlanner(spline, cfg);
    const box = (x: number, z: number): Float64Array => new Float64Array([x - 10, 0, z - 10, x + 10, 10, z + 10]);
    const part = new SplinePartition(spline, { cellLen: 250, nearR: 500, farSectors: 12 });
    const cellsAt = (ss: number[]): Array<{ o: number; n: number; box: Float64Array }> => ss.map((s) => {
      const p = spline.positionAt(0, s, 0, 0, new THREE.Vector3());
      return { o: part.order(part.classify(p.x, p.y, p.z)), n: 100, box: box(p.x, p.z) };
    }).sort((a, b) => a.o - b.o);
    const small = cellsAt([300, 2000, 3600]);
    const everywhere = cellsAt(Array.from({ length: 16 }, (_, i) => 100 + i * 250));
    const spanSmall = plan({ label: 'surface:test', far: false, edge: 3, cells: small });
    const spanAll = plan({ label: 'surface:test', far: false, edge: 3, cells: everywhere });
    expect(cfg.planSpans).toContain(spanSmall);
    expect(cfg.planSpans).toContain(spanAll);
    const items = [{ x: 0, y: 0, z: 0, r: 1e6, cull: 1e9, tris: 10 }];
    expect(meanView(items, views).draws).toBeCloseTo(1, 5); // a huge always-visible item is drawn in every view
  });
});

const kitMaterialNames = (chunks: ReadonlyArray<{ mesh: THREE.Mesh }>): string[] => chunks.map((c) => (c.mesh.material as THREE.Material).name);

describe('partition', () => {
  it.each(IDS)('%s: every main-line point classifies into a cell of its own sector and far points into far sectors', (id) => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const part = new SplinePartition(spline, { cellLen: 250, nearR: 500, farSectors: 12 });
    const s = { x: 0, z: 0 };
    for (let d = 5; d < spline.mainLength; d += 37) {
      const f = spline.sampleAt(0, d, 0, { branch: 0, s: 0, mainS: 0, u: 0, y: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 0, tz: -1, rx: 1, rz: 0, halfWidth: 30, bankTan: 0, waves: 1, slope: 0, flowX: 0, flowZ: 0, depth: 10, wall: 'open' });
      s.x = f.cx; s.z = f.cz;
      const cell = part.classify(s.x, f.y, s.z);
      expect(part.isFar(cell)).toBe(false);
      const gap = Math.abs(part.order(cell) - d);
      expect(Math.min(gap, spline.mainLength - gap)).toBeLessThanOrEqual(part.cellLen * 0.5 + 24); // the lap closes on itself
    }
    const far = part.classify(1e6, 0, 1e6);
    expect(part.isFar(far)).toBe(true);
    expect(part.order(far)).toBeGreaterThan(part.order(part.cellCount - 1));
  });
});

describe('the entries of the new courses stay under the product ceiling', () => {
  it.each(['frostmaw', 'kowloon', 'caldera'] as const)('%s: kit chunks and draws never above the ceiling; meshes and triangles only where written down', (id) => {
    for (const q of ['extreme', 'ultra', 'high', 'medium', 'low'] as QualityPreset[]) {
      const e = LIMITS[id][q];
      // (their triangles have written, bounded exceptions: FROSTMAW_CEILING, KOWLOON_CEILING, CALDERA_CEILING)
      const c = id === 'caldera' ? CALDERA_CEILING[q] : id === 'frostmaw' ? FROSTMAW_CEILING[q] : KOWLOON_CEILING[q];
      expect(e.kitMeshes, `${id} ${q} kit`).toBeLessThanOrEqual(c.kitMeshes);
      expect(e.drawsMedian, `${id} ${q} draws median`).toBeLessThanOrEqual(c.drawsMedian);
      expect(e.drawsP95, `${id} ${q} draws p95`).toBeLessThanOrEqual(c.drawsP95);
      expect(e.triangles, `${id} ${q} triangles`).toBeLessThanOrEqual(c.triangles);
      expect(e.trisMedian, `${id} ${q} view triangles`).toBeLessThanOrEqual(c.trisMedian);
      expect(e.trisP95, `${id} ${q} view triangles p95`).toBeLessThanOrEqual(c.trisP95);
      // meshes: the ceiling, except Kowloon at extreme, ultra and high (about 130 shared breakable / ramp / obstacle meshes; written reason above)
      if (id === 'kowloon' && (q === 'extreme' || q === 'ultra' || q === 'high')) expect(e.meshes).toBeLessThanOrEqual(300);
      else expect(e.meshes, `${id} ${q} meshes`).toBeLessThanOrEqual(c.meshes + (q === 'extreme' || q === 'ultra' || q === 'high' ? 12 : 0));
    }
  });
});
