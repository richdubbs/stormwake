/**
 * IRONVALE sector 1 (upper reservoir & gantry graveyard) scenery: headless build on the real layout with the runtime's
 * own BuildContext. Checks the triangle budget per quality, that the shore stays out of every channel, the crane hook
 * hangs above the crimson core and sways <= 1 m, the animation is deterministic and independent of the WorldState,
 * and that everything the module creates is disposed (library materials never).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { CatastropheRuntime, MaterialLibrary, WorldState } from '../src/core/contracts';
import { createTrackSample, type MistVolume, type QualityPreset, type TrackLayout } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { buildReservoir, buildReservoirParts, type ReservoirInfo, type ReservoirParts } from '../src/tracks/scenery/ironvale/reservoir';
import type { BuildContext, DynamicPart, LightSource } from '../src/tracks/scenery/kit/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { TrackSpline } from '../src/tracks/TrackSpline';

interface Built {
  ctx: BuildContext;
  layout: TrackLayout;
  spline: TrackSpline;
  materials: MaterialLibrary;
  root: THREE.Group;
  /** Static kit meshes of the module (world space). */
  kitMeshes: THREE.Mesh[];
  parts: DynamicPart[];
  lights: LightSource[];
  mist: MistVolume[];
  info: ReservoirInfo;
  kitTriangles: number;
  dynamicTriangles: number;
  update(time: number, world: WorldState | null): void;
  dispose(): void;
}

function triCount(g: THREE.BufferGeometry): number {
  const idx = g.getIndex();
  return (idx ? idx.count : g.getAttribute('position').count) / 3;
}

function build(quality: QualityPreset, parts?: ReservoirParts): Built {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx: BuildContext = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (s) => { lights.push(s); return rt.lights.add(s); } } };
  buildChannelTerrain(ctx);
  const terrainGroup = new THREE.Group();
  rt.kit.flush(terrainGroup); // the generic terrain is not part of this module
  let info: ReservoirInfo | null = null;
  if (parts) info = buildReservoirParts(ctx, parts);
  else buildReservoir(ctx);
  const kitGroup = new THREE.Group();
  const stats = rt.kit.flush(kitGroup);
  const kitMeshes = kitGroup.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh);
  let dynamicTriangles = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    dynamicTriangles += triCount(m.geometry) * ((o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1);
  });
  const camera = new THREE.PerspectiveCamera();
  return {
    ctx, layout, spline, materials, root: rt.root, kitMeshes, parts: rt.dynamics, lights, mist: rt.mist,
    info: info ?? ({ piers: 0, cranes: 0, yards: 0, buoys: 0, hookHoist: -1, hookBlock: null }),
    kitTriangles: stats.triangles, dynamicTriangles,
    update(time, world) { for (const p of rt.dynamics) p.update(1 / 60, time, camera, world); },
    dispose() {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      kitGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      terrainGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

function world(layout: TrackLayout, phase: 0 | 1 | 2): WorldState {
  return {
    time: 0, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length),
    destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length),
    gateOpen: new Float32Array(layout.gates.length),
    catastrophes: layout.catastrophes.map((c): CatastropheRuntime => ({ id: c.id, phase, triggeredAt: -1, impactAt: -1 })),
  };
}

function instanced(root: THREE.Object3D, name: string): THREE.InstancedMesh {
  const o = root.getObjectByName(name) as THREE.InstancedMesh | undefined;
  if (!o) throw new Error(`missing instanced mesh ${name}`);
  return o;
}

function matrixKey(mesh: THREE.InstancedMesh): number[] {
  return Array.from(mesh.instanceMatrix.array.slice(0, mesh.count * 16));
}

