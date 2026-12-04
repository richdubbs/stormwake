/**
 * Solaris Bronze Colossus Harbor (sector 3): headless build of the harbor module on the real layout with the runtime's own
 * BuildContext. Checks the triangle budget, registered dynamic parts / lights / mist / waterfalls, clearance of the racing
 * channel, the Barge Drop phases (armed hang, fall, exact lodged landing, hand-over to the ramp group, splash timeline),
 * the hull identity with dynamic/ramps.ts, the catastrophe-gated mole and clean disposal.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { CatastropheRuntime, WorldState } from '../src/core/contracts';
import type { MistVolume, QualityPreset, TrackLayout } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { createRampPose } from '../src/tracks/ramps';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildObstacles } from '../src/tracks/scenery/dynamic/obstacles';
import { buildRamps } from '../src/tracks/scenery/dynamic/ramps';
import type { AmbienceSource, BuildContext, DynamicPart, LightSource } from '../src/tracks/scenery/kit/types';
import { buildHarbor } from '../src/tracks/scenery/solaris/harbor';

const T = 180000;

interface Built {
  ctx: BuildContext;
  layout: TrackLayout;
  spline: TrackSpline;
  root: THREE.Group;
  parts: DynamicPart[];
  harborParts: DynamicPart[];
  lights: LightSource[];
  mist: MistVolume[];
  waterfalls: AmbienceSource[];
  kitTriangles: number;
  kitMeshes: number;
  /** Distinct kit materials: what the runtime's partitioned flush turns into draw groups. */
  kitMaterials: number;
  dynamicTriangles: number;
  update(time: number, world: WorldState | null): void;
  dispose(): void;
}

function triCount(g: THREE.BufferGeometry): number {
  return g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3;
}

