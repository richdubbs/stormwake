/**
 * Solaris Start Bay (Marina Promenade, main s 0 - 420) scenery: builds the module headlessly with the runtime's own
 * `createBuildContext` on the real Solaris layout (after the generic terrain pass, like the runtime does) and checks the
 * triangle budget, the registered dynamic parts / lights, the yacht fleet (count, rocking, clearance), the crowd, the
 * villas (count, density profile, foundations reach the terrain), channel clearance of every static and animated
 * element, quality scaling, determinism and disposal.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { MaterialLibrary } from '../src/core/contracts';
import { createTrackCursor, createTrackSample, type QualityPreset } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { SOLARIS_LANDMARKS, SOLARIS_SECTORS } from '../src/tracks/layouts/solaris';
import { createBuildContext, type RuntimeParts } from '../src/tracks/scenery/runtime/context';
import { buildStartBay } from '../src/tracks/scenery/solaris/startBay';
import { startBayReport } from '../src/tracks/scenery/solaris/startBayCommon';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { TrackSpline } from '../src/tracks/TrackSpline';
import type { LightSource } from '../src/tracks/scenery/kit/types';

const layout = getTrackLayout('solaris');
const spline = new TrackSpline(layout.branches);
/** The harbor-mouth pylon obstacles, read from the live layout (the start bay dresses exactly these). */
const pylons = layout.obstacles.filter((o) => o.branch === 0 && o.kind === 'pylon' && Math.abs(o.s - 420) < 8);

interface Built {
  rt: RuntimeParts;
  materials: MaterialLibrary;
  lights: LightSource[];
  kit: THREE.Group;
  staticTris: number;
  dynamicTris: number;
  stats: { meshes: number };
  villas: typeof startBayReport.villas;
  spots: number;
}

const triCount = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3);

function build(quality: QualityPreset): Built {
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const add = rt.ctx.lights.add.bind(rt.ctx.lights);
  const ctx = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (s: LightSource) => { lights.push(s); return add(s); } } };
  buildChannelTerrain(rt.ctx);
  const terrainGroup = new THREE.Group();
  rt.kit.flush(terrainGroup);
  buildStartBay(ctx);
  const kit = new THREE.Group();
  const stats = rt.kit.flush(kit);
  rt.root.add(kit);
  let dyn = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || kit.children.includes(m)) return;
    dyn += triCount(m.geometry) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  return {
    rt, materials, lights, kit, staticTris: stats.triangles, dynamicTris: dyn, stats,
    villas: [...startBayReport.villas], spots: startBayReport.spots,
  };
}

const updateAll = (b: Built, time: number): void => {
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(0, 10, -100);
  for (const p of b.rt.dynamics) p.update(1 / 60, time, cam, null);
  b.rt.fx.update(time, cam);
};

function* vertices(group: THREE.Object3D, stride: number): Generator<[number, number, number]> {
  group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let n = 0;
  const meshes: THREE.Mesh[] = [];
  group.traverse((o) => { if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.getAttribute('position')) meshes.push(o as THREE.Mesh); });
  for (const m of meshes) {
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      if ((n++ % stride) !== 0) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      yield [v.x, v.y, v.z];
    }
  }
}

let ultra: Built;
let medium: Built;
const sample = createTrackSample();

beforeAll(() => {
  ultra = build('ultra');
  medium = build('medium');
}, 120000);

afterAll(() => {
  for (const b of [ultra, medium]) {
    if (!b) continue;
    for (const p of b.rt.dynamics) p.dispose();
    b.rt.kit.dispose();
    b.rt.fx.dispose();
    b.materials.dispose();
  }
});