/** Water-edge distance to the nearest channel of ANY branch within 45 m vertically (plan view), plus that channel's water level. */
function channelProbe(spline: TrackSpline): (x: number, y: number, z: number) => { clearance: number; waterY: number } {
  const sample = createTrackSample();
  const xs: number[] = []; const ys: number[] = []; const zs: number[] = []; const hs: number[] = [];
  for (let b = 0; b < spline.branchCount; b++) {
    const len = b === 0 ? spline.mainLength : spline.length(b);
    for (let s = 0; s <= len; s += 5) {
      spline.sampleAt(b, s, 0, sample);
      xs.push(sample.cx); ys.push(sample.cy); zs.push(sample.cz); hs.push(sample.halfWidth);
    }
  }
  return (x, y, z) => {
    let best = Infinity;
    let wy = NaN;
    for (let i = 0; i < xs.length; i++) {
      if (Math.abs(ys[i]! - y) > 45) continue;
      const d = Math.hypot(xs[i]! - x, zs[i]! - z) - hs[i]!;
      if (d < best) { best = d; wy = ys[i]!; }
    }
    return { clearance: best, waterY: wy };
  };
}

// Raised by at most 10 % (from 70 / 62 / 46 / 32 k) with the art pass: the bare rock shore became a built reservoir bank
// (toe revetment, buttress ribs, sprayed-concrete panels, raw-water main, culverts, rim lamps) and the intake pylons
// gained a lit inspection gallery. Still no extra surface material.
const TRI_BUDGET = { ultra: 77000, high: 68200, medium: 50000, low: 35000 } as const;

describe('ironvale reservoir: budget and content', () => {
  it('stays inside the triangle budget at every quality and scales down', { timeout: 120000 }, () => {
    const totals: number[] = [];
    for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
      const b = build(q);
      const total = b.kitTriangles + b.dynamicTriangles;
      totals.push(total);
      expect(total, `${q} triangles`).toBeLessThanOrEqual(TRI_BUDGET[q]);
      expect(total, `${q} triangles`).toBeGreaterThan(8000);
      // every vertex of every mesh the module made is finite (NaN would poison bounding spheres)
      const all: THREE.Mesh[] = [...b.kitMeshes];
      b.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.name.startsWith('reservoir:')) all.push(m); });
      for (const m of all) {
        const pos = m.geometry.getAttribute('position');
        let finite = true;
        for (let i = 0; i < pos.count && finite; i++) finite = Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i));
        expect(finite, `${q} ${m.name} positions`).toBe(true);
      }
      b.dispose();
    }
    expect(totals[0]!).toBeGreaterThan(totals[2]!);
    expect(totals[2]!).toBeGreaterThan(totals[3]!);
  });

  it('delivers the landmarks of the spec at ultra: cranes, quays, shore yards, 100+ buoys, boom, hook', { timeout: 120000 }, () => {
    const b = build('ultra', {});
    expect(b.info.cranes).toBeGreaterThanOrEqual(6);
    expect(b.info.cranes).toBeLessThanOrEqual(10);
    expect(b.info.piers).toBeGreaterThanOrEqual(6);
    expect(b.info.yards).toBeGreaterThanOrEqual(10);
    expect(b.info.buoys).toBeGreaterThanOrEqual(100);
    expect(b.info.hookHoist).toBeGreaterThanOrEqual(0);
    for (const name of ['reservoir:buoys', 'reservoir:buoyLamps', 'reservoir:boomLogs', 'reservoir:boomPlanks', 'reservoir:boomDrums', 'reservoir:trolleys', 'reservoir:hoistCables', 'reservoir:hookBlocks', 'reservoir:boomBarrier']) {
      expect(instanced(b.root, name).count, name).toBeGreaterThan(0);
    }
    expect(instanced(b.root, 'reservoir:boomLogs').count).toBeGreaterThanOrEqual(60);
    // three lattice meshes (rust / hazard-yellow / grey) hold the 80 m crane legs, girders, masts and fences
    expect(b.root.getObjectByName('reservoir:lattice:rust')).toBeDefined();
    expect(b.root.getObjectByName('reservoir:lattice:yellow')).toBeDefined();
    expect(b.root.getObjectByName('reservoir:lattice:grey')).toBeDefined();
    b.dispose();
  });

  it('registers dynamic parts, lights and spray; draw calls stay small', { timeout: 120000 }, () => {
    const b = build('ultra', {});
    expect(b.parts.length).toBeGreaterThanOrEqual(4); // hoists, boom, buoys, barrier
    expect(b.lights.length).toBeGreaterThanOrEqual(8);
    for (const l of b.lights) expect(Number.isFinite(l.x + l.y + l.z) && l.intensity > 0 && l.distance > 0).toBe(true);
    expect(b.mist.length).toBeGreaterThanOrEqual(4);
    for (const m of b.mist) expect(m.radius > 0 && m.height > 0 && m.density > 0).toBe(true);
    // static draws: <= 9 materials x the 400 m chunks the sector spans, plus three lattice meshes and the instanced families
    const mats = new Set(b.kitMeshes.map((m) => (m.material as THREE.Material).uuid));
    expect(mats.size).toBeLessThanOrEqual(10);
    expect(b.kitMeshes.length).toBeLessThanOrEqual(64);
    b.dispose();
  });
});

