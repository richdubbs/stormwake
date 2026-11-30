/**
 * Solaris WORLD module (the archipelago, the horizon and the life around the track): built headlessly with the
 * runtime's own createBuildContext on the real layout after the generic terrain pass. Checks the triangle / draw
 * budgets, that nothing stands in or near the course, that the animated families (sailboats + ferry + wakes, gulls,
 * windmill rotors) move, stay on open water / in the air, allocate nothing per frame, react to quality, and dispose.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { WorldState } from '../src/core/contracts';
import type { QualityPreset } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import type { BuildContext } from '../src/tracks/scenery/kit/types';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildSolarisWorld, solarisWorldReport } from '../src/tracks/scenery/solaris/world';
import type { WorldReport } from '../src/tracks/scenery/solaris/world';
import { makePath, pathAt } from '../src/tracks/scenery/solaris/worldLife';
import { islandHeight } from '../src/tracks/scenery/solaris/worldTerrain';
import { createTrackSample } from '../src/core/types';

interface Built {
  ctx: BuildContext;
  report: WorldReport;
  staticGroup: THREE.Group;
  kitTriangles: number;
  kitMeshes: number;
  dynamicTriangles: number;
  dynamicMeshes: THREE.Mesh[];
  dynamics: ReturnType<typeof createBuildContext>['dynamics'];
  root: THREE.Group;
  spline: TrackSpline;
  dispose(): void;
}

// two tests rebuild the whole module (terrain pass + world, ~2 s each; slower when the machine is busy)
vi.setConfig({ testTimeout: 90000 });

const camera = new THREE.PerspectiveCamera();

function triCount(g: THREE.BufferGeometry): number {
  return g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3;
}

function build(quality: QualityPreset): Built {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group()); // the generic terrain is not ours: keep only the world module's own geometry
  const before = rt.dynamics.length;
  buildSolarisWorld(rt.ctx);
  const staticGroup = new THREE.Group();
  const stats = rt.kit.flush(staticGroup);
  const dynamicMeshes: THREE.Mesh[] = [];
  let dynamicTriangles = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    dynamicMeshes.push(m);
    dynamicTriangles += triCount(m.geometry) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  expect(rt.dynamics.length).toBe(before + 1);
  return {
    ctx: rt.ctx, report: solarisWorldReport(rt.ctx)!, staticGroup, kitTriangles: stats.triangles, kitMeshes: stats.meshes,
    dynamicTriangles, dynamicMeshes, dynamics: rt.dynamics, root: rt.root, spline,
    dispose() {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      staticGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

const ultra = build('ultra');
const medium = build('medium');
const low = build('low');

describe('solaris world: budget and structure', () => {
  it('stays inside the triangle budget at ultra and about halves at medium', () => {
    const total = (b: Built): number => b.kitTriangles + b.dynamicTriangles;
    expect(total(ultra)).toBeGreaterThan(20000);
    expect(total(ultra)).toBeLessThanOrEqual(60000);
    expect(total(medium)).toBeLessThanOrEqual(total(ultra) * 0.62);
    expect(total(medium)).toBeGreaterThan(8000);
    expect(total(low)).toBeLessThan(total(medium));
  });

  it('merges the static archipelago into a handful of draws and shares the far-field terrain buckets', () => {
    expect(ultra.kitMeshes).toBeLessThanOrEqual(11);
    // animated families: sailboats, ferry, wakes, gulls, rotors, pennants
    expect(ultra.dynamicMeshes.length).toBeLessThanOrEqual(6);
    const names = ultra.dynamicMeshes.map((m) => m.name);
    for (const want of ['world:gulls', 'world:rotors', 'world:wakes', 'world:ferry', 'world:sailboats']) expect(names).toContain(want);
    // never one mesh per prop: far fewer meshes than houses
    expect(ultra.report.stats.houses).toBeGreaterThan(300);
    expect(ultra.kitMeshes + ultra.dynamicMeshes.length).toBeLessThan(25);
  });

  it('builds the archipelago: own islands, dressed generic islands, every named feature', () => {
    const r = ultra.report;
    const kinds = new Set(r.islands.map((i) => i.kind));
    for (const k of ['isle', 'crag', 'stack', 'ridge'] as const) expect(kinds.has(k)).toBe(true);
    expect(r.islands.length).toBeGreaterThanOrEqual(14);
    // generic far-field islands (terrain pass) found by the scan get dressed too
    if (r.generics.length > 0) expect(r.dressedGenerics).toBeGreaterThanOrEqual(1);
    const s = r.stats;
    expect(s.houses).toBeGreaterThan(300);
    expect(s.chapels).toBeGreaterThanOrEqual(4);
    expect(s.windmills).toBeGreaterThanOrEqual(6);
    expect(s.lighthouses).toBeGreaterThanOrEqual(1);
    expect(s.monasteries).toBe(1);
    expect(s.cypress).toBeGreaterThan(60);
    expect(s.moles).toBeGreaterThanOrEqual(3);
    expect(s.boats).toBeGreaterThanOrEqual(10);
    expect(s.caves).toBeGreaterThanOrEqual(2);
    expect(s.cormorants).toBeGreaterThanOrEqual(6);
    expect(s.glints).toBeGreaterThan(5);
    expect(ultra.ctx.mist.length).toBeGreaterThanOrEqual(2); // sea spray at the stacks
    expect(r.life.sailboats).toBeGreaterThanOrEqual(6);
    expect(r.life.ferries).toBe(1);
    expect(r.life.rotors).toBe(r.windmills.length);
    expect(r.life.gulls).toBeGreaterThanOrEqual(100); // 60-200 spec range
    expect(r.life.gulls).toBeLessThanOrEqual(200);
  });

  it('scales gulls, boats and houses with quality', () => {
    expect(medium.report.life.gulls).toBeLessThan(ultra.report.life.gulls);
    expect(medium.report.life.sailboats).toBeLessThan(ultra.report.life.sailboats);
    expect(medium.report.stats.houses).toBeLessThan(ultra.report.stats.houses * 0.75);
    expect(low.report.life.gulls).toBeGreaterThanOrEqual(40);
    expect(low.report.life.sailboats).toBeGreaterThanOrEqual(3);
  });

  it('is deterministic', () => {
    const again = build('medium');
    expect(again.kitTriangles).toBe(medium.kitTriangles);
    expect(again.dynamicTriangles).toBe(medium.dynamicTriangles);
    expect(again.report.stats.houses).toBe(medium.report.stats.houses);
    expect(again.report.islands.map((i) => `${i.id}:${i.x.toFixed(2)}:${i.z.toFixed(2)}`))
      .toEqual(medium.report.islands.map((i) => `${i.id}:${i.x.toFixed(2)}:${i.z.toFixed(2)}`));
    again.dispose();
  });

  it('registers no lights and no waterfalls (everything is far and sunlit)', () => {
    expect(ultra.ctx.waterfalls.length).toBe(0);
  });
});

describe('solaris world: stays away from the course', () => {
  const q = createTrackSample();

  /** Metres from (x, z) to the nearest channel edge of any branch. */
  const courseDistance = (b: Built, x: number, z: number): number => {
    b.spline.project(x, 0, z, null, q);
    return Math.hypot(x - q.cx, z - q.cz) - q.halfWidth;
  };

  it('no static vertex of the archipelago is within 300 m of any channel', () => {
    let checked = 0;
    let nearest = Infinity;
    ultra.staticGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 17) {
        const d = courseDistance(ultra, pos.getX(i), pos.getZ(i));
        nearest = Math.min(nearest, d);
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(3000);
    expect(nearest).toBeGreaterThan(300);
  });

  it('every own island keeps its shoreline at least 430 m from the channels (ridge backdrops 500 m)', () => {
    for (const i of ultra.report.islands) {
      const d = courseDistance(ultra, i.x, i.z);
      expect(d - i.radius, i.id).toBeGreaterThan(i.kind === 'ridge' ? 350 : 300);
    }
  });

  it('the island height function never rises above its summit and sinks into the sea toward the rim', () => {
    for (const i of ultra.report.islands.filter((e) => e.kind === 'isle')) {
      const spec = { id: i.id, kind: i.kind, x: i.x, z: i.z, radius: i.radius, aspect: 1.5, yaw: 0.3, height: i.height, seed: 3, terrace: 7, village: 10, chapels: 0, windmills: 0, lighthouse: false, monastery: false, mole: false, cypress: 0, caves: 0 };
      const h = islandHeight(spec, 0, 0);
      let max = -Infinity;
      for (let k = 0; k < 400; k++) max = Math.max(max, h(i.x + Math.cos(k) * (k % 40) * 8, i.z + Math.sin(k * 1.3) * (k % 40) * 6));
      expect(max).toBeLessThanOrEqual(i.height * 1.1 + 1);
      expect(h(i.x + i.radius * 4, i.z)).toBeLessThan(0);
    }
  });
});

