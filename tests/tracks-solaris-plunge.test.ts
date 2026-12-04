/**
 * Solaris Cliffside Spillway Plunge and Cove Sprint (src/tracks/scenery/solaris/plunge*.ts): headless build on the
 * real layout with the runtime's own BuildContext and the flat material library. Checks triangle budgets per quality,
 * registrations (mist, waterfalls, lights, dynamic part), that the landmarks of the spec sector carry geometry, that
 * the masonry / boats / docks keep clear of every channel (|u| < halfWidth is water), both terrain states (a real drop
 * beside the canal gets the arcade and the spill ribbons), determinism and clean disposal.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { QualityPreset } from '../src/core/types';
import { createTrackSample } from '../src/core/types';
import { SOLARIS_LANDMARKS, SOLARIS_SECTORS } from '../src/tracks/layouts/solaris';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext, type RuntimeParts } from '../src/tracks/scenery/runtime/context';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildPlunge } from '../src/tracks/scenery/solaris/plunge';
import { findDrops } from '../src/tracks/scenery/solaris/plungeSteps';

// each build runs the full generic terrain pass (seconds on a loaded machine)
vi.setConfig({ testTimeout: 120_000 });

interface Built {
  rt: RuntimeParts;
  spline: TrackSpline;
  lights: LightSource[];
  kitTris: number;
  dynamicTris: number;
  kitMeshes: THREE.Mesh[];
  root: THREE.Group;
  dispose(): void;
}

const camera = new THREE.PerspectiveCamera();

function triCount(g: THREE.BufferGeometry, instances = 1): number {
  return ((g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3) * instances;
}

function build(quality: QualityPreset, withTerrain: boolean): Built {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (s: LightSource) => { lights.push(s); return rt.lights.add(s); } } };
  const detached = new THREE.Group();
  if (withTerrain) {
    buildChannelTerrain(ctx);
    rt.kit.flush(detached); // terrain stays out of our counts and our geometry checks
  }
  buildPlunge(ctx);
  const kitGroup = new THREE.Group();
  const stats = rt.kit.flush(kitGroup);
  const kitMeshes: THREE.Mesh[] = [];
  kitGroup.traverse((o) => { if ((o as THREE.Mesh).isMesh) kitMeshes.push(o as THREE.Mesh); });
  rt.root.add(kitGroup);
  let dynamicTris = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.name.startsWith('kit:')) return;
    dynamicTris += triCount(m.geometry, (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  return {
    rt, spline, lights, kitTris: stats.triangles, dynamicTris, kitMeshes, root: rt.root,
    dispose() {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      detached.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      for (const m of kitMeshes) m.geometry.dispose();
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

const built = new Map<string, Built>();
function get(q: QualityPreset, terrain: boolean): Built {
  const key = `${q}:${terrain}`;
  let b = built.get(key);
  if (!b) { b = build(q, terrain); built.set(key, b); }
  return b;
}

/**
 * Ultra ceiling. Raised from 70k for the art pass: the plunge cheeks (maquis blanket, fractured limestone, trees and
 * shrubs on the terraces, about 10k) stop the 45 m walls reading as flat horizontal stripes.
 */
const ULTRA_LIMIT = 78000;