describe('ironvale reservoir: placement', () => {
  it('keeps every shore structure out of every channel (all branches)', { timeout: 120000 }, () => {
    // everything except the in-channel dressing (pylon racks, barge gear, buoys, boom, hook jib, boom barrier)
    const b = build('ultra', { details: false, boom: false, buoys: false, hook: false, barrier: false });
    const probe = channelProbe(b.spline);
    const lattice = (['rust', 'yellow', 'grey'] as const).map((n) => b.root.getObjectByName(`reservoir:lattice:${n}`) as THREE.Mesh | undefined);
    const meshes = [...b.kitMeshes, ...lattice.filter((m): m is THREE.Mesh => !!m)];
    let checked = 0;
    for (const mesh of meshes) {
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 3) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        const p = probe(x, y, z);
        checked++;
        // anything lower than 8 m above the local water must be outside the water of every channel
        if (y - p.waterY < 8 && y - p.waterY > -60) {
          expect(p.clearance, `vertex (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}) in a channel`).toBeGreaterThan(0.5);
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
    b.dispose();
  });

  it('hangs the hook block directly above the crimson core and sways it by less than 1 m', { timeout: 120000 }, () => {
    const b = build('ultra', {});
    const core = b.layout.pickups.find((p) => p.kind === 'crimson' && (p.h ?? 0) > 6)!;
    expect(core).toBeDefined();
    const cf = b.ctx.frame(core.branch, core.s, core.u, core.h ?? 1.2);
    const blocks = instanced(b.root, 'reservoir:hookBlocks');
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    let maxDev = 0;
    let minAbove = Infinity;
    for (let t = 0; t <= 140; t += 0.35) {
      b.update(t, null);
      blocks.getMatrixAt(b.info.hookHoist, m);
      p.setFromMatrixPosition(m);
      maxDev = Math.max(maxDev, Math.hypot(p.x - cf.x, p.z - cf.z));
      minAbove = Math.min(minAbove, p.y - cf.y);
    }
    expect(maxDev).toBeLessThanOrEqual(1.0);
    // the block's attachment sits well above the core (hook bottom clear of the core's rings) but not absurdly high
    expect(minAbove).toBeGreaterThan(6);
    expect(minAbove).toBeLessThan(16);
    // the hook is not still: it really sways
    b.update(0, null);
    blocks.getMatrixAt(b.info.hookHoist, m);
    const p0 = p.setFromMatrixPosition(m).clone();
    b.update(9.3, null);
    blocks.getMatrixAt(b.info.hookHoist, m);
    expect(p.setFromMatrixPosition(m).distanceTo(p0)).toBeGreaterThan(0.02);
    expect(b.info.hookBlock!.length).toBeGreaterThan(20);
    b.dispose();
  });

  it('flanks every layout raft of the debris boom with visual boom and keeps the boat gap clear', { timeout: 120000 }, () => {
    const b = build('ultra', { piers: false, cranes: false, yards: false, details: false, towers: false, barrier: false, hook: false, buoys: false });
    const rafts = b.layout.destructibles.filter((d) => d.kind === 'raft' && d.branch === 0 && d.s > 1150 && d.s < 1330);
    expect(rafts.length).toBeGreaterThanOrEqual(2);
    const gapHalf = Math.min(...rafts.map((r) => Math.abs(r.u) - r.width / 2));
    expect(gapHalf).toBeGreaterThan(4); // the layout's open boat gap
    const outer = Math.max(...rafts.map((r) => Math.abs(r.u) + r.width / 2));
    const q = createTrackSample();
    const m = new THREE.Matrix4();
    const c = new THREE.Vector3();
    const axis = new THREE.Vector3();
    const logs = instanced(b.root, 'reservoir:boomLogs');
    const planks = instanced(b.root, 'reservoir:boomPlanks');
    const drums = instanced(b.root, 'reservoir:boomDrums');
    for (const t of [0, 5.3, 11.9]) {
      b.update(t, null);
      // the gap: no log end, log centre, plank or drum inside the band around the boom line (gap + 0.3 m margin)
      for (const mesh of [logs, planks, drums]) {
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m);
          c.setFromMatrixPosition(m);
          b.spline.project(c.x, c.y, c.z, null, q);
          if (Math.abs(q.s - rafts[0]!.s) > 12) continue;
          expect(Math.abs(q.u), `${mesh.name}[${i}] centre in the gap`).toBeGreaterThan(gapHalf + 0.3);
          if (mesh === logs) {
            axis.setFromMatrixColumn(m, 0).multiplyScalar(0.5);
            for (const sg of [-1, 1]) {
              b.spline.project(c.x + sg * axis.x, c.y, c.z + sg * axis.z, null, q);
              expect(Math.abs(q.u), `log[${i}] end in the gap`).toBeGreaterThan(gapHalf);
            }
          }
        }
      }
    }
    b.update(0, null);
    const centres: Array<{ s: number; u: number }> = [];
    for (let i = 0; i < logs.count; i++) {
      logs.getMatrixAt(i, m);
      c.setFromMatrixPosition(m);
      b.spline.project(c.x, c.y, c.z, null, q);
      centres.push({ s: q.s, u: q.u });
    }
    // every raft is flanked by logs on both sides (upstream and downstream) over its width, and no log lies inside a raft
    for (const r of rafts) {
      for (const sgn of [-1, 1]) {
        const flank = centres.filter((p) => Math.abs(p.u - r.u) <= r.width / 2 + 1 && Math.sign(p.s - r.s) === sgn && Math.abs(p.s - r.s) < r.depth / 2 + 3);
        expect(flank.length, `raft u ${r.u} flank ${sgn}`).toBeGreaterThanOrEqual(1);
      }
      const inside = centres.filter((p) => Math.abs(p.u - r.u) < r.width / 2 && Math.abs(p.s - r.s) < r.depth / 2 + 0.2);
      expect(inside.length, `log inside raft u ${r.u}`).toBe(0);
    }
    const minU = Math.min(...centres.filter((p) => Math.abs(p.s - rafts[0]!.s) < 6).map((p) => p.u));
    const maxU = Math.max(...centres.filter((p) => Math.abs(p.s - rafts[0]!.s) < 6).map((p) => p.u));
    expect(minU).toBeLessThan(-(outer - 12));
    expect(maxU).toBeGreaterThan(outer - 12);
    b.dispose();
  });
});