describe('start bay: budget and registration', () => {
  // Limits raised from 60k / 36k by the Solaris art pass: the bay's flat white terraces and bare sand spit became a
  // modelled village (tinted houses, broken stone walls, rock outcrops, trees, a quayside town and the draped scrub),
  // which is what the course-select backdrop shows. The course's own totals are held by tracks-budget.
  it('stays within 120k triangles at ultra and about 70k at medium', () => {
    const u = ultra.staticTris + ultra.dynamicTris;
    const m = medium.staticTris + medium.dynamicTris;
    expect(u).toBeGreaterThan(20000);
    expect(u).toBeLessThanOrEqual(120000);
    expect(m).toBeLessThanOrEqual(72000);
    expect(m).toBeLessThan(u * 0.75);
  });

  it('uses few draw calls: one static mesh per material plus the animated families', () => {
    // counted per material: this headless flush has no partition, so it keeps one mesh per palette entry of the course's
    // painted material; the runtime's partitioned flush merges those into the material's own chunks
    const materials = new Set(ultra.kit.children.map((c) => (c as THREE.Mesh).material));
    expect(materials.size).toBeLessThanOrEqual(24);
    let dynMeshes = 0;
    ultra.rt.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !ultra.kit.children.includes(o)) dynMeshes++; });
    expect(dynMeshes).toBeLessThanOrEqual(26);
  });

  it('registers dynamic parts, braziers with flame meshes and lights, and no mist or waterfalls', () => {
    expect(ultra.rt.dynamics.length).toBeGreaterThanOrEqual(4);
    const flames: THREE.Object3D[] = [];
    ultra.rt.root.traverse((o) => { if (o.name === 'fx:flame') flames.push(o); });
    expect(flames.length).toBeGreaterThanOrEqual(2);
    const pillarLights = ultra.lights.filter((l) => l.y > 38 && Math.abs(l.z + 420) < 6);
    expect(pillarLights.length).toBeGreaterThanOrEqual(2);
    for (const l of pillarLights) {
      expect(l.pulse).toBeTypeOf('function');
      expect(l.pulse!(1.3)).toBeGreaterThan(0.5);
    }
    expect(ultra.rt.mist.length).toBe(0);
    expect(ultra.rt.waterfalls.length).toBe(0);
  });

  it('every sector landmark of the start bay lies inside its sector range', () => {
    for (const k of ['startGantry', 'marinaDocks', 'villaCliffs', 'harborMouthPillars']) {
      const lm = SOLARIS_LANDMARKS[k]!;
      expect(lm.s).toBeGreaterThanOrEqual(SOLARIS_SECTORS.startBay.s0);
      expect(lm.s).toBeLessThanOrEqual(SOLARIS_SECTORS.startBay.s1);
    }
  });
});