describe('solaris plunge: budgets and registrations', () => {
  it('stays within 78k triangles at ultra and well below that at medium (real terrain, with the aqueduct drop)', () => {
    const u = get('ultra', true);
    const m = get('medium', true);
    const ultra = u.kitTris + u.dynamicTris;
    const medium = m.kitTris + m.dynamicTris;
    expect(ultra).toBeGreaterThan(15000);
    expect(ultra).toBeLessThanOrEqual(ULTRA_LIMIT);
    expect(medium).toBeLessThan(ultra * 0.8);
    expect(medium).toBeLessThanOrEqual(50000);
  });

  it('the real terrain gives the canal a drop: arcade, parapet and spill ribbons are built', () => {
    const b = get('ultra', true);
    expect(b.root.getObjectByName('plunge:water')).toBeTruthy();
    // one waterfall source per spill ribbon on top of the plunge steps and the pool
    expect(b.rt.waterfalls.length).toBeGreaterThanOrEqual(14);
    expect(b.kitTris).toBeGreaterThan(40000);
    expect(b.kitTris + b.dynamicTris).toBeLessThanOrEqual(ULTRA_LIMIT);
  });

  it('also stays within budget when there is no terrain at all (everything reads as a drop)', () => {
    const drop = get('ultra', false);
    const total = drop.kitTris + drop.dynamicTris;
    expect(total).toBeLessThanOrEqual(ULTRA_LIMIT);
    expect(drop.root.getObjectByName('plunge:water')).toBeTruthy();
    // arcade + parapet add a lot of masonry on top of the wall skins
    expect(drop.kitTris).toBeGreaterThan(get('ultra', true).kitTris * 0.5);
  });

  it('registers mist volumes, waterfall ambience, lights and one dynamic part', () => {
    const b = get('ultra', true);
    // the sector's own part, plus the disposer of the course paint set the cheek planting draws from
    expect(b.rt.dynamics.length).toBe(2);
    expect(b.rt.mist.length).toBeGreaterThanOrEqual(10);
    for (const v of b.rt.mist) {
      expect(v.radius).toBeGreaterThan(0);
      expect(v.height).toBeGreaterThan(0);
      expect(v.density).toBeGreaterThan(0);
      expect(v.density).toBeLessThanOrEqual(1);
    }
    expect(b.rt.waterfalls.length).toBeGreaterThanOrEqual(5);
    for (const w of b.rt.waterfalls) expect(w.kind).toBe('waterfall');
    expect(b.lights.length).toBeGreaterThanOrEqual(5);
    // the very large cauldron volume
    expect(b.rt.mist.some((v) => v.radius >= 55 && v.height >= 30)).toBe(true);
  });

  it('uses few kit meshes (static draw calls) and a handful of animated families', () => {
    const b = get('ultra', true);
    expect(b.kitMeshes.length).toBeLessThanOrEqual(44);
    const dyn: string[] = [];
    b.root.traverse((o) => { if (o.name.startsWith('plunge:')) dyn.push(o.name); });
    for (const n of ['plunge:water', 'plunge:foam', 'plunge:cauldron', 'plunge:mist', 'plunge:crowd', 'plunge:screens']) {
      expect(dyn).toContain(n);
    }
    expect(dyn.length).toBeLessThanOrEqual(16);
  });

  it('is deterministic', () => {
    const a = build('high', true);
    const b = build('high', true);
    expect(a.kitTris).toBe(b.kitTris);
    expect(a.dynamicTris).toBe(b.dynamicTris);
    expect(a.rt.mist.length).toBe(b.rt.mist.length);
    a.dispose();
    b.dispose();
  });
});

describe('solaris plunge: landmarks of the spec sector carry geometry', () => {
  const names = ['canalRun', 'brokenParapet', 'plungeCrest', 'plungeSteps', 'plungePool', 'coveSprint', 'yachtRow', 'finishGantry'] as const;
  for (const name of names) {
    it(`${name} has masonry / props within 90 m`, () => {
      const b = get('ultra', true);
      const lm = SOLARIS_LANDMARKS[name]!;
      const f = b.rt.ctx.frame(lm.branch, lm.s, lm.u ?? 0, lm.h ?? 0);
      let n = 0;
      for (const m of b.kitMeshes) {
        const pos = m.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i += 3) {
          if (Math.hypot(pos.getX(i) - f.x, pos.getZ(i) - f.z) < 90) n++;
        }
      }
      expect(n).toBeGreaterThan(60);
    });
  }

  it('the spec sectors of the layout cover the module range', () => {
    expect(SOLARIS_SECTORS.stoneCanal.s0).toBe(3150);
    expect(SOLARIS_SECTORS.steppedPlunge.s0).toBe(3563);
    expect(SOLARIS_SECTORS.plungePoolAndCove.s1).toBeGreaterThan(4100);
  });

  it('finds the five 9 m steps of the plunge from the spline profile', () => {
    const b = get('ultra', true);
    const drops = findDrops(b.rt.ctx);
    expect(drops.length).toBe(5);
    for (const d of drops) expect(d.yTop - d.yBot).toBeGreaterThan(8);
    expect(drops[0]!.yTop).toBeGreaterThan(44);
    expect(drops[4]!.yBot).toBeLessThan(1);
  });
});