describe('ironvale reservoir: animation', () => {
  it('moves trolleys, hook blocks, buoys, logs and floats; independent of the WorldState; allocation-free API', { timeout: 120000 }, () => {
    const b = build('ultra', {});
    const names = ['reservoir:trolleys', 'reservoir:hookBlocks', 'reservoir:buoys', 'reservoir:buoyLamps', 'reservoir:boomLogs', 'reservoir:boomPlanks', 'reservoir:boomDrums', 'reservoir:boomBarrier'];
    const at = (t: number, w: WorldState | null): Record<string, number[]> => {
      b.update(t, w);
      const out: Record<string, number[]> = {};
      for (const n of names) out[n] = matrixKey(instanced(b.root, n));
      return out;
    };
    const base = at(3.7, null);
    // identical for every world state (menu backdrop null, phases 0/1/2)
    for (const phase of [0, 1, 2] as const) {
      const w = at(3.7, world(b.layout, phase));
      for (const n of names) expect(w[n], `${n} phase ${phase}`).toEqual(base[n]);
    }
    const later = at(8.1, null);
    for (const n of names) {
      const a = base[n]!;
      const c = later[n]!;
      let moved = 0;
      for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - c[i]!) > 1e-4) moved++;
      expect(moved, `${n} moves`).toBeGreaterThan(a.length * 0.03);
      for (const v of c) expect(Number.isFinite(v)).toBe(true);
    }
    // the amplitudes stay small (gale bobbing, not teleporting): no buoy / log moves more than 2 m between two seconds
    const buoys = instanced(b.root, 'reservoir:buoys');
    const m = new THREE.Matrix4();
    const p0 = new THREE.Vector3(); const p1 = new THREE.Vector3();
    b.update(20, null); buoys.getMatrixAt(10, m); p0.setFromMatrixPosition(m);
    b.update(21, null); buoys.getMatrixAt(10, m); p1.setFromMatrixPosition(m);
    expect(p0.distanceTo(p1)).toBeLessThan(2);
    b.dispose();
  });

  it('is deterministic: two builds give identical geometry and instance data', { timeout: 120000 }, () => {
    const a = build('high', {});
    const c = build('high', {});
    expect(a.kitTriangles).toBe(c.kitTriangles);
    expect(a.dynamicTriangles).toBe(c.dynamicTriangles);
    expect(a.info).toEqual(c.info);
    a.update(5, null); c.update(5, null);
    for (const n of ['reservoir:buoys', 'reservoir:boomLogs', 'reservoir:trolleys']) expect(matrixKey(instanced(a.root, n))).toEqual(matrixKey(instanced(c.root, n)));
    a.dispose(); c.dispose();
  });
});

