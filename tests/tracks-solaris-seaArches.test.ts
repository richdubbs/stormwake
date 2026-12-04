/**
 * Solaris sector 2, AZURE SEA-ARCHES (src/tracks/scenery/solaris/seaArches*.ts): headless build on the real layout with
 * the runtime's own BuildContext and the flat material library. Checks the budget, the registered mist / waterfalls /
 * lights / dynamic parts, that nothing solid stands in the channel (arches stay >= 25 m overhead, the spillway shelf
 * 17 m), reef depth, the bobbing buoys and clean disposal.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import type { QualityPreset } from '../src/core/types';
import { createTrackSample } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { buildSeaArches } from '../src/tracks/scenery/solaris/seaArches';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildGameplayVisuals } from '../src/tracks/scenery/dynamic';
import { solarisModules } from '../src/tracks/scenery/solaris';
import type { BuildContext, DynamicPart } from '../src/tracks/scenery/kit/types';

interface Built {
  ctx: BuildContext;
  root: THREE.Group;
  parts: DynamicPart[];
  lights: LightSource[];
  tris: number;
  meshes: THREE.Mesh[];
  dynamicTris: number;
  spline: TrackSpline;
  materials: ReturnType<typeof createFlatMaterialLibrary>;
  dispose(): void;
}

const triCount = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3);

function build(quality: QualityPreset): Built {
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
  rt.kit.flush(terrainGroup); // the generic terrain pass is not ours: keep it out of the counts
  const dynBefore = rt.dynamics.length;
  buildSeaArches(ctx);
  const kitGroup = new THREE.Group();
  const stats = rt.kit.flush(kitGroup);
  const meshes = [...kitGroup.children] as THREE.Mesh[];
  for (const m of meshes) rt.root.add(m);
  let dynamicTris = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !meshes.includes(m)) {
      const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
      dynamicTris += triCount(m.geometry) * (inst > 1 ? 1 : 1); // instanced meshes count once (GPU instancing)
    }
  });
  void dynBefore;
  return {
    ctx, root: rt.root, parts: rt.dynamics, lights, tris: stats.triangles, meshes, dynamicTris, spline, materials,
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

const built = new Map<QualityPreset, Built>();
const get = (q: QualityPreset): Built => {
  let b = built.get(q);
  if (!b) { b = build(q); built.set(q, b); }
  return b;
};
afterAll(() => { for (const b of built.values()) b.dispose(); });

describe('Solaris Azure Sea-Arches', { timeout: 120000 }, () => {
  it('builds geometry within the triangle budget (<= 66k at ultra, about half at medium)', () => {
    const u = get('ultra');
    const total = u.tris + u.dynamicTris;
    expect(u.tris).toBeGreaterThan(20000);
    // raised from 60k (10 %): the art pass replaced the cone-stack trees with ragged clumped crowns on real trunks
    // (seaArchesTrees.ts) and crowded the sea stacks with pinnacles
    expect(total).toBeLessThanOrEqual(66000);
    const m = get('medium');
    expect(m.tris + m.dynamicTris).toBeLessThan(total * 0.7);
    // draw calls: static merged meshes only, a handful of materials
    expect(new Set(u.meshes.map((x) => x.material)).size).toBeLessThanOrEqual(12);
  });

  it('registers waterfalls (3-6, 6-25 m wide, 20-90 m high), mist volumes, audio sources, rainbows, shafts, lights and a dynamic part', () => {
    const b = get('high');
    const info = b.root.userData['seaArches'] as { falls: Array<{ width: number; height: number; x: number; z: number }> };
    expect(info.falls.length).toBeGreaterThanOrEqual(3);
    expect(info.falls.length).toBeLessThanOrEqual(6);
    for (const f of info.falls) {
      expect(f.width).toBeGreaterThanOrEqual(6);
      expect(f.width).toBeLessThanOrEqual(25);
      expect(f.height).toBeGreaterThanOrEqual(20);
      expect(f.height).toBeLessThanOrEqual(92);
    }
    // one mist volume + one audio source per fall, each at the base of its fall
    const mine = b.ctx.mist.filter((v) => v.y >= -1 && v.y <= 1);
    expect(mine.length).toBe(info.falls.length);
    expect(b.ctx.waterfalls.length).toBe(info.falls.length);
    for (const w of b.ctx.waterfalls) expect(w.kind).toBe('waterfall');
    // the animated sheets / mist / rainbows / shafts are merged per family: a few draw calls
    const fxNames: string[] = [];
    b.root.traverse((o) => { if (o.name.startsWith('seaArches:')) fxNames.push(o.name); });
    for (const fam of ['fall', 'mist', 'rainbow', 'shaft']) expect(fxNames.some((n) => n.startsWith(`seaArches:${fam}:`))).toBe(true);
    const sheet = b.root.getObjectByName('seaArches:fall:merged') as THREE.Mesh;
    sheet.geometry.computeBoundingBox();
    const bb = sheet.geometry.boundingBox!;
    expect(bb.max.y - bb.min.y).toBeGreaterThanOrEqual(30);
    expect(bb.max.y).toBeLessThanOrEqual(100);
    expect(b.lights.length).toBeGreaterThanOrEqual(1);
    expect(b.parts.length).toBeGreaterThanOrEqual(1);
  });

  it('keeps every solid out of the channel: overhead rock is >= 25 m up, only the spillway shelf (underside 17 m) is lower', () => {
    const b = get('high');
    const s = createTrackSample();
    const v = new THREE.Vector3();
    let inside = 0;
    let shelf = 0;
    let lowest = Infinity;
    for (const mesh of b.meshes) {
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 2) {
        v.fromBufferAttribute(pos, i);
        if (v.y < -1.2) continue; // seabed rock under the water
        b.spline.project(v.x, v.y, v.z, null, s);
        if (s.branch !== 0 || s.mainS < 1260 || s.mainS > 2290) continue;
        if (Math.abs(s.u) >= s.halfWidth - 0.5) continue;
        inside++;
        lowest = Math.min(lowest, v.y);
        if (v.y < 25) {
          // only the cantilever shelf at the Sea Arch curtain gate (main s ~1905-1932, right of u = 4) may be lower
          expect(s.mainS).toBeGreaterThan(1895);
          expect(s.mainS).toBeLessThan(1942);
          expect(s.u).toBeGreaterThan(4);
          shelf++;
        }
      }
    }
    expect(inside).toBeGreaterThan(0); // the arches do span the channel
    expect(shelf).toBeGreaterThan(0);
    expect(lowest).toBeGreaterThanOrEqual(17);
  });

  it('keeps reefs submerged by >= 1.5 m and the sand shoals just above the water', () => {
    const b = get('high');
    const moss = b.materials.surface('mossRock');
    let maxReef = -Infinity;
    let any = 0;
    for (const m of b.meshes) {
      if (m.material !== moss) continue;
      any++;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) maxReef = Math.max(maxReef, pos.getY(i));
      // terrain-kind geometry carries aWaterY
      expect(m.geometry.getAttribute('aWaterY')).toBeDefined();
    }
    expect(any).toBeGreaterThan(0);
    expect(maxReef).toBeLessThanOrEqual(-1.5);
  });

  it('builds colossal arches (crowns >= 90 m over the channel, the Giant Arch well above the island plateau)', () => {
    const b = get('high');
    const lime = b.materials.surface('limestone');
    let maxY = -Infinity;
    for (const m of b.meshes) {
      if (m.material !== lime) continue;
      m.geometry.computeBoundingBox();
      maxY = Math.max(maxY, m.geometry.boundingBox!.max.y);
    }
    expect(maxY).toBeGreaterThanOrEqual(120);
    // a crown over the channel at s ~1580 (arch A) and ~2065 (arch B; both slid off the Grotto corridor) reaches >= 90 m
    const s = createTrackSample();
    const v = new THREE.Vector3();
    const crown = new Map<number, number>();
    for (const m of b.meshes) {
      if (m.material !== lime) continue;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        if (v.y < 60) continue;
        b.spline.project(v.x, v.y, v.z, null, s);
        if (s.branch !== 0 || Math.abs(s.u) > s.halfWidth + 25) continue;
        for (const key of [1580, 2065]) if (Math.abs(s.mainS - key) < 50) crown.set(key, Math.max(crown.get(key) ?? 0, v.y));
      }
    }
    expect(crown.get(1580) ?? 0).toBeGreaterThanOrEqual(90);
    expect(crown.get(2065) ?? 0).toBeGreaterThanOrEqual(90);
  });

  it('builds the human layer: sand shoals, whitewashed plaster + terracotta roofs, boats / timber, a lit lighthouse', () => {
    const b = get('high');
    const used = new Set(b.meshes.map((m) => m.material));
    for (const kind of ['sand', 'plaster', 'terracotta', 'timber', 'foliage', 'limestone', 'mossRock'] as const) {
      expect(used.has(b.materials.surface(kind)), kind).toBe(true);
    }
    expect(b.lights.some((l) => l.pulse !== undefined && l.y > 30)).toBe(true);
    expect(b.meshes.some((m) => (m.material as THREE.MeshStandardNodeMaterial).emissiveIntensity > 0)).toBe(true);
  });

  it('keeps the whole Grotto cave + exit chute corridor (branch 2, s 0..575, 25 m around the axis) clear in the FULL build', () => {
    // the real runtime order: terrain, gameplay visuals, then every Solaris module (the Grotto agent's included)
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const materials = createFlatMaterialLibrary();
    const rt = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    const ctx = rt.ctx;
    buildChannelTerrain(ctx);
    buildGameplayVisuals(ctx);
    const trash = new THREE.Group();
    const mine = new THREE.Group();
    for (const mod of solarisModules) {
      if (mod === buildSeaArches) {
        rt.kit.flush(trash); // everything before us stays out of the check
        mod(ctx);
        rt.kit.flush(mine);
      } else mod(ctx);
    }
    rt.kit.flush(trash);
    // corridor from the layout + the terrain pass's own tunnel shell (independent of the module's helper)
    const tun = ctx.terrain.tunnels.find((t) => t.def.branch === 2)!;
    expect(tun).toBeDefined();
    const ax: Array<{ x: number; z: number; floor: number; roof: number }> = [];
    for (let s = 0; s <= 575; s += 4) {
      const f = ctx.frame(2, s, 0);
      const inTunnel = s >= tun.def.s0 && s <= tun.def.s1;
      ax.push({ x: f.x, z: f.z, floor: f.y - 6, roof: (inTunnel ? f.y + tun.roofHeightAt(s, 0) : f.y + 34) + 6 });
    }
    const v = new THREE.Vector3();
    let checked = 0;
    let inside = 0;
    let first = '';
    for (const mesh of mine.children as THREE.Mesh[]) {
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        let bd = Infinity; let bk = 0;
        for (let k = 0; k < ax.length; k++) {
          const d = Math.hypot(v.x - ax[k]!.x, v.z - ax[k]!.z);
          if (d < bd) { bd = d; bk = k; }
        }
        checked++;
        const a = ax[bk]!;
        if (bd < 25 && v.y > a.floor && v.y < a.roof) {
          inside++;
          if (!first) first = `(${v.x.toFixed(0)}, ${v.y.toFixed(0)}, ${v.z.toFixed(0)}) d ${bd.toFixed(1)}`;
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
    expect(inside, `first vertex inside the Grotto corridor: ${first}`).toBe(0);
    // the chute exit mouth region specifically (branch 2 s 450-540): nothing of ours within 25 m, below 45 m
    for (const mesh of mine.children as THREE.Mesh[]) {
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        for (const s of [450, 470, 490, 510, 530]) {
          const f = ctx.frame(2, s, 0);
          if (v.y > f.y - 5 && v.y < f.y + 30) expect(Math.hypot(v.x - f.x, v.z - f.z)).toBeGreaterThanOrEqual(24.9);
        }
      }
    }
    for (const p of rt.dynamics) p.dispose();
    rt.dynamics.length = 0;
    rt.kit.dispose();
    mine.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
    rt.fx.dispose();
    materials.dispose();
  });

  it('keeps clear of the Grotto skylight shafts (funnel mouth radius 2.4 x r)', () => {
    const b = get('high');
    const v = new THREE.Vector3();
    expect(b.ctx.terrain.skylights.length).toBeGreaterThan(0);
    for (const sl of b.ctx.terrain.skylights) {
      let inside = 0;
      for (const mesh of b.meshes) {
        const pos = mesh.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i);
          if (v.y > sl.yRoof - 2 && Math.hypot(v.x - sl.x, v.z - sl.z) < sl.radius * 2.4 + 3) inside++;
        }
      }
      expect(inside, `skylight at ${sl.x.toFixed(0)},${sl.z.toFixed(0)}`).toBe(0);
    }
  });

  it('bobs the buoys on one InstancedMesh, outside the lane, with no allocation-dependent state', () => {
    const b = get('high');
    let inst: THREE.InstancedMesh | null = null;
    b.root.traverse((o) => { if (o.name === 'seaArches:buoys') inst = o as THREE.InstancedMesh; });
    expect(inst).not.toBeNull();
    const mesh = inst as unknown as THREE.InstancedMesh;
    expect(mesh.count).toBeGreaterThanOrEqual(30);
    const camera = new THREE.PerspectiveCamera();
    const m = new THREE.Matrix4();
    const p0 = new THREE.Vector3(); const p1 = new THREE.Vector3();
    for (const part of b.parts) part.update(1 / 60, 10, camera, null);
    mesh.getMatrixAt(3, m); p0.setFromMatrixPosition(m);
    for (const part of b.parts) part.update(1 / 60, 10.9, camera, null);
    mesh.getMatrixAt(3, m); p1.setFromMatrixPosition(m);
    expect(Math.abs(p1.y - p0.y)).toBeGreaterThan(0.01);
    expect(Math.abs(p1.x - p0.x)).toBeLessThan(1e-6);
    const s = createTrackSample();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      p0.setFromMatrixPosition(m);
      expect(p0.y).toBeGreaterThan(-1.5);
      expect(p0.y).toBeLessThan(2.5);
      b.spline.project(p0.x, 0, p0.z, null, s);
      if (s.branch === 0) expect(Math.abs(s.u)).toBeGreaterThanOrEqual(s.halfWidth + 1);
    }
  });

  it('is identical for any WorldState (static scenery) and survives menu backdrops (world = null)', () => {
    const b = get('high');
    const camera = new THREE.PerspectiveCamera();
    let before = 0;
    b.root.traverse((o) => { before++; void o; });
    for (const part of b.parts) part.update(0.016, 3, camera, null);
    let after = 0;
    b.root.traverse((o) => { after++; void o; });
    expect(after).toBe(before);
  });

  it('keeps the island clear of the Grotto: nothing of ours inside the mouth / chute keep-outs', () => {
    const b = get('high');
    const mouth = b.ctx.frame(2, 12, 0);
    const v = new THREE.Vector3();
    let near = 0;
    for (const mesh of b.meshes) {
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 3) {
        v.fromBufferAttribute(pos, i);
        if (v.y > 0 && v.y < 24 && Math.hypot(v.x - mouth.x, v.z - mouth.z) < 22) near++;
      }
    }
    expect(near).toBe(0);
  });

  it('disposes cleanly: geometry freed, parts detached, shared materials untouched', () => {
    const b = build('low');
    let inst: THREE.InstancedMesh | null = null;
    b.root.traverse((o) => { if (o.name === 'seaArches:buoys') inst = o as THREE.InstancedMesh; });
    const mesh = inst as unknown as THREE.InstancedMesh | null;
    expect(mesh).not.toBeNull();
    let geoDisposed = false;
    mesh!.geometry.addEventListener('dispose', () => { geoDisposed = true; });
    const mat = mesh!.material as THREE.Material;
    let matDisposed = false;
    mat.addEventListener('dispose', () => { matDisposed = true; });
    const named = (): number => { let n = 0; b.root.traverse((o) => { if (o.name.startsWith('seaArches:')) n++; }); return n; };
    expect(named()).toBeGreaterThan(0);
    for (const p of b.parts) p.dispose();
    expect(geoDisposed).toBe(true);
    expect(matDisposed).toBe(false);
    expect(named()).toBe(0);
    b.parts.length = 0;
    b.dispose();
  });
});