describe('start bay: yachts', () => {
  const yachtMeshes = (b: Built): THREE.InstancedMesh[] => {
    const out: THREE.InstancedMesh[] = [];
    b.rt.root.traverse((o) => { if (o.name.startsWith('startBay:yacht') && (o as THREE.InstancedMesh).isInstancedMesh) out.push(o as THREE.InstancedMesh); });
    return out;
  };

  it('anchors 6-10 yachts of at least two distinct designs', () => {
    const hulls = yachtMeshes(ultra).filter((m) => m.userData['part'] === 'hull');
    const total = hulls.reduce((a, m) => a + m.count, 0);
    expect(hulls.length).toBeGreaterThanOrEqual(2);
    expect(total).toBeGreaterThanOrEqual(6);
    expect(total).toBeLessThanOrEqual(10);
    const dens = yachtMeshes(medium).filter((m) => m.userData['part'] === 'hull').reduce((a, m) => a + m.count, 0);
    expect(dens).toBeGreaterThanOrEqual(5);
  });

  it('rocks: roll / pitch / heave change with time, differ per yacht, and stay finite and small', () => {
    const hull = yachtMeshes(ultra).find((m) => m.userData['part'] === 'hull' && m.count >= 2)!;
    const snap = (t: number): THREE.Matrix4[] => {
      updateAll(ultra, t);
      const out: THREE.Matrix4[] = [];
      for (let i = 0; i < hull.count; i++) out.push(new THREE.Matrix4().fromArray(hull.instanceMatrix.array as unknown as number[], i * 16));
      return out;
    };
    const a = snap(0);
    const b = snap(2.3);
    const c = snap(4.7);
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const sc = new THREE.Vector3();
    let moved = 0;
    for (let i = 0; i < a.length; i++) {
      for (const m of [a[i]!, b[i]!, c[i]!]) for (const e of m.elements) expect(Number.isFinite(e)).toBe(true);
      a[i]!.decompose(pos, q, sc);
      const y0 = pos.y;
      b[i]!.decompose(pos, q, sc);
      if (Math.abs(pos.y - y0) > 1e-3 || a[i]!.elements.some((e, k) => Math.abs(e - b[i]!.elements[k]!) > 1e-4)) moved++;
      const eul = new THREE.Euler().setFromQuaternion(q, 'YXZ');
      expect(Math.abs(eul.x)).toBeLessThan(0.08);
      expect(Math.abs(eul.z)).toBeLessThan(0.12);
      expect(Math.abs(pos.y)).toBeLessThan(0.6);
    }
    expect(moved).toBe(a.length);
    // different phase per yacht: the first two instances are not in lock-step
    const r0 = new THREE.Euler().setFromRotationMatrix(b[0]!, 'YXZ').z - new THREE.Euler().setFromRotationMatrix(a[0]!, 'YXZ').z;
    const r1 = new THREE.Euler().setFromRotationMatrix(b[1]!, 'YXZ').z - new THREE.Euler().setFromRotationMatrix(a[1]!, 'YXZ').z;
    expect(Math.abs(r0 - r1)).toBeGreaterThan(1e-4);
  });

  it('keeps every yacht outside the racing channel (|u| > halfWidth + 3 for every above-water vertex at any rocking phase)', () => {
    const cursor = createTrackCursor();
    const v = new THREE.Vector3();
    for (const t of [0, 1.7, 3.1]) {
      updateAll(ultra, t);
      for (const mesh of yachtMeshes(ultra)) {
        const pos = mesh.geometry.getAttribute('position');
        const m = new THREE.Matrix4();
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m);
          for (let k = 0; k < pos.count; k += 3) {
            v.fromBufferAttribute(pos, k);
            if (v.y < -0.3) continue; // the anchor chain and keel are under the surface
            v.applyMatrix4(m);
            spline.project(v.x, 0, v.z, cursor, sample);
            expect(Math.abs(sample.u)).toBeGreaterThan(sample.halfWidth + 3);
          }
        }
      }
    }
  });
});