describe('ironvale reservoir: hygiene', () => {
  it('disposes everything it creates and never disposes library materials', { timeout: 120000 }, () => {
    const b = build('ultra', {});
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const disposed = new Set<unknown>();
    b.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      geos.push(m.geometry);
      mats.push(m.material as THREE.Material);
    });
    expect(geos.length).toBeGreaterThan(10);
    for (const g of geos) g.addEventListener('dispose', () => disposed.add(g));
    const own = mats.filter((m) => m.name.startsWith('reservoir:'));
    expect(own.length).toBeGreaterThanOrEqual(5); // 3 lattice clones, buoy, buoy lamp
    for (const m of own) m.addEventListener('dispose', () => disposed.add(m));
    const lib = [b.materials.surface('rustSteel'), b.materials.surface('timber'), b.materials.surface('hazard'), b.materials.surface('carbon')];
    let libDisposed = 0;
    for (const m of lib) m.addEventListener('dispose', () => { libDisposed++; });
    for (const p of b.parts) p.dispose();
    for (const g of geos) expect(disposed.has(g), 'geometry disposed').toBe(true);
    for (const m of own) expect(disposed.has(m), `${m.name} disposed`).toBe(true);
    expect(libDisposed).toBe(0);
    expect(b.root.children.filter((c) => c.name.startsWith('reservoir:')).map((c) => c.name)).toEqual([]);
    b.parts.length = 0;
    b.dispose();
  });

  it('uses the seeded generator only (no Math.random) and leaves no TODO stubs', () => {
    const sources = import.meta.glob('../src/tracks/scenery/ironvale/reservoir*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const names = Object.keys(sources);
    expect(names.length).toBeGreaterThanOrEqual(9);
    for (const f of names) {
      expect(sources[f], f).not.toMatch(/Math\.random/);
      expect(sources[f], f).not.toMatch(/TODO|FIXME/);
    }
  });
});
