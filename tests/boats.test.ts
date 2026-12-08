/**
 * Headless (Node, no canvas, no GPU) tests of the assembled craft visuals: budgets, anchors,
 * morph articulation, livery swapping, dispose, and the BoatController.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS, BOAT_BY_ID } from '../src/boats/boatCatalog';
import { createBoatVisual, type BoatVisual } from '../src/boats/BoatMeshBuilder';
import { BoatController } from '../src/boats/BoatController';
import { liveMaterialCount } from '../src/boats/materials/boatMaterials';
import { liveryTextureCount } from '../src/boats/materials/liveryPainter';
import { createBoatState } from '../src/core/state';
import { KT, MAX_FUEL } from '../src/core/types';
import type { BoatVisualFrame, IBoatVisual } from '../src/core/contracts';

const frame = (over: Partial<BoatVisualFrame> = {}): BoatVisualFrame => ({
  dt: 1 / 60, time: 1, morph: 0, overdrive: false, fuel01: 0.7, wetness: 0.3, steer: 0, throttle: 0.5,
  airborne: false, speed01: 0.5, ...over,
});

const budget = { rival: { draws: 5, tris: 18000 }, hero: { draws: 20, tris: 70000 } } as const;

describe('environment', () => {
  it('runs headless: no canvas / document available', () => {
    expect(typeof document).toBe('undefined');
    expect(typeof OffscreenCanvas).toBe('undefined');
  });
});

describe('craft visuals (all 10 craft, both detail levels)', () => {
  for (const spec of BOATS) {
    for (const detail of ['rival', 'hero'] as const) {
      describe(`${spec.id} / ${detail}`, () => {
        const v = createBoatVisual(spec, { livery: 0, detail });

        it('meets the draw-call and triangle budgets (worst case: every mesh visible)', () => {
          const s = v.maxStats();
          expect(s.drawCalls).toBeLessThanOrEqual(budget[detail].draws);
          expect(s.triangles).toBeLessThanOrEqual(budget[detail].tris);
          expect(s.triangles).toBeGreaterThan(1500);
        });

        it('matches spec length and beam (stowed rest pose)', () => {
          const size = v.build.bounds.getSize(new THREE.Vector3());
          expect(size.z).toBeGreaterThan(spec.length * 0.85);
          expect(size.z).toBeLessThan(spec.length * 1.18);
          expect(size.x).toBeGreaterThan(spec.beam * 0.85);
          expect(size.x).toBeLessThan(spec.beam * 1.15);
          // origin is the design waterline: the hull must reach below and above it
          expect(v.build.bounds.min.y).toBeLessThan(-0.05);
          expect(v.build.bounds.max.y).toBeGreaterThan(0.6);
        });

        it('exposes the required anchors in sensible places', () => {
          expect(v.nozzles.length).toBeGreaterThanOrEqual(1);
          for (const n of v.nozzles) {
            expect(Number.isFinite(n.position.x + n.position.y + n.position.z)).toBe(true);
            expect(n.position.z).toBeGreaterThan(0); // aft half
            expect(Math.abs(n.position.x)).toBeLessThan(spec.beam * 0.6);
          }
          expect(v.sternAnchor.position.z).toBeGreaterThan(spec.length * 0.3);
          expect(v.chineLeft.position.x).toBeLessThan(0);
          expect(v.chineRight.position.x).toBeGreaterThan(0);
          expect(v.chineRight.position.z).toBeLessThan(spec.length * 0.3);
          // bow camera: roughly 0.9 m above the foredeck, forward of amidships
          expect(v.cockpitAnchor.position.y).toBeGreaterThan(0.9);
          expect(v.cockpitAnchor.position.y).toBeLessThan(3.0);
          expect(v.cockpitAnchor.position.z).toBeLessThan(spec.length * 0.15);
          for (const o of [v.sternAnchor, v.chineLeft, v.chineRight, v.cockpitAnchor]) expect(o.parent).toBe(v.root);
        });

        it('has 6 to 10 independently rigged morph parts that all really move', () => {
          const rig = v.rig;
          expect(rig.morphPartCount).toBeGreaterThanOrEqual(6);
          expect(rig.morphPartCount).toBeLessThanOrEqual(10);
          expect(rig.parts.length).toBeLessThanOrEqual(16);
          for (const p of rig.parts) {
            if (!p.morphs) continue;
            expect(p.vertexCount, `${p.name} has geometry`).toBeGreaterThan(0);
            expect(p.maxDisplacement, `${p.name} travel`).toBeGreaterThan(0.12);
          }
          // staggered choreography: not every part shares the same window
          const windows = new Set(rig.parts.filter((p) => p.morphs).map((p) => `${p.t0.toFixed(2)}-${p.t1.toFixed(2)}`));
          expect(windows.size).toBeGreaterThanOrEqual(3);
        });

        it('morph drives the rig (spring overshoot to 1.12 included) and returns to rest', () => {
          const m = v.rig.matrices;
          v.update(frame({ morph: 0 }));
          const rest = v.rig.parts.map((_, i) => m[i].clone());
          v.update(frame({ morph: 1, overdrive: true }));
          let moved = 0;
          for (let i = 1; i < v.rig.parts.length; i++) if (!m[i].equals(rest[i])) moved++;
          expect(moved).toBeGreaterThanOrEqual(6);
          v.update(frame({ morph: 1.12, overdrive: true }));
          for (const mm of m) for (const e of mm.elements) expect(Number.isFinite(e)).toBe(true);
          v.update(frame({ morph: 0, overdrive: false }));
          for (let i = 1; i < v.rig.parts.length; i++) {
            if (v.rig.parts[i].spinAxis) continue; // spinners keep turning
            expect(m[i].equals(rest[i]), v.rig.parts[i].name).toBe(true);
          }
        });

        it('plumes show only in Overdrive and nozzle anchors follow their parts', () => {
          const v2 = createBoatVisual(spec, { livery: 0, detail });
          for (let i = 0; i < 40; i++) v2.update(frame({ morph: 0, overdrive: false, time: i / 60 }));
          expect(v2.meshByGroup.plume?.visible).toBe(false);
          const restPos = v2.nozzles.map((n) => n.position.clone());
          for (let i = 0; i < 40; i++) v2.update(frame({ morph: 1, overdrive: true, time: 1 + i / 60 }));
          expect(v2.meshByGroup.plume?.visible).toBe(true);
          expect(v2.stats().drawCalls).toBeLessThanOrEqual(budget[detail].draws);
          for (let i = 0; i < 80; i++) v2.update(frame({ morph: 0, overdrive: false, time: 2 + i / 60 }));
          expect(v2.meshByGroup.plume?.visible).toBe(false);
          v2.update(frame({ morph: 0, overdrive: false }));
          v2.nozzles.forEach((n, i) => expect(n.position.distanceTo(restPos[i])).toBeLessThan(1e-4));
          v2.dispose();
        });

        it('survives hostile frames without NaN', () => {
          for (const f of [
            frame({ morph: -3, fuel01: -1, wetness: 5, steer: 9, throttle: -1, speed01: 7 }),
            frame({ morph: 9, fuel01: 3, wetness: -1, steer: -9, throttle: 9, speed01: -1, dt: 0 }),
            frame({ morph: 0.5, dt: 10, time: 1e6 }),
          ]) {
            v.update(f);
            for (const mm of v.rig.matrices) for (const e of mm.elements) expect(Number.isFinite(e)).toBe(true);
            for (const n of v.nozzles) expect(Number.isFinite(n.position.x + n.position.y + n.position.z)).toBe(true);
          }
        });
      });
    }
  }
});

describe('liveries, determinism, dispose', () => {
  it('switches all three liveries and the champion gold livery (textures are swapped and released)', () => {
    const spec = BOAT_BY_ID.valkyrie;
    const texBefore = liveryTextureCount();
    const v = createBoatVisual(spec, { livery: 0, detail: 'rival' });
    for (let i = 0; i < 3; i++) {
      v.setLivery(i);
      expect(v.state.primary.getHexString()).toBe(new THREE.Color(spec.liveries[i].primary).getHexString());
      expect(v.state.glow.getHexString()).toBe(new THREE.Color(spec.liveries[i].glow).getHexString());
    }
    v.setLivery(0, true);
    expect(v.gold).toBe(true);
    expect(v.state.iridescence).toBe(1);
    expect(liveryTextureCount()).toBe(texBefore + 1); // only the current livery texture is held
    v.dispose();
    expect(liveryTextureCount()).toBe(texBefore);
  });

  it('is deterministic: two builds produce identical geometry', () => {
    for (const spec of [BOAT_BY_ID.trident, BOAT_BY_ID.kraken]) {
      const a = createBoatVisual(spec, { livery: 0, detail: 'rival' });
      const b = createBoatVisual(spec, { livery: 0, detail: 'rival' });
      for (const grp of ['paint', 'trim', 'emissive'] as const) {
        const pa = a.build.geometries[grp]?.getAttribute('position').array as Float32Array | undefined;
        const pb = b.build.geometries[grp]?.getAttribute('position').array as Float32Array | undefined;
        expect(pa?.length).toBe(pb?.length);
        if (pa && pb) expect(pa.every((x, i) => x === pb[i])).toBe(true);
      }
      a.dispose();
      b.dispose();
    }
  });

  it('dispose releases geometries, shared materials and livery textures (and is idempotent)', () => {
    const before = liveMaterialCount();
    const texBefore = liveryTextureCount();
    const vs: BoatVisual[] = [];
    for (const spec of BOATS.slice(0, 4)) vs.push(createBoatVisual(spec, { livery: 1, detail: 'rival' }));
    expect(liveMaterialCount()).toBeGreaterThan(before);
    let disposed = 0;
    for (const v of vs) for (const m of v.meshes) m.geometry.addEventListener('dispose', () => disposed++);
    const meshCount = vs.reduce((n, v) => n + v.meshes.length, 0);
    for (const v of vs) { v.dispose(); v.dispose(); }
    expect(disposed).toBe(meshCount);
    expect(liveMaterialCount()).toBe(before);
    expect(liveryTextureCount()).toBe(texBefore);
    for (const v of vs) expect(v.root.children.filter((c) => (c as THREE.Mesh).isMesh).length).toBe(0);
  });

  it('shares materials between instances of the same craft and livery', () => {
    const a = createBoatVisual(BOAT_BY_ID.corsair, { livery: 0, detail: 'rival' });
    const b = createBoatVisual(BOAT_BY_ID.corsair, { livery: 0, detail: 'rival' });
    for (const g of ['paint', 'trim', 'glass', 'emissive'] as const) {
      expect(a.meshByGroup[g]?.material).toBe(b.meshByGroup[g]?.material);
    }
    a.dispose();
    b.dispose();
  });
});

describe('BoatController', () => {
  function stubVisual(): { v: IBoatVisual; frames: BoatVisualFrame[] } {
    const frames: BoatVisualFrame[] = [];
    const root = new THREE.Group();
    const o = new THREE.Object3D();
    const v: IBoatVisual = {
      root, spec: BOAT_BY_ID.valkyrie, nozzles: [o], sternAnchor: o, chineLeft: o, chineRight: o, cockpitAnchor: o,
      update(f) { frames.push({ ...f }); },
      setLivery() { /* */ },
      dispose() { /* */ },
    };
    return { v, frames };
  }

  it('interpolates prev -> current by alpha and drives the visual', () => {
    const spec = BOAT_BY_ID.barracuda;
    const s = createBoatState(0, spec);
    s.prevPosition.set(0, 0, 0);
    s.position.set(10, 2, -20);
    s.prevQuaternion.identity();
    s.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    s.morph = 1.1;
    s.overdrive = true;
    s.fuel = MAX_FUEL / 2;
    s.wetness = 0.8;
    s.steer = -0.3;
    s.throttle = 0.9;
    s.airborne = true;
    s.speed = spec.overdriveKt * KT * 0.5;
    const { v, frames } = stubVisual();
    const c = new BoatController(s, v);
    c.sync(0.25, 1 / 60, 12.5);
    expect(c.renderPosition.x).toBeCloseTo(2.5, 6);
    expect(c.renderPosition.y).toBeCloseTo(0.5, 6);
    expect(c.renderPosition.z).toBeCloseTo(-5, 6);
    const yaw = new THREE.Euler().setFromQuaternion(c.renderQuaternion, 'YXZ').y;
    expect(yaw).toBeCloseTo(Math.PI / 8, 5);
    expect(v.root.position.equals(c.renderPosition)).toBe(true);
    expect(v.root.quaternion.equals(c.renderQuaternion)).toBe(true);
    const f = frames[frames.length - 1];
    expect(f.morph).toBeCloseTo(1.1, 6);
    expect(f.overdrive).toBe(true);
    expect(f.fuel01).toBeCloseTo(0.5, 6);
    expect(f.wetness).toBeCloseTo(0.8, 6);
    expect(f.steer).toBeCloseTo(-0.3, 6);
    expect(f.throttle).toBeCloseTo(0.9, 6);
    expect(f.airborne).toBe(true);
    expect(f.speed01).toBeCloseTo(0.5, 5);
    expect(f.time).toBe(12.5);
    c.sync(2, 1 / 60, 13); // alpha clamps
    expect(c.renderPosition.x).toBeCloseTo(10, 6);
    c.sync(-1, 1 / 60, 13);
    expect(c.renderPosition.x).toBeCloseTo(0, 6);
  });

  it('drives a real visual end to end', () => {
    const spec = BOAT_BY_ID.phantom;
    const s = createBoatState(1, spec);
    const v = createBoatVisual(spec, { livery: 2, detail: 'hero' });
    const c = new BoatController(s, v);
    s.morph = 1;
    s.overdrive = true;
    s.fuel = MAX_FUEL;
    for (let i = 0; i < 30; i++) c.sync(0.5, 1 / 60, i / 60);
    expect(v.state.fuel01).toBeCloseTo(1, 6);
    expect(v.state.morph).toBeCloseTo(1, 6);
    expect(v.meshByGroup.plume?.visible).toBe(true);
    v.dispose();
  });
});
