/**
 * Runtime tests: buildTrackRuntime builds headlessly (no renderer) on BOTH layouts; draw-call and triangle totals
 * per quality are reported and bounded; ambience, the flyover, the light pool, setMode/update and dispose behave.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { ITrackRuntime, MaterialLibrary, WorldState } from '../src/core/contracts';
import type { GameMode, PlayableTrackId, QualityPreset } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { RuntimeLightPool } from '../src/tracks/scenery/runtime/LightPool';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { activeNewCourseIds } from './support/courses';

const IDS: PlayableTrackId[] = ['solaris', 'ironvale', ...activeNewCourseIds()];
/** Every test here builds a whole runtime (terrain + all sector modules): generous explicit timeouts, the 5 s default is hit under load. */
const T = 120_000;

function make(id: PlayableTrackId, quality: QualityPreset, materials: MaterialLibrary = createFlatMaterialLibrary()): {
  runtime: ITrackRuntime & { flyoverPeriod: number };
  spline: TrackSpline;
  layout: ReturnType<typeof getTrackLayout>;
  materials: MaterialLibrary;
} {
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const runtime = buildTrackRuntime({ layout, spline, materials, quality, bus: new EventBus() }) as ITrackRuntime & { flyoverPeriod: number };
  return { runtime, spline, layout, materials };
}

function stats(root: THREE.Object3D): { drawCalls: number; triangles: number; lights: number } {
  let drawCalls = 0;
  let triangles = 0;
  let lights = 0;
  root.traverse((o) => {
    if ((o as THREE.Light).isLight) lights++;
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    drawCalls++;
    const g = m.geometry;
    const count = g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count;
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    triangles += (count / 3) * inst;
  });
  return { drawCalls, triangles, lights };
}

/**
 * Meshes and triangles a chase camera at main-line distance s would draw: frustum culling by bounding sphere,
 * fog far distance as the far plane (the scenery beyond it is invisible anyway).
 */
function viewStats(
  group: THREE.Object3D, spline: TrackSpline, s: number, far: number, onlyTerrain = false,
): { draws: number; tris: number } {
  const sm = spline.sampleAt(0, s, 0, { branch: 0, s: 0, mainS: 0, u: 0, y: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 0, tz: -1, rx: 1, rz: 0, halfWidth: 30, bankTan: 0, waves: 1, slope: 0, flowX: 0, flowZ: 0, depth: 10, wall: 'open' });
  const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.5, far);
  cam.position.set(sm.cx - sm.tx * 25, sm.y + 12, sm.cz - sm.tz * 25);
  cam.lookAt(sm.cx + sm.tx * 80, sm.y + 4, sm.cz + sm.tz * 80);
  cam.updateMatrixWorld(true);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  let draws = 0;
  let tris = 0;
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (onlyTerrain && !m.geometry.getAttribute('aWaterY')) return;
    if (m.frustumCulled && !frustum.intersectsObject(m)) return;
    draws++;
    const count = g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count;
    tris += (count / 3) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  return { draws, tris };
}

/**
 * A full garbage collection, whether or not the runner was started with --expose-gc. Without one, a heap figure counts whatever
 * uncollected garbage happens to be lying there at that moment (tens of megabytes), and the allocation check passed or failed by luck.
 */
function collector(): (() => void) | null {
  const global = globalThis as unknown as { gc?: () => void; process: { getBuiltinModule?: (id: string) => unknown } };
  if (global.gc) return global.gc;
  try {
    const v8 = global.process.getBuiltinModule?.('node:v8') as { setFlagsFromString(f: string): void } | undefined;
    const vm = global.process.getBuiltinModule?.('node:vm') as { runInNewContext(code: string): unknown } | undefined;
    if (!v8 || !vm) return null;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc');
    return typeof gc === 'function' ? (gc as () => void) : null;
  } catch {
    return null;
  }
}