describe('solaris plunge: clearance from every channel', () => {
  for (const terrain of [true, false]) {
    it(`no masonry, boat or dock pokes into the water lanes (${terrain ? 'terrain' : 'drop'} state)`, () => {
      const b = get('ultra', terrain);
      const out = createTrackSample();
      let checked = 0;
      let worst = 0;
      const bad: string[] = [];
      for (const m of b.kitMeshes) {
        m.updateMatrixWorld(true);
        const pos = m.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i += 7) {
          const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
          b.spline.project(x, y, z, null, out);
          if (out.branch !== 0) continue; // the other branches sit far from this sector
          const hw = out.halfWidth;
          if (Math.abs(out.u) > hw + 3 || out.mainS < 3140) continue;
          const dyWater = y - out.y;
          // anything between 0.4 m under the surface and 6 m above it must stay out of |u| < halfWidth (a 0.3 m trim allowance on the walls)
          if (dyWater > -0.4 && dyWater < 6) {
            checked++;
            const inside = hw - Math.abs(out.u);
            if (inside > worst) worst = inside;
            if (inside > 0.3 && bad.length < 6) bad.push(`s=${out.mainS.toFixed(0)} u=${out.u.toFixed(1)} hw=${hw.toFixed(1)} dy=${dyWater.toFixed(1)}`);
          }
        }
      }
      expect(checked).toBeGreaterThan(50);
      expect(bad).toEqual([]);
      expect(worst).toBeLessThanOrEqual(0.3);
    });
  }

  it('keeps 6 m of clearance over the water under the footbridge', () => {
    const b = get('ultra', true);
    const out = createTrackSample();
    let low = Infinity;
    for (const m of b.kitMeshes) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        const f = b.rt.ctx.frame(0, 3212, 0);
        if (Math.hypot(x - f.x, z - f.z) > 6) continue;
        b.spline.project(x, y, z, null, out);
        if (out.branch !== 0 || Math.abs(out.u) > out.halfWidth - 1) continue;
        if (y - out.y > 0) low = Math.min(low, y - out.y);
      }
    }
    expect(low).toBeGreaterThanOrEqual(6);
  });
});

describe('solaris plunge: dynamic part, world states and disposal', () => {
  it('updates for null and every catastrophe phase without allocating or throwing', () => {
    const b = get('ultra', true);
    const part = b.rt.dynamics[b.rt.dynamics.length - 1]!; // the sector's part is registered last
    const world = {
      time: 0, mode: 'arcade' as const, leaderLap: 1, leaderMainS: 0,
      pickupReadyAt: new Float64Array(0), destroyed: new Uint8Array(0), hazardReadyAt: new Float64Array(0), gateOpen: new Float32Array(0),
      catastrophes: [{ id: 'barge-drop', phase: 0 as 0 | 1 | 2, triggeredAt: -1, impactAt: -1 }],
    };
    camera.position.set(41, 60, 560);
    for (const ph of [0, 1, 2] as const) {
      world.catastrophes[0]!.phase = ph;
      part.update(1 / 60, 10 + ph, camera, world);
      b.rt.fx.update(10 + ph, camera);
    }
    part.update(1 / 60, 12, camera, null);
    // near the plunge every animated family is visible, far away they are gated off
    const fam = b.root.getObjectByName('plunge:mist')!;
    expect(fam.visible).toBe(true);
    camera.position.set(9000, 60, 9000);
    part.update(1 / 60, 13, camera, null);
    expect(fam.visible).toBe(false);
    camera.position.set(41, 60, 560);
    part.update(1 / 60, 14, camera, null);
    expect(fam.visible).toBe(true);
  });

  it('disposes cleanly: every animated object is removed from the runtime group', () => {
    const b = build('medium', true);
    const names = (): string[] => {
      const n: string[] = [];
      b.root.traverse((o) => { if (o.name.startsWith('plunge:')) n.push(o.name); });
      return n;
    };
    expect(names().length).toBeGreaterThan(5);
    for (const p of b.rt.dynamics) p.dispose();
    expect(names()).toEqual([]);
    // dispose twice is harmless
    for (const p of b.rt.dynamics) p.dispose();
    b.rt.dynamics.length = 0;
    b.rt.kit.dispose();
    for (const m of b.kitMeshes) m.geometry.dispose();
    b.rt.fx.dispose();
  });
});
