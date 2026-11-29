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
 * The measured numbers are printed (`budget:` lines); the asserted limits are the achieved numbers plus ~12 % so a
 * regression shows. The product budget (median <= 55, p95 <= 80 draws at high) is NOT met yet (about 70 / 102-122): see the
 * "Where the budget stands" section of dev/tracks-README.md.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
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
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { VisibilityManager } from '../src/tracks/scenery/runtime/Visibility';

const T = 240_000;
const IDS: PlayableTrackId[] = ['solaris', 'ironvale'];
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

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
      else vis.addObject(m, { cx: 0, cy: 0, cz: 0, radius: 3.5, cullDist: 900, frustum: true });
    }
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
    expect(objectCull('gameplay', 1, cfg)).toBeGreaterThanOrEqual(600);
  });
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

/** Achieved + ~12 %: raise only with a written reason. Numbers: `budget:` lines of this test. */
const LIMITS: Record<PlayableTrackId, Record<QualityPreset, Limits>> = {
  solaris: {
    ultra: { kitMeshes: 47, meshes: 261, triangles: 805280, drawsMedian: 81, drawsP95: 120, trisMedian: 732480, trisP95: 778400 },
    high: { kitMeshes: 45, meshes: 258, triangles: 663040, drawsMedian: 78, drawsP95: 114, trisMedian: 604800, trisP95: 644000 },
    medium: { kitMeshes: 51, meshes: 261, triangles: 492800, drawsMedian: 72, drawsP95: 95, trisMedian: 386400, trisP95: 450240 },
    low: { kitMeshes: 49, meshes: 258, triangles: 408800, drawsMedian: 62, drawsP95: 80, trisMedian: 315840, trisP95: 360640 },
  },
  ironvale: {
    ultra: { kitMeshes: 51, meshes: 281, triangles: 807520, drawsMedian: 78, drawsP95: 137, trisMedian: 748160, trisP95: 792960 },
    high: { kitMeshes: 51, meshes: 281, triangles: 702240, drawsMedian: 78, drawsP95: 137, trisMedian: 655200, trisP95: 694400 },
    medium: { kitMeshes: 61, meshes: 289, triangles: 501760, drawsMedian: 80, drawsP95: 114, trisMedian: 426720, trisP95: 472640 },
    low: { kitMeshes: 60, meshes: 287, triangles: 407680, drawsMedian: 65, drawsP95: 96, trisMedian: 331520, trisP95: 374080 },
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
    expect(chunks.length).toBeGreaterThan(5);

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
    expect(md.draws.median).toBeLessThanOrEqual(hi.draws.median + 1);
    expect(lo.draws.median).toBeLessThanOrEqual(md.draws.median + 1);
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
      expect(dropped).toBeGreaterThan(0);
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
    expect(vis.count).toBeGreaterThan(50);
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
    expect(checked).toBeGreaterThan(20);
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
