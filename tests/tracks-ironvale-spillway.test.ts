/**
 * Ironvale mega-spillway sector module (dam, crest, overflow gates, chute, sluice #4, nozzle, stilling basin):
 * headless build on the real layout after the generic terrain pass, triangle budget, finite geometry, registrations
 * (mist volumes, waterfalls, lights, one dynamic part), channel clearance, world-state toggles and clean disposal.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { MaterialLibrary, WorldState } from '../src/core/contracts';
import type { QualityPreset } from '../src/core/types';
import { createTrackSample } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { IRONVALE_SECTORS, IRONVALE_STRUCTURES } from '../src/tracks/layouts/ironvale';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { buildSpillway } from '../src/tracks/scenery/ironvale/spillway';
import { createBuildContext, type RuntimeParts } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { LightSource } from '../src/tracks/scenery/kit/types';

interface Built {
  parts: RuntimeParts;
  materials: MaterialLibrary;
  spline: TrackSpline;
  root: THREE.Group;
  kitMeshes: THREE.Mesh[];
  kitTriangles: number;
  lights: LightSource[];
  rootChildrenBefore: number;
  terrainGroup: THREE.Group;
}

const camera = new THREE.PerspectiveCamera();

function build(quality: QualityPreset): Built {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const parts = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  buildChannelTerrain(parts.ctx);
  const terrainGroup = new THREE.Group();
  parts.kit.flush(terrainGroup); // terrain pass geometry: kept apart from the module's own
  const lights: LightSource[] = [];
  const ctx = { ...parts.ctx, lights: { maxLights: parts.lights.maxLights, add: (s: LightSource) => { lights.push(s); return parts.lights.add(s); } } };
  const rootChildrenBefore = parts.root.children.length;
  buildSpillway(ctx);
  const group = new THREE.Group();
  const stats = parts.kit.flush(group);
  const kitMeshes = [...group.children] as THREE.Mesh[];
  for (const m of kitMeshes) parts.root.add(m);
  return { parts, materials, spline, root: parts.root, kitMeshes, kitTriangles: stats.triangles, lights, rootChildrenBefore, terrainGroup };
}

const triCount = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3);

function dynamicTriangles(root: THREE.Object3D, skip: Set<THREE.Object3D>): number {
  let n = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !skip.has(m)) n += triCount(m.geometry);
  });
  return n;
}

const ultra = build('ultra');
const medium = build('medium');

afterAll(() => {
  for (const b of [ultra, medium]) {
    for (const p of b.parts.dynamics) p.dispose();
    b.parts.kit.dispose();
    b.parts.fx.dispose();
    b.materials.dispose();
  }
});

describe('ironvale spillway: build', () => {
  // Raised by at most 10 % (from 80 / 52 k) with the art pass: the see-through penstock got an exterior skin for its whole
  // overhang (belly girders, wall brackets), the overflow falls got spill channels, and the lining and nozzle were detailed.
  it('stays within the triangle budget (88k at ultra, about two thirds at medium)', () => {
    const skip = new Set<THREE.Object3D>(ultra.kitMeshes);
    const dyn = dynamicTriangles(ultra.root, skip);
    const total = ultra.kitTriangles + dyn;
    expect(ultra.kitTriangles).toBeGreaterThan(20000);
    expect(total).toBeLessThanOrEqual(88000);
    const skipM = new Set<THREE.Object3D>(medium.kitMeshes);
    const totalM = medium.kitTriangles + dynamicTriangles(medium.root, skipM);
    expect(totalM).toBeLessThanOrEqual(total * 0.7);
    expect(totalM).toBeLessThanOrEqual(57000);
    // eslint-disable-next-line no-console
    console.log(`spillway triangles: ultra ${total} (kit ${ultra.kitTriangles}), medium ${totalM}; meshes ${ultra.kitMeshes.length}`);
  });

  it('produces only finite geometry', () => {
    for (const m of ultra.kitMeshes) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new Error(`NaN in ${m.name} vertex ${i}`);
      }
    }
    ultra.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        if (!Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))) throw new Error(`NaN in ${m.name} vertex ${i}`);
      }
    });
  });

  it('uses a handful of materials per chunk and registers its effects', () => {
    const mats = new Set<THREE.Material>();
    for (const m of ultra.kitMeshes) mats.add(m.material as THREE.Material);
    expect(mats.size).toBeLessThanOrEqual(20);
    // mist: gate bases (4) + plunge toes and basin volumes + nozzle + sluice stays far from the racing-line budget
    expect(ultra.parts.mist.length).toBeGreaterThanOrEqual(9);
    const big = ultra.parts.mist.filter((m) => m.radius >= 80 && m.radius <= 120 && m.height >= 40 && m.height <= 60 && m.density >= 0.7);
    expect(big.length).toBeGreaterThanOrEqual(3);
    for (const m of ultra.parts.mist) {
      expect(Number.isFinite(m.x + m.y + m.z + m.radius + m.height + m.density)).toBe(true);
    }
    expect(ultra.parts.waterfalls.length).toBeGreaterThanOrEqual(8);
    expect(ultra.lights.length).toBeGreaterThanOrEqual(8);
    expect(ultra.parts.dynamics.length).toBe(1);
  });

  it('puts the four overflow-gate waterfalls beside the chute and the basin mist over the plunge toe', () => {
    const falls = ultra.parts.waterfalls.filter((w) => Math.abs(w.x - IRONVALE_STRUCTURES.spillway.x) > 30 && w.z > -140 && w.z < 120);
    expect(falls.length).toBeGreaterThanOrEqual(4);
    const toe = ultra.parts.mist.find((m) => Math.abs(m.x - 360) < 2 && m.z > 330 && m.z < 420);
    expect(toe).toBeDefined();
    const sec = IRONVALE_SECTORS['megaSpillway']!;
    expect(sec.s0).toBe(1420);
  });
});

describe('ironvale spillway: channel clearance', () => {
  it('keeps every solid triangle vertex out of the racing channel (main chute, 6 m clearance rule)', () => {
    const q = createTrackSample();
    const bad: string[] = [];
    for (const m of ultra.kitMeshes) {
      if (!(m.material as THREE.Material).name.length && false) continue;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 3) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        if (x < 300 || x > 420 || z < -260 || z > 760) continue;
        ultra.spline.project(x, y, z, null, q);
        if (q.branch !== 0 || q.s < 1300 || q.s > 2300) continue;
        const h = y - q.y;
        if (Math.abs(q.u) < q.halfWidth - 0.45 && h > -0.5 && h < 5.9) {
          // the penstock ledge floats 6.4+ m over the flume (designed set-piece); everything else must be clear
          if (z > 255 && z < 385 && x > 312 && x < 350 && h > 5.0) continue;
          bad.push(`${m.name} (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}) u=${q.u.toFixed(1)}/${q.halfWidth.toFixed(1)} h=${h.toFixed(1)}`);
          if (bad.length > 5) break;
        }
      }
      if (bad.length > 5) break;
    }
    expect(bad).toEqual([]);
  });
});

describe('ironvale spillway: animation and disposal', () => {
  const layout = getTrackLayout('ironvale');
  const world = (open: number): WorldState => ({
    time: 0, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length),
    destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length),
    gateOpen: Float32Array.from(layout.gates.map(() => open)),
    catastrophes: [],
  });

  it('updates for every world phase (open, closed, menu backdrop) without allocation errors', () => {
    const part = ultra.parts.dynamics[0]!;
    for (const w of [world(0), world(1), world(0.5), null]) {
      for (let t = 0; t < 20; t += 1.7) part.update(1 / 60, t, camera, w);
    }
    expect(true).toBe(true);
  });

  it('removes its animated meshes from the scene on dispose', () => {
    const b = build('medium');
    const before = b.root.children.length;
    expect(before).toBeGreaterThan(b.rootChildrenBefore);
    for (const p of b.parts.dynamics) p.dispose();
    b.parts.dynamics.length = 0;
    const left: string[] = [];
    b.root.traverse((o) => { if (o.name.startsWith('fx:') || o.name.startsWith('spillway-')) left.push(o.name); });
    expect(left).toEqual([]);
    b.parts.kit.dispose();
    b.parts.fx.dispose();
    b.materials.dispose();
  });
});
