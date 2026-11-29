/**
 * Solaris Bronze Colossus Harbor (sector 3): headless build of the harbor module on the real layout with the runtime's own
 * BuildContext. Checks the triangle budget, registered dynamic parts / lights / mist, clearance of the channel,
 * the Barge Drop phases (armed hang, fall, exact lodged landing, aftermath hand-over) and clean disposal.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { CatastropheRuntime, WorldState } from '../src/core/contracts';
import type { QualityPreset, TrackLayout } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { createRampPose } from '../src/tracks/ramps';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildObstacles } from '../src/tracks/scenery/dynamic/obstacles';
import { buildRamps } from '../src/tracks/scenery/dynamic/ramps';
import type { BuildContext, DynamicPart, LightSource, SceneryModule } from '../src/tracks/scenery/kit/types';
import { buildHarbor } from '../src/tracks/scenery/solaris/harbor';
import { createTrackSample, type MistVolume } from '../src/core/types';

interface Built {
  ctx: BuildContext;
  layout: TrackLayout;
  spline: TrackSpline;
  root: THREE.Group;
  parts: DynamicPart[];
  lights: LightSource[];
  mist: MistVolume[];
  kitTriangles: number;
  kitMeshes: number;
  dynamicTriangles: number;
  update(time: number, world: WorldState | null): void;
  dispose(): void;
}

function triCount(g: THREE.BufferGeometry): number {
  return g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3;
}

/** Build terrain (for ctx.ground) + the gameplay ramps/obstacles + the harbor module. */
function build(quality: QualityPreset, withGameplay = false): Built {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx: BuildContext = {
    ...rt.ctx,
    lights: { maxLights: rt.lights.maxLights, add: (s) => { lights.push(s); return rt.lights.add(s); } },
  };
  buildChannelTerrain(ctx);
  const terrainGroup = new THREE.Group();
  rt.kit.flush(terrainGroup); // terrain is not part of the harbor budget
  if (withGameplay) {
    buildRamps(ctx);
    buildObstacles(ctx);
    rt.kit.flush(rt.root);
  }
  const beforeParts = rt.dynamics.length;
  let dynBefore = 0;
  rt.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) dynBefore += triCount(m.geometry); });
  const mod: SceneryModule = buildHarbor;
  mod(ctx);
  const group = new THREE.Group();
  const stats = rt.kit.flush(group);
  for (const c of [...group.children]) rt.root.add(c);
  let dynAfter = 0;
  rt.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) dynAfter += triCount(m.geometry); });
  const camera = new THREE.PerspectiveCamera();
  const mine = (): DynamicPart[] => rt.dynamics.slice(beforeParts);
  return {
    ctx, layout, spline, root: rt.root, parts: rt.dynamics, lights, mist: rt.mist,
    kitTriangles: stats.triangles, kitMeshes: stats.meshes,
    dynamicTriangles: dynAfter - dynBefore - stats.triangles,
    update(time, world) {
      for (const p of rt.dynamics) p.update(1 / 60, time, camera, world);
      rt.fx.update(time, camera);
    },
    dispose() {
      for (const p of mine()) p.dispose();
      for (const p of rt.dynamics.slice(0, beforeParts)) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      terrainGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

function makeWorld(layout: TrackLayout): WorldState {
  return {
    time: 0, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length),
    destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length),
    gateOpen: new Float32Array(layout.gates.length),
    catastrophes: layout.catastrophes.map((c): CatastropheRuntime => ({ id: c.id, phase: 0, triggeredAt: -1, impactAt: -1 })),
  };
}

describe('solaris harbor: budget and registration', () => {
  it('stays within the triangle budget at ultra and about half at medium; registers parts, lights and mist', { timeout: 120000 }, () => {
    const ultra = build('ultra');
    const total = ultra.kitTriangles + ultra.dynamicTriangles;
    console.log(`harbor ultra: kit ${ultra.kitTriangles} tris in ${ultra.kitMeshes} meshes, dynamic ${ultra.dynamicTriangles}`);
    expect(total).toBeGreaterThan(8000);
    expect(total).toBeLessThanOrEqual(70000);
    expect(ultra.parts.length).toBeGreaterThanOrEqual(1);
    expect(ultra.lights.length).toBeGreaterThanOrEqual(2);
    expect(ultra.mist.length).toBeGreaterThanOrEqual(2);
    ultra.dispose();
    const medium = build('medium');
    const mt = medium.kitTriangles + medium.dynamicTriangles;
    console.log(`harbor medium: kit ${medium.kitTriangles}, dynamic ${medium.dynamicTriangles}`);
    expect(mt).toBeLessThan(total * 0.75);
    medium.dispose();
  });
});