describe('start bay: crowd, villas and channel clearance', () => {
  it('builds a crowd of several hundred spectators as one InstancedMesh with per-instance animation attributes', () => {
    const crowd = ultra.rt.root.getObjectByName('startBay:crowd') as THREE.InstancedMesh;
    expect(crowd.isInstancedMesh).toBe(true);
    expect(crowd.count).toBeGreaterThanOrEqual(240);
    expect(crowd.count).toBeLessThanOrEqual(500);
    expect(crowd.geometry.getAttribute('aMisc')).toBeDefined();
    expect(crowd.geometry.getAttribute('aShirt')).toBeDefined();
    const mc = (medium.rt.root.getObjectByName('startBay:crowd') as THREE.InstancedMesh).count;
    expect(mc).toBeLessThan(crowd.count * 0.7);
  });

  it('places 40-120 villas on the cliff, denser low than high, with foundations reaching the terrain', () => {
    const v = ultra.villas;
    expect(v.length).toBeGreaterThanOrEqual(40);
    expect(v.length).toBeLessThanOrEqual(120);
    const rows = Math.max(...v.map((x) => x.row));
    const low = v.filter((x) => x.row <= rows / 2).length;
    const high = v.length - low;
    expect(low).toBeGreaterThan(high);
    expect(high).toBeGreaterThan(0);
    for (const x of v) {
      expect(x.baseY).toBeLessThanOrEqual(x.groundMin - 0.5); // foundation goes below the lowest ground under it
      expect(x.floorY - x.groundMin).toBeLessThan(10.5); // never on stilts
      expect(x.groundMax - x.floorY).toBeLessThan(14); // never buried
      expect(x.k).toBeGreaterThan(spline.sampleAt(0, Math.max(0, Math.min(420, x.s)), 0, sample).halfWidth + 8); // clear of the channel
    }
    expect(medium.villas.length).toBeLessThan(v.length * 0.75);
    expect(medium.villas.length).toBeGreaterThan(v.length * 0.25);
  });

  it('keeps all low static geometry out of the racing channel (except the dressed pillar obstacles)', () => {
    const cursor = createTrackCursor();
    let checked = 0;
    for (const [x, y, z] of vertices(ultra.kit, 9)) {
      if (y > 26 || y < -3) continue;
      spline.project(x, y, z, cursor, sample);
      checked++;
      const nearPillar = pylons.some((p) => Math.abs(sample.mainS - p.s) < 10 && Math.abs(sample.u - p.u) < p.radius + 1.8);
      if (nearPillar) continue;
      expect(Math.abs(sample.u)).toBeGreaterThan(sample.halfWidth - 0.35);
    }
    expect(checked).toBeGreaterThan(2000);
  });

  it('keeps the animated crowd, buoys and cloth outside the channel as well', () => {
    const cursor = createTrackCursor();
    const crowd = ultra.rt.root.getObjectByName('startBay:crowd') as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    for (let i = 0; i < crowd.count; i += 3) {
      crowd.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      spline.project(p.x, 0, p.z, cursor, sample);
      expect(Math.abs(sample.u)).toBeGreaterThan(sample.halfWidth + 1.5);
    }
    const buoys = ultra.rt.root.getObjectByName('startBay:buoys') as THREE.InstancedMesh;
    expect(buoys.count).toBeGreaterThan(10);
    for (let i = 0; i < buoys.count; i++) {
      buoys.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      spline.project(p.x, 0, p.z, cursor, sample);
      expect(Math.abs(sample.u)).toBeGreaterThan(sample.halfWidth + 1.2);
    }
  });

  it('buoys bob on the swell (matrices change with time, y stays near the surface)', () => {
    const buoys = ultra.rt.root.getObjectByName('startBay:buoys') as THREE.InstancedMesh;
    const y = (t: number): number => { updateAll(ultra, t); return new THREE.Matrix4().fromArray(buoys.instanceMatrix.array as unknown as number[], 0).elements[13]!; };
    const y0 = y(0.5);
    const y1 = y(1.4);
    expect(Math.abs(y1 - y0)).toBeGreaterThan(1e-3);
    expect(Math.abs(y1)).toBeLessThan(0.5);
  });

  it('dresses the live pylon obstacles: two of them, and the carving stays inside their collision radius at boat height', () => {
    expect(pylons.length).toBe(2);
    const axes = pylons.map((p) => { const f = spline.sampleAt(0, p.s, p.u, createTrackSample()); return { x: f.cx + f.rx * p.u, z: f.cz + f.rz * p.u, r: p.radius }; });
    let near = 0;
    for (const [x, y, z] of vertices(ultra.kit, 1)) {
      if (y < 3 || y > 32 || z > -405 || z < -435) continue;
      for (const a of axes) {
        const d = Math.hypot(x - a.x, z - a.z);
        if (d > a.r + 3) continue;
        near++;
        expect(d).toBeLessThanOrEqual(y < 8 ? a.r + 0.02 : a.r * 1.12); // the shaft may swell slightly higher up, above any hull
      }
    }
    expect(near).toBeGreaterThan(200);
  });

  it('has no hovering parts at the harbor mouth: nothing sits in the air between the pillars, ruins rest on the mole decks', () => {
    // everything between the pillar faces (|u| inside the pillars) and above the water must be absent
    const inner = Math.min(...pylons.map((p) => Math.abs(p.u) - p.radius)) - 1;
    const cursor = createTrackCursor();
    let onDeck = 0;
    for (const [x, y, z] of vertices(ultra.kit, 1)) {
      if (Math.abs(x) > 70 || z > -380 || z < -440 || y < 1) continue; // cheap box filter before projecting
      spline.project(x, y, z, cursor, sample);
      if (Math.abs(sample.mainS - 420) < 14 && Math.abs(sample.u) < inner) expect(y).toBeLessThan(0.5); // nothing over the channel
      // marble ruins lie on the decks of the moles (deck y 3.4 .. ~7 for blocks and the toppled drum)
      if (Math.abs(sample.u) > inner + 2 && y > 3.3 && y < 8 && Math.abs(sample.mainS - 395) < 15) onDeck++;
    }
    expect(onDeck).toBeGreaterThan(300);
  });

  it('keeps the brazier flames in explicit part bounds so the draw governor never drops them', () => {
    const withBounds = ultra.rt.dynamics.filter((p) => p.bounds && p.bounds.objects.some((o) => o.name === 'fx:flame'));
    expect(withBounds.length).toBe(1);
    expect(withBounds[0]!.bounds!.objects.length).toBe(2);
  });
});

