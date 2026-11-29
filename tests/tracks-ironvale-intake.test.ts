/**
 * Ironvale start tunnel (intake*.ts): headless build on the real layout with the flat material library.
 * Budget, ribs / landmarks present, lane clearance (everything solid stays out of the boat volume), lights / mist /
 * waterfalls registered, quality scaling, determinism, dynamic parts update and dispose cleanly.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { WorldState } from '../src/core/contracts';
import { createTrackSample } from '../src/core/types';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import type { QualityPreset } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { IRONVALE_LANDMARKS, IRONVALE_STRUCTURES } from '../src/tracks/layouts/ironvale';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildIntake } from '../src/tracks/scenery/ironvale/intake';
import { planRuns } from '../src/tracks/scenery/ironvale/intakePlan';

const SP = new TrackSpline(getTrackLayout('ironvale').branches);

interface Built {
  root: THREE.Group;
  kitMeshes: THREE.Mesh[];
  triangles: number;
  lights: LightSource[];
  mist: number;
  falls: number;
  parts: number;
  rt: ReturnType<typeof createBuildContext>;
  dispose(): void;
  update(time: number, world: WorldState | null): void;
}

function build(quality: QualityPreset = 'ultra', terrain = true): Built {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (s: LightSource) => { lights.push(s); return rt.lights.add(s); } } };
  const terrainGroup = new THREE.Group();
  if (terrain) {
    buildChannelTerrain(ctx);
    rt.kit.flush(terrainGroup);
  }
  buildIntake(ctx);
  const kitGroup = new THREE.Group();
  const stats = rt.kit.flush(kitGroup);
  const kitMeshes = [...kitGroup.children] as THREE.Mesh[];
  for (const m of kitMeshes) rt.root.add(m);
  const cam = new THREE.PerspectiveCamera();
  return {
    root: rt.root, kitMeshes, triangles: stats.triangles, lights, mist: rt.mist.length, falls: rt.waterfalls.length,
    parts: rt.dynamics.length, rt,
    update(time, world) { for (const p of rt.dynamics) p.update(1 / 60, time, cam, world); rt.fx.update(time, cam); },
    dispose() {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      terrainGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

/** Triangles of everything the module added to the root besides the kit chunks (instanced meshes count every instance). */
function dynamicTriangles(b: Built): number {
  let n = 0;
  const kit = new Set<THREE.Object3D>(b.kitMeshes);
  b.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || kit.has(o) || !m.name.startsWith('intake:')) return;
    const g = m.geometry;
    const tris = g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3;
    n += tris * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  return n;
}

function eachVertex(meshes: THREE.Mesh[], step: number, fn: (x: number, y: number, z: number, mat: THREE.Material) => void): void {
  for (const m of meshes) {
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i += step) fn(pos.getX(i), pos.getY(i), pos.getZ(i), m.material as THREE.Material);
  }
}

const cursorSample = createTrackSample();