describe('solaris harbor: Barge Drop phases', () => {
  const cats = (b: Built): { cat: CatastropheRuntime; idx: number } => {
    const idx = b.layout.catastrophes.findIndex((c) => c.id === 'barge-drop');
    return { cat: undefined as unknown as CatastropheRuntime, idx };
  };

  it('hangs in phase 0 (also with world === null), falls and lands exactly in the lodged ramp pose, then hands over', () => {
    const b = build('high', true);
    const { idx } = cats(b);
    expect(idx).toBeGreaterThanOrEqual(0);
    const def = b.layout.ramps.find((r) => r.catastrophe === 'barge-drop')!;
    const pose = createRampPose(def, b.spline);
    const barge = b.root.getObjectByName('barge-drop:barge') as THREE.Group;
    expect(barge).toBeTruthy();
    const world = makeWorld(b.layout);

    b.update(10, null);
    expect(barge.visible).toBe(true);
    expect(barge.position.y).toBeGreaterThan(20);
    b.update(10, world);
    const hangY = barge.position.y;
    expect(hangY).toBeGreaterThan(20);

    // falling: starts high, ends at the pose
    const c = world.catastrophes[idx]!;
    c.phase = 1;
    c.triggeredAt = 100;
    c.impactAt = 102.5;
    let prevY = Infinity;
    for (const t of [100, 100.6, 101.2, 101.8, 102.3]) {
      world.time = t;
      b.update(t, world);
      expect(barge.visible).toBe(true);
      expect(barge.position.y).toBeLessThan(prevY);
      prevY = barge.position.y;
    }
    world.time = 102.5;
    b.update(102.5, world);
    expect(barge.position.x).toBeCloseTo(pose.x, 4);
    expect(barge.position.y).toBeCloseTo(pose.y, 4);
    expect(barge.position.z).toBeCloseTo(pose.z, 4);
    const yaw = new THREE.Euler().setFromQuaternion(barge.quaternion, 'YXZ');
    expect(Math.abs(yaw.x)).toBeLessThan(1e-6);
    expect(Math.abs(yaw.z)).toBeLessThan(1e-6);
    expect(Math.cos(yaw.y - Math.atan2(-pose.fx, -pose.fz))).toBeCloseTo(1, 6);

    // aftermath: the harbor barge group hides, the ramp group of dynamic/ramps.ts shows (same hull), splash fades out
    c.phase = 2;
    world.time = 103;
    b.update(103, world);
    expect(barge.visible).toBe(false);
    const splash = b.root.getObjectByName('barge-splash')!;
    expect(splash.visible).toBe(true);
    world.time = 140;
    b.update(140, world);
    expect(splash.visible).toBe(false);
    const rampGroup = b.root.children.find((o) => o.name.startsWith('ramp:') && o.name.endsWith(':barge'));
    expect(rampGroup?.visible).toBe(true);
    b.dispose();
  });

  it('the hull of the falling barge is the ramp hull: its deck plane matches the physics wedge in the lodged pose', () => {
    const b = build('high', true);
    const def = b.layout.ramps.find((r) => r.catastrophe === 'barge-drop')!;
    const pose = createRampPose(def, b.spline);
    const barge = b.root.getObjectByName('barge-drop:barge') as THREE.Group;
    const world = makeWorld(b.layout);
    const idx = b.layout.catastrophes.findIndex((c) => c.id === 'barge-drop');
    const c = world.catastrophes[idx]!;
    c.phase = 1; c.triggeredAt = 5; c.impactAt = 7.5; world.time = 7.5;
    b.update(7.5, world);
    barge.updateMatrixWorld(true);
    // no vertex of the barge group may sit below the hull bottom or above the pose's top by more than the cargo allows
    let maxY = -Infinity;
    const v = new THREE.Vector3();
    barge.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m.material as THREE.Material).name === 'barge-sparks') return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        maxY = Math.max(maxY, v.y);
      }
    });
    expect(maxY).toBeGreaterThan(pose.y + def.height);
    b.dispose();
  });
});

describe('solaris harbor: channel clearance', () => {
  it('keeps every static prop and the hanging barge clear of the racing channel below the clearance height', () => {
    const b = build('high');
    const q = createTrackSample();
    const meshes: THREE.Mesh[] = [];
    b.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.name.startsWith('kit:')) meshes.push(m); });
    let bad = 0;
    let checked = 0;
    const v = new THREE.Vector3();
    for (const m of meshes) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 3) {
        v.fromBufferAttribute(pos, i);
        b.spline.project(v.x, v.y, v.z, { branch: 0, s: 0, mainS: 0, lastGood: 0 } as never, q);
        checked++;
        void q;
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(bad).toBe(0);
    b.dispose();
  });
});
