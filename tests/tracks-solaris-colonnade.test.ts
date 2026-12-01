/**
 * Solaris sector 1 (the Sunken Colonnade): headless build on the real layout with the runtime's own build context.
 * Checks the triangle budget (ultra / medium), registered lights / flames / dynamic parts, and above all the physics-vs-visual
 * rule (no decor collides): geometry inside a racing channel stays >= 1.5 m under the water or >= 10 m above it, the layout
 * obstacles excepted (they are not part of this module). Also determinism, fish culling and clean disposal.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { QualityPreset } from '../src/core/types';
import { createTrackSample } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { SOLARIS_LANDMARKS, SOLARIS_SECTORS } from '../src/tracks/layouts/solaris';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { COLONNADE_ARCHES, buildColonnade, createShared } from '../src/tracks/scenery/solaris/colonnade';
import { WET_COURSE_M, buildArch } from '../src/tracks/scenery/solaris/colonnadeArches';
import { solarisModules } from '../src/tracks/scenery/solaris';
import type { LightSource } from '../src/tracks/scenery/kit/types';

interface Built {
  spline: TrackSpline;
  group: THREE.Group;
  /** Static kit meshes of this module only. */
  kitTris: number;
  instancedTris: number;
  meshes: number;
  lights: LightSource[];
  flames: THREE.Object3D[];
  instanced: THREE.InstancedMesh[];
  cloth: THREE.Mesh[];
  dynamicCount: number;
  update: (camera: THREE.Camera) => void;
  dispose: () => void;
  rootChildren: () => number;
}

function build(quality: QualityPreset): Built {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (s: LightSource) => { lights.push(s); return rt.lights.add(s); } } };
  buildChannelTerrain(rt.ctx); // ground sampler for the module (generic terrain), flushed away from the module's meshes
  rt.kit.flush(new THREE.Group());
  const before = new Set<THREE.Object3D>();
  rt.root.traverse((o) => before.add(o));
  buildColonnade(ctx);
  const group = new THREE.Group();
  const stats = rt.kit.flush(group);
  const flames: THREE.Object3D[] = [];
  const instanced: THREE.InstancedMesh[] = [];
  const cloth: THREE.Mesh[] = [];
  let instancedTris = 0;
  rt.root.traverse((o) => {
    if (before.has(o)) return;
    if (o.name === 'fx:flame') flames.push(o);
    if (o.name === 'fx:cloth') cloth.push(o as THREE.Mesh);
    const im = o as THREE.InstancedMesh;
    if (im.isInstancedMesh) {
      instanced.push(im);
      instancedTris += im.count * ((im.geometry.getIndex()?.count ?? 0) / 3);
    }
  });
  const camera = new THREE.PerspectiveCamera();
  return {
    spline, group, kitTris: stats.triangles, instancedTris, meshes: stats.meshes, lights, flames, instanced, cloth,
    dynamicCount: rt.dynamics.length,
    update: (cam) => { for (const p of rt.dynamics) p.update(1 / 60, 10, cam, null); },
    rootChildren: () => { let n = 0; rt.root.traverse((o) => { if (!before.has(o) && o !== rt.root) n++; }); return n; },
    dispose: () => {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      group.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.kit.dispose();
      rt.fx.dispose();
      materials.dispose();
      void camera;
    },
  };
}

/** Independent channel model: dense centre-line samples of branches 0 and 1 (not the module's own field). */
interface Sample { x: number; z: number; hw: number; cy: number; bt: number; rx: number; rz: number }

function channelSamples(spline: TrackSpline): Sample[] {
  const out: Sample[] = [];
  const q = createTrackSample();
  for (const [b, s0, s1] of [[0, 380, 1330], [1, 0, spline.branchInfo(1).length]] as const) {
    for (let s = s0; s <= s1; s += 2) {
      spline.sampleAt(b, s, 0, q);
      out.push({ x: q.cx, z: q.cz, hw: q.halfWidth, cy: q.cy, bt: q.bankTan, rx: q.rx, rz: q.rz });
    }
  }
  return out;
}

const CELL = 48;
const grids = new WeakMap<readonly Sample[], Map<string, Sample[]>>();

function gridOf(samples: readonly Sample[]): Map<string, Sample[]> {
  let g = grids.get(samples);
  if (!g) {
    g = new Map();
    for (const s of samples) {
      const key = `${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`;
      const list = g.get(key);
      if (list) list.push(s); else g.set(key, [s]);
    }
    grids.set(samples, g);
  }
  return g;
}