describe('start bay: explicit part bounds (never governed away by the budget pass)', () => {
  it('gives the yachts, crowd and marina dressing PartBounds with generous cull distances', () => {
    const named = (n: string): THREE.Object3D => ultra.rt.root.getObjectByName(n)!;
    const owner = (o: THREE.Object3D): { cullDist?: number; radius: number } | undefined => ultra.rt.dynamics.find((p) => p.bounds?.objects.includes(o))?.bounds;
    const crowd = owner(named('startBay:crowd'));
    expect(crowd?.cullDist).toBeGreaterThanOrEqual(400);
    const buoys = owner(named('startBay:buoys'));
    expect(buoys?.cullDist).toBeGreaterThanOrEqual(500);
    expect(owner(named('startBay:cloth'))).toBe(buoys);
    const yachts: THREE.Object3D[] = [];
    ultra.rt.root.traverse((o) => { if (o.name.startsWith('startBay:yacht')) yachts.push(o); });
    expect(yachts.length).toBeGreaterThanOrEqual(10);
    for (const y of yachts) expect(owner(y)?.cullDist).toBeGreaterThanOrEqual(900);
  });
});

describe('start bay: determinism and disposal', () => {
  it('is deterministic for a given quality', () => {
    const again = build('ultra');
    expect(again.staticTris).toBe(ultra.staticTris);
    expect(again.dynamicTris).toBe(ultra.dynamicTris);
    expect(again.villas.length).toBe(ultra.villas.length);
    for (const p of again.rt.dynamics) p.dispose();
    again.rt.kit.dispose();
    again.rt.fx.dispose();
    again.materials.dispose();
  }, 90000);

  it('disposes cleanly: every animated object leaves the scene and no startBay mesh remains', () => {
    const b = build('high');
    const named = (): number => { let n = 0; b.rt.root.traverse((o) => { if (o.name.startsWith('startBay:') || o.name === 'fx:flame') n++; }); return n; };
    expect(named()).toBeGreaterThan(10);
    const geos: THREE.BufferGeometry[] = [];
    b.rt.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && o.name.startsWith('startBay:') && o.name !== 'startBay:cloth') geos.push(m.geometry); });
    let disposed = 0;
    for (const g of geos) g.addEventListener('dispose', () => { disposed++; });
    for (const p of b.rt.dynamics) p.dispose();
    for (const p of b.rt.dynamics) p.dispose(); // idempotent
    expect(named()).toBe(0);
    expect(disposed).toBe(geos.length);
    b.rt.kit.dispose();
    b.rt.fx.dispose();
    b.materials.dispose();
  }, 90000);
});
