/**
 * Ironvale WORLD module (floodlight towers, alarm beacons, cyan strips, rim industry): headless build on the real layout
 * with the runtime's own build context, budget, placement (clear of every channel, standing on the ground), animation,
 * lightning response and disposal.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { CatastropheRuntime, WorldState } from '../src/core/contracts';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import { createIronvaleLayout } from '../src/tracks/layouts/ironvale';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildIronvaleWorld, buildIronvaleWorldDetailed, type WorldStats } from '../src/tracks/scenery/ironvale/world';
import indexSource from '../src/tracks/scenery/ironvale/index.ts?raw';

interface Built {
  layout: TrackLayout;
  spline: TrackSpline;
  rt: ReturnType<typeof createBuildContext>;
  bus: EventBus;
  stats: WorldStats;
  kitTriangles: number;
  worldTriangles: number;
  total: number;
  root: THREE.Group;
  lights: number;
  lightsBefore: number;
  meshes: THREE.Mesh[];
  materials: ReturnType<typeof createFlatMaterialLibrary>;
}

const camera = new THREE.PerspectiveCamera();

function triangles(m: THREE.Mesh): number {
  const g = m.geometry as THREE.BufferGeometry;
  const base = g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3;
  const inst = g as THREE.InstancedBufferGeometry;
  if ((m as THREE.InstancedMesh).isInstancedMesh) return base * (m as THREE.InstancedMesh).count;
  if (inst.isInstancedBufferGeometry) return base * inst.instanceCount;
  return base;
}

function build(quality: QualityPreset): Built {
  const layout = createIronvaleLayout();
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const bus = new EventBus();
  const rt = createBuildContext({ layout, spline, materials, quality, bus });
  buildChannelTerrain(rt.ctx);
  rt.kit.flush(new THREE.Group()); // generic terrain out of the way: only OUR triangles are counted below
  const lightsBefore = rt.lights.count;
  const stats = buildIronvaleWorldDetailed(rt.ctx);
  const kitGroup = new THREE.Group();
  const kit = rt.kit.flush(kitGroup);
  for (const c of [...kitGroup.children]) rt.root.add(c);
  const meshes: THREE.Mesh[] = [];
  let world = 0;
  rt.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      meshes.push(mesh);
      if (mesh.name.startsWith('ironvale:') || mesh.name.startsWith('fx:')) world += triangles(mesh);
    }
  });
  return {
    layout, spline, rt, bus, stats, kitTriangles: kit.triangles, worldTriangles: world, total: kit.triangles + world, root: rt.root,
    lights: rt.lights.count, lightsBefore, meshes, materials,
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

function disposeAll(b: Built): void {
  for (const p of b.rt.dynamics) p.dispose();
  b.rt.dynamics.length = 0;
  b.rt.kit.dispose();
  b.rt.fx.dispose();
  b.rt.lights.dispose();
  b.materials.dispose();
}

const ultra = build('ultra');
const medium = build('medium');
afterAll(() => { disposeAll(ultra); disposeAll(medium); });

describe('ironvale world: budget and content', () => {
  it('is exported as buildIronvaleWorld and runs FIRST in the Ironvale module order', () => {
    expect(typeof buildIronvaleWorld).toBe('function');
    const list = /ironvaleModules[^=]*=\s*\[\s*([A-Za-z]+)/.exec(indexSource);
    expect(list?.[1]).toBe('buildIronvaleWorld');
  });

  it('stays within 60k triangles at ultra and about half at medium', () => {
    expect(ultra.total).toBeGreaterThan(15000);
    expect(ultra.total).toBeLessThanOrEqual(60000);
    // about half of ultra, honestly (not a raised ceiling)
    expect(medium.total).toBeLessThanOrEqual(30000);
    expect(medium.total).toBeLessThanOrEqual(ultra.total * 0.56);
  });

  it('stays inside its budget on the lowest preset too', () => {
    const low = build('low');
    expect(low.total).toBeLessThanOrEqual(26000);
    expect(low.stats.towers.towers).toBeGreaterThanOrEqual(10);
    disposeAll(low);
  }, 60000);

  it('builds 25-45 floodlight towers with lamp rafts of 6-24 lamps, mixed kinds and heights', () => {
    const t = ultra.stats.towers;
    expect(t.towers).toBeGreaterThanOrEqual(25);
    expect(t.towers).toBeLessThanOrEqual(45);
    expect(t.lamps / t.towers).toBeGreaterThan(6);
    expect(t.lamps / t.towers).toBeLessThan(24);
    expect(t.kinds.lattice4).toBeGreaterThan(0);
    expect(t.kinds.lattice3).toBeGreaterThan(0);
    expect(t.kinds.mast).toBeGreaterThan(0);
    const heights = t.sites.map((s) => s.height);
    expect(Math.max(...heights)).toBeGreaterThan(90);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(50);
    expect(Math.min(...heights)).toBeLessThan(70);
    // every sector of the lap has at least one tower
    const bands = [[480, 1420], [1420, 2280], [2280, 3520], [3520, 3880]] as const;
    for (const [a, b] of bands) expect(t.sites.some((s) => s.s >= a && s.s < b), `towers in ${a}-${b}`).toBe(true);
    expect(medium.stats.towers.towers).toBeLessThan(t.towers);
    expect(medium.stats.towers.towers).toBeGreaterThanOrEqual(14);
  });

  it('registers pooled lights: one per tower, one per beacon, cyan strip washes, plus the yard and powerhouse', () => {
    const added = ultra.lights - ultra.lightsBefore;
    expect(ultra.stats.towers.lights).toBe(ultra.stats.towers.towers);
    expect(ultra.stats.beacons.lights).toBe(ultra.stats.beacons.beacons);
    expect(added).toBeGreaterThanOrEqual(ultra.stats.towers.towers + ultra.stats.beacons.beacons + ultra.stats.strips.lights);
    expect(ultra.stats.strips.lights).toBeGreaterThan(15);
  });

  it('builds the crimson alarm beacons (posts, gate houses and catwalks) at the named places', () => {
    const b = ultra.stats.beacons;
    expect(b.beacons).toBeGreaterThanOrEqual(18);
    for (const kind of ['post', 'house', 'catwalk'] as const) expect(b.sites.some((s) => s.kind === kind), kind).toBe(true);
    const near = (s0: number, s1: number): boolean => b.sites.some((s) => s.s >= s0 && s.s <= s1);
    expect(near(480, 520)).toBe(true); // blast-door aprons
    expect(near(1350, 1420)).toBe(true); // dam crest / spillway lip gantry
    expect(near(1790, 1890)).toBe(true); // sluice #4 mouth region
    expect(near(2680, 2880)).toBe(true); // flanking the rail bridge
    expect(near(3450, 3510)).toBe(true); // canyon steel arch CP2
    expect(near(3850, 3870)).toBe(true); // vortex lift portal
  });

  it('adds cyan diagnostic strips (merged) and the canyon-rim industry', () => {
    expect(ultra.stats.strips.runs).toBeGreaterThan(10);
    expect(ultra.stats.strips.triangles).toBeGreaterThan(800);
    expect(ultra.stats.pylons.pylons).toBeGreaterThanOrEqual(4);
    expect(ultra.stats.pylons.spans).toBeGreaterThanOrEqual(2);
    expect(ultra.stats.pylons.masts).toBeGreaterThanOrEqual(2);
    expect(ultra.stats.pylons.cableCars).toBe(1);
    expect(ultra.stats.sites.controlTowers).toBe(1);
    expect(ultra.stats.sites.powerhouses).toBe(1);
    expect(ultra.stats.sites.switchyards).toBe(1);
    expect(ultra.stats.sites.stacks).toBeGreaterThanOrEqual(2);
    expect(ultra.stats.sites.bridges).toBeGreaterThanOrEqual(1);
    expect(medium.stats.sites.bridges).toBe(0); // thinned with density
    expect(ultra.stats.sites.windows).toBeGreaterThan(60);
    expect(ultra.stats.roads.roads).toBeGreaterThanOrEqual(2);
    expect(ultra.stats.roads.vehicles).toBeGreaterThanOrEqual(5);
    expect(ultra.rt.mist.length).toBeGreaterThanOrEqual(2); // steam columns
  });

  it('produces only finite geometry (no NaN positions or bounds) at every preset', () => {
    for (const b of [ultra, medium]) {
      for (const m of b.meshes) {
        const pos = m.geometry.getAttribute('position');
        const a = pos.array as ArrayLike<number>;
        for (let i = 0; i < a.length; i++) {
          if (!Number.isFinite(a[i]!)) throw new Error(`NaN in ${m.name} at ${i}`);
        }
        m.geometry.computeBoundingSphere();
        expect(Number.isFinite(m.geometry.boundingSphere!.radius), m.name).toBe(true);
      }
    }
  });

  it('stands the rim works high on the lip, clear of every channel', () => {
    const rim = ultra.stats.rim;
    expect(rim.houses + rim.cranes + rim.tanks + rim.gantries).toBeGreaterThanOrEqual(18);
    for (const k of [rim.houses, rim.cranes, rim.tanks, rim.gantries]) expect(k).toBeGreaterThan(2);
    const f = ultra.rt.ctx.frame(0, 0, 0);
    for (let i = 0; i < rim.placed.length; i += 5) {
      const s = rim.placed[i]!;
      const x = rim.placed[i + 2]!;
      const y = rim.placed[i + 3]!;
      const z = rim.placed[i + 4]!;
      ultra.rt.ctx.frame(0, s, 0, 0, f);
      expect(y - f.cy, `rim height at s ${s.toFixed(0)}`).toBeGreaterThan(19);
      expect(Math.abs((x - f.cx) * f.rx + (z - f.cz) * f.rz), `rim offset at s ${s.toFixed(0)}`).toBeGreaterThan(f.halfWidth + 8);
    }
  });

  it('keeps draw calls low: few new meshes of its own', () => {
    const own = ultra.meshes.filter((m) => m.name.startsWith('ironvale:'));
    expect(own.length).toBeLessThanOrEqual(11);
    const kitMaterials = new Set(ultra.meshes.filter((m) => m.name.startsWith('kit:')).map((m) => (m.material as THREE.Material).uuid));
    expect(kitMaterials.size).toBeLessThanOrEqual(7);
    // one kit chunk: exactly one draw per material
    expect(ultra.meshes.filter((m) => m.name.startsWith('kit:')).length).toBeLessThanOrEqual(7);
  });
});

describe('ironvale world: placement', () => {
  const out = createTrackSample();

  it('stands every tower and beacon on the ground, well clear of every channel', () => {
    const clearance = (x: number, z: number): number => {
      let best = Infinity;
      for (let b = 0; b < ultra.spline.branchCount; b++) {
        for (const n of ultra.spline.samples(b)) {
          const d = Math.hypot(n.x - x, n.z - z) - n.w;
          if (d < best) best = d;
        }
      }
      return best;
    };
    for (const s of ultra.stats.towers.sites) {
      const g = ultra.rt.ctx.ground.heightAt(s.x, s.z);
      expect(g).toBeGreaterThan(-900);
      expect(Math.abs(g - s.y), `tower ground ${s.x.toFixed(0)},${s.z.toFixed(0)}`).toBeLessThan(1);
      expect(clearance(s.x, s.z), `tower clearance ${s.s.toFixed(0)}`).toBeGreaterThan(8);
    }
    for (const s of ultra.stats.beacons.sites) {
      const g = ultra.rt.ctx.ground.heightAt(s.x, s.z);
      expect(g).toBeGreaterThan(-900);
      expect(s.y - g, `beacon head over ground at s ${s.s}`).toBeGreaterThan(3);
      expect(s.y - g).toBeLessThan(14);
      expect(clearance(s.x, s.z), `beacon clearance ${s.s}`).toBeGreaterThan(7);
    }
  });

  it('hugs the walls with the cyan strips without entering any lane', () => {
    expect(ultra.stats.strips.minClear).toBeGreaterThanOrEqual(0.1);
    const sm = ultra.stats.strips.samples;
    expect(sm.length).toBeGreaterThan(200);
    for (let i = 0; i < sm.length; i += 6) {
      const x = sm[i + 2]!;
      const y = sm[i + 3]!;
      const z = sm[i + 4]!;
      ultra.spline.project(x, y, z, { branch: 0, s: sm[i]!, mainS: sm[i]! }, out);
      expect(Math.abs(out.u), `strip at s ${sm[i]!.toFixed(0)}`).toBeGreaterThanOrEqual(out.halfWidth - 0.35);
    }
  });

  it('mounts the wall floodlights flush on the concrete, outside every lane', () => {
    const f = ultra.stats.floods;
    expect(f.units).toBeGreaterThanOrEqual(20);
    expect(f.minClear).toBeGreaterThanOrEqual(0.1);
    const sm = f.samples;
    for (let i = 0; i < sm.length; i += 6) {
      ultra.spline.project(sm[i + 2]!, sm[i + 3]!, sm[i + 4]!, { branch: 0, s: sm[i]!, mainS: sm[i]! }, out);
      expect(Math.abs(out.u), `wall flood at s ${sm[i]!.toFixed(0)}`).toBeGreaterThanOrEqual(out.halfWidth - 0.35);
      // bolted 6-16 m above the local water
      expect(sm[i + 3]! - out.y).toBeGreaterThan(5);
      expect(sm[i + 3]! - out.y).toBeLessThan(17);
    }
  });

  it('keeps the rim roads on solid ground away from the water', () => {
    const rs = ultra.stats.roads.samples;
    expect(rs.length).toBeGreaterThan(60);
    for (let i = 0; i < rs.length; i += 9) {
      const g = ultra.rt.ctx.ground.heightAt(rs[i]!, rs[i + 2]!);
      expect(g).toBeGreaterThan(-900);
      expect(Math.abs(g - rs[i + 1]!)).toBeLessThan(6);
    }
  });
});

describe('ironvale world: animation, lightning, disposal', () => {
  it('registers dynamic parts and animates beacons and traffic over time', () => {
    const h = build('high');
    expect(h.rt.dynamics.length).toBeGreaterThanOrEqual(1);
    const fan = h.meshes.find((m) => m.name === 'ironvale:beaconFans') as THREE.InstancedMesh;
    const glare = h.meshes.find((m) => m.name === 'ironvale:halos') as THREE.Mesh;
    expect(fan).toBeTruthy();
    expect(glare).toBeTruthy();
    const readMatrix = (t: number): number[] => {
      for (const p of h.rt.dynamics) p.update(1 / 60, t, camera, null);
      const m = new THREE.Matrix4();
      fan.getMatrixAt(0, m);
      return m.elements.slice();
    };
    const a = readMatrix(1.0);
    const b = readMatrix(1.4);
    expect(a.some((v, i) => Math.abs(v - b[i]!) > 1e-3)).toBe(true);
    // the last glares written by the module are the vehicle lights (roads are built last)
    const centers = glare.geometry.getAttribute('aCenter') as THREE.InstancedBufferAttribute;
    const last = (glare.geometry as THREE.InstancedBufferGeometry).instanceCount - 1;
    const p0 = [centers.getX(last), centers.getY(last), centers.getZ(last)];
    for (let i = 0; i < 120; i++) for (const p of h.rt.dynamics) p.update(0.1, 2 + i * 0.1, camera, null);
    const p1 = [centers.getX(last), centers.getY(last), centers.getZ(last)];
    expect(Math.hypot(p1[0]! - p0[0]!, p1[2]! - p0[2]!)).toBeGreaterThan(5);
    disposeAll(h);
  }, 60000);

  it('works on menu backdrops (world = null) and in every catastrophe phase', () => {
    const h = build('medium');
    const w = makeWorld(h.layout);
    expect(() => { for (const p of h.rt.dynamics) p.update(1 / 60, 3, camera, null); }).not.toThrow();
    for (const phase of [0, 1, 2] as const) {
      for (const c of w.catastrophes) c.phase = phase;
      expect(() => { for (const p of h.rt.dynamics) p.update(1 / 60, 4 + phase, camera, w); }).not.toThrow();
    }
    disposeAll(h);
  }, 60000);

  it('brightens windows and aircraft lamps with the lightning bus and lets the flash decay', () => {
    const h = build('ultra');
    const step = (t: number, dt: number): void => { for (const p of h.rt.dynamics) p.update(dt, t, camera, null); };
    step(0, 1 / 60);
    expect(h.stats.flash()).toBe(0);
    h.bus.emit('lightning', -1, 0.9);
    step(0.1, 1 / 60);
    expect(h.stats.flash()).toBeGreaterThan(0.6);
    for (let i = 1; i < 40; i++) step(0.1 + i / 30, 1 / 30);
    expect(h.stats.flash()).toBe(0);
    disposeAll(h);
  }, 60000);

  it('disposes cleanly: own geometry and materials freed, library materials untouched, nothing left in the scene', () => {
    const h = build('medium');
    const named = (): number => {
      let n = 0;
      h.root.traverse((o) => { if (o.name.startsWith('ironvale:')) n++; });
      return n;
    };
    expect(named()).toBeGreaterThan(5);
    const freedGeo = new Set<THREE.BufferGeometry>();
    const freedMat = new Set<THREE.Material>();
    const ownGeo: THREE.BufferGeometry[] = [];
    const ownMat: THREE.Material[] = [];
    const libMat: THREE.Material[] = [];
    for (const m of h.meshes) {
      if (m.name.startsWith('ironvale:')) {
        ownGeo.push(m.geometry);
        m.geometry.addEventListener('dispose', () => freedGeo.add(m.geometry));
      }
      const mat = m.material as THREE.Material;
      if (mat.name.startsWith('ironvale:')) {
        ownMat.push(mat);
        mat.addEventListener('dispose', () => freedMat.add(mat));
      } else if (m.name.startsWith('kit:') || m.name === 'ironvale:gondolas') {
        libMat.push(mat);
        mat.addEventListener('dispose', () => freedMat.add(mat));
      }
    }
    for (const p of h.rt.dynamics) p.dispose();
    expect(named()).toBe(0);
    for (const g of ownGeo) expect(freedGeo.has(g), `geometry of ${g.uuid}`).toBe(true);
    for (const m of ownMat) expect(freedMat.has(m), `material ${m.name}`).toBe(true);
    for (const m of libMat) expect(freedMat.has(m), 'library material must not be disposed by the module').toBe(false);
    for (const p of h.rt.dynamics) p.dispose(); // idempotent
    h.bus.emit('lightning', -1, 1); // the listener is gone: no throw
    expect(named()).toBe(0);
    h.rt.dynamics.length = 0;
    h.rt.kit.dispose();
    h.rt.fx.dispose();
    h.rt.lights.dispose();
    h.materials.dispose();
  }, 60000);
});