/** Terrain (for ctx.ground) + optionally the gameplay ramps/obstacles, then the harbor module. */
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
  const before = rt.dynamics.length;
  const meshesBefore = new Set<THREE.Object3D>();
  rt.root.traverse((o) => meshesBefore.add(o));
  buildHarbor(ctx);
  const group = new THREE.Group();
  const stats = rt.kit.flush(group);
  const used = new Set<THREE.Material>();
  group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) used.add(m.material as THREE.Material); });
  for (const c of [...group.children]) rt.root.add(c);
  let dyn = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !meshesBefore.has(o) && !m.name.startsWith('kit:')) dyn += triCount(m.geometry);
  });
  const camera = new THREE.PerspectiveCamera();
  return {
    ctx, layout, spline, root: rt.root, parts: rt.dynamics, harborParts: rt.dynamics.slice(before), lights,
    mist: rt.mist, waterfalls: rt.waterfalls,
    kitTriangles: stats.triangles, kitMeshes: stats.meshes, kitMaterials: used.size, dynamicTriangles: dyn,
    update(time, world) {
      for (const p of rt.dynamics) p.update(1 / 60, time, camera, world);
      rt.fx.update(time, camera);
    },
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

const barge = (b: Built): THREE.Group => b.root.getObjectByName('barge-drop:barge') as THREE.Group;
const catIndex = (b: Built): number => b.layout.catastrophes.findIndex((c) => c.id === 'barge-drop');

describe('solaris harbor: budget and registration', () => {
  // 85k (was 70k): the art pass replaced flat grey niche fills and the bare flume slab with modelled masonry (arcade arches
  // with rings and doors, a faced flume with corbels, stone bridges with relieving arches, planted cutting tops).
  // 92k: houses, warehouses, cargo and trees on the bare quay plateau above the cuttings (high presets and up)
  it('stays within the triangle budget (92k at ultra, about two thirds at medium); registers parts, lights, mist, waterfalls', { timeout: T }, () => {
    const ultra = build('ultra');
    const total = ultra.kitTriangles + ultra.dynamicTriangles;
    expect(total).toBeGreaterThan(30000);
    expect(total).toBeLessThanOrEqual(92000);
    // the headless flush keeps one mesh per paint colour; the runtime merges them, so materials are what is counted
    expect(ultra.kitMaterials).toBeLessThanOrEqual(16);
    expect(ultra.harborParts.length).toBeGreaterThanOrEqual(3);
    // sparks (2), pylon torches (2), lighthouse, mole beacon
    expect(ultra.lights.length).toBeGreaterThanOrEqual(6);
    expect(ultra.mist.length).toBeGreaterThanOrEqual(4);
    expect(ultra.waterfalls.length).toBeGreaterThanOrEqual(2);
    for (const m of ultra.mist) {
      expect(Number.isFinite(m.x + m.y + m.z + m.radius + m.height + m.density)).toBe(true);
      expect(m.density).toBeGreaterThanOrEqual(0);
      expect(m.density).toBeLessThanOrEqual(1);
    }
    ultra.dispose();
    const medium = build('medium');
    const mt = medium.kitTriangles + medium.dynamicTriangles;
    expect(mt).toBeLessThan(total * 0.75);
    medium.dispose();
    const low = build('low');
    expect(low.kitTriangles + low.dynamicTriangles).toBeLessThan(mt);
    low.dispose();
  });
});

describe('solaris harbor: Barge Drop phases', () => {
  it('hangs in phase 0 (also with world === null), falls, lands exactly in the lodged ramp pose and hands over', { timeout: T }, () => {
    const b = build('high', true);
    const idx = catIndex(b);
    expect(idx).toBeGreaterThanOrEqual(0);
    const def = b.layout.ramps.find((r) => r.catastrophe === 'barge-drop')!;
    const pose = createRampPose(def, b.spline);
    const g = barge(b);
    expect(g).toBeTruthy();
    const world = makeWorld(b.layout);

    b.update(10, null);
    expect(g.visible).toBe(true);
    expect(g.position.y).toBeGreaterThan(20);
    b.update(10, world);
    expect(g.position.y).toBeGreaterThan(20);
    // the barge sways in phase 0 (not frozen)
    const q0 = g.quaternion.clone();
    b.update(14, world);
    expect(g.quaternion.angleTo(q0)).toBeGreaterThan(1e-4);
    expect(b.root.getObjectByName('mole:gated')?.visible ?? false).toBe(false);

    const c = world.catastrophes[idx]!;
    c.phase = 1;
    c.triggeredAt = 100;
    c.impactAt = 102.5;
    let prevY = Infinity;
    for (const t of [100, 100.6, 101.2, 101.8, 102.3]) {
      world.time = t;
      b.update(t, world);
      expect(g.visible).toBe(true);
      expect(g.position.y).toBeLessThan(prevY);
      prevY = g.position.y;
    }
    world.time = 102.5;
    b.update(102.5, world);
    expect(g.position.x).toBeCloseTo(pose.x, 4);
    expect(g.position.y).toBeCloseTo(pose.y, 4);
    expect(g.position.z).toBeCloseTo(pose.z, 4);
    const e = new THREE.Euler().setFromQuaternion(g.quaternion, 'YXZ');
    expect(Math.abs(e.x)).toBeLessThan(1e-6);
    expect(Math.abs(e.z)).toBeLessThan(1e-6);
    expect(Math.cos(e.y - Math.atan2(-pose.fx, -pose.fz))).toBeCloseTo(1, 6);

    // impacted: the harbor barge hides, the ramp group of dynamic/ramps.ts shows; splash plays then fades; mole appears
    c.phase = 2;
    world.time = 103;
    b.update(103, world);
    expect(g.visible).toBe(false);
    const splash = b.root.getObjectByName('barge-splash')!;
    expect(splash.visible).toBe(true);
    expect(b.root.getObjectByName('mole:gated')?.visible).toBe(true);
    world.time = 140;
    b.update(140, world);
    expect(splash.visible).toBe(false);
    const rampGroup = b.root.children.find((o) => o.name.startsWith('ramp:') && o.name.endsWith(':barge'));
    expect(rampGroup?.visible).toBe(true);

    // back to armed (new race): intact hanging barge again
    c.phase = 0;
    c.triggeredAt = -1;
    c.impactAt = -1;
    b.update(150, world);
    expect(g.visible).toBe(true);
    expect(g.position.y).toBeGreaterThan(20);
    expect(b.root.getObjectByName('mole:gated')?.visible).toBe(false);
    b.dispose();
  });

  it('the falling barge hull IS the ramp hull: every vertex of the lodged ramp group exists in the barge group at the pose', { timeout: T }, () => {
    const b = build('high', true);
    const world = makeWorld(b.layout);
    const idx = catIndex(b);
    const c = world.catastrophes[idx]!;
    c.phase = 1; c.triggeredAt = 5; c.impactAt = 7.5; world.time = 7.5;
    b.update(7.5, world);
    const g = barge(b);
    g.updateMatrixWorld(true);
    const rampGroup = b.root.children.find((o) => o.name.startsWith('ramp:') && o.name.endsWith(':barge')) as THREE.Group;
    expect(rampGroup).toBeTruthy();
    const key = (x: number, y: number, z: number): string => `${Math.round(x / 0.02)},${Math.round(y / 0.02)},${Math.round(z / 0.02)}`;
    const mine = new Set<string>();
    const v = new THREE.Vector3();
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        mine.add(key(v.x, v.y, v.z));
      }
    });
    let checked = 0;
    let missing = 0;
    rampGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData['nonSolid'] === true) return;
      if ((m.material as THREE.Material).name === 'prop-foam') return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        checked++;
        let found = false;
        for (let dx = -1; dx <= 1 && !found; dx++) {
          for (let dy = -1; dy <= 1 && !found; dy++) {
            for (let dz = -1; dz <= 1 && !found; dz++) {
              if (mine.has(key(v.x + dx * 0.02, v.y + dy * 0.02, v.z + dz * 0.02))) found = true;
            }
          }
        }
        if (!found) missing++;
      }
    });
    expect(checked).toBeGreaterThan(500);
    expect(missing).toBe(0);
    b.dispose();
  });
});