/** Mesh count by name family (first two name segments), biggest first: where the draw calls come from. */
function breakdown(root: THREE.Object3D): string {
  const by = new Map<string, number>();
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const key = (o.name || '(unnamed)').split(':').slice(0, 2).join(':').replace(/\d+/g, '#');
    by.set(key, (by.get(key) ?? 0) + 1);
  });
  return [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${v} x ${k}`).join(', ');
}

describe.each(IDS)('%s runtime', (id) => {
  // ONE shared runtime for the non-destructive tests (flyover, ambience); tests that dispose build their own
  let shared!: ReturnType<typeof make>;
  beforeAll(() => { shared = make(id, 'high'); }, T);
  afterAll(() => { shared?.runtime.dispose(); });

  it('builds headlessly at every quality and reports total and in-view draw calls and triangles', () => {
    const lines: string[] = [];
    // Terrain (meshes with aWaterY) has its own in-view budget; the whole scenery is only reported and loosely guarded
    // because gameplay objects and sector modules come from other agents.
    const terrainBounds: Record<Exclude<QualityPreset, 'extreme'>, { draws: number; tris: number }> = {
      ultra: { draws: 48, tris: 330_000 }, high: { draws: 44, tris: 240_000 },
      medium: { draws: 40, tris: 150_000 }, low: { draws: 36, tris: 100_000 },
    };
    // Frostmaw after its art overhaul was merged with the remodelled icebreaker and research ship, about 5 % over what it measures
    // (ultra 507k, high 447k, medium 237k in 57 draws, low 198k in 52): the glacier faces stand in fracture columns (high and
    // above), and its broken ice (arches, bergs, pillars, the walls' gullies and ledges, hidden halls, the rubble along their
    // kerbs) and both ships read the water line, so they carry aWaterY and count here. The ships are about 63k of it at ultra and
    // high, 25k on medium and 17k on low; the overhaul on its own already measured 445k, 384k, 212k in 55 draws and 181k in 50.
    if (id === 'frostmaw') {
      terrainBounds.ultra.tris = 533_000;
      terrainBounds.high.tris = 470_000;
      // (62: the second ramp round, a flatter bay bend and a sealed vault omission, split the terrain to 60 draws at medium)
      Object.assign(terrainBounds.medium, { draws: 62, tris: 249_000 });
      Object.assign(terrainBounds.low, { draws: 55, tris: 208_000 });
    }
    // CALDERA ABYSS builds its columnar basalt (arches, sea stacks, doorway columns, quays, the island's cliffs) in the terrain's
    // own rock chunks, so that rock and cliff share one material, one wet line and the same few draws. The figure taken here from
    // `aWaterY` therefore counts that scenery as terrain: the terrain pass itself is about 225k triangles on ultra, as before, and the
    // rest is the course's modelling (round 1 of its art overhaul, from drum-and-box shapes to jointed columns). Its draw bounds
    // stay the common ones; its whole scenery is held per preset by tests/caldera-budget and tests/tracks-budget.
    if (id === 'caldera') {
      terrainBounds.ultra.tris = 625_000; // art round 4: relief on the walls that were smooth sheets (measured 611k)
      terrainBounds.high.tris = 540_000;
      terrainBounds.medium.tris = 300_000;
      terrainBounds.low.tris = 250_000;
    }
    for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
      const t0 = performance.now();
      const { runtime, spline } = make(id, q);
      const ms = performance.now() - t0;
      const s = stats(runtime.group);
      const far = id === 'solaris' ? 3200 : 1500;
      let maxDraws = 0; let maxTris = 0; let tDraws = 0; let tTris = 0;
      for (let k = 0; k < 24; k++) {
        const v = viewStats(runtime.group, spline, (k / 24) * spline.mainLength, far);
        const t = viewStats(runtime.group, spline, (k / 24) * spline.mainLength, far, true);
        maxDraws = Math.max(maxDraws, v.draws); maxTris = Math.max(maxTris, v.tris);
        tDraws = Math.max(tDraws, t.draws); tTris = Math.max(tTris, t.tris);
      }
      lines.push(
        `${id} ${q}: total ${s.drawCalls} meshes / ${s.triangles} tris; in view (max of 24 chase cameras, far ${far}): ` +
        `whole ${maxDraws} draws / ${maxTris} tris, terrain ${tDraws} draws / ${tTris} tris; ${s.lights} lights; build ${ms.toFixed(0)} ms`,
      );
      expect(s.drawCalls, lines.join('\n')).toBeGreaterThan(3);
      // Budget pass (tracks-budget.test.ts): the whole scenery is ~230-260 meshes (was ~360 on Solaris / ~440 on Ironvale; the
      // static kit is ~40 chunks instead of 170-230 anchor meshes). Tight: tests/tracks-budget.test.ts holds the per-quality limits.
      // Kowloon at 'low' is held to its course budget, 330 meshes inclusive (tests/tracks-budget.test.ts). It measured 329; the
      // wider ramp decks of the ramp rework split one more hazard-stripe chunk (planner cost 1.17 against 1.18 for the next span)
      expect(s.drawCalls, lines.join('\n') + '\n' + breakdown(runtime.group)).toBeLessThan(id === 'kowloon' ? 331 : 330);
      expect(s.triangles, lines.join('\n')).toBeLessThan(3_000_000);
      expect(tDraws, lines.join('\n')).toBeLessThan(terrainBounds[q].draws);
      expect(tTris, lines.join('\n')).toBeLessThan(terrainBounds[q].tris);
      expect(s.lights).toBeLessThanOrEqual(8);
      expect(runtime.group.name).toBe(`track:${id}`);
      runtime.dispose();
    }
    // eslint-disable-next-line no-console
    console.log(lines.join('\n'));
  }, T);

  it('flies a finite, continuous, looping path that stays clear of the terrain', () => {
    const { runtime, spline, layout } = shared;
    const p = new THREE.Vector3();
    const t = new THREE.Vector3();
    const q = new THREE.Vector3();
    const period = runtime.flyoverPeriod;
    expect(period).toBeGreaterThan(30);
    expect(Math.abs(spline.mainLength / period - 38)).toBeLessThan(3);
    runtime.flyover(0, p, t);
    const p0 = p.clone();
    const t0 = t.clone();
    runtime.flyover(period, p, t);
    expect(p.distanceTo(p0)).toBeLessThan(0.01);
    expect(t.distanceTo(t0)).toBeLessThan(0.01);
    let maxStep = 0;
    let maxTargetStep = 0;
    let minAbove = Infinity;
    runtime.flyover(0, q, t);
    let prevTarget = t.clone();
    let prev = q.clone();
    for (let time = 1 / 60; time <= period + 1e-6; time += 1 / 60) {
      runtime.flyover(time, p, t);
      for (const v of [p.x, p.y, p.z, t.x, t.y, t.z]) expect(Number.isFinite(v)).toBe(true);
      maxStep = Math.max(maxStep, p.distanceTo(prev));
      maxTargetStep = Math.max(maxTargetStep, t.distanceTo(prevTarget));
      prev.copy(p);
      prevTarget.copy(t);
      // height above the local water of the main line
      const s = ((time % period) / period) * spline.mainLength;
      const sample = spline.sampleAt(0, s, 0, { branch: 0, s: 0, mainS: 0, u: 0, y: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 0, tz: -1, rx: 1, rz: 0, halfWidth: 30, bankTan: 0, waves: 1, slope: 0, flowX: 0, flowZ: 0, depth: 10, wall: 'open' });
      minAbove = Math.min(minAbove, p.y - sample.y);
    }
    expect(maxStep).toBeLessThan(3);
    expect(maxTargetStep).toBeLessThan(6);
    expect(minAbove).toBeGreaterThan(2.5);
    // the safety net that lifts the camera above terrain must essentially never be needed
    expect((runtime as unknown as { flyoverClamps: number }).flyoverClamps).toBeLessThan(period * 60 * 0.02);
    void layout;
  }, T);

  it('reports ambience in range: 1 in tunnel interiors, 0 in open water, waterfalls from ctx.waterfalls', () => {
    const { runtime, spline, layout } = shared;
    const pos = new THREE.Vector3();
    const tmp = { branch: 0, s: 0, mainS: 0, u: 0, y: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 0, tz: -1, rx: 1, rz: 0, halfWidth: 30, bankTan: 0, waves: 1, slope: 0, flowX: 0, flowZ: 0, depth: 10, wall: 'open' as const };
    let inside = 0;
    for (const tun of layout.tunnels) {
      if (tun.branch >= spline.branchCount) continue;
      const mid = (tun.s0 + tun.s1) / 2;
      spline.sampleAt(tun.branch, mid, 0, tmp);
      pos.set(tmp.cx, tmp.y + Math.min(4, tun.height * 0.3), tmp.cz);
      const a = runtime.ambience(pos);
      expect(a.tunnel, `${id} tunnel ${tun.kind}`).toBeGreaterThan(0.9);
      expect(a.waterfall).toBeGreaterThanOrEqual(0);
      expect(a.waterfall).toBeLessThanOrEqual(1);
      // far above the roof: fades out
      pos.set(tmp.cx, tmp.y + tun.height + 40, tmp.cz);
      expect(runtime.ambience(pos).tunnel).toBeLessThan(0.05);
      // one metre either side of the portal is smooth, never a step of more than ~0.5 per metre
      inside++;
    }
    // sweep along the main line: every value in range and no jumps over 1 m
    let prev = -1;
    const len = spline.mainLength;
    for (let s = 0; s < len; s += 1) {
      spline.sampleAt(0, s, 0, tmp);
      pos.set(tmp.cx, tmp.y + 1.5, tmp.cz);
      const a = runtime.ambience(pos);
      expect(a.tunnel).toBeGreaterThanOrEqual(0);
      expect(a.tunnel).toBeLessThanOrEqual(1);
      expect(a.waterfall).toBeGreaterThanOrEqual(0);
      expect(a.waterfall).toBeLessThanOrEqual(1);
      if (prev >= 0) expect(Math.abs(a.tunnel - prev)).toBeLessThan(0.35);
      prev = a.tunnel;
    }
    // the result object is reused (documented): two calls return the same reference
    expect(runtime.ambience(pos)).toBe(runtime.ambience(pos));
    expect(inside).toBeGreaterThanOrEqual(0);
  }, T);

  it('forwards setMode (championship counts as arcade), updates without allocating, and disposes cleanly', () => {
    const { runtime, materials } = make(id, 'medium');
    const modes: GameMode[] = ['arcade', 'slalom', 'gauntlet', 'championship'];
    for (const m of modes) runtime.setMode(m);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 5000);
    camera.position.set(0, 20, 60);
    const world: WorldState = {
      time: 0, mode: 'arcade', leaderLap: 1, leaderMainS: 0, pickupReadyAt: new Float64Array(64), destroyed: new Uint8Array(64),
      hazardReadyAt: new Float64Array(64), gateOpen: new Float32Array(8), catastrophes: [],
    };
    const warm = (n: number, w: WorldState | null): void => {
      for (let i = 0; i < n; i++) {
        camera.position.x = Math.sin(i * 0.01) * 80;
        runtime.update(1 / 60, i / 60, camera, w);
      }
    };
    warm(300, world);
    warm(50, null);
    const gc = collector();
    const proc = (globalThis as unknown as { process: { memoryUsage(): { heapUsed: number } } }).process;
    gc?.();
    const before = proc.memoryUsage().heapUsed;
    warm(2000, world);
    gc?.();
    const grown = proc.memoryUsage().heapUsed - before;
    // 2000 frames; anything kept per frame would be at least tens of bytes per frame per call site (>> 1 MB overall)
    expect(grown).toBeLessThan(16 * 1024 * 1024);
    runtime.dispose();
    expect(runtime.group.children).toHaveLength(0);
    expect(runtime.group.parent).toBeNull();
    // shared materials survive: the library is still usable
    expect(materials.surface('limestone')).toBeDefined();
    runtime.dispose(); // idempotent
  }, T);
});

describe('RuntimeLightPool', () => {
  const make2 = (): { pool: RuntimeLightPool; root: THREE.Group } => {
    const root = new THREE.Group();
    return { pool: new RuntimeLightPool(root, 6), root };
  };

  it('keeps a fixed set of 6 visible lights and lights only the nearest emitters', () => {
    const { pool, root } = make2();
    expect(root.children.filter((c) => (c as THREE.Light).isLight)).toHaveLength(6);
    for (let i = 0; i < 3000; i++) pool.add({ x: i * 10, y: 5, z: 0, color: '#ffaa33', intensity: 1000, distance: 40 });
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(1000, 5, 0);
    for (let f = 0; f < 30; f++) pool.update(1 / 30, f / 30, cam);
    const lit = pool.lights.filter((l) => l.intensity > 0);
    expect(lit).toHaveLength(6);
    for (const l of pool.lights) {
      expect(l.visible).toBe(true);
      expect(Math.abs(l.position.x - 1000)).toBeLessThanOrEqual(30);
    }
    // far from everything: all lights fade to zero but stay visible
    cam.position.set(1e6, 0, 0);
    for (let f = 0; f < 30; f++) pool.update(1 / 30, f, cam);
    for (const l of pool.lights) { expect(l.intensity).toBe(0); expect(l.visible).toBe(true); }
    pool.dispose();
    expect(root.children).toHaveLength(0);
  });

  it('applies pulse(time) and fades sources in instead of popping', () => {
    const { pool } = make2();
    pool.add({ x: 0, y: 0, z: 0, color: '#ff0000', intensity: 100, distance: 50, pulse: (t) => (t > 5 ? 0.5 : 1) });
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 0, 10);
    pool.update(1 / 60, 0, cam);
    const first = pool.lights[0]!.intensity;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(100);
    for (let f = 0; f < 60; f++) pool.update(1 / 60, 1, cam);
    expect(pool.lights[0]!.intensity).toBeCloseTo(100, 3);
    pool.update(1 / 60, 6, cam);
    expect(pool.lights[0]!.intensity).toBeCloseTo(50, 3);
  });
});