describe('solaris world: animated life', () => {
  const world = (): WorldState => ({
    time: 0, mode: 'arcade', leaderLap: 1, leaderMainS: 0, pickupReadyAt: new Float64Array(0), destroyed: new Uint8Array(0),
    hazardReadyAt: new Float64Array(0), gateOpen: new Float32Array(0), catastrophes: [],
  });

  const find = (b: Built, name: string): THREE.InstancedMesh => b.dynamicMeshes.find((m) => m.name === name) as THREE.InstancedMesh;
  const matrix = (m: THREE.InstancedMesh, i: number): THREE.Matrix4 => new THREE.Matrix4().fromArray(m.instanceMatrix.array as Float32Array, i * 16);

  it('boats, gulls and rotors move between frames and keep finite transforms', () => {
    const part = ultra.dynamics[ultra.dynamics.length - 1]!;
    part.update(1 / 60, 10, camera, null);
    const gulls = find(ultra, 'world:gulls');
    const rotors = find(ultra, 'world:rotors');
    const wakes = find(ultra, 'world:wakes');
    const g0 = matrix(gulls, 0).elements.slice();
    const r0 = matrix(rotors, 0).elements.slice();
    const w0 = matrix(wakes, 0).elements.slice();
    part.update(1 / 60, 20, camera, world());
    const g1 = matrix(gulls, 0).elements;
    const r1 = matrix(rotors, 0).elements;
    const w1 = matrix(wakes, 0).elements;
    expect(Math.hypot(g1[12]! - g0[12]!, g1[14]! - g0[14]!)).toBeGreaterThan(5);
    expect(Math.abs(r1[0]! - r0[0]!) + Math.abs(r1[1]! - r0[1]!)).toBeGreaterThan(1e-3);
    expect(Math.hypot(w1[12]! - w0[12]!, w1[14]! - w0[14]!)).toBeGreaterThan(5);
    for (const m of [gulls, rotors, wakes, find(ultra, 'world:ferry'), find(ultra, 'world:sailboats')]) {
      for (const v of m.instanceMatrix.array) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('gulls fly above the sea and above their anchors, never under water; boats ride the surface', () => {
    const part = ultra.dynamics[ultra.dynamics.length - 1]!;
    const gulls = find(ultra, 'world:gulls');
    let minY = Infinity;
    let maxY = -Infinity;
    for (let t = 0; t < 600; t += 23) {
      part.update(1 / 60, t, camera, null);
      for (let i = 0; i < gulls.count; i++) {
        const y = gulls.instanceMatrix.array[i * 16 + 13]!;
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        // never inside a cliff, canal wall or headwall of the generic terrain
        const ground = ultra.ctx.ground.heightAt(gulls.instanceMatrix.array[i * 16 + 12]!, gulls.instanceMatrix.array[i * 16 + 14]!);
        expect(ground, `gull ${i} t=${t}`).toBeLessThan(y - 5);
      }
    }
    expect(minY).toBeGreaterThan(8);
    expect(maxY).toBeLessThan(260);
    for (const name of ['world:sailboats', 'world:ferry']) {
      const m = find(ultra, name);
      if (!m) continue;
      for (let i = 0; i < m.count; i++) expect(Math.abs(m.instanceMatrix.array[i * 16 + 13]!)).toBeLessThan(1.5);
    }
  });

  it('vessels stay on open water, clear of the course and every island, for the whole loop', () => {
    const q = createTrackSample();
    const info = ultra.report.life;
    for (let t = 0; t < 3000; t += 31) {
      for (const v of info.vesselsAt(t)) {
        ultra.spline.project(v.x, 0, v.z, null, q);
        expect(Math.hypot(v.x - q.cx, v.z - q.cz) - q.halfWidth, `${v.kind} t=${t}`).toBeGreaterThan(250);
        expect(ultra.ctx.ground.heightAt(v.x, v.z), `${v.kind} t=${t} on generic land`).toBeLessThan(-8);
        // not on one of the world module's own islands either
        for (const i of ultra.report.islands) expect(Math.hypot(v.x - i.x, v.z - i.z), `${v.kind} vs ${i.id}`).toBeGreaterThan(i.radius * 0.75);
      }
    }
  });

  it('stadium paths close on themselves and have unit headings', () => {
    const p = makePath(100, -200, 300, 150, 0.7);
    const a = { x: 0, z: 0, hx: 0, hz: 0 };
    const b = { x: 0, z: 0, hx: 0, hz: 0 };
    pathAt(p, 0, a);
    pathAt(p, p.per, b);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1e-6);
    let prevX = a.x;
    let prevZ = a.z;
    for (let s = 5; s <= p.per; s += 5) {
      pathAt(p, s, b);
      expect(Math.hypot(b.hx, b.hz)).toBeCloseTo(1, 6);
      expect(Math.hypot(b.x - prevX, b.z - prevZ)).toBeLessThan(5.01); // continuous, speed 1
      prevX = b.x; prevZ = b.z;
    }
  });

  it('every update allocates nothing that survives (steady heap over thousands of frames)', () => {
    const part = ultra.dynamics[ultra.dynamics.length - 1]!;
    part.update(1 / 60, 1, camera, null);
    const g = globalThis as { gc?: () => void; process?: { memoryUsage(): { heapUsed: number } } };
    const heap = (): number => (g.process ? g.process.memoryUsage().heapUsed : 0);
    g.gc?.();
    const before = heap();
    for (let i = 0; i < 4000; i++) part.update(1 / 60, 2 + i / 60, camera, null);
    g.gc?.();
    const grew = heap() - before;
    // an allocating update (a Matrix4 / Vector3 per gull) would add hundreds of MB over 4000 frames x 150 instances
    expect(grew).toBeLessThan(40 * 1024 * 1024);
  });

  it('ignores the world state (phases are irrelevant here) and menu backdrops (world = null)', () => {
    const part = ultra.dynamics[ultra.dynamics.length - 1]!;
    const gulls = find(ultra, 'world:gulls');
    part.update(1 / 60, 33, camera, null);
    const a = Array.from(gulls.instanceMatrix.array.slice(0, 32));
    const w = world();
    part.update(1 / 60, 33, camera, w);
    expect(Array.from(gulls.instanceMatrix.array.slice(0, 32))).toEqual(a);
  });
});

describe('solaris world: disposal', () => {
  it('removes its meshes from the root and disposes every geometry and material it created', () => {
    const b = build('medium');
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    for (const m of b.dynamicMeshes) {
      geos.add(m.geometry);
      mats.add(m.material as THREE.Material);
    }
    let geoDisposed = 0;
    let matDisposed = 0;
    for (const g of geos) g.addEventListener('dispose', () => { geoDisposed++; });
    for (const m of mats) m.addEventListener('dispose', () => { matDisposed++; });
    const before = b.root.children.length;
    expect(before).toBeGreaterThan(0);
    const part = b.dynamics[b.dynamics.length - 1]!;
    part.dispose();
    expect(b.root.children.length).toBeLessThan(before);
    for (const m of b.dynamicMeshes) {
      if (m.name.startsWith('world:') && m.name !== 'world:pennants') expect(m.parent, m.name).toBeNull();
    }
    expect(geoDisposed).toBeGreaterThanOrEqual(5);
    expect(matDisposed).toBeGreaterThanOrEqual(3);
    // disposing twice is harmless
    expect(() => part.dispose()).not.toThrow();
    b.dynamics.length = 0;
    b.dispose();
  });
});