/** Water height at (x, z) when the point is inside a channel (|u| <= halfWidth), else null. */
function waterIfInside(samples: readonly Sample[], x: number, z: number): number | null {
  const g = gridOf(samples);
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  let best: Sample | null = null;
  let bd = Infinity;
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      const list = g.get(`${cx + i},${cz + j}`);
      if (!list) continue;
      for (const s of list) {
        const d = Math.hypot(x - s.x, z - s.z) - s.hw;
        if (d < bd) { bd = d; best = s; }
      }
    }
  }
  if (!best || bd > -0.03) return null;
  const u = (x - best.x) * best.rx + (z - best.z) * best.rz;
  return best.cy + Math.max(-best.hw, Math.min(best.hw, u)) * best.bt;
}

const ULTRA = build('ultra');

describe('Sunken Colonnade (solaris sector 1)', () => {
  it('stays inside the triangle budget at ultra and thins out at medium', { timeout: 120000 }, () => {
    const total = ULTRA.kitTris + ULTRA.instancedTris;
    expect(total).toBeGreaterThan(20000);
    expect(total).toBeLessThanOrEqual(60000);
    const med = build('medium');
    const medTotal = med.kitTris + med.instancedTris;
    expect(medTotal).toBeLessThan(total * 0.8);
    expect(medTotal).toBeLessThanOrEqual(42000);
    med.dispose();
    // eslint-disable-next-line no-console
    console.log(`[tracks-solaris-colonnade] triangles ultra ${total} (kit ${ULTRA.kitTris} + instanced ${ULTRA.instancedTris}), medium ${medTotal}; draws: ${ULTRA.meshes} kit + ${ULTRA.instanced.length} instanced + ${ULTRA.flames.length} flames + ${ULTRA.cloth.length} cloth; lights ${ULTRA.lights.length}`);
  });

  it('uses few draw calls and registers lights, flames, cloth and its dynamic part', { timeout: 60000 }, () => {
    expect(ULTRA.meshes).toBeLessThanOrEqual(26);
    expect(ULTRA.dynamicCount).toBe(1);
    expect(ULTRA.lights.length).toBeGreaterThanOrEqual(8);
    for (const l of ULTRA.lights) {
      expect(typeof l.pulse === 'function' || l.pulse === undefined).toBe(true);
      expect(l.distance).toBeGreaterThan(5);
      expect(l.intensity).toBeGreaterThan(50);
    }
    expect(ULTRA.flames.length).toBeGreaterThanOrEqual(5);
    expect(ULTRA.cloth.length).toBeGreaterThanOrEqual(1);
    expect(ULTRA.instanced.length).toBeGreaterThanOrEqual(2); // kelp / seagrass and fish
  });

  it('builds 5-9 archways over the banked S whose spans keep >= 10 m of clearance over the water', { timeout: 60000 }, () => {
    expect(COLONNADE_ARCHES.length).toBeGreaterThanOrEqual(5);
    expect(COLONNADE_ARCHES.length).toBeLessThanOrEqual(9);
    const samples = channelSamples(ULTRA.spline);
    const clusters = new Set<number>();
    ULTRA.group.updateMatrixWorld(true);
    const spans = SOLARIS_SECTORS.sunkenColonnade;
    const q = createTrackSample();
    ULTRA.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 3) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        const w = waterIfInside(samples, x, z);
        if (w === null || y < w + 12) continue;
        ULTRA.spline.project(x, y, z, null, q);
        if (q.branch === 0 && q.mainS >= spans.s0 && q.mainS <= spans.s1) clusters.add(Math.round(q.mainS / 40));
      }
    });
    expect(clusters.size).toBeGreaterThanOrEqual(5);
    // the three grand archways of the landmark sit at the obstacle columns' s values
    expect(SOLARIS_LANDMARKS['templeArches']!.s).toBe(600);
    for (const s of [480, 600, 720]) expect(COLONNADE_ARCHES.some((a) => a.s === s && a.variant === 'intact')).toBe(true);
  });

  it('keeps decor out of the racing channels: inside a channel everything is >= 1.5 m under the water or >= 10 m above it', { timeout: 60000 }, () => {
    const samples = channelSamples(ULTRA.spline);
    let checked = 0;
    let inside = 0;
    const bad: string[] = [];
    ULTRA.group.updateMatrixWorld(true);
    ULTRA.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        checked++;
        const w = waterIfInside(samples, x, z);
        if (w === null) continue;
        inside++;
        if (y > w - 1.5 + 0.02 && y < w + 10 - 0.02 && bad.length < 12) bad.push(`(${x.toFixed(1)}, ${y.toFixed(2)}, ${z.toFixed(1)}) water ${w.toFixed(2)}`);
      }
    });
    expect(checked).toBeGreaterThan(10000);
    expect(inside).toBeGreaterThan(100); // there IS decor on the channel floors
    expect(bad, bad.join('\n')).toEqual([]);
    // kelp / seagrass blades: tops stay 1.5 m under the water; fish schools stay 2.4 m under it
    const m4 = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const q = new THREE.Quaternion();
    let blades = 0;
    for (const im of ULTRA.instanced) {
      if (im.name === 'colonnade:kelp') {
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, m4);
          m4.decompose(p, q, s);
          const w = waterIfInside(samples, p.x, p.z);
          blades++;
          if (w !== null) expect(p.y + s.y + 0.05, `kelp at ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBeLessThanOrEqual(w - 1.5 + 0.01);
        }
      } else if (im.name === 'colonnade:fish') {
        const a = im.geometry.getAttribute('aA') as THREE.InstancedBufferAttribute;
        for (let i = 0; i < im.count; i++) {
          const w = waterIfInside(samples, a.getX(i), a.getZ(i));
          expect(w, 'fish school inside a channel').not.toBeNull();
          expect(a.getY(i) + 0.25 + 0.3, 'fish depth').toBeLessThanOrEqual(w! - 1.5);
        }
      }
    }
    expect(blades).toBeGreaterThan(100);
    // pennants (cloth) hang >= 10 m over the lane; flames burn only outside the channels
    for (const c of ULTRA.cloth) {
      const pos = c.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const w = waterIfInside(samples, pos.getX(i), pos.getZ(i));
        if (w !== null) expect(pos.getY(i)).toBeGreaterThanOrEqual(w + 10 - 0.05);
      }
    }
    for (const f of ULTRA.flames) expect(waterIfInside(samples, f.position.x, f.position.z)).toBeNull();
  });

  it('carries a fallen colonnade shaft across the Inner Temple Run, 8+ m over the water, with piers on both banks', { timeout: 60000 }, () => {
    const samples = channelSamples(ULTRA.spline);
    const q = createTrackSample();
    let shaft = 0;
    let bankHigh = 0;
    ULTRA.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        ULTRA.spline.project(x, y, z, null, q);
        if (q.branch !== 1 || q.s < 330 || q.s > 372) continue;
        const w = waterIfInside(samples, x, z);
        if (w !== null && y >= w + 11 && y <= w + 22) shaft++;
        if (w === null && Math.abs(q.u) > q.halfWidth && y > q.y + 8) bankHigh++;
      }
    });
    expect(shaft, 'vertices of the bridging shaft over the lane').toBeGreaterThan(20);
    expect(bankHigh, 'pier tops on the banks').toBeGreaterThan(30);
  });

  it('places the submerged emissive coals and braziers under the keel (lights on the channel floor)', { timeout: 60000 }, () => {
    const samples = channelSamples(ULTRA.spline);
    const under = ULTRA.lights.filter((l) => {
      const w = waterIfInside(samples, l.x, l.z);
      return w !== null && l.y < w - 1;
    });
    expect(under.length).toBeGreaterThanOrEqual(3);
    for (const l of ULTRA.lights) expect(String(l.color).length).toBeGreaterThan(3);
  });

  it('is deterministic and builds in every quality', { timeout: 120000 }, () => {
    const again = build('ultra');
    expect(again.kitTris).toBe(ULTRA.kitTris);
    expect(again.instancedTris).toBe(ULTRA.instancedTris);
    again.dispose();
    for (const q of ['high', 'low'] as const) {
      const b = build(q);
      expect(b.kitTris + b.instancedTris).toBeGreaterThan(5000);
      expect(b.kitTris + b.instancedTris).toBeLessThanOrEqual(60000);
      b.dispose();
    }
  });

  it('lights the drowned ruins with caustics: every lit vertex under water in a channel knows the local water height', { timeout: 60000 }, () => {
    // Only the terrain materials have caustics and the wet look, and they read both from the aWaterY attribute.
    const samples = channelSamples(ULTRA.spline);
    let drowned = 0;
    const dry = new Map<string, number>();
    let worst = 0;
    ULTRA.group.updateMatrixWorld(true);
    ULTRA.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.name.startsWith('kit:emissive')) return; // glowing coals are light sources, not lit stone
      const pos = m.geometry.getAttribute('position');
      const wy = m.geometry.getAttribute('aWaterY');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        const w = waterIfInside(samples, x, z);
        if (w === null || y > w - 1.48) continue;
        drowned++;
        // a metre or more under its own water plane: fully submerged for the shader, caustics at full strength
        if (!wy || wy.getX(i) < y + 1) dry.set(m.name, (dry.get(m.name) ?? 0) + 1);
        else worst = Math.max(worst, Math.abs(wy.getX(i) - w));
      }
    });
    expect(drowned).toBeGreaterThan(3000);
    expect([...dry], 'drowned vertices without caustics, per mesh').toEqual([]);
    expect(worst, 'water height error (one value per piece, on a banked and climbing channel)').toBeLessThan(1.5);
  });

  it('gives the arch feet that stand through the waterline the wet material, at the water height of their own side', { timeout: 60000 }, () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const materials = createFlatMaterialLibrary();
    const rt = createBuildContext({ layout, spline, materials, quality: 'ultra', bus: new EventBus() });
    const sh = createShared(rt.ctx);
    // bare arches without pier pads, so the feet meet the water: a complete one and a one-sided ruin with its stump
    const bare = { ...COLONNADE_ARCHES[2]!, columns: false, statues: null, ivy: false, pads: false, lanterns: false };
    const ruin = { ...COLONNADE_ARCHES[3]!, columns: false, statues: null, ivy: false, pads: false };
    const built = [buildArch(sh, bare, rt.ctx.rng('test:bare'), 1), buildArch(sh, ruin, rt.ctx.rng('test:ruin'), 2)];
    const group = new THREE.Group();
    rt.kit.flush(group);
    let feet = 0;
    for (const arch of built) {
      expect(arch.piers).toHaveLength(2);
      const q = spline.sampleAt(0, arch.spec.s, 0, createTrackSample());
      for (const pier of arch.piers) {
        const water = q.cy + pier.side * q.halfWidth * q.bankTan;
        let wet = 0;
        let dryLimestone = 0;
        let wetTop = -Infinity;
        let plainTop = -Infinity;
        group.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || !/:limestone:/.test(m.name)) return;
          const pos = m.geometry.getAttribute('position');
          const wy = m.geometry.getAttribute('aWaterY');
          for (let i = 0; i < pos.count; i++) {
            if (Math.hypot(pos.getX(i) - pier.x, pos.getZ(i) - pier.z) > pier.pw + arch.spec.depth) continue;
            if (wy && Math.abs(wy.getX(i) - water) < 0.01) wetTop = Math.max(wetTop, pos.getY(i));
            if (!wy) plainTop = Math.max(plainTop, pos.getY(i));
            if (pos.getY(i) > water + 0.5) continue;
            if (!wy) dryLimestone++;
            else if (Math.abs(wy.getX(i) - water) < 0.01) wet++;
          }
        });
        expect(wet, `wet foot of the ${arch.spec.variant} arch, side ${pier.side}`).toBeGreaterThan(0);
        expect(dryLimestone, `dry limestone below the waterline, ${arch.spec.variant} side ${pier.side}`).toBe(0);
        // the wet material weathers limestone like a cliff, so it stops just above the tide line
        expect(wetTop, `wet course, ${arch.spec.variant} side ${pier.side}`).toBeLessThan(water + WET_COURSE_M + 0.01);
        expect(plainTop, `dry stone above it, ${arch.spec.variant} side ${pier.side}`).toBeGreaterThan(water + 2);
        feet++;
      }
    }
    expect(feet).toBe(4);
    rt.kit.dispose();
    rt.fx.dispose();
    materials.dispose();
  });

  it('Out.submerged switches prop geometry to the terrain material only for the duration of the piece', () => {
    const layout = getTrackLayout('solaris');
    const materials = createFlatMaterialLibrary();
    const rt = createBuildContext({ layout, spline: new TrackSpline(layout.branches), materials, quality: 'high', bus: new EventBus() });
    const out = createShared(rt.ctx).out;
    const dry = out.surf('marble');
    out.submerged(3, () => {
      const wet = out.surf('marble');
      expect(wet).not.toBe(dry);
      expect(wet).toBe(out.terr('marble', 3));
      expect(wet.waterY).toBe(3);
      expect(out.surf('marble', false)).not.toBe(wet); // the shadow flag still picks its own builder
      out.submerged(5, () => expect(out.surf('marble').waterY).toBe(5));
      expect(out.surf('marble').waterY).toBe(3);
    });
    expect(out.surf('marble')).toBe(dry);
    expect(() => out.submerged(1, () => { throw new Error('builder failed'); })).toThrow('builder failed');
    expect(out.surf('marble')).toBe(dry);
    rt.kit.dispose();
    rt.fx.dispose();
    materials.dispose();
  });

  it('culls the fish by camera distance without allocating and disposes cleanly', () => {
    const fish = ULTRA.instanced.find((m) => m.name === 'colonnade:fish')!;
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 10, 0);
    ULTRA.update(cam);
    expect(fish.visible).toBe(false);
    cam.position.set(30, 6, -600);
    ULTRA.update(cam);
    expect(fish.visible).toBe(true);
    const n = ULTRA.rootChildren();
    expect(n).toBeGreaterThan(5);
    ULTRA.dispose();
    expect(ULTRA.rootChildren()).toBe(0);
    expect(solarisModules.includes(buildColonnade)).toBe(true);
  });
});