describe('ironvale start tunnel', () => {
  const ultra = build('ultra');

  it('plans 40+ ribs in the intake with a heavy main rib every fourth bay, and a rear approach', () => {
    const runs = planRuns(ultra.rt.ctx);
    const front = runs.find((r) => r.id === 'intake')!;
    const rear = runs.find((r) => r.id === 'rear')!;
    expect(front).toBeDefined();
    expect(front.ribs.length).toBeGreaterThanOrEqual(40);
    expect(front.main.filter(Boolean).length).toBeGreaterThanOrEqual(10);
    for (let i = 1; i < front.ribs.length; i++) {
      const gap = front.ribs[i]! - front.ribs[i - 1]!;
      expect(gap).toBeGreaterThan(10);
      expect(gap).toBeLessThan(13);
    }
    expect(rear).toBeDefined();
    expect(rear.s0).toBeGreaterThan(4590);
    expect(rear.ribs.length).toBeGreaterThanOrEqual(5);
    // no rib on a curtain
    for (const c of getTrackLayout('ironvale').curtains) {
      if (c.branch !== 0) continue;
      for (const s of front.ribs) expect(Math.abs(s - c.s)).toBeGreaterThan(2.4);
    }
  });

  it('stays within the triangle budget (<= 70k at ultra) and keeps the draw-call count small', () => {
    expect(ultra.triangles).toBeGreaterThan(20_000);
    expect(ultra.triangles + dynamicTriangles(ultra)).toBeLessThanOrEqual(70_000);
    expect(ultra.kitMeshes.length).toBeLessThanOrEqual(22);
    const instanced = ultra.rt.root.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh).length;
    const direct = ultra.rt.root.children.filter((c) => (c as THREE.Mesh).isMesh && !(c as THREE.InstancedMesh).isInstancedMesh).length - ultra.kitMeshes.length;
    expect(instanced + direct).toBeLessThanOrEqual(14);
  });

  it('scales down for medium (about half) and is deterministic', { timeout: 120_000 }, () => {
    const medium = build('medium');
    expect(medium.triangles).toBeLessThan(ultra.triangles * 0.7);
    expect(medium.triangles).toBeLessThanOrEqual(42_000);
    const again = build('ultra');
    expect(again.triangles).toBe(ultra.triangles);
    expect(again.lights.length).toBe(ultra.lights.length);
    expect(again.lights[3]!.x).toBeCloseTo(ultra.lights[3]!.x, 6);
    medium.dispose();
    again.dispose();
  });

  it('registers sodium lamps, crimson beacons, cold door light, mist, ambience sources and its dynamic part', () => {
    const amber = ultra.lights.filter((l) => String(l.color).toLowerCase() === '#ff9b26');
    const crimson = ultra.lights.filter((l) => String(l.color).toLowerCase() === '#ff1a2b');
    expect(amber.length).toBeGreaterThanOrEqual(20);
    expect(crimson.length).toBeGreaterThanOrEqual(10);
    expect(ultra.lights.some((l) => l.z < -450 && l.z > -500 && String(l.color).toLowerCase() === '#a8c8ff')).toBe(true);
    // the pulsing lights are alive and bounded, with some variance between lamps
    const vals = new Set<number>();
    for (const l of ultra.lights) {
      if (!l.pulse) continue;
      for (const t of [0, 1.3, 7.9, 30.2]) {
        const v = l.pulse(t);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(2);
        vals.add(Math.round(v * 100));
      }
    }
    expect(vals.size).toBeGreaterThan(8);
    expect(ultra.mist).toBeGreaterThanOrEqual(8);
    expect(ultra.falls).toBeGreaterThanOrEqual(3);
    expect(ultra.parts).toBeGreaterThanOrEqual(1);
    // the intake sits at the intake plane: every light is inside the monolith footprint
    const m = IRONVALE_STRUCTURES.intakeMonolith;
    for (const l of ultra.lights) {
      if (l.z > 100 || l.z < m.z0 - 5) continue;
      expect(Math.abs(l.x)).toBeLessThan(80);
    }
  });

  it('keeps every solid out of the boat volume: flush below the catwalk, catwalk at the lane edge, rib flanks only above 5.9 m, nothing in the middle below 11.4 m', () => {
    const runs = planRuns(ultra.rt.ctx);
    let checked = 0;
    const bad: string[] = [];
    eachVertex(ultra.kitMeshes, 3, (x, y, z) => {
      SP.project(x, y, z, null, cursorSample);
      const s = cursorSample.s;
      const inRun = runs.some((r) => s >= r.s0 + 1 && s <= r.s1 + 28);
      if (!inRun) return;
      const hw = cursorSample.halfWidth;
      const u = cursorSample.u;
      const h = y - cursorSample.y;
      if (cursorSample.branch !== 0 || Math.abs(u) > hw + 40) return;
      checked++;
      const depth = hw - Math.abs(u); // how far inside the lane edge
      if (h < 3.9 && h > -0.5 && depth > 0.52) bad.push(`flush: s=${s.toFixed(1)} u=${u.toFixed(2)} h=${h.toFixed(2)}`);
      else if (h >= 3.9 && h < 5.9 && depth > 2.45) bad.push(`deck: s=${s.toFixed(1)} u=${u.toFixed(2)} h=${h.toFixed(2)}`);
      else if (h >= 5.9 && h < 11.4 && depth > 4.3) bad.push(`low: s=${s.toFixed(1)} u=${u.toFixed(2)} h=${h.toFixed(2)}`);
    });
    expect(checked).toBeGreaterThan(5000);
    expect(bad.slice(0, 6)).toEqual([]);
  });

  it('builds the landmarks: ribs and walls mid tunnel, the blast doors and gantry at s 480, the START GRID sign, the rear sign', () => {
    const near = (s: number, u: number, h0: number, h1: number, du: number, ds: number): number => {
      let n = 0;
      const f = ultra.rt.ctx.frame(0, s, u, 0);
      eachVertex(ultra.kitMeshes, 1, (x, y, z) => {
        if (Math.abs(x - f.x) < du && Math.abs(z - f.z) < ds && y - f.cy >= h0 && y - f.cy <= h1) n++;
      });
      return n;
    };
    const mid = IRONVALE_LANDMARKS['intakeTunnel']!;
    expect(near(mid.s, 0, 21, 28, 24, 6)).toBeGreaterThan(200); // ribs / coffers / girders overhead
    expect(near(mid.s, -22.5, 3, 15, 2, 8)).toBeGreaterThan(100); // wall dressing
    const doors = IRONVALE_LANDMARKS['blastDoors']!;
    expect(near(doors.s + 6, -30, 5, 40, 8, 20)).toBeGreaterThan(300); // left door leaf
    expect(near(doors.s + 6, 30, 5, 40, 8, 20)).toBeGreaterThan(300); // right door leaf
    expect(near(doors.s, 0, 40, 66, 40, 10)).toBeGreaterThan(300); // portal gantry above the doors
    const grid = IRONVALE_LANDMARKS['startGrid']!;
    expect(near(grid.s + 7, 0, 17, 22, 10, 1.2)).toBeGreaterThan(40); // START GRID board
    const rear = planRuns(ultra.rt.ctx).find((r) => r.id === 'rear')!;
    expect(near((rear.ribs[0]! + rear.ribs[1]!) / 2, 0, 17, 25, 14, 1.2)).toBeGreaterThan(40); // ENTER board
  });

  it('keeps the doors out of the funnel water and the monolith above the tunnel', () => {
    const m = IRONVALE_STRUCTURES.intakeMonolith;
    let top = -Infinity;
    let minZ = Infinity;
    eachVertex(ultra.kitMeshes, 2, (x, y, z) => {
      if (Math.abs(x) < 70 && z > m.z0 && z < 12 && y > top) top = y;
      if (Math.abs(x) < 80 && y > 100) minZ = Math.min(minZ, z);
    });
    expect(top).toBeGreaterThanOrEqual(m.topY + 20);
    // the monolith never extends over the open reservoir (headwall just beyond s 480)
    const over: string[] = [];
    eachVertex(ultra.kitMeshes, 1, (x, y, z) => {
      if (z > -480.6 || z < -540) return;
      SP.project(x, y, z, null, cursorSample);
      if (cursorSample.branch === 0 && Math.abs(cursorSample.u) < cursorSample.halfWidth - 0.3 && y - cursorSample.y < 5.9 && y - cursorSample.y > -0.5) {
        over.push(`x=${x.toFixed(2)} y=${(y - cursorSample.y).toFixed(2)} z=${z.toFixed(2)} u=${cursorSample.u.toFixed(2)} hw=${cursorSample.halfWidth.toFixed(2)}`);
      }
    });
    expect(over.slice(0, 5)).toEqual([]);
    expect(minZ).toBeGreaterThan(-560);
  });

  it('animates in every world state, updates without allocation errors and disposes cleanly', () => {
    const layout = getTrackLayout('ironvale');
    const world: WorldState = {
      time: 0, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
      pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
      hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length),
      catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0, triggeredAt: -1, impactAt: -1 })),
    };
    const beacon = ultra.rt.root.children.find((c) => c.name === 'intake:beacons') as THREE.InstancedMesh;
    expect(beacon).toBeDefined();
    const m0 = new THREE.Matrix4(); const m1 = new THREE.Matrix4();
    ultra.update(0, null);
    beacon.getMatrixAt(0, m0);
    for (const phase of [0, 1, 2] as const) {
      for (const c of world.catastrophes) c.phase = phase;
      ultra.update(2.5, world);
    }
    beacon.getMatrixAt(0, m1);
    expect(m1.equals(m0)).toBe(false); // the beacon turned
    expect(beacon.count).toBeGreaterThanOrEqual(24);
    const before = ultra.rt.root.children.length;
    ultra.dispose();
    expect(ultra.rt.root.children.length).toBeLessThan(before);
    expect(ultra.rt.root.children.filter((c) => c.name.startsWith('intake:')).length).toBe(0);
  });

  it('also builds without the terrain pass (analytic shells) and on low quality', { timeout: 120_000 }, () => {
    const lo = build('low', false);
    expect(lo.triangles).toBeGreaterThan(8_000);
    expect(lo.triangles).toBeLessThan(36_000);
    lo.dispose();
  });
});