describe('solaris harbor: channel clearance', () => {
  it('keeps every static prop clear of the racing channel between the waterline and 6 m above it (set-piece legs excepted)', { timeout: T }, () => {
    const b = build('high');
    const main = b.spline.samples(0).filter((n) => n.s >= 2200 && n.s <= 3200);
    // bucket the main samples on a 24 m grid for a fast nearest lookup
    const cell = 24;
    const grid = new Map<string, typeof main>();
    const keyOf = (x: number, z: number): string => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    for (const n of main) {
      const k = keyOf(n.x, n.z);
      const list = grid.get(k) ?? [];
      list.push(n);
      grid.set(k, list);
    }
    const nearest = (x: number, z: number): (typeof main)[number] | null => {
      let best: (typeof main)[number] | null = null;
      let bd = Infinity;
      const cx = Math.floor(x / cell);
      const cz = Math.floor(z / cell);
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          for (const n of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
            const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
            if (d < bd) { bd = d; best = n; }
          }
        }
      }
      return best;
    };
    // the colossus legs (obstacles at u +-35.5, s 2300) are deliberate set-pieces inside the channel
    const legs = [-35.5, 35.5].map((u) => b.ctx.frame(0, 2300, u, 0));
    const meshes: THREE.Mesh[] = [];
    b.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.name.startsWith('kit:')) meshes.push(m); });
    expect(meshes.length).toBeGreaterThan(5);
    let checked = 0;
    const bad: string[] = [];
    for (const m of meshes) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const n = nearest(x, z);
        if (!n) continue;
        const u = (x - n.x) * n.rx + (z - n.z) * n.rz;
        const rel = y - n.y;
        if (rel >= 6 || rel < -0.5 || Math.abs(u) >= n.w - 0.15) continue;
        // only vertices truly beside the main line (not on the other branch / far field)
        if (Math.hypot(x - n.x, z - n.z) > n.w + 1) continue;
        if (legs.some((l) => Math.hypot(x - l.x, z - l.z) < 6.6)) continue;
        checked++;
        if (bad.length < 5) bad.push(`s ${n.s.toFixed(0)} u ${u.toFixed(2)} hw ${n.w.toFixed(1)} rel ${rel.toFixed(2)} at ${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`);
      }
    }
    expect(bad, bad.join('; ')).toEqual([]);
    expect(checked).toBe(0);
    b.dispose();
  });

  it('hangs so that it plummets 30 m, 20+ m above the water and clear of the arch soffit at every sway phase', { timeout: T }, () => {
    const b = build('high', true);
    const def = b.layout.ramps.find((r) => r.catastrophe === 'barge-drop')!;
    const pose = createRampPose(def, b.spline);
    const g = barge(b);
    const f = b.ctx.frame(0, 2300, 0, 0);
    const inv = new THREE.Matrix4().makeRotationY(f.yaw).setPosition(f.x, f.y, f.z).invert();
    const v = new THREE.Vector3();
    for (const t of [0, 3.7, 7.9, 13.1, 21.4, 34.6]) {
      b.update(t, null);
      g.updateMatrixWorld(true);
      expect(g.position.y - pose.y, `fall at t=${t}`).toBeGreaterThan(29.0);
      expect(g.position.y - pose.y, `fall at t=${t}`).toBeLessThan(31.2);
      const box = new THREE.Box3().setFromObject(g);
      expect(box.min.y).toBeGreaterThan(20);
      let worst = Infinity;
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || (m.material as THREE.Material).name === 'barge-sparks') return;
        const pos = m.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
          if (Math.abs(v.z) > 6.8 || Math.abs(v.x) > 47) continue; // outside the ring's depth / span
          const soffit = -2.6 + Math.sqrt(47.1 * 47.1 - v.x * v.x);
          worst = Math.min(worst, soffit - v.y);
        }
      });
      expect(worst, `soffit clearance at t=${t}`).toBeGreaterThan(0.4);
    }
    b.dispose();
  });
});

describe('solaris harbor: disposal', () => {
  it('disposes its geometry and removes its objects from the runtime root', { timeout: T }, () => {
    const b = build('high', true);
    const names = ['barge-drop:barge', 'barge-splash', 'mole:gated'];
    const owned: THREE.BufferGeometry[] = [];
    for (const n of names) b.root.getObjectByName(n)?.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) owned.push(m.geometry); });
    expect(owned.length).toBeGreaterThan(5);
    let disposed = 0;
    for (const g of owned) g.addEventListener('dispose', () => { disposed++; });
    for (const p of b.harborParts) p.dispose();
    for (const n of names) expect(b.root.getObjectByName(n), n).toBeUndefined();
    expect(disposed).toBeGreaterThanOrEqual(Math.floor(owned.length * 0.9));
    b.parts.length = 0;
    b.dispose();
  });

  it('builds at every quality without throwing', { timeout: T }, () => {
    for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
      const b = build(q);
      b.update(1, null);
      b.dispose();
    }
  });
});
